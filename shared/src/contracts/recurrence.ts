import { z } from 'zod'
import { RECURRENCE_MODES, SERIES_EDIT_SCOPES } from '../constants.js'
import { CALENDAR_UNITS } from '../time/wall-clock.js'
import { RECURRENCE_FREQUENCIES, RRULE_WEEKDAYS } from '../recurrence/rule.js'

/**
 * Die Verträge der Wiederholung.
 *
 * Der Wiederholungs-Editor schickt **keinen Regeltext**, sondern seine Teile.
 * Ein Textfeld für RRULE wäre eine Einladung, Angaben einzutippen, die die
 * Anwendung nicht berechnen kann — und die Fehlermeldung käme erst vom Server.
 * So kann der Editor gar nicht erst anbieten, was nicht expandiert werden kann.
 */

export const recurrenceModeSchema = z.enum(RECURRENCE_MODES)
export const seriesEditScopeSchema = z.enum(SERIES_EDIT_SCOPES)
export const calendarUnitSchema = z.enum(CALENDAR_UNITS)

export const rruleWeekdaySchema = z.enum(RRULE_WEEKDAYS)

export const recurrenceByDaySchema = z.object({
  weekday: rruleWeekdaySchema,
  /**
   * `null` = jeder solche Wochentag. `-1` = der letzte im Monat.
   *
   * Der Zähler ersetzt `BYSETPOS`, das ausdrücklich nicht unterstützt wird:
   * „der letzte Freitag im Monat" geht damit trotzdem.
   */
  nth: z.number().int().min(-1).max(4).nullable(),
})

export const recurrenceRuleSchema = z.object({
  freq: z.enum(RECURRENCE_FREQUENCIES),
  interval: z.number().int().min(1).max(999),
  byDay: z.array(recurrenceByDaySchema).max(7),
  byMonthDay: z
    .array(
      z
        .number()
        .int()
        .min(-31)
        .max(31)
        .refine((v) => v !== 0, 'Der 0. eines Monats existiert nicht.'),
    )
    .max(31),
  byMonth: z.array(z.number().int().min(1).max(12)).max(12),
})
export type RecurrenceRuleDto = z.infer<typeof recurrenceRuleSchema>

/** Obergrenze für „endet nach N Terminen" — hält die Expansion endlich. */
export const MAX_SERIES_OCCURRENCES = 1000

/**
 * Wie eine Serie endet.
 *
 * Gespeichert wird daraus ein einziger Zeitpunkt (`ends_at`). Die Form hier
 * ist die Eingabe, nicht die Speicherung: „nach 12 Terminen" wird beim
 * Speichern in den Zeitpunkt umgerechnet, an dem der zwölfte vorbei ist.
 */
export const recurrenceEndSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('NEVER') }),
  z.object({
    kind: z.literal('UNTIL'),
    /** Der letzte Tag, **inklusiv**. */
    lastDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Erwartet wird ein Datum im Format JJJJ-MM-TT.'),
  }),
  z.object({
    kind: z.literal('COUNT'),
    count: z.number().int().min(1).max(MAX_SERIES_OCCURRENCES),
  }),
])
export type RecurrenceEndDto = z.infer<typeof recurrenceEndSchema>

export const calendarOffsetSchema = z.object({
  count: z.number().int().min(1).max(365),
  unit: calendarUnitSchema,
})
export type CalendarOffsetDto = z.infer<typeof calendarOffsetSchema>

/** Was der Wiederholungs-Editor an einen Termin schickt. */
export const recurrenceInputSchema = z.object({
  rule: recurrenceRuleSchema,
  end: recurrenceEndSchema,
  /** Vorgabe: die Anwendungszeitzone. */
  timezone: z.string().optional(),
})
export type RecurrenceInputDto = z.infer<typeof recurrenceInputSchema>

/**
 * Was ein Termin über seine Serie mitbringt — ohne Nachladen.
 *
 * Der Klartext kommt vom Server, weil ihn dieselbe Funktion erzeugt, die die
 * Regel auch auswertet. Zwei Auslegungen derselben Regel — eine zum Anzeigen,
 * eine zum Rechnen — wären genau die Abweichung, die man erst Monate später
 * bemerkt.
 */
export const recurrenceInfoSchema = z.object({
  seriesId: z.string(),
  mode: recurrenceModeSchema,
  rule: recurrenceRuleSchema.nullable(),
  end: recurrenceEndSchema,
  afterCompletion: calendarOffsetSchema.nullable(),
  timezone: z.string(),
  /** Deutscher Klartext des Regelteils, ohne Datum. */
  text: z.string(),
})
export type RecurrenceInfoDto = z.infer<typeof recurrenceInfoSchema>

/** „X nach Erledigung" an einer Aufgabe. */
export const afterCompletionInputSchema = z.object({
  offset: calendarOffsetSchema,
  /**
   * Wie viele Kalendertage der Nachfolger Zeit bekommt. `null` = keine
   * Deadline.
   */
  dueOffsetDays: z.number().int().min(0).max(3650).nullable(),
})
export type AfterCompletionInputDto = z.infer<typeof afterCompletionInputSchema>
