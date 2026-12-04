import { DICTATION_MAX_AGE_DAYS, DICTATION_MAX_FUTURE_MINUTES } from '../contracts/dictation.js'

/**
 * Tageslimit und Diktat-Zeitpunkt: rein, ohne Uhr (`now` kommt von aussen).
 */

/**
 * Nach dem Muster von `isThrottled`: erreicht ist erreicht. Die Zählung
 * liefert der Aufrufer; hier wird nur entschieden. Limit 0 sperrt jedes
 * Aufteilen.
 */
export function isOverDailyLimit(countToday: number, limit: number): boolean {
  return countToday >= limit
}

/**
 * Der Zeitpunkt, mit dem ein Diktat gerechnet wird («morgen» ab hier).
 *
 * Die Gerätezeit gilt, damit ein im Funkloch diktierter Text sein «morgen»
 * behält. Liegt sie mehr als 5 Minuten in der Zukunft oder mehr als 7 Tage
 * zurück (falsch gestellte Uhr), gilt `now`. Ungültige Zeitpunkte ebenso.
 */
export function effectiveDictatedAt(requested: Date, now: Date): Date {
  const at = requested.getTime()
  if (Number.isNaN(at)) return now
  const latest = now.getTime() + DICTATION_MAX_FUTURE_MINUTES * 60_000
  const earliest = now.getTime() - DICTATION_MAX_AGE_DAYS * 86_400_000
  if (at > latest || at < earliest) return now
  return requested
}
