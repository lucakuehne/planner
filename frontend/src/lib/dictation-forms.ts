import {
  dictationEventDraftSchema,
  dictationItemDraftSchema,
  dictationShipmentDraftSchema,
  dictationTaskDraftSchema,
  foldGerman,
  type DictationEventDraft,
  type DictationItemDraft,
  type DictationShipmentDraft,
  type DictationShipmentKind,
  type DictationShopRef,
  type DictationTaskDraft,
} from '@planner/shared'

/**
 * Die Details-Dialoge im Entwurfsmodus der Diktat-Prüfliste
 * (`docs/spec-diktat.md`, 5.7): Entwurf → Formular und zurück.
 *
 * Rein und ohne Vue, damit die Hin- und Rückwege in Node prüfbar sind. Die
 * Formulare tragen die Feldnamen der jeweiligen Dialoge; die `…ToDraft`-
 * Funktionen bekommen den bisherigen Entwurf und übernehmen `fragment`,
 * `flags`, `hints` und `duplicate` unverändert — neu bewertet wird erst in
 * der Karte (`applyDraftEdit`).
 *
 * Geprüft wird hier nur, was der Entwurf gar nicht tragen kann (keine Zahl,
 * zu lang, doppelter Laden). Was er tragen kann, aber falsch ist (Titel
 * fehlt, Datum vorbei), geht durch und wird in der Karte markiert.
 */

/** Rückgabe der `…ToDraft`-Funktionen: Fehler unter dem Feldnamen des Formulars. */
export type DraftFormResult<D> =
  { ok: true; draft: D } | { ok: false; fieldErrors: Record<string, string> }

// ── Läden ────────────────────────────────────────────────────────────────────

/** Wert eines Ladens, den erst das Übernehmen anlegt. */
export const NEW_SHOP_PREFIX = 'new:'
/** Wert eines mehrdeutigen Ladens aus dem Diktat (Kandidaten und Wortlaut als JSON). */
export const AMBIGUOUS_SHOP_PREFIX = 'ambiguous:'

/**
 * Ladenbezug → Wert der Auswahl (`ShopSelect` im Entwurfsmodus): die Id bei
 * einem Treffer, `new:<Name>` bei einem neuen Laden, `ambiguous:{…}` bei
 * einem mehrdeutigen (verlustfrei, damit ein unberührtes Feld bleibt, wie es war).
 */
export function shopRefToSelectValue(ref: DictationShopRef | null): string | null {
  if (!ref) return null
  switch (ref.kind) {
    case 'MATCH':
      return ref.shopId
    case 'NEW':
      return `${NEW_SHOP_PREFIX}${ref.newShop}`
    case 'AMBIGUOUS':
      return `${AMBIGUOUS_SHOP_PREFIX}${JSON.stringify({ query: ref.query, shopIds: ref.shopIds })}`
  }
}

/** Wert der Auswahl → Ladenbezug; leer oder unlesbar → `null`. */
export function selectValueToShopRef(value: string | null | undefined): DictationShopRef | null {
  if (!value) return null
  if (value.startsWith(NEW_SHOP_PREFIX)) {
    const name = value.slice(NEW_SHOP_PREFIX.length).trim()
    return name ? { kind: 'NEW', newShop: name } : null
  }
  if (value.startsWith(AMBIGUOUS_SHOP_PREFIX)) {
    const ambiguous = ambiguousShopOf(value)
    return ambiguous ? { kind: 'AMBIGUOUS', ...ambiguous } : null
  }
  return { kind: 'MATCH', shopId: value }
}

/** Name eines neuen Ladens aus `new:<Name>`, sonst `null`. */
export function newShopNameOf(value: string | null | undefined): string | null {
  if (!value?.startsWith(NEW_SHOP_PREFIX)) return null
  return value.slice(NEW_SHOP_PREFIX.length).trim() || null
}

/** Wortlaut und Kandidaten eines mehrdeutigen Ladens, sonst `null`. */
export function ambiguousShopOf(
  value: string | null | undefined,
): { query: string; shopIds: string[] } | null {
  if (!value?.startsWith(AMBIGUOUS_SHOP_PREFIX)) return null
  try {
    const parsed: unknown = JSON.parse(value.slice(AMBIGUOUS_SHOP_PREFIX.length))
    if (typeof parsed !== 'object' || parsed === null) return null
    const { query, shopIds } = parsed as { query?: unknown; shopIds?: unknown }
    if (typeof query !== 'string' || !Array.isArray(shopIds)) return null
    if (!shopIds.every((id): id is string => typeof id === 'string')) return null
    return { query, shopIds }
  } catch {
    return null
  }
}

/**
 * «+ Neuer Laden …» im Entwurfsmodus legt nichts an: Gibt es den Laden schon
 * (Gross/Klein und Umlaute egal), gilt er; sonst `new:<Name>`. Leer → `null`.
 */
export function draftShopValueForName(
  name: string,
  shops: ReadonlyArray<{ id: string; name: string }>,
): string | null {
  const trimmed = name.trim().replace(/\s+/g, ' ')
  if (!trimmed) return null
  const key = foldGerman(trimmed)
  const existing = shops.find((shop) => foldGerman(shop.name.trim()) === key)
  return existing ? existing.id : `${NEW_SHOP_PREFIX}${trimmed}`
}

// ── Gemeinsames ──────────────────────────────────────────────────────────────

interface IssueLike {
  code: string
  path: PropertyKey[]
  message: string
  maximum?: number | bigint
  origin?: string
}

function messageOf(issue: IssueLike): string {
  if (issue.code === 'too_big' && issue.maximum !== undefined) {
    const max = String(issue.maximum)
    if (issue.origin === 'string') return `Höchstens ${max} Zeichen.`
    if (issue.origin === 'array') return `Höchstens ${max} Einträge.`
    return `Höchstens ${max}.`
  }
  return issue.message
}

/** Prüft den fertigen Entwurf gegen das Vertragsschema und meldet unter den Formularfeldern. */
function finish<D>(
  schema: { safeParse(value: unknown): { success: boolean; error?: { issues: IssueLike[] } } },
  draft: D,
  fieldOf: Record<string, string>,
  errors: Record<string, string>,
): DraftFormResult<D> {
  const parsed = schema.safeParse(draft)
  for (const issue of parsed.success ? [] : (parsed.error?.issues ?? [])) {
    const head = issue.path[0]
    const field = typeof head === 'string' ? (fieldOf[head] ?? head) : 'form'
    errors[field] ??= messageOf(issue)
  }
  return Object.keys(errors).length > 0 ? { ok: false, fieldErrors: errors } : { ok: true, draft }
}

const text = (value: string): string | null => value.trim() || null
const day = (value: string): string | null => value.trim() || null
/** Ein Zeitfeld liefert «HH:MM» (oder mit Sekunden); leer → `null`. */
function time(value: string): string | null {
  const match = /^(\d{2}:\d{2})/.exec(value.trim())
  return match ? match[1]! : null
}

function addOneDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}

function tooLong(value: string, max: number): string | null {
  return [...value].length > max ? `Höchstens ${max} Zeichen.` : null
}

// ── Aufgabe ──────────────────────────────────────────────────────────────────

/** Die Felder von `TaskDialog`, die ein Aufgaben-Entwurf trägt. */
export interface TaskDraftForm {
  title: string
  descriptionMd: string
  /** «Frühestens beginnen» = `fromDate`. */
  earliestStartAt: string
  /** «Spätestens abschliessen» = `dueDate` (der Tag selbst, inklusiv). */
  latestEndAt: string
  estimatedDurationMinutes: string
  tagIds: string[]
  /**
   * Die bekannten Orte des Entwurfs (MATCH) als Ids für die Ortsauswahl.
   * Neue und mehrdeutige Orte bleiben in der Karte (`draftOtherPlaces`).
   */
  placeIds: string[]
}

export function taskDraftToForm(draft: DictationTaskDraft): TaskDraftForm {
  return {
    title: draft.title,
    descriptionMd: draft.description ?? '',
    earliestStartAt: draft.fromDate ?? '',
    latestEndAt: draft.dueDate ?? '',
    estimatedDurationMinutes: draft.estimatedMinutes === null ? '' : String(draft.estimatedMinutes),
    tagIds: [...draft.tagIds],
    placeIds: draft.places.flatMap((ref) => (ref.kind === 'MATCH' ? [ref.shopId] : [])),
  }
}

/**
 * Die Orte eines Aufgaben-Entwurfs, die der Dialog nicht als Auswahl führt:
 * neue («wird angelegt») und mehrdeutige («Ort wählen» in der Karte).
 */
export function draftOtherPlaces(
  draft: Pick<DictationTaskDraft, 'places'>,
): Array<{ label: string; ambiguous: boolean }> {
  return draft.places.flatMap((ref): Array<{ label: string; ambiguous: boolean }> => {
    if (ref.kind === 'NEW') {
      return [{ label: ref.online ? `${ref.newShop} (online)` : ref.newShop, ambiguous: false }]
    }
    if (ref.kind === 'AMBIGUOUS') return [{ label: ref.query, ambiguous: true }]
    return []
  })
}

export function taskFormToDraft(
  form: TaskDraftForm,
  previous: DictationTaskDraft,
): DraftFormResult<DictationTaskDraft> {
  const errors: Record<string, string> = {}
  const rawDuration = form.estimatedDurationMinutes.trim()
  let estimatedMinutes: number | null = null
  if (rawDuration) {
    const minutes = Number(rawDuration)
    if (!Number.isInteger(minutes) || minutes <= 0) {
      errors.estimatedDurationMinutes = 'Dauer in ganzen Minuten eingeben.'
    } else {
      estimatedMinutes = minutes
    }
  }
  const draft: DictationTaskDraft = {
    kind: 'TASK',
    title: form.title.trim(),
    fragment: previous.fragment,
    flags: previous.flags,
    hints: previous.hints,
    duplicate: previous.duplicate,
    description: text(form.descriptionMd),
    fromDate: day(form.earliestStartAt),
    dueDate: day(form.latestEndAt),
    estimatedMinutes,
    // Bekannte Orte aus der Auswahl des Dialogs, neue und mehrdeutige bleiben
    // (sie bearbeitet die Karte, Paket D1).
    places: [
      ...[...new Set(form.placeIds)].map((shopId) => ({ kind: 'MATCH' as const, shopId })),
      ...previous.places.filter((ref) => ref.kind !== 'MATCH'),
    ],
    // Schritte, Reihenfolge und Vorlage bearbeitet die Karte.
    steps: previous.steps,
    stepAfter: previous.stepAfter,
    template: previous.template,
    errands: previous.errands,
    tagIds: [...form.tagIds],
  }
  return finish(
    dictationTaskDraftSchema,
    draft,
    {
      description: 'descriptionMd',
      fromDate: 'earliestStartAt',
      dueDate: 'latestEndAt',
      estimatedMinutes: 'estimatedDurationMinutes',
    },
    errors,
  )
}

// ── Termin ───────────────────────────────────────────────────────────────────

/** Die Felder von `EventDialog`, die ein Termin-Entwurf trägt. */
export interface EventDraftForm {
  title: string
  isAllDay: boolean
  day: string
  startTime: string
  endTime: string
  /**
   * Ganztägig: letzter Tag (leer = wie `day`). Mit Uhrzeit: nur ein
   * **anderer** Tag des Endes, der sich nicht aus den Uhrzeiten ergibt;
   * leer heisst «am selben Tag» bzw. «am Folgetag», wenn das Ende nicht nach
   * dem Beginn liegt.
   */
  endDay: string
  location: string
  /** Der Ort aus der Liste zu `location` (Paket D1); `null` = freier Ort. */
  placeId: string | null
  busy: boolean
  descriptionMd: string
  tagIds: string[]
}

/** Endet ein Termin mit Uhrzeit am Folgetag, weil das Ende nicht nach dem Beginn liegt? */
export function endsNextDay(form: Pick<EventDraftForm, 'startTime' | 'endTime'>): boolean {
  const start = time(form.startTime)
  const end = time(form.endTime)
  return start !== null && end !== null && end <= start
}

/** Die Hinweiszeile im Dialog: Ende ≤ Beginn ohne eigenen Endtag heisst Folgetag. */
export function eventNextDayHint(form: EventDraftForm): string | null {
  if (form.isAllDay || form.endDay.trim()) return null
  return endsNextDay(form) ? 'endet am Folgetag' : null
}

export function eventDraftToForm(draft: DictationEventDraft): EventDraftForm {
  const base = {
    title: draft.title,
    isAllDay: draft.allDay,
    day: draft.date ?? '',
    // Ein leeres Ende bleibt leer — kein «+ 60 Minuten» (Befund B-3).
    startTime: draft.startTime ?? '',
    endTime: draft.endTime ?? '',
    location: draft.location ?? '',
    placeId: draft.placeId,
    busy: draft.busy,
    descriptionMd: draft.description ?? '',
    tagIds: [...draft.tagIds],
  }
  if (draft.allDay) return { ...base, endDay: draft.endDate ?? '' }
  const implicit =
    draft.endDate === null ||
    draft.endDate === draft.date ||
    (draft.date !== null && draft.endDate === addOneDay(draft.date) && endsNextDay(base))
  return { ...base, endDay: implicit ? '' : draft.endDate! }
}

export function eventFormToDraft(
  form: EventDraftForm,
  previous: DictationEventDraft,
): DraftFormResult<DictationEventDraft> {
  const errors: Record<string, string> = {}
  const date = day(form.day)
  const explicitEnd = day(form.endDay)
  const startTime = form.isAllDay ? null : time(form.startTime)
  const endTime = form.isAllDay ? null : time(form.endTime)

  let endDate: string | null
  if (form.isAllDay || (explicitEnd !== null && explicitEnd !== date)) {
    endDate = explicitEnd
  } else if (date !== null && endsNextDay(form)) {
    endDate = addOneDay(date)
  } else {
    endDate = null
  }
  if (date !== null && endDate !== null && endDate < date) {
    errors.endDay = 'Das Ende liegt vor dem Beginn.'
  }
  // Gleich gemeint, anders geschrieben («wie Beginn» als `null` oder als Tag):
  // die bisherige Schreibweise bleibt, damit ein unberührtes Feld unberührt ist.
  if (endDate !== previous.endDate && (endDate ?? date) === (previous.endDate ?? date)) {
    endDate = previous.endDate
  }

  const draft: DictationEventDraft = {
    kind: 'EVENT',
    title: form.title.trim(),
    fragment: previous.fragment,
    flags: previous.flags,
    hints: previous.hints,
    duplicate: previous.duplicate,
    allDay: form.isAllDay,
    date,
    endDate,
    startTime,
    endTime,
    location: text(form.location),
    placeId: text(form.location) === null ? null : form.placeId,
    description: text(form.descriptionMd),
    busy: form.busy,
    tagIds: [...form.tagIds],
  }
  return finish(
    dictationEventDraftSchema,
    draft,
    {
      allDay: 'isAllDay',
      date: 'day',
      endDate: 'endDay',
      description: 'descriptionMd',
    },
    errors,
  )
}

// ── Besorgen ─────────────────────────────────────────────────────────────────

/** Höchstlänge des Artikelnamens (wie beim Aufteilen, Entwurf 3.4.5 Regel 2). */
export const ITEM_TITLE_MAX = 200
/** Höchstlänge des Sendungstitels. */
export const SHIPMENT_TITLE_MAX = 300

/** Die Felder von `ItemDialog`, die ein Besorgen-Entwurf trägt (ohne Preis und Link). */
export interface ItemDraftForm {
  name: string
  quantity: string
  note: string
  neededBy: string
  /** Werte der Ladenauswahl in Reihenfolge; der erste ist der Hauptladen. */
  shops: Array<string | null>
}

export function itemDraftToForm(draft: DictationItemDraft): ItemDraftForm {
  return {
    name: draft.title,
    quantity: draft.quantity ?? '',
    note: draft.note ?? '',
    neededBy: draft.neededBy ?? '',
    shops: draft.shops.map((ref) => shopRefToSelectValue(ref)),
  }
}

function shopKey(ref: DictationShopRef): string | null {
  if (ref.kind === 'MATCH') return `id:${ref.shopId}`
  if (ref.kind === 'NEW') return `neu:${foldGerman(ref.newShop.trim())}`
  return null
}

export function itemFormToDraft(
  form: ItemDraftForm,
  previous: DictationItemDraft,
): DraftFormResult<DictationItemDraft> {
  const errors: Record<string, string> = {}
  const title = form.name.trim()
  const long = tooLong(title, ITEM_TITLE_MAX)
  if (long) errors.name = long

  const shops: DictationShopRef[] = []
  const seen = new Set<string>()
  form.shops.forEach((value, index) => {
    const ref = selectValueToShopRef(value)
    if (!ref) return
    const key = shopKey(ref)
    if (key !== null && seen.has(key)) {
      errors[`shops.${index}.shopId`] = 'Dieser Ort steht schon in der Liste.'
      return
    }
    if (key !== null) seen.add(key)
    shops.push(ref)
  })

  const draft: DictationItemDraft = {
    kind: 'ITEM',
    title,
    fragment: previous.fragment,
    flags: previous.flags,
    hints: previous.hints,
    duplicate: previous.duplicate,
    quantity: text(form.quantity),
    note: text(form.note),
    neededBy: day(form.neededBy),
    shops,
    relist: previous.relist,
  }
  return finish(dictationItemDraftSchema, draft, { title: 'name' }, errors)
}

// ── Sendung ──────────────────────────────────────────────────────────────────

/** Die Felder von `ShipmentDialog`, die ein Sendungs-Entwurf trägt. */
export interface ShipmentDraftForm {
  /** `null` nur nach einem Art-Wechsel der Karte: «Sendungsart wählen». */
  shipmentType: DictationShipmentKind | null
  title: string
  /** Händler als Wert der Ladenauswahl. */
  shopId: string | null
  /** Abhol- bzw. Abgabeort als Wert der Ladenauswahl. */
  pickupShopId: string | null
  tracking: string
  expectedOn: string
  pickupUntil: string
  sendBy: string
  note: string
  planTask: boolean
}

type ShipmentDateField = 'expectedOn' | 'pickupUntil' | 'sendBy'

/** Das Datumsfeld, in das eine Sendungsart ihr Datum legt. */
export function shipmentDateFieldOf(type: DictationShipmentKind): ShipmentDateField {
  if (type === 'EXPECTED') return 'expectedOn'
  if (type === 'READY') return 'pickupUntil'
  return 'sendBy'
}

const isOut = (type: DictationShipmentKind | null): boolean => type === 'RETURN' || type === 'SEND'

/** «Abholen/Abgeben einplanen» gibt es bei «liegt bereit» und bei OUT mit Ort (wie beim Anlegen von Hand). */
export function shipmentCanPlanTask(
  form: Pick<ShipmentDraftForm, 'shipmentType' | 'pickupShopId'>,
): boolean {
  return form.shipmentType === 'READY' || (isOut(form.shipmentType) && Boolean(form.pickupShopId))
}

/** Datumsfelder mit Wert, die zur gewählten Art nicht passen (IN: erwartet/abholen bis, OUT: aufgeben bis). */
export function shipmentForeignDates(form: ShipmentDraftForm): ShipmentDateField[] {
  if (form.shipmentType === null) return []
  const allowed: ShipmentDateField[] = isOut(form.shipmentType)
    ? ['sendBy']
    : ['expectedOn', 'pickupUntil']
  return (['expectedOn', 'pickupUntil', 'sendBy'] as const).filter(
    (field) => form[field].trim() !== '' && !allowed.includes(field),
  )
}

/** Welche Felder der Dialog im Entwurfsmodus zeigt: die der Art und alles, was einen Wert hat. */
export function shipmentVisibleFields(form: ShipmentDraftForm): {
  merchant: boolean
  expectedOn: boolean
  pickupUntil: boolean
  sendBy: boolean
  place: boolean
} {
  const type = form.shipmentType
  const filled = (field: ShipmentDateField) => form[field].trim() !== ''
  return {
    merchant: type !== 'SEND' || form.shopId !== null,
    expectedOn: type === 'EXPECTED' || filled('expectedOn'),
    pickupUntil: type === 'READY' || filled('pickupUntil'),
    sendBy: isOut(type) || filled('sendBy'),
    place: type === 'READY' || isOut(type) || form.pickupShopId !== null,
  }
}

/**
 * Art im Dialog wechseln: das Datum wandert ins Feld der neuen Art (falls
 * dort noch keines steht), «einplanen» richtet sich nach der Art.
 */
export function changeShipmentFormType(
  form: ShipmentDraftForm,
  type: DictationShipmentKind,
): ShipmentDraftForm {
  if (form.shipmentType === type) return form
  const next: ShipmentDraftForm = { ...form, shipmentType: type }
  const target = shipmentDateFieldOf(type)
  const source =
    form.shipmentType !== null
      ? shipmentDateFieldOf(form.shipmentType)
      : (['expectedOn', 'pickupUntil', 'sendBy'] as const).find(
          (field) => form[field].trim() !== '',
        )
  if (source && source !== target && next[source].trim() && !next[target].trim()) {
    next[target] = next[source]
    next[source] = ''
  }
  next.planTask = shipmentCanPlanTask(next)
  return next
}

export function shipmentDraftToForm(draft: DictationShipmentDraft): ShipmentDraftForm {
  return {
    shipmentType: draft.shipmentType,
    title: draft.title,
    shopId: shopRefToSelectValue(draft.merchant),
    pickupShopId: shopRefToSelectValue(draft.pickupPlace),
    tracking: draft.tracking ?? '',
    expectedOn: draft.expectedOn ?? '',
    pickupUntil: draft.pickupUntil ?? '',
    sendBy: draft.sendBy ?? '',
    note: draft.note ?? '',
    planTask: draft.planTask,
  }
}

export function shipmentFormToDraft(
  form: ShipmentDraftForm,
  previous: DictationShipmentDraft,
): DraftFormResult<DictationShipmentDraft> {
  const errors: Record<string, string> = {}
  const title = form.title.trim()
  const long = tooLong(title, SHIPMENT_TITLE_MAX)
  if (long) errors.title = long

  const draft: DictationShipmentDraft = {
    kind: 'SHIPMENT',
    // Leer ist gültig: der Server wählt dann `defaultShipmentTitle`.
    title,
    fragment: previous.fragment,
    flags: previous.flags,
    hints: previous.hints,
    duplicate: previous.duplicate,
    shipmentType: form.shipmentType,
    merchant: selectValueToShopRef(form.shopId),
    pickupPlace: selectValueToShopRef(form.pickupShopId),
    expectedOn: day(form.expectedOn),
    pickupUntil: day(form.pickupUntil),
    sendBy: day(form.sendBy),
    // Sendungsnummern bleiben, wie sie sind (nur Rand weg).
    tracking: text(form.tracking),
    note: text(form.note),
    planTask: form.planTask && shipmentCanPlanTask(form),
  }
  return finish(
    dictationShipmentDraftSchema,
    draft,
    { merchant: 'shopId', pickupPlace: 'pickupShopId' },
    errors,
  )
}
