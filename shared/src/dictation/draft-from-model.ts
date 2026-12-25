import {
  DICTATION_FLAG_TEXTS,
  DICTATION_FRAGMENT_MAX_CHARS,
  DICTATION_MAX_ENTRIES,
  type DictationDraft,
  type DictationEventDraft,
  type DictationFlagField,
  type DictationItemDraft,
  type DictationParsedCard,
  type DictationShipmentDraft,
  type DictationShipmentKind,
  type DictationTaskDraft,
  type DictationUntypedDraft,
} from '../contracts/dictation.js'
import { addPlainDays } from '../procurement/plain-date.js'
import { MAX_ESTIMATED_DURATION_MINUTES } from '../tasks/dates.js'
import { foldGerman, replaceEszett } from '../text/fold.js'
import type { PlainDate } from '../time/timezone.js'
import {
  clockMinutesOf,
  clockTimeOf,
  resolveEndTime,
  resolveModelDate,
  resolveModelTime,
  type DictationMark,
} from './dates.js'
import {
  findDuplicate,
  isRelist,
  markRepeats,
  probeOf,
  type DuplicateCandidate,
} from './duplicates.js'
import { clipText, joinLines, planTaskOf } from './flags.js'
import { formatDictationDay } from './format.js'
import type {
  DictationDateField,
  DictationModelEntry,
  DictationUnsureField,
} from './model-entry.js'
import { validateDraft } from './recheck.js'
import {
  cleanStepLines,
  mergeStepsIntoNewTasks,
  orderFromModel,
  stepFieldsOf,
  stepLines,
  type ModelOrder,
} from './steps.js'
import { matchTemplate, type TemplateCandidate } from './template-match.js'
import { describeWait } from '../tasks/readiness.js'
import { changeDraftFromModel, changeInitiallyChecked, withTargets } from './change.js'
import {
  Collector,
  exactPlace,
  placeRefs,
  placeText,
  shopRef,
  type Picked,
  roleOf,
} from './collector.js'
import { markSameTarget, rankTargets, type TargetCandidateInput } from './targets.js'
import { supplementExisting } from './supplement.js'
import { startOfLocalDay } from '../time/timezone.js'

/**
 * Vom Modelleintrag (flache Form) zur Karte der Prüfliste
 * (`docs/spec-diktat.md`, 3.4.5, Regeln 1 bis 14).
 *
 * Die KI liefert Platzhalter (`''`, `0`, `NONE`, `false`, `[]`) und für jedes
 * Datum die Grundlage, wie es gesagt wurde. Hier wird daraus ein Entwurf mit
 * `null` für «nicht gesagt»; Daten und Uhrzeiten rechnet der Code selbst
 * (`dates.ts`), Läden und Tags löst er gegen den Mandanten auf, und jede
 * Unsicherheit wird eine Marke am Feld, in das der Wert ging.
 */

export interface DictationDraftContext {
  /** Zürcher Tag des wirksamen Diktat-Zeitpunkts. */
  today: PlainDate
  shops: ReadonlyArray<{ id: string; name: string }>
  tags: ReadonlyArray<{ id: string; name: string }>
  candidates: readonly DuplicateCandidate[]
  /** `lower(btrim(name))` besorgter Artikel ausser solchen in offener Rücksendung. */
  acquiredItemNames: readonly string[]
  /**
   * Bestehende Einträge für Änderungskarten (`docs/spec-diktat-aendern.md`,
   * 9.1). Fehlt es, bleibt eine Änderungskarte ohne Kandidaten (die Suche
   * kommt im zweiten Durchgang), und eine neue Aufgabe wird nie zur Änderung
   * (`supplementExisting`).
   */
  targets?: readonly TargetCandidateInput[]
  /** Beginn von heute (Zürich) als ISO, für die Sortierung der Kandidaten. */
  todayStart?: string
  /** Aufgaben-Vorlagen mit Schritten; fehlen sie, gibt es keinen Vorschlag. */
  templates?: readonly TemplateCandidate[]
}

const TITLE_MAX = { TASK: 500, EVENT: 500, ITEM: 200, SHIPMENT: 300, UNTYPED: 500 } as const
const DESCRIPTION_MAX = 50_000
const LOCATION_MAX = 500
const QUANTITY_MAX = 50
const ITEM_NOTE_MAX = 2000
const SHIPMENT_NOTE_MAX = 5000
const TRACKING_MAX = 2000
const RECURRENCE_MAX = 100

/** Regel 10: nur bestehende Tags, exakt über `foldGerman`; Unbekanntes fällt weg. */
function tagIdsOf(names: readonly string[], tags: DictationDraftContext['tags']): string[] {
  const ids: string[] = []
  for (const name of names) {
    const wanted = foldGerman(name.trim())
    const tag = tags.find((t) => foldGerman(t.name.trim()) === wanted)
    if (tag && !ids.includes(tag.id)) ids.push(tag.id)
  }
  return ids
}

/** Wohin ein unsicheres Modellfeld fällt, wenn es kein Datum ist (Regel 11). */
const UNSURE_TARGETS: Record<
  DictationDraft['kind'],
  Partial<Record<DictationUnsureField, DictationFlagField>>
> = {
  TASK: {
    title: 'title',
    startTime: 'description',
    endTime: 'description',
    durationMinutes: 'estimatedMinutes',
    location: 'description',
    places: 'places',
    steps: 'steps',
    stepsInOrder: 'steps',
    stepWaits: 'steps',
    tags: 'tags',
    note: 'description',
  },
  EVENT: {
    title: 'title',
    startTime: 'startTime',
    endTime: 'endTime',
    durationMinutes: 'endTime',
    allDay: 'allDay',
    showAsFree: 'busy',
    location: 'location',
    places: 'location',
    tags: 'tags',
    note: 'description',
  },
  ITEM: { title: 'title', quantity: 'quantity', places: 'shops', note: 'note' },
  SHIPMENT: {
    title: 'title',
    shipmentType: 'shipmentType',
    merchant: 'merchant',
    pickupPlace: 'pickupPlace',
    tracking: 'tracking',
    note: 'note',
  },
  UNTYPED: { title: 'title' },
  CHANGE: {},
  CHANGE_NOTICE: {},
}

const RANGE_BASES = new Set(['WEEKEND', 'NEXT_WEEK'])

/** Eine gesagte Wartezeit, die nirgends hinpasst, fällt nie still weg. */
function waitsDropped(c: Collector, minutes: number | null): void {
  if (minutes !== null) c.hints.push({ code: 'WAITS_DROPPED', detail: describeWait(minutes) })
}

function taskDraft(
  c: Collector,
  ctx: DictationDraftContext,
  order: ModelOrder,
): DictationTaskDraft {
  const e = c.entry
  const on = c.pick('start', ['onDate', 'date', 'expectedOn'])
  const from = c.pick('start', ['fromDate'])
  // Ein Ende ohne Jahr bzw. ohne Monat zählt ab dem Beginn, nicht ab heute
  // («vom 1. bis 5. Dezember» am 02.12.: beide im nächsten Dezember).
  const due = c.pick('end', ['dueDate', 'endDate', 'neededBy', 'pickupUntil', 'sendBy'], {
    after: from?.date ?? on?.date ?? null,
  })

  let fromDate = c.land(from, ['fromDate'])
  let dueDate = c.land(due, ['dueDate'])

  /*
   * «am Wochenende», «nächste Woche» als «am» (onDate, date, expectedOn): der
   * ganze Bereich. Kommt der Bereich nur als «bis» oder nur als «ab», gilt
   * nur dieses Feld mit seiner Rolle («bis am Wochenende» = spätestens
   * Sonntag, ohne erfundenen frühesten Tag). Für den ganzen Bereich setzt die
   * KI laut Prompt ohnehin beide Felder.
   */
  if (on !== null && on.date !== null && RANGE_BASES.has(e[on.source].basis)) {
    const said = { ...e[on.source], value: '' }
    const open: DictationFlagField[] = []
    if (fromDate === null) open.push('fromDate')
    if (dueDate === null) open.push('dueDate')
    c.land(on, open)
    if (fromDate === null) fromDate = resolveModelDate(said, 'start', c.today).date
    if (dueDate === null) dueDate = resolveModelDate(said, 'end', c.today).date
  } else if (on !== null) {
    // «am»: ab und bis sind derselbe Tag, soweit nicht schon gesagt.
    const fields: DictationFlagField[] = []
    if (fromDate === null) fields.push('fromDate')
    if (dueDate === null) fields.push('dueDate')
    const day = c.land(on, fields.length > 0 ? fields : ['dueDate'])
    if (fromDate === null) fromDate = day
    if (dueDate === null) dueDate = day
  }
  // Regel 11 nennt für «am» beide Felder.
  if (on !== null && on.source === 'onDate') c.place('onDate', ['fromDate', 'dueDate'])

  // Uhrzeit einer Aufgabe: als Zeile in die Beschreibung, mit Hinweis.
  const start = resolveModelTime(e.startTime)
  const end = e.endTime.basis === 'NONE' ? null : resolveEndTime(e.endTime, start.time)
  let timeLine: string | null = null
  // Entscheid 11: «um acht» bleibt auch als Zeile der Beschreibung gelb.
  c.mark(['description'], [...start.marks, ...(end?.marks ?? [])])
  if (start.time !== null) {
    timeLine = end?.time ? `um ${start.time} bis ${end.time}` : `um ${start.time}`
    c.hints.push({ code: 'TASK_TIME', detail: start.time })
  } else if (end?.time) {
    timeLine = `bis ${end.time}`
  }

  let estimatedMinutes: number | null = null
  if (e.durationMinutes > MAX_ESTIMATED_DURATION_MINUTES) {
    c.mark(['estimatedMinutes'], [{ level: 'UNSURE', code: 'MODEL_UNSURE', detail: null }])
  } else if (e.durationMinutes > 0) {
    estimatedMinutes = e.durationMinutes
  }

  /*
   * Mögliche Orte (Paket D1). Nennt die KI trotzdem einen Ort in `location`,
   * gilt er als möglicher Ort, wenn es ihn genau so in der Ortsliste gibt;
   * sonst bleibt er wie bisher eine Zeile der Beschreibung (kein Wegwerf-Ort).
   */
  const places = placeRefs(e.places, ctx.shops)
  c.place('places', ['places'])
  const location = replaceEszett(e.location).trim()
  const known = places.length === 0 ? exactPlace(location, ctx.shops) : null
  if (known) {
    places.push({ kind: 'MATCH', shopId: known.id })
    c.place('location', ['places'])
  }
  const description = joinLines([
    replaceEszett(e.note),
    timeLine,
    location === '' || known ? null : `Ort: ${location}`,
  ])
  const steps = cleanStepLines(order.lines)
  if (steps.clipped) c.mark(['steps'], [{ level: 'UNSURE', code: 'TOO_LONG', detail: null }])
  if (steps.repeated.length > 0) {
    c.hints.push({ code: 'STEPS_REPEATED', detail: clipText(steps.repeated.join(', '), 100).text })
  }
  if (order.capped) c.mark(['steps'], [{ level: 'UNSURE', code: 'WAIT_CAPPED', detail: null }])
  waitsDropped(c, order.dropped ?? steps.dropped)
  const title = c.title(TITLE_MAX.TASK)
  const match = steps.lines.length === 0 ? matchTemplate(title, ctx.templates ?? []) : null

  return {
    kind: 'TASK',
    title,
    fragment: '',
    flags: [],
    hints: [],
    duplicate: null,
    description: description === null ? null : c.text(description, DESCRIPTION_MAX, 'description'),
    fromDate,
    dueDate,
    estimatedMinutes,
    places,
    ...stepFieldsOf(steps.lines),
    template: match && {
      id: match.id,
      name: match.name,
      stepCount: match.stepCount,
      use: match.exact,
    },
    errands: [],
    tagIds: tagIdsOf(e.tags, ctx.tags),
  }
}

function eventDraft(c: Collector, ctx: DictationDraftContext): DictationEventDraft {
  const e = c.entry
  const datePick = c.pick('start', [
    'date',
    'onDate',
    'fromDate',
    'dueDate',
    'expectedOn',
    'neededBy',
    'pickupUntil',
    'sendBy',
  ])
  const date = c.land(datePick, ['date'])
  const endPick = c.pick('end', ['endDate'], { after: date })
  const saidEndDate = c.land(endPick, ['endDate'])

  const start = resolveModelTime(e.startTime)
  let allDay = e.allDay
  if (allDay && start.time !== null) {
    allDay = false
    c.mark(['allDay'], [{ level: 'UNSURE', code: 'ALL_DAY_WITH_TIME', detail: null }])
  }

  let startTime: string | null = null
  let endTime: string | null = null
  let endDate: PlainDate | null = saidEndDate
  if (!allDay) {
    startTime = start.time
    c.mark(['startTime'], start.marks)
    const startMinutes = clockMinutesOf(startTime)
    let endMarks: DictationMark[] = []
    let nextDay = false

    if (e.endTime.basis !== 'NONE') {
      const resolved = resolveEndTime(e.endTime, startTime)
      endTime = resolved.time
      nextDay = resolved.nextDay
      endMarks = resolved.marks
      const endMinutes = clockMinutesOf(endTime)
      const before =
        startMinutes !== null && endMinutes !== null && (nextDay || endMinutes < startMinutes)
      if (before && saidEndDate !== null && date !== null && saidEndDate === date) {
        // Ausdrücklich derselbe Tag und das Ende liegt davor: leer und rot.
        c.mark(
          ['endTime'],
          [{ level: 'INVALID', code: 'END_BEFORE_START', detail: `KI: ${endTime}` }],
        )
        endTime = null
        endMarks = []
        nextDay = false
      } else if (before && saidEndDate !== null) {
        // Ein gesagtes späteres Enddatum gilt; kein Folgetag-Rätsel.
        endMarks = endMarks.filter((m) => m.code !== 'NEXT_DAY')
        nextDay = false
      } else if (before && !nextDay) {
        nextDay = true
        endMarks = [...endMarks, { level: 'UNSURE', code: 'NEXT_DAY', detail: null }]
      }

      // Dauer und Endzeit gesagt und widersprüchlich: die Endzeit gilt.
      if (e.durationMinutes > 0 && startMinutes !== null && endTime !== null) {
        const byDuration = startMinutes + e.durationMinutes
        const endTotal = (clockMinutesOf(endTime) ?? 0) + (nextDay ? 1440 : 0)
        if (saidEndDate === null && byDuration !== endTotal) {
          endMarks = [
            ...endMarks,
            { level: 'UNSURE', code: 'RECALCULATED', detail: `KI: ${clockTimeOf(byDuration)}` },
          ]
        }
      }
    } else if (e.durationMinutes > 0 && startMinutes !== null) {
      const total = startMinutes + e.durationMinutes
      endTime = clockTimeOf(total)
      const days = Math.floor(total / 1440)
      if (days > 0 && date !== null && saidEndDate === null) endDate = addPlainDays(date, days)
    }

    if (nextDay && date !== null && endDate === null) endDate = addPlainDays(date, 1)
    c.mark(['endTime'], endMarks)
  }

  const description = replaceEszett(e.note).trim()
  /*
   * Der Ort (Paket D1): Steht er genau so in der Ortsliste, wird er verknüpft
   * und trägt dessen Schreibweise; sonst ist er ein freier Ort. Ein
   * unbekannter Ort legt keinen neuen an. Nennt die KI ihn nur in `places`,
   * gilt der erste.
   */
  let location = c.text(placeText(e.location).name, LOCATION_MAX, 'location')
  if (location === null && e.places.length > 0) {
    location = c.text(placeText(e.places[0]!).name, LOCATION_MAX, 'location')
    if (location !== null) c.place('places', ['location'])
  }
  const linked = exactPlace(location, ctx.shops)
  if (linked) location = linked.name
  return {
    kind: 'EVENT',
    title: c.title(TITLE_MAX.EVENT),
    fragment: '',
    flags: [],
    hints: [],
    duplicate: null,
    allDay,
    date,
    endDate,
    startTime,
    endTime,
    location,
    placeId: linked?.id ?? null,
    description: description === '' ? null : c.text(description, DESCRIPTION_MAX, 'description'),
    busy: !e.showAsFree,
    tagIds: tagIdsOf(e.tags, ctx.tags),
  }
}

function itemDraft(c: Collector, ctx: DictationDraftContext): DictationItemDraft {
  const e = c.entry
  const neededBy = c.land(
    c.pick('end', [
      'neededBy',
      'dueDate',
      'onDate',
      'date',
      'endDate',
      'fromDate',
      'expectedOn',
      'pickupUntil',
      'sendBy',
    ]),
    ['neededBy'],
  )
  // Orte in Reihenfolge, der erste ist der Hauptort; «(online)» bei neuen Online-Orten.
  const shops = placeRefs(e.places, ctx.shops)
  return {
    kind: 'ITEM',
    title: c.title(TITLE_MAX.ITEM),
    fragment: '',
    flags: [],
    hints: [],
    duplicate: null,
    quantity: c.text(e.quantity, QUANTITY_MAX, 'quantity'),
    note: c.text(e.note, ITEM_NOTE_MAX, 'note'),
    neededBy,
    shops,
    relist: false,
  }
}

type ShipmentDateField = 'expectedOn' | 'pickupUntil' | 'sendBy'
const SHIPMENT_TARGET: Record<DictationShipmentKind, ShipmentDateField> = {
  EXPECTED: 'expectedOn',
  READY: 'pickupUntil',
  RETURN: 'sendBy',
  SEND: 'sendBy',
}
const GENERIC_DATES: readonly DictationDateField[] = [
  'date',
  'onDate',
  'dueDate',
  'neededBy',
  'fromDate',
  'endDate',
]

function shipmentDraft(c: Collector, ctx: DictationDraftContext): DictationShipmentDraft {
  const e = c.entry
  const type: DictationShipmentKind | null = e.shipmentType === 'NONE' ? null : e.shipmentType
  const target: ShipmentDateField = type ? SHIPMENT_TARGET[type] : 'expectedOn'
  const incoming = type === null || type === 'EXPECTED' || type === 'READY'
  const allowed: readonly ShipmentDateField[] =
    type === null
      ? ['expectedOn', 'pickupUntil', 'sendBy']
      : incoming
        ? ['expectedOn', 'pickupUntil']
        : ['sendBy']
  const foreign = (['expectedOn', 'pickupUntil', 'sendBy'] as const).filter(
    (f) => !allowed.includes(f),
  )

  const picks: Record<ShipmentDateField, Picked | null> = {
    expectedOn: null,
    pickupUntil: null,
    sendBy: null,
  }
  for (const field of allowed) picks[field] = c.pick(roleOf(field), [field])
  const empty = () => picks[target] === null || picks[target]?.date === null
  if (empty()) {
    const generic = c.pick(roleOf(target), GENERIC_DATES)
    if (generic !== null && (generic.date !== null || picks[target] === null)) {
      picks[target] = generic
    }
  }
  for (const field of foreign) {
    const leftover = c.pick(roleOf(target), [field])
    if (leftover === null || leftover.date === null) continue
    if (empty()) {
      picks[target] = leftover
    } else {
      /*
       * Richtungsfremdes Datum ohne Platz: verworfen. Das Zielfeld hat schon
       * einen gültigen Wert, die Marke ist deshalb gelb («bitte prüfen») und
       * nennt das verworfene Datum. Rot liesse sich der richtige Wert nicht
       * bestätigen, ohne ihn zu ändern.
       */
      c.mark(
        [target],
        [
          {
            level: 'UNSURE',
            code: 'RECALCULATED',
            detail: `verworfen: ${formatDictationDay(leftover.date, c.today)} (${DICTATION_FLAG_TEXTS.WRONG_FOR_SHIPMENT_TYPE})`,
          },
        ],
      )
      c.place(field, [target])
    }
  }
  const dates: Record<ShipmentDateField, PlainDate | null> = {
    expectedOn: c.land(picks.expectedOn, ['expectedOn']),
    pickupUntil: c.land(picks.pickupUntil, ['pickupUntil']),
    sendBy: c.land(picks.sendBy, ['sendBy']),
  }

  const merchant = shopRef(e.merchant, ctx.shops)
  // Abholen heisst hingehen: ein neuer Abholort ist nie online (Entwurf Orte, E11).
  const said = shopRef(e.pickupPlace, ctx.shops)
  const pickupPlace = said?.kind === 'NEW' ? { kind: 'NEW' as const, newShop: said.newShop } : said
  const tracking = clipText(e.tracking.trim(), TRACKING_MAX)
  if (tracking.clipped) c.mark(['tracking'], [{ level: 'UNSURE', code: 'TOO_LONG', detail: null }])

  return {
    kind: 'SHIPMENT',
    title: c.title(TITLE_MAX.SHIPMENT),
    fragment: '',
    flags: [],
    hints: [],
    duplicate: null,
    shipmentType: type,
    merchant,
    pickupPlace,
    ...dates,
    tracking: tracking.text === '' ? null : tracking.text,
    note: c.text(e.note, SHIPMENT_NOTE_MAX, 'note'),
    planTask: planTaskOf(type, pickupPlace),
  }
}

function untypedDraft(c: Collector): DictationUntypedDraft {
  return {
    kind: 'UNTYPED',
    title: c.title(TITLE_MAX.UNTYPED),
    fragment: '',
    flags: [],
    hints: [],
    duplicate: null,
  }
}

export function draftFromModelEntry(
  entry: DictationModelEntry,
  ctx: DictationDraftContext,
  /** `looseFrom`: siehe `mergeStepsIntoNewTasks`; `order`: die Punkte wie auf der Karte bearbeitet. */
  options: { looseFrom?: number; order?: ModelOrder } = {},
): DictationDraft {
  const fragment = clipFragment(replaceEszett(entry.fragment))

  // Änderung an Bestehendem (`docs/spec-diktat-aendern.md`; löst Entscheid 23 ab).
  if (entry.kind === 'CHANGE') {
    const change = changeDraftFromModel(entry, ctx, fragment)
    if (ctx.targets === undefined) return change
    const ranked = rankTargets(
      {
        query: change.query,
        targetKind: change.targetKind,
        op: change.op,
        ready: change.changes.ready === true,
        todayStart: ctx.todayStart ?? startOfLocalDay(ctx.today).toISOString(),
      },
      ctx.targets,
    )
    return withTargets(change, ranked, { today: ctx.today, shops: ctx.shops })
  }

  // Auffangnetz: Punkte oder Orte zu einer Aufgabe, die es schon gibt.
  const supplement = supplementExisting(entry, ctx, fragment)
  if (supplement !== null) return supplement

  const order = options.order ?? orderFromModel(entry, options.looseFrom)
  // Nur Aufgaben haben Unteraufgaben; sonst bleiben die Punkte als Zeilen in der Notiz.
  const asNote =
    order.lines.length > 0 && ['EVENT', 'PURCHASE', 'SHIPMENT'].includes(entry.kind)
      ? cleanStepLines(order.lines)
      : null
  const said = asNote
    ? { ...entry, note: joinLines([entry.note, ...stepLines(asNote.lines)]) ?? '' }
    : entry
  const c = new Collector(said, ctx.today)
  if (asNote) waitsDropped(c, order.dropped ?? asNote.dropped)
  let draft: Exclude<DictationDraft, { kind: 'CHANGE_NOTICE' | 'CHANGE' }>
  switch (entry.kind) {
    case 'TASK':
      draft = taskDraft(c, ctx, order)
      break
    case 'EVENT':
      draft = eventDraft(c, ctx)
      break
    case 'PURCHASE':
      draft = itemDraft(c, ctx)
      break
    case 'SHIPMENT':
      draft = shipmentDraft(c, ctx)
      break
    default:
      draft = untypedDraft(c)
  }

  // Regel 11: unsichere Felder und korrigierte Erkennungsfehler.
  const unsure: DictationMark = { level: 'UNSURE', code: 'MODEL_UNSURE', detail: null }
  for (const name of entry.unsure) {
    if (name === 'kind') {
      c.mark(['card'], [{ level: 'UNSURE', code: 'KIND_UNSURE', detail: null }])
      continue
    }
    const fields = c.placed.get(name) ?? [UNSURE_TARGETS[draft.kind][name] ?? 'card']
    c.mark(fields, [unsure])
  }
  for (const fix of entry.recognitionFixes) {
    const heard = replaceEszett(fix.heard).trim()
    c.mark(['title'], [{ level: 'UNSURE', code: 'RECOGNITION_FIX', detail: `gehört: ‹${heard}›` }])
  }

  // Regel 12: Wiederholung nur als Hinweis.
  const recurrence = replaceEszett(entry.recurrence).trim()
  if (recurrence !== '') {
    c.hints.unshift({ code: 'RECURRENCE', detail: clipText(recurrence, RECURRENCE_MAX).text })
  }

  draft = { ...draft, fragment, flags: c.flags, hints: c.hints.slice(0, 4) }

  // Regel 13: Duplikate gegen Bestehendes; ein offener Artikel geht vor.
  const probe = probeOf(draft)
  const duplicate = probe ? findDuplicate(probe, ctx.candidates) : null
  if (draft.kind !== 'UNTYPED') draft = { ...draft, duplicate }
  if (draft.kind === 'ITEM' && duplicate === null) {
    draft = { ...draft, relist: isRelist(draft.title, ctx.acquiredItemNames) }
  }

  // Regel 14: Gegenprüfung.
  return validateDraft(draft, ctx.shops)
}

/**
 * Höchstens 30 Einträge (`truncated`, wenn mehr), je `draftFromModelEntry`,
 * dann `markRepeats`. Kürzt auch `modelEntry.fragment`. `newId` liefert die
 * entryIds (Server: `randomUUID`).
 */
export function buildParsedCards(
  entries: readonly DictationModelEntry[],
  ctx: DictationDraftContext,
  newId: () => string,
): { cards: DictationParsedCard[]; truncated: boolean } {
  const merged = mergeStepsIntoNewTasks(entries)
  const cards = merged
    .slice(0, DICTATION_MAX_ENTRIES)
    .map(({ entry, looseFrom }): DictationParsedCard => ({
      entryId: newId(),
      draft: draftFromModelEntry(entry, ctx, { looseFrom }),
      modelEntry: { ...entry, fragment: clipFragment(entry.fragment) },
    }))
  return {
    cards: markSameTarget(markRepeats(cards)),
    truncated: merged.length > DICTATION_MAX_ENTRIES,
  }
}

/**
 * Haken zu Beginn: gesetzt, ausser bei Hinweiskarten, Duplikaten und
 * Änderungskarten ohne Kandidaten (mehrdeutige sind angehakt, aber rot).
 */
export function initialChecked(draft: DictationDraft): boolean {
  if (draft.kind === 'CHANGE_NOTICE') return false
  if (draft.kind === 'CHANGE') return changeInitiallyChecked(draft)
  return draft.duplicate === null
}

/**
 * Der Satzteil einer Karte: getrimmt, höchstens 60 Codepunkte. Länger heisst
 * die ersten 59 und «…» (Codepunkte, damit kein Emoji zerschnitten wird).
 */
export function clipFragment(text: string): string {
  const points = Array.from(text.trim())
  if (points.length <= DICTATION_FRAGMENT_MAX_CHARS) return points.join('')
  return `${points.slice(0, DICTATION_FRAGMENT_MAX_CHARS - 1).join('')}…`
}
