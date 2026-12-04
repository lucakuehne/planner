import {
  addCalendarOffset,
  resolveWallClock,
  startOfWallDay,
  wallClockOf,
  withWallTime,
  type WallClock,
} from '../time/wall-clock.js'
import { APP_TIMEZONE } from '../time/timezone.js'
import type { AutomationEntityType } from './fields.js'
import type { TriggerConfig } from './triggers.js'

/**
 * Wann ein zeitgesteuerter Auslöser feuert — rein, ohne Datenbank.
 *
 * **Der Zeitpunkt ist eine Aussage über die Wanduhr.** „Drei Tage vor der
 * Deadline um 08:00" heisst 08:00 Ortszeit, auch wenn dazwischen die Uhr
 * umgestellt wird. Deshalb rechnet diese Datei in Kalendertagen auf der
 * Wanduhr und übersetzt erst ganz am Ende in einen Zeitpunkt — über dieselben
 * Helfer wie die Serien. SQL-Intervalle auf `timestamptz` rechneten dort mit
 * 24 Stunden und lägen zweimal im Jahr eine Stunde daneben.
 *
 * Der Zeitpunkt ist zugleich der **Zeitschlitz** (`fire_slot`): dieselbe
 * Regel, dasselbe Objekt, derselbe Zeitpunkt — genau ein Lauf. Ändert sich
 * das Datum am Objekt, entsteht ein neuer Schlitz, und die Regel darf für
 * das neue Datum noch einmal feuern.
 */

export type TimeTriggerConfig = Extract<
  TriggerConfig,
  { type: 'DATE_REACHED' | 'BEFORE_DEADLINE' | 'EVENT_ENDED' }
>

export function isTimeTriggerConfig(config: TriggerConfig): config is TimeTriggerConfig {
  return (
    config.type === 'DATE_REACHED' ||
    config.type === 'BEFORE_DEADLINE' ||
    config.type === 'EVENT_ENDED'
  )
}

/** Das Datumsfeld, an dem der Auslöser hängt. */
export function anchorFieldOf(config: TimeTriggerConfig): string {
  switch (config.type) {
    case 'DATE_REACHED':
      return config.anchorField
    case 'BEFORE_DEADLINE':
      return 'latestEndAt'
    case 'EVENT_ENDED':
      return 'endsAt'
  }
}

/**
 * Ist dieser Wert eine **exklusive** Grenze?
 *
 * Die Deadline einer Aufgabe wird als Beginn des Folgetages gespeichert, das
 * Ende eines ganztägigen Termins ebenso. Der Tag, den der Mensch meint, ist
 * der Tag davor — „am Tag der Deadline" wäre sonst einen Tag zu spät.
 */
export function isExclusiveEnd(
  entityType: AutomationEntityType,
  field: string,
  fields: Readonly<Record<string, unknown>>,
): boolean {
  if (entityType === 'TASK') return field === 'latestEndAt'
  return field === 'endsAt' && fields.isAllDay === true
}

function asInstant(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null
  const instant = value instanceof Date ? value : new Date(String(value))
  return Number.isNaN(instant.getTime()) ? null : instant
}

function parseWallTime(value: string): Pick<WallClock, 'hour' | 'minute' | 'second'> {
  const [hour, minute] = value.split(':').map(Number)
  return { hour: hour ?? 0, minute: minute ?? 0, second: 0 }
}

/** Der Kalendertag, den ein gespeicherter Wert meint — als Tagesbeginn auf der Wanduhr. */
function meantDay(anchor: Date, exclusive: boolean, zone: string): WallClock {
  // Eine Millisekunde vor der exklusiven Grenze liegt der gemeinte Tag.
  const instant = exclusive ? new Date(anchor.getTime() - 1) : anchor
  return startOfWallDay(wallClockOf(instant, zone))
}

function dayOffsetOf(config: Exclude<TimeTriggerConfig, { type: 'EVENT_ENDED' }>): number {
  return config.type === 'BEFORE_DEADLINE' ? -config.days : config.offsetDays
}

/**
 * Der Zeitpunkt, zu dem der Auslöser für dieses Objekt feuert — `null`, wenn
 * das Ankerfeld leer ist (eine Aufgabe ohne Deadline hat kein „davor").
 *
 * Die zwei Sonderfälle der Zeitumstellung löst `resolveWallClock` auf: eine
 * Uhrzeit, die es im Frühling nicht gibt (02:30), rutscht auf 03:30; eine,
 * die es im Herbst zweimal gibt, fällt auf das erste Vorkommen. So gibt es an
 * jedem Tag **genau einen** Zeitpunkt — keine doppelte, keine ausgelassene
 * Auslösung.
 */
export function fireInstantOf(
  config: TimeTriggerConfig,
  entityType: AutomationEntityType,
  fields: Readonly<Record<string, unknown>>,
  zone: string = APP_TIMEZONE,
): Date | null {
  const field = anchorFieldOf(config)
  const anchor = asInstant(fields[field])
  if (!anchor) return null

  // Eine Dauer nach dem Ende ist echte Zeit: fünfzehn Minuten sind fünfzehn
  // Minuten, auch in der Umstellungsnacht.
  if (config.type === 'EVENT_ENDED') {
    return new Date(anchor.getTime() + config.graceMinutes * 60_000)
  }

  const day = meantDay(anchor, isExclusiveEnd(entityType, field, fields), zone)
  const fireDay = addCalendarOffset(day, dayOffsetOf(config), 'DAY')
  return resolveWallClock(withWallTime(fireDay, parseWallTime(config.atLocalTime)), zone)
}

/**
 * Welche Ankerwerte können in diesem Fenster feuern?
 *
 * Die Umkehrung von `fireInstantOf`, **grosszügig**: die Datenbank grenzt
 * damit nur vor, genau entschieden wird danach mit `fireInstantOf`. Ein Tag
 * Rand auf jeder Seite deckt die exklusive Grenze und die Tageskanten ab.
 */
export function anchorWindowFor(
  config: TimeTriggerConfig,
  window: { from: Date; to: Date },
  zone: string = APP_TIMEZONE,
): { from: Date; to: Date } {
  if (config.type === 'EVENT_ENDED') {
    const grace = config.graceMinutes * 60_000
    return {
      from: new Date(window.from.getTime() - grace),
      to: new Date(window.to.getTime() - grace),
    }
  }
  const offset = dayOffsetOf(config)
  const firstDay = addCalendarOffset(
    startOfWallDay(wallClockOf(window.from, zone)),
    -offset - 1,
    'DAY',
  )
  const lastDay = addCalendarOffset(
    startOfWallDay(wallClockOf(window.to, zone)),
    -offset + 2,
    'DAY',
  )
  return { from: resolveWallClock(firstDay, zone), to: resolveWallClock(lastDay, zone) }
}

/**
 * Berührt die Zeitumstellung diese Uhrzeit?
 *
 * Für den Hinweis im Regel-Builder: `gap` — an einem Tag im Jahr gibt es die
 * Uhrzeit nicht, die Regel feuert dann später; `overlap` — an einem Tag gibt
 * es sie zweimal, die Regel feuert beim ersten Mal. Geprüft wird das Jahr,
 * aus dem `reference` stammt.
 */
export function wallTimeDstNote(
  atLocalTime: string,
  reference: Date,
  zone: string = APP_TIMEZONE,
): { gap: boolean; overlap: boolean } {
  const time = parseWallTime(atLocalTime)
  const note = { gap: false, overlap: false }
  const year = wallClockOf(reference, zone).year
  let day: WallClock = { year, month: 1, day: 1, hour: 0, minute: 0, second: 0 }
  while (day.year === year) {
    const wall = withWallTime(day, time)
    const instant = resolveWallClock(wall, zone)
    const back = wallClockOf(instant, zone)
    if (back.hour !== time.hour || back.minute !== time.minute) note.gap = true
    const later = wallClockOf(new Date(instant.getTime() + 3_600_000), zone)
    if (later.day === wall.day && later.hour === time.hour && later.minute === time.minute) {
      note.overlap = true
    }
    day = addCalendarOffset(day, 1, 'DAY')
  }
  return note
}
