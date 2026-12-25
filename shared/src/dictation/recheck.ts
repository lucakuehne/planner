import type {
  DictationCommittableDraft,
  DictationDraft,
  DictationEventDraft,
  DictationExistingDuplicate,
  DictationFlag,
  DictationFlagCode,
  DictationFlagField,
  DictationHint,
  DictationShopRef,
  DictationTaskDraft,
} from '../contracts/dictation.js'
import { DICTATION_MAX_STEPS } from '../contracts/dictation.js'
import { MAX_TASK_PLACES } from '../contracts/tasks.js'
import { addPlainDays } from '../procurement/plain-date.js'
import { resolveShopQuery, shopNameFromQuery } from '../procurement/shop-query.js'
import type { PlainDate } from '../time/timezone.js'
import { resolveWallClock } from '../time/wall-clock.js'
import { clockMinutesOf } from './dates.js'
import { markRepeats } from './duplicates.js'
import { addFlag, clipText, draftDates, isStickyInvalid } from './flags.js'
import { validateChangeDraft } from './change.js'
import { exactPlace } from './collector.js'
import { carryOrder, stepFieldsOf, stepLinesOf } from './steps.js'
import { keepTemplate, type TemplateMatch } from './template-match.js'

/**
 * Neuprüfung beim Wiederöffnen und vor dem Übernehmen, Bearbeiten einer
 * Karte, Abgleich der Haken (`docs/spec-diktat.md`, 3.4.7).
 */

export interface DictationRecheckContext {
  /** Heute (Gerät, Zürich). */
  today: PlainDate
  shops: ReadonlyArray<{ id: string; name: string }>
  /** Existierende Tags; gelöschte fallen aus dem Entwurf. */
  tagIds: readonly string[]
  /** Antwort von POST /duplicates für diese Karte; null = nicht geprüft (dann bleibt die Marke). */
  duplicateCheck: { duplicate: DictationExistingDuplicate | null; relist: boolean } | null
}

type ShopIds = ReadonlyArray<{ id: string }>

function shopProblems(
  ref: DictationShopRef | null,
  shops: ShopIds | undefined,
): DictationFlagCode[] {
  if (ref === null) return []
  if (ref.kind === 'AMBIGUOUS') return ['SHOP_AMBIGUOUS']
  if (ref.kind === 'MATCH' && shops && !shops.some((shop) => shop.id === ref.shopId)) {
    return ['SHOP_DELETED']
  }
  return []
}

const IN_TYPES = new Set(['EXPECTED', 'READY'])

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

/** Liegt das Ende als Zeitpunkt (Zürich) vor dem Beginn? */
function instantsReversed(draft: DictationEventDraft): boolean {
  if (draft.date === null || draft.startTime === null || draft.endTime === null) return false
  if (clockMinutesOf(draft.startTime) === null || clockMinutesOf(draft.endTime) === null) {
    return false
  }
  const endDate = draft.endDate ?? draft.date
  if (endDate < draft.date) return false
  return instantOf(endDate, draft.endTime) < instantOf(draft.date, draft.startTime)
}

/**
 * Ein Ende am Folgetag, das sich nur aus den Uhrzeiten ergab («22 bis 1 Uhr»):
 * `endDate` ist `date + 1` und das Ende liegt auf der Uhr vor dem Beginn.
 */
function impliedNextDay(draft: DictationEventDraft): boolean {
  if (draft.allDay || draft.date === null || draft.endDate === null) return false
  if (draft.endDate !== addPlainDays(draft.date, 1)) return false
  const start = clockMinutesOf(draft.startTime)
  const end = clockMinutesOf(draft.endTime)
  return start !== null && end !== null && end < start
}

/** Die INVALID-Marken, die sich aus dem Stand des Entwurfs ergeben. */
function derivedInvalid(
  draft: Exclude<DictationDraft, { kind: 'CHANGE_NOTICE' | 'CHANGE' }>,
  shops: ShopIds | undefined,
): Array<{ field: DictationFlagField; code: DictationFlagCode }> {
  const out: Array<{ field: DictationFlagField; code: DictationFlagCode }> = []
  const need = (when: boolean, field: DictationFlagField, code: DictationFlagCode) => {
    if (when) out.push({ field, code })
  }
  const titleEmpty = draft.title.trim() === ''

  switch (draft.kind) {
    case 'UNTYPED':
      need(true, 'kind', 'KIND_MISSING')
      need(titleEmpty, 'title', 'TITLE_MISSING')
      break
    case 'TASK':
      need(titleEmpty, 'title', 'TITLE_MISSING')
      need(
        draft.fromDate !== null && draft.dueDate !== null && draft.fromDate > draft.dueDate,
        'fromDate',
        'FROM_AFTER_DUE',
      )
      for (const ref of draft.places) {
        for (const code of shopProblems(ref, shops)) need(true, 'places', code)
      }
      need(draft.places.length > MAX_TASK_PLACES, 'places', 'PLACES_TOO_MANY')
      need(draft.steps.length > DICTATION_MAX_STEPS, 'steps', 'STEPS_TOO_MANY')
      break
    case 'EVENT': {
      need(titleEmpty, 'title', 'TITLE_MISSING')
      need(draft.date === null, 'date', 'DATE_MISSING')
      need(
        draft.date !== null && draft.endDate !== null && draft.endDate < draft.date,
        'endDate',
        'END_BEFORE_START',
      )
      if (!draft.allDay) {
        need(draft.startTime === null, 'startTime', 'START_MISSING')
        need(draft.endTime === null, 'endTime', 'END_MISSING')
        const start = clockMinutesOf(draft.startTime)
        const end = clockMinutesOf(draft.endTime)
        const sameDay = draft.endDate === null || draft.endDate === draft.date
        const wallBefore = start !== null && end !== null && sameDay && end < start
        need(wallBefore, 'endTime', 'END_BEFORE_START')
        // Zeitumstellung: Gespeichert wird über `resolveWallClock` (02:30 in der
        // Frühlingslücke wird 03:30). Die Karte prüft deshalb auch die Zeitpunkte.
        need(
          !wallBefore && draft.date !== null && instantsReversed(draft),
          'endTime',
          'END_BEFORE_START',
        )
      }
      break
    }
    case 'ITEM':
      need(titleEmpty, 'title', 'TITLE_MISSING')
      for (const ref of draft.shops) {
        for (const code of shopProblems(ref, shops)) need(true, 'shops', code)
      }
      break
    case 'SHIPMENT': {
      need(draft.shipmentType === null, 'shipmentType', 'SHIPMENT_TYPE_MISSING')
      if (draft.shipmentType !== null) {
        const incoming = IN_TYPES.has(draft.shipmentType)
        need(incoming && draft.sendBy !== null, 'sendBy', 'WRONG_FOR_SHIPMENT_TYPE')
        need(!incoming && draft.expectedOn !== null, 'expectedOn', 'WRONG_FOR_SHIPMENT_TYPE')
        need(!incoming && draft.pickupUntil !== null, 'pickupUntil', 'WRONG_FOR_SHIPMENT_TYPE')
      }
      for (const code of shopProblems(draft.merchant, shops)) need(true, 'merchant', code)
      for (const code of shopProblems(draft.pickupPlace, shops)) need(true, 'pickupPlace', code)
      break
    }
  }
  return out
}

/**
 * INVALID-Marken aus dem aktuellen Stand: KIND_MISSING (UNTYPED),
 * TITLE_MISSING (ausser Sendung), DATE/START/END_MISSING, END_BEFORE_START,
 * FROM_AFTER_DUE, SHOP_AMBIGUOUS, SHOP_DELETED (mit shops),
 * SHIPMENT_TYPE_MISSING, WRONG_FOR_SHIPMENT_TYPE. Ersetzt alle bisherigen
 * INVALID-Marken.
 *
 * Ausnahmen, weil sie sich aus dem Stand nicht ableiten lassen: Marken zu
 * einem verworfenen Wert (`isStickyInvalid`: «dieses Datum gibt es nicht»
 * und INVALID mit Zusatz) bleiben, bis das Feld bearbeitet wird, und ohne
 * `shops` bleibt eine bestehende SHOP_DELETED-Marke stehen. Trägt ein Feld
 * schon eine solche Marke, kommt keine abgeleitete dazu (ein roter Grund je
 * Feld genügt).
 */
export function validateDraft(draft: DictationDraft, shops?: ShopIds): DictationDraft {
  if (draft.kind === 'CHANGE_NOTICE') return draft
  if (draft.kind === 'CHANGE') {
    return validateChangeDraft(draft, shops ? { shops } : {})
  }
  const kept = draft.flags.filter(
    (f) =>
      f.level !== 'INVALID' ||
      isStickyInvalid(f) ||
      (f.code === 'SHOP_DELETED' && shops === undefined),
  )
  let flags: DictationFlag[] = kept
  for (const { field, code } of derivedInvalid(draft, shops)) {
    if (kept.some((f) => f.field === field && isStickyInvalid(f))) continue
    flags = addFlag(flags, field, { level: 'INVALID', code, detail: null })
  }
  return { ...draft, flags }
}

/** Einen Ortsbezug gegen die heutigen Orte: Neues und Mehrdeutiges, das inzwischen eindeutig ist. */
export function resolveShopRef(
  ref: DictationShopRef,
  shops: ReadonlyArray<{ id: string; name: string }>,
): DictationShopRef {
  if (ref.kind === 'NEW') {
    const resolved = resolveShopQuery(ref.newShop, shops)
    return resolved.kind === 'MATCH' ? { kind: 'MATCH', shopId: resolved.shopId } : ref
  }
  if (ref.kind === 'AMBIGUOUS') {
    const left = ref.shopIds.filter((id) => shops.some((shop) => shop.id === id))
    if (left.length === 1) return { kind: 'MATCH', shopId: left[0]! }
    if (left.length >= 2)
      return left.length === ref.shopIds.length ? ref : { ...ref, shopIds: left }
    // Keiner der Kandidaten besteht mehr: die Anfrage neu auflösen.
    const again = resolveShopQuery(ref.query, shops)
    if (again.kind === 'MATCH') return { kind: 'MATCH', shopId: again.shopId }
    if (again.kind === 'AMBIGUOUS') return { ...ref, shopIds: again.shopIds.slice(0, 20) }
    return { kind: 'NEW', newShop: shopNameFromQuery(ref.query).slice(0, 100) || ref.query }
  }
  return ref
}

/**
 * Vergangenheit neu (jedes Datum < today → PAST, nicht mehr vergangen → PAST
 * weg), gelöschte Läden → INVALID SHOP_DELETED, NEW mit inzwischen exaktem
 * Treffer (`resolveShopQuery` MATCH) → MATCH, AMBIGUOUS mit nur noch einem
 * Kandidaten → MATCH, EXISTING/relist aus `duplicateCheck`, dann
 * `validateDraft`.
 */
export function recheckDraft(draft: DictationDraft, ctx: DictationRecheckContext): DictationDraft {
  if (draft.kind === 'CHANGE_NOTICE') return draft
  // Änderungen: Kandidaten kommen aus `recheckChange`; hier nur Vergangenheit und Marken neu.
  if (draft.kind === 'CHANGE')
    return validateChangeDraft(draft, { today: ctx.today, shops: ctx.shops })
  if (draft.kind === 'UNTYPED') return validateDraft(draft, ctx.shops)

  let next: DictationCommittableDraft = draft
  // Vergangenheit gegen das heutige Datum.
  let flags = next.flags.filter((f) => f.level !== 'PAST')
  for (const [field, value] of draftDates(next)) {
    if (value !== null && value < ctx.today) {
      flags = addFlag(flags, field, { level: 'PAST', code: 'PAST', detail: null })
    }
  }
  next = { ...next, flags }

  // Orte und Tags.
  switch (next.kind) {
    case 'TASK':
      next = {
        ...next,
        tagIds: next.tagIds.filter((id) => ctx.tagIds.includes(id)),
        places: next.places.map((ref) => resolveShopRef(ref, ctx.shops)),
      }
      break
    case 'EVENT':
      next = {
        ...next,
        tagIds: next.tagIds.filter((id) => ctx.tagIds.includes(id)),
        ...eventPlace(next, ctx.shops),
      }
      break
    case 'ITEM':
      next = { ...next, shops: next.shops.map((ref) => resolveShopRef(ref, ctx.shops)) }
      break
    case 'SHIPMENT':
      next = {
        ...next,
        merchant: next.merchant && resolveShopRef(next.merchant, ctx.shops),
        pickupPlace: next.pickupPlace && resolveShopRef(next.pickupPlace, ctx.shops),
      }
      break
  }

  // Duplikate: EXISTING kommt nur aus der Neuprüfung; IN_DICTATION rechnet markRepeats.
  const check = ctx.duplicateCheck
  if (check !== null) {
    const duplicate =
      check.duplicate ?? (next.duplicate?.source === 'IN_DICTATION' ? next.duplicate : null)
    next = { ...next, duplicate }
    if (next.kind === 'ITEM') next = { ...next, relist: check.duplicate === null && check.relist }
  }

  return validateDraft(next, ctx.shops)
}

/**
 * Der Ort eines Termins neu (Paket D1): ein inzwischen gelöschter Ort wird
 * gelöst (der Text bleibt als freier Ort), ein genau so geschriebener Ort der
 * Liste wird verknüpft und trägt dessen Schreibweise.
 */
function eventPlace(
  draft: DictationEventDraft,
  shops: ReadonlyArray<{ id: string; name: string }>,
): Pick<DictationEventDraft, 'location' | 'placeId'> {
  if (draft.placeId !== null) {
    const place = shops.find((shop) => shop.id === draft.placeId)
    if (!place) return { location: draft.location, placeId: null }
    return { location: place.name, placeId: place.id }
  }
  const linked = exactPlace(draft.location, shops)
  return linked
    ? { location: linked.name, placeId: linked.id }
    : { location: draft.location, placeId: null }
}

/** Feldnamen eines Entwurfs, unter denen seine Marken hängen. */
function flagFieldOf(key: string): DictationFlagField | null {
  if (key === 'tagIds') return 'tags'
  if (key === 'placeId') return 'location'
  if (key === 'stepAfter') return 'steps'
  if (['relist', 'planTask', 'template', 'errands'].includes(key)) return null
  return key as DictationFlagField
}

/** Beschreibt der Hinweis das Gesagte, das gerade überschrieben wurde? */
function outdatedHint(code: string, changed: readonly string[]): boolean {
  const steps = changed.includes('steps') || changed.includes('stepAfter')
  if (code === 'STEPS_REPEATED' || code === 'WAITS_DROPPED') return steps
  return code === 'TEMPLATE_GONE' && (steps || changed.includes('title'))
}

function taskEdit(
  before: DictationTaskDraft,
  after: DictationTaskDraft,
  changed: readonly string[],
  /** Was der Aufrufer selbst setzt, auch unverändert, wird nicht abgeleitet. */
  given: Partial<Record<string, unknown>>,
): DictationTaskDraft {
  const next = { ...after }
  if (changed.includes('steps') && given.stepAfter === undefined) {
    Object.assign(next, stepFieldsOf(carryOrder(stepLinesOf(before), after.steps)))
  }
  if (changed.includes('title') && given.template === undefined) {
    next.template = keepTemplate(before.template, before.title, after.title)
  }
  if (next.steps.length > 0 && next.template?.use) {
    next.template = { ...next.template, use: false }
  }
  return next
}

/**
 * Den Vorlagenvorschlag einer Aufgabe gegen den heutigen Stand prüfen.
 *
 * Nur mit `newMatchOn` schaltet sich ein neuer genauer Treffer selbst ein: Bei
 * der strengen Prüfung vor dem Senden bliebe das ungesehen.
 *
 * Eine eingeschaltete Vorlage bleibt, auch wenn inzwischen eine andere besser
 * passt: Die Person hat sie bestätigt. Nur wenn es sie nicht mehr gibt (`chosen`
 * ist `null`), sagt es ein Hinweis, und `lostCheck` heisst den Aufrufer, den
 * Haken wegzunehmen.
 */
export function applyTemplateCheck(
  draft: DictationTaskDraft,
  match: TemplateMatch | null,
  {
    newMatchOn,
    chosen,
  }: {
    newMatchOn: boolean
    /** Die Vorlage der Karte im heutigen Stand; `undefined` = nicht gefragt. */
    chosen?: Omit<TemplateMatch, 'exact'> | null
  },
): { draft: DictationTaskDraft; lostCheck: boolean } {
  const current = draft.template
  const choice = (use: boolean) =>
    match && { id: match.id, name: match.name, stepCount: match.stepCount, use }
  const same = current !== null && match?.id === current.id
  if (draft.steps.length > 0) {
    return { draft: { ...draft, template: same ? choice(false) : null }, lostCheck: false }
  }
  if (current?.use && !same && chosen !== null) {
    const now = chosen?.id === current.id ? chosen : current
    const template = { id: current.id, name: now.name, stepCount: now.stepCount, use: true }
    return { draft: { ...draft, template }, lostCheck: false }
  }
  const lost = !same && current?.use === true
  // Ein Ersatz für eine weggefallene bleibt aus: Der Hinweis sagt «ohne Schritte».
  const use = same ? current.use : !lost && newMatchOn && match?.exact === true
  const rest = draft.hints.filter(
    ({ code }) => code !== 'TEMPLATE_GONE' || (match === null && !lost),
  )
  const gone = (name: string): DictationHint => ({
    code: 'TEMPLATE_GONE',
    detail: clipText(name, 100).text,
  })
  const hints = lost ? [gone(current.name), ...rest].slice(0, 4) : rest
  return { draft: { ...draft, hints, template: choice(use) }, lostCheck: lost }
}

const EVENT_TIMING = new Set(['allDay', 'date', 'endDate', 'startTime', 'endTime'])

/**
 * Feldänderung aus Karte oder Dialog: Felder setzen, UNSURE/PAST/INVALID an
 * den geänderten Feldern entfernen, dann PAST für die geänderten Daten neu
 * (gegen today), dann `validateDraft`.
 *
 * Dazu: Ändert sich, was den Vergleich ausmacht (Titel, bei Terminen die
 * Tage, bei Sendungen die Nummer), fällt die Duplikat-Marke weg; die nächste
 * Neuprüfung setzt sie, falls sie noch zutrifft. Bei Terminen fallen «endet
 * am Folgetag» und «Ende liegt vor dem Beginn» mit jeder Zeitänderung, bei
 * Sendungen «passt nicht zur Sendungsart» mit jedem Wechsel der Art.
 *
 * Aufgaben: Neue Titel der Schritte ohne `stepAfter` behalten die Reihenfolge,
 * soweit sie noch gilt; eigene Schritte schalten den Vorlagenvorschlag aus.
 */
export function applyDraftEdit<D extends DictationCommittableDraft>(
  draft: D,
  patch: Partial<Omit<D, 'kind' | 'flags' | 'hints' | 'duplicate' | 'fragment'>>,
  ctx: { today: PlainDate; shops: ReadonlyArray<{ id: string; name: string }> },
): D {
  const record = draft as unknown as Record<string, unknown>
  const changed = Object.entries(patch as Record<string, unknown>)
    .filter(([, value]) => value !== undefined)
    .filter(([key, value]) => JSON.stringify(record[key]) !== JSON.stringify(value))
    .map(([key]) => key)
  if (changed.length === 0) return draft

  const changedFields = new Set(changed.map(flagFieldOf).filter((f) => f !== null))
  const timingChanged = draft.kind === 'EVENT' && changed.some((key) => EVENT_TIMING.has(key))
  const endChanged = changed.includes('endDate') || changed.includes('endTime')
  const typeChanged = draft.kind === 'SHIPMENT' && changed.includes('shipmentType')

  let flags = draft.flags.filter((f) => {
    if (changedFields.has(f.field)) return false
    if (timingChanged && f.code === 'END_BEFORE_START') return false
    if (endChanged && f.code === 'NEXT_DAY') return false
    if (typeChanged && f.code === 'WRONG_FOR_SHIPMENT_TYPE') return false
    return true
  })

  let next = { ...record, ...(patch as Record<string, unknown>) } as unknown as D

  // Ein neuer Ortstext ohne Wahl aus der Liste: verknüpft nur bei genauem Namen.
  if (next.kind === 'EVENT' && changed.includes('location') && !changed.includes('placeId')) {
    next = { ...next, placeId: exactPlace(next.location, ctx.shops)?.id ?? null } as D
  }

  /*
   * Ein Folgetag-Ende, das sich nur aus den Uhrzeiten ergab, rechnet mit:
   * Wer «22 bis 1 Uhr» auf 22 bis 23:30 korrigiert, meint denselben Tag, und
   * wer den Tag verschiebt, verschiebt das Ende mit. Ein ausdrücklich
   * geändertes Enddatum gilt dagegen unverändert.
   */
  let endDateDerived = false
  if (
    draft.kind === 'EVENT' &&
    next.kind === 'EVENT' &&
    !changed.includes('endDate') &&
    ['date', 'startTime', 'endTime', 'allDay'].some((key) => changed.includes(key)) &&
    impliedNextDay(draft)
  ) {
    const start = clockMinutesOf(next.startTime)
    const end = clockMinutesOf(next.endTime)
    const overnight = !next.allDay && start !== null && end !== null && end < start
    const endDate = next.date === null ? null : overnight ? addPlainDays(next.date, 1) : null
    if (endDate !== next.endDate) endDateDerived = true
    next = { ...next, endDate } as D
    flags = overnight
      ? addFlag(flags, 'endTime', { level: 'UNSURE', code: 'NEXT_DAY', detail: null })
      : flags.filter((f) => f.code !== 'NEXT_DAY')
  }

  for (const [field, value] of draftDates(next)) {
    if (changedFields.has(field) && value !== null && value < ctx.today) {
      flags = addFlag(flags, field, { level: 'PAST', code: 'PAST', detail: null })
    }
  }

  const keyChanged =
    changed.includes('title') ||
    (draft.kind === 'EVENT' &&
      (changed.includes('date') || changed.includes('endDate') || endDateDerived)) ||
    (draft.kind === 'SHIPMENT' && changed.includes('tracking'))
  if (draft.kind === 'TASK' && next.kind === 'TASK')
    next = taskEdit(draft, next, changed, patch) as D
  const hints = next.hints.filter((hint) => !outdatedHint(hint.code, changed))
  let result: DictationCommittableDraft = { ...next, flags, hints }
  if (keyChanged) {
    result = { ...result, duplicate: null }
    if (result.kind === 'ITEM' && !changed.includes('relist')) result = { ...result, relist: false }
  }
  return validateDraft(result, ctx.shops) as D
}

export type DictationDuplicateAck =
  { source: 'EXISTING'; entityId: string } | { source: 'IN_DICTATION'; firstEntryId: string }

export interface DictationReviewCard {
  entryId: string
  draft: DictationDraft
  checked: boolean
  /** Gesetzt, sobald eine Karte mit Duplikat-Marke angehakt wird. */
  duplicateAck: DictationDuplicateAck | null
  /** Hat bei der letzten Neuprüfung ihren Haken verloren (hält die Prüfliste offen). */
  lostCheck: boolean
}

/** Die Bestätigung, die das Anhaken dieser Karte bedeutet (null ohne Marke). */
export function ackOf(draft: DictationDraft): DictationDuplicateAck | null {
  if (draft.kind === 'CHANGE_NOTICE' || draft.duplicate === null) return null
  return draft.duplicate.source === 'EXISTING'
    ? { source: 'EXISTING', entityId: draft.duplicate.entityId }
    : { source: 'IN_DICTATION', firstEntryId: draft.duplicate.firstEntryId }
}

function acknowledged(
  draft: DictationDraft,
  ack: DictationDuplicateAck | null,
  committed: ReadonlyMap<string, string>,
): boolean {
  if (draft.kind === 'CHANGE_NOTICE' || draft.duplicate === null) return true
  if (ack === null) return false
  const duplicate = draft.duplicate
  if (duplicate.source === 'EXISTING') {
    if (ack.source === 'EXISTING') return ack.entityId === duplicate.entityId
    return committed.get(ack.firstEntryId) === duplicate.entityId
  }
  return ack.source === 'IN_DICTATION' && ack.firstEntryId === duplicate.firstEntryId
}

/**
 * `markRepeats` über alle Karten, dann pro Karte: Marke vorhanden, Karte
 * angehakt und die Marke entspricht nicht `duplicateAck` → checked = false,
 * lostCheck = true. Entspricht: EXISTING mit gleicher entityId; IN_DICTATION
 * mit gleicher firstEntryId; EXISTING, dessen entityId die aus `committed`
 * (entryId → angelegte Kennung) für die bestätigte firstEntryId ist. Fällt
 * eine Marke weg, bleibt der Haken. CHANGE_NOTICE: checked immer false.
 */
export function reconcileReview<T extends DictationReviewCard>(
  cards: readonly T[],
  committed: ReadonlyMap<string, string>,
): T[] {
  return markRepeats(cards).map((card) => {
    if (card.draft.kind === 'CHANGE_NOTICE') {
      return card.checked ? { ...card, checked: false } : card
    }
    if (card.draft.kind === 'CHANGE' && card.draft.candidates.length === 0) {
      return card.checked ? { ...card, checked: false } : card
    }
    if (!card.checked || acknowledged(card.draft, card.duplicateAck, committed)) return card
    return { ...card, checked: false, lostCheck: true }
  })
}
