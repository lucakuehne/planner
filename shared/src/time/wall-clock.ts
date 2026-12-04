import { DateTime, IANAZone } from 'luxon'
import { APP_TIMEZONE, assertPlainDate, type PlainDate } from './timezone.js'

/**
 * Die Wanduhrzeit — und die Übersetzung zwischen ihr und echten Zeitpunkten.
 *
 * Eine Wiederholungsregel ist eine Aussage über die **Wanduhr**: „jeden Montag
 * 09:00" heisst 09:00 Ortszeit, nicht ein fester Abstand zu einem UTC-Punkt.
 * Über die Zeitumstellung hinweg ist derselbe Satz ein anderer UTC-Zeitpunkt.
 * Wer Wiederholungen auf Zeitstempeln rechnet, verschiebt jede Serie zweimal
 * im Jahr um eine Stunde.
 *
 * Diese Datei ist die einzige Übersetzung zwischen beiden Welten — und sie
 * liegt in `time/`, weil dort die Zeitzonenlogik der Anwendung wohnt und
 * Luxon nur dort erlaubt ist.
 */

/** Das, was auf der Uhr steht — ohne Zone und damit ohne Zeitpunkt. */
export interface WallClock {
  year: number
  /** 1 = Januar. */
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

/**
 * Eine Länge nach RFC 5545: **Tage nominal, Zeit exakt.**
 *
 * Zwei Tage bleiben zwei Tage, auch wenn einer davon 23 Stunden hat — ein
 * mehrtägiger Termin endet sonst nach der Umstellung eine Stunde früher auf
 * der Uhr. Der Anteil unterhalb eines Tages dagegen ist echte Zeit: ein Termin
 * über die Umstellungsnacht dauert wirklich eine Stunde weniger.
 */
export interface NominalDuration {
  days: number
  hours: number
  minutes: number
  seconds: number
}

export function wallClockOf(instant: Date, zone: string = APP_TIMEZONE): WallClock {
  const local = DateTime.fromJSDate(instant, { zone })
  return {
    year: local.year,
    month: local.month,
    day: local.day,
    hour: local.hour,
    minute: local.minute,
    second: local.second,
  }
}

/**
 * Wanduhrzeit → Zeitpunkt.
 *
 * Die beiden Sonderfälle der Zeitumstellung werden so aufgelöst, wie es der
 * Plan verlangt: eine **nicht existierende** Ortszeit (02:30 am Frühjahrs-
 * sonntag) rutscht vorwärts auf 03:30, eine **doppelte** (im Herbst) fällt auf
 * das erste Vorkommen. Beides ist Luxons Verhalten; es steht hier festgehalten,
 * weil die Serien davon abhängen.
 */
export function resolveWallClock(wall: WallClock, zone: string = APP_TIMEZONE): Date {
  /*
   * Nicht Luxons `fromObject` allein: bei einer doppelten Ortszeit rät es den
   * Versatz aus dem **heutigen** Datum. Im Sommer gerechnet wird 02:30 am
   * Umstellungssonntag zum ersten Vorkommen, im Winter gerechnet zum zweiten
   * — derselbe Zeitschlitz wäre zweimal ein anderer, eine Zeitregel feuerte
   * doppelt, und eine Serieninstanz wechselte ihren Schlüssel.
   *
   * Deshalb ausdrücklich: beide Versätze um den Tag herum probieren, die
   * gültigen Zeitpunkte nehmen, den früheren wählen. Gibt es keinen (die
   * Uhrzeit fällt in die Lücke), gilt der Versatz davor — 02:30 wird so zu
   * 03:30, wie Luxon es auch täte.
   */
  const iana = IANAZone.create(zone)
  if (!iana.isValid) return DateTime.fromObject({ ...wall, millisecond: 0 }, { zone }).toJSDate()

  const naive = toFloatingUtc(wall).getTime()
  const before = iana.offset(naive - 86_400_000)
  const after = iana.offset(naive + 86_400_000)
  const valid = [...new Set([before, after])]
    .map((offset) => naive - offset * 60_000)
    .filter((instant) => {
      const back = wallClockOf(new Date(instant), zone)
      return (
        back.year === wall.year &&
        back.month === wall.month &&
        back.day === wall.day &&
        back.hour === wall.hour &&
        back.minute === wall.minute &&
        back.second === wall.second
      )
    })
  if (valid.length > 0) return new Date(Math.min(...valid))
  return new Date(naive - before * 60_000)
}

/**
 * Dieselbe Wanduhrzeit, als UTC verkleidet.
 *
 * Der Träger für die Regelauswertung: in dieser Verkleidung zählt eine
 * RRULE-Bibliothek Wochentage und Monatstage richtig ab, ohne je eine
 * Zeitzone zu sehen.
 */
export function toFloatingUtc(wall: WallClock): Date {
  return new Date(
    Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second),
  )
}

export function fromFloatingUtc(floating: Date): WallClock {
  return {
    year: floating.getUTCFullYear(),
    month: floating.getUTCMonth() + 1,
    day: floating.getUTCDate(),
    hour: floating.getUTCHours(),
    minute: floating.getUTCMinutes(),
    second: floating.getUTCSeconds(),
  }
}

/** Kalendertage, Wochen, Monate oder Jahre — die Einheiten von „X nach Erledigung". */
export const CALENDAR_UNITS = ['DAY', 'WEEK', 'MONTH', 'YEAR'] as const

export type CalendarUnit = (typeof CALENDAR_UNITS)[number]

/**
 * Kalenderversatz auf der Wanduhr.
 *
 * „In drei Monaten" ab dem 31. Januar ist der 30. April und nicht der 3. Mai —
 * Luxon kappt auf den letzten Tag des Zielmonats. „In 14 Tagen" über die
 * Zeitumstellung hinweg behält die Uhrzeit. Beides bekäme man mit Minuten
 * nicht hin.
 */
export function addCalendarOffset(wall: WallClock, count: number, unit: CalendarUnit): WallClock {
  const base = DateTime.fromObject({ ...wall, millisecond: 0 }, { zone: 'utc' })
  const moved =
    unit === 'DAY'
      ? base.plus({ days: count })
      : unit === 'WEEK'
        ? base.plus({ weeks: count })
        : unit === 'MONTH'
          ? base.plus({ months: count })
          : base.plus({ years: count })
  return fromFloatingUtc(moved.toJSDate())
}

/** Die Länge zwischen zwei Zeitpunkten, nominal gelesen. */
export function nominalDurationBetween(
  start: Date,
  end: Date,
  zone: string = APP_TIMEZONE,
): NominalDuration {
  const from = DateTime.fromJSDate(start, { zone })
  const to = DateTime.fromJSDate(end, { zone })
  const diff = to.diff(from, ['days', 'hours', 'minutes', 'seconds']).toObject()
  return {
    days: diff.days ?? 0,
    hours: diff.hours ?? 0,
    minutes: diff.minutes ?? 0,
    seconds: Math.round(diff.seconds ?? 0),
  }
}

/** Dieselbe Länge auf einen anderen Zeitpunkt angewandt. */
export function addNominalDuration(
  instant: Date,
  duration: NominalDuration,
  zone: string = APP_TIMEZONE,
): Date {
  return DateTime.fromJSDate(instant, { zone }).plus(duration).toJSDate()
}

/** Die Länge in ganzen Minuten — für Fensterränder, wo nur die Grössenordnung zählt. */
export function nominalDurationMinutes(duration: NominalDuration): number {
  return Math.ceil(
    duration.days * 24 * 60 + duration.hours * 60 + duration.minutes + duration.seconds / 60,
  )
}

export function compareWallClock(a: WallClock, b: WallClock): number {
  return toFloatingUtc(a).getTime() - toFloatingUtc(b).getTime()
}

/** Nur der Kalendertag — für Vergleiche und Anzeige. */
export function wallClockDate(wall: WallClock): PlainDate {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return assertPlainDate(
    `${String(wall.year).padStart(4, '0')}-${pad(wall.month)}-${pad(wall.day)}`,
  )
}

/** Uhrzeit ersetzen, Datum behalten — trägt die Verschiebung einer ganzen Serie. */
export function withWallTime(
  wall: WallClock,
  time: Pick<WallClock, 'hour' | 'minute' | 'second'>,
): WallClock {
  return { ...wall, hour: time.hour, minute: time.minute, second: time.second }
}

export function startOfWallDay(wall: WallClock): WallClock {
  return { ...wall, hour: 0, minute: 0, second: 0 }
}
