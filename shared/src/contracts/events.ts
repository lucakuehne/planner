import { z } from 'zod'
import { plainDateOf } from '../procurement/plain-date.js'
import { MAX_REMINDER_OFFSET_MINUTES, MAX_REMINDERS_PER_EVENT } from '../notifications/reminders.js'
import { EVENT_STATUSES } from '../constants.js'
import { nameSchema } from './catalog.js'
import { shipmentChipSchema, todayProcurementSchema } from './procurement.js'
import { recurrenceInfoSchema, recurrenceInputSchema } from './recurrence.js'
import { completenessFieldSchema, placeNotNeededSchema } from './completeness.js'
import { timeBlockSchema } from './time-blocks.js'

export const eventStatusSchema = z.enum(EVENT_STATUSES)

const isoDateTime = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Erwartet wird ein ISO-8601-Zeitstempel.')

// Auch den Kalender prüfen: «2026-02-31» passt aufs Muster, liesse aber
// Postgres beim Cast auf DATE scheitern (500 statt 400).
const plainDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Erwartet wird ein Datum im Format JJJJ-MM-TT.')
  .refine(
    (v) =>
      plainDateOf(Number(v.slice(0, 4)), Number(v.slice(5, 7)), Number(v.slice(8, 10))) !== null,
    'Dieses Datum gibt es nicht.',
  )

const travelMinutes = z
  .number()
  .int()
  .min(0)
  .max(24 * 60, 'Die Reisezeit darf 24 Stunden nicht überschreiten.')

/**
 * Ein Termin.
 *
 * Zwei Darstellungsformen, sauber getrennt: **zeitgebunden** über
 * `startsAt`/`endsAt`, **ganztägig** über die Kalenderdaten
 * `startDate`/`endDate` (beide inklusiv). Ganztägig wird nicht als
 * Zeitstempel um Mitternacht abgebildet — nur echte Kalenderdaten überleben
 * einen späteren Zeitzonenwechsel off-by-one-frei.
 */
export const eventSchema = z.object({
  /**
   * Die Adresse dieses Termins.
   *
   * Bei einem Einzeltermin die UUID der Zeile. Bei einer Serieninstanz der
   * **Instanzschlüssel** `<seriesId>@<ursprünglicher Beginn>` — auch dann
   * noch, wenn die Instanz bereits eine eigene Zeile hat. So ändert ein
   * Deeplink seine Adresse nicht, sobald jemand die Instanz verschiebt.
   */
  id: z.string(),
  /**
   * Die UUID der Datenbankzeile — `null`, solange die Instanz nur gerechnet
   * ist.
   *
   * Alles, was an einer **Zeile** hängt (Kommentare, Verlauf, Papierkorb),
   * benutzt dieses Feld und nie `id`.
   */
  entityId: z.string().nullable(),
  /** Die Serie, zu der diese Instanz gehört. `null` bei einem Einzeltermin. */
  seriesId: z.string().nullable(),
  /** Der **ursprüngliche** Beginn der Instanz — der zweite Teil von `id`. */
  seriesOccurrenceStart: z.string().nullable(),
  /** Regel und Klartext der Serie, damit der Dialog nichts nachladen muss. */
  recurrence: recurrenceInfoSchema.nullable(),
  /** Die Farbe des ersten Tags (nach Name) — `null` ohne Tag, dann neutral. */
  color: z.string().nullable(),
  title: z.string(),
  descriptionMd: z.string().nullable(),
  /** Der angezeigte Ort: Name des verknüpften Orts oder freier Text. */
  location: z.string().nullable(),
  /** Der Ort aus der Ortsliste; `null` bei freiem Ort oder ohne Ort. */
  placeId: z.string().nullable(),
  /** Der verknüpfte Ort liegt im Papierkorb (grau; zählt weiter als Ort). */
  placeDeleted: z.boolean(),

  startsAt: z.string(),
  endsAt: z.string(),
  isAllDay: z.boolean(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),

  travelBeforeMinutes: z.number(),
  travelAfterMinutes: z.number(),
  /** Vom Server berechnet, inklusive Reisezeit-Puffer. */
  occupiesFrom: z.string(),
  occupiesTo: z.string(),

  status: eventStatusSchema,
  statusSetAt: z.string().nullable(),
  /** Ganztägige Abwesenheit: setzt die Tageskapazität auf 0. */
  blocksCapacity: z.boolean(),
  /**
   * Belegt der Termin Zeit? `false` («belegt keine Zeit», etwa ein
   * Lieferfenster): zählt nicht zur Auslastung, Überschneidungen zeigt der
   * Kalender trotzdem.
   */
  busy: z.boolean(),
  /** Die Sendung, deren Lieferfenster dieser Termin ist. */
  shipmentId: z.string().nullable(),

  assigneeUserId: z.string().nullable(),
  assigneeDisplayName: z.string().nullable(),
  tagIds: z.array(z.string()),
  /** Vorlaufzeiten in Minuten, aufsteigend. Bei einer gerechneten Instanz die der Serie. */
  reminderOffsets: z.array(z.number()),
  commentCount: z.number(),

  /** Vergangen und noch auf Provisorisch/Geplant — gehört ins „Nachtragen". */
  needsFollowUp: z.boolean(),

  /** Fehlende Angaben (nur `PLACE`), ohne die ignorierten (`missingEventFields`). */
  missing: z.array(completenessFieldSchema),
  /** «Kein Ort · nicht mehr fragen». Bei gerechneten Instanzen die Marke der Serie. */
  notNeeded: z.array(completenessFieldSchema),

  createdAt: z.string(),
  updatedAt: z.string(),
})
export type EventDto = z.infer<typeof eventSchema>

export const eventWritableFields = {
  title: nameSchema.max(500, 'Der Titel darf höchstens 500 Zeichen haben.'),
  descriptionMd: z.string().max(50_000).nullable().optional(),
  location: z.string().max(500).nullable().optional(),

  isAllDay: z.boolean().optional(),
  startsAt: isoDateTime.nullable().optional(),
  endsAt: isoDateTime.nullable().optional(),
  startDate: plainDate.nullable().optional(),
  endDate: plainDate.nullable().optional(),

  travelBeforeMinutes: travelMinutes.optional(),
  travelAfterMinutes: travelMinutes.optional(),
  status: eventStatusSchema.optional(),
  blocksCapacity: z.boolean().optional(),
  assigneeUserId: z.string().nullable().optional(),
  tagIds: z.array(z.string()).max(50).optional(),
  /**
   * Erinnerungen als Vorlaufzeiten in Minuten, mehrere je Termin. Bei einer
   * Serie gelten sie für jede Instanz; ganze Tage rechnen auf der Wanduhr.
   */
  reminderOffsets: z
    .array(z.number().int().min(0).max(MAX_REMINDER_OFFSET_MINUTES))
    .max(MAX_REMINDERS_PER_EVENT)
    .optional(),
}

/**
 * Die Zeitangaben werden serverseitig zusätzlich fachlich geprüft
 * (`validateEventTiming`): entweder Kalenderdaten oder Zeitstempel, nie beides.
 */
/**
 * `busy` und `placeId` stehen bewusst **nicht** in `eventWritableFields`:
 * sonst tauchten sie still in Regel-Aktionen auf (Vorlagen bekommen
 * `placeId` gezielt, siehe `templates.ts`).
 */
const busyField = {
  busy: z.boolean().optional(),
  /**
   * Der Ort aus der Ortsliste (Entwurf Orte, 6.3). Mit einer Id setzt der
   * Server `location` auf den Namen des Orts (ein mitgeschicktes `location`
   * wird überschrieben); `null` löst die Verknüpfung. Ohne die Angabe heisst
   * ein geändertes `location` «freier Ort» und löst sie ebenfalls. Wie `busy`
   * nicht in den Regelfeldern.
   */
  placeId: z.string().nullable().optional(),
  /**
   * «Ignorieren» (Vervollständigen): nur `PLACE`. Ein gesetzter Ort löscht
   * die Marke (E8). Serien: wie die übrigen Felder über den Wirkungsbereich.
   */
  notNeeded: placeNotNeededSchema.optional(),
}

export const createEventSchema = z.object({
  ...eventWritableFields,
  ...busyField,
  /**
   * Macht aus dem Termin eine Serie.
   *
   * Der angelegte Termin wird zum **Anker**: seine Uhrzeit und seine Länge
   * gelten für alle Instanzen. Eine eigene Zeile bekommt er nicht — sie
   * entstünde doppelt neben der gerechneten ersten Instanz.
   */
  recurrence: recurrenceInputSchema.nullable().optional(),
  /**
   * Der Auftrag aus „Zu bestätigen", aus dem dieser Termin entsteht.
   *
   * Zwingend **ein** Aufruf und nicht „Termin anlegen, danach Auftrag
   * abhaken": sonst entstünde der Termin ohne Bezug zur auslösenden Regel,
   * mit frischer Kaskade — und jeder Termin-Vorschlag wäre ein Schlupfloch
   * durch Tiefengrenze, Aktionsbudget und Wiedereintrittssperre.
   */
  pendingConfirmationId: z.string().optional(),
})
export type CreateEventRequest = z.infer<typeof createEventSchema>

export const updateEventSchema = z.object({
  ...eventWritableFields,
  title: eventWritableFields.title.optional(),
  ...busyField,
  /**
   * Nur mit `scope=all` wirksam: ändert Regel und Ende der ganzen Serie.
   * `null` löst die Serie auf und macht Einzeltermine daraus.
   */
  recurrence: recurrenceInputSchema.nullable().optional(),
})
export type UpdateEventRequest = z.infer<typeof updateEventSchema>

export const eventFilterSchema = z.object({
  tagIds: z.array(z.string()).optional(),
  statuses: z.array(eventStatusSchema).optional(),
  assigneeUserIds: z.array(z.string()).optional(),
  query: z.string().trim().max(200).optional(),
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
  /** Nur vergangene Termine, deren Ausgang noch nicht nachgetragen ist. */
  onlyNeedsFollowUp: z.boolean().optional(),
  limit: z.number().int().min(1).max(200).optional(),
  cursor: z.string().optional(),
})
export type EventFilter = z.infer<typeof eventFilterSchema>

export const eventPageSchema = z.object({
  items: z.array(eventSchema),
  nextCursor: z.string().nullable(),
  total: z.number(),
})
export type EventPageDto = z.infer<typeof eventPageSchema>

// ── Kalenderfenster ──────────────────────────────────────────────────────────

/** Ein Aufgaben-Chip am Tag der Deadline. */
export const dueChipSchema = z.object({
  taskId: z.string(),
  title: z.string(),
  /** Der Titel der Elternaufgabe, wenn die Aufgabe ein Schritt ist. */
  parentTitle: z.string().nullable(),
  date: z.string(),
  /** Die Farbe des ersten Tags (nach Name) — `null` ohne Tag, dann neutral. */
  color: z.string().nullable(),
  statusCategory: z.string(),
  isOverdue: z.boolean(),
  estimatedDurationMinutes: z.number().nullable(),
})
export type DueChipDto = z.infer<typeof dueChipSchema>

export const calendarDaySchema = z.object({
  date: z.string(),
  /**
   * `null` heisst **keine Obergrenze hinterlegt** — nicht null Minuten.
   *
   * Der Unterschied entscheidet, ob überhaupt gewarnt wird: wer nie ein
   * Kapazitätsprofil angelegt hat, soll nicht an jedem Tag mit einem einzigen
   * Termin eine Überlastung gemeldet bekommen. Eine ganztägige Abwesenheit
   * setzt den Wert dagegen ausdrücklich auf 0.
   */
  capacityMinutes: z.number().nullable(),
  occupiedMinutes: z.number(),
  isOverloaded: z.boolean(),
})
export type CalendarDayDto = z.infer<typeof calendarDaySchema>

/**
 * Die **eine** Kalenderabfrage.
 *
 * Bewusst ein einziger Endpunkt für Termine, Fälligkeits-Chips und
 * Auslastung: drei getrennte Abfragen würden dreimal über dieselben Daten
 * laufen und könnten unterschiedliche Stände liefern.
 */
export const calendarWindowSchema = z.object({
  from: z.string(),
  to: z.string(),
  days: z.array(calendarDaySchema),
  events: z.array(eventSchema),
  /** Selbst gelegte Arbeitszeiten — sie zählen wie Termine in die Auslastung. */
  timeBlocks: z.array(timeBlockSchema),
  dueChips: z.array(dueChipSchema),
  /** Sendungen ohne Aufgabe und ohne Termin, in der Ganztageszeile. */
  shipmentChips: z.array(shipmentChipSchema),
})
export type CalendarWindowDto = z.infer<typeof calendarWindowSchema>

// ── Ansicht «Aktuell» (früher «Heute») ───────────────────────────────────────

/**
 * Ein Tag der Ansicht «Aktuell»: Termine, Fälliges, Auslastung.
 *
 * Überfälliges, Nachzutragendes und Besorgen gibt es nur einmal — sie hängen
 * nicht an einem Tag, sondern am Jetzt, und stehen deshalb bei «Heute».
 */
export const agendaDaySchema = z.object({
  date: z.string(),
  events: z.array(eventSchema),
  dueTasks: z.array(dueChipSchema),
  capacity: calendarDaySchema,
})
export type AgendaDayDto = z.infer<typeof agendaDaySchema>

/**
 * Eine Aufgabe mit Wartezeit nach einem Vorgänger, die bis Ende des Folgetags
 * bereit ist oder es schon ist. Ob sie noch läuft, entscheidet das Gerät mit
 * `isWaiting`: So steht der Schritt ohne Neuladen da, wenn die Zeit um ist.
 */
export const stepWaitSchema = z.object({
  taskId: z.string(),
  title: z.string(),
  parentId: z.string().nullable(),
  parentTitle: z.string().nullable(),
  /** Der Vorgänger, dessen Wartezeit zuletzt endet («Grundieren · läuft bis …»). */
  afterTitle: z.string(),
  readyAt: z.string(),
  /** Der eigene Tag der Aufgabe (frühestens beginnen, sonst der erste Zeitblock). */
  plannedFor: z.string().nullable(),
})
export type StepWaitDto = z.infer<typeof stepWaitSchema>

export const todaySchema = z.object({
  date: z.string(),
  events: z.array(eventSchema),
  dueTasks: z.array(dueChipSchema),
  overdueTasks: z.array(dueChipSchema),
  /** Laufende und abgelaufene Wartezeiten, die früheste zuerst. */
  stepWaits: z.array(stepWaitSchema),
  /** Vergangene Termine ohne nachgetragenen Ausgang. */
  needsFollowUp: z.array(eventSchema),
  capacity: calendarDaySchema,
  /** Ladenkarten, Hinweise und die Zusammenfassung fürs Briefing. */
  procurement: todayProcurementSchema,
  /** Der Folgetag von `date` (Zürich), in derselben Antwort: eine Abfrage, ein Stand. */
  tomorrow: agendaDaySchema,
})
export type TodayDto = z.infer<typeof todaySchema>
