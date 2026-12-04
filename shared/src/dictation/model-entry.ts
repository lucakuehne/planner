import { z } from 'zod'
import { TASK_PRIORITIES } from '../constants.js'

/**
 * Antwortform der KI beim Aufteilen eines Diktats (Structured Outputs).
 *
 * Bewusst **flach**: ein Objekt pro Eintrag, das die Felder aller Arten
 * trägt, ohne Union, ohne `nullable`, ohne optionale Felder. Structured
 * Outputs verlangt `additionalProperties: false` an jedem Objekt; Unions
 * und optionale Felder haben dort eigene Grenzen, die so gar nicht erst
 * ins Spiel kommen. Nicht genannte Angaben tragen Platzhalter: `''` für
 * Text, `0` für Zahlen, `NONE` für Aufzählungen, `false` für Schalter,
 * `[]` für Listen. Erst `draftFromModelEntry` (in /shared) führt sie auf
 * `null` zurück und rechnet Daten und Uhrzeiten nach festen Regeln.
 *
 * Kein Feld für Begründungen oder Denkwege: Das lädt zur Absage
 * `reasoning_extraction` ein.
 *
 * Hier steht die flache Form, weil `/shared` und das Frontend sie brauchen
 * (`draftFromModelEntry`, Art-Wechsel, Ablage im Gerät). Die Wire-Form, die
 * die KI tatsächlich liefert, und das JSON-Schema an die KI stehen im Backend
 * (`backend/src/dictation/dictation-model-schema.ts`); sie bauen auf den
 * Aufzählungen hier auf. Wer hier etwas ändert, ändert das Schema an die KI:
 * Der Prüfsummen-Test dort schlägt dann an.
 */

/**
 * `CHANGE`: ein Änderungswunsch an etwas Bestehendem («verschieb den Zahnarzt
 * auf Freitag»). Daraus entsteht kein Eintrag, nur ein Hinweis (Entscheid 23).
 */
export const DICTATION_ENTRY_KINDS = [
  'TASK',
  'EVENT',
  'PURCHASE',
  'SHIPMENT',
  'UNKNOWN',
  'CHANGE',
] as const
export type DictationEntryKind = (typeof DICTATION_ENTRY_KINDS)[number]

/**
 * Wie ein Datum gesagt wurde. Der Code rechnet daraus das Datum selbst;
 * der Wert der KI dient nur zum Gegenprüfen (Abweichung → gelb).
 */
export const DICTATION_DATE_BASES = [
  /** Mit Jahr gesagt: «am 3. März 2027». */
  'ABSOLUTE',
  /** Tag und Monat ohne Jahr: «am 15. Januar», «bis Weihnachten». */
  'NO_YEAR',
  /** Nur der Tag: «am 12.». */
  'DAY_ONLY',
  /** Relativ zu heute in Tagen: heute 0, morgen 1, übermorgen 2, gestern -1. */
  'TODAY_OFFSET',
  /** Wochentag ohne Zusatz: «am Freitag». */
  'WEEKDAY',
  /** «diesen Freitag». */
  'THIS_WEEKDAY',
  /** «nächsten Freitag». */
  'NEXT_WEEKDAY',
  /** «am Wochenende» (offset 0) bzw. «nächstes Wochenende» (offset 1). */
  'WEEKEND',
  /** «Ende Woche» (offset 0), «Ende nächster Woche» (offset 1). */
  'WEEK_END',
  /** Ganze Woche: «nächste Woche» (offset 1), «übernächste Woche» (offset 2). */
  'NEXT_WEEK',
  /** «Anfang nächster Woche» (offset 1). */
  'NEXT_WEEK_START',
  /** «in zwei Wochen» (offset 2): heute plus offset × 7 Tage. */
  'WEEKS_OFFSET',
  /** «Ende Monat» (offset 0), «Ende nächsten Monat» (offset 1). */
  'MONTH_END',
  /** Alles andere, etwa «letzten Montag», «Anfang Januar». */
  'OTHER',
  /** Kein Datum gesagt (Platzhalter). */
  'NONE',
] as const
export type DictationDateBasis = (typeof DICTATION_DATE_BASES)[number]

/**
 * Wie eine Uhrzeit gesagt wurde.
 *
 * `NONE` steht im Entwurf nicht ausdrücklich, folgt aber der Platzhalterregel
 * für Aufzählungen: ohne Uhrzeit ist `value` leer und `basis` `NONE`.
 */
export const DICTATION_TIME_BASES = [
  /** Eindeutig: «19 Uhr», «14:30», «um sieben am Morgen», «um acht abends». */
  'EXACT',
  /** Nur ein Tagesteil: «heute Abend» (18:00), «über Mittag» (12:00). */
  'DAYPART',
  /** Stunde 1 bis 12 ohne Zusatz: «um halb drei», «um acht». */
  'BARE',
  /** Keine Uhrzeit gesagt (Platzhalter). */
  'NONE',
] as const
export type DictationTimeBasis = (typeof DICTATION_TIME_BASES)[number]

export const DICTATION_SHIPMENT_TYPES = ['EXPECTED', 'READY', 'RETURN', 'SEND', 'NONE'] as const
export type DictationShipmentType = (typeof DICTATION_SHIPMENT_TYPES)[number]

/** Alle Datumsfelder eines Eintrags. */
export const DICTATION_DATE_FIELDS = [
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
export type DictationDateField = (typeof DICTATION_DATE_FIELDS)[number]

export const DICTATION_TIME_FIELDS = ['startTime', 'endTime'] as const
export type DictationTimeField = (typeof DICTATION_TIME_FIELDS)[number]

/** Felder, die die KI in `unsure` als unsicher melden darf. */
export const DICTATION_UNSURE_FIELDS = [
  'kind',
  'title',
  ...DICTATION_DATE_FIELDS,
  ...DICTATION_TIME_FIELDS,
  'durationMinutes',
  'allDay',
  'showAsFree',
  'location',
  'quantity',
  'shop',
  'shipmentType',
  'merchant',
  'pickupPlace',
  'tracking',
  'priority',
  'tags',
  'note',
] as const
export type DictationUnsureField = (typeof DICTATION_UNSURE_FIELDS)[number]

const dateField = z.strictObject({
  /** `YYYY-MM-DD`, die eigene Rechnung der KI, oder `''`. */
  value: z.string(),
  basis: z.enum(DICTATION_DATE_BASES),
  /** ISO-Wochentag 1 (Montag) bis 7 (Sonntag) bei Wochentags-Angaben, sonst 0. */
  weekday: z.number().int(),
  /** Versatz in Tagen, Wochen bzw. Monaten je nach `basis`, sonst 0. */
  offset: z.number().int(),
})

const timeField = z.strictObject({
  /** `HH:MM` (24 Stunden) oder `''`. */
  value: z.string(),
  basis: z.enum(DICTATION_TIME_BASES),
})

export const dictationModelEntrySchema = z.strictObject({
  kind: z.enum(DICTATION_ENTRY_KINDS),
  /** Kurzer, sachlicher Titel bzw. Name in den Worten des Diktats. */
  title: z.string(),
  /** Der Satzteil aus dem Diktat, wörtlich (der Code kürzt auf 60 Zeichen). */
  fragment: z.string(),
  unsure: z.array(z.enum(DICTATION_UNSURE_FIELDS)),
  /** Korrigierte Erkennungsfehler des iPhones: gehört und gemeint. */
  recognitionFixes: z.array(z.strictObject({ heard: z.string(), corrected: z.string() })),
  /** Nur Namen aus der Tagliste des Kontexts. */
  tags: z.array(z.string()),
  priority: z.enum(TASK_PRIORITIES),
  /** Weitere gesagte Angaben ohne eigenes Feld (Beschreibung bzw. Notiz). */
  note: z.string(),
  /** Gesagte Wiederholung wörtlich («jeden Montag»); angelegt wird sie nicht. */
  recurrence: z.string(),

  // Aufgabe
  dueDate: dateField,
  onDate: dateField,
  fromDate: dateField,

  // Termin (startTime auch bei Aufgaben, wenn eine Uhrzeit gesagt wurde)
  date: dateField,
  endDate: dateField,
  startTime: timeField,
  endTime: timeField,
  /** Termin: gesagte Dauer; Aufgabe: gesagte geschätzte Dauer. Sonst 0. */
  durationMinutes: z.number().int(),
  allDay: z.boolean(),
  /** «belegt keine Zeit», etwa bei Geburtstagen. */
  showAsFree: z.boolean(),
  location: z.string(),

  // Besorgen
  /** Menge wie gesagt, etwa «2 Liter», «6 Stück». */
  quantity: z.string(),
  /** Laden, nur für Dinge im selben Satzteil. */
  shop: z.string(),
  neededBy: dateField,

  // Sendung
  shipmentType: z.enum(DICTATION_SHIPMENT_TYPES),
  merchant: z.string(),
  pickupPlace: z.string(),
  tracking: z.string(),
  expectedOn: dateField,
  pickupUntil: dateField,
  sendBy: dateField,
})
export type DictationModelEntry = z.infer<typeof dictationModelEntrySchema>

export const dictationModelSchema = z.strictObject({
  /** Höchstens 30 setzt der Code durch; Structured Outputs erzwingt `maxItems` nicht. */
  entries: z.array(dictationModelEntrySchema),
})
export type DictationModelOutput = z.infer<typeof dictationModelSchema>
