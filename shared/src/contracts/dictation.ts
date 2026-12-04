import { z } from 'zod'
import { TASK_PRIORITIES } from '../constants.js'
import { plainDateOf } from '../procurement/plain-date.js'
import { MAX_ESTIMATED_DURATION_MINUTES } from '../tasks/dates.js'
import { dictationModelEntrySchema } from '../dictation/model-entry.js'

/**
 * Diktat-Erfassung, Stufe 1: alle Verträge (`docs/spec-diktat.md`, 3.3).
 *
 * Ringbezüge vermeiden: Diese Datei importiert nur `constants`,
 * `procurement/plain-date`, `tasks/dates` und `dictation/model-entry`. Die
 * reinen Funktionen unter `dictation/*` importieren Typen von hier, nie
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
  'CHANGE_NOTICE',
] as const
export type DictationDraftKind = (typeof DICTATION_DRAFT_KINDS)[number]
/** Was sich übernehmen lässt (und was es im Planer gibt). */
export const DICTATION_ENTITY_KINDS = ['TASK', 'EVENT', 'ITEM', 'SHIPMENT'] as const
export type DictationEntityKind = (typeof DICTATION_ENTITY_KINDS)[number]
export const DICTATION_SHIPMENT_KINDS = ['EXPECTED', 'READY', 'RETURN', 'SEND'] as const
export type DictationShipmentKind = (typeof DICTATION_SHIPMENT_KINDS)[number]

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
  'priority',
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
  'shipmentType',
  'merchant',
  'pickupPlace',
  'expectedOn',
  'pickupUntil',
  'sendBy',
  'tracking',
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
  SHOP_AMBIGUOUS: 'Laden wählen',
  SHOP_DELETED: 'Laden gelöscht',
  SHIPMENT_TYPE_MISSING: 'Sendungsart wählen',
  SHIPMENT_TYPE_UNSURE: 'Sendungsart prüfen',
  WRONG_FOR_SHIPMENT_TYPE: 'passt nicht zur Sendungsart',
  TOO_LONG: 'zu lang, gekürzt',
}

/** Graue Hinweise ohne Wertung. */
export const DICTATION_HINT_CODES = ['RECURRENCE', 'TASK_TIME'] as const
export type DictationHintCode = (typeof DICTATION_HINT_CODES)[number]
export const DICTATION_HINT_TEXTS: Record<DictationHintCode, string> = {
  RECURRENCE: 'Wiederholung in den Details einstellen',
  TASK_TIME: 'Uhrzeit im Kalender einplanen',
}

export const DICTATION_COMMIT_STATUSES = ['CREATED', 'RELISTED', 'FAILED'] as const
export type DictationCommitStatus = (typeof DICTATION_COMMIT_STATUSES)[number]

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

/** Ein Laden aus dem Diktat: bekannt, neu (wird beim Übernehmen angelegt) oder mehrdeutig. */
export const dictationShopRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('MATCH'), shopId: z.string() }),
  z.object({ kind: z.literal('NEW'), newShop: z.string().trim().min(1).max(100) }),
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
  priority: z.enum(TASK_PRIORITIES),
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

/** Änderungswunsch an Bestehendem (Entscheid 23): kein Haken, kein Request. */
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
  dictationChangeNoticeDraftSchema,
])
export const dictationCommittableDraftSchema = z.discriminatedUnion('kind', [
  dictationTaskDraftSchema,
  dictationEventDraftSchema,
  dictationItemDraftSchema,
  dictationShipmentDraftSchema,
])
export type DictationTaskDraft = z.infer<typeof dictationTaskDraftSchema>
export type DictationEventDraft = z.infer<typeof dictationEventDraftSchema>
export type DictationItemDraft = z.infer<typeof dictationItemDraftSchema>
export type DictationShipmentDraft = z.infer<typeof dictationShipmentDraftSchema>
export type DictationUntypedDraft = z.infer<typeof dictationUntypedDraftSchema>
export type DictationChangeNoticeDraft = z.infer<typeof dictationChangeNoticeDraftSchema>
export type DictationDraft = z.infer<typeof dictationDraftSchema>
export type DictationCommittableDraft = z.infer<typeof dictationCommittableDraftSchema>

/** Eine Karte, wie sie der Server liefert und speichert. */
export const dictationParsedCardSchema = z.object({
  /** Vom Server erzeugt (crypto.randomUUID), bleibt über Bearbeiten und Wiederholen gleich. */
  entryId: z.uuid(),
  draft: dictationDraftSchema,
  /** Der ursprüngliche Modelleintrag (flache Form), `fragment` auf 60 Zeichen gekürzt. */
  modelEntry: dictationModelEntrySchema,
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

export const dictationParseRequestSchema = z.object({
  /** Erzeugt das Gerät pro Aufteilen-Vorgang; dieselbe parseId holt dasselbe Ergebnis. */
  parseId: z.uuid(),
  text: z
    .string()
    .trim()
    .min(1, 'Der Text ist leer.')
    .max(DICTATION_MAX_TEXT_CHARS, 'Bitte in zwei Diktate aufteilen.'),
  /** Gerätezeit beim Absenden. Mehr als 5 min in der Zukunft oder 7 Tage zurück → Serverzeit. */
  dictatedAt: isoDateTime,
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
    }),
  ),
})
export type DictationDuplicatesResponse = z.infer<typeof dictationDuplicatesResponseSchema>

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
  entries: Array<{ entryId: string; dictatedAt: string; draft: DictationCommittableDraft }>
}

export const dictationCommitResultSchema = z.object({
  entryId: z.string(),
  status: z.enum(DICTATION_COMMIT_STATUSES),
  /** Bei einer Wiederholung die damals gespeicherte Art, auch wenn die Karte inzwischen anders ist. */
  kind: z.enum(DICTATION_ENTITY_KINDS).nullable(),
  /** Angelegte bzw. wieder aufgelistete Kennung; bei Terminen die Zeilen-UUID. */
  id: z.string().nullable(),
  createdShopIds: z.array(z.string()),
  error: z
    .object({ code: z.string(), message: z.string(), path: z.string().nullable() })
    .nullable(),
})
export type DictationCommitResultDto = z.infer<typeof dictationCommitResultSchema>
export const dictationCommitResponseSchema = z.object({
  results: z.array(dictationCommitResultSchema),
})
export type DictationCommitResponse = z.infer<typeof dictationCommitResponseSchema>
