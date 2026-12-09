import { DateTime, IANAZone } from 'luxon'

/**
 * Feste Anwendungszeitzone.
 *
 * Alle Zeitstempel liegen in der Datenbank als UTC (timestamptz). Die
 * Umrechnung passiert ausschliesslich hier und an der UI-Grenze — nie
 * verteilt im Fachcode.
 */
export const APP_TIMEZONE = 'Europe/Zurich'

export const APP_ZONE = new IANAZone(APP_TIMEZONE)

/** Erster Wochentag: Montag (ISO). */
export const WEEK_START_ISO_WEEKDAY = 1

/** Ein Kalendertag als reines Datum, ohne Zeit- und Zonenanteil: `YYYY-MM-DD`. */
export type PlainDate = string

const PLAIN_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export function isPlainDate(value: unknown): value is PlainDate {
  return typeof value === 'string' && PLAIN_DATE_PATTERN.test(value)
}

export function assertPlainDate(value: unknown, label = 'Datum'): PlainDate {
  if (!isPlainDate(value)) {
    throw new TypeError(`${label} muss im Format YYYY-MM-DD vorliegen, erhalten: ${String(value)}`)
  }
  return value
}

/** Wandelt einen UTC-Zeitpunkt in die Ortszeit der Anwendung. */
export function toLocal(instant: Date, zone: string = APP_TIMEZONE): DateTime {
  return DateTime.fromJSDate(instant, { zone })
}

/** Der Kalendertag, auf den ein Zeitpunkt in Ortszeit fällt. */
export function localDateOf(instant: Date, zone: string = APP_TIMEZONE): PlainDate {
  return toLocal(instant, zone).toISODate() as PlainDate
}

/**
 * Beginn eines Kalendertages als UTC-Zeitpunkt.
 *
 * Nutzt Luxons Zonenauflösung, damit der Umstellungstag korrekt behandelt wird:
 * existiert 00:00 lokal nicht, liefert Luxon den nächstgültigen Zeitpunkt.
 */
export function startOfLocalDay(date: PlainDate, zone: string = APP_TIMEZONE): Date {
  return DateTime.fromISO(assertPlainDate(date), { zone }).startOf('day').toJSDate()
}

/**
 * Ende eines Kalendertages als **exklusive** Grenze (= Beginn des Folgetages).
 *
 * Bewusst exklusiv und nicht 23:59:59 — an Zeitumstellungstagen und Monatsgrenzen
 * laufen Vergleiche mit einer Sekunde Rest sonst um genau diese Sekunde daneben.
 */
export function endOfLocalDayExclusive(date: PlainDate, zone: string = APP_TIMEZONE): Date {
  return DateTime.fromISO(assertPlainDate(date), { zone })
    .startOf('day')
    .plus({ days: 1 })
    .toJSDate()
}

/**
 * Der Kalendertag nach `date` — «Morgen» der Ansicht «Aktuell».
 *
 * Bewusst über die Tagesgrenze statt über «+24 Stunden»: der Folgetag ist der
 * Tag, auf den das exklusive Ende von `date` fällt. Am Umstellungssonntag
 * (23 bzw. 25 Stunden), am Monats- und am Jahresende stimmt das von selbst.
 */
export function nextLocalDate(date: PlainDate, zone: string = APP_TIMEZONE): PlainDate {
  return localDateOf(endOfLocalDayExclusive(date, zone), zone)
}

/**
 * Beginn des Kalendertages, auf den ein **Zeitpunkt** in Ortszeit fällt.
 *
 * Das Gegenstück zu `startOfLocalDay`, das von einem reinen Datum ausgeht.
 * Beide hier, damit Zeitzonenarithmetik nirgends sonst entsteht.
 */
export function startOfLocalDayOfInstant(instant: Date, zone: string = APP_TIMEZONE): Date {
  return DateTime.fromJSDate(instant, { zone }).startOf('day').toJSDate()
}

/**
 * Kalendertage addieren — über die Zeitumstellung hinweg dieselbe Uhrzeit.
 *
 * Nicht dasselbe wie „24 Stunden addieren": am Umstellungssonntag wären das
 * 23 oder 25 Stunden, und aus 09:00 würde 08:00 oder 10:00.
 */
export function addLocalDays(instant: Date, days: number, zone: string = APP_TIMEZONE): Date {
  return DateTime.fromJSDate(instant, { zone }).plus({ days }).toJSDate()
}

/** Länge eines Kalendertages in Minuten — an Umstellungstagen 1380 bzw. 1500. */
export function localDayLengthMinutes(date: PlainDate, zone: string = APP_TIMEZONE): number {
  const start = startOfLocalDay(date, zone).getTime()
  const end = endOfLocalDayExclusive(date, zone).getTime()
  return Math.round((end - start) / 60_000)
}

/** ISO-Wochentag (1 = Montag) eines Kalendertages. */
export function isoWeekdayOf(date: PlainDate, zone: string = APP_TIMEZONE): number {
  return DateTime.fromISO(assertPlainDate(date), { zone }).weekday
}

/** Aufsteigende Liste aller Kalendertage von `from` bis `to`, beide inklusiv. */
export function eachLocalDate(from: PlainDate, to: PlainDate): PlainDate[] {
  const start = DateTime.fromISO(assertPlainDate(from, 'von'), { zone: APP_TIMEZONE })
  const end = DateTime.fromISO(assertPlainDate(to, 'bis'), { zone: APP_TIMEZONE })
  if (end < start) return []

  const out: PlainDate[] = []
  for (let d = start; d <= end; d = d.plus({ days: 1 })) {
    out.push(d.toISODate() as PlainDate)
  }
  return out
}

/** Rundet einen Zeitpunkt auf das Kalenderraster (Standard 15 Minuten). */
export function snapToGrid(instant: Date, snapMinutes: number): Date {
  if (snapMinutes <= 0) throw new RangeError('snapMinutes muss positiv sein')
  const ms = snapMinutes * 60_000
  return new Date(Math.round(instant.getTime() / ms) * ms)
}
