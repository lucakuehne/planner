import type {
  DictationChangeDraft,
  DictationCommittableDraft,
  DictationDraft,
  DictationEntityKind,
  DictationFlag,
  DictationFlagCode,
  DictationFlagField,
  DictationShipmentKind,
  DictationShopRef,
} from '../contracts/dictation.js'
import { addPlainDays, plainDaysBetween } from '../procurement/plain-date.js'
import { localDateOf, type PlainDate } from '../time/timezone.js'
import { resolveWallClock, wallClockDate, wallClockOf } from '../time/wall-clock.js'
import {
  ENTITY_KIND_LABELS,
  applyChange,
  selectedCandidate,
  validateChangeDraft,
} from './change.js'
import { shopRef } from './collector.js'
import {
  setShipmentType,
  switchCardKind,
  type DictationKindHistory,
  type DraftContextLite,
} from './convert.js'
import { clockMinutesOf, clockTimeOf, resolveEndTime, resolveModelTime } from './dates.js'
import { addFlag, isRedFlag } from './flags.js'
import { formatDictationDay } from './format.js'
import type { DictationModelEntry } from './model-entry.js'
import { applyDraftEdit, resolveShopRef, validateDraft } from './recheck.js'

/**
 * Rückfragen auf den Karten der Prüfliste (`docs/entwurf-rueckfragen.md`,
 * Stufe 1): aus Marken und Feldwerten gerechnet, ohne KI und ohne eigene Uhr.
 *
 * Eine **Frage** erscheint, wenn eine Pflichtangabe fehlt; ohne Antwort bleibt
 * die Karte liegen. Ein **Wechsel** erscheint, wenn die App etwas angenommen
 * hat und es genau eine Alternative gibt; ohne Antwort gilt die Annahme.
 * Höchstens eine Frage und zwei Wechsel (Tag, Zeit) je Karte, alles Weitere
 * bleibt eine Marke.
 *
 * Antworten liegen an der Karte (`answers`). Ob eine noch gilt, ergibt sich
 * immer aus dem Stand: Niemand muss sie bei einer Handänderung löschen.
 */

// ── Typen ────────────────────────────────────────────────────────────────────

export const DICTATION_ASK_IDS = ['KIND', 'SHIPMENT_TYPE', 'SHOP', 'END', 'DAY', 'TIME'] as const
export type DictationAskId = (typeof DICTATION_ASK_IDS)[number]

/** Eine Antwort, wie sie an der Karte (und im Entwurf auf dem Gerät) liegt. */
export interface DictationAnswer {
  /** Bewusst `string`: Unbekanntes einer neueren Fassung bleibt liegen. */
  id: string
  /** Hauptfeld, etwa `startTime` oder `fromDate`; bei Änderungen in `changes`. */
  field: string
  /** Der gewählte Optionswert. */
  value: string
  /** Die damals angebotenen Werte in Anzeigereihenfolge. */
  options: string[]
  /** Alle Felder, die die Antwort schrieb, mit Wert. */
  set: Record<string, unknown>
}

export interface AskContext {
  /** «Heute» ist der Zürcher Tag von `now`. */
  now: Date
  shops: ReadonlyArray<{ id: string; name: string }>
}

export interface AnswerContext extends AskContext {
  /** Tag des Diktats, nur für die Wahl der Art («morgen» rechnet ab da). */
  kindDay: PlainDate
  tags: DraftContextLite['tags']
}

export interface DictationAskCard extends DictationKindHistory {
  checked: boolean
  answers?: DictationAnswer[]
}

export interface DictationAskOption {
  value: string
  label: string
  selected: boolean
}

export interface DictationAsk {
  id: DictationAskId
  type: 'QUESTION' | 'SWITCH'
  text: string
  options: DictationAskOption[]
  /** Knopf «andere»: öffnet das Feld `field`. */
  other: boolean
  answered: boolean
  field: string
  /** Marken, die diese Zeile ersetzt; ohne `field` bzw. `code` gilt jedes. */
  covers: ReadonlyArray<{ field?: DictationFlagField; code?: DictationFlagCode }>
}

// ── Stand der Karte ──────────────────────────────────────────────────────────

type Values = Record<string, unknown>

/** Wo die Werte liegen: bei einer Änderung in `changes`, sonst im Entwurf selbst. */
function valuesOf(draft: DictationDraft): Values {
  return draft.kind === 'CHANGE' ? draft.changes : (draft as unknown as Values)
}

function askable(card: DictationAskCard): boolean {
  const { draft } = card
  if (!card.checked || draft.kind === 'CHANGE_NOTICE') return false
  return draft.kind !== 'CHANGE' || (draft.op === 'UPDATE' && selectedCandidate(draft) !== null)
}

interface Timing {
  date: PlainDate | null
  startTime: string | null
  endTime: string | null
  endDate: PlainDate | null
}

/** Tag und Uhrzeiten eines Termins mit Uhrzeit, bei einer Änderung «nachher»; sonst `null`. */
function timingOf(draft: DictationDraft): Timing | null {
  if (draft.kind === 'EVENT') return draft.allDay ? null : draft
  if (draft.kind !== 'CHANGE' || draft.op !== 'UPDATE') return null
  const before = selectedCandidate(draft)?.before
  if (before?.kind !== 'EVENT') return null
  const { after } = applyChange(before, 'UPDATE', draft.changes)
  return after?.kind === 'EVENT' && !after.allDay ? after : null
}

function instantOf(date: PlainDate, time: string): number {
  return resolveWallClock({
    year: Number(date.slice(0, 4)),
    month: Number(date.slice(5, 7)),
    day: Number(date.slice(8, 10)),
    hour: Number(time.slice(0, 2)),
    minute: Number(time.slice(3, 5)),
    second: 0,
  }).getTime()
}

/** Ende nach `minutes`, als Wanduhr; `endDate` null = selber Tag. */
export function endAfter(
  date: PlainDate,
  start: string,
  minutes: number,
): { endTime: string; endDate: PlainDate | null } {
  const end = instantOf(date, start) + minutes * 60_000
  const wall = wallClockOf(new Date(end))
  const endTime = clockTimeOf(wall.hour * 60 + wall.minute)
  const endDay = wallClockDate(wall)
  if (instantOf(endDay, endTime) === end) {
    return { endTime, endDate: endDay === date ? null : endDay }
  }
  // Doppelte Stunde im Herbst: gespeichert würde das erste Vorkommen, das Ende
  // läge auf dem Beginn. Dann zählt die Uhrzeit.
  const total = (clockMinutesOf(start) ?? 0) + minutes
  const days = Math.floor(total / 1440)
  return { endTime: clockTimeOf(total), endDate: days > 0 ? addPlainDays(date, days) : null }
}

// ── Orte ─────────────────────────────────────────────────────────────────────

type ShopField = 'shops' | 'places' | 'removePlaces' | 'merchant' | 'pickupPlace'

/** Die Ortsfelder, die für diese Karte etwas bewirken. */
function shopFieldsOf(draft: DictationDraft): ShopField[] {
  switch (draft.kind) {
    case 'TASK':
      return ['places']
    case 'ITEM':
      return ['shops']
    case 'SHIPMENT':
      return ['merchant', 'pickupPlace']
    case 'CHANGE':
      switch (selectedCandidate(draft)?.entityKind) {
        case 'EVENT':
          return draft.changes.location === null ? ['shops'] : []
        case 'SHIPMENT':
          return ['merchant', 'pickupPlace']
        case undefined:
          return []
        default:
          return ['shops', 'removePlaces']
      }
    default:
      return []
  }
}

function refsIn(draft: DictationDraft, field: ShopField): DictationShopRef[] {
  const value = valuesOf(draft)[field] as DictationShopRef | DictationShopRef[] | null | undefined
  const refs = Array.isArray(value) ? value : value ? [value] : []
  // Ein Termin hat einen Ort: Es gilt der erste.
  return draft.kind === 'CHANGE' && selectedCandidate(draft)?.entityKind === 'EVENT'
    ? refs.slice(0, 1)
    : refs
}

/** Die Orte des gewählten Eintrags: Nur von ihnen kann einer wegfallen. */
function currentPlaceIds(draft: DictationDraft): string[] {
  const before = draft.kind === 'CHANGE' ? selectedCandidate(draft)?.before : undefined
  if (before?.kind === 'TASK') return (before.places ?? []).map((place) => place.shopId)
  return before?.kind === 'ITEM' ? before.shops.map((place) => place.shopId) : []
}

const SHOP_OPTIONS_MAX = 4
const SHOP_LISTS = new Set<string>(['shops', 'places', 'removePlaces'])

function openShop(
  draft: DictationDraft,
  ctx: AskContext,
): { field: ShopField; query: string; options: string[] } | null {
  for (const field of shopFieldsOf(draft)) {
    for (const ref of refsIn(draft, field)) {
      if (ref.kind !== 'AMBIGUOUS') continue
      let ids = ref.shopIds.filter((id) => ctx.shops.some((shop) => shop.id === id))
      if (field === 'removePlaces') {
        // Trägt der Eintrag genau einen davon, ist es klar; trägt er keinen, hilft keine Wahl.
        const current = currentPlaceIds(draft)
        ids = ids.filter((id) => current.includes(id))
        if (ids.length < 2) continue
      }
      if (ids.length > 0) {
        return { field, query: ref.query, options: ids.slice(0, SHOP_OPTIONS_MAX) }
      }
    }
  }
  return null
}

/** Ein beantworteter Bezug trägt das gehörte Wort nicht mehr: aus dem Modelleintrag holen. */
function heardShop(
  entry: DictationModelEntry,
  answer: DictationAnswer,
  ctx: AskContext,
): string | null {
  const names = [
    ...(answer.field === 'merchant' ? [entry.merchant] : []),
    ...(answer.field === 'pickupPlace' ? [entry.pickupPlace] : []),
    ...(answer.field === 'removePlaces' ? entry.removePlaces : []),
    ...entry.places,
    entry.merchant,
    entry.pickupPlace,
  ]
  for (const name of names) {
    const ref = shopRef(name, ctx.shops)
    if (ref?.kind === 'AMBIGUOUS' && ref.shopIds.includes(answer.value)) return ref.query
  }
  return null
}

function shopText(field: string, query: string | null): string {
  const what = field === 'merchant' ? 'Welcher Händler ist' : 'Welcher Ort ist'
  return query === null ? `${what} gemeint?` : `${what} mit ‹${query}› gemeint?`
}

/** Den gemeinten Bezug ersetzen; ein zweiter gleicher fällt weg. */
function withShop(
  draft: DictationDraft,
  field: ShopField,
  meant: (ref: DictationShopRef) => boolean,
  shopId: string,
): Values {
  const chosen: DictationShopRef = { kind: 'MATCH', shopId }
  const value = valuesOf(draft)[field]
  if (!Array.isArray(value)) return { [field]: chosen }
  const refs = value as DictationShopRef[]
  const index = refs.findIndex(meant)
  const isChosen = (ref: DictationShopRef) => ref.kind === 'MATCH' && ref.shopId === shopId
  const next = refs.map((ref, i) => (i === index ? chosen : ref))
  return { [field]: next.filter((ref, i) => !isChosen(ref) || next.findIndex(isChosen) === i) }
}

// ── Ende ─────────────────────────────────────────────────────────────────────

const END_OPTIONS = [
  { value: '30', label: '30 min' },
  { value: '60', label: '1 h' },
  { value: '90', label: '1½ h' },
  { value: '120', label: '2 h' },
]

/** Fehlt nur das Ende? Ein gesagtes anderes Enddatum («bis Mittwoch») lässt sich nicht in Minuten sagen. */
function openEnd(draft: DictationDraft): boolean {
  const timing = timingOf(draft)
  if (timing === null || timing.date === null || timing.startTime === null) return false
  const endDate = valuesOf(draft).endDate as PlainDate | null
  return (
    timing.endTime === null &&
    (endDate === null || endDate === timing.date) &&
    !('flags' in draft && draft.flags.some((f) => f.field === 'date' && isRedFlag(f)))
  )
}

// ── Tag ──────────────────────────────────────────────────────────────────────

const DAY_FIELDS = [
  'date',
  'fromDate',
  'dueDate',
  'neededBy',
  'expectedOn',
  'pickupUntil',
  'sendBy',
  'endDate',
] as const
type DayField = (typeof DAY_FIELDS)[number]
const DAY_CODES = ['SAME_WEEKDAY', 'THIS_OR_NEXT_WEEK'] as const

function flagsOf(draft: DictationDraft): DictationFlag[] {
  return draft.kind === 'CHANGE_NOTICE' ? [] : draft.flags
}

function hasUnsure(draft: DictationDraft, field: string, code: DictationFlagCode): boolean {
  return flagsOf(draft).some((f) => f.field === field && f.code === code && f.level === 'UNSURE')
}

/** Hat «Wie lange?» oder der Wechsel «Zeit» den heutigen Wert dieses Felds geschrieben? */
function setByAnswer(card: DictationAskCard, field: 'endTime' | 'endDate'): boolean {
  const value = valuesOf(card.draft)[field]
  return (card.answers ?? []).some(
    ({ id, set }) =>
      (id === 'END' || id === 'TIME') && field in set && sameValue(set[field], value),
  )
}

/** Hat die App das Enddatum selbst ausgerechnet? Dann geht es mit; ein gesagtes bleibt stehen. */
function endDateMoves(card: DictationAskCard): boolean {
  return card.modelEntry.endDate.basis === 'NONE' || setByAnswer(card, 'endDate')
}

/** Alle Datumsfelder um gleich viele Tage; Leeres bleibt leer. */
function dayPatch(card: DictationAskCard, fields: readonly DayField[], days: number): Values {
  const { draft } = card
  const values = valuesOf(draft)
  const patch: Values = {}
  for (const field of fields) {
    const value = values[field] as PlainDate | null | undefined
    if (value !== undefined) patch[field] = value === null ? null : addPlainDays(value, days)
  }
  /*
   * Ein selbst gesagtes Enddatum bleibt stehen: ausdrücklich mitgeben, sonst
   * rechnete `applyDraftEdit` einen Folgetag mit.
   */
  if (draft.kind === 'EVENT' && 'date' in patch && !('endDate' in patch)) {
    patch.endDate = draft.endDate
  }
  // Die gewählte Dauer gilt auch am neuen Tag (Nächte mit Zeitumstellung).
  const lasting = currentAnswer(card, 'END')
  const start = timingOf(draft)?.startTime
  if (lasting && start && typeof patch.date === 'string') {
    Object.assign(patch, endAfter(patch.date, start, Number(lasting.value)))
  }
  return patch
}

function openDay(
  card: DictationAskCard,
  ctx: AskContext,
): { field: DayField; group: DayField[]; options: [PlainDate, PlainDate] } | null {
  const { draft } = card
  const values = valuesOf(draft)
  for (const field of DAY_FIELDS) {
    const value = values[field] as PlainDate | null | undefined
    if (!value) continue
    const code = DAY_CODES.find((c) => hasUnsure(draft, field, c))
    if (code === undefined) continue
    const group = DAY_FIELDS.filter(
      (f) =>
        f === field ||
        (values[f] && hasUnsure(draft, f, code)) ||
        (f === 'endDate' && f in values && endDateMoves(card)),
    )
    const patch = dayPatch(card, group, -7)
    if (!dayPossible(draft, group, patch, ctx)) return null
    return { field, group, options: [addPlainDays(value, -7), value] }
  }
  return null
}

function dayPossible(
  draft: DictationDraft,
  group: readonly DayField[],
  patch: Values,
  ctx: AskContext,
): boolean {
  const today = localDateOf(ctx.now)
  if (group.some((f) => typeof patch[f] === 'string' && patch[f] < today)) return false
  if (addsRed(draft, patch, ctx)) return false
  // Heute nur, wenn der Beginn noch bevorsteht (bei offener Zeit: einer der beiden).
  const moved = timingOf(patched(draft, patch, ctx))
  if (moved?.date !== today || moved.startTime === null || timingOf(draft)?.date === today) {
    return true
  }
  const starts = [moved.startTime]
  if (openTimeFlag(draft)) starts.push(halfDayFrom(moved.startTime))
  return starts.some((start) => instantOf(today, start) > ctx.now.getTime())
}

// ── Zeit ─────────────────────────────────────────────────────────────────────

const HALF_DAY = 720

function halfDayFrom(time: string): string {
  return clockTimeOf((clockMinutesOf(time) ?? 0) + HALF_DAY)
}

/** Steht «morgens oder abends?» am Beginn eines Termins offen? */
function openTimeFlag(draft: DictationDraft): boolean {
  return (
    timingOf(draft) !== null &&
    typeof valuesOf(draft).startTime === 'string' &&
    hasUnsure(draft, 'startTime', 'MORNING_OR_EVENING')
  )
}

/**
 * Die Endzeit an einem selbst gesagten späteren Tag. «Am 31. um acht bis am 1.
 * um zwei»: ab 08:00 ist 14:00 gemeint, ab 20:00 die Nacht, also 02:00.
 */
function endOnSaidDay(
  entry: DictationModelEntry,
  startTime: string,
  days: number,
  now: string | null,
): string | null {
  if (entry.endTime.basis !== 'BARE') return now
  const night = resolveEndTime(entry.endTime, startTime)
  if (days === 1 && night.nextDay) return night.time
  return resolveEndTime(entry.endTime, resolveModelTime(entry.startTime).time).time ?? now
}

/**
 * Den Beginn um zwölf Stunden verschieben und das Ende mitführen (reine
 * Uhrzeitrechnung). Es bleibt, wenn es auch nach dem neuen Beginn liegt und
 * eindeutig gesagt oder von Hand gesetzt ist: «um acht bis 22 Uhr» wird 20:00
 * bis 22:00. Ein selbst gesagtes Enddatum verschiebt sich nie.
 */
function timePatch(card: DictationAskCard, startTime: string): Values {
  const timing = timingOf(card.draft)
  const values = valuesOf(card.draft)
  // Ohne eigenes Ende behält eine Änderung die bisherige Dauer (`applyChange`).
  if (timing === null || (values.endTime ?? null) === null) return { startTime }
  const { date, endDate } = timing
  const lasting = currentAnswer(card, 'END')
  if (lasting && date !== null) {
    return { startTime, ...endAfter(date, startTime, Number(lasting.value)) }
  }
  const to = clockMinutesOf(startTime) ?? 0
  const from = clockMinutesOf(timing.startTime) ?? 0
  const days = date !== null && endDate !== null ? plainDaysBetween(date, endDate) : 0
  const end = days * 1440 + (clockMinutesOf(timing.endTime) ?? 0)
  const { endTime: said, durationMinutes } = card.modelEntry
  const exact =
    (said.basis === 'EXACT' || said.basis === 'DAYPART') &&
    clockMinutesOf(said.value) === clockMinutesOf(timing.endTime)
  const byHand =
    !exact &&
    !setByAnswer(card, 'endTime') &&
    resolveEndTime(said, timing.startTime).time !== timing.endTime &&
    !(durationMinutes > 0 && (end - from - durationMinutes) % 1440 === 0)
  // Mehr als ein Tag ohne gesagte Dauer: Dann ist das Enddatum von Hand gesetzt.
  const dayByHand = end - from >= 1440 && durationMinutes === 0 && !setByAnswer(card, 'endDate')
  if (days > 0 && (!endDateMoves(card) || dayByHand)) {
    const endTime = byHand
      ? timing.endTime
      : endOnSaidDay(card.modelEntry, startTime, days, timing.endTime)
    return { startTime, endTime, endDate: values.endDate }
  }
  // Ein von Hand gesetztes Ende vor dem Beginn ist schon rot: nicht auch noch verstellen.
  if ((exact && end > to) || (byHand && (end > to || end <= from))) return { startTime }
  const moved = end + to - from
  const after = Math.max(0, Math.floor(moved / 1440))
  return {
    startTime,
    endTime: clockTimeOf(moved),
    endDate: date === null ? endDate : after > 0 ? addPlainDays(date, after) : null,
  }
}

function openTime(card: DictationAskCard, ctx: AskContext): [string, string] | null {
  const { draft } = card
  if (!openTimeFlag(draft)) return null
  const start = valuesOf(draft).startTime as string
  const other = halfDayFrom(start)
  const date = timingOf(draft)?.date ?? null
  if (date !== null && instantOf(date, other) <= ctx.now.getTime()) return null
  if (addsRed(draft, timePatch(card, other), ctx)) return null
  return start < other ? [start, other] : [other, start]
}

// ── Schreiben ────────────────────────────────────────────────────────────────

/** Werte setzen, auf `confirmed` und allem Geänderten die gelben Marken entfernen, neu prüfen. */
function patched(
  draft: DictationDraft,
  patch: Values,
  ctx: AskContext,
  confirmed: readonly string[] = [],
): DictationDraft {
  const today = localDateOf(ctx.now)
  const shops = ctx.shops
  const confirm = <D extends { flags: DictationFlag[] }>(d: D, fields: readonly string[]): D => ({
    ...d,
    flags: d.flags.filter((f) => f.level !== 'UNSURE' || !fields.includes(f.field)),
  })
  if (draft.kind === 'CHANGE') {
    // Nicht über `editChangeValues`: Ein Wert gleich «vorher» fiele dort weg, und
    // ein weggefallenes Ende rechnete mit der alten Dauer weiter.
    const changes = { ...draft.changes, ...patch } as DictationChangeDraft['changes']
    const fields = [...confirmed, ...changedFields(draft.changes, changes)]
    return validateChangeDraft(confirm({ ...draft, changes }, fields), { today, shops })
  }
  if (draft.kind === 'UNTYPED' || draft.kind === 'CHANGE_NOTICE') return draft
  // Zweimal: Leitet `applyDraftEdit` selbst ein Enddatum ab, gilt am Schluss das gegebene.
  const edit = (d: DictationCommittableDraft) =>
    applyDraftEdit(d, patch as Partial<DictationCommittableDraft>, { today, shops })
  const next = validateDraft(confirm(edit(edit(draft)), confirmed), shops)
  if (draft.kind !== 'EVENT' || next.kind !== 'EVENT' || next.endDate !== draft.endDate) return next
  // War das Enddatum nur dazwischen anders, gehören seine gelben Marken wieder dazu.
  const lost = draft.flags.filter(
    (f) => f.field === 'endDate' && f.level === 'UNSURE' && !confirmed.includes(f.field),
  )
  return { ...next, flags: lost.reduce((flags, f) => addFlag(flags, f.field, f), next.flags) }
}

/** Käme durch die Änderung ein neuer roter Grund dazu? */
function addsRed(draft: DictationDraft, patch: Values, ctx: AskContext): boolean {
  const red = (d: DictationDraft) =>
    flagsOf(d)
      .filter(isRedFlag)
      .map((f) => `${f.field} ${f.code}`)
  const before = new Set([...red(draft), ...red(patched(draft, {}, ctx))])
  return red(patched(draft, patch, ctx)).some((key) => !before.has(key))
}

const NOT_VALUES = new Set(['kind', 'flags', 'hints', 'duplicate', 'fragment'])
const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function changedFields(before: Values, after: Values): string[] {
  return Object.keys(after).filter(
    (key) => !NOT_VALUES.has(key) && !sameValue(before[key], after[key]),
  )
}

// ── Gespeicherte Antworten ───────────────────────────────────────────────────

/** Passt die Antwort noch zum Stand der Karte? */
function isCurrent(card: DictationAskCard, answer: DictationAnswer): boolean {
  const { draft } = card
  const values = valuesOf(draft)
  switch (answer.id) {
    case 'KIND':
      return draft.kind === answer.value && card.previousDrafts.UNTYPED !== undefined
    case 'SHIPMENT_TYPE':
      return draft.kind === 'SHIPMENT' && draft.shipmentType === answer.value
    case 'SHOP':
      return shopFieldsOf(draft).some(
        (field) =>
          field === answer.field &&
          refsIn(draft, field).some((r) => r.kind === 'MATCH' && r.shopId === answer.value),
      )
    case 'END': {
      const timing = timingOf(draft)
      const minutes = Number(answer.value)
      if (!timing?.date || !timing.startTime || !(minutes > 0)) return false
      if ((values.endTime ?? null) === null) return false
      const end = endAfter(timing.date, timing.startTime, minutes)
      return (
        timing.endTime === end.endTime &&
        (timing.endDate ?? timing.date) === (end.endDate ?? timing.date)
      )
    }
    case 'DAY':
      return values[answer.field] === answer.value
    case 'TIME':
      return timingOf(draft) !== null && values.startTime === answer.value
    default:
      return false
  }
}

function currentAnswer(card: DictationAskCard, id: DictationAskId): DictationAnswer | null {
  return (card.answers ?? []).find((a) => a.id === id && isCurrent(card, a)) ?? null
}

/**
 * Felder, deren heutiger Wert aus einer Antwort stammt (für die aufbewahrten
 * Diktate). Was danach von Hand geändert wurde, ist nicht mehr dabei. Mit
 * `shops` zählt ein Ort, den es inzwischen gibt, nicht als Änderung.
 */
export function answeredFields(card: DictationAskCard, shops: AskContext['shops'] = []): string[] {
  const values = valuesOf(card.draft)
  const fields = new Set<string>()
  for (const answer of card.answers ?? []) {
    if (!isCurrent(card, answer)) continue
    for (const [field, value] of Object.entries(answer.set)) {
      const now = field === 'kind' ? card.draft.kind : values[field]
      const today =
        shops.length > 0 && Array.isArray(value) && SHOP_LISTS.has(field)
          ? (value as DictationShopRef[]).map((ref) => resolveShopRef(ref, shops))
          : value
      if (sameValue(now, value) || sameValue(now, today)) fields.add(field)
    }
  }
  return [...fields]
}

// ── Fragen und Wechsel ───────────────────────────────────────────────────────

const KIND_OPTIONS: readonly DictationEntityKind[] = ['EVENT', 'TASK', 'ITEM', 'SHIPMENT']
const SHIPMENT_OPTIONS: ReadonlyArray<{ value: DictationShipmentKind; label: string }> = [
  { value: 'EXPECTED', label: 'Erwartet' },
  { value: 'READY', label: 'Liegt bereit' },
  { value: 'RETURN', label: 'Rücksendung' },
  { value: 'SEND', label: 'Verschicken' },
]

type Choice = { value: string; label: string }
const optionsOf = (choices: readonly Choice[], selected: string | null): DictationAskOption[] =>
  choices.map(({ value, label }) => ({ value, label, selected: value === selected }))

/** Eine Frage; `selected` ist die gegebene Antwort. Beantwortet deckt sie nichts mehr zu. */
function question(
  ask: Pick<DictationAsk, 'text' | 'other' | 'field' | 'covers'> & {
    id: DictationAskId
    choices: readonly Choice[]
  },
  selected: string | null,
): DictationAsk {
  const { choices, covers, ...rest } = ask
  return {
    ...rest,
    type: 'QUESTION',
    options: optionsOf(choices, selected),
    answered: selected !== null,
    covers: selected === null ? covers : [],
  }
}

const shipmentTypeAsk = (selected: string | null) =>
  question(
    {
      id: 'SHIPMENT_TYPE',
      text: 'Welche Sendung?',
      choices: SHIPMENT_OPTIONS,
      other: false,
      field: 'shipmentType',
      covers: [{ field: 'shipmentType' }],
    },
    selected,
  )

const endAsk = (selected: string | null) =>
  question(
    {
      id: 'END',
      text: 'Wie lange?',
      choices: END_OPTIONS,
      other: true,
      field: 'endTime',
      covers: [{ field: 'endTime' }],
    },
    selected,
  )

function shopAsk(
  draft: DictationDraft,
  field: string,
  query: string | null,
  ids: readonly string[],
  ctx: AskContext,
  selected: string | null,
): DictationAsk {
  const choices = ids.flatMap((id) => {
    const shop = ctx.shops.find((s) => s.id === id)
    return shop ? [{ value: id, label: shop.name }] : []
  })
  const forEvent = draft.kind === 'CHANGE' && selectedCandidate(draft)?.entityKind === 'EVENT'
  return question(
    {
      id: 'SHOP',
      text: shopText(field, query),
      choices,
      other: true,
      // Der Ort eines Termins wird im Feld «Ort» bearbeitet.
      field: forEvent ? 'location' : field,
      covers: [{ code: 'SHOP_AMBIGUOUS' }],
    },
    selected,
  )
}

function openQuestion(card: DictationAskCard, ctx: AskContext): DictationAsk | null {
  const { draft } = card
  if (draft.kind === 'UNTYPED') {
    return question(
      {
        id: 'KIND',
        text: 'Was ist das?',
        choices: KIND_OPTIONS.map((kind) => ({ value: kind, label: ENTITY_KIND_LABELS[kind] })),
        other: false,
        field: 'kind',
        covers: [{ field: 'kind' }],
      },
      null,
    )
  }
  if (draft.kind === 'SHIPMENT' && draft.shipmentType === null) return shipmentTypeAsk(null)
  const shop = openShop(draft, ctx)
  if (shop) return shopAsk(draft, shop.field, shop.query, shop.options, ctx, null)
  return openEnd(draft) ? endAsk(null) : null
}

/** Die zuletzt gegebene Antwort bleibt stehen, damit ein zweiter Tipp sie korrigiert. */
function answeredQuestion(card: DictationAskCard, ctx: AskContext): DictationAsk | null {
  for (const answer of [...(card.answers ?? [])].reverse()) {
    if (!isCurrent(card, answer)) continue
    if (answer.id === 'SHIPMENT_TYPE') return shipmentTypeAsk(answer.value)
    if (answer.id === 'END') return endAsk(answer.value)
    if (answer.id === 'SHOP') {
      const query = heardShop(card.modelEntry, answer, ctx)
      return shopAsk(card.draft, answer.field, query, answer.options, ctx, answer.value)
    }
  }
  return null
}

function dayAsk(card: DictationAskCard, ctx: AskContext): DictationAsk | null {
  const answer = currentAnswer(card, 'DAY')
  const open = answer ? null : openDay(card, ctx)
  if (!answer && !open) return null
  const field = answer?.field ?? open!.field
  const today = localDateOf(ctx.now)
  const label = (date: PlainDate) =>
    `${date === today ? 'heute, ' : ''}${formatDictationDay(date, today)}`
  return {
    id: 'DAY',
    type: 'SWITCH',
    text: 'Tag',
    options: optionsOf(
      (answer?.options ?? open!.options).map((value) => ({ value, label: label(value) })),
      valuesOf(card.draft)[field] as string,
    ),
    other: false,
    answered: answer !== null,
    field,
    covers: (open?.group ?? []).flatMap((f) => DAY_CODES.map((code) => ({ field: f, code }))),
  }
}

function timeAsk(card: DictationAskCard, ctx: AskContext): DictationAsk | null {
  const answer = currentAnswer(card, 'TIME')
  const options = answer?.options ?? openTime(card, ctx)
  if (options === null) return null
  return {
    id: 'TIME',
    type: 'SWITCH',
    text: 'Zeit',
    options: optionsOf(
      options.map((value) => ({ value, label: value })),
      valuesOf(card.draft).startTime as string,
    ),
    other: false,
    answered: answer !== null,
    field: 'startTime',
    covers: answer ? [] : [{ field: 'startTime', code: 'MORNING_OR_EVENING' }],
  }
}

/** Höchstens eine Frage, dann der Wechsel «Tag», dann «Zeit». */
export function dictationAsks(card: DictationAskCard, ctx: AskContext): DictationAsk[] {
  if (!askable(card)) return []
  return [
    openQuestion(card, ctx) ?? answeredQuestion(card, ctx),
    dayAsk(card, ctx),
    timeAsk(card, ctx),
  ].filter((ask) => ask !== null)
}

/** Steht diese Marke schon als Frage oder Wechsel auf der Karte? */
export function coversFlag(asks: readonly DictationAsk[], flag: DictationFlag): boolean {
  return asks.some((ask) =>
    ask.covers.some(
      ({ field, code }) =>
        (field === undefined || field === flag.field) && (code === undefined || code === flag.code),
    ),
  )
}

// ── Antworten ────────────────────────────────────────────────────────────────

/**
 * Was beim Umentscheiden mitwandert: die Felder der ersten Antwort, ausser ein
 * inzwischen von Hand gesetztes. Nur wenn die Karte sonst rot würde («ab» nach
 * «bis»), geht auch das mit.
 */
function movedDays(
  card: DictationAskCard,
  { set }: DictationAnswer,
  field: string,
  days: number,
  ctx: AskContext,
): DayField[] {
  const values = valuesOf(card.draft)
  const end = 'endDate' in set || endDateMoves(card)
  const pick = (moves: (f: DayField) => boolean) =>
    DAY_FIELDS.filter((f) => f in values && (f === 'endDate' ? end : f === field || moves(f)))
  const own = pick((f) => f in set && sameValue(values[f], set[f]))
  const all = pick((f) => values[f] !== null)
  const red = (fields: readonly DayField[]) =>
    addsRed(card.draft, dayPatch(card, fields, days), ctx)
  return red(own) && !red(all) ? all : own
}

/** Was eine Antwort (ausser der Art) schreibt: die Karte danach, das Hauptfeld und ihre Felder. */
function answeredDraft(
  card: DictationAskCard,
  id: Exclude<DictationAskId, 'KIND'>,
  value: string,
  old: DictationAnswer | null,
  ctx: AskContext,
): { draft: DictationDraft; field: string; fields: string[] } | null {
  const { draft } = card
  switch (id) {
    case 'SHIPMENT_TYPE': {
      if (draft.kind !== 'SHIPMENT') return null
      const next = setShipmentType(draft, value as DictationShipmentKind)
      return { draft: validateDraft(next, ctx.shops), field: 'shipmentType', fields: [] }
    }
    case 'SHOP': {
      const open = openShop(draft, ctx)
      const field = (open?.field ?? old?.field) as ShopField | undefined
      if (field === undefined) return null
      const patch = withShop(
        draft,
        field,
        (ref) =>
          open
            ? ref.kind === 'AMBIGUOUS' && ref.query === open.query
            : ref.kind === 'MATCH' && ref.shopId === old?.value,
        value,
      )
      return { draft: patched(draft, patch, ctx, [field]), field, fields: [field] }
    }
    case 'END': {
      const timing = timingOf(draft)
      if (!timing?.date || !timing.startTime) return null
      const patch: Values = endAfter(timing.date, timing.startTime, Number(value))
      const fields = ['endTime', 'endDate']
      return { draft: patched(draft, patch, ctx, fields), field: 'endTime', fields }
    }
    case 'DAY': {
      const open = old ? null : openDay(card, ctx)
      const field = old?.field ?? open?.field
      if (field === undefined) return null
      const days = plainDaysBetween(valuesOf(draft)[field] as PlainDate, value)
      const fields = open?.group ?? movedDays(card, old!, field, days, ctx)
      const next = patched(draft, dayPatch(card, fields, days), ctx, fields)
      return { draft: next, field, fields }
    }
    case 'TIME': {
      const fields = ['startTime']
      const same = valuesOf(draft).startTime === value
      const patch = same ? {} : timePatch(card, value)
      return { draft: patched(draft, patch, ctx, fields), field: 'startTime', fields }
    }
  }
}

/**
 * Eine angebotene Antwort eintragen. Sie bestätigt auch: Die gelben Marken auf
 * ihren Feldern fallen weg, selbst wenn der Wert gleich bleibt. Was gerade
 * nicht (mehr) angeboten wird, und dieselbe Antwort nochmals, ändern nichts.
 */
export function answerCard<T extends DictationAskCard>(
  card: T,
  id: DictationAskId,
  value: string,
  ctx: AnswerContext,
): T {
  const ask = dictationAsks(card, ctx).find((a) => a.id === id)
  if (!ask?.options.some((option) => option.value === value)) return card
  const answers = card.answers ?? []
  const options = ask.options.map((option) => option.value)
  const store = (next: T, answer: Omit<DictationAnswer, 'id' | 'value' | 'options'>): T => ({
    ...next,
    answers: [
      ...(next.answers ?? []).filter((a) => a.id !== id),
      { id, value, options, ...answer },
    ],
  })

  if (id === 'KIND') {
    const next = switchCardKind(card, value as DictationEntityKind, {
      today: ctx.kindDay,
      shops: ctx.shops,
      tags: ctx.tags,
    })
    return store(next, { field: 'kind', set: { kind: value } })
  }

  const old = ask.answered ? currentAnswer(card, id) : null
  if (old?.value === value) return card
  const result = answeredDraft(card, id, value, old, ctx)
  if (result === null) return card
  const before = valuesOf(card.draft)
  const after = valuesOf(result.draft)
  // Felder der früheren Antwort bleiben dabei, ausser sie wurden inzwischen von Hand geändert.
  const earlier = answers.find((a) => a.id === id)?.set ?? {}
  const kept = Object.keys(earlier).filter((field) => sameValue(before[field], earlier[field]))
  const fields = new Set([...kept, ...result.fields, ...changedFields(before, after)])
  if (id === 'SHIPMENT_TYPE') fields.add('shipmentType')
  const set = Object.fromEntries(
    [...fields].filter((field) => after[field] !== undefined).map((field) => [field, after[field]]),
  )
  // Führt diese Antwort Werte einer anderen mit (Tag → Ende), bleiben es deren Werte.
  const carried = answers.map((a) => ({
    ...a,
    set: Object.fromEntries(
      Object.entries(a.set).map(([field, was]) => [
        field,
        field in after && sameValue(before[field], was) ? after[field] : was,
      ]),
    ),
  }))
  return store({ ...card, answers: carried, draft: result.draft }, { field: result.field, set })
}
