import { addLocalDays, APP_TIMEZONE, startOfLocalDayOfInstant } from '../time/timezone.js'

/**
 * Die vier Datumsfelder einer Aufgabe.
 *
 * Sie sind **Randbedingungen der Planung, keine Zeitpunkte** — deshalb werden
 * sie auf lokale Mitternacht normalisiert gespeichert, und `latestEndAt` ist
 * eine *exklusive* Grenze (Beginn des Folgetages), nicht 23:59:59.
 */
export interface TaskDateFields {
  /** Frühestens beginnen. */
  earliestStartAt: Date | null
  /** Spätestens beginnen — bildet externe Zwänge ab, nicht bloss eine Rechnung. */
  latestStartAt: Date | null
  /** Spätestens abschliessen (Deadline), exklusive Grenze. */
  latestEndAt: Date | null
  /** Voraussichtliche Dauer in Minuten. */
  estimatedDurationMinutes: number | null
}

export type TaskDateViolationCode =
  | 'EARLIEST_START_AFTER_LATEST_START'
  | 'EARLIEST_START_AFTER_LATEST_END'
  | 'LATEST_START_AFTER_LATEST_END'
  | 'ESTIMATED_DURATION_NOT_POSITIVE'
  | 'ESTIMATED_DURATION_TOO_LARGE'

export interface TaskDateViolation {
  code: TaskDateViolationCode
  field: keyof TaskDateFields
  message: string
}

/** Obergrenze der Schätzung: 100 Tage. Fängt Tippfehler wie 9000 ab. */
export const MAX_ESTIMATED_DURATION_MINUTES = 100 * 24 * 60

/**
 * Prüft ausschliesslich **Ordnungsrelationen** der vier Felder.
 *
 * Bewusst NICHT geprüft wird, ob die Deadline mit der geschätzten Dauer noch
 * erreichbar ist. Eine solche Machbarkeitsampel wurde ausdrücklich abgelehnt,
 * und sie darf hier nicht durch die Hintertür entstehen.
 */
export function validateTaskDates(fields: TaskDateFields): TaskDateViolation[] {
  const { earliestStartAt, latestStartAt, latestEndAt, estimatedDurationMinutes } = fields
  const violations: TaskDateViolation[] = []

  if (earliestStartAt && latestStartAt && earliestStartAt > latestStartAt) {
    violations.push({
      code: 'EARLIEST_START_AFTER_LATEST_START',
      field: 'earliestStartAt',
      message: '„Frühestens beginnen“ liegt nach „spätestens beginnen“.',
    })
  }

  if (earliestStartAt && latestEndAt && earliestStartAt > latestEndAt) {
    violations.push({
      code: 'EARLIEST_START_AFTER_LATEST_END',
      field: 'earliestStartAt',
      message: '„Frühestens beginnen“ liegt nach „spätestens abschliessen“.',
    })
  }

  if (latestStartAt && latestEndAt && latestStartAt > latestEndAt) {
    violations.push({
      code: 'LATEST_START_AFTER_LATEST_END',
      field: 'latestStartAt',
      message: '„Spätestens beginnen“ liegt nach „spätestens abschliessen“.',
    })
  }

  if (estimatedDurationMinutes !== null) {
    if (!Number.isInteger(estimatedDurationMinutes) || estimatedDurationMinutes <= 0) {
      violations.push({
        code: 'ESTIMATED_DURATION_NOT_POSITIVE',
        field: 'estimatedDurationMinutes',
        message: 'Die voraussichtliche Dauer muss eine positive Anzahl Minuten sein.',
      })
    } else if (estimatedDurationMinutes > MAX_ESTIMATED_DURATION_MINUTES) {
      violations.push({
        code: 'ESTIMATED_DURATION_TOO_LARGE',
        field: 'estimatedDurationMinutes',
        message: 'Die voraussichtliche Dauer ist unrealistisch gross.',
      })
    }
  }

  return violations
}

/**
 * Vorschlagswert für „spätestens beginnen“: Deadline minus geschätzte Dauer.
 *
 * Rein eine Vorbelegung des Formularfelds. Der Wert wird nie automatisch
 * gespeichert und nie zur Validierung herangezogen - `latestStartAt` bleibt
 * eigenständig, weil es externe Fristen abbilden kann.
 */
export function suggestLatestStart(
  fields: Pick<TaskDateFields, 'latestEndAt' | 'estimatedDurationMinutes'>,
): Date | null {
  const { latestEndAt, estimatedDurationMinutes } = fields
  if (!latestEndAt || !estimatedDurationMinutes || estimatedDurationMinutes <= 0) return null

  // Reine Minutenarithmetik, ohne Zone: eine Dauer ist echte Zeit und kein
  // Kalenderversatz. Die Zeitumstellung verlängert keine Aufgabe.
  return new Date(latestEndAt.getTime() - estimatedDurationMinutes * 60_000)
}

/**
 * Normalisiert ein vom Benutzer gewähltes Datum auf die Speicherform.
 *
 * `latestEndAt` wird zur exklusiven Grenze (Folgetag 00:00 Ortszeit), alle
 * anderen Felder auf lokale Mitternacht des gewählten Tages.
 */
export function normalizeTaskDate(
  date: Date,
  kind: 'inclusive' | 'exclusive-end',
  zone: string = APP_TIMEZONE,
): Date {
  const day = startOfLocalDayOfInstant(date, zone)
  return kind === 'exclusive-end' ? addLocalDays(day, 1, zone) : day
}

/**
 * Der Beginn des Tages, den eine gespeicherte Deadline meint.
 *
 * `latestEndAt` ist die exklusive Grenze (Folgetag 00:00); gemeint ist der
 * Tag davor. Regeln sehen diesen Tag als `trigger_date` — sonst rechnete
 * „Deadline übernehmen" bei jeder Ausführung einen Tag weiter.
 */
export function deadlineDayStart(
  latestEndAt: Date | null,
  zone: string = APP_TIMEZONE,
): Date | null {
  if (!latestEndAt) return null
  return startOfLocalDayOfInstant(new Date(latestEndAt.getTime() - 1), zone)
}

/** Ist die Aufgabe überfällig? Rein zeitlicher Vergleich, ohne Bewertung. */
export function isOverdue(latestEndAt: Date | null, now: Date): boolean {
  return latestEndAt !== null && latestEndAt.getTime() <= now.getTime()
}
