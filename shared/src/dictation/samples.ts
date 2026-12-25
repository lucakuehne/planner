import type { DictationDraft, DictationShopRef } from '../contracts/dictation.js'
import type {
  DictationSampleCard,
  DictationSampleDraft,
  DictationSampleSide,
  DictationSampleValue,
  DictationSampleWireCard,
} from '../contracts/dictation-samples.js'
import { stepLinesOf } from './steps.js'
import { materializeShift, selectedCandidate } from './change.js'
import {
  EMPTY_MODEL_DATE,
  EMPTY_MODEL_TIME,
  storedModelEntrySchema,
  type DictationModelEntry,
} from './model-entry.js'

/**
 * Aufbewahrte Diktate: was das Gerät schickt und wie der Server Vorschlag und
 * Übernommenes vergleicht (`docs/entwurf-mehrteilige-aufgaben.md`, 9.2). Rein,
 * ohne Uhr und ohne Datenbank.
 */

// ── Modelleintrag ohne Platzhalter ───────────────────────────────────────────

/** Ein Eintrag, in dem nichts gesagt ist. */
export const EMPTY_MODEL_ENTRY: DictationModelEntry = {
  kind: 'UNKNOWN',
  title: '',
  fragment: '',
  unsure: [],
  recognitionFixes: [],
  tags: [],
  note: '',
  recurrence: '',
  dueDate: { ...EMPTY_MODEL_DATE },
  onDate: { ...EMPTY_MODEL_DATE },
  fromDate: { ...EMPTY_MODEL_DATE },
  date: { ...EMPTY_MODEL_DATE },
  endDate: { ...EMPTY_MODEL_DATE },
  startTime: { ...EMPTY_MODEL_TIME },
  endTime: { ...EMPTY_MODEL_TIME },
  durationMinutes: 0,
  allDay: false,
  showAsFree: false,
  location: '',
  quantity: '',
  places: [],
  removePlaces: [],
  steps: [],
  stepsInOrder: false,
  stepWaits: [],
  neededBy: { ...EMPTY_MODEL_DATE },
  shipmentType: 'NONE',
  merchant: '',
  pickupPlace: '',
  tracking: '',
  expectedOn: { ...EMPTY_MODEL_DATE },
  pickupUntil: { ...EMPTY_MODEL_DATE },
  sendBy: { ...EMPTY_MODEL_DATE },
  changeOp: 'NONE',
  targetKind: 'NONE',
  targetTitle: '',
  targetPlace: '',
  shiftMinutes: 0,
  targetDate: { ...EMPTY_MODEL_DATE },
  targetTime: { ...EMPTY_MODEL_TIME },
}

/** Nur die gesagten Felder: 30 volle Einträge sprengten sonst die Grenze von 100 kB je Anfrage. */
export function compactModelEntry(entry: DictationModelEntry): Record<string, unknown> {
  const empty = EMPTY_MODEL_ENTRY as unknown as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(entry).filter(
      ([key, value]) => key === 'kind' || JSON.stringify(value) !== JSON.stringify(empty[key]),
    ),
  )
}

/** Die Umkehrung von `compactModelEntry`, geprüft; `null`, wenn etwas nicht in die Form passt. */
export function expandModelEntry(compact: Record<string, unknown>): DictationModelEntry | null {
  const parsed = storedModelEntrySchema.safeParse({ ...EMPTY_MODEL_ENTRY, ...compact })
  return parsed.success ? parsed.data : null
}

// ── Karte → Probe ────────────────────────────────────────────────────────────

/** Der Inhalt einer Karte für die Probe; `null` bei alten Hinweiskarten. */
export function toSampleDraft(draft: DictationDraft): DictationSampleDraft | null {
  switch (draft.kind) {
    case 'TASK':
      return {
        kind: 'TASK',
        title: draft.title,
        description: draft.description,
        fromDate: draft.fromDate,
        dueDate: draft.dueDate,
        estimatedMinutes: draft.estimatedMinutes,
        places: draft.places,
        steps: draft.steps,
        stepAfter: draft.stepAfter,
      }
    case 'EVENT':
      return {
        kind: 'EVENT',
        title: draft.title,
        allDay: draft.allDay,
        date: draft.date,
        endDate: draft.endDate,
        startTime: draft.startTime,
        endTime: draft.endTime,
        location: draft.location,
        description: draft.description,
        busy: draft.busy,
      }
    case 'ITEM':
      return {
        kind: 'ITEM',
        title: draft.title,
        quantity: draft.quantity,
        note: draft.note,
        neededBy: draft.neededBy,
        shops: draft.shops,
      }
    case 'SHIPMENT':
      return {
        kind: 'SHIPMENT',
        title: draft.title,
        shipmentType: draft.shipmentType,
        merchant: draft.merchant,
        pickupPlace: draft.pickupPlace,
        expectedOn: draft.expectedOn,
        pickupUntil: draft.pickupUntil,
        sendBy: draft.sendBy,
        tracking: draft.tracking,
        note: draft.note,
        planTask: draft.planTask,
      }
    case 'UNTYPED':
      return { kind: 'UNTYPED', title: draft.title }
    case 'CHANGE': {
      const chosen = selectedCandidate(draft)
      const { placeId: _placeId, ...changes } = draft.changes
      void _placeId
      return {
        kind: 'CHANGE',
        title: draft.title,
        op: draft.op,
        target: chosen && {
          entityKind: chosen.entityKind,
          entityId: chosen.entityId,
          label: chosen.label,
        },
        changes,
      }
    }
    case 'CHANGE_NOTICE':
      return null
  }
}

/** Was `materializeShift` ausrechnet. */
const SHIFTED_FIELDS = [
  'date',
  'endDate',
  'startTime',
  'endTime',
  'fromDate',
  'dueDate',
  'neededBy',
  'expectedOn',
  'pickupUntil',
  'sendBy',
] as const

/**
 * Der übernommene Stand einer Karte. Bearbeitet man irgendein Feld einer
 * Karte mit «eine Stunde später», rechnet die App die Verschiebung in feste
 * Werte um (`editChangeValues`). Das ist keine Korrektur der Person: Was genau
 * dem Ausgerechneten entspricht, steht hier wieder wie im Vorschlag. Hat sie
 * eine Zeit wirklich geändert, bleiben nur diese und die weggefallene
 * Verschiebung als Unterschied.
 */
export function toAdoptedSampleDraft(
  draft: DictationDraft,
  proposed: DictationSampleDraft,
): DictationSampleDraft | null {
  const adopted = toSampleDraft(draft)
  if (
    draft.kind !== 'CHANGE' ||
    adopted?.kind !== 'CHANGE' ||
    proposed.kind !== 'CHANGE' ||
    proposed.changes.shiftMinutes === null ||
    adopted.changes.shiftMinutes !== null
  ) {
    return adopted
  }
  // Umgerechnet wurde mit dem damals gewählten Eintrag; das kann ein anderer sein als am Schluss.
  const chosen = selectedCandidate(draft)
  const options = [...(chosen ? [chosen] : []), ...draft.candidates].map((candidate) => {
    const shifted = materializeShift(candidate.before, { ...proposed.changes, placeId: null })
    return {
      shifted,
      equal: SHIFTED_FIELDS.filter((field) => adopted.changes[field] === shifted[field]).length,
    }
  })
  const best = options.reduce<(typeof options)[number] | null>(
    (found, option) => (found === null || option.equal > found.equal ? option : found),
    null,
  )
  if (best === null) return adopted
  const changes = { ...adopted.changes }
  for (const field of SHIFTED_FIELDS) {
    if (changes[field] === best.shifted[field]) changes[field] = proposed.changes[field]
  }
  if (best.equal === SHIFTED_FIELDS.length) changes.shiftMinutes = proposed.changes.shiftMinutes
  return { ...adopted, changes }
}

/** Alle `shopId` einer Probe, damit der Server ihre Namen laden kann. */
export function sampleShopIds(draft: DictationSampleDraft): string[] {
  return refsOf(draft).flatMap((ref) =>
    ref.kind === 'MATCH' ? [ref.shopId] : ref.kind === 'AMBIGUOUS' ? ref.shopIds : [],
  )
}

function refsOf(draft: DictationSampleDraft): DictationShopRef[] {
  const refs = (() => {
    switch (draft.kind) {
      case 'TASK':
        return draft.places
      case 'ITEM':
        return draft.shops
      case 'SHIPMENT':
        return [draft.merchant, draft.pickupPlace]
      case 'CHANGE':
        return [
          ...(draft.changes.shops ?? []),
          ...(draft.changes.removePlaces ?? []),
          draft.changes.merchant,
          draft.changes.pickupPlace,
        ]
      default:
        return []
    }
  })()
  return refs.filter((ref): ref is DictationShopRef => ref !== null)
}

const ONLINE_SUFFIX = ' (online)'
/** Zusatz eines Orts, der auf mehrere passte. */
export const AMBIGUOUS_SUFFIX = ' (mehrdeutig)'

function shopText(ref: DictationShopRef, names: ReadonlyMap<string, string>): string {
  switch (ref.kind) {
    case 'MATCH':
      return names.get(ref.shopId) ?? '(gelöschter Ort)'
    case 'NEW':
      return ref.online ? `${ref.newShop}${ONLINE_SUFFIX}` : ref.newShop
    case 'AMBIGUOUS':
      return `${ref.query}${AMBIGUOUS_SUFFIX}`
  }
}

/**
 * Eine Probe als flache Liste von Werten, Orte mit Namen. Der Name statt der
 * Kennung ist nötig: Ein «neuer» Ort, den eine andere Karte gerade angelegt
 * hat, wird bei der Neuprüfung zum bestehenden, ohne dass jemand korrigiert
 * hätte.
 */
export function sampleSideOf(
  draft: DictationSampleDraft,
  names: ReadonlyMap<string, string>,
): DictationSampleSide {
  const flat = ({ ...values }: Record<string, unknown>): Record<string, DictationSampleValue> =>
    Object.fromEntries(
      Object.entries(values).map(([key, value]): [string, DictationSampleValue] => {
        if (Array.isArray(value)) {
          // Unteraufgaben sind schon Text, alles übrige sind Orte.
          return [
            key,
            value.map((entry) =>
              typeof entry === 'string' ? entry : shopText(entry as DictationShopRef, names),
            ),
          ]
        }
        if (typeof value === 'object' && value !== null) {
          return [key, shopText(value as DictationShopRef, names)]
        }
        return [key, value as DictationSampleValue]
      }),
    )
  if (draft.kind === 'CHANGE') {
    const { title: newTitle, ...changes } = draft.changes
    return {
      kind: 'CHANGE',
      values: {
        // Der gesuchte Titel; `newTitle` ist eine gesagte Umbenennung.
        title: draft.title,
        op: draft.op,
        target: draft.target?.label ?? null,
        targetId: draft.target?.entityId ?? null,
        targetKind: draft.target?.entityKind ?? null,
        newTitle,
        ...flat(changes),
      },
    }
  }
  if (draft.kind === 'TASK') {
    const { kind, stepAfter: _stepAfter, ...values } = draft
    void _stepAfter
    // Je Schritt ein Text: '' = lose, sonst die Minuten. Ist alles lose, fehlt das Feld wie vor P4.
    const after = stepLinesOf(draft).map((line) => (line.after === null ? '' : String(line.after)))
    const ordered = after.some((text) => text !== '')
    return { kind, values: { ...flat(values), ...(ordered ? { stepAfter: after } : {}) } }
  }
  const { kind, ...values } = draft
  return { kind, values: flat(values) }
}

// ── Vergleichen ──────────────────────────────────────────────────────────────

const PLACE_FIELDS = new Set([
  'places',
  'shops',
  'removePlaces',
  'merchant',
  'pickupPlace',
  'location',
])
/** Nur zur Anzeige bzw. über `target` verglichen. */
const NOT_COMPARED = new Set(['targetId', 'targetKind'])

function comparable(field: string, value: DictationSampleValue | undefined): string {
  if (value === undefined || value === null || value === '') return ''
  if (Array.isArray(value)) {
    return value.length === 0 ? '' : JSON.stringify(value.map((name) => comparable(field, name)))
  }
  const text = String(value).trim()
  if (!PLACE_FIELDS.has(field)) return text
  // Gross/Klein und «(online)» eines Orts gleicht die App selbst an.
  const lower = text.toLowerCase()
  return lower.endsWith(ONLINE_SUFFIX) ? lower.slice(0, -ONLINE_SUFFIX.length).trim() : lower
}

/**
 * Was die Person geändert hat. Bei anderer Art nur die Art und die Felder,
 * die beide Arten kennen: Die übrigen hatte der Vorschlag gar nicht.
 */
export function sampleChanges(
  proposed: DictationSampleSide,
  adopted: DictationSampleSide,
): DictationSampleCard['changes'] {
  const changes: DictationSampleCard['changes'] = []
  const sameKind = proposed.kind === adopted.kind
  if (!sameKind) changes.push({ field: 'kind', before: proposed.kind, after: adopted.kind })
  for (const field of new Set([...Object.keys(adopted.values), ...Object.keys(proposed.values)])) {
    const shared = field in proposed.values && field in adopted.values
    if (NOT_COMPARED.has(field) || (!sameKind && !shared)) continue
    const before = proposed.values[field] ?? null
    const after = adopted.values[field] ?? null
    // Der gemeinte Eintrag zählt nach Kennung: Sein Text ändert sich mit ihm.
    const same =
      field === 'target'
        ? proposed.values.targetId === adopted.values.targetId
        : comparable(field, before) === comparable(field, after)
    if (!same) changes.push({ field, before, after })
  }
  return changes
}

/**
 * Eine Karte, wie sie gespeichert wird: Ergebnis, Korrekturen, beide Seiten.
 * Beantwortete Rückfragen stehen dabei, zählen aber nicht als Bearbeitung.
 */
export function sampleCardOf(
  card: DictationSampleWireCard,
  names: ReadonlyMap<string, string>,
): DictationSampleCard {
  const proposed = sampleSideOf(card.proposed, names)
  const adopted = card.adopted && sampleSideOf(card.adopted, names)
  const answered = new Set(card.answered)
  const changes = (adopted ? sampleChanges(proposed, adopted) : []).map((change) =>
    answered.has(change.field) ? { ...change, answered: true } : change,
  )
  // Bei anderer Art fehlen die Felder der neuen Art oben: Beantwortetes gehört trotzdem dazu.
  if (adopted && adopted.kind !== proposed.kind) {
    for (const field of answered) {
      const after = adopted.values[field]
      if (field in proposed.values || comparable(field, after) === '') continue
      changes.push({ field, before: null, after: after!, answered: true })
    }
  }
  const separate = card.separate.map((draft) => sampleSideOf(draft, names))
  const edited = changes.some((change) => !change.answered) || separate.length > 0
  return {
    entryId: card.entryId,
    result: edited ? 'EDITED' : adopted === null ? 'DISCARDED' : 'KEPT',
    duplicate: adopted === null && separate.length === 0 && card.duplicate,
    changes,
    proposed,
    adopted,
    separate,
  }
}
