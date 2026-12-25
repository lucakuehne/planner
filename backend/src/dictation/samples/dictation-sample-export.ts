import {
  AMBIGUOUS_SUFFIX,
  APP_TIMEZONE,
  DICTATION_DATE_BASES,
  localDateOf,
  isoWeekdayOf,
  resolveModelDate,
  type DictationModelEntry,
  type DictationSampleCard,
  type DictationSampleExport,
  type DictationSampleSide,
  type DictationSampleValue,
} from '@planner/shared'
import { type EntityManager } from 'typeorm'
import { loadContextNames } from '../dictation-context-names'

/**
 * Aufbewahrte Diktate → Fälle der Messreihe
 * (`backend/scripts/dictation-eval/README.md`, «Eigene Fälle»).
 *
 * Erwartet wird, was die Person am Ende übernommen hat: Unverändertes mit den
 * Angaben der KI (samt `basis`), Korrigiertes mit dem korrigierten Wert, dort
 * mit beliebiger `basis`, denn die richtige kennt niemand. Verworfene Karten
 * fallen weg. Angaben, die der Code aus einem anderen Feld der KI übernommen
 * oder selbst ergänzt hat, werden nicht erwartet.
 *
 * Ergänzt die Person ein Feld, das die KI leer liess, ist unklar, ob es gesagt
 * wurde: Es wird erwartet und in `checkByHand` genannt. Nicht so das Ende eines
 * Termins: Das verlangt die App, und die KI darf es nie erfinden.
 *
 * Antworten auf Rückfragen sagen nichts über einen Fehler der KI: Erwartet wird
 * dort, was sie vorschlug (`withoutAnswers`).
 */

type EvalCase = DictationSampleExport['cases'][number]
type ExpectedEntry = EvalCase['expected']['entries'][number]
type Db = Pick<EntityManager, 'query'>

export interface ExportableSample {
  id: string
  text: string
  note: string | null
  referenceAt: Date
  modelOutput: DictationModelEntry[]
  outcome: DictationSampleCard[]
}

const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const
const WEEKDAY_BASES = new Set(['WEEKDAY', 'THIS_WEEKDAY', 'NEXT_WEEKDAY'])
const ANY_DATE_BASIS = DICTATION_DATE_BASES.filter((basis) => basis !== 'NONE')

const KINDS: Record<string, string> = {
  TASK: 'TASK',
  EVENT: 'EVENT',
  ITEM: 'PURCHASE',
  SHIPMENT: 'SHIPMENT',
  CHANGE: 'CHANGE',
}

type FieldType = 'date' | 'time' | 'text' | 'plain' | 'quantity' | 'places' | 'busy'
/** Feld der Karte → Feld des Modellschemas und seine Form. */
type FieldMap = Record<string, readonly [model: keyof DictationModelEntry, type: FieldType]>

const FIELDS: Record<string, FieldMap> = {
  TASK: {
    fromDate: ['fromDate', 'date'],
    dueDate: ['dueDate', 'date'],
    estimatedMinutes: ['durationMinutes', 'plain'],
    places: ['places', 'places'],
    steps: ['steps', 'plain'],
  },
  EVENT: {
    allDay: ['allDay', 'plain'],
    date: ['date', 'date'],
    endDate: ['endDate', 'date'],
    startTime: ['startTime', 'time'],
    endTime: ['endTime', 'time'],
    location: ['location', 'text'],
    busy: ['showAsFree', 'busy'],
  },
  ITEM: {
    quantity: ['quantity', 'quantity'],
    neededBy: ['neededBy', 'date'],
    shops: ['places', 'places'],
  },
  SHIPMENT: {
    shipmentType: ['shipmentType', 'plain'],
    merchant: ['merchant', 'plain'],
    pickupPlace: ['pickupPlace', 'plain'],
    expectedOn: ['expectedOn', 'date'],
    pickupUntil: ['pickupUntil', 'date'],
    sendBy: ['sendBy', 'date'],
    tracking: ['tracking', 'plain'],
  },
  CHANGE: {
    op: ['changeOp', 'plain'],
    newTitle: ['title', 'text'],
    date: ['date', 'date'],
    endDate: ['endDate', 'date'],
    startTime: ['startTime', 'time'],
    endTime: ['endTime', 'time'],
    durationMinutes: ['durationMinutes', 'plain'],
    allDay: ['allDay', 'plain'],
    location: ['location', 'text'],
    fromDate: ['fromDate', 'date'],
    dueDate: ['dueDate', 'date'],
    quantity: ['quantity', 'quantity'],
    neededBy: ['neededBy', 'date'],
    shops: ['places', 'places'],
    removePlaces: ['removePlaces', 'places'],
    steps: ['steps', 'plain'],
    expectedOn: ['expectedOn', 'date'],
    pickupUntil: ['pickupUntil', 'date'],
    sendBy: ['sendBy', 'date'],
    tracking: ['tracking', 'plain'],
    merchant: ['merchant', 'plain'],
    pickupPlace: ['pickupPlace', 'plain'],
    shiftMinutes: ['shiftMinutes', 'plain'],
  },
}

const isBlank = (value: unknown) =>
  value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)

/** Hat die KI dieses Feld selbst gefüllt? */
function said(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'object' && value !== null && 'basis' in value) return value.basis !== 'NONE'
  return !isBlank(value) && value !== 0 && value !== false && value !== 'NONE'
}

type ModelDate = DictationModelEntry['date']
type ModelTime = DictationModelEntry['startTime']

function confirmedDate(model: ModelDate, value: string): Record<string, unknown> {
  return {
    value,
    basis: model.basis,
    ...(WEEKDAY_BASES.has(model.basis) && WEEKDAY_CODES[model.weekday - 1]
      ? { weekday: WEEKDAY_CODES[model.weekday - 1] }
      : {}),
    ...(model.offset !== 0 ? { offset: model.offset } : {}),
  }
}
const correctedDate = (value: string) => ({ value, basis: 'OTHER', basisAny: ANY_DATE_BASIS })

/** Die Felder eines erwarteten Eintrags zu einem Wert der Karte. */
function expectedFields(
  field: readonly [keyof DictationModelEntry, FieldType],
  value: DictationSampleValue,
  model: DictationModelEntry | null,
): Record<string, unknown> {
  const [name, type] = field
  switch (type) {
    case 'date':
      return {
        [name]: model
          ? confirmedDate(model[name] as ModelDate, String(value))
          : correctedDate(String(value)),
      }
    case 'time':
      return {
        [name]: model
          ? { value, basis: (model[name] as ModelTime).basis }
          : { value, basis: 'EXACT', basisAny: ['EXACT', 'BARE', 'DAYPART'] },
      }
    case 'text':
      return { [name]: { contains: [value] } }
    case 'busy':
      return { busy: value }
    case 'quantity': {
      // Der Bewerter liest Zahl und Einheit getrennt; «ein paar» lässt sich so nicht prüfen.
      const parts = /^(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(String(value).trim())
      if (!parts) return {}
      return {
        quantity: Number(parts[1]!.replace(',', '.')),
        ...(parts[2] ? { unit: parts[2] } : {}),
      }
    }
    case 'places':
    case 'plain':
      return { [name]: value }
  }
}

/**
 * Reihenfolge und Wartezeiten einer Aufgabe (`stepAfter`): in der Karte *vor*
 * dem Schritt, bei der KI *nach* ihm. Unverändert zählt, was die KI sagte.
 * Korrigiert lässt sich nur erwarten, was sich mit ihren zwei Feldern sagen
 * lässt; eine andere Mischung prüft man von Hand.
 */
function addStepOrder(
  { changes, adopted }: DictationSampleCard,
  model: DictationModelEntry | undefined,
  compared: boolean,
  out: { fields: Record<string, unknown>; mustNotHave: string[]; checkByHand: string[] },
): void {
  const after = adopted?.values.stepAfter
  const next = Array.isArray(after) ? after.slice(1) : []
  const waits = [...next.map((text) => Number(text)), 0]
  const waiting = waits.some((minutes) => minutes > 0)
  const change = changes.find(({ field }) => field === 'stepAfter')
  if (compared && !change) {
    if (model?.stepsInOrder && next.some((text) => text !== '')) out.fields.stepsInOrder = true
    if (waiting) out.fields.stepWaits = waits
    return
  }
  const set = next.filter((text) => text !== '')
  const mixed = set.length < next.length
  if (set.length === 0) {
    if (compared) out.mustNotHave.push('stepsInOrder', 'stepWaits')
    return
  }
  if (!mixed || set.every((text) => text !== '0')) {
    out.fields.stepsInOrder = !mixed
    out.fields.stepWaits = waits
  }
  if (mixed ? !out.fields.stepWaits : isBlank(change?.before)) {
    out.checkByHand.push(`${String(adopted!.values.title ?? '').trim()}: stepsInOrder`)
  }
}

/** «Morgen um 9 Zahnarzt»: Das Ende ergänzt die Person, weil die App es verlangt. */
function endOnlyFromPerson(
  field: string,
  card: DictationSampleCard,
  model: DictationModelEntry | undefined,
): boolean {
  if (card.adopted?.kind !== 'EVENT' || card.adopted.values.allDay === true || !model) return false
  const unsaid = !said(model.endTime) && !said(model.durationMinutes)
  return unsaid && (field === 'endTime' || (field === 'endDate' && !said(model.endDate)))
}

/**
 * Beantwortete Felder zurück auf den Vorschlag: «um acht» war mit 08:00 richtig
 * verstanden, auch wenn die Person auf 20:00 wechselte, und ein nie gesagtes
 * Ende bleibt leer. Von einem mehrdeutigen Ort bleibt das gehörte Wort. Nur die
 * Art gilt wie gewählt; dann gibt es zu ihren Feldern keinen Vorschlag, und was
 * die KI dazu sagte, prüft man von Hand.
 */
function withoutAnswers(
  card: DictationSampleCard,
  model: DictationModelEntry | undefined,
  checkByHand: string[],
): DictationSampleCard {
  if (!card.adopted) return card
  const heard = (name: string) =>
    name.endsWith(AMBIGUOUS_SUFFIX) ? name.slice(0, -AMBIGUOUS_SUFFIX.length) : name
  const values = { ...card.adopted.values }
  const changes = card.changes.filter(({ field, before, answered }) => {
    if (!answered || field === 'kind') return true
    const target = FIELDS[card.adopted!.kind]?.[field]
    if (target && !(field in card.proposed.values) && model && said(model[target[0]])) {
      checkByHand.push(`${String(card.adopted!.values.title ?? '').trim()}: ${target[0]}`)
    }
    values[field] = Array.isArray(before)
      ? before.map(heard)
      : typeof before === 'string'
        ? heard(before)
        : before
    return false
  })
  return { ...card, changes, adopted: { ...card.adopted, values } }
}

function expectedEntry(
  card: DictationSampleCard,
  model: DictationModelEntry | undefined,
  today: string,
  checkByHand: string[],
): ExpectedEntry | null {
  const adopted = card.adopted
  const kind = adopted && KINDS[adopted.kind]
  if (!adopted || !kind) return null
  const sameKind = card.proposed.kind === adopted.kind
  // Das Auffangnetz machte aus der Aufgabe der KI eine Änderung (oder die Person mit «Zu ‹…›
  // hinzufügen»): Verglichen wird dann mit der KI selbst, nicht mit der umgewandelten Karte.
  const converted =
    !sameKind &&
    model?.kind === 'TASK' &&
    [card.proposed.kind, adopted.kind].sort().join() === 'CHANGE,TASK'
  const edited = new Set(card.changes.map((change) => change.field))
  const fields: Record<string, unknown> = {}
  const mustNotHave: string[] = []

  // «am Montag»: Die KI füllt `onDate`, die Karte zeigt «ab» und «bis».
  const onDay =
    adopted.kind === 'TASK' && sameKind && model !== undefined && said(model.onDate)
      ? adopted.values.dueDate
      : null
  if (typeof onDay === 'string' && !edited.has('fromDate') && !edited.has('dueDate')) {
    fields.onDate = confirmedDate(model!.onDate, onDay)
  }

  for (const [draftField, target] of Object.entries(FIELDS[adopted.kind]!)) {
    const value = adopted.values[draftField]
    const [name] = target
    if (sameKind && !edited.has(draftField)) {
      if (model && said(model[name]) && !isBlank(value)) {
        Object.assign(fields, expectedFields(target, value!, model))
      }
    } else if (endOnlyFromPerson(draftField, card, model)) {
      continue
    } else if (!isBlank(value)) {
      // Bei anderer Art nur, was etwas sagt: `false` ist dort die Vorgabe der App.
      if (sameKind || value !== false) {
        Object.assign(fields, expectedFields(target, value!, null))
      }
      if (converted && draftField !== 'op' && !said(model![name])) {
        checkByHand.push(`${String(adopted.values.title ?? '').trim()}: ${name}`)
      }
    } else if (sameKind || (converted && adopted.kind === 'TASK' && said(model![name]))) {
      mustNotHave.push(name)
    }
  }

  if (adopted.kind === 'TASK') {
    addStepOrder(card, model, sameKind, { fields, mustNotHave, checkByHand })
  }

  for (const { field, before, after } of card.changes) {
    const target = sameKind ? FIELDS[adopted.kind]![field] : undefined
    if (target && isBlank(before) && !isBlank(after) && !endOnlyFromPerson(field, card, model)) {
      checkByHand.push(`${String(adopted.values.title ?? '').trim()}: ${target[0]}`)
    }
  }

  // Die Art hat die Person auf eine Frage hin gewählt: Ob sie gesagt war, zeigt nur der Text.
  if (card.changes.some(({ field, answered }) => field === 'kind' && answered)) {
    checkByHand.push(`${String(adopted.values.title ?? '').trim()}: kind`)
  }

  let title = String(adopted.values.title ?? '')
  if (adopted.kind === 'CHANGE') {
    if (model?.targetTitle.trim()) title = model.targetTitle.trim()
    // Wurde ein anderer Eintrag gewählt, stimmt die Beschreibung der KI vielleicht nicht.
    if (model && !edited.has('target')) {
      if (said(model.targetKind)) fields.targetKind = model.targetKind
      const day = resolveModelDate(model.targetDate, 'start', today).date
      if (day !== null) fields.targetDate = confirmedDate(model.targetDate, day)
    }
    // Die KI hielt es für einen neuen Eintrag (Auffangnetz oder «Zu ‹…› hinzufügen»):
    // Erwartet wird die Änderung, die daraus wurde.
    if (model && model.kind !== 'CHANGE') {
      const target = KINDS[String(adopted.values.targetKind)]
      if (!isBlank(adopted.values.op)) fields.changeOp = adopted.values.op
      if (target) fields.targetKind = target
    }
  }
  return {
    kind,
    titleAny: title.trim() ? [title.trim()] : [''],
    fields,
    ...(mustNotHave.length > 0 ? { mustNotHave } : {}),
  }
}

const ONLINE_SUFFIX = ' (online)'

/**
 * «Brack (online)» war beim Diktieren ein neuer Ort. Seit dem Übernehmen gibt
 * es ihn, er steht also im Kontext des Falls, und bekannte Orte nennt die KI
 * ohne Zusatz.
 */
function withKnownPlaces(side: DictationSampleSide, shops: readonly string[]): DictationSampleSide {
  const known = new Set(shops.map((name) => name.toLowerCase()))
  const plain = (name: string) => {
    const bare = name.endsWith(ONLINE_SUFFIX) ? name.slice(0, -ONLINE_SUFFIX.length) : name
    return known.has(bare.toLowerCase()) ? bare : name
  }
  const values = Object.fromEntries(
    Object.entries(side.values).map(([field, value]): [string, DictationSampleValue] => {
      if (field === 'steps' || field === 'stepAfter') return [field, value]
      if (Array.isArray(value)) return [field, value.map(plain)]
      const isPlace = field === 'merchant' || field === 'pickupPlace'
      return [field, isPlace && typeof value === 'string' ? plain(value) : value]
    }),
  )
  return { ...side, values }
}

/**
 * «Als eigene Aufgaben»: Unteraufgaben, die eigene Einträge hätten werden
 * sollen. Wie ein Eintrag anderer Art: Die KI hat dazu nichts Passendes gesagt.
 */
function separateCard(entryId: string, side: DictationSampleSide): DictationSampleCard {
  return {
    entryId,
    result: 'EDITED',
    duplicate: false,
    changes: [],
    proposed: { kind: 'UNTYPED', values: {} },
    adopted: side,
    separate: [],
  }
}

export function evalCaseOf(
  sample: ExportableSample,
  places: Pick<EvalCase['context'], 'shops' | 'onlineShops' | 'tags'>,
): EvalCase {
  const today = localDateOf(sample.referenceAt)
  const checkByHand: string[] = []
  const known = (side: DictationSampleSide) => withKnownPlaces(side, places.shops)
  const entries = sample.outcome
    .map((card, index) => withoutAnswers(card, sample.modelOutput[index], checkByHand))
    .flatMap((card, index) => [
      expectedEntry(
        { ...card, adopted: card.adopted && known(card.adopted) },
        sample.modelOutput[index],
        today,
        checkByHand,
      ),
      ...(card.separate ?? []).map((side) =>
        expectedEntry(separateCard(card.entryId, known(side)), undefined, today, checkByHand),
      ),
    ])
    .filter((entry): entry is ExpectedEntry => entry !== null)
  // Als Duplikat weggelassen heisst: richtig erkannt, nur schon vorhanden.
  const duplicates = sample.outcome.filter((card) => card.duplicate).length
  return {
    id: `local-${sample.id.slice(0, 8)}`,
    title: sample.note ?? `Eigenes Diktat vom ${today.split('-').reverse().join('.')}`,
    text: sample.text,
    focus: [],
    context: {
      dictatedAt: sample.referenceAt.toISOString(),
      timezone: APP_TIMEZONE,
      today,
      todayWeekday: WEEKDAY_CODES[isoWeekdayOf(today) - 1]!,
      ...places,
    },
    ...(checkByHand.length > 0 ? { checkByHand } : {}),
    expected: {
      countExact: duplicates === 0,
      ...(duplicates > 0 ? { maxEntries: entries.length + duplicates } : {}),
      entries,
    },
  }
}

/**
 * Die markierten Proben einer Person. Orte und Tags sind die heutigen des
 * Mandanten (wie im Kontext an die KI); den damaligen Stand gibt es nicht.
 */
export async function exportSamples(
  db: Db,
  owner: { workspaceId: string; userId: string },
  now: Date = new Date(),
): Promise<DictationSampleExport> {
  const rows = await db.query<
    Array<{
      id: string
      text: string
      note: string | null
      reference_at: Date
      model_output: DictationModelEntry[]
      outcome: DictationSampleCard[]
    }>
  >(
    `SELECT id, text, note, reference_at, model_output, outcome FROM dictation_samples
      WHERE workspace_id = $1 AND user_id = $2 AND eval_case
      ORDER BY created_at, id`,
    [owner.workspaceId, owner.userId],
  )
  const names = await loadContextNames(db, owner.workspaceId)
  const places = {
    shops: names.recentShops.map((shop) => shop.name),
    onlineShops: names.recentShops.filter((s) => s.kind === 'ONLINE').map((s) => s.name),
    tags: names.tags.map((tag) => tag.name),
  }
  return {
    version: 1,
    exportedAt: now.toISOString(),
    cases: rows.map((row) =>
      evalCaseOf(
        {
          id: row.id,
          text: row.text,
          note: row.note,
          referenceAt: row.reference_at,
          modelOutput: row.model_output,
          outcome: row.outcome,
        },
        places,
      ),
    ),
  }
}
