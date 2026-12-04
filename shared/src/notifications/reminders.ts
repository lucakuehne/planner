import { deadlineDayStart } from '../tasks/dates.js'
import { APP_TIMEZONE } from '../time/timezone.js'
import {
  addCalendarOffset,
  resolveWallClock,
  startOfWallDay,
  wallClockOf,
  withWallTime,
} from '../time/wall-clock.js'

/**
 * Erinnerungen — wann sie fällig sind, rein und ohne Datenbank.
 *
 * **Eine Vorlaufzeit ist eine Aussage über die Wanduhr.** „1 Tag vorher" vor
 * einem Termin am Montag um 14:00 heisst Sonntag 14:00, auch wenn dazwischen
 * die Uhr umgestellt wird. Ganze Tage werden deshalb als Kalendertage
 * gerechnet, der Rest als echte Minuten — „1 Stunde vorher" bleibt eine
 * Stunde, auch in der Umstellungsnacht.
 *
 * Ganztägige Termine und Deadlines haben keine Uhrzeit. Ihr Bezugspunkt ist
 * der Morgen des Tages ({@link REMINDER_DAY_TIME}): „am Tag" erinnert um 9:00,
 * „1 Tag vorher" am Vortag um 9:00 — nicht um Mitternacht.
 */

/** Die Uhrzeit, an der ganztägige Termine und Deadlines erinnern. */
export const REMINDER_DAY_TIME = { hour: 9, minute: 0, second: 0 } as const

/** Höchstens 30 Tage vorher — eine Erinnerung ein Jahr im Voraus ist keine. */
export const MAX_REMINDER_OFFSET_MINUTES = 30 * 24 * 60

/** Höchstens so viele Erinnerungen je Termin. */
export const MAX_REMINDERS_PER_EVENT = 10

const DAY_MINUTES = 24 * 60

/** Der Bezugspunkt eines Termins: sein Beginn — oder bei ganztägigen der Morgen des ersten Tages. */
export function eventReminderAnchor(
  event: { startsAt: Date; isAllDay: boolean },
  zone: string = APP_TIMEZONE,
): Date {
  if (!event.isAllDay) return event.startsAt
  const day = startOfWallDay(wallClockOf(event.startsAt, zone))
  return resolveWallClock(withWallTime(day, REMINDER_DAY_TIME), zone)
}

/**
 * Der Bezugspunkt einer Aufgabe: der Morgen des Tages, den die Deadline meint.
 *
 * Gespeichert ist die exklusive Grenze (Folgetag 00:00); gemeint ist der Tag
 * davor. „Am Tag der Deadline" erinnert also an diesem Tag um 9:00.
 */
export function taskReminderAnchor(latestEndAt: Date, zone: string = APP_TIMEZONE): Date {
  const day = deadlineDayStart(latestEndAt, zone)!
  return resolveWallClock(withWallTime(wallClockOf(day, zone), REMINDER_DAY_TIME), zone)
}

/**
 * Wann eine Erinnerung fällig ist.
 *
 * Ganze Tage der Vorlaufzeit auf der Wanduhr, der Rest in echten Minuten.
 */
export function reminderFireAt(
  anchor: Date,
  offsetMinutes: number,
  zone: string = APP_TIMEZONE,
): Date {
  const days = Math.floor(offsetMinutes / DAY_MINUTES)
  const rest = offsetMinutes - days * DAY_MINUTES
  const shifted =
    days === 0
      ? anchor
      : resolveWallClock(addCalendarOffset(wallClockOf(anchor, zone), -days, 'DAY'), zone)
  return new Date(shifted.getTime() - rest * 60_000)
}

/** Die Auswahl im Dialog — je nachdem, ob es eine Uhrzeit gibt. */
export const REMINDER_PRESETS = {
  /** Termine mit Uhrzeit. */
  TIMED: [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080],
  /** Ganztägige Termine und Deadlines — Bezug ist 9:00 am Tag. */
  DAY: [0, 1440, 2880, 4320, 10080],
} as const

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/**
 * Die Vorlaufzeit als Satzteil.
 *
 * `TIMED`: „15 Minuten vorher", „1 Tag vorher", „zu Beginn".
 * `DAY`: „am Tag um 9:00", „2 Tage vorher um 9:00".
 */
export function describeReminderOffset(offsetMinutes: number, kind: 'TIMED' | 'DAY'): string {
  const days = Math.floor(offsetMinutes / DAY_MINUTES)
  const rest = offsetMinutes - days * DAY_MINUTES
  const um = `um ${REMINDER_DAY_TIME.hour}:${String(REMINDER_DAY_TIME.minute).padStart(2, '0')}`

  if (offsetMinutes === 0) return kind === 'DAY' ? `am Tag ${um}` : 'zu Beginn'

  const teile: string[] = []
  if (days > 0) {
    teile.push(days % 7 === 0 ? plural(days / 7, 'Woche', 'Wochen') : plural(days, 'Tag', 'Tage'))
  }
  const hours = Math.floor(rest / 60)
  const minutes = rest % 60
  if (hours > 0) teile.push(plural(hours, 'Stunde', 'Stunden'))
  if (minutes > 0) teile.push(plural(minutes, 'Minute', 'Minuten'))

  const text = teile.join(' ')
  return kind === 'DAY' && rest === 0 ? `${text} vorher ${um}` : `${text} vorher`
}

/**
 * Wann etwas ist — für den Text einer Erinnerung.
 *
 * Relativ, wo es hilft („heute um 14:00", „morgen"), sonst mit Wochentag und
 * Datum. Gemessen am Kalendertag in der Zone, nicht an 24 Stunden: um 23:50
 * ist ein Termin um 00:10 „morgen".
 */
export function describeReminderWhen(
  at: { startsAt: Date; isAllDay: boolean },
  now: Date,
  zone: string = APP_TIMEZONE,
): string {
  const heute = startOfWallDay(wallClockOf(now, zone))
  const tag = startOfWallDay(wallClockOf(at.startsAt, zone))
  const diff = Math.round(
    (Date.UTC(tag.year, tag.month - 1, tag.day) -
      Date.UTC(heute.year, heute.month - 1, heute.day)) /
      86_400_000,
  )
  const datum =
    diff === 0
      ? 'heute'
      : diff === 1
        ? 'morgen'
        : diff === 2
          ? 'übermorgen'
          : `am ${new Intl.DateTimeFormat('de-CH', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              timeZone: zone,
            }).format(at.startsAt)}`
  if (at.isAllDay) return `${datum} (ganztägig)`
  const zeit = new Intl.DateTimeFormat('de-CH', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: zone,
  }).format(at.startsAt)
  return `${datum} um ${zeit}`
}

/** Der Tag einer Deadline — für den Text einer Aufgaben-Erinnerung. */
export function describeDeadlineWhen(
  latestEndAt: Date,
  now: Date,
  zone: string = APP_TIMEZONE,
): string {
  const day = deadlineDayStart(latestEndAt, zone)!
  return `Deadline ${describeReminderWhen({ startsAt: day, isAllDay: true }, now, zone).replace(' (ganztägig)', '')}`
}
