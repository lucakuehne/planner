import {
  DICTATION_FLAG_TEXTS,
  DICTATION_FRAGMENT_MAX_CHARS,
  DICTATION_MAX_ENTRIES,
  type DictationDraft,
  type DictationEventDraft,
  type DictationFlag,
  type DictationFlagField,
  type DictationHint,
  type DictationItemDraft,
  type DictationParsedCard,
  type DictationShipmentDraft,
  type DictationShipmentKind,
  type DictationShopRef,
  type DictationTaskDraft,
  type DictationUntypedDraft,
} from '../contracts/dictation.js'
import { addPlainDays } from '../procurement/plain-date.js'
import { resolveShopQuery, shopNameFromQuery } from '../procurement/shorthand.js'
import { MAX_ESTIMATED_DURATION_MINUTES } from '../tasks/dates.js'
import { foldGerman, replaceEszett } from '../text/fold.js'
import type { PlainDate } from '../time/timezone.js'
import {
  clockMinutesOf,
  clockTimeOf,
  resolveEndTime,
  resolveModelDate,
  resolveModelTime,
  type DictationDateRole,
  type DictationMark,
} from './dates.js'
import {
  findDuplicate,
  isRelist,
  markRepeats,
  probeOf,
  type DuplicateCandidate,
} from './duplicates.js'
import { addFlags, clipText, joinLines, planTaskOf } from './flags.js'
import { formatDictationDay } from './format.js'
import type {
  DictationDateField,
  DictationModelEntry,
  DictationUnsureField,
} from './model-entry.js'
import { validateDraft } from './recheck.js'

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
}

const TITLE_MAX = { TASK: 500, EVENT: 500, ITEM: 200, SHIPMENT: 300, UNTYPED: 500 } as const
const DESCRIPTION_MAX = 50_000
const LOCATION_MAX = 500
const QUANTITY_MAX = 50
const ITEM_NOTE_MAX = 2000
const SHIPMENT_NOTE_MAX = 5000
const TRACKING_MAX = 2000
const SHOP_NAME_MAX = 100
const RECURRENCE_MAX = 100

const END_FIELDS: ReadonlySet<DictationDateField> = new Set([
  'dueDate',
  'endDate',
  'neededBy',
  'pickupUntil',
  'sendBy',
])

function roleOf(field: DictationDateField | DictationFlagField): DictationDateRole {
  return END_FIELDS.has(field as DictationDateField) ? 'end' : 'start'
}

/** Ein aufgelöstes Datum samt Herkunft. */
interface Picked {
  date: PlainDate | null
  marks: DictationMark[]
  source: DictationDateField
}

/** Grundlagen, deren nächstes Vorkommen bei einem Ende ab dem Beginn zählt. */
const RELATIVE_TO_START: ReadonlySet<string> = new Set(['NO_YEAR', 'DAY_ONLY'])

/** Sammelt Marken und merkt sich, in welches Entwurfsfeld ein Modellfeld ging. */
class Collector {
  flags: DictationFlag[] = []
  hints: DictationHint[] = []
  readonly placed = new Map<DictationUnsureField, DictationFlagField[]>()

  constructor(
    readonly entry: DictationModelEntry,
    readonly today: PlainDate,
  ) {}

  mark(fields: readonly DictationFlagField[], marks: readonly DictationMark[]): void {
    this.flags = addFlags(this.flags, fields, marks)
  }

  place(source: DictationUnsureField, fields: readonly DictationFlagField[]): void {
    const known = this.placed.get(source) ?? []
    this.placed.set(source, [...known, ...fields.filter((f) => !known.includes(f))])
  }

  /**
   * Das erste Quellfeld mit einem Datum, aufgelöst mit der Rolle des
   * Zielfelds. Liefert keines ein Datum, die Marken des ersten genannten
   * (etwa «dieses Datum gibt es nicht»); ist gar keines genannt, `null`.
   */
  pick(
    role: DictationDateRole,
    sources: readonly DictationDateField[],
    options: { after?: PlainDate | null } = {},
  ): Picked | null {
    let failed: Picked | null = null
    for (const source of sources) {
      const input = this.entry[source]
      if (input.basis === 'NONE') continue
      // Ende eines Zeitraums ohne Jahr bzw. Monat: nächstes Vorkommen ab dem Beginn.
      const after = options.after ?? null
      const reference =
        after !== null && after > this.today && RELATIVE_TO_START.has(input.basis)
          ? after
          : this.today
      const resolved = resolveModelDate(input, role, reference)
      if (resolved.date !== null) return { ...resolved, source }
      failed ??= { ...resolved, source }
    }
    return failed
  }

  /** Setzt ein Datum ans Zielfeld: Marken dorthin, Herkunft merken. */
  land(picked: Picked | null, fields: readonly DictationFlagField[]): PlainDate | null {
    if (picked === null) return null
    this.mark(fields, picked.marks)
    this.place(picked.source, fields)
    return picked.date
  }

  /** Kürzt einen Text auf das Ziel; gekürzt → gelb «zu lang, gekürzt». */
  text(value: string, max: number, field: DictationFlagField): string | null {
    const cleaned = replaceEszett(value).trim()
    if (cleaned === '') return null
    const { text, clipped } = clipText(cleaned, max)
    if (clipped) this.mark([field], [{ level: 'UNSURE', code: 'TOO_LONG', detail: null }])
    return text
  }

  title(max: number): string {
    return this.text(this.entry.title, max, 'title') ?? ''
  }
}

/** Der Ladenbezug eines gesagten Namens (Regel 9); leer → `null`. */
function shopRef(
  name: string,
  shops: ReadonlyArray<{ id: string; name: string }>,
): DictationShopRef | null {
  const query = replaceEszett(name).trim()
  if (query === '') return null
  const resolved = resolveShopQuery(query, shops)
  if (resolved.kind === 'MATCH') return { kind: 'MATCH', shopId: resolved.shopId }
  if (resolved.kind === 'AMBIGUOUS') {
    return {
      kind: 'AMBIGUOUS',
      query: clipText(query, SHOP_NAME_MAX).text,
      shopIds: resolved.shopIds.slice(0, 20),
    }
  }
  const newShop = clipText(shopNameFromQuery(query), SHOP_NAME_MAX).text.trim()
  return newShop === '' ? null : { kind: 'NEW', newShop }
}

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
    priority: 'priority',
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
    tags: 'tags',
    note: 'description',
  },
  ITEM: { title: 'title', quantity: 'quantity', shop: 'shops', note: 'note' },
  SHIPMENT: {
    title: 'title',
    shipmentType: 'shipmentType',
    merchant: 'merchant',
    pickupPlace: 'pickupPlace',
    tracking: 'tracking',
    note: 'note',
  },
  UNTYPED: { title: 'title' },
  CHANGE_NOTICE: {},
}

const RANGE_BASES = new Set(['WEEKEND', 'NEXT_WEEK'])

function taskDraft(c: Collector, ctx: DictationDraftContext): DictationTaskDraft {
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

  const location = replaceEszett(e.location).trim()
  const description = joinLines([
    replaceEszett(e.note),
    timeLine,
    location === '' ? null : `Ort: ${location}`,
  ])

  return {
    kind: 'TASK',
    title: c.title(TITLE_MAX.TASK),
    fragment: '',
    flags: [],
    hints: [],
    duplicate: null,
    description: description === null ? null : c.text(description, DESCRIPTION_MAX, 'description'),
    fromDate,
    dueDate,
    estimatedMinutes,
    priority: e.priority,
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
    location: c.text(e.location, LOCATION_MAX, 'location'),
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
  const shop = shopRef(e.shop, ctx.shops)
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
    shops: shop ? [shop] : [],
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
  const pickupPlace = shopRef(e.pickupPlace, ctx.shops)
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
): DictationDraft {
  const fragment = clipFragment(replaceEszett(entry.fragment))

  // Regel 1 und Entscheid 23: Aus einem Änderungswunsch wird nur ein Hinweis.
  if (entry.kind === 'CHANGE') {
    return {
      kind: 'CHANGE_NOTICE',
      title: clipText(replaceEszett(entry.title).trim(), TITLE_MAX.TASK).text,
      fragment,
    }
  }

  const c = new Collector(entry, ctx.today)
  let draft: Exclude<DictationDraft, { kind: 'CHANGE_NOTICE' }>
  switch (entry.kind) {
    case 'TASK':
      draft = taskDraft(c, ctx)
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
  const cards = entries.slice(0, DICTATION_MAX_ENTRIES).map((entry): DictationParsedCard => ({
    entryId: newId(),
    draft: draftFromModelEntry(entry, ctx),
    modelEntry: { ...entry, fragment: clipFragment(entry.fragment) },
  }))
  return { cards: markRepeats(cards), truncated: entries.length > DICTATION_MAX_ENTRIES }
}

/** Haken zu Beginn: gesetzt, ausser bei Hinweiskarten und Duplikaten. */
export function initialChecked(draft: DictationDraft): boolean {
  if (draft.kind === 'CHANGE_NOTICE') return false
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
