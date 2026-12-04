import {
  addCalendarOffset,
  resolveWallClock,
  startOfWallDay,
  wallClockOf,
  type CalendarUnit,
} from '../time/wall-clock.js'

/**
 * „X nach Erledigung" — die eingebaute Wiederholung der Aufgabe.
 *
 * Bewusst **keine** Automatisierungsregel, und das aus zwei Gründen, die beide
 * im Plan stehen: sie muss auch dann funktionieren, wenn nie jemand eine Regel
 * anlegt, und sie darf nicht in die Kaskadenzählung der Engine fallen.
 *
 * Der Unterschied zum festen Rhythmus ist nicht bloss technisch: eine solche
 * Serie **kennt ihren nächsten Termin nicht**, bevor abgehakt wird. Genau das
 * verhindert den Stau überfälliger Instanzen — wer den Coiffeur drei Monate
 * schleifen lässt, findet danach einen Termin vor und nicht dreizehn.
 */

export interface AfterCompletionResult {
  /** Beginn der nächsten Instanz: lokale Mitternacht des Zieltages. */
  occurrenceStart: Date
  /** Deadline der nächsten Instanz als **exklusive** Grenze — oder `null`. */
  latestEndAt: Date | null
}

/**
 * Wann die nächste Instanz fällig wird.
 *
 * Gerechnet wird in **Kalendereinheiten** auf der Wanduhr, nicht in Minuten:
 * „in drei Monaten" ab dem 31. Januar ist der 30. April und nicht der 3. Mai,
 * und „in 14 Tagen" behält über die Zeitumstellung hinweg dieselbe Tageszeit.
 * Ein Minutenwert könnte weder das eine noch das andere.
 *
 * Der Bezugspunkt ist der **Abschlusstag**, nicht der ursprüngliche Termin.
 * Sonst wäre die nächste Instanz schon überfällig, kaum dass man die vorige
 * spät erledigt hat — und die Anwendung würde den Rückstand verwalten, statt
 * ihn zu beenden.
 */
export function nextAfterCompletion(
  completedAt: Date,
  offset: { count: number; unit: CalendarUnit },
  zone: string,
  dueOffsetDays: number | null = null,
): AfterCompletionResult {
  const tag = startOfWallDay(wallClockOf(completedAt, zone))
  const ziel = addCalendarOffset(tag, offset.count, offset.unit)
  const occurrenceStart = resolveWallClock(ziel, zone)

  if (dueOffsetDays === null) return { occurrenceStart, latestEndAt: null }

  // `latestEndAt` ist die exklusive Grenze: der Folgetag um Mitternacht. Wer
  // „drei Tage Zeit" sagt, meint den dritten Tag mit — deshalb `+ 1`.
  const ende = addCalendarOffset(ziel, dueOffsetDays + 1, 'DAY')
  return { occurrenceStart, latestEndAt: resolveWallClock(ende, zone) }
}
