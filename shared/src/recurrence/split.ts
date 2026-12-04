import { resolveWallClock, wallClockOf } from '../time/wall-clock.js'
import { countOccurrences } from './expand.js'
import { occurrenceWallTimesAfter, parseRecurrenceRule } from './rule.js'
import type { RecurrenceExceptionLike, RecurrenceSeriesLike } from './types.js'

/**
 * „Dieser und alle folgenden" — der Schnitt durch eine Serie.
 *
 * Eine Serie lässt sich nicht in der Mitte ändern. Was es gibt, ist ein
 * Schnitt: die alte Serie endet vor der gewählten Instanz, eine neue beginnt
 * damit. Das ist der ehrliche Weg — die Alternative wäre eine Regel mit
 * Ausnahmen für jede einzelne vergangene Instanz, und die wäre nach dem
 * zweiten Schnitt nicht mehr lesbar.
 *
 * Diese Datei rechnet den Schnitt aus, führt ihn aber nicht durch: sie sagt,
 * welche Grenze die alte Serie bekommt und welche Ausnahmen wohin gehören.
 * Das Schreiben bleibt im Backend, wo die Transaktion ist.
 *
 * **Die Regel wird beim Schnitt nicht angefasst.** Weil das Ende einer Serie
 * ausschliesslich in `endsAt` steht und nie als `COUNT`/`UNTIL` im Regeltext,
 * gibt es hier nichts zurückzurechnen — der klassische Fehler „aus zwölf
 * Terminen werden nach dem Schnitt dreiundzwanzig" kann gar nicht entstehen.
 */

export interface SeriesSplit {
  /**
   * Die harte Grenze für die Ursprungsserie, **exklusiv** — also genau der
   * Beginn der geschnittenen Instanz. Die Instanz davor überlebt.
   */
  originalEndsAt: Date
  /** Wie viele Vorkommen vor dem Schnitt liegen. */
  consumedCount: number
  /**
   * `true`, wenn vor dem Schnitt nichts übrig bleibt.
   *
   * Dann ist „ab hier" in Wahrheit „alle", und die Ursprungsserie ist zu
   * löschen statt zu begrenzen — eine Serie ohne ein einziges Vorkommen wäre
   * eine Leiche im Datenbestand.
   */
  originalBecomesEmpty: boolean
  /**
   * Was aus einem `endsAt` der Ursprungsserie wird: die neue Serie erbt es
   * unverändert. `null` heisst „ohne Ende", wie zuvor.
   */
  newEndsAt: Date | null
  /** Ausnahmen **nach** dem Schnitt: sie gehören zur neuen Serie. */
  movedExceptions: RecurrenceExceptionLike[]
  /** Ausnahmen vor dem Schnitt: sie bleiben, wo sie sind. */
  keptExceptions: RecurrenceExceptionLike[]
  /**
   * Die Ausnahme **genau auf** dem Schnitt, falls es eine gibt.
   *
   * Der Sonderfall aus dem Plan: „ab hier" auf einer bereits abweichenden
   * Instanz. Diese Abweichung wird vom Schnitt überholt — die neue Serie
   * beginnt ja mit den neuen Werten. Sie gehört weder zur alten noch zur neuen
   * Serie, sondern weg. Sie steht hier getrennt, damit der Aufrufer das
   * bewusst tut und nicht aus Versehen.
   */
  exceptionAtCut: RecurrenceExceptionLike | null
}

/**
 * Rechnet den Schnitt aus.
 *
 * `cutAt` ist der **ursprüngliche** Beginn der gewählten Instanz, nicht ihr
 * verschobener — nur der ursprüngliche liegt auf dem Raster der Regel.
 */
export function planSeriesSplit(
  series: RecurrenceSeriesLike,
  exceptions: readonly RecurrenceExceptionLike[],
  cutAt: Date,
): SeriesSplit {
  const cut = cutAt.getTime()
  const mine = exceptions.filter((e) => e.seriesId === series.id)
  const consumedCount = countOccurrences(series, cutAt)

  return {
    originalEndsAt: cutAt,
    consumedCount,
    originalBecomesEmpty: consumedCount === 0,
    newEndsAt: series.endsAt,
    movedExceptions: mine.filter((e) => e.occurrenceStart.getTime() > cut),
    keptExceptions: mine.filter((e) => e.occurrenceStart.getTime() < cut),
    exceptionAtCut: mine.find((e) => e.occurrenceStart.getTime() === cut) ?? null,
  }
}

/**
 * Der Beginn des ersten **lebenden** Vorkommens — `null`, wenn die Serie leer ist.
 *
 * Kennt die Ausnahmen, weil „ab hier" auf der ersten Instanz wie „alle" wirken
 * muss: wurde die ursprünglich erste Instanz gestrichen, ist die zweite die
 * erste, und ein Schnitt davor liesse eine Serie ohne Vorkommen zurück.
 */
export function firstOccurrenceStart(
  series: RecurrenceSeriesLike,
  exceptions: readonly RecurrenceExceptionLike[],
): Date | null {
  if (series.mode !== 'RRULE') return null
  const parsed = parseRecurrenceRule(series.rrule ?? '')
  if (!parsed.ok) return null

  const zone = series.anchorTimezone
  const anchor = wallClockOf(series.anchorStartAt, zone)
  const skipped = new Set(
    exceptions
      .filter((e) => e.seriesId === series.id && e.kind === 'SKIPPED')
      .map((e) => e.occurrenceStart.getTime()),
  )

  // Ein Vorkommen mehr holen, als es Streichungen gibt: dann ist mindestens
  // eines davon nicht gestrichen, falls die Serie überhaupt so weit reicht.
  for (const wall of occurrenceWallTimesAfter(parsed.parts, anchor, anchor, skipped.size + 1)) {
    const at = resolveWallClock(wall, zone)
    if (series.endsAt !== null && at.getTime() >= series.endsAt.getTime()) return null
    if (!skipped.has(at.getTime())) return at
  }
  return null
}

/**
 * Das letzte lebende Vorkommen **vor** `occurrenceStart` — oder `null`.
 *
 * `null` heisst für die Serienbearbeitung: es gibt nichts, was die
 * Ursprungsserie nach einem Schnitt noch enthalten würde. „Dieser und alle
 * folgenden" wirkt dann wie „alle".
 */
export function previousOccurrenceStart(
  series: RecurrenceSeriesLike,
  exceptions: readonly RecurrenceExceptionLike[],
  occurrenceStart: Date,
): Date | null {
  const first = firstOccurrenceStart(series, exceptions)
  if (first === null || first.getTime() >= occurrenceStart.getTime()) return null

  if (series.mode !== 'RRULE') return null
  const parsed = parseRecurrenceRule(series.rrule ?? '')
  if (!parsed.ok) return null

  const zone = series.anchorTimezone
  const anchor = wallClockOf(series.anchorStartAt, zone)
  const skipped = new Set(
    exceptions
      .filter((e) => e.seriesId === series.id && e.kind === 'SKIPPED')
      .map((e) => e.occurrenceStart.getTime()),
  )

  const consumed = countOccurrences(series, occurrenceStart)
  let previous: Date | null = null
  for (const wall of occurrenceWallTimesAfter(parsed.parts, anchor, anchor, consumed)) {
    const at = resolveWallClock(wall, zone)
    if (at.getTime() >= occurrenceStart.getTime()) break
    if (!skipped.has(at.getTime())) previous = at
  }
  return previous
}
