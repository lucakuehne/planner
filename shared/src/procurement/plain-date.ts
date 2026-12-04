import type { IsoWeekday } from '../constants.js'
import type { PlainDate } from '../time/timezone.js'

/**
 * Rechnen mit reinen Kalenderdaten — intern für Besorgen & Sendungen.
 *
 * Ein `PlainDate` hat keine Uhrzeit und keine Zone; «drei Tage später» ist
 * hier reine Kalenderarithmetik. Deshalb über `Date.UTC` und ohne Luxon: UTC
 * kennt keine Zeitumstellung, und die Zeitzonenlogik der Anwendung bleibt in
 * `time/`, wo die Lint-Regel sie hält.
 */

function toUtc(date: PlainDate): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return Date.UTC(y, m - 1, d)
}

function fromUtc(ms: number): PlainDate {
  return new Date(ms).toISOString().slice(0, 10)
}

export function addPlainDays(date: PlainDate, days: number): PlainDate {
  return fromUtc(toUtc(date) + days * 86_400_000)
}

/** Ganze Tage von `from` bis `to` (negativ, wenn `to` davor liegt). */
export function plainDaysBetween(from: PlainDate, to: PlainDate): number {
  return Math.round((toUtc(to) - toUtc(from)) / 86_400_000)
}

/** ISO-Wochentag: 1 = Montag … 7 = Sonntag. */
export function plainWeekday(date: PlainDate): IsoWeekday {
  const js = new Date(toUtc(date)).getUTCDay()
  return (js === 0 ? 7 : js) as IsoWeekday
}

/** Der Montag der Woche, in der `date` liegt. */
export function mondayOf(date: PlainDate): PlainDate {
  return addPlainDays(date, 1 - plainWeekday(date))
}

/** Ein gültiges Kalenderdatum oder `null` («31.02.» gibt es nicht). */
export function plainDateOf(year: number, month: number, day: number): PlainDate | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1 || year > 9999) return null
  const ms = Date.UTC(year, month - 1, day)
  const back = new Date(ms)
  // Date.UTC rollt über («31.02.» wird zum 3. März) — daran erkennt man das Ungültige.
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1) return null
  if (back.getUTCDate() !== day) return null
  return fromUtc(ms)
}

export function timeOf(value: string | Date): number {
  return value instanceof Date ? value.getTime() : Date.parse(value)
}
