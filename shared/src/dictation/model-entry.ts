import { z } from 'zod'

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
 * auf Freitag»). Die KI beschreibt nur, welcher Eintrag gemeint ist
 * (`targetKind`, `targetTitle`, `targetDate`, `targetTime`, `targetPlace`) und
 * was sich ändert (`changeOp`, neue Werte in den gewohnten Feldern); den
 * Eintrag sucht der Server (`docs/spec-diktat-aendern.md`, löst Entscheid 23
 * ab).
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

/** Nur bei `kind` CHANGE: ändern/verschieben, erledigt, löschen; sonst `NONE`. */
export const DICTATION_CHANGE_OPS_MODEL = ['UPDATE', 'DONE', 'DELETE', 'NONE'] as const
export type DictationChangeOpModel = (typeof DICTATION_CHANGE_OPS_MODEL)[number]

/** Art des **bestehenden** Eintrags bei CHANGE; `NONE` = unklar (Suche über alle Arten). */
export const DICTATION_TARGET_KINDS_MODEL = [
  'TASK',
  'EVENT',
  'PURCHASE',
  'SHIPMENT',
  'NONE',
] as const
export type DictationTargetKindModel = (typeof DICTATION_TARGET_KINDS_MODEL)[number]

/**
 * Alle Datumsfelder eines Eintrags. `targetDate` ist das **bisherige** Datum
 * eines bestehenden Eintrags (nur bei CHANGE, «die Physio am Donnerstag»);
 * wer über alle Felder läuft, übergeht es bei neuen Einträgen.
 */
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
  'targetDate',
] as const
export type DictationDateField = (typeof DICTATION_DATE_FIELDS)[number]

/** `targetTime`: die **bisherige** Uhrzeit eines bestehenden Eintrags (nur bei CHANGE). */
export const DICTATION_TIME_FIELDS = ['startTime', 'endTime', 'targetTime'] as const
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
  'places',
  'removePlaces',
  'steps',
  'stepsInOrder',
  'stepWaits',
  'shipmentType',
  'merchant',
  'pickupPlace',
  'tracking',
  'tags',
  'note',
  'targetTitle',
  'changeOp',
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

/** Platzhalter «nicht gesagt». */
export const EMPTY_MODEL_DATE = { value: '', basis: 'NONE', weekday: 0, offset: 0 } as const
export const EMPTY_MODEL_TIME = { value: '', basis: 'NONE' } as const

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
  /**
   * Orte (bisher ein Laden `shop`, Paket D1 des Entwurfs Orte): Aufgaben
   * mögliche Orte, auch mehrere; Besorgungen ihre Orte (der erste ist der
   * Hauptort); bei Änderungen die neuen Orte. Ein angehängtes «(online)»
   * kennzeichnet einen Online-Ort. Mit Vorgabe für ältere gespeicherte Formen.
   */
  places: z.array(z.string()).default([]),
  /** Nur bei CHANGE: Orte, die eine Aufgabe bzw. Besorgung nicht mehr hat. */
  removePlaces: z.array(z.string()).default([]),
  neededBy: dateField,

  /**
   * Aufgabe: ihre Unteraufgaben («Ferien vorbereiten: Pass prüfen, …»);
   * Änderung an einer Aufgabe: Punkte, die dazukommen. Je Punkt ein kurzer
   * Titel. Mit Vorgabe für ältere gespeicherte Formen.
   */
  steps: z.array(z.string()).default([]),
  /** Die Punkte in `steps` kommen ausdrücklich nacheinander (P4). Mit Vorgabe wie `steps`. */
  stepsInOrder: z.boolean().default(false),
  /**
   * Gesagte Wartezeit in Minuten **nach** dem Punkt an derselben Stelle von
   * `steps`, sonst 0. Umgerechnet wird nur in `orderFromModel`.
   */
  stepWaits: z.array(z.number().int()).default([]),

  // Sendung
  shipmentType: z.enum(DICTATION_SHIPMENT_TYPES),
  merchant: z.string(),
  pickupPlace: z.string(),
  tracking: z.string(),
  expectedOn: dateField,
  pickupUntil: dateField,
  sendBy: dateField,

  /*
   * Änderungen an Bestehendem (nur bei `kind` CHANGE). Mit Vorgabewerten,
   * damit gespeicherte Ergebnisse (24 h), Karten auf dem Gerät und Fixtures
   * aus der Zeit davor weiter gelesen werden (`docs/spec-diktat-aendern.md`,
   * 5.3).
   */
  changeOp: z.enum(DICTATION_CHANGE_OPS_MODEL).default('NONE'),
  targetKind: z.enum(DICTATION_TARGET_KINDS_MODEL).default('NONE'),
  /** Stichworte zum bestehenden Eintrag, in den Worten des Diktats. */
  targetTitle: z.string().default(''),
  /** Ort bzw. Händler, mit dem der bestehende Eintrag beschrieben wird (bisher `targetShop`). */
  targetPlace: z.string().default(''),
  /** Relative Verschiebung in Minuten («eine Stunde später» 60), sonst 0. */
  shiftMinutes: z.number().int().default(0),
  targetDate: dateField.default({ ...EMPTY_MODEL_DATE }),
  targetTime: timeField.default({ ...EMPTY_MODEL_TIME }),
})
/** Die gelesene flache Form (alle Felder gesetzt). */
export type DictationModelEntry = z.infer<typeof dictationModelEntrySchema>
/** Die flache Form, wie sie gespeichert sein kann (ältere ohne die Änderungsfelder). */
export type DictationModelEntryInput = z.input<typeof dictationModelEntrySchema>

/**
 * Die flache Form, wie sie **gespeichert** sein kann: in Ergebnissen des
 * Servers (24 Stunden) und in Entwürfen auf dem Gerät (7 Tage).
 *
 * Vor dem Wegfall der Priorität (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * R1a) trug jeder Eintrag `priority`, und `unsure` konnte `priority`
 * nennen. Die strenge Form lehnte beides ab, und ein ganzes gespeichertes
 * Ergebnis gälte als verloren. Hier fällt beides vor der Prüfung weg.
 *
 * Vor den Orten im Diktat (Paket D1) hiess `places` noch `shop` (ein Text)
 * und `targetPlace` noch `targetShop`: Sie werden hier umbenannt
 * (`shop: 'Coop'` → `places: ['Coop']`), auch in `unsure`.
 *
 * Beim Aufräumen (A1) bewusst geblieben: Geräte-Entwürfe leben 7 Tage, und
 * D1 ist jünger als jede Freigabe. Ohne diese Lesart ginge ein ungesendetes
 * Diktat aus jener Zeit verloren; sie kostet nichts.
 */
export const storedModelEntrySchema = z.preprocess(withoutLegacyFields, dictationModelEntrySchema)

function withoutLegacyFields(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
  const { priority: _priority, shop, targetShop, ...rest } = value as Record<string, unknown>
  void _priority
  if (!('places' in rest) && typeof shop === 'string') {
    rest.places = shop.trim() === '' ? [] : [shop]
  }
  if (!('targetPlace' in rest) && typeof targetShop === 'string') rest.targetPlace = targetShop
  if (Array.isArray(rest.unsure)) {
    rest.unsure = rest.unsure
      .filter((field) => field !== 'priority')
      .map((field) => (field === 'shop' ? 'places' : field))
  }
  return rest
}

export const dictationModelSchema = z.strictObject({
  /** Höchstens 30 setzt der Code durch; Structured Outputs erzwingt `maxItems` nicht. */
  entries: z.array(dictationModelEntrySchema),
})
export type DictationModelOutput = z.infer<typeof dictationModelSchema>
