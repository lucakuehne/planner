import { z } from 'zod'
import { EVENT_STATUSES, STATUS_CATEGORIES } from '../constants.js'
import { plainDateOf } from '../procurement/plain-date.js'
import { MAX_ESTIMATED_DURATION_MINUTES } from '../tasks/dates.js'
import { MAX_WAIT_MINUTES } from '../tasks/readiness.js'
import { storedModelEntrySchema } from '../dictation/model-entry.js'

/**
 * Diktat-Erfassung, Stufe 1: alle Verträge (`docs/spec-diktat.md`, 3.3).
 *
 * Ringbezüge vermeiden: Diese Datei importiert nur `constants`,
 * `procurement/plain-date`, `tasks/dates`, `tasks/readiness` und
 * `dictation/model-entry`. Die reinen Funktionen unter `dictation/*` importieren Typen von hier, nie
 * umgekehrt.
 *
 * Ein Entwurf (`Dictation…Draft`) ist der Inhalt einer Karte der Prüfliste,
 * als Wanduhrzeit (Zürich) und reine Kalenderdaten. Erst beim Übernehmen
 * entstehen daraus Zeitpunkte (`draftToCreateRequest`).
 */

// ── Konstanten ───────────────────────────────────────────────────────────────

/** Getestete Modelle (Entscheid 20). Haiku 5.5 erst nach eigenem Test. */
export const DICTATION_MODELS = ['claude-sonnet-5-5'] as const
export type DictationModel = (typeof DICTATION_MODELS)[number]
export const DICTATION_MODEL_LABELS: Record<DictationModel, string> = {
  'claude-sonnet-5-5': 'Sonnet 5.5',
}
export const DICTATION_DEFAULT_DAILY_LIMIT = 50
export const DICTATION_MAX_TEXT_CHARS = 4000
/** Ab hier zeigt das Textfeld einen Zähler. */
export const DICTATION_TEXT_COUNTER_FROM = 3500
export const DICTATION_MAX_ENTRIES = 30
export const DICTATION_FRAGMENT_MAX_CHARS = 60
export const DICTATION_DUPLICATES_MAX_ENTRIES = 60
export const DICTATION_COMMIT_MAX_ENTRIES = 100
export const DICTATION_RESULT_TTL_HOURS = 24
/** Eine PENDING-Zeile, die älter ist, gilt als abgestürzt (zählt aber weiter). */
export const DICTATION_PENDING_STALE_MINUTES = 5
export const DICTATION_MAX_FUTURE_MINUTES = 5
export const DICTATION_MAX_AGE_DAYS = 7

export const DICTATION_ERROR_CODES = [
  'DICTATION_DISABLED', // 503 kein Schlüssel
  'DICTATION_BUDGET_EXHAUSTED', // 402 Guthaben leer / Monatslimit
  'DICTATION_UNAVAILABLE', // 503 überlastet, Störung, nicht gesendet
  'DICTATION_TIMEOUT', // 504 keine Antwort innert 2 Minuten
  'DICTATION_MISCONFIGURED', // 500 Schlüssel ungültig, Modell unbekannt
  'DICTATION_DAILY_LIMIT', // 429 eigenes Tageslimit
  'DICTATION_BUSY', // 409 anderer laufender Aufruf
  'DICTATION_RESULT_EXPIRED', // 410 Ergebnis älter als 24 h oder verloren
  'DICTATION_UNPARSABLE', // 422 Absage oder unbrauchbare Antwort
  'DICTATION_TOO_LONG', // 422 Antwort am Deckel (max_tokens)
] as const
export type DictationErrorCode = (typeof DICTATION_ERROR_CODES)[number]

export const DICTATION_DRAFT_KINDS = [
  'TASK',
  'EVENT',
  'ITEM',
  'SHIPMENT',
  'UNTYPED',
  /** Änderung an Bestehendem (`docs/spec-diktat-aendern.md`). */
  'CHANGE',
  /** Nur noch lesend: alte Hinweiskarten (bis 24 h bzw. auf Geräten), der Server erzeugt sie nicht mehr. */
  'CHANGE_NOTICE',
] as const
export type DictationDraftKind = (typeof DICTATION_DRAFT_KINDS)[number]
/** Was sich übernehmen lässt (und was es im Planer gibt). */
export const DICTATION_ENTITY_KINDS = ['TASK', 'EVENT', 'ITEM', 'SHIPMENT'] as const
export type DictationEntityKind = (typeof DICTATION_ENTITY_KINDS)[number]
export const DICTATION_SHIPMENT_KINDS = ['EXPECTED', 'READY', 'RETURN', 'SEND'] as const
export type DictationShipmentKind = (typeof DICTATION_SHIPMENT_KINDS)[number]

/** Was eine Änderungskarte mit dem bestehenden Eintrag tut. */
export const DICTATION_CHANGE_OPS = ['UPDATE', 'DONE', 'DELETE'] as const
export type DictationChangeOp = (typeof DICTATION_CHANGE_OPS)[number]
/** Ergebnis der Suche: ein Eintrag, mehrere zur Wahl, keiner. */
export const DICTATION_TARGET_STATES = ['FOUND', 'AMBIGUOUS', 'NONE'] as const
export type DictationTargetState = (typeof DICTATION_TARGET_STATES)[number]
export const DICTATION_TARGET_MAX_CANDIDATES = 5
export const DICTATION_TARGETS_MAX_ENTRIES = 60
export const DICTATION_UNDO_MAX_ENTRIES = 100
export const DICTATION_UNDO_TTL_HOURS = 24
/** Höchstens so viele Unteraufgaben legt eine Karte an; mehr sind rot. */
export const DICTATION_MAX_STEPS = 30
/** So viele trägt eine Karte überhaupt (darüber hinaus Genanntes fällt weg). */
export const DICTATION_STEPS_WIRE_MAX = 100
/** Wie der Titel einer Aufgabe (`nameSchema`). */
export const DICTATION_STEP_TITLE_MAX = 200
/** So viele offene Unteraufgaben nennt ein Schnappschuss «vorher». */
export const DICTATION_SNAPSHOT_STEPS = 50

export const DICTATION_FLAG_LEVELS = ['UNSURE', 'INVALID', 'PAST'] as const
export type DictationFlagLevel = (typeof DICTATION_FLAG_LEVELS)[number]

/** Felder, an denen eine Marke hängen kann; `card` = die ganze Karte. */
export const DICTATION_FLAG_FIELDS = [
  'card',
  'kind',
  'title',
  'description',
  'note',
  'fromDate',
  'dueDate',
  'estimatedMinutes',
  'tags',
  'allDay',
  'date',
  'endDate',
  'startTime',
  'endTime',
  'location',
  'busy',
  'quantity',
  'neededBy',
  'shops',
  /** Mögliche Orte einer Aufgabe (Paket D1). */
  'places',
  /** Unteraufgaben einer Aufgabe. */
  'steps',
  'shipmentType',
  'merchant',
  'pickupPlace',
  'expectedOn',
  'pickupUntil',
  'sendBy',
  'tracking',
  /** Änderungskarte: der gemeinte Eintrag. */
  'target',
  /** Änderungskarte: was geschehen soll. */
  'op',
] as const
export type DictationFlagField = (typeof DICTATION_FLAG_FIELDS)[number]

/** Gründe als Codes; der Text steht in DICTATION_FLAG_TEXTS (eine Stelle für alle). */
export const DICTATION_FLAG_CODES = [
  'KIND_MISSING',
  'KIND_UNSURE',
  'TITLE_MISSING',
  'DATE_MISSING',
  'START_MISSING',
  'END_MISSING',
  'END_BEFORE_START',
  'NEXT_DAY',
  'INVALID_DATE',
  'PAST',
  'SAME_WEEKDAY',
  'THIS_OR_NEXT_WEEK',
  'MORNING_OR_EVENING',
  'DAYPART',
  'RECALCULATED',
  'MODEL_UNSURE',
  'RECOGNITION_FIX',
  'ALL_DAY_WITH_TIME',
  'FROM_AFTER_DUE',
  'SHOP_AMBIGUOUS',
  'SHOP_DELETED',
  'SHIPMENT_TYPE_MISSING',
  'SHIPMENT_TYPE_UNSURE',
  'WRONG_FOR_SHIPMENT_TYPE',
  'TOO_LONG',
  'TARGET_CHOOSE',
  'TARGET_NOT_FOUND',
  'TARGET_GONE',
  'TARGET_CHANGED',
  'TARGET_SAME',
  'OP_MISSING',
  'CHANGE_EMPTY',
  'NOT_FOR_KIND',
  'DELIVERY_WINDOW',
  'SHIFT_ROUNDED',
  /** Ein Einkaufsgang hat genau einen Ort (Entwurf Orte, E3). */
  'PLACES_ERRAND',
  'PLACES_TOO_MANY',
  'STEPS_TOO_MANY',
  /** Alle genannten Unteraufgaben gibt es schon. */
  'STEPS_EXIST',
  /** «Erledigt» oder «löschen» mit genannten Unteraufgaben: gemeint waren wohl nur diese. */
  'STEPS_MEANT',
  'WAIT_CAPPED',
] as const
export type DictationFlagCode = (typeof DICTATION_FLAG_CODES)[number]

export const DICTATION_FLAG_TEXTS: Record<DictationFlagCode, string> = {
  KIND_MISSING: 'Art wählen',
  KIND_UNSURE: 'Art unsicher',
  TITLE_MISSING: 'Titel fehlt',
  DATE_MISSING: 'Datum fehlt',
  START_MISSING: 'Beginn fehlt',
  END_MISSING: 'Ende fehlt',
  END_BEFORE_START: 'Ende liegt vor dem Beginn',
  NEXT_DAY: 'endet am Folgetag',
  INVALID_DATE: 'dieses Datum gibt es nicht',
  PAST: 'liegt in der Vergangenheit',
  SAME_WEEKDAY: 'heute oder in einer Woche?',
  THIS_OR_NEXT_WEEK: 'diese oder nächste Woche?',
  MORNING_OR_EVENING: 'morgens oder abends?',
  DAYPART: 'ungefähre Uhrzeit',
  RECALCULATED: 'nachgerechnet, bitte prüfen',
  MODEL_UNSURE: 'unsicher',
  RECOGNITION_FIX: 'Erkennungsfehler korrigiert?',
  ALL_DAY_WITH_TIME: 'ganztägig oder mit Uhrzeit?',
  FROM_AFTER_DUE: '«ab» liegt nach «bis»',
  SHOP_AMBIGUOUS: 'Ort wählen',
  SHOP_DELETED: 'Ort gelöscht',
  SHIPMENT_TYPE_MISSING: 'Sendungsart wählen',
  SHIPMENT_TYPE_UNSURE: 'Sendungsart prüfen',
  WRONG_FOR_SHIPMENT_TYPE: 'passt nicht zur Sendungsart',
  TOO_LONG: 'zu lang, gekürzt',
  TARGET_CHOOSE: 'Eintrag wählen',
  TARGET_NOT_FOUND: 'Kein passender Eintrag gefunden',
  TARGET_GONE: 'Eintrag nicht mehr vorhanden',
  TARGET_CHANGED: 'Eintrag inzwischen geändert, bitte prüfen',
  TARGET_SAME: 'Derselbe Eintrag wie in einer Karte weiter oben',
  OP_MISSING: 'Was soll geschehen?',
  CHANGE_EMPTY: 'Keine Änderung erkannt',
  NOT_FOR_KIND: 'Geht bei dieser Art nicht',
  DELIVERY_WINDOW: 'Lieferfenster bei der Sendung entfernen',
  SHIFT_ROUNDED: 'auf ganze Tage gerundet',
  PLACES_ERRAND: 'Ein Einkaufsgang hat genau einen Ort',
  PLACES_TOO_MANY: 'Höchstens 10 Orte je Aufgabe',
  STEPS_TOO_MANY: `Höchstens ${DICTATION_MAX_STEPS} Schritte auf einmal`,
  STEPS_EXIST: 'Diese Schritte gibt es schon',
  STEPS_MEANT: 'Betrifft die ganze Aufgabe, genannt war nur ein Schritt',
  WAIT_CAPPED: 'Wartezeit über 7 Tage, gekürzt',
}

/** Graue Hinweise ohne Wertung. */
export const DICTATION_HINT_CODES = [
  'RECURRENCE',
  'TASK_TIME',
  'SERIES_ONLY_THIS',
  'STEPS_REPEATED',
  'STEPS_KNOWN',
  'STEPS_TO_PARENT',
  'TASK_EXISTS',
  'LEFT_OUT',
  'WAITS_DROPPED',
  'TEMPLATE_GONE',
] as const
export type DictationHintCode = (typeof DICTATION_HINT_CODES)[number]
export const DICTATION_HINT_TEXTS: Record<DictationHintCode, string> = {
  RECURRENCE: 'Wiederholung wird nicht eingerichtet',
  TASK_TIME: 'Uhrzeit im Kalender einplanen',
  SERIES_ONLY_THIS: 'Nur dieser Termin; die ganze Serie im Kalender ändern',
  STEPS_REPEATED: 'Zweimal genannt, kommt nur einmal dazu',
  STEPS_KNOWN: 'Gibt es schon, kommt nicht nochmals dazu',
  STEPS_TO_PARENT: 'Ist selbst ein Schritt; Neues kommt zur Aufgabe darüber',
  TASK_EXISTS: 'Diese Aufgabe gibt es schon: wird ergänzt statt neu angelegt',
  LEFT_OUT: 'Kommt nicht mit',
  WAITS_DROPPED: 'Wartezeit passt zu keinem Schritt, entfällt',
  TEMPLATE_GONE: 'Vorlage gibt es nicht mehr, Aufgabe kommt ohne Schritte',
}

export const DICTATION_COMMIT_STATUSES = [
  'CREATED',
  'RELISTED',
  'CHANGED',
  'DONE',
  'DELETED',
  'FAILED',
] as const
export type DictationCommitStatus = (typeof DICTATION_COMMIT_STATUSES)[number]

export const DICTATION_UNDO_STATUSES = [
  'UNDONE',
  'ALREADY',
  'CONFLICT',
  'GONE',
  'EXPIRED',
  'FAILED',
] as const
export type DictationUndoStatus = (typeof DICTATION_UNDO_STATUSES)[number]

// ── Bausteine ────────────────────────────────────────────────────────────────

const isoDateTime = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Erwartet wird ein ISO-8601-Zeitstempel.')
const plainDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Erwartet wird ein Datum im Format JJJJ-MM-TT.')
  .refine(
    (v) =>
      plainDateOf(Number(v.slice(0, 4)), Number(v.slice(5, 7)), Number(v.slice(8, 10))) !== null,
    'Dieses Datum gibt es nicht.',
  )
const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Erwartet wird eine Uhrzeit HH:MM.')

export const dictationFlagSchema = z.object({
  field: z.enum(DICTATION_FLAG_FIELDS),
  level: z.enum(DICTATION_FLAG_LEVELS),
  code: z.enum(DICTATION_FLAG_CODES),
  /** Zusatz zum Text, etwa «gehört: Rüben Lee» oder «KI: Fr 11.12.». */
  detail: z.string().max(200).nullable(),
})
export type DictationFlag = z.infer<typeof dictationFlagSchema>

export const dictationHintSchema = z.object({
  code: z.enum(DICTATION_HINT_CODES),
  /** «jeden Montag» bzw. «07:00». */
  detail: z.string().max(100).nullable(),
})
export type DictationHint = z.infer<typeof dictationHintSchema>

/**
 * Ein Ort aus dem Diktat: bekannt, neu (wird beim Übernehmen angelegt) oder
 * mehrdeutig. Ein neuer Ort ist vor Ort, ausser die KI hat ihn als online
 * erkannt (`online`, Paket D1; fehlt bei älteren Karten).
 */
export const dictationShopRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('MATCH'), shopId: z.string() }),
  z.object({
    kind: z.literal('NEW'),
    newShop: z.string().trim().min(1).max(100),
    online: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('AMBIGUOUS'),
    query: z.string().max(100),
    shopIds: z.array(z.string()).min(2).max(20),
  }),
])
export type DictationShopRef = z.infer<typeof dictationShopRefSchema>

export const dictationExistingDuplicateSchema = z.object({
  source: z.literal('EXISTING'),
  entityKind: z.enum(DICTATION_ENTITY_KINDS),
  /** Bei Terminen `EventDto.id` (auch ein Instanzschlüssel einer Serie). */
  entityId: z.string(),
  /** Fertige Kurzbezeichnung: «Termin Zahnarzt, Do 03.12., 14:30». */
  label: z.string().max(300),
  match: z.enum(['TITLE', 'TRACKING']),
})
export type DictationExistingDuplicate = z.infer<typeof dictationExistingDuplicateSchema>

export const dictationDuplicateSchema = z.discriminatedUnion('source', [
  dictationExistingDuplicateSchema,
  z.object({ source: z.literal('IN_DICTATION'), firstEntryId: z.string() }),
])
export type DictationDuplicate = z.infer<typeof dictationDuplicateSchema>

const draftCommon = {
  title: z.string().max(500),
  fragment: z.string().max(DICTATION_FRAGMENT_MAX_CHARS),
  flags: z.array(dictationFlagSchema).max(60),
  hints: z.array(dictationHintSchema).max(4),
  duplicate: dictationDuplicateSchema.nullable(),
}
const tagIds = z.array(z.string()).max(50)
const steps = z.array(z.string().max(DICTATION_STEP_TITLE_MAX)).max(DICTATION_STEPS_WIRE_MAX)

// ── Entwürfe (Inhalt einer Karte, als Wanduhrzeit) ───────────────────────────

export const dictationTaskDraftSchema = z.object({
  kind: z.literal('TASK'),
  ...draftCommon,
  description: z.string().max(50_000).nullable(),
  /** «ab»; bei «am» gleich `dueDate`. */
  fromDate: plainDate.nullable(),
  /** «bis», der Tag selbst (inklusiv). Exklusiv wird es erst auf dem Server. */
  dueDate: plainDate.nullable(),
  estimatedMinutes: z.number().int().positive().max(MAX_ESTIMATED_DURATION_MINUTES).nullable(),
  /**
   * Mögliche Orte (Paket D1); diktierte Aufgaben werden nie Einkaufsgänge.
   * Fehlt bei Karten von davor: leer.
   */
  places: z.array(dictationShopRefSchema).max(20).default([]),
  /** Unteraufgaben, die mit der Aufgabe entstehen, in Reihenfolge. Fehlt bei älteren Karten: leer. */
  steps: steps.default([]),
  /**
   * Je Schritt, wie er am **vorherigen** hängt: `null` = lose, 0 = «nach
   * vorherigem», sonst so viele Minuten Wartezeit danach. Kürzer als `steps`:
   * der Rest ist lose; der erste ist es immer. Lesen und schreiben nur über
   * `stepLinesOf` und `stepFieldsOf`.
   */
  stepAfter: z
    .array(z.number().int().min(0).max(MAX_WAIT_MINUTES).nullable())
    .max(DICTATION_STEPS_WIRE_MAX)
    .default([]),
  /** Vorschlag des Servers, nur bei einer Aufgabe ohne Schritte gezeigt; `use` ist der Schalter. */
  template: z
    .object({
      id: z.string(),
      name: z.string().max(200),
      stepCount: z.number().int().positive(),
      use: z.boolean(),
    })
    .nullable()
    .default(null),
  /**
   * Nur beim Senden gefüllt (`errandSteps` über alle Karten): Schritte, die
   * ein Einkaufsgang werden, über ihren Titel zugeordnet.
   */
  errands: z
    .array(
      z.object({
        title: z.string().max(DICTATION_STEP_TITLE_MAX),
        shop: z.discriminatedUnion('kind', [
          dictationShopRefSchema.options[0],
          dictationShopRefSchema.options[1],
        ]),
      }),
    )
    .max(DICTATION_MAX_STEPS)
    .default([]),
  tagIds,
})

export const dictationEventDraftSchema = z.object({
  kind: z.literal('EVENT'),
  ...draftCommon,
  allDay: z.boolean(),
  /** Erster Tag. */
  date: plainDate.nullable(),
  /** Ganztägig: letzter Tag (inklusiv), `null` = wie `date`. Mit Uhrzeit: Tag des Endes, `null` = wie `date`. */
  endDate: plainDate.nullable(),
  startTime: timeOfDay.nullable(),
  endTime: timeOfDay.nullable(),
  location: z.string().max(500).nullable(),
  /**
   * Der Ort aus der Ortsliste, wenn `location` genau sein Name ist (Paket D1);
   * sonst ist `location` ein freier Ort. Ein unbekannter Ort legt keinen an.
   */
  placeId: z.string().nullable().default(null),
  description: z.string().max(50_000).nullable(),
  /** `false` = «belegt keine Zeit» (Geburtstag). */
  busy: z.boolean(),
  tagIds,
})

export const dictationItemDraftSchema = z.object({
  kind: z.literal('ITEM'),
  ...draftCommon,
  quantity: z.string().max(50).nullable(),
  note: z.string().max(2000).nullable(),
  neededBy: plainDate.nullable(),
  /** In Reihenfolge, das erste ist der Hauptladen. Leer = ohne Laden (Feld fehlt im Request). */
  shops: z.array(dictationShopRefSchema).max(20),
  /** Ein besorgter Artikel gleichen Namens kommt wieder auf die Liste (kein Duplikat). */
  relist: z.boolean(),
})

export const dictationShipmentDraftSchema = z.object({
  kind: z.literal('SHIPMENT'),
  ...draftCommon,
  /** EXPECTED, READY → IN; RETURN, SEND → OUT mit `outKind`. `null` nur nach einem Art-Wechsel. */
  shipmentType: z.enum(DICTATION_SHIPMENT_KINDS).nullable(),
  merchant: dictationShopRefSchema.nullable(),
  pickupPlace: dictationShopRefSchema.nullable(),
  expectedOn: plainDate.nullable(),
  pickupUntil: plainDate.nullable(),
  sendBy: plainDate.nullable(),
  tracking: z.string().max(2000).nullable(),
  note: z.string().max(5000).nullable(),
  /** Abholen bzw. Abgeben gleich einplanen. */
  planTask: z.boolean(),
})

/** Art nicht erkannt: nur Titel und Satzteil, rot «Art wählen». */
export const dictationUntypedDraftSchema = z.object({ kind: z.literal('UNTYPED'), ...draftCommon })

// ── Änderungen an Bestehendem (`docs/spec-diktat-aendern.md`, 7) ─────────────

/**
 * Ein Ort im Schnappschuss; `shopId` leer = neu (legt das Übernehmen an),
 * `online` nur bei neuen, von der KI als online erkannten Orten.
 */
const shopName = z.object({
  shopId: z.string(),
  name: z.string().max(200),
  online: z.boolean().optional(),
})

/**
 * Schnappschuss «vorher» eines bestehenden Eintrags, als Wanduhrzeit (Zürich)
 * wie die Entwürfe. Gebaut von `taskSnapshot` usw. (`dictation/target-snapshot.ts`),
 * damit Suche, Neuprüfung und Übernehmen dieselben Werte vergleichen. Ohne
 * Beschreibung bzw. Notiz, Tags und Erinnerungen.
 */
export const dictationTargetSnapshotSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('TASK'),
    title: z.string().max(500),
    fromDate: plainDate.nullable(),
    /** Der gemeinte Tag (inklusiv), nicht die exklusive Grenze. */
    dueDate: plainDate.nullable(),
    estimatedMinutes: z.number().int().nullable(),
    statusCategory: z.enum(STATUS_CATEGORIES),
    /** Mögliche Orte nach Name (auch Orte im Papierkorb, E12); fehlt bei älteren: leer. */
    places: z.array(shopName).max(20).default([]),
    /** Ein Einkaufsgang (Gang-Ort gesetzt): mögliche Orte gibt es dann nicht. */
    errand: z.boolean().default(false),
    /**
     * Offene Unteraufgaben (Titel), neben denen neue entstünden; bei einer
     * Unteraufgabe die ihrer Elternaufgabe. Nur für den Hinweis «gibt es
     * schon», kein Teil des Vergleichs «inzwischen geändert». Fehlt bei
     * älteren: leer.
     */
    openSteps: z
      .array(z.string().max(DICTATION_STEP_TITLE_MAX))
      .max(DICTATION_SNAPSHOT_STEPS)
      .default([]),
    /** Die Elternaufgabe, wenn der Eintrag selbst eine Unteraufgabe ist. */
    parent: z
      .object({ id: z.string(), title: z.string().max(500) })
      .nullable()
      .default(null),
  }),
  z.object({
    kind: z.literal('EVENT'),
    title: z.string().max(500),
    allDay: z.boolean(),
    date: plainDate,
    /** Letzter Tag bzw. Tag des Endes; `null` = wie `date`. */
    endDate: plainDate.nullable(),
    startTime: timeOfDay.nullable(),
    endTime: timeOfDay.nullable(),
    location: z.string().max(500).nullable(),
    /** Der verknüpfte Ort (Paket D1); fehlt bei älteren: `null`. */
    placeId: z.string().nullable().default(null),
    status: z.enum(EVENT_STATUSES),
    seriesId: z.string().nullable(),
    /** Lieferfenster einer Sendung. */
    deliveryWindow: z.boolean(),
  }),
  z.object({
    kind: z.literal('ITEM'),
    title: z.string().max(200),
    quantity: z.string().max(50).nullable(),
    neededBy: plainDate.nullable(),
    shops: z.array(shopName).max(20),
    acquired: z.boolean(),
  }),
  z.object({
    kind: z.literal('SHIPMENT'),
    title: z.string().max(300),
    shipmentType: z.enum(DICTATION_SHIPMENT_KINDS),
    done: z.boolean(),
    expectedOn: plainDate.nullable(),
    pickupUntil: plainDate.nullable(),
    sendBy: plainDate.nullable(),
    tracking: z.string().max(2000).nullable(),
    merchant: shopName.nullable(),
    pickupPlace: shopName.nullable(),
  }),
])
export type DictationTargetSnapshot = z.infer<typeof dictationTargetSnapshotSchema>

export const dictationTargetCandidateSchema = z.object({
  entityKind: z.enum(DICTATION_ENTITY_KINDS),
  /** UUID; bei gerechneten Serienvorkommen der Instanzschlüssel `<seriesId>@<ISO>`. */
  entityId: z.string().max(120),
  /** «Termin Physio, Do 03.12., 14:00» (wie die Duplikate). */
  label: z.string().max(300),
  score: z.number().min(0).max(2),
  before: dictationTargetSnapshotSchema,
})
export type DictationTargetCandidate = z.infer<typeof dictationTargetCandidateSchema>

/** Neue Werte, nur Gesagtes bzw. Bearbeitetes; `null` = unverändert. */
export const dictationChangeValuesSchema = z.object({
  title: z.string().max(500).nullable(),
  // Termin
  date: plainDate.nullable(),
  endDate: plainDate.nullable(),
  startTime: timeOfDay.nullable(),
  endTime: timeOfDay.nullable(),
  durationMinutes: z.number().int().positive().max(MAX_ESTIMATED_DURATION_MINUTES).nullable(),
  allDay: z.literal(true).nullable(),
  location: z.string().max(500).nullable(),
  /**
   * Termin: der Ort aus der Liste zu `location` (nur zusammen mit `location`;
   * `null` = freier Ort). Fehlt bei älteren Karten.
   */
  placeId: z.string().nullable().default(null),
  // Aufgabe
  fromDate: plainDate.nullable(),
  dueDate: plainDate.nullable(),
  // Besorgung
  quantity: z.string().max(50).nullable(),
  neededBy: plainDate.nullable(),
  /**
   * Genannte Orte: Besorgung — ersetzt die Orte (der erste ist der Hauptort);
   * Aufgabe — kommen zu den möglichen Orten dazu; Termin — der erste wird der
   * Ort, wenn `location` fehlt.
   */
  shops: z.array(dictationShopRefSchema).min(1).max(20).nullable(),
  /** Orte, die wegfallen (Aufgabe, Besorgung; Paket D1). Fehlt bei älteren Karten. */
  removePlaces: z.array(dictationShopRefSchema).min(1).max(20).nullable().default(null),
  /** Aufgabe: Unteraufgaben, die dazukommen. Fehlt bei älteren Karten. */
  steps: steps.min(1).nullable().default(null),
  // Sendung
  expectedOn: plainDate.nullable(),
  pickupUntil: plainDate.nullable(),
  sendBy: plainDate.nullable(),
  tracking: z.string().max(2000).nullable(),
  merchant: dictationShopRefSchema.nullable(),
  pickupPlace: dictationShopRefSchema.nullable(),
  ready: z.literal(true).nullable(),
  // alle
  noteAppend: z.string().max(2000).nullable(),
  shiftMinutes: z.number().int().min(-525_600).max(525_600).nullable(),
})
export type DictationChangeValues = z.infer<typeof dictationChangeValuesSchema>

export const dictationTargetQuerySchema = z.object({
  title: z.string().max(200),
  day: plainDate.nullable(),
  /** Wochentag gesagt: auch der Tag eine Woche früher zählt. */
  dayFlexible: z.boolean(),
  time: timeOfDay.nullable(),
  shop: z.string().max(100).nullable(),
})
export type DictationTargetQuery = z.infer<typeof dictationTargetQuerySchema>

/** Änderungskarte: «vorher → nachher» wird immer aus `before` und `changes` gerechnet. */
export const dictationChangeDraftSchema = z.object({
  kind: z.literal('CHANGE'),
  ...draftCommon,
  /** `null` → rot «Was soll geschehen?». */
  op: z.enum(DICTATION_CHANGE_OPS).nullable(),
  /** `null` = über alle Arten gesucht. */
  targetKind: z.enum(DICTATION_ENTITY_KINDS).nullable(),
  query: dictationTargetQuerySchema,
  candidates: z.array(dictationTargetCandidateSchema).max(DICTATION_TARGET_MAX_CANDIDATES),
  targetState: z.enum(DICTATION_TARGET_STATES),
  /** Gewählt: `entityId` eines Kandidaten oder `null`. */
  targetId: z.string().max(120).nullable(),
  changes: dictationChangeValuesSchema,
})
export type DictationChangeDraft = z.infer<typeof dictationChangeDraftSchema>

/** Alte Hinweiskarte (Entscheid 23, abgelöst): nur noch lesend, kein Haken, kein Request. */
export const dictationChangeNoticeDraftSchema = z.object({
  kind: z.literal('CHANGE_NOTICE'),
  title: z.string().max(500),
  fragment: z.string().max(DICTATION_FRAGMENT_MAX_CHARS),
})

export const dictationDraftSchema = z.discriminatedUnion('kind', [
  dictationTaskDraftSchema,
  dictationEventDraftSchema,
  dictationItemDraftSchema,
  dictationShipmentDraftSchema,
  dictationUntypedDraftSchema,
  dictationChangeDraftSchema,
  dictationChangeNoticeDraftSchema,
])
/** Was sich als neuer Eintrag anlegen lässt. */
export const dictationCommittableDraftSchema = z.discriminatedUnion('kind', [
  dictationTaskDraftSchema,
  dictationEventDraftSchema,
  dictationItemDraftSchema,
  dictationShipmentDraftSchema,
])
/** Was das Übernehmen annimmt: neue Einträge und Änderungen. */
export const dictationCommitDraftSchema = z.discriminatedUnion('kind', [
  dictationTaskDraftSchema,
  dictationEventDraftSchema,
  dictationItemDraftSchema,
  dictationShipmentDraftSchema,
  dictationChangeDraftSchema,
])
export type DictationTaskDraft = z.infer<typeof dictationTaskDraftSchema>
/** Der Vorlagenvorschlag einer Aufgabenkarte. */
export type DictationTemplateChoice = NonNullable<DictationTaskDraft['template']>
/** Ein Schritt, der ein Einkaufsgang wird. */
export type DictationErrand = DictationTaskDraft['errands'][number]
export type DictationEventDraft = z.infer<typeof dictationEventDraftSchema>
export type DictationItemDraft = z.infer<typeof dictationItemDraftSchema>
export type DictationShipmentDraft = z.infer<typeof dictationShipmentDraftSchema>
export type DictationUntypedDraft = z.infer<typeof dictationUntypedDraftSchema>
export type DictationChangeNoticeDraft = z.infer<typeof dictationChangeNoticeDraftSchema>
export type DictationDraft = z.infer<typeof dictationDraftSchema>
export type DictationCommittableDraft = z.infer<typeof dictationCommittableDraftSchema>
export type DictationCommitDraft = z.infer<typeof dictationCommitDraftSchema>

/**
 * Ein Entwurf, wie er **gespeichert** sein kann (Ergebnisse 24 Stunden,
 * Geräte-Entwürfe 7 Tage). Von vor dem Wegfall der Priorität (R1a, ausgeliefert
 * am 15.12.2026) kann er Marken auf `priority` tragen («KI unsicher»). Das Feld
 * kennt der Vertrag seit dem Aufräumen (A1) nicht mehr; die Marken fallen hier
 * weg, damit ein Geräte-Entwurf aus jener Zeit lesbar bleibt (sonst ginge ein
 * ungesendetes Diktat verloren). `priority` selbst streift das nicht strikte
 * Schema ab. Der Filter kostet nichts und darf bleiben.
 */
export const storedDictationDraftSchema = z.preprocess(withoutLegacyFlags, dictationDraftSchema)

function withoutLegacyFlags(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
  const draft = value as Record<string, unknown>
  if (!Array.isArray(draft.flags)) return value
  return {
    ...draft,
    flags: draft.flags.filter(
      (flag) =>
        !(
          typeof flag === 'object' &&
          flag !== null &&
          'field' in flag &&
          flag.field === 'priority'
        ),
    ),
  }
}

/** Eine Karte, wie sie der Server liefert und speichert. */
export const dictationParsedCardSchema = z.object({
  /** Vom Server erzeugt (crypto.randomUUID), bleibt über Bearbeiten und Wiederholen gleich. */
  entryId: z.uuid(),
  draft: storedDictationDraftSchema,
  /** Der ursprüngliche Modelleintrag (flache Form), `fragment` auf 60 Zeichen gekürzt. */
  modelEntry: storedModelEntrySchema,
})
export type DictationParsedCard = z.infer<typeof dictationParsedCardSchema>

// ── Status ───────────────────────────────────────────────────────────────────

export const dictationStatusSchema = z.object({
  enabled: z.boolean(),
  model: z.enum(DICTATION_MODELS),
  usedToday: z.number().int(),
  dailyLimit: z.number().int(),
})
export type DictationStatusDto = z.infer<typeof dictationStatusSchema>

// ── Aufteilen ────────────────────────────────────────────────────────────────

/**
 * Der feste Eintrag einer Antwort im Durchgang (Paket V2). Nur Zeilen-UUIDs:
 * Terminserien gehen nicht (eine Antwort gilt dort für die ganze Serie, eine
 * Änderung per Diktat nur für ein Vorkommen).
 */
export const dictationAnswerTargetSchema = z.object({
  entityType: z.enum(DICTATION_ENTITY_KINDS),
  id: z.uuid(),
})
export type DictationAnswerTarget = z.infer<typeof dictationAnswerTargetSchema>

export const dictationParseRequestSchema = z.object({
  /** Erzeugt das Gerät pro Aufteilen-Vorgang; dieselbe parseId holt dasselbe Ergebnis. */
  parseId: z.uuid(),
  text: z
    .string()
    .trim()
    .min(1, 'Der Text ist leer.')
    .max(DICTATION_MAX_TEXT_CHARS, 'Bitte in zwei Texte aufteilen.'),
  /** Gerätezeit beim Absenden. Mehr als 5 min in der Zukunft oder 7 Tage zurück → Serverzeit. */
  dictatedAt: isoDateTime,
  /**
   * «Antwort sagen» im Durchgang Vervollständigen (Paket V2): Alles Gesagte
   * betrifft genau diesen bestehenden Eintrag. Der Server sucht keinen
   * Kandidaten, sondern baut höchstens **eine** Änderungskarte für ihn;
   * Gesagtes zu anderen Einträgen verwirft er (`discarded`).
   */
  target: dictationAnswerTargetSchema.optional(),
})
export type DictationParseRequest = z.infer<typeof dictationParseRequestSchema>

export const dictationResultPayloadSchema = z.object({
  /** Der wirksame Zeitpunkt (nach `effectiveDictatedAt`). */
  dictatedAt: z.string(),
  /** Zürcher Tag von `dictatedAt`. */
  today: z.string(),
  cards: z.array(dictationParsedCardSchema).max(DICTATION_MAX_ENTRIES),
  /** Die KI lieferte mehr als 30 Einträge; der Rest fiel weg. */
  truncated: z.boolean(),
  /**
   * Nur mit `target` (Paket V2): so viele erkannte Einträge betrafen nicht den
   * festen Eintrag und fielen weg («Der Rest bitte über ‹Erfassen›»). Fehlt bei
   * älteren Ergebnissen: 0.
   */
  discarded: z.number().int().min(0).default(0),
})
export type DictationResultPayload = z.infer<typeof dictationResultPayloadSchema>

export const dictationParseResponseSchema = dictationResultPayloadSchema.extend({
  parseId: z.string(),
  usedToday: z.number().int(),
  dailyLimit: z.number().int(),
})
export type DictationParseResponse = z.infer<typeof dictationParseResponseSchema>

// ── Duplikate prüfen (ohne KI, ohne Tageslimit) ──────────────────────────────

export const dictationDuplicatesRequestSchema = z.object({
  entries: z
    .array(
      z.object({
        entryId: z.uuid(),
        kind: z.enum(DICTATION_ENTITY_KINDS),
        title: z.string().max(500),
        /** Nur Termine: alle Tage, die die Karte berührt. */
        days: z.array(plainDate).max(62).optional(),
        /** Nur Sendungen. */
        tracking: z.string().max(2000).nullable().optional(),
        /** Nur Aufgaben: die Vorlage auf der Karte. Gibt es sie noch (`chosen`)? */
        templateId: z.string().max(100).optional(),
      }),
    )
    .min(1)
    .max(DICTATION_DUPLICATES_MAX_ENTRIES),
})
export type DictationDuplicatesRequest = z.infer<typeof dictationDuplicatesRequestSchema>

export const dictationDuplicatesResponseSchema = z.object({
  results: z.array(
    z.object({
      entryId: z.string(),
      duplicate: dictationExistingDuplicateSchema.nullable(),
      relist: z.boolean(),
      /** Nur Aufgaben: eine Vorlage mit Schritten, deren Name zum Titel passt. */
      template: z
        .object({
          id: z.string(),
          name: z.string(),
          stepCount: z.number().int(),
          exact: z.boolean(),
        })
        .nullable()
        .default(null),
      /**
       * Die Vorlage aus `templateId` im heutigen Stand, auch wenn eine andere besser
       * passt; `null` = gibt es nicht mehr oder ohne Schritte. Fehlt ohne `templateId`.
       */
      chosen: z
        .object({ id: z.string(), name: z.string(), stepCount: z.number().int() })
        .nullable()
        .optional(),
    }),
  ),
})
export type DictationDuplicatesResponse = z.infer<typeof dictationDuplicatesResponseSchema>

// ── Änderungen: Ziele neu prüfen (ohne KI, ohne Tageslimit) ──────────────────

export const dictationTargetsRequestSchema = z.object({
  entries: z
    .array(
      z.object({
        entryId: z.uuid(),
        op: z.enum(DICTATION_CHANGE_OPS).nullable(),
        targetKind: z.enum(DICTATION_ENTITY_KINDS).nullable(),
        query: dictationTargetQuerySchema,
        targetId: z.string().max(120).nullable(),
        /**
         * «liegt bereit» (Sendung abholbar) — reiht wie beim Aufteilen
         * erwartete Sendungen vor. Fehlt bei älteren Geräten: `false`.
         */
        ready: z.boolean().default(false),
      }),
    )
    .min(1)
    .max(DICTATION_TARGETS_MAX_ENTRIES),
})
export type DictationTargetsRequest = z.infer<typeof dictationTargetsRequestSchema>

export const dictationTargetsResultSchema = z.object({
  entryId: z.string(),
  candidates: z.array(dictationTargetCandidateSchema),
  targetState: z.enum(DICTATION_TARGET_STATES),
  targetId: z.string().nullable(),
  /** Der gewählte Eintrag ist weg (gelöscht, erledigt, anderer Mandant). */
  targetGone: z.boolean(),
})
export type DictationTargetsResult = z.infer<typeof dictationTargetsResultSchema>
export const dictationTargetsResponseSchema = z.object({
  results: z.array(dictationTargetsResultSchema),
})
export type DictationTargetsResponse = z.infer<typeof dictationTargetsResponseSchema>

// ── Übernehmen ───────────────────────────────────────────────────────────────

/**
 * Der Rumpf prüft `draft` bewusst nur grob: ein kaputter Entwurf soll nur seinen Eintrag scheitern
 * lassen (FAILED mit Pfad), nicht die ganze Anfrage. Die volle Prüfung macht der Server pro
 * Eintrag mit `dictationCommittableDraftSchema.safeParse` (4.8). Typen im Frontend:
 * `DictationCommitRequest` unten.
 */
const commitEntryWireSchema = z.object({
  entryId: z.uuid(),
  /** Zeitpunkt des Diktats dieser Karte (Abschnitt); setzt `readyAt` bei «liegt bereit». */
  dictatedAt: isoDateTime,
  draft: z.object({ kind: z.string().max(20) }).loose(),
})
export const dictationCommitRequestSchema = z
  .object({
    /** Die Prüfliste (Gerät). Nur protokolliert, nicht geprüft. */
    dictationId: z.uuid(),
    entries: z.array(commitEntryWireSchema).min(1).max(DICTATION_COMMIT_MAX_ENTRIES),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>()
    value.entries.forEach((entry, index) => {
      if (seen.has(entry.entryId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index, 'entryId'],
          message: 'Doppelte Karte.',
        })
      }
      seen.add(entry.entryId)
    })
  })
/** Der Typ, den das Frontend baut (strenger als der Rumpf). */
export interface DictationCommitRequest {
  dictationId: string
  entries: Array<{ entryId: string; dictatedAt: string; draft: DictationCommitDraft }>
}

export const dictationCommitResultSchema = z.object({
  entryId: z.string(),
  status: z.enum(DICTATION_COMMIT_STATUSES),
  /** Bei einer Wiederholung die damals gespeicherte Art, auch wenn die Karte inzwischen anders ist. */
  kind: z.enum(DICTATION_ENTITY_KINDS).nullable(),
  /**
   * Angelegte bzw. wieder aufgelistete Kennung; bei Terminen die Zeilen-UUID.
   * Bei Änderungen die Kennung des Eintrags (bei Serienvorkommen der Instanzschlüssel).
   */
  id: z.string().nullable(),
  createdShopIds: z.array(z.string()),
  /** Nur Änderungen: schon im Zielzustand, nichts geändert. */
  noop: z.boolean().default(false),
  /** Nur Änderungen: lässt sich mit `undo` zurücknehmen. */
  undoable: z.boolean().default(false),
  error: z
    .object({ code: z.string(), message: z.string(), path: z.string().nullable() })
    .nullable(),
})
export type DictationCommitResultDto = z.infer<typeof dictationCommitResultSchema>
export const dictationCommitResponseSchema = z.object({
  results: z.array(dictationCommitResultSchema),
})
export type DictationCommitResponse = z.infer<typeof dictationCommitResponseSchema>

// ── Rückgängig (nur Änderungen) ──────────────────────────────────────────────

export const dictationUndoRequestSchema = z
  .object({ entryIds: z.array(z.uuid()).min(1).max(DICTATION_UNDO_MAX_ENTRIES) })
  .superRefine((value, ctx) => {
    const seen = new Set<string>()
    value.entryIds.forEach((id, index) => {
      if (seen.has(id)) {
        ctx.addIssue({ code: 'custom', path: ['entryIds', index], message: 'Doppelte Karte.' })
      }
      seen.add(id)
    })
  })
export type DictationUndoRequest = z.infer<typeof dictationUndoRequestSchema>

export const dictationUndoResultSchema = z.object({
  entryId: z.string(),
  status: z.enum(DICTATION_UNDO_STATUSES),
  /** Titel des Eintrags (für die Meldung), nie Diktattext. */
  title: z.string().nullable(),
  message: z.string().nullable(),
})
export type DictationUndoResultDto = z.infer<typeof dictationUndoResultSchema>
export const dictationUndoResponseSchema = z.object({
  results: z.array(dictationUndoResultSchema),
})
export type DictationUndoResponse = z.infer<typeof dictationUndoResponseSchema>
