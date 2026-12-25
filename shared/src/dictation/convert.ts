import type {
  DictationChangeDraft,
  DictationDraft,
  DictationDraftKind,
  DictationEntityKind,
  DictationEventDraft,
  DictationFlag,
  DictationFlagField,
  DictationHint,
  DictationItemDraft,
  DictationShipmentDraft,
  DictationShipmentKind,
  DictationShopRef,
  DictationTaskDraft,
} from '../contracts/dictation.js'
import { replaceEszett } from '../text/fold.js'
import { formatDictationDay } from './format.js'
import { selectedCandidate, stepsAreNote, validateChangeDraft } from './change.js'
import { placeRefs, shopRefKey } from './collector.js'
import { draftFromModelEntry, type DictationDraftContext } from './draft-from-model.js'
import { addFlag, clipText, isStickyInvalid, joinLines, planTaskOf } from './flags.js'
import type { DictationEntryKind, DictationModelEntry } from './model-entry.js'
import {
  carryOrder,
  cleanStepLines,
  hasStepLine,
  orderFromModel,
  stepFieldsOf,
  stepLines,
  stepLinesOf,
} from './steps.js'
import { keepTemplate } from './template-match.js'
import { withLeftOut } from './supplement.js'
import { validateDraft } from './recheck.js'

/**
 * Art einer Karte wechseln (`docs/spec-diktat.md`, 3.4.6).
 *
 * Jede Abbildung ist fest. Was die Zielart nicht kennt, wird eine Zeile in
 * der Beschreibung bzw. Notiz, damit beim Wechsel nichts verloren geht. Die
 * Marken wandern mit ihrem Wert ins neue Feld; was dort nicht mehr passt
 * (etwa «morgens oder abends?» an einer Uhrzeit, die jetzt Text ist), fällt
 * weg. Rote Marken rechnet `validateDraft` am Schluss neu.
 */

export type DraftContextLite = Pick<DictationDraftContext, 'today' | 'shops' | 'tags'>

type Committable = Exclude<DictationDraft, { kind: 'UNTYPED' | 'CHANGE_NOTICE' | 'CHANGE' }>
type Convertible = Exclude<DictationDraft, { kind: 'CHANGE_NOTICE' | 'CHANGE' }>

const MODEL_KIND: Record<DictationEntityKind, DictationEntryKind> = {
  TASK: 'TASK',
  EVENT: 'EVENT',
  ITEM: 'PURCHASE',
  SHIPMENT: 'SHIPMENT',
}

const TITLE_MAX: Record<DictationEntityKind, number> = {
  TASK: 500,
  EVENT: 500,
  ITEM: 200,
  SHIPMENT: 300,
}
const UNTYPED_TITLE_MAX = 500
const DESCRIPTION_MAX = 50_000
const ITEM_NOTE_MAX = 2000
const SHIPMENT_NOTE_MAX = 5000
const LOCATION_MAX = 500

/** Marken, die zu einem Art-Wechsel nicht mitgehen. */
const DROPPED_ON_SWITCH = new Set([
  'KIND_UNSURE',
  'SHIPMENT_TYPE_UNSURE',
  'WRONG_FOR_SHIPMENT_TYPE',
])

type FieldMap = Partial<Record<DictationFlagField, DictationFlagField[]>>

/** Übernimmt die Marken: Titel und Karte bleiben, Felder nach `map`, rote ohne Zusatz fallen. */
function carryFlags(flags: readonly DictationFlag[], map: FieldMap): DictationFlag[] {
  let out: DictationFlag[] = []
  for (const flag of flags) {
    if (DROPPED_ON_SWITCH.has(flag.code)) continue
    if (flag.level === 'INVALID' && !isStickyInvalid(flag)) continue
    const targets =
      flag.field === 'title' || flag.field === 'card' ? [flag.field] : (map[flag.field] ?? [])
    for (const field of targets) out = addFlag(out, field, flag)
  }
  return out
}

function keptHints(hints: readonly DictationHint[]): DictationHint[] {
  return hints.filter((hint) => hint.code === 'RECURRENCE')
}

function shopName(
  ref: DictationShopRef | null,
  ctx: Pick<DraftContextLite, 'shops'>,
): string | null {
  if (ref === null) return null
  if (ref.kind === 'NEW') return ref.newShop
  if (ref.kind === 'AMBIGUOUS') return ref.query
  return ctx.shops.find((shop) => shop.id === ref.shopId)?.name ?? null
}

function durationText(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest} min`
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}

function timeLine(draft: DictationEventDraft): string | null {
  if (draft.allDay || draft.startTime === null) return null
  return draft.endTime ? `um ${draft.startTime} bis ${draft.endTime}` : `um ${draft.startTime}`
}

function shopsLine(
  refs: readonly DictationShopRef[],
  ctx: DraftContextLite,
  labels: readonly [string, string] = ['Ort', 'Orte'],
): string | null {
  const names = refs.map((ref) => shopName(ref, ctx)).filter((name) => name !== null)
  if (names.length === 0) return null
  return `${names.length === 1 ? labels[0] : labels[1]}: ${names.join(', ')}`
}

/** Der Ort eines Termins als Ortsbezug, wenn er aus der Liste ist (Paket D1). */
function eventPlaceRefs(draft: DictationEventDraft): DictationShopRef[] {
  return draft.placeId !== null ? [{ kind: 'MATCH', shopId: draft.placeId }] : []
}

/** Der erste Ort als Ort eines Termins, die weiteren als Zeile. */
function placeForEvent(
  refs: readonly DictationShopRef[],
  ctx: DraftContextLite,
): { location: string | null; placeId: string | null; rest: string | null } {
  const [first, ...rest] = refs
  if (first === undefined) return { location: null, placeId: null, rest: null }
  return {
    location: shopName(first, ctx),
    placeId: first.kind === 'MATCH' ? first.shopId : null,
    rest: shopsLine(rest, ctx, ['Weiterer Ort', 'Weitere Orte']),
  }
}

/** «Bis: So 06.12.», wenn ein Termin über mehrere Tage geht (die Zielart kennt kein Ende). */
function endDateLine(draft: DictationEventDraft, ctx: DraftContextLite): string | null {
  if (draft.endDate === null || draft.endDate === draft.date) return null
  return line('Bis', formatDictationDay(draft.endDate, ctx.today))
}

/** «Ab: Mo 07.12.», wenn eine Aufgabe neben der Frist einen frühesten Tag hat. */
function fromDateLine(draft: DictationTaskDraft, ctx: DraftContextLite): string | null {
  if (draft.fromDate === null || draft.dueDate === null || draft.fromDate === draft.dueDate) {
    return null
  }
  return line('Ab', formatDictationDay(draft.fromDate, ctx.today))
}

function line(label: string, value: string | null | undefined): string | null {
  return value ? `${label}: ${value}` : null
}

/** Text auf das Ziel kürzen; gekürzt → gelb «zu lang, gekürzt» am Feld. */
function fit(
  flags: DictationFlag[],
  text: string | null,
  max: number,
  field: DictationFlagField,
): { text: string | null; flags: DictationFlag[] } {
  if (text === null) return { text, flags }
  const clipped = clipText(text, max)
  return {
    text: clipped.text,
    flags: clipped.clipped
      ? addFlag(flags, field, { level: 'UNSURE', code: 'TOO_LONG', detail: null })
      : flags,
  }
}

function common(draft: Committable, toKind: DictationEntityKind, map: FieldMap) {
  const flags = carryFlags(draft.flags, map)
  const title = fit(flags, draft.title, TITLE_MAX[toKind], 'title')
  return {
    title: title.text ?? '',
    fragment: draft.fragment,
    flags: title.flags,
    hints: keptHints(draft.hints),
    duplicate: null,
  }
}

function toTask(draft: Committable, ctx: DraftContextLite): DictationTaskDraft {
  const map: FieldMap = { description: ['description'], note: ['description'], tags: ['tags'] }
  let fromDate: string | null = null
  let dueDate: string | null = null
  let lines: Array<string | null> = []
  let tagIds: string[] = []
  let hints: DictationHint[] = []
  let places: DictationShopRef[] = []
  switch (draft.kind) {
    case 'EVENT':
      fromDate = draft.date
      dueDate = draft.endDate ?? draft.date
      map.date = draft.endDate === null ? ['fromDate', 'dueDate'] : ['fromDate']
      map.endDate = ['dueDate']
      // Ein Ort aus der Liste wird ein möglicher Ort, ein freier eine Zeile.
      places = eventPlaceRefs(draft)
      if (places.length > 0) map.location = ['places']
      lines = [
        draft.description,
        timeLine(draft),
        places.length > 0 ? null : line('Ort', draft.location),
      ]
      tagIds = draft.tagIds
      if (!draft.allDay && draft.startTime !== null) {
        hints = [{ code: 'TASK_TIME', detail: draft.startTime }]
      }
      break
    case 'ITEM':
      dueDate = draft.neededBy
      map.neededBy = ['dueDate']
      places = [...draft.shops]
      map.shops = ['places']
      lines = [line('Menge', draft.quantity), draft.note]
      break
    case 'SHIPMENT':
      if (draft.pickupUntil !== null || draft.sendBy !== null) {
        dueDate = draft.pickupUntil ?? draft.sendBy
        map[draft.pickupUntil !== null ? 'pickupUntil' : 'sendBy'] = ['dueDate']
      } else {
        fromDate = dueDate = draft.expectedOn
        map.expectedOn = ['fromDate', 'dueDate']
      }
      lines = [
        line('Händler', shopName(draft.merchant, ctx)),
        line(shipmentPlaceLabel(draft.shipmentType), shopName(draft.pickupPlace, ctx)),
        line('Sendungsnummer', draft.tracking),
        dueDate !== null && draft.expectedOn !== null && dueDate !== draft.expectedOn
          ? line('Erwartet', formatDictationDay(draft.expectedOn, ctx.today))
          : null,
        draft.note,
      ]
      break
    case 'TASK':
      return draft
  }
  const base = common(draft, 'TASK', map)
  const description = fit(base.flags, joinLines(lines), DESCRIPTION_MAX, 'description')
  return {
    kind: 'TASK',
    ...base,
    flags: description.flags,
    hints: [...base.hints, ...hints],
    description: description.text,
    fromDate,
    dueDate,
    estimatedMinutes: null,
    places,
    steps: [],
    stepAfter: [],
    template: null,
    errands: [],
    tagIds,
  }
}

function shipmentPlaceLabel(type: DictationShipmentKind | null): string {
  return type === 'RETURN' || type === 'SEND' ? 'Abgabeort' : 'Abholort'
}

function taskExtraLines(draft: DictationTaskDraft): Array<string | null> {
  return [
    draft.estimatedMinutes ? `Geschätzte Dauer: ${durationText(draft.estimatedMinutes)}` : null,
    ...stepLines(stepLinesOf(draft)),
  ]
}

function toEvent(draft: Committable, ctx: DraftContextLite): DictationEventDraft {
  const map: FieldMap = { description: ['description'], note: ['description'], tags: ['tags'] }
  let date: string | null = null
  let endDate: string | null = null
  let location: string | null = null
  let placeId: string | null = null
  let lines: Array<string | null> = []
  let tagIds: string[] = []
  switch (draft.kind) {
    case 'TASK': {
      date = draft.fromDate ?? draft.dueDate
      map[draft.fromDate !== null ? 'fromDate' : 'dueDate'] = ['date']
      if (draft.fromDate !== null && draft.dueDate !== null && draft.fromDate < draft.dueDate) {
        endDate = draft.dueDate
        map.dueDate = ['endDate']
      }
      const place = placeForEvent(draft.places, ctx)
      location = place.location
      placeId = place.placeId
      map.places = ['location']
      lines = [draft.description, ...taskExtraLines(draft), place.rest]
      tagIds = draft.tagIds
      break
    }
    case 'ITEM': {
      date = draft.neededBy
      map.neededBy = ['date']
      const place = placeForEvent(draft.shops, ctx)
      location = place.location
      placeId = place.placeId
      map.shops = ['location']
      lines = [line('Menge', draft.quantity), place.rest, draft.note]
      break
    }
    case 'SHIPMENT': {
      date = draft.expectedOn ?? draft.pickupUntil ?? draft.sendBy
      const source =
        draft.expectedOn !== null
          ? 'expectedOn'
          : draft.pickupUntil !== null
            ? 'pickupUntil'
            : 'sendBy'
      map[source] = ['date']
      map.pickupPlace = ['location']
      location = shopName(draft.pickupPlace, ctx)
      placeId = draft.pickupPlace?.kind === 'MATCH' ? draft.pickupPlace.shopId : null
      lines = [
        line('Händler', shopName(draft.merchant, ctx)),
        line('Sendungsnummer', draft.tracking),
        draft.note,
      ]
      break
    }
    case 'EVENT':
      return draft
  }
  const base = common(draft, 'EVENT', map)
  const description = fit(base.flags, joinLines(lines), DESCRIPTION_MAX, 'description')
  const place = fit(description.flags, location, LOCATION_MAX, 'location')
  return {
    kind: 'EVENT',
    ...base,
    flags: place.flags,
    allDay: false,
    date,
    endDate,
    startTime: null,
    endTime: null,
    location: place.text,
    placeId: place.text === null ? null : placeId,
    description: description.text,
    busy: true,
    tagIds,
  }
}

function toItem(draft: Committable, ctx: DraftContextLite): DictationItemDraft {
  const map: FieldMap = { note: ['note'], description: ['note'] }
  let neededBy: string | null = null
  let shops: DictationShopRef[] = []
  let lines: Array<string | null> = []
  switch (draft.kind) {
    case 'EVENT':
      neededBy = draft.date
      map.date = ['neededBy']
      shops = eventPlaceRefs(draft)
      if (shops.length > 0) map.location = ['shops']
      lines = [
        timeLine(draft),
        endDateLine(draft, ctx),
        shops.length > 0 ? null : line('Ort', draft.location),
        draft.description,
      ]
      break
    case 'TASK':
      neededBy = draft.dueDate ?? draft.fromDate
      map[draft.dueDate !== null ? 'dueDate' : 'fromDate'] = ['neededBy']
      shops = [...draft.places]
      map.places = ['shops']
      lines = [draft.description, ...taskExtraLines(draft)]
      break
    case 'SHIPMENT':
      neededBy = draft.pickupUntil ?? draft.sendBy ?? draft.expectedOn
      map[
        draft.pickupUntil !== null ? 'pickupUntil' : draft.sendBy !== null ? 'sendBy' : 'expectedOn'
      ] = ['neededBy']
      if (draft.merchant !== null) {
        shops = [draft.merchant]
        map.merchant = ['shops']
      }
      lines = [
        line(shipmentPlaceLabel(draft.shipmentType), shopName(draft.pickupPlace, ctx)),
        line('Sendungsnummer', draft.tracking),
        draft.note,
      ]
      break
    case 'ITEM':
      return draft
  }
  const base = common(draft, 'ITEM', map)
  const note = fit(base.flags, joinLines(lines), ITEM_NOTE_MAX, 'note')
  return {
    kind: 'ITEM',
    ...base,
    flags: note.flags,
    quantity: null,
    note: note.text,
    neededBy,
    shops,
    relist: false,
  }
}

function toShipment(draft: Committable, ctx: DraftContextLite): DictationShipmentDraft {
  const map: FieldMap = { note: ['note'], description: ['note'] }
  let type: DictationShipmentKind = 'EXPECTED'
  let expectedOn: string | null = null
  let pickupUntil: string | null = null
  let merchant: DictationShopRef | null = null
  let lines: Array<string | null> = []
  switch (draft.kind) {
    case 'EVENT':
      expectedOn = draft.date
      map.date = ['expectedOn']
      lines = [
        timeLine(draft),
        endDateLine(draft, ctx),
        line('Ort', draft.location),
        draft.description,
      ]
      break
    case 'TASK':
      // Entscheid 22: mit Frist «liegt bereit» (Frist = Abholfrist), sonst «erwartet».
      if (draft.dueDate !== null) {
        type = 'READY'
        pickupUntil = draft.dueDate
        map.dueDate = ['pickupUntil']
      } else {
        expectedOn = draft.fromDate
        map.fromDate = ['expectedOn']
      }
      lines = [
        draft.description,
        fromDateLine(draft, ctx),
        ...taskExtraLines(draft),
        shopsLine(draft.places, ctx),
      ]
      break
    case 'ITEM':
      expectedOn = draft.neededBy
      map.neededBy = ['expectedOn']
      merchant = draft.shops[0] ?? null
      map.shops = ['merchant']
      lines = [
        line('Menge', draft.quantity),
        shopsLine(draft.shops.slice(1), ctx, ['Weiterer Ort', 'Weitere Orte']),
        draft.note,
      ]
      break
    case 'SHIPMENT':
      return draft
  }
  const base = common(draft, 'SHIPMENT', map)
  const note = fit(base.flags, joinLines(lines), SHIPMENT_NOTE_MAX, 'note')
  return {
    kind: 'SHIPMENT',
    ...base,
    flags: addFlag(note.flags, 'shipmentType', {
      level: 'UNSURE',
      code: 'SHIPMENT_TYPE_UNSURE',
      detail: null,
    }),
    shipmentType: type,
    merchant,
    pickupPlace: null,
    expectedOn,
    pickupUntil,
    sendBy: null,
    tracking: null,
    note: note.text,
    planTask: planTaskOf(type, null),
  }
}

/** Der Titel, den eine Karte ohne Art aus dem Modelleintrag bekommt. */
function untypedTitleOf(entry: DictationModelEntry): string {
  return clipText(replaceEszett(entry.title).trim(), UNTYPED_TITLE_MAX).text
}

/** Kann diese Änderung einer Aufgabe gelten? Nur dort haben Punkte und mögliche Orte ihren Platz. */
function forTask(change: DictationChangeDraft): boolean {
  const kind = selectedCandidate(change)?.entityKind ?? change.targetKind
  return kind === null || kind === 'TASK'
}

/** Die Orte der Änderungskarte, wenn sie dort bearbeitet wurden; sonst `null` (es gelten die gesagten). */
function editedPlaces(
  change: DictationChangeDraft,
  entry: DictationModelEntry,
  ctx: DraftContextLite,
): DictationShopRef[] | null {
  if (!forTask(change)) return null
  const now = change.changes.shops ?? []
  const keysOf = (refs: readonly DictationShopRef[]) => refs.map(shopRefKey).sort().join('|')
  return keysOf(now) === keysOf(placeRefs(entry.places, ctx.shops)) ? null : now
}

/**
 * Feste Abbildungen; was die Zielart nicht kennt, kommt als Zeile in
 * Beschreibung bzw. Notiz. UNTYPED → X: `draftFromModelEntry({ ...modelEntry,
 * kind: modelKindOf(X) }, { ...ctx, candidates: [], acquiredItemNames: [] })`.
 * CHANGE → X («stattdessen neu anlegen»): wie UNTYPED, Titel aus
 * `targetTitle`; das bisherige Datum bzw. die bisherige Uhrzeit gelten als
 * Datum bzw. Beginn, wenn sonst keines gesagt wurde.
 * CHANGE_NOTICE und Ziel = eigene Art: unverändert zurück. `duplicate` wird
 * `null` (Neuprüfung folgt).
 */
export function convertDraft(
  draft: DictationDraft,
  toKind: DictationEntityKind,
  original: { modelEntry: DictationModelEntry },
  ctx: DraftContextLite,
): DictationDraft {
  if (draft.kind === 'CHANGE_NOTICE' || draft.kind === toKind) return draft
  if (draft.kind === 'CHANGE') {
    // Unteraufgaben wie in der Karte bearbeitet, nicht wie die KI sie nannte.
    const said = orderFromModel(original.modelEntry)
    const { lines, dropped } = cleanStepLines(said.lines)
    const steps = draft.changes.steps ?? (stepsAreNote(original.modelEntry) ? undefined : [])
    const unedited = !steps || JSON.stringify(steps) === JSON.stringify(stepFieldsOf(lines).steps)
    const order = unedited
      ? { ...said, lines, dropped: said.dropped ?? dropped }
      : { lines: carryOrder(lines, steps), capped: false, dropped: null }
    const places = editedPlaces(draft, original.modelEntry, ctx)
    const entry = {
      ...original.modelEntry,
      ...(places
        ? { places: places.map((ref) => shopName(ref, ctx)).filter((name) => name !== null) }
        : {}),
    }
    const converted = draftFromModelEntry(
      asNewEntry(entry, toKind),
      { ...ctx, candidates: [], acquiredItemNames: [] },
      { order },
    )
    if (converted.kind === 'CHANGE_NOTICE' || converted.kind === 'CHANGE') return converted
    if (converted.kind === 'TASK' && places) {
      // Die gewählten Bezüge selbst: Über den Namen fände sich vielleicht ein anderer Ort.
      const flags = converted.flags.filter((flag) => flag.field !== 'places')
      return validateDraft({ ...converted, places, flags, duplicate: null }, ctx.shops)
    }
    return validateDraft({ ...converted, duplicate: null }, ctx.shops)
  }
  if (draft.kind === 'UNTYPED') {
    const converted = draftFromModelEntry(
      { ...original.modelEntry, kind: MODEL_KIND[toKind] },
      { ...ctx, candidates: [], acquiredItemNames: [] },
    )
    if (converted.kind === 'CHANGE_NOTICE' || converted.kind === 'CHANGE') return converted
    // Die Art ist jetzt gewählt: «Art unsicher» gilt nicht mehr.
    let flags = converted.flags.filter((f) => f.code !== 'KIND_UNSURE')
    let title = converted.title
    // Ein schon von Hand korrigierter Titel geht dem der KI vor.
    if (draft.title !== untypedTitleOf(original.modelEntry)) {
      const fitted = fit(
        flags.filter((f) => f.field !== 'title'),
        draft.title.trim(),
        TITLE_MAX[toKind],
        'title',
      )
      title = fitted.text ?? ''
      flags = fitted.flags
    }
    return validateDraft({ ...converted, title, flags, duplicate: null }, ctx.shops)
  }
  let converted: DictationDraft
  switch (toKind) {
    case 'TASK':
      converted = toTask(draft, ctx)
      break
    case 'EVENT':
      converted = toEvent(draft, ctx)
      break
    case 'ITEM':
      converted = toItem(draft, ctx)
      break
    case 'SHIPMENT':
      converted = toShipment(draft, ctx)
      break
  }
  return validateDraft(converted, ctx.shops)
}

export interface DictationKindHistory {
  draft: DictationDraft
  modelEntry: DictationModelEntry
  /** Stand je Art vor dem letzten Wechsel weg von ihr. */
  previousDrafts: Partial<Record<DictationDraftKind, DictationDraft>>
}

/**
 * Ein in der Zwischenart geänderter Titel geht auf dem Rückweg nicht
 * verloren: Der gemerkte Stand bekommt den aktuellen Titel samt dessen Marken.
 */
function withTitleOf<D extends Convertible>(remembered: D, from: Convertible): D {
  if (remembered.title === from.title) return remembered
  const max = remembered.kind === 'UNTYPED' ? UNTYPED_TITLE_MAX : TITLE_MAX[remembered.kind]
  const titleFlags = from.flags.filter((f) => f.field === 'title' && f.code !== 'TOO_LONG')
  const fitted = fit(
    [...remembered.flags.filter((f) => f.field !== 'title'), ...titleFlags],
    from.title,
    max,
    'title',
  )
  const title = fitted.text ?? ''
  return {
    ...remembered,
    title,
    flags: fitted.flags,
    ...(remembered.kind === 'TASK'
      ? { template: keepTemplate(remembered.template, remembered.title, title) }
      : {}),
  }
}

/**
 * Trägt diese Änderung Punkte und Orte, die mit der neuen Aufgabe hin- und
 * hergehen? Nicht bei «erledigt» und «löschen» und nicht bei anderen Arten.
 */
function sharesWithTask({ op, changes }: DictationChangeDraft): boolean {
  return op === 'UPDATE' || (changes.steps ?? changes.shops) !== null
}

/** Orte, die nur das Ziel beschreiben («das Autowaschen in Hinwil»): keine Ergänzung. */
function describingPlaces(entry: DictationModelEntry, ctx: Pick<DraftContextLite, 'shops'>) {
  return placeRefs(entry.kind === 'CHANGE' ? [entry.targetPlace] : [], ctx.shops).map(shopRefKey)
}

/**
 * Die Aufgabe, die diese Änderungskarte vorher war (umgewandelt mit «Zu ‹…›
 * hinzufügen» oder schon einmal «stattdessen neu»): mit den heutigen
 * Unteraufgaben und Orten der Änderung, ohne die übrigen Eingaben zu verlieren.
 */
function taskBehind(card: DictationKindHistory, ctx: DraftContextLite): DictationTaskDraft | null {
  const { draft, previousDrafts, modelEntry } = card
  const task = previousDrafts.TASK
  if (draft.kind !== 'CHANGE' || task?.kind !== 'TASK') return null
  if (!forTask(draft) || !sharesWithTask(draft)) return { ...task, duplicate: null }
  const { shops, removePlaces, steps } = draft.changes
  // Auf der Änderungskarte entfernte Orte bleiben weg; was die bestehende Aufgabe
  // schon hatte oder nur beschreibt, steht dort nicht unter «kommt dazu».
  const before = selectedCandidate(draft)?.before
  const removed = new Set((removePlaces ?? []).map(shopRefKey))
  const kept = new Set([
    ...(shops ?? []).map(shopRefKey),
    ...describingPlaces(modelEntry, ctx),
    ...(before?.kind === 'TASK' ? (before.places ?? []) : [])
      .map(({ shopId }) => `id:${shopId}`)
      .filter((key) => !removed.has(key)),
  ])
  const places = task.places.filter((ref) => kept.has(shopRefKey(ref)))
  const known = new Set(places.map(shopRefKey))
  const next = validateDraft(
    {
      ...task,
      duplicate: null,
      ...stepFieldsOf(carryOrder(stepLinesOf(task), steps ?? [])),
      places: [...places, ...(shops ?? []).filter((ref) => !known.has(shopRefKey(ref)))],
    },
    ctx.shops,
  )
  return next.kind === 'TASK' ? next : null
}

/** Zurück zu einer schon besuchten Art stellt deren Stand wieder her («wieder wie vorher»). */
export function switchCardKind<T extends DictationKindHistory>(
  card: T,
  toKind: DictationEntityKind,
  ctx: DraftContextLite,
): T {
  const from = card.draft
  if (from.kind === 'CHANGE_NOTICE' || from.kind === toKind) return card
  const remembered = card.previousDrafts[toKind]
  const behind = taskBehind(card, ctx)
  const draft =
    remembered !== undefined &&
    remembered.kind !== 'CHANGE_NOTICE' &&
    remembered.kind !== 'CHANGE' &&
    from.kind !== 'CHANGE'
      ? validateDraft({ ...withTitleOf(remembered, from), duplicate: null }, ctx.shops)
      : convertDraft(behind ?? from, toKind, card, ctx)
  const previousDrafts: Partial<Record<DictationDraftKind, DictationDraft>> = {
    ...card.previousDrafts,
    ...(behind ? { TASK: behind } : {}),
    [from.kind]: from,
  }
  delete previousDrafts[toKind]
  return { ...card, draft, previousDrafts }
}

type ShipmentDateField = 'expectedOn' | 'pickupUntil' | 'sendBy'
const TARGET: Record<DictationShipmentKind, ShipmentDateField> = {
  EXPECTED: 'expectedOn',
  READY: 'pickupUntil',
  RETURN: 'sendBy',
  SEND: 'sendBy',
}

/** Verschiebt das Datum ins passende Feld (expectedOn ↔ pickupUntil ↔ sendBy), setzt planTask neu. */
export function setShipmentType(
  draft: DictationShipmentDraft,
  type: DictationShipmentKind,
): DictationShipmentDraft {
  const dates: Record<ShipmentDateField, string | null> = {
    expectedOn: draft.expectedOn,
    pickupUntil: draft.pickupUntil,
    sendBy: draft.sendBy,
  }
  const source: ShipmentDateField | undefined = draft.shipmentType
    ? TARGET[draft.shipmentType]
    : (['expectedOn', 'pickupUntil', 'sendBy'] as const).find((f) => dates[f] !== null)
  const target = TARGET[type]
  const moved = new Map<ShipmentDateField, ShipmentDateField>()
  if (source !== undefined && source !== target && dates[source] !== null) {
    dates[target] = dates[source]
    dates[source] = null
    moved.set(source, target)
  }
  const outgoing = type === 'RETURN' || type === 'SEND'
  const cleared: ShipmentDateField[] = outgoing ? ['expectedOn', 'pickupUntil'] : ['sendBy']
  for (const field of cleared) dates[field] = null

  let flags: DictationFlag[] = []
  for (const flag of draft.flags) {
    if (flag.field === 'shipmentType') continue // die Art ist jetzt gewählt
    if (flag.code === 'WRONG_FOR_SHIPMENT_TYPE') continue
    const field = flag.field as ShipmentDateField
    if (moved.has(field)) {
      flags = addFlag(flags, moved.get(field)!, flag)
      continue
    }
    if (cleared.includes(field)) continue
    if (field === target && moved.size > 0) continue // der alte Wert im Zielfeld ist weg
    flags = addFlag(flags, flag.field, flag)
  }

  return validateDraft({
    ...draft,
    ...dates,
    flags,
    shipmentType: type,
    planTask: planTaskOf(type, draft.pickupPlace),
  }) as DictationShipmentDraft
}

/** Der Modelleintrag einer Änderung als neuer Eintrag der Art `toKind`. */
function asNewEntry(entry: DictationModelEntry, toKind: DictationEntityKind): DictationModelEntry {
  const title = entry.targetTitle.trim() || entry.title
  const kind = MODEL_KIND[toKind]
  const saidDates = (
    [
      'dueDate',
      'onDate',
      'fromDate',
      'date',
      'endDate',
      'neededBy',
      'expectedOn',
      'pickupUntil',
      'sendBy',
    ] as const
  ).some((field) => entry[field].basis !== 'NONE')
  const next: DictationModelEntry = {
    ...entry,
    kind,
    title,
    changeOp: 'NONE',
    targetKind: 'NONE',
    targetTitle: '',
    targetPlace: '',
    removePlaces: [],
    shiftMinutes: 0,
    targetDate: { value: '', basis: 'NONE', weekday: 0, offset: 0 },
    targetTime: { value: '', basis: 'NONE' },
  }
  if (!saidDates && entry.targetDate.basis !== 'NONE') {
    const field =
      toKind === 'TASK'
        ? 'onDate'
        : toKind === 'ITEM'
          ? 'neededBy'
          : toKind === 'SHIPMENT'
            ? 'expectedOn'
            : 'date'
    next[field] = entry.targetDate
  }
  if (entry.startTime.basis === 'NONE' && entry.targetTime.basis !== 'NONE') {
    next.startTime = entry.targetTime
  }
  if (
    (toKind === 'ITEM' || toKind === 'TASK') &&
    entry.places.length === 0 &&
    entry.targetPlace.trim() !== ''
  ) {
    next.places = [entry.targetPlace]
  }
  if (toKind === 'SHIPMENT' && entry.merchant.trim() === '' && entry.targetPlace.trim() !== '') {
    next.merchant = entry.targetPlace
  }
  return next
}

/** Gesagte Orte, die auf dem Umweg über eine andere Art eine Zeile wurden («Ort: Coop»). */
const PLACE_LINE = /^(Ort|Orte|Weiterer Ort|Weitere Orte): /

/**
 * Die gemerkte Änderung mit den heutigen Punkten und Orten der neuen Aufgabe:
 * Was dort dazukam oder wegfiel (auch über «Als eigene Aufgaben»), gilt.
 */
function changeWithTask(
  change: DictationChangeDraft,
  task: DictationTaskDraft,
  entry: DictationModelEntry,
  ctx: Pick<DraftContextLite, 'today' | 'shops'>,
): DictationChangeDraft {
  if (!forTask(change) || !sharesWithTask(change)) return change
  const lines = (task.description ?? '').split('\n')
  const wereSteps = change.changes.steps ?? []
  const wereShops = change.changes.shops ?? []
  // Termin und zurück: Punkte und Orte stehen in der Beschreibung, weggelassen hat sie niemand.
  const steps = [
    ...task.steps,
    ...wereSteps.filter((step) => !task.steps.includes(step) && hasStepLine(lines, step)),
  ]
  const placeLines = lines.filter((text) => PLACE_LINE.test(text))
  const inText = (ref: DictationShopRef) => {
    const name = shopName(ref, ctx)
    return name !== null && placeLines.some((text) => text.includes(name))
  }
  const own = new Set(wereShops.map(shopRefKey))
  const describing = new Set(describingPlaces(entry, ctx))
  const present = new Set(task.places.map(shopRefKey))
  const shops = [
    ...task.places.filter((ref) => own.has(shopRefKey(ref)) || !describing.has(shopRefKey(ref))),
    ...wereShops.filter((ref) => !present.has(shopRefKey(ref)) && inText(ref)),
  ]
  const same = (a: readonly string[], b: readonly string[]) =>
    JSON.stringify(a) === JSON.stringify(b)
  const sameSteps = same(steps, wereSteps)
  const sameShops = same(shops.map(shopRefKey), wereShops.map(shopRefKey))
  return {
    ...change,
    // Marken und «Zweimal genannt …» beschreiben das Gesagte, nicht das Bearbeitete.
    flags: change.flags.filter(
      ({ field }) => (sameSteps || field !== 'steps') && (sameShops || field !== 'shops'),
    ),
    hints: change.hints.filter((hint) => sameSteps || hint.code !== 'STEPS_REPEATED'),
    changes: {
      ...change.changes,
      steps: steps.length > 0 ? steps : null,
      shops: shops.length > 0 ? shops : null,
    },
  }
}

/**
 * Zurück zur Änderungskarte, nachdem sie «stattdessen neu angelegt» werden
 * sollte (gemerkter Stand in `previousDrafts.CHANGE`); sonst unverändert.
 * Punkte und Orte gelten wie zuletzt auf der neuen Aufgabe; was sie sonst
 * trägt, bleibt dort gemerkt und wird genannt (`LEFT_OUT`).
 */
export function restoreChangeCard<T extends DictationKindHistory>(
  card: T,
  ctx: Pick<DraftContextLite, 'today' | 'shops'> & { tagsVisible?: boolean },
): T {
  const remembered = card.previousDrafts.CHANGE
  if (remembered === undefined || remembered.kind !== 'CHANGE' || card.draft.kind === 'CHANGE') {
    return card
  }
  const previousDrafts: Partial<Record<DictationDraftKind, DictationDraft>> = {
    ...card.previousDrafts,
    [card.draft.kind]: card.draft,
  }
  delete previousDrafts.CHANGE
  const task = previousDrafts.TASK
  if (task?.kind !== 'TASK') return { ...card, draft: remembered, previousDrafts }
  const draft = withLeftOut(
    changeWithTask(remembered, task, card.modelEntry, ctx),
    task,
    card.modelEntry,
    ctx,
  )
  return { ...card, draft: validateChangeDraft(draft, ctx), previousDrafts }
}

/** Gibt es eine Änderung, zu der es zurückgeht, und änderte sie noch etwas? */
export function canRestoreChange(
  card: DictationKindHistory,
  ctx: Pick<DraftContextLite, 'today' | 'shops'>,
): boolean {
  if (card.draft.kind === 'CHANGE') return false
  const { draft } = restoreChangeCard(card, ctx)
  if (draft.kind !== 'CHANGE') return false
  return draft.op !== 'UPDATE' || Object.values(draft.changes).some((value) => value !== null)
}
