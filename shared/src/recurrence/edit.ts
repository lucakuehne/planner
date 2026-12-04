import { resolveWallClock, wallClockOf, withWallTime, type WallClock } from '../time/wall-clock.js'
import { parseRecurrenceRule, ruleProduces } from './rule.js'
import type { RecurrenceExceptionLike, RecurrenceSeriesLike } from './types.js'

/**
 * Was mit den Ausnahmen geschieht, wenn sich die **ganze** Serie ändert.
 *
 * Eine Ausnahme ist über den ursprünglichen Beginn ihres Vorkommens an die
 * Regel gebunden. Ändert sich die Regel oder die Uhrzeit der Serie, passt
 * dieser Schlüssel womöglich nicht mehr — und dann ist die Ausnahme entweder
 * umzuschlüsseln oder gegenstandslos. Beides stillschweigend zu übergehen
 * hiesse: ein abgesagter Termin taucht wieder auf, oder ein verschobener
 * verschwindet aus der Serie, ohne dass jemand es merkt.
 */

/**
 * Neue Schlüssel nach einer Verschiebung der **Uhrzeit** der ganzen Serie.
 *
 * Gerechnet wird auf der Wanduhr, nicht in Minuten: „alle Termine eine Stunde
 * später" heisst eine Stunde auf der Uhr, und über die Zeitumstellung hinweg
 * sind das nicht immer 60 echte Minuten. Das Datum bleibt, nur die Tageszeit
 * wechselt — ein Wechsel des Wochentags kommt aus der Regel und nicht von hier.
 */
export function rekeyExceptions(
  exceptions: readonly RecurrenceExceptionLike[],
  move: { zone: string; newTime: Pick<WallClock, 'hour' | 'minute' | 'second'> },
): Array<{ from: Date; to: Date }> {
  const out: Array<{ from: Date; to: Date }> = []

  for (const exception of exceptions) {
    const wall = wallClockOf(exception.occurrenceStart, move.zone)
    const moved = resolveWallClock(withWallTime(wall, move.newTime), move.zone)
    if (moved.getTime() !== exception.occurrenceStart.getTime()) {
      out.push({ from: exception.occurrenceStart, to: moved })
    }
  }
  return out
}

export interface ExceptionFate {
  /** Ausnahmen, die die neue Regel weiterhin erzeugt: unangetastet. */
  kept: RecurrenceExceptionLike[]
  /**
   * Gestrichene Vorkommen, die es gar nicht mehr gibt: gegenstandslos.
   *
   * Sie zu behalten wäre harmlos, aber unehrlich — die Ausnahme behauptete,
   * etwas zu unterdrücken, das die Regel nie hervorbringt.
   */
  droppedSkips: RecurrenceExceptionLike[]
  /**
   * Abweichende Termine, die die neue Regel nicht mehr trifft.
   *
   * Sie werden aus der Serie **gelöst** und bleiben als Einzeltermine
   * bestehen. Löschen wäre falsch: es sind echte Termine, die jemand bewusst
   * angelegt hat, und sie verschwänden ohne Hinweis. Der Plan hält
   * ausdrücklich fest, dass bestehende Abweichungen unangetastet bleiben.
   */
  detachedOverrides: RecurrenceExceptionLike[]
}

/**
 * Sortiert die Ausnahmen nach einer Regeländerung.
 *
 * Aufgerufen **nach** dem Umschlüsseln: geprüft wird gegen die neue Regel und
 * die neuen Schlüssel.
 */
export function classifyExceptionsAfterRuleChange(
  series: RecurrenceSeriesLike,
  exceptions: readonly RecurrenceExceptionLike[],
): ExceptionFate {
  const fate: ExceptionFate = { kept: [], droppedSkips: [], detachedOverrides: [] }

  const parsed = parseRecurrenceRule(series.rrule ?? '')
  if (!parsed.ok) {
    // Ohne lesbare Regel lässt sich nichts entscheiden — dann bleibt alles,
    // wo es ist. Eine kaputte Regel darf keine Daten wegräumen.
    return { ...fate, kept: [...exceptions] }
  }

  const anchor = wallClockOf(series.anchorStartAt, series.anchorTimezone)
  for (const exception of exceptions) {
    const at = wallClockOf(exception.occurrenceStart, series.anchorTimezone)
    if (ruleProduces(parsed.parts, anchor, at)) {
      fate.kept.push(exception)
    } else if (exception.kind === 'SKIPPED') {
      fate.droppedSkips.push(exception)
    } else {
      fate.detachedOverrides.push(exception)
    }
  }
  return fate
}

/** Wie viele der abweichenden Termine noch bevorstehen — für den Hinweis in der UI. */
export function upcomingOverriddenCount(
  exceptions: readonly RecurrenceExceptionLike[],
  now: Date,
): number {
  return exceptions.filter(
    (e) => e.kind === 'OVERRIDDEN' && e.occurrenceStart.getTime() >= now.getTime(),
  ).length
}
