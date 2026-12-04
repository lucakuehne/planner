import { plainWeekday } from '../procurement/plain-date.js'
import { WEEKDAY_SHORT_DE } from '../procurement/plan.js'
import type { PlainDate } from '../time/timezone.js'

/**
 * Datumsanzeige der Prüfliste (`docs/spec-diktat.md`, 3.4.2).
 *
 * Rein und ohne Uhr: Das Jahr erscheint nur, wenn der Tag nicht im Jahr von
 * `today` liegt («Fr 15.01.2027»), sonst «Do 03.12.».
 */
export function formatDictationDay(date: PlainDate, today: PlainDate): string {
  const weekday = WEEKDAY_SHORT_DE[plainWeekday(date) - 1]
  const day = date.slice(8, 10)
  const month = date.slice(5, 7)
  const year = date.slice(0, 4)
  const sameYear = year === today.slice(0, 4)
  return `${weekday} ${day}.${month}.${sameYear ? '' : year}`
}
