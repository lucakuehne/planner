import {
  DICTATION_FLAG_TEXTS,
  DICTATION_MAX_STEPS,
  type DictationChangeDraft,
  type DictationChangeOp,
  type DictationChangeValues,
  type DictationEntityKind,
  type DictationFlag,
  type DictationFlagCode,
  type DictationFlagField,
  type DictationHint,
  type DictationShopRef,
  type DictationTargetCandidate,
  type DictationTargetSnapshot,
} from '../contracts/dictation.js'
import { addPlainDays, plainDaysBetween } from '../procurement/plain-date.js'
import { MAX_TASK_PLACES } from '../contracts/tasks.js'
import { MAX_ESTIMATED_DURATION_MINUTES } from '../tasks/dates.js'
import { foldGerman, replaceEszett } from '../text/fold.js'
import { localDateOf, startOfLocalDay, type PlainDate } from '../time/timezone.js'
import { resolveWallClock, wallClockOf } from '../time/wall-clock.js'
import { Collector, exactPlace, placeRefs, placeText, shopRef } from './collector.js'
import {
  clockMinutesOf,
  clockTimeOf,
  resolveEndTime,
  resolveModelDate,
  resolveModelTime,
} from './dates.js'
import { duplicateKey } from './duplicates.js'
import { addFlag, clipText, type FlagMark } from './flags.js'
import { formatDictationDay } from './format.js'
import type { DictationModelEntry, DictationUnsureField } from './model-entry.js'
import {
  cleanSteps,
  orderFromModel,
  orderWord,
  splitKnownSteps,
  stepKey,
  stepLines,
  stepLinesOf,
} from './steps.js'
import type {
  EventSnapshot,
  ItemSnapshot,
  ShipmentSnapshot,
  TaskSnapshot,
} from './target-snapshot.js'

/**
 * Änderungen an Bestehendem per Diktat (`docs/spec-diktat-aendern.md`, 7.5).
 *
 * Eine Änderungskarte trägt den gemeinten Eintrag als Kandidaten mit
 * Schnappschuss «vorher» und die gesagten bzw. bearbeiteten neuen Werte
 * (`changes`, `null` = unverändert). «Nachher» wird nie gespeichert, sondern
 * immer aus beiden gerechnet (`applyChange`); so bleibt es nach einer
 * Neuprüfung richtig. Wanduhrzeit → Zeitpunkt nur über `resolveWallClock`.
 */

// ── Grundbegriffe ────────────────────────────────────────────────────────────

/**
 * Felder, die verglichen (E6) und beim Rückgängig zurückgesetzt werden.
 *
 * Ältere Rückgängig-Angaben (`dictation_changes.undo`) können noch
 * `priority` enthalten; die Priorität gibt es nicht mehr, der Wert wird beim
 * Vergleich und beim Zurücksetzen übersprungen.
 */
export const TOUCHED_FIELDS = [
  'title',
  'timing',
  'location',
  'dates',
  'estimatedMinutes',
  'quantity',
  'neededBy',
  'shops',
  /** Mögliche Orte einer Aufgabe (Paket D1). */
  'places',
  /** Unteraufgaben, die dazukommen. */
  'steps',
  'expectedOn',
  'pickupUntil',
  'sendBy',
  'tracking',
  'merchant',
  'pickupPlace',
  'ready',
  'status',
  'note',
] as const
export type TouchedField = (typeof TOUCHED_FIELDS)[number]

export const EMPTY_CHANGE_VALUES: DictationChangeValues = {
  title: null,
  date: null,
  endDate: null,
  startTime: null,
  endTime: null,
  durationMinutes: null,
  allDay: null,
  location: null,
  placeId: null,
  fromDate: null,
  dueDate: null,
  quantity: null,
  neededBy: null,
  shops: null,
  removePlaces: null,
  steps: null,
  expectedOn: null,
  pickupUntil: null,
  sendBy: null,
  tracking: null,
  merchant: null,
  pickupPlace: null,
  ready: null,
  noteAppend: null,
  shiftMinutes: null,
}

export const ENTITY_KIND_LABELS: Record<DictationEntityKind, string> = {
  TASK: 'Aufgabe',
  EVENT: 'Termin',
  ITEM: 'Besorgung',
  SHIPMENT: 'Sendung',
}

/** Zusätze der Marken, die `applyChange` selbst setzt (sie werden bei jeder Prüfung neu gerechnet). */
const DETAIL_OTHER_FIELD = 'aus einem anderen Feld übernommen'
const DETAIL_SHIFT_IGNORED = 'Verschiebung übergangen, das gesagte Datum gilt'
/** Nur noch in älteren Entwürfen: Heute fehlt das Ende (`END_MISSING`), und die Karte fragt. */
const DETAIL_HOUR_ASSUMED = 'eine Stunde angenommen'
const DERIVED_DETAILS = new Set([DETAIL_OTHER_FIELD, DETAIL_SHIFT_IGNORED, DETAIL_HOUR_ASSUMED])

/** Codes, die `validateChangeDraft` aus dem Stand ableitet und jedes Mal neu setzt. */
const DERIVED_CODES: ReadonlySet<DictationFlagCode> = new Set<DictationFlagCode>([
  'OP_MISSING',
  'TARGET_NOT_FOUND',
  'TARGET_CHOOSE',
  'CHANGE_EMPTY',
  'NOT_FOR_KIND',
  'DELIVERY_WINDOW',
  'END_MISSING',
  'END_BEFORE_START',
  'NEXT_DAY',
  'FROM_AFTER_DUE',
  'SHIFT_ROUNDED',
  'WRONG_FOR_SHIPMENT_TYPE',
  'SHOP_AMBIGUOUS',
  'STEPS_TOO_MANY',
  'STEPS_EXIST',
])

function isDerived(flag: DictationFlag): boolean {
  return DERIVED_CODES.has(flag.code) || (flag.detail !== null && DERIVED_DETAILS.has(flag.detail))
}

// ── Vom Modelleintrag zur Karte ──────────────────────────────────────────────

const TARGET_KIND: Record<DictationModelEntry['targetKind'], DictationEntityKind | null> = {
  TASK: 'TASK',
  EVENT: 'EVENT',
  PURCHASE: 'ITEM',
  SHIPMENT: 'SHIPMENT',
  NONE: null,
}
const FLEXIBLE_BASES = new Set(['WEEKDAY', 'THIS_WEEKDAY', 'NEXT_WEEKDAY'])
const QUERY_TITLE_MAX = 200
const TITLE_MAX = 500

/** Wohin ein unsicheres Modellfeld einer Änderung fällt. */
const UNSURE_CHANGE: Partial<Record<DictationUnsureField, DictationFlagField>> = {
  title: 'title',
  targetTitle: 'target',
  targetDate: 'target',
  targetTime: 'target',
  changeOp: 'op',
  durationMinutes: 'endTime',
  allDay: 'allDay',
  location: 'location',
  quantity: 'quantity',
  places: 'shops',
  removePlaces: 'shops',
  steps: 'steps',
  stepsInOrder: 'steps',
  stepWaits: 'steps',
  merchant: 'merchant',
  pickupPlace: 'pickupPlace',
  tracking: 'tracking',
  note: 'note',
  shipmentType: 'op',
}

/**
 * Nennt die KI zu einem Termin, einer Besorgung oder Sendung Punkte, bleiben
 * sie als Notiz: Unteraufgaben hat nur eine Aufgabe.
 */
export function stepsAreNote(entry: DictationModelEntry): boolean {
  return entry.steps.length > 0 && entry.targetKind !== 'TASK' && entry.targetKind !== 'NONE'
}

/** Nennt die KI trotzdem Reihenfolge oder Wartezeiten, die eine Änderung nicht mitnimmt? */
function saidOrder(entry: DictationModelEntry): string | null {
  if (entry.stepWaits.some((minutes) => minutes > 0)) return 'Reihenfolge und Wartezeiten'
  return orderWord(orderFromModel(entry).lines)
}

/**
 * Aus dem Modelleintrag (kind CHANGE): Operation, Art, Suchanfrage, neue
 * Werte und Marken. Ohne Kandidaten (die füllt die Suche, `withTargets`).
 */
export function changeDraftFromModel(
  entry: DictationModelEntry,
  ctx: { today: PlainDate; shops: ReadonlyArray<{ id: string; name: string }> },
  fragment: string,
): DictationChangeDraft {
  const c = new Collector(entry, ctx.today)
  const said = cleanSteps(entry.steps)
  const asNote = stepsAreNote(entry)
  // «Erledigt» und «löschen» hängen nichts an.
  const appends = said.steps.length > 0 && !asNote && ['UPDATE', 'NONE'].includes(entry.changeOp)
  const op: DictationChangeOp | null =
    entry.changeOp !== 'NONE' ? entry.changeOp : appends ? 'UPDATE' : null
  if (appends && said.clipped) {
    c.mark(['steps'], [{ level: 'UNSURE', code: 'TOO_LONG', detail: null }])
  }
  const saidTitle = replaceEszett(entry.title).trim()
  const target = replaceEszett(entry.targetTitle).trim() || saidTitle
  const meant = said.steps.filter((title) => stepKey(title) !== stepKey(target))
  if (meant.length > 0 && !asNote && !appends) {
    // «Bei X den Punkt A streichen» darf nicht unbemerkt die ganze Aufgabe X treffen.
    const detail = clipText(meant.join(', '), 100).text
    c.mark(['op'], [{ level: 'UNSURE', code: 'STEPS_MEANT', detail }])
  }
  const queryTitle = clipText(target, QUERY_TITLE_MAX).text

  const targetDay = resolveModelDate(entry.targetDate, 'start', ctx.today).date
  const targetTime = resolveModelTime(entry.targetTime).time
  const shopText = placeText(entry.targetPlace).name

  // Neue Werte, nur Gesagtes.
  const date = c.land(c.pick('start', ['date']), ['date'])
  const endDate = c.land(c.pick('end', ['endDate'], { after: date }), ['endDate'])
  let fromDate = c.land(c.pick('start', ['fromDate']), ['fromDate'])
  let dueDate = c.land(c.pick('end', ['dueDate'], { after: fromDate }), ['dueDate'])
  const on = c.pick('start', ['onDate'])
  if (on !== null) {
    const day = c.land(on, fromDate === null ? ['fromDate', 'dueDate'] : ['dueDate'])
    fromDate ??= day
    dueDate ??= day
  }
  const neededBy = c.land(c.pick('end', ['neededBy']), ['neededBy'])
  const expectedOn = c.land(c.pick('start', ['expectedOn']), ['expectedOn'])
  const pickupUntil = c.land(c.pick('end', ['pickupUntil']), ['pickupUntil'])
  const sendBy = c.land(c.pick('end', ['sendBy']), ['sendBy'])

  const start = resolveModelTime(entry.startTime)
  c.mark(['startTime'], start.marks)
  const end = entry.endTime.basis === 'NONE' ? null : resolveEndTime(entry.endTime, start.time)
  if (end)
    c.mark(
      ['endTime'],
      end.marks.filter((m) => m.code !== 'NEXT_DAY'),
    )

  const duration =
    entry.durationMinutes > 0 && entry.durationMinutes <= MAX_ESTIMATED_DURATION_MINUTES
      ? entry.durationMinutes
      : null
  // Orte (Paket D1): genannte Orte und wegfallende; was sie bewirken, hängt
  // von der Art des gewählten Eintrags ab (`applyChange`).
  const places = placeRefs(entry.places, ctx.shops)
  const removed = placeRefs(entry.removePlaces, ctx.shops)
  // Ein Ort eines Termins verknüpft nur bei genauem Namen (wie beim Anlegen).
  let location = c.text(placeText(entry.location).name, 500, 'location')
  const linked = exactPlace(location, ctx.shops)
  if (linked) location = linked.name
  const renamed =
    saidTitle !== '' && duplicateKey(saidTitle) !== duplicateKey(queryTitle)
      ? (c.text(saidTitle, TITLE_MAX, 'title') ?? null)
      : null
  const shift = Number.isInteger(entry.shiftMinutes) ? entry.shiftMinutes : 0

  const changes: DictationChangeValues = {
    ...EMPTY_CHANGE_VALUES,
    title: renamed,
    date,
    endDate,
    startTime: start.time,
    endTime: end?.time ?? null,
    durationMinutes: duration,
    allDay: entry.allDay ? true : null,
    location,
    placeId: linked?.id ?? null,
    fromDate,
    dueDate,
    quantity: c.text(entry.quantity, 50, 'quantity'),
    neededBy,
    shops: places.length > 0 ? places : null,
    removePlaces: removed.length > 0 ? removed : null,
    steps: appends ? said.steps : null,
    expectedOn,
    pickupUntil,
    sendBy,
    tracking: c.text(entry.tracking, 2000, 'tracking'),
    merchant: shopRef(entry.merchant, ctx.shops),
    pickupPlace: shopRef(entry.pickupPlace, ctx.shops),
    ready: entry.shipmentType === 'READY' ? true : null,
    noteAppend: c.text(
      asNote ? [entry.note, ...stepLines(stepLinesOf(said))].join('\n') : entry.note,
      2000,
      'note',
    ),
    shiftMinutes: shift === 0 ? null : Math.max(-525_600, Math.min(525_600, shift)),
  }

  const unsure: FlagMark = { level: 'UNSURE', code: 'MODEL_UNSURE', detail: null }
  for (const name of entry.unsure) {
    if (name === 'kind') {
      c.mark(['card'], [{ level: 'UNSURE', code: 'KIND_UNSURE', detail: null }])
      continue
    }
    const placed = c.placed.get(name)
    const fields = placed ?? [UNSURE_CHANGE[name] ?? (isTimeField(name) ? name : 'card')]
    c.mark(fields as DictationFlagField[], [unsure])
  }
  for (const fix of entry.recognitionFixes) {
    const heard = replaceEszett(fix.heard).trim()
    c.mark(['target'], [{ level: 'UNSURE', code: 'RECOGNITION_FIX', detail: `gehört: ‹${heard}›` }])
  }
  const hints: DictationHint[] = []
  const recurrence = replaceEszett(entry.recurrence).trim()
  if (recurrence !== '') {
    hints.push({ code: 'RECURRENCE', detail: clipText(recurrence, 100).text })
  }
  if (appends && said.repeated.length > 0) {
    hints.push({ code: 'STEPS_REPEATED', detail: clipText(said.repeated.join(', '), 100).text })
  }
  // An Bestehendes hängt das Diktat Schritte immer lose an.
  const order = appends ? saidOrder(entry) : null
  if (order !== null) hints.push({ code: 'LEFT_OUT', detail: order })

  return validateChangeDraft(
    {
      kind: 'CHANGE',
      title: queryTitle,
      fragment,
      flags: c.flags,
      hints,
      duplicate: null,
      op,
      // Unteraufgaben hat nur eine Aufgabe: dann nur unter Aufgaben suchen.
      targetKind: appends ? 'TASK' : TARGET_KIND[entry.targetKind],
      query: {
        title: queryTitle,
        day: targetDay,
        dayFlexible: targetDay !== null && FLEXIBLE_BASES.has(entry.targetDate.basis),
        time: targetTime,
        shop: shopText === '' ? null : clipText(shopText, 100).text,
      },
      candidates: [],
      targetState: 'NONE',
      targetId: null,
      changes,
    },
    { today: ctx.today, shops: ctx.shops },
  )
}

function isTimeField(name: string): boolean {
  return name === 'startTime' || name === 'endTime'
}

/** Die Suche eintragen: Kandidaten, Zustand, Wahl; danach neu prüfen. */
export function withTargets(
  draft: DictationChangeDraft,
  ranked: {
    candidates: DictationTargetCandidate[]
    targetState: DictationChangeDraft['targetState']
    targetId: string | null
  },
  ctx: { today?: PlainDate; shops?: ShopNames } = {},
): DictationChangeDraft {
  return validateChangeDraft({ ...draft, ...ranked }, ctx)
}

/**
 * Neuprüfung einer Änderungskarte mit der Antwort von `POST /targets`
 * (`docs/spec-diktat-aendern.md`, 9.3): gleicher gewählter Eintrag mit
 * gleichem «vorher» → nichts; «vorher» anders → Kandidat ersetzen, gelb
 * «inzwischen geändert», Haken weg; gewählter weg → rot «nicht mehr
 * vorhanden», neue Kandidaten zur Wahl; ohne Wahl → Kandidaten ersetzen,
 * aber **nie** selbst einen wählen: eine Karte, die rot «Eintrag wählen»
 * zeigte, darf nicht still (etwa direkt vor dem Übernehmen) auf einen
 * Eintrag springen, den die Person nie gesehen hat.
 */
export function recheckChange(
  draft: DictationChangeDraft,
  result: {
    candidates: DictationTargetCandidate[]
    targetState: DictationChangeDraft['targetState']
    targetId: string | null
    targetGone: boolean
  },
  ctx: { today?: PlainDate; shops?: ShopNames } = {},
): { draft: DictationChangeDraft; lostCheck: boolean } {
  const flags = draft.flags.filter((f) => f.code !== 'TARGET_GONE')
  if (draft.targetId === null) {
    const next = validateChangeDraft(
      {
        ...draft,
        flags,
        candidates: result.candidates,
        targetState: result.candidates.length > 0 ? 'AMBIGUOUS' : 'NONE',
        targetId: null,
      },
      ctx,
    )
    return { draft: next, lostCheck: false }
  }
  if (result.targetGone) {
    const next = validateChangeDraft(
      {
        ...draft,
        flags: addFlag(
          flags.filter((f) => f.code !== 'TARGET_CHANGED'),
          'target',
          { level: 'INVALID', code: 'TARGET_GONE', detail: null },
        ),
        candidates: result.candidates,
        targetState: result.candidates.length > 0 ? 'AMBIGUOUS' : 'NONE',
        targetId: null,
      },
      ctx,
    )
    return { draft: next, lostCheck: false }
  }
  const old = selectedCandidate(draft)
  const fresh = result.candidates.find((c) => c.entityId === draft.targetId) ?? null
  if (fresh === null) {
    return { draft: validateChangeDraft({ ...draft, flags }, ctx), lostCheck: false }
  }
  const addsSteps = draft.changes.steps !== null
  const changed =
    old === null || compared(old.before, addsSteps) !== compared(fresh.before, addsSteps)
  const candidates = result.candidates
  const next = validateChangeDraft(
    {
      ...draft,
      flags: changed
        ? addFlag(flags, 'target', { level: 'UNSURE', code: 'TARGET_CHANGED', detail: null })
        : flags,
      candidates,
      targetState: draft.targetState === 'NONE' ? 'FOUND' : draft.targetState,
    },
    ctx,
  )
  return { draft: next, lostCheck: changed }
}

/**
 * Was für «inzwischen geändert» zählt: nicht die offenen Unteraufgaben (sie
 * dienen nur dem Hinweis «gibt es schon»), und die Elternaufgabe nur, wenn
 * die Karte Unteraufgaben anhängt.
 */
function compared(before: DictationTargetSnapshot, addsSteps: boolean): string {
  if (before.kind !== 'TASK') return canonical(before)
  const { openSteps: _openSteps, parent, ...rest } = before
  void _openSteps
  return canonical(addsSteps ? { ...rest, parentId: parent?.id ?? null } : rest)
}

/** Einen Kandidaten wählen: Marken «wählen», «weg», «geändert» fallen. */
export function chooseTarget(
  draft: DictationChangeDraft,
  entityId: string,
  ctx: { today?: PlainDate; shops?: ShopNames } = {},
): DictationChangeDraft {
  if (!draft.candidates.some((c) => c.entityId === entityId)) return draft
  const flags = draft.flags.filter(
    (f) => !['TARGET_GONE', 'TARGET_CHANGED', 'TARGET_CHOOSE', 'STEPS_MEANT'].includes(f.code),
  )
  return validateChangeDraft({ ...draft, flags, targetId: entityId }, ctx)
}

/** Der gewählte Kandidat oder `null`. */
export function selectedCandidate(draft: DictationChangeDraft): DictationTargetCandidate | null {
  if (draft.targetId === null) return null
  return draft.candidates.find((c) => c.entityId === draft.targetId) ?? null
}

// ── «Nachher» rechnen ────────────────────────────────────────────────────────

export interface AppliedChange {
  /** `null` bei DELETE. */
  after: DictationTargetSnapshot | null
  touched: TouchedField[]
  flags: DictationFlag[]
  hints: DictationHint[]
  /** Die Zeile, die an Beschreibung bzw. Notiz angehängt wird. */
  noteAppend: string | null
  /** Unteraufgaben, die neu entstehen (ohne schon vorhandene). */
  steps: string[]
}

type ShopNames = ReadonlyArray<{ id: string; name?: string }>
/** Ein Ort im Schnappschuss (`shopId` leer = neu). */
type PlaceName = { shopId: string; name: string; online?: boolean }

class Marks {
  flags: DictationFlag[] = []
  hints: DictationHint[] = []
  add(
    field: DictationFlagField,
    level: FlagMark['level'],
    code: DictationFlagCode,
    detail: string | null = null,
  ) {
    this.flags = addFlag(this.flags, field, { level, code, detail })
  }
}

function wall(date: PlainDate, time: string): Date {
  return resolveWallClock({
    year: Number(date.slice(0, 4)),
    month: Number(date.slice(5, 7)),
    day: Number(date.slice(8, 10)),
    hour: Number(time.slice(0, 2)),
    minute: Number(time.slice(3, 5)),
    second: 0,
  })
}

const pad2 = (n: number) => String(n).padStart(2, '0')
function clockOf(instant: Date): string {
  const w = wallClockOf(instant)
  return `${pad2(w.hour)}:${pad2(w.minute)}`
}

/** Wanduhrzeit um `minutes` verschieben (nominal), dann über `resolveWallClock` (Zeitumstellung). */
function shiftWall(date: PlainDate, time: string, minutes: number): Date {
  const total = (clockMinutesOf(time) ?? 0) + minutes
  const days = Math.floor(total / 1440)
  return wall(addPlainDays(date, days), clockTimeOf(total))
}

/** Ganze Tage einer Verschiebung; nicht ganz → Marke «auf ganze Tage gerundet». */
function shiftDays(minutes: number, marks: Marks, field: DictationFlagField): number {
  if (minutes % 1440 !== 0) marks.add(field, 'UNSURE', 'SHIFT_ROUNDED')
  return Math.round(minutes / 1440)
}

function sameTiming(a: EventSnapshot, b: EventSnapshot): boolean {
  return (
    a.allDay === b.allDay &&
    a.date === b.date &&
    a.endDate === b.endDate &&
    a.startTime === b.startTime &&
    a.endTime === b.endTime
  )
}

function noteLines(lines: ReadonlyArray<string | null>): string | null {
  const kept = lines.map((l) => (l ?? '').trim()).filter((l) => l !== '')
  return kept.length === 0 ? null : clipText(kept.join('\n'), 2000).text
}

function applyEvent(
  b: EventSnapshot,
  ch: DictationChangeValues,
  m: Marks,
  shops: ShopNames,
): EventSnapshot {
  const a: EventSnapshot = { ...b }
  let newDate = ch.date
  if (newDate === null) {
    const other =
      ch.fromDate ?? ch.dueDate ?? ch.neededBy ?? ch.expectedOn ?? ch.pickupUntil ?? ch.sendBy
    if (other !== null) {
      newDate = other
      m.add('date', 'UNSURE', 'MODEL_UNSURE', DETAIL_OTHER_FIELD)
    }
  }
  let shift = ch.shiftMinutes
  if (shift !== null && (newDate !== null || ch.startTime !== null)) {
    m.add('date', 'UNSURE', 'MODEL_UNSURE', DETAIL_SHIFT_IGNORED)
    shift = null
  }

  if (ch.allDay && !b.allDay) {
    a.allDay = true
    a.startTime = null
    a.endTime = null
    a.date = newDate ?? b.date
    a.endDate = ch.endDate !== null && ch.endDate > a.date ? ch.endDate : null
  } else if (b.allDay && ch.startTime === null) {
    if (newDate !== null) {
      const span = b.endDate ? plainDaysBetween(b.date, b.endDate) : 0
      a.date = newDate
      a.endDate = ch.endDate ?? (span > 0 ? addPlainDays(newDate, span) : null)
    } else if (ch.endDate !== null) {
      a.endDate = ch.endDate === a.date ? null : ch.endDate
    } else if (shift !== null) {
      const days = shiftDays(shift, m, 'date')
      a.date = addPlainDays(b.date, days)
      a.endDate = b.endDate ? addPlainDays(b.endDate, days) : null
    }
  } else if (shift !== null && !b.allDay && b.startTime !== null && b.endTime !== null) {
    const start = shiftWall(b.date, b.startTime, shift)
    const end = shiftWall(b.endDate ?? b.date, b.endTime, shift)
    a.date = localDateOf(start)
    a.startTime = clockOf(start)
    const endDay = localDateOf(end)
    a.endTime = clockOf(end)
    a.endDate = endDay !== a.date ? endDay : null
  } else if (
    newDate !== null ||
    ch.startTime !== null ||
    ch.endTime !== null ||
    ch.durationMinutes !== null ||
    ch.endDate !== null
  ) {
    const day = newDate ?? b.date
    const start = ch.startTime ?? b.startTime
    if (start !== null) {
      const startMin = clockMinutesOf(start) ?? 0
      const before =
        !b.allDay && b.startTime !== null && b.endTime !== null
          ? plainDaysBetween(b.date, b.endDate ?? b.date) * 1440 +
            (clockMinutesOf(b.endTime) ?? 0) -
            (clockMinutesOf(b.startTime) ?? 0)
          : null
      let endTotal: number | null
      if (ch.endTime !== null) {
        const endDay = ch.endDate ?? day
        endTotal = plainDaysBetween(day, endDay) * 1440 + (clockMinutesOf(ch.endTime) ?? 0)
        if (ch.endDate === null && endTotal < startMin) {
          endTotal += 1440
          m.add('endTime', 'UNSURE', 'NEXT_DAY')
        }
      } else if (ch.durationMinutes !== null) {
        endTotal = startMin + ch.durationMinutes
      } else if (before !== null) {
        endTotal = startMin + before
      } else {
        // Ein ganztägiger Termin bekommt eine Uhrzeit: Das Ende wird gefragt, nie angenommen.
        endTotal = null
        m.add('endTime', 'INVALID', 'END_MISSING')
      }
      a.allDay = false
      a.date = day
      a.startTime = start
      a.endTime = endTotal === null ? null : clockTimeOf(endTotal)
      const endDay = endTotal === null ? day : addPlainDays(day, Math.floor(endTotal / 1440))
      a.endDate = endDay !== day ? endDay : null
    }
  }

  if (a.allDay) {
    if (a.endDate !== null && a.endDate < a.date) m.add('endDate', 'INVALID', 'END_BEFORE_START')
  } else if (a.startTime !== null && a.endTime !== null) {
    if (wall(a.endDate ?? a.date, a.endTime) < wall(a.date, a.startTime)) {
      m.add('endTime', 'INVALID', 'END_BEFORE_START')
    }
  }
  if (ch.title !== null) a.title = ch.title
  /*
   * Der Ort (Paket D1): `location` mit `placeId` = Ort aus der Liste, ohne =
   * freier Ort. Nennt die KI den Ort nur als Ort (`shops`), gilt der erste;
   * ein unbekannter bleibt ein freier Ort (Termine legen keine Orte an).
   */
  if (ch.location !== null) {
    a.location = ch.location
    a.placeId = ch.placeId ?? null
  } else if (ch.shops !== null && ch.shops[0]) {
    const first = ch.shops[0]
    if (first.kind === 'AMBIGUOUS') {
      m.add('location', 'INVALID', 'SHOP_AMBIGUOUS')
    } else if (first.kind === 'MATCH') {
      a.location = shops.find((s) => s.id === first.shopId)?.name ?? a.location
      a.placeId = first.shopId
    } else {
      a.location = first.newShop
      a.placeId = null
    }
  }
  return a
}

/** Ein Ort aus der Liste bzw. ein neuer, als Eintrag im Schnappschuss. */
function namedPlace(ref: DictationShopRef, shops: ShopNames): PlaceName | null {
  return shopNameOf(ref, shops)
}

const placeKey = (place: PlaceName) =>
  place.shopId !== '' ? `id:${place.shopId}` : `neu:${foldGerman(place.name.trim())}`

function byName(a: PlaceName, b: PlaceName): number {
  return a.name.localeCompare(b.name, 'de-CH') || a.shopId.localeCompare(b.shopId)
}

/**
 * Wegfallende Orte (`removePlaces`) in einer Liste finden: ein bekannter Ort
 * über seine Kennung, ein mehrdeutiger über die Kandidaten, die die Liste
 * trägt, ein unbekannter Name («nicht in Wetzikon») über den einen Ort der
 * Liste, dessen Name ihn enthält. Was nicht eindeutig passt, bleibt.
 */
function withoutPlaces(
  list: readonly PlaceName[],
  removed: readonly DictationShopRef[] | null,
): PlaceName[] {
  if (removed === null) return [...list]
  let out = [...list]
  for (const ref of removed) {
    let hits: PlaceName[]
    if (ref.kind === 'MATCH') hits = out.filter((p) => p.shopId === ref.shopId)
    else if (ref.kind === 'AMBIGUOUS') hits = out.filter((p) => ref.shopIds.includes(p.shopId))
    else {
      const wanted = foldGerman(ref.newShop.trim())
      hits = out.filter((p) => foldGerman(p.name).includes(wanted))
    }
    if (hits.length === 1) out = out.filter((p) => p !== hits[0])
  }
  return out
}

/**
 * Mögliche Orte einer Aufgabe ändern (Entscheid 12): genannte kommen dazu,
 * `removePlaces` fallen weg. Ein Ort eines Termins aus der Liste
 * (`location` mit `placeId`) gilt bei einer Aufgabe als genannter Ort.
 */
function applyTaskPlaces(
  b: TaskSnapshot,
  ch: DictationChangeValues,
  m: Marks,
  shops: ShopNames,
): PlaceName[] {
  const added: DictationShopRef[] = [...(ch.shops ?? [])]
  if (added.length === 0 && ch.location !== null && ch.placeId) {
    added.push({ kind: 'MATCH', shopId: ch.placeId })
  }
  const current = b.places ?? []
  if (added.length === 0 && ch.removePlaces === null) return current
  if (added.some((ref) => ref.kind === 'AMBIGUOUS')) {
    m.add('places', 'INVALID', 'SHOP_AMBIGUOUS')
    return current
  }
  const next = withoutPlaces(current, ch.removePlaces)
  for (const ref of added) {
    const named = namedPlace(ref, shops)
    if (named && !next.some((p) => placeKey(p) === placeKey(named))) next.push(named)
  }
  next.sort(byName)
  const changed = canonical(placeIdsOf(next)) !== canonical(placeIdsOf(current))
  if (changed && b.errand) m.add('places', 'INVALID', 'PLACES_ERRAND')
  if (next.length > MAX_TASK_PLACES) m.add('places', 'INVALID', 'PLACES_TOO_MANY')
  return next
}

/**
 * Unteraufgaben anhängen: Es gibt genau eine Ebene, zu einer Unteraufgabe
 * Gesagtes kommt deshalb zu ihrer Elternaufgabe. Gleichnamige offene
 * entstehen nicht nochmals.
 */
function applySteps(b: TaskSnapshot, ch: DictationChangeValues, m: Marks): string[] {
  if ((ch.steps ?? null) === null) return []
  const { added, known } = splitKnownSteps(ch.steps ?? [], b.openSteps ?? [])
  if (added.length > DICTATION_MAX_STEPS) m.add('steps', 'INVALID', 'STEPS_TOO_MANY')
  if (b.parent) {
    m.hints.push({ code: 'STEPS_TO_PARENT', detail: clipText(b.parent.title, 100).text })
  }
  if (known.length > 0) {
    m.hints.push({ code: 'STEPS_KNOWN', detail: clipText(known.join(', '), 100).text })
  }
  return added
}

function applyTask(
  b: TaskSnapshot,
  ch: DictationChangeValues,
  m: Marks,
  shops: ShopNames,
): {
  after: TaskSnapshot
  note: string | null
} {
  const a: TaskSnapshot = { ...b }
  const sameDay = b.fromDate !== null && b.fromDate === b.dueDate
  if (ch.fromDate !== null || ch.dueDate !== null) {
    if (ch.fromDate !== null && ch.dueDate !== null) {
      a.fromDate = ch.fromDate
      a.dueDate = ch.dueDate
    } else if (ch.dueDate !== null) {
      a.dueDate = ch.dueDate
      if (sameDay) a.fromDate = ch.dueDate
    } else if (ch.fromDate !== null) {
      a.fromDate = ch.fromDate
      if (sameDay) a.dueDate = ch.fromDate
    }
  } else {
    const other = ch.date ?? ch.neededBy ?? ch.expectedOn ?? ch.pickupUntil ?? ch.sendBy
    if (other !== null) {
      a.fromDate = other
      a.dueDate = other
      m.add('dueDate', 'UNSURE', 'MODEL_UNSURE', DETAIL_OTHER_FIELD)
    } else if (ch.shiftMinutes !== null && (b.fromDate !== null || b.dueDate !== null)) {
      const days = shiftDays(ch.shiftMinutes, m, b.dueDate !== null ? 'dueDate' : 'fromDate')
      a.fromDate = b.fromDate ? addPlainDays(b.fromDate, days) : null
      a.dueDate = b.dueDate ? addPlainDays(b.dueDate, days) : null
    }
  }
  if (a.fromDate !== null && a.dueDate !== null && a.fromDate > a.dueDate) {
    m.add('fromDate', 'INVALID', 'FROM_AFTER_DUE')
  }
  if (ch.durationMinutes !== null) a.estimatedMinutes = ch.durationMinutes
  if (ch.title !== null) a.title = ch.title
  a.places = applyTaskPlaces(b, ch, m, shops)
  const placeAsLocation = ch.location !== null && ch.placeId !== null && ch.shops === null
  // Uhrzeit und ein freier Ort einer Aufgabe: als Zeilen in die Beschreibung (wie beim Anlegen).
  let timeLine: string | null = null
  if (ch.startTime !== null) {
    timeLine = ch.endTime ? `um ${ch.startTime} bis ${ch.endTime}` : `um ${ch.startTime}`
    m.hints.push({ code: 'TASK_TIME', detail: ch.startTime })
  }
  const note = noteLines([
    ch.noteAppend,
    timeLine,
    ch.location !== null && !placeAsLocation ? `Ort: ${ch.location}` : null,
  ])
  return { after: a, note }
}

function shopNameOf(ref: DictationShopRef, shops: ShopNames): PlaceName | null {
  if (ref.kind === 'MATCH') {
    return { shopId: ref.shopId, name: shops.find((s) => s.id === ref.shopId)?.name ?? '' }
  }
  if (ref.kind === 'NEW') {
    return ref.online
      ? { shopId: '', name: ref.newShop, online: true }
      : { shopId: '', name: ref.newShop }
  }
  return null
}

function applyItem(
  b: ItemSnapshot,
  ch: DictationChangeValues,
  m: Marks,
  shops: ShopNames,
): ItemSnapshot {
  const a: ItemSnapshot = { ...b }
  if (ch.neededBy !== null) {
    a.neededBy = ch.neededBy
  } else {
    const other =
      ch.dueDate ?? ch.date ?? ch.fromDate ?? ch.expectedOn ?? ch.pickupUntil ?? ch.sendBy
    if (other !== null) {
      a.neededBy = other
      m.add('neededBy', 'UNSURE', 'MODEL_UNSURE', DETAIL_OTHER_FIELD)
    } else if (ch.shiftMinutes !== null && b.neededBy !== null) {
      a.neededBy = addPlainDays(b.neededBy, shiftDays(ch.shiftMinutes, m, 'neededBy'))
    }
  }
  if (ch.quantity !== null) a.quantity = ch.quantity
  if (ch.title !== null) a.title = ch.title
  if (ch.shops !== null) {
    if (ch.shops.some((ref) => ref.kind === 'AMBIGUOUS')) {
      m.add('shops', 'INVALID', 'SHOP_AMBIGUOUS')
    } else {
      const next: PlaceName[] = []
      for (const ref of ch.shops) {
        const named = shopNameOf(ref, shops)
        if (named && !next.some((s) => s.shopId === named.shopId && s.name === named.name)) {
          next.push(named)
        }
      }
      a.shops = next
    }
  }
  // «nicht bei der Migros» (Paket D1): der Ort fällt weg, die Reihenfolge bleibt.
  if (ch.removePlaces !== null) a.shops = withoutPlaces(a.shops, ch.removePlaces)
  return a
}

const SHIPMENT_TARGET = {
  EXPECTED: 'expectedOn',
  READY: 'pickupUntil',
  RETURN: 'sendBy',
  SEND: 'sendBy',
} as const

function applyShipment(
  b: ShipmentSnapshot,
  ch: DictationChangeValues,
  m: Marks,
  shops: ShopNames,
): ShipmentSnapshot {
  const a: ShipmentSnapshot = { ...b }
  if (ch.ready !== null) {
    if (b.shipmentType !== 'EXPECTED' || b.done) m.add('op', 'INVALID', 'NOT_FOR_KIND')
    else a.shipmentType = 'READY'
  }
  const incoming = a.shipmentType === 'EXPECTED' || a.shipmentType === 'READY'
  if (incoming) {
    if (ch.expectedOn !== null) a.expectedOn = ch.expectedOn
    if (ch.pickupUntil !== null) a.pickupUntil = ch.pickupUntil
    if (ch.sendBy !== null) m.add('sendBy', 'INVALID', 'WRONG_FOR_SHIPMENT_TYPE')
  } else {
    if (ch.sendBy !== null) a.sendBy = ch.sendBy
    if (ch.expectedOn !== null) m.add('expectedOn', 'INVALID', 'WRONG_FOR_SHIPMENT_TYPE')
    if (ch.pickupUntil !== null) m.add('pickupUntil', 'INVALID', 'WRONG_FOR_SHIPMENT_TYPE')
  }
  const target = SHIPMENT_TARGET[a.shipmentType]
  const said =
    target === 'expectedOn' ? ch.expectedOn : target === 'pickupUntil' ? ch.pickupUntil : ch.sendBy
  if (said === null) {
    const other = ch.date ?? ch.dueDate ?? ch.fromDate ?? ch.neededBy
    if (other !== null) {
      a[target] = other
      m.add(target, 'UNSURE', 'MODEL_UNSURE', DETAIL_OTHER_FIELD)
    } else if (ch.shiftMinutes !== null && b[target] !== null) {
      a[target] = addPlainDays(b[target] as PlainDate, shiftDays(ch.shiftMinutes, m, target))
    }
  }
  if (ch.tracking !== null) a.tracking = ch.tracking
  if (ch.title !== null) a.title = ch.title
  if (ch.merchant !== null) {
    if (ch.merchant.kind === 'AMBIGUOUS') m.add('merchant', 'INVALID', 'SHOP_AMBIGUOUS')
    else a.merchant = shopNameOf(ch.merchant, shops)
  }
  if (ch.pickupPlace !== null) {
    if (ch.pickupPlace.kind === 'AMBIGUOUS') m.add('pickupPlace', 'INVALID', 'SHOP_AMBIGUOUS')
    else a.pickupPlace = shopNameOf(ch.pickupPlace, shops)
  }
  return a
}

/**
 * JSON mit sortierten Schlüsseln: Schnappschüsse kommen auch aus `jsonb`
 * zurück, das die Reihenfolge der Schlüssel nicht bewahrt.
 */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
        )
      : inner,
  )
}

/** Orte zum Vergleich: Kennung bzw. Name eines neuen, ohne Reihenfolge (fehlt bei älteren: leer). */
function placeIdsOf(places: readonly PlaceName[] | undefined): string[] {
  return (places ?? []).map(placeKey).sort()
}

/** Welche Felder sich zwischen zwei Schnappschüssen derselben Art unterscheiden. */
function diffTouched(b: DictationTargetSnapshot, a: DictationTargetSnapshot): TouchedField[] {
  const out: TouchedField[] = []
  const differs = (x: unknown, y: unknown) => canonical(x) !== canonical(y)
  if (a.title !== b.title) out.push('title')
  if (a.kind === 'EVENT' && b.kind === 'EVENT') {
    if (!sameTiming(a, b)) out.push('timing')
    if (a.location !== b.location || (a.placeId ?? null) !== (b.placeId ?? null)) {
      out.push('location')
    }
  }
  if (a.kind === 'TASK' && b.kind === 'TASK') {
    if (a.fromDate !== b.fromDate || a.dueDate !== b.dueDate) out.push('dates')
    if (a.estimatedMinutes !== b.estimatedMinutes) out.push('estimatedMinutes')
    if (differs(placeIdsOf(a.places), placeIdsOf(b.places))) out.push('places')
    if (differs(a.openSteps ?? [], b.openSteps ?? [])) out.push('steps')
  }
  if (a.kind === 'ITEM' && b.kind === 'ITEM') {
    if (a.quantity !== b.quantity) out.push('quantity')
    if (a.neededBy !== b.neededBy) out.push('neededBy')
    if (differs(a.shops, b.shops)) out.push('shops')
  }
  if (a.kind === 'SHIPMENT' && b.kind === 'SHIPMENT') {
    if (a.shipmentType !== b.shipmentType) out.push('ready')
    if (a.expectedOn !== b.expectedOn) out.push('expectedOn')
    if (a.pickupUntil !== b.pickupUntil) out.push('pickupUntil')
    if (a.sendBy !== b.sendBy) out.push('sendBy')
    if (a.tracking !== b.tracking) out.push('tracking')
    if (differs(a.merchant, b.merchant)) out.push('merchant')
    if (differs(a.pickupPlace, b.pickupPlace)) out.push('pickupPlace')
  }
  return out
}

/** Neue Daten in der Vergangenheit: rot wie beim Anlegen. */
function pastMarks(
  after: DictationTargetSnapshot,
  touched: readonly TouchedField[],
  today: PlainDate,
  m: Marks,
): void {
  const check = (field: DictationFlagField, value: PlainDate | null) => {
    if (value !== null && value < today) m.add(field, 'PAST', 'PAST')
  }
  switch (after.kind) {
    case 'EVENT':
      if (touched.includes('timing')) check('date', after.date)
      break
    case 'TASK':
      if (touched.includes('dates')) check('dueDate', after.dueDate)
      break
    case 'ITEM':
      if (touched.includes('neededBy')) check('neededBy', after.neededBy)
      break
    case 'SHIPMENT':
      if (touched.includes('expectedOn')) check('expectedOn', after.expectedOn)
      if (touched.includes('pickupUntil')) check('pickupUntil', after.pickupUntil)
      if (touched.includes('sendBy')) check('sendBy', after.sendBy)
      break
  }
}

/**
 * «Nachher» für einen Kandidaten (Regeln in `docs/spec-diktat-aendern.md`,
 * Tabelle 7.5), mit den berührten Feldern und den Marken der Karte.
 */
export function applyChange(
  before: DictationTargetSnapshot,
  op: DictationChangeOp,
  changes: DictationChangeValues,
  ctx: { shops?: ShopNames; today?: PlainDate } = {},
): AppliedChange {
  const m = new Marks()
  const shops = ctx.shops ?? []
  if (op === 'DELETE') {
    if (before.kind === 'EVENT' && before.deliveryWindow) m.add('op', 'INVALID', 'DELIVERY_WINDOW')
    return { after: null, touched: [], flags: m.flags, hints: m.hints, noteAppend: null, steps: [] }
  }
  if (op === 'DONE') {
    let after: DictationTargetSnapshot
    switch (before.kind) {
      case 'TASK':
        after = { ...before, statusCategory: 'DONE' }
        break
      case 'EVENT':
        after = { ...before, status: 'COMPLETED' }
        break
      case 'ITEM':
        after = { ...before, acquired: true }
        break
      case 'SHIPMENT':
        after = { ...before, done: true }
        break
    }
    return {
      after,
      touched: ['status'],
      flags: m.flags,
      hints: m.hints,
      noteAppend: null,
      steps: [],
    }
  }

  let after: DictationTargetSnapshot
  let note = changes.noteAppend
  let steps: string[] = []
  switch (before.kind) {
    case 'EVENT':
      after = applyEvent(before, changes, m, shops)
      break
    case 'TASK': {
      const applied = applyTask(before, changes, m, shops)
      steps = applySteps(before, changes, m)
      after = { ...applied.after, openSteps: [...(before.openSteps ?? []), ...steps] }
      note = applied.note
      break
    }
    case 'ITEM':
      after = applyItem(before, changes, m, shops)
      break
    case 'SHIPMENT':
      after = applyShipment(before, changes, m, shops)
      break
  }
  const saidSteps = (changes.steps ?? null) !== null
  if (saidSteps && before.kind !== 'TASK') m.add('steps', 'INVALID', 'NOT_FOR_KIND')
  const touched = diffTouched(before, after)
  if (note !== null && note.trim() !== '') touched.push('note')
  else note = null
  if (touched.length === 0 && !m.flags.some((f) => f.level === 'INVALID')) {
    if (saidSteps) m.add('steps', 'INVALID', 'STEPS_EXIST')
    else m.add('card', 'INVALID', 'CHANGE_EMPTY')
  }
  if (ctx.today !== undefined) pastMarks(after, touched, ctx.today, m)
  return { after, touched, flags: m.flags, hints: m.hints, noteAppend: note, steps }
}

/**
 * Stimmen die berührten Felder überein? (E6) Notiz und Unteraufgaben werden
 * gesondert geprüft: Eine weitere Unteraufgabe daneben ist kein Konflikt.
 */
export function sameTouched(
  a: DictationTargetSnapshot,
  b: DictationTargetSnapshot,
  touched: readonly TouchedField[],
): boolean {
  if (a.kind !== b.kind) return false
  const diff = new Set<TouchedField>(diffTouched(b, a))
  return touched.every((field) => {
    if (field === 'note' || field === 'steps') return true
    if (field === 'status') return statusOf(a) === statusOf(b)
    return !diff.has(field)
  })
}

/** Der Zustand, den DONE ändert. */
export function statusOf(snapshot: DictationTargetSnapshot): string {
  switch (snapshot.kind) {
    case 'TASK':
      return snapshot.statusCategory === 'DONE' || snapshot.statusCategory === 'CANCELLED'
        ? 'CLOSED'
        : 'OPEN'
    case 'EVENT':
      return snapshot.status
    case 'ITEM':
      return snapshot.acquired ? 'ACQUIRED' : 'OPEN'
    case 'SHIPMENT':
      return snapshot.done ? 'DONE' : 'OPEN'
  }
}

/** Ist der Eintrag schon im Zielzustand der Operation DONE? */
export function alreadyDone(snapshot: DictationTargetSnapshot): boolean {
  switch (snapshot.kind) {
    case 'TASK':
      return snapshot.statusCategory === 'DONE' || snapshot.statusCategory === 'CANCELLED'
    case 'EVENT':
      return snapshot.status === 'COMPLETED'
    case 'ITEM':
      return snapshot.acquired
    case 'SHIPMENT':
      return snapshot.done
  }
}

// ── Requests an die Fachdienste ──────────────────────────────────────────────

/** Ein Ort im Request: bestehend oder neu (legt der Server an, online nur wenn erkannt). */
export type DictationChangeShopInput = { shopId: string } | { newShop: string; online?: boolean }

export interface TaskChangeUpdate {
  title?: string
  earliestStartAt?: string | null
  /** Beginn des gemeinten Tages; `normalizeTaskDate` macht auf dem Server die exklusive Grenze daraus. */
  latestEndAt?: string | null
  estimatedDurationMinutes?: number | null
  /** Die möglichen Orte nachher, ganz (der Server macht daraus `placeIds`). */
  places?: DictationChangeShopInput[]
}
export interface EventChangeUpdate {
  title?: string
  location?: string | null
  /** Nur mit `location`: der Ort aus der Liste bzw. `null` = freier Ort. */
  placeId?: string | null
  isAllDay?: boolean
  startsAt?: string | null
  endsAt?: string | null
  startDate?: PlainDate | null
  endDate?: PlainDate | null
}
export interface ItemChangeUpdate {
  name?: string
  quantity?: string | null
  neededBy?: PlainDate | null
  shops?: DictationChangeShopInput[]
}
export interface ShipmentChangeUpdate {
  title?: string
  tracking?: string | null
  expectedOn?: PlainDate | null
  pickupUntil?: PlainDate | null
  sendBy?: PlainDate | null
  shopId?: DictationChangeShopInput | null
  pickupShopId?: DictationChangeShopInput | null
}

export type DictationChangeAction =
  | {
      kind: 'TASK'
      op: 'UPDATE'
      update: TaskChangeUpdate
      noteAppend: string | null
      /** Titel der Unteraufgaben, die dazukommen. */
      steps?: string[]
    }
  | { kind: 'EVENT'; op: 'UPDATE'; update: EventChangeUpdate; noteAppend: string | null }
  | { kind: 'ITEM'; op: 'UPDATE'; update: ItemChangeUpdate; noteAppend: string | null }
  | {
      kind: 'SHIPMENT'
      op: 'UPDATE'
      update: ShipmentChangeUpdate
      /** «Liegt bereit» (E4): über `markReady`. */
      ready: boolean
      noteAppend: string | null
    }
  | { kind: DictationEntityKind; op: 'DONE' | 'DELETE' }

export type ChangeRequestResult =
  | {
      ok: true
      action: DictationChangeAction
      after: DictationTargetSnapshot | null
      touched: TouchedField[]
    }
  | { ok: false; issues: Array<{ path: string; message: string }> }

function shopInputOf(named: PlaceName | null): DictationChangeShopInput | null {
  if (named === null) return null
  if (named.shopId !== '') return { shopId: named.shopId }
  return named.online ? { newShop: named.name, online: true } : { newShop: named.name }
}

/** Update-Request, der die berührten Felder auf die Werte von `target` setzt. */
function updateFor(
  target: DictationTargetSnapshot,
  touched: readonly TouchedField[],
  noteAppend: string | null,
): DictationChangeAction {
  const has = (field: TouchedField) => touched.includes(field)
  switch (target.kind) {
    case 'TASK': {
      const update: TaskChangeUpdate = {}
      if (has('title')) update.title = target.title
      if (has('dates')) {
        update.earliestStartAt = target.fromDate
          ? startOfLocalDay(target.fromDate).toISOString()
          : null
        update.latestEndAt = target.dueDate ? startOfLocalDay(target.dueDate).toISOString() : null
      }
      if (has('estimatedMinutes')) update.estimatedDurationMinutes = target.estimatedMinutes
      if (has('places')) {
        update.places = (target.places ?? [])
          .map((p) => shopInputOf(p))
          .filter((p): p is DictationChangeShopInput => p !== null)
      }
      return { kind: 'TASK', op: 'UPDATE', update, noteAppend }
    }
    case 'EVENT': {
      const update: EventChangeUpdate = {}
      if (has('title')) update.title = target.title
      if (has('location')) {
        update.location = target.location
        // Ältere Rückgängig-Angaben kennen `placeId` nicht: dann nur der Text.
        if (target.placeId !== undefined) update.placeId = target.placeId
      }
      if (has('timing')) {
        if (target.allDay) {
          Object.assign(update, {
            isAllDay: true,
            startDate: target.date,
            endDate: target.endDate ?? target.date,
            startsAt: null,
            endsAt: null,
          })
        } else {
          Object.assign(update, {
            isAllDay: false,
            startDate: null,
            endDate: null,
            startsAt: wall(target.date, target.startTime ?? '00:00').toISOString(),
            endsAt: wall(target.endDate ?? target.date, target.endTime ?? '00:00').toISOString(),
          })
        }
      }
      return { kind: 'EVENT', op: 'UPDATE', update, noteAppend }
    }
    case 'ITEM': {
      const update: ItemChangeUpdate = {}
      if (has('title')) update.name = target.title
      if (has('quantity')) update.quantity = target.quantity
      if (has('neededBy')) update.neededBy = target.neededBy
      if (has('shops')) {
        update.shops = target.shops
          .map((s) => shopInputOf(s))
          .filter((s): s is DictationChangeShopInput => s !== null)
      }
      return { kind: 'ITEM', op: 'UPDATE', update, noteAppend }
    }
    case 'SHIPMENT': {
      const update: ShipmentChangeUpdate = {}
      if (has('title')) update.title = target.title
      if (has('tracking')) update.tracking = target.tracking
      if (has('expectedOn')) update.expectedOn = target.expectedOn
      if (has('pickupUntil')) update.pickupUntil = target.pickupUntil
      if (has('sendBy')) update.sendBy = target.sendBy
      if (has('merchant')) update.shopId = shopInputOf(target.merchant)
      if (has('pickupPlace')) update.pickupShopId = shopInputOf(target.pickupPlace)
      return { kind: 'SHIPMENT', op: 'UPDATE', update, ready: has('ready'), noteAppend }
    }
  }
}

/**
 * Request(s) an die Fachdienste für eine Änderungskarte, gerechnet auf dem
 * Schnappschuss `before` (beim Übernehmen: dem **aktuellen**). Rote Marken
 * halten den Eintrag zurück.
 */
export function changeToRequest(
  before: DictationTargetSnapshot,
  op: DictationChangeOp,
  changes: DictationChangeValues,
  ctx: { shops?: ShopNames } = {},
): ChangeRequestResult {
  const applied = applyChange(before, op, changes, { shops: ctx.shops })
  const red = applied.flags.filter((f) => f.level === 'INVALID')
  if (red.length > 0) {
    return {
      ok: false,
      issues: red.map((f) => ({ path: f.field, message: flagMessage(f.code) })),
    }
  }
  if (op !== 'UPDATE') {
    return {
      ok: true,
      action: { kind: before.kind, op },
      after: applied.after,
      touched: applied.touched,
    }
  }
  const action = updateFor(applied.after!, applied.touched, applied.noteAppend)
  return {
    ok: true,
    action:
      action.kind === 'TASK' && action.op === 'UPDATE' && applied.steps.length > 0
        ? { ...action, steps: applied.steps }
        : action,
    after: applied.after,
    touched: applied.touched,
  }
}

/**
 * Update-Request, der die berührten Felder auf `before` zurücksetzt
 * (Rückgängig). Angehängte Unteraufgaben entfernt der Server gesondert.
 */
export function revertRequest(
  before: DictationTargetSnapshot,
  touched: readonly TouchedField[],
): DictationChangeAction {
  return updateFor(
    before,
    touched.filter((f) => f !== 'note' && f !== 'status' && f !== 'ready'),
    null,
  )
}

// ── Anzeige ──────────────────────────────────────────────────────────────────

export interface ChangeSummaryLine {
  /** «Ort», «Menge», … ; `null` bei Zeit, Zustand und Löschen. */
  label: string | null
  from: string
  to: string
}

function dayText(date: PlainDate | null, today: PlainDate): string {
  return date === null ? '–' : formatDictationDay(date, today)
}

function eventTiming(e: EventSnapshot, today: PlainDate): string {
  const start = formatDictationDay(e.date, today)
  if (e.allDay) {
    return e.endDate && e.endDate > e.date
      ? `${start} – ${formatDictationDay(e.endDate, today)}`
      : start
  }
  if (e.endTime === null) return `${start}, ab ${e.startTime}`
  if (e.endDate && e.endDate !== e.date) {
    return `${start}, ${e.startTime} – ${formatDictationDay(e.endDate, today)}, ${e.endTime}`
  }
  return `${start}, ${e.startTime}–${e.endTime}`
}

function doneWord(before: DictationTargetSnapshot): string {
  switch (before.kind) {
    case 'TASK':
      return 'erledigt'
    case 'EVENT':
      return 'durchgeführt'
    case 'ITEM':
      return 'gekauft'
    case 'SHIPMENT':
      if (before.shipmentType === 'READY') return 'abgeholt'
      return before.shipmentType === 'EXPECTED' ? 'erhalten' : 'abgegeben'
  }
}

const EVENT_STATUS_TEXT: Record<EventSnapshot['status'], string> = {
  PROVISIONAL: 'provisorisch',
  PLANNED: 'geplant',
  COMPLETED: 'durchgeführt',
  NOT_COMPLETED: 'nicht durchgeführt',
}

const newPlaceText = (s: PlaceName) =>
  s.online ? `${s.name} (neuer Online-Ort)` : `${s.name} (neuer Ort)`
const shopsText = (shops: readonly PlaceName[] | undefined) =>
  !shops || shops.length === 0
    ? '–'
    : shops.map((s) => (s.shopId === '' ? newPlaceText(s) : s.name)).join(', ')
const shopText = (shop: PlaceName | null) =>
  shop === null ? '–' : shop.shopId === '' ? newPlaceText(shop) : shop.name
const text = (value: string | null) => (value === null || value === '' ? '–' : value)

/** Löschen eines Serienvorkommens: kein Papierkorb (siehe `changeSummary`). */
export const SERIES_SKIP_TEXT =
  'fällt aus (nur dieser Termin der Serie; 24 Stunden über «Rückgängig» zurückholbar)'

/**
 * «vorher → nachher» je Zeile: Termin verschoben in einer Zeile, Inhalt je
 * Feld, erledigt «offen → erledigt», Löschen «→ in den Papierkorb».
 */
export function changeSummary(
  before: DictationTargetSnapshot,
  op: DictationChangeOp,
  applied: AppliedChange,
  today: PlainDate,
): ChangeSummaryLine[] {
  if (op === 'DELETE') {
    // Ein Serienvorkommen wird übersprungen, nicht in den Papierkorb gelegt
    // (wie beim Absagen von Hand) — zurück nur über «Rückgängig».
    if (before.kind === 'EVENT' && before.seriesId !== null) {
      return [{ label: null, from: '', to: SERIES_SKIP_TEXT }]
    }
    return [{ label: null, from: '', to: 'in den Papierkorb (30 Tage wiederherstellbar)' }]
  }
  if (op === 'DONE') {
    const from = before.kind === 'EVENT' ? EVENT_STATUS_TEXT[before.status] : 'offen'
    return [{ label: null, from, to: doneWord(before) }]
  }
  const a = applied.after
  if (a === null) return []
  const lines: ChangeSummaryLine[] = []
  const has = (field: TouchedField) => applied.touched.includes(field)
  if (has('title')) lines.push({ label: 'Titel', from: before.title, to: a.title })
  if (before.kind === 'EVENT' && a.kind === 'EVENT') {
    if (has('timing')) {
      const sameDay =
        !before.allDay &&
        !a.allDay &&
        a.endTime !== null &&
        before.date === a.date &&
        !before.endDate &&
        !a.endDate
      lines.push(
        sameDay
          ? { label: null, from: eventTiming(before, today), to: `${a.startTime}–${a.endTime}` }
          : { label: null, from: eventTiming(before, today), to: eventTiming(a, today) },
      )
    }
    if (has('location')) {
      // Gleicher Text, nur die Verknüpfung ändert sich: sagen, was sich ändert.
      const linkOnly = (before.location ?? '') === (a.location ?? '') && a.location !== null
      const mark = (placeId: string | null | undefined) =>
        placeId ? ' (aus der Liste)' : ' (freier Ort)'
      lines.push(
        linkOnly
          ? {
              label: 'Ort',
              from: text(before.location) + mark(before.placeId),
              to: text(a.location) + mark(a.placeId),
            }
          : { label: 'Ort', from: text(before.location), to: text(a.location) },
      )
    }
  }
  if (before.kind === 'TASK' && a.kind === 'TASK') {
    if (has('dates')) {
      const wasOn = before.fromDate !== null && before.fromDate === before.dueDate
      const isOn = a.fromDate !== null && a.fromDate === a.dueDate
      if (wasOn && isOn) {
        lines.push({
          label: 'am',
          from: dayText(before.dueDate, today),
          to: dayText(a.dueDate, today),
        })
      } else {
        if (before.fromDate !== a.fromDate) {
          lines.push({
            label: 'ab',
            from: dayText(before.fromDate, today),
            to: dayText(a.fromDate, today),
          })
        }
        if (before.dueDate !== a.dueDate) {
          lines.push({
            label: 'bis',
            from: dayText(before.dueDate, today),
            to: dayText(a.dueDate, today),
          })
        }
      }
    }
    if (has('places')) {
      lines.push({ label: 'Orte', from: shopsText(before.places), to: shopsText(a.places) })
    }
    if (has('estimatedMinutes')) {
      const minutes = (v: number | null) => (v === null ? '–' : `${v} Min.`)
      lines.push({
        label: 'Dauer',
        from: minutes(before.estimatedMinutes),
        to: minutes(a.estimatedMinutes),
      })
    }
  }
  if (before.kind === 'ITEM' && a.kind === 'ITEM') {
    if (has('quantity'))
      lines.push({ label: 'Menge', from: text(before.quantity), to: text(a.quantity) })
    if (has('neededBy')) {
      lines.push({
        label: 'bis',
        from: dayText(before.neededBy, today),
        to: dayText(a.neededBy, today),
      })
    }
    if (has('shops'))
      lines.push({ label: 'Orte', from: shopsText(before.shops), to: shopsText(a.shops) })
  }
  if (before.kind === 'SHIPMENT' && a.kind === 'SHIPMENT') {
    if (has('ready')) lines.push({ label: 'Status', from: 'erwartet', to: 'liegt bereit' })
    if (has('expectedOn')) {
      lines.push({
        label: 'erwartet',
        from: dayText(before.expectedOn, today),
        to: dayText(a.expectedOn, today),
      })
    }
    if (has('pickupUntil')) {
      lines.push({
        label: 'abholen bis',
        from: dayText(before.pickupUntil, today),
        to: dayText(a.pickupUntil, today),
      })
    }
    if (has('sendBy')) {
      lines.push({
        label: 'abgeben bis',
        from: dayText(before.sendBy, today),
        to: dayText(a.sendBy, today),
      })
    }
    if (has('tracking')) {
      lines.push({ label: 'Sendungsnummer', from: text(before.tracking), to: text(a.tracking) })
    }
    if (has('merchant'))
      lines.push({ label: 'Händler', from: shopText(before.merchant), to: shopText(a.merchant) })
    if (has('pickupPlace')) {
      lines.push({
        label: 'Abholort',
        from: shopText(before.pickupPlace),
        to: shopText(a.pickupPlace),
      })
    }
  }
  for (const title of applied.steps) {
    lines.push({ label: 'Schritt', from: '', to: `+ ${title}` })
  }
  if (has('note') && applied.noteAppend) {
    lines.push({ label: 'Notiz', from: '', to: `+ «${applied.noteAppend}»` })
  }
  return lines
}

/**
 * «Verschieben», «Ändern», «Erledigt», «Gekauft», «Abgeholt», «Erhalten»,
 * «Abgegeben», «Durchgeführt», «Löschen», «Absagen», «Schritte ergänzen».
 */
export function changeOpLabel(
  op: DictationChangeOp | null,
  before: DictationTargetSnapshot | null,
  touched: readonly TouchedField[] = [],
): string {
  if (op === 'DELETE') return before?.kind === 'EVENT' ? 'Absagen' : 'Löschen'
  if (op === 'DONE') {
    if (before === null) return 'Erledigt'
    const word = doneWord(before)
    return word.charAt(0).toUpperCase() + word.slice(1)
  }
  const moved = touched.length > 0 && touched.every((f) => f === 'timing' || f === 'dates')
  if (touched.length > 0 && touched.every((f) => f === 'steps')) return 'Schritte ergänzen'
  return moved ? 'Verschieben' : 'Ändern'
}

// ── Prüfen ───────────────────────────────────────────────────────────────────

function flagMessage(code: DictationFlagCode): string {
  return DICTATION_FLAG_TEXTS[code]
}

/** Die Datumsfelder der neuen Werte, für «liegt in der Vergangenheit». */
const CHANGE_DATE_FIELDS = [
  'date',
  'endDate',
  'fromDate',
  'dueDate',
  'neededBy',
  'expectedOn',
  'pickupUntil',
  'sendBy',
] as const

/**
 * Marken einer Änderungskarte aus ihrem Stand neu: Operation fehlt, kein
 * Kandidat, Wahl fehlt, die Marken von `applyChange` am gewählten Kandidaten
 * und (mit `today`) «liegt in der Vergangenheit». Marken aus dem Modell
 * (unsicher, Erkennungsfehler) bleiben; «nicht mehr vorhanden» bleibt, bis
 * ein Eintrag gewählt ist.
 */
export function validateChangeDraft(
  draft: DictationChangeDraft,
  ctx: { today?: PlainDate; shops?: ShopNames } = {},
): DictationChangeDraft {
  let flags = draft.flags.filter((f) => {
    if (isDerived(f)) return false
    if (f.code === 'PAST' && ctx.today !== undefined) return false
    if (f.code === 'TARGET_GONE' && draft.targetId !== null) return false
    return true
  })
  const add = (field: DictationFlagField, code: DictationFlagCode) => {
    flags = addFlag(flags, field, { level: 'INVALID', code, detail: null })
  }
  if (draft.op === null) add('op', 'OP_MISSING')
  const selected = selectedCandidate(draft)
  if (draft.targetState === 'NONE' && draft.candidates.length === 0) {
    if (!flags.some((f) => f.code === 'TARGET_GONE')) add('target', 'TARGET_NOT_FOUND')
  } else if (selected === null && !flags.some((f) => f.code === 'TARGET_GONE')) {
    add('target', 'TARGET_CHOOSE')
  }
  let hints = draft.hints.filter(
    (h) =>
      h.code === 'RECURRENCE' ||
      h.code === 'STEPS_REPEATED' ||
      // «wird ergänzt» stimmt nicht mehr, wenn die Karte erledigen oder löschen soll
      // oder es die Aufgabe nicht mehr gibt.
      (h.code === 'LEFT_OUT' && draft.op === 'UPDATE') ||
      (h.code === 'TASK_EXISTS' &&
        draft.op === 'UPDATE' &&
        draft.candidates.length > 0 &&
        !flags.some((f) => f.code === 'TARGET_GONE')),
  )
  if (selected !== null) {
    if (selected.before.kind === 'EVENT' && selected.before.seriesId !== null) {
      hints = [...hints, { code: 'SERIES_ONLY_THIS', detail: null }]
    }
    if (draft.op !== null) {
      const applied = applyChange(selected.before, draft.op, draft.changes, ctx)
      for (const flag of applied.flags) flags = addFlag(flags, flag.field, flag)
      hints = [...hints, ...applied.hints]
    }
  } else if (ctx.today !== undefined && draft.op === 'UPDATE') {
    for (const field of CHANGE_DATE_FIELDS) {
      const value = draft.changes[field]
      if (value !== null && value < ctx.today) {
        flags = addFlag(flags, field, { level: 'PAST', code: 'PAST', detail: null })
      }
    }
  }
  return { ...draft, flags, hints: hints.slice(0, 4) }
}

/**
 * Haken zu Beginn: angehakt, ausser es gibt keinen Kandidaten oder die Karte
 * träfe die ganze Aufgabe, obwohl nur Unteraufgaben genannt waren.
 */
export function changeInitiallyChecked(draft: DictationChangeDraft): boolean {
  if (draft.flags.some((f) => f.code === 'STEPS_MEANT')) return false
  return draft.targetState !== 'NONE' || draft.candidates.length > 0
}

/** Rot: rote Marke, keine Wahl oder keine Operation. */
export function isRedChange(draft: DictationChangeDraft): boolean {
  return (
    draft.op === null ||
    draft.targetId === null ||
    draft.flags.some((f) => f.level === 'INVALID' || f.level === 'PAST')
  )
}

/** «Physio» bzw. der Titel des gewählten Eintrags. */
export function changeDisplayTitle(draft: DictationChangeDraft): string {
  return selectedCandidate(draft)?.before.title ?? draft.query.title
}

const COUPLED_FIELDS: ReadonlySet<string> = new Set(['endTime', 'fromDate', 'dueDate'])

/**
 * Das Enddatum zu einem eingetippten Tag oder Ende. Die Karte hat kein Feld
 * dafür, also folgt es dem, was sie gerade zeigt: Mit dem Tag wandert es mit;
 * ein neues Ende liegt am letzten Tag eines Termins über 24 Stunden und mehr,
 * sonst am ersten passenden Zeitpunkt nach dem Beginn (`applyEvent`).
 */
function editedEndDate(
  before: EventSnapshot,
  base: DictationChangeValues,
  patch: Partial<DictationChangeValues>,
): PlainDate | null {
  const shown = applyChange(before, 'UPDATE', base).after
  if (shown?.kind !== 'EVENT') return base.endDate
  let endDate = base.endDate
  if (patch.endTime !== undefined && !shown.allDay) {
    const now = eventInstants(shown)
    const long = now !== null && now.endsAt.getTime() - now.startsAt.getTime() >= 24 * 3_600_000
    endDate = patch.endTime !== null && long ? shown.endDate : null
  }
  if (patch.date === undefined || endDate === null) return endDate
  return addPlainDays(endDate, plainDaysBetween(shown.date, patch.date ?? before.date))
}

/**
 * Eine Bearbeitung aus der Karte: explizite Werte, eine Verschiebung wird
 * vorher in konkrete Werte umgesetzt (sonst gälte «eine Stunde später»
 * zusätzlich zur neuen Zeit). Ein Wert gleich «vorher» fällt aus `changes`,
 * aber nur, wenn das nichts ändert: Das Ende hängt sonst an der alten Dauer,
 * «Ab» und «Bis» einer Aufgabe hängen aneinander, und andere gesagte Werte
 * springen ein. Diese drei bleiben darum immer stehen, auch wenn das andere
 * Feld erst danach wechselt.
 */
export function editChangeValues(
  draft: DictationChangeDraft,
  patch: Partial<DictationChangeValues>,
): DictationChangeValues {
  let base = draft.changes
  const selected = selectedCandidate(draft)
  if (base.shiftMinutes !== null && selected !== null && draft.op === 'UPDATE') {
    base = materializeShift(selected.before, base)
  }
  const next: DictationChangeValues = { ...base, ...patch }
  if (selected !== null) {
    if (selected.before.kind === 'EVENT' && patch.endDate === undefined) {
      next.endDate = editedEndDate(selected.before, base, patch)
    }
    const b = selected.before as Record<string, unknown>
    const after = (ch: DictationChangeValues) =>
      canonical(applyChange(selected.before, 'UPDATE', ch).after)
    for (const key of Object.keys(patch) as Array<keyof DictationChangeValues>) {
      if (COUPLED_FIELDS.has(key) || !(key in b) || b[key] !== next[key]) continue
      const without: DictationChangeValues = { ...next, [key]: null }
      if (after(without) === after(next)) (next as Record<string, unknown>)[key] = null
    }
  }
  return next
}

/** «Eine Stunde später» als konkrete Werte des gewählten Eintrags. */
export function materializeShift(
  before: DictationTargetSnapshot,
  changes: DictationChangeValues,
): DictationChangeValues {
  if (changes.shiftMinutes === null) return changes
  const applied = applyChange(before, 'UPDATE', changes)
  const a = applied.after
  const out: DictationChangeValues = { ...changes, shiftMinutes: null }
  if (a === null) return out
  switch (a.kind) {
    case 'EVENT':
      out.date = a.date
      out.endDate = a.endDate
      if (!a.allDay) {
        out.startTime = a.startTime
        out.endTime = a.endTime
      }
      break
    case 'TASK':
      out.fromDate = a.fromDate
      out.dueDate = a.dueDate
      break
    case 'ITEM':
      out.neededBy = a.neededBy
      break
    case 'SHIPMENT':
      out.expectedOn = a.expectedOn
      out.pickupUntil = a.pickupUntil
      out.sendBy = a.sendBy
      break
  }
  return out
}

/** Für das Übernehmen ohne Kandidatenliste: die Werte des `after`-Termins als Wanduhr. */
export function eventInstants(e: EventSnapshot): { startsAt: Date; endsAt: Date } | null {
  if (e.allDay || e.startTime === null || e.endTime === null) return null
  return { startsAt: wall(e.date, e.startTime), endsAt: wall(e.endDate ?? e.date, e.endTime) }
}
