import { z } from 'zod'
import { MAX_REMINDER_OFFSET_MINUTES } from '../notifications/reminders.js'
import { afterCompletionInputSchema, calendarOffsetSchema } from './recurrence.js'
import { STATUS_CATEGORIES } from '../constants.js'
import { MAX_ESTIMATED_DURATION_MINUTES } from '../tasks/dates.js'
import { MAX_WAIT_MINUTES } from '../tasks/readiness.js'
import { nameSchema } from './catalog.js'
import { planSlotSchema, shopKindSchema, shopModeBaseSchema } from './procurement.js'
import { completenessFieldSchema, taskNotNeededSchema } from './completeness.js'

const isoDateTime = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Erwartet wird ein ISO-8601-Zeitstempel.')

const durationMinutes = z
  .number()
  .int('Die Dauer wird in ganzen Minuten angegeben.')
  .positive('Die Dauer muss grösser als null sein.')
  .max(MAX_ESTIMATED_DURATION_MINUTES, 'Die Dauer ist unrealistisch gross.')

/** Höchstens so viele mögliche Orte hat eine Aufgabe. */
export const MAX_TASK_PLACES = 10

/**
 * Ein möglicher Ort einer Aufgabe (Entwurf Orte, 5.2). `deleted`: der Ort liegt
 * im Papierkorb — er bleibt verknüpft, erscheint grau und zählt als vorhanden.
 */
export const taskPlaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: shopKindSchema,
  websiteUrl: z.string().nullable(),
  deleted: z.boolean(),
})
export type TaskPlaceDto = z.infer<typeof taskPlaceSchema>

/** Kurzform einer Aufgabe, wie sie in Verweisen erscheint. */
export const taskRefSchema = z.object({
  id: z.string(),
  title: z.string(),
  statusCategory: z.enum(STATUS_CATEGORIES),
})
export type TaskRefDto = z.infer<typeof taskRefSchema>

/** Ein Vorgänger («Blockiert von») samt der Wartezeit nach ihm. */
export const taskBlockerSchema = taskRefSchema.extend({
  /** So lange nach seinem Abschluss ist diese Aufgabe bereit; `null`: sofort. */
  waitMinutes: z.number().nullable(),
})
export type TaskBlockerDto = z.infer<typeof taskBlockerSchema>

const stepFlowStepSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** Zählt ab 1 über alle Schritte. */
  position: z.number(),
})

/**
 * Der Stand eines Ablaufs (`stepFlowOf`): wie viele Schritte bereit sind und
 * welcher als nächster kommt. Gilt für den Augenblick der Antwort; danach
 * rechnet das Gerät mit `stepFlowAt` weiter.
 */
export const stepFlowSchema = z.object({
  readyCount: z.number(),
  /** `null`: kein Schritt ist bereit. */
  next: stepFlowStepSchema.nullable(),
  /** Schritte, deren Wartezeit läuft, der früheste zuerst. */
  waiting: z.array(stepFlowStepSchema.extend({ readyAt: z.string() })),
})
export type StepFlowDto = z.infer<typeof stepFlowSchema>

/**
 * Eine Aufgabe.
 *
 * Kern des Datenmodells sind die **vier Datumsfelder** statt der üblichen
 * zwei. Sie sind Randbedingungen der Planung, keine Zeitpunkte:
 *
 * - `earliestStartAt` — frühestens beginnen
 * - `latestStartAt`   — spätestens beginnen (bildet externe Fristen ab)
 * - `latestEndAt`     — spätestens abschliessen, **exklusive** Grenze
 * - `estimatedDurationMinutes` — voraussichtliche Dauer
 */
export const taskSchema = z.object({
  id: z.string(),
  /** Die Farbe des ersten Tags (nach Name) — `null` ohne Tag, dann neutral. */
  color: z.string().nullable(),
  parentTaskId: z.string().nullable(),
  /** Die Elternaufgabe, wenn diese Aufgabe ein Schritt ist. */
  parent: taskRefSchema.extend({ latestEndAt: z.string().nullable() }).nullable(),
  title: z.string(),
  descriptionMd: z.string().nullable(),

  statusId: z.string(),
  statusName: z.string(),
  statusColor: z.string(),
  statusCategory: z.enum(STATUS_CATEGORIES),

  earliestStartAt: z.string().nullable(),
  latestStartAt: z.string().nullable(),
  latestEndAt: z.string().nullable(),
  estimatedDurationMinutes: z.number().nullable(),
  actualDurationMinutes: z.number().nullable(),

  /** Vorschlag `latestEndAt − estimatedDuration`. Nie gespeichert. */
  suggestedLatestStartAt: z.string().nullable(),
  /**
   * Summe der geplanten Zeitblöcke — ab Stufe 2 gefüllt. Dient als Vorbelegung
   * der Ist-Dauer beim Abhaken, damit das Frontend dafür nicht separat laden muss.
   */
  suggestedActualDurationMinutes: z.number().nullable(),
  /**
   * Summe der geplanten Zeitblöcke in Minuten, 0 wenn nichts geplant ist.
   *
   * Der Unterschied zu `suggestedActualDurationMinutes` ist die Deutung: dort
   * ein Vorschlag, der fehlen darf, hier eine schlichte Zahl, an der sich
   * „schon verplant" von „noch offen" unterscheiden lässt.
   */
  plannedMinutes: z.number(),

  /** Erinnerung X Minuten vor `latestEndAt`. Bewusst ein Feld, keine Regel. */
  reminderOffsetMinutes: z.number().nullable(),

  assigneeUserId: z.string().nullable(),
  assigneeDisplayName: z.string().nullable(),

  tagIds: z.array(z.string()),
  /** Aufgaben, auf die diese Aufgabe wartet. */
  blockedBy: z.array(taskBlockerSchema),
  /**
   * Ende der Wartezeit nach den Vorgängern, vom Server gepflegt. `null`: keine
   * Wartezeit, oder ein Vorgänger ist noch offen. In der Zukunft heisst
   * «wartet»; steht auch noch da, wenn es vorbei oder die Aufgabe erledigt ist.
   */
  readyAt: z.string().nullable(),
  /** Aufgaben, die auf diese warten. */
  blocks: z.array(taskRefSchema),
  subtaskCount: z.number(),
  openSubtaskCount: z.number(),
  /**
   * Nur bei einem Ablauf, also mit mindestens einer Abhängigkeit zwischen den
   * Schritten. `null` ohne Schritte und bei einer Checkliste.
   */
  stepFlow: stepFlowSchema.nullable(),
  commentCount: z.number(),

  /**
   * Die Wiederholung „X nach Erledigung" — `null` bei einer einmaligen Aufgabe.
   *
   * Aufgaben-Instanzen sind **echte Zeilen** und keine gerechneten Vorkommen:
   * eine Aufgabe hat einen Status, Unteraufgaben, Kommentare und Zeitblöcke,
   * und nichts davon liesse sich an etwas festmachen, das nur als Rechnung
   * existiert. Die nächste Zeile entsteht deshalb erst beim Abhaken.
   */
  afterCompletion: calendarOffsetSchema.nullable(),
  /** Wie viele Kalendertage die Folgeaufgabe Zeit bekommt. */
  afterCompletionDueOffsetDays: z.number().nullable(),
  /** Deutscher Klartext, z.B. „6 Wochen nach dem Abhaken". */
  recurrenceText: z.string().nullable(),
  /** Die Serie, aus der diese Aufgabe hervorgegangen ist. */
  seriesId: z.string().nullable(),
  /**
   * Die Wochentag-Einrastung eines wiederkehrenden Einkaufs («jeden Do,
   * 17:30») — aus dem Serienprototyp. `null` ohne Serie oder ohne Einrastung.
   */
  planSlot: planSlotSchema.nullable(),
  /**
   * Die Vorlage, aus der diese Aufgabe stammt oder als die sie gespeichert
   * wurde: Die nächste Wiederholung nimmt ihre Schritte von dort. Nur auf
   * oberster Ebene; `null` auch, wenn es die Vorlage nicht mehr gibt.
   */
  template: z.object({ id: z.string(), name: z.string(), stepCount: z.number() }).nullable(),

  // ── Orte und Besorgen ──
  /**
   * Mögliche Orte (keiner, einer oder mehrere), nach Name. Ohne den Gang-Ort:
   * der steht in `shopId`/`shopName`.
   */
  places: z.array(taskPlaceSchema),
  /**
   * Der Gang-Ort eines Einkaufs bzw. Gangs (nur vom System gesetzt: Einkauf
   * planen, Wocheneinkauf, Abholung). `null` auch, wenn der Ort gelöscht ist.
   */
  shopId: z.string().nullable(),
  shopName: z.string().nullable(),
  /**
   * Art des Gang-Orts: ein alter Gang zu einem inzwischen online gestellten
   * Ort führt nicht in den Ladenmodus, sondern zu «Online bestellen».
   */
  shopKind: shopKindSchema.nullable(),
  /** Die Deadline folgt einer Sendungsfrist und ist im Dialog gesperrt. */
  deadlineLocked: z.boolean(),
  /** «aus Abholfrist» bzw. «aus Abgabefrist». */
  deadlineLockLabel: z.string().nullable(),
  /** Offene, nicht gelöschte Sendungen an diesem Gang. */
  shipmentCount: z.number(),
  /**
   * Mit Laden: offene Artikel, die den Laden an beliebiger Stelle führen
   * (für «n Artikel noch offen» nach dem Abhaken). Ohne Laden `null`.
   */
  shopOpenItemCount: z.number().nullable(),

  // ── Vervollständigen (Entwurf Orte, 6.2) ──
  /**
   * Fehlende Angaben (Dauer, Frist, Ort), ohne die ignorierten. Leer bei
   * erledigten Aufgaben und Unteraufgaben (`missingTaskFields`).
   */
  missing: z.array(completenessFieldSchema),
  /** «Ignorieren»: diese Angaben braucht die Aufgabe nicht. */
  notNeeded: z.array(completenessFieldSchema),

  isOverdue: z.boolean(),
  completedAt: z.string().nullable(),
  sortOrder: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type TaskDto = z.infer<typeof taskSchema>

export const taskWritableFields = {
  title: nameSchema.max(500, 'Der Titel darf höchstens 500 Zeichen haben.'),
  descriptionMd: z.string().max(50_000).nullable().optional(),
  parentTaskId: z.string().nullable().optional(),
  statusId: z.string().optional(),
  earliestStartAt: isoDateTime.nullable().optional(),
  latestStartAt: isoDateTime.nullable().optional(),
  latestEndAt: isoDateTime.nullable().optional(),
  estimatedDurationMinutes: durationMinutes.nullable().optional(),
  /** Erinnerung vor der Deadline: Vorlaufzeit ab 9:00 am Tag der Deadline. */
  reminderOffsetMinutes: z
    .number()
    .int()
    .min(0)
    .max(MAX_REMINDER_OFFSET_MINUTES)
    .nullable()
    .optional(),
  assigneeUserId: z.string().nullable().optional(),
  tagIds: z.array(z.string()).max(50).optional(),
  /**
   * Macht die Aufgabe wiederkehrend — oder hebt es mit `null` wieder auf.
   *
   * Eingebaute Funktion der Aufgabe, keine Automatisierungsregel: sie muss
   * auch dann wirken, wenn nie jemand eine Regel anlegt.
   */
  afterCompletion: afterCompletionInputSchema.nullable().optional(),
}

/**
 * `shopId` steht bewusst **nicht** in `taskWritableFields`: sonst tauchte es
 * still in Regel-Aktionen und Vorlagen auf, und die schliesst Besorgen aus.
 */
const shopIdField = {
  /** Der Gang-Ort eines Einkaufs; `null` löst ihn («Kein Gang mehr»). */
  shopId: z.string().nullable().optional(),
  /**
   * Die möglichen Orte; ersetzt die Liste ganz. Wie `shopId` nicht in
   * `taskWritableFields` (Regelaktionen). Nicht zusammen mit einem Gang-Ort.
   */
  placeIds: z
    .array(z.string())
    .max(MAX_TASK_PLACES, `Höchstens ${MAX_TASK_PLACES} Orte je Aufgabe.`)
    .optional(),
  /**
   * «Ignorieren» (Vervollständigen): ersetzt die Liste ganz. Eine Angabe mit
   * Wert verliert ihre Marke von selbst (Löschregel, E8). Wie `placeIds` nicht
   * in den Regelfeldern; bei Serienaufgaben gilt sie für die Serie (E13).
   */
  notNeeded: taskNotNeededSchema.optional(),
}

export const createTaskSchema = z.object({
  ...taskWritableFields,
  ...shopIdField,
  /**
   * Die gewählte Vorlage: Der Server legt ihre Schritte mit an. Die übrigen
   * Felder schickt der Aufrufer selbst. Wie `shopId` nicht in
   * `taskWritableFields`; nachträglich ändert es niemand.
   */
  templateId: z.string().nullable().optional(),
})
export type CreateTaskRequest = z.infer<typeof createTaskSchema>

export const updateTaskSchema = z.object({
  ...taskWritableFields,
  title: taskWritableFields.title.optional(),
  ...shopIdField,
  /** Übergeht offene Vorgänger und eine laufende Wartezeit (`WAITING_UNTIL`). */
  overrideDependencyLock: z.boolean().optional(),
  /**
   * Umsortieren in der eigenen Reihenfolge: direkt hinter diese Aufgabe,
   * `null` = ganz nach oben. Gerechnet wird gegen die aktuellen Nachbarn in
   * der Datenbank, nicht gegen den Stand des Geräts.
   */
  sortAfterTaskId: z.string().nullable().optional(),
  /** Direkt vor diese Aufgabe, `null` = ganz nach unten. Nicht zusammen mit `sortAfterTaskId`. */
  sortBeforeTaskId: z.string().nullable().optional(),
})
export type UpdateTaskRequest = z.infer<typeof updateTaskSchema>

/**
 * Abschliessen.
 *
 * `completeSubtasks` beantwortet die Rückfrage „diese Aufgabe hat noch offene
 * Schritte — alle mit abschliessen?". Ohne die Angabe wird bei offenen
 * Schritten mit 409 geantwortet, damit die Oberfläche fragen kann.
 */
export const completeTaskSchema = z.object({
  actualDurationMinutes: durationMinutes.nullable().optional(),
  completeSubtasks: z.boolean().optional(),
  /** Übergeht offene Vorgänger und eine laufende Wartezeit (`WAITING_UNTIL`). */
  overrideDependencyLock: z.boolean().optional(),
})
export type CompleteTaskRequest = z.infer<typeof completeTaskSchema>

/** Eine Wartezeit in Minuten; `null` heisst keine. */
export const waitMinutesSchema = z
  .number()
  .int('Die Wartezeit wird in ganzen Minuten angegeben.')
  .min(1, 'Zwischen 1 Minute und 7 Tagen.')
  .max(MAX_WAIT_MINUTES, 'Zwischen 1 Minute und 7 Tagen.')
  .nullable()

export const createDependencySchema = z.object({
  /** Die Aufgabe, auf die gewartet wird. */
  blockedByTaskId: z.string(),
  /** Wartezeit nach dieser Aufgabe; `null` oder ohne Angabe keine. */
  waitMinutes: waitMinutesSchema.optional(),
})
export type CreateDependencyRequest = z.infer<typeof createDependencySchema>

export const updateDependencySchema = z.object({ waitMinutes: waitMinutesSchema })
export type UpdateDependencyRequest = z.infer<typeof updateDependencySchema>

// ── Filter ───────────────────────────────────────────────────────────────────

/**
 * Filter für Listen- und Board-Ansicht.
 *
 * Bewusst flach und ohne Verschachtelung: es gibt keine gespeicherten
 * Ansichten, also muss der Filter aus der Adresszeile lesbar bleiben.
 */
/** Sortierungen der Aufgabenliste; `manual` ist die eigene Reihenfolge. */
export const TASK_SORTS = ['manual', 'dueDate', 'title', 'createdAt', 'updatedAt'] as const
export type TaskSort = (typeof TASK_SORTS)[number]

export const taskFilterSchema = z.object({
  statusIds: z.array(z.string()).optional(),
  statusCategories: z.array(z.enum(STATUS_CATEGORIES)).optional(),
  tagIds: z.array(z.string()).optional(),
  assigneeUserIds: z.array(z.string()).optional(),
  /** Volltext über Titel, Beschreibung und Kommentare. */
  query: z.string().trim().max(200).optional(),
  dueFrom: isoDateTime.optional(),
  dueTo: isoDateTime.optional(),
  /** Erledigte sind standardmässig ausgeblendet. */
  includeCompleted: z.boolean().optional(),
  onlyOverdue: z.boolean().optional(),
  /** Nur Aufgaben ohne Elternaufgabe. */
  topLevelOnly: z.boolean().optional(),
  /**
   * Für «Zu planen», statt `topLevelOnly`: Aufgaben der obersten Ebene, bei
   * einem Ablauf mit offenen Schritten stattdessen dessen bereite Schritte
   * (weder blockierte noch solche mit laufender Wartezeit).
   */
  forPlanning: z.boolean().optional(),
  /**
   * Nur Aufgaben ohne jedes Datum — die sich in keinen Kalender einordnen
   * lassen. Der Aufgaben-Kalender zeigt sie in einem eigenen Bereich.
   */
  onlyUndated: z.boolean().optional(),
  /** Aufgaben an diesem Ort: als möglicher Ort oder als Gang-Ort. */
  placeId: z.string().optional(),
  /**
   * `manual` = eigene Reihenfolge (Standard). Alte Adressen mit «Nach
   * Priorität» liest schon das Gerät als `manual` (`normalizeTaskSort`).
   */
  sort: z.enum(TASK_SORTS).optional(),
  direction: z.enum(['asc', 'desc']).optional(),
  limit: z.number().int().min(1).max(200).optional(),
  cursor: z.string().optional(),
})
export type TaskFilter = z.infer<typeof taskFilterSchema>

export const taskPageSchema = z.object({
  items: z.array(taskSchema),
  nextCursor: z.string().nullable(),
  total: z.number(),
})
export type TaskPageDto = z.infer<typeof taskPageSchema>

/**
 * Der Ladenmodus mit dem Abschnitt «Aufgaben hier» (Entwurf Orte, 6.1).
 *
 * Hier und nicht in `procurement.ts`: jene Datei darf `tasks.ts` nicht
 * importieren (Ringbezug).
 */
export const shopModeSchema = shopModeBaseSchema.extend({
  /**
   * Offene Aufgaben (oberste Ebene und Unteraufgaben) mit diesem Ort als
   * möglichem Ort, dazu ungeplante Gänge hierhin; ohne den aktuellen Gang. In
   * eigener Reihenfolge.
   */
  tasks: z.array(taskSchema),
})
export type ShopModeDto = z.infer<typeof shopModeSchema>
