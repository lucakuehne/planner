import type { StatusCategory } from '../constants.js'
import { APP_TIMEZONE, toLocal } from '../time/timezone.js'
import { isOpen } from './status.js'

/**
 * Wartezeit nach einem Vorgänger (`docs/entwurf-mehrteilige-aufgaben.md`, 6.1
 * bis 6.3): «In den Trockner» ist 50 Minuten nach «Waschen» bereit.
 *
 * Gerechnet wird in UTC und in ganzen Minuten: 60 Minuten sind auch in der
 * Nacht der Zeitumstellung 60 Minuten, nur die Anzeige folgt der Ortszeit.
 * `readyAt` ist nie `earliestStartAt`: Das eine folgt aus dem Ablauf, das
 * andere plant der Mensch.
 */

/** Eine Woche. Steht auch im CHECK der Datenbank. */
export const MAX_WAIT_MINUTES = 10_080

const MINUTE_MS = 60_000

export interface ReadinessBlocker {
  statusCategory: StatusCategory
  completedAt: Date | null
  waitMinutes: number | null
}

/**
 * Ab wann eine Aufgabe bereit ist; `null`, wenn sie auf keine Uhr wartet: weil
 * noch ein Vorgänger offen ist (dann ist sie blockiert) oder keiner eine
 * Wartezeit hat. Gelöschte Vorgänger gibt der Aufrufer nicht mit; abgebrochene
 * sperren nicht und tragen nichts bei, denn was nicht stattfand, läuft nicht.
 *
 * Auf die volle Minute abgerundet: «ab 11:10» soll um 11:10:00 stimmen.
 */
export function readyAtOf(blockers: readonly ReadinessBlocker[]): Date | null {
  if (blockers.some((blocker) => isOpen(blocker.statusCategory))) return null
  let latest: number | null = null
  for (const { statusCategory, completedAt, waitMinutes } of blockers) {
    if (statusCategory !== 'DONE' || completedAt === null || !waitMinutes) continue
    const end = completedAt.getTime() + waitMinutes * MINUTE_MS
    if (latest === null || end > latest) latest = end
  }
  return latest === null ? null : new Date(Math.floor(latest / MINUTE_MS) * MINUTE_MS)
}

/** Läuft die Wartezeit noch? Um 11:10:00 ist «ab 11:10» vorbei. */
export function isWaiting(readyAt: Date | string | null, now: Date): boolean {
  return readyAt !== null && new Date(readyAt).getTime() > now.getTime()
}

/**
 * Gehört ein Schritt nach seiner Wartezeit zu diesem Tag? Ja, auch ohne Datum;
 * hat er einen eigenen späteren Tag, erst dort. Eine Regel für «Aktuell» und
 * das Briefing.
 */
export function isReadyOn(
  wait: { readyAt: string; plannedFor: string | null },
  now: Date,
  today: string,
): boolean {
  return !isWaiting(wait.readyAt, now) && (wait.plannedFor === null || wait.plannedFor <= today)
}

/**
 * «11:10», an einem anderen Tag «Fr. 25.12., 08:10». Ohne «ab», das setzt der
 * Aufrufer. Die einzige Stelle für dieses Format, auf dem Server wie im Gerät.
 */
export function describeReadyAt(
  readyAt: Date | string,
  now: Date,
  zone: string = APP_TIMEZONE,
): string {
  const at = toLocal(new Date(readyAt), zone)
  const time = at.toFormat('HH:mm')
  if (at.hasSame(toLocal(now, zone), 'day')) return time
  return `${WEEKDAYS[at.weekday - 1]}. ${at.toFormat('dd.MM.')}, ${time}`
}

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'] as const

/** «30 min», «1 h 30 min», «1 Tag», «3 Tage», «1 Tag 2 h». */
export function describeWait(minutes: number): string {
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const rest = minutes % 60
  const parts: string[] = []
  if (days > 0) parts.push(days === 1 ? '1 Tag' : `${days} Tage`)
  if (hours > 0) parts.push(`${hours} h`)
  if (rest > 0 || parts.length === 0) parts.push(`${rest} min`)
  return parts.join(' ')
}
