import {
  addNominalDuration,
  nominalDurationBetween,
  nominalDurationMinutes,
  resolveWallClock,
  wallClockOf,
  type NominalDuration,
  type WallClock,
} from '../time/wall-clock.js'
import { instanceKeyOf } from './instance-key.js'
import {
  occurrenceWallTimesAfter,
  occurrenceWallTimesBetween,
  parseRecurrenceRule,
  type RecurrenceRuleParts,
} from './rule.js'
import type {
  RecurrenceExceptionLike,
  RecurrenceExpansion,
  RecurrenceOccurrence,
  RecurrenceSeriesLike,
  RecurrenceWindow,
} from './types.js'

/**
 * Die Expansion: aus einer Regel werden die Vorkommen eines Zeitfensters.
 *
 * Das Herzstück von Stufe 3 und die einzige Stelle, an der Wiederholungen
 * ausgerechnet werden — Server und Browser rufen dieselbe Funktion auf. Eine
 * zweite Rechnung im Frontend wäre die sichere Quelle für Kalender, die an
 * zwei Orten Verschiedenes zeigen.
 *
 * Gerechnet wird auf Wanduhrzeiten (`time/wall-clock.ts`), damit „jeden Montag
 * 09:00" über die Zeitumstellung hinweg 09:00 bleibt. Diese Datei kennt weder
 * Luxon noch rrule; sie setzt nur zusammen.
 */

/**
 * Obergrenze je Serie und Fenster.
 *
 * Eine Serie ohne Ende, abgefragt über fünf Jahre, liefert sonst Tausende von
 * Vorkommen an ein Frontend, das dreissig davon zeichnen kann. Dass gekappt
 * wurde, steht im Ergebnis — eine stillschweigend gekürzte Liste liest sich
 * wie eine vollständige.
 */
export const MAX_OCCURRENCES_PER_WINDOW = 750

/** Sicherheitsrand beim Absuchen, in Minuten: ein voller Tag. */
const SCAN_MARGIN_MINUTES = 24 * 60

interface Prepared {
  parts: RecurrenceRuleParts
  anchor: WallClock
  duration: NominalDuration
  /** Wie weit eine Instanz vor ihrem Beginn und nach ihrem Ende Platz belegt. */
  padBefore: number
  padAfter: number
}

function prepare(series: RecurrenceSeriesLike): Prepared | { reason: string } {
  const parsed = parseRecurrenceRule(series.rrule ?? '')
  if (!parsed.ok) return { reason: parsed.reason }

  return {
    parts: parsed.parts,
    anchor: wallClockOf(series.anchorStartAt, series.anchorTimezone),
    duration: nominalDurationBetween(
      series.anchorStartAt,
      series.anchorEndAt,
      series.anchorTimezone,
    ),
    padBefore: Math.max(0, series.paddingBeforeMinutes),
    padAfter: Math.max(0, series.paddingAfterMinutes),
  }
}

/**
 * Berührt die Instanz das Fenster?
 *
 * Gemessen wird der **belegte** Bereich, also inklusive Reisezeit. Ein Termin,
 * von dem nur die Anfahrt ins Fenster ragt, gehört hinein — sonst fehlt er
 * genau in der Tagesansicht, in der er die Zeit blockiert.
 */
function touchesWindow(
  startsAt: Date,
  endsAt: Date,
  pad: { padBefore: number; padAfter: number },
  window: RecurrenceWindow,
): boolean {
  const from = startsAt.getTime() - pad.padBefore * 60_000
  const to = endsAt.getTime() + pad.padAfter * 60_000
  // Ein punktförmiges Vorkommen ohne Puffer hat keine Überschneidung im
  // engeren Sinne — es liegt trotzdem im Fenster, wenn sein Zeitpunkt darin
  // liegt.
  if (to === from) return from >= window.from.getTime() && from < window.to.getTime()
  return from < window.to.getTime() && to > window.from.getTime()
}

/**
 * Alle Vorkommen einer Serie in einem Fenster.
 *
 * Der Ablauf folgt dem Plan, und jeder Schritt hat seinen Grund:
 *
 * 1. **Erweitert absuchen.** Ein Termin, der vor dem Fenster beginnt und
 *    hineinragt, gehört dazu. Die Suche reicht deshalb um eine Instanzlänge
 *    samt Nachlaufpuffer nach vorn und um den Vorlaufpuffer nach hinten —
 *    plus einen Tag Sicherheitsrand für die Zeitumstellung.
 * 2. **Gestrichene entfernen.**
 * 3. **Überschriebene ersetzen** — und zwar aus der Ausnahmeliste heraus, nicht
 *    aus dem Suchergebnis. Eine Instanz, deren ursprünglicher Termin weit
 *    ausserhalb des Fensters liegt, deren Verschiebung aber hineinfällt, taucht
 *    im Suchergebnis gar nicht auf. Genau dieser Fall wird am häufigsten
 *    übersehen.
 * 4. **Zuschneiden und sortieren.**
 *
 * **Wirft nie.** Der Lesepfad des Kalenders darf nicht an einer einzigen
 * kranken Serie scheitern — dann wäre der ganze Monat leer statt einer Reihe.
 * Was nicht zu lesen war, steht als `invalidReason` im Ergebnis.
 *
 * `now` wird für den festen Rhythmus nicht gebraucht — eine Regel ist von der
 * Gegenwart unabhängig. Der Parameter markiert, welche Vorkommen bereits
 * vergangen sind.
 */
export function expandSeries(
  series: RecurrenceSeriesLike,
  exceptions: readonly RecurrenceExceptionLike[],
  window: RecurrenceWindow,
  now: Date,
): RecurrenceExpansion {
  const zone = series.anchorTimezone
  const hardEnd = series.endsAt === null ? Number.POSITIVE_INFINITY : series.endsAt.getTime()

  const mine = exceptions.filter((e) => e.seriesId === series.id)
  const skipped = new Set(
    mine.filter((e) => e.kind === 'SKIPPED').map((e) => e.occurrenceStart.getTime()),
  )
  const overrides = new Map(
    mine.filter((e) => e.kind === 'OVERRIDDEN').map((e) => [e.occurrenceStart.getTime(), e]),
  )

  const out: RecurrenceOccurrence[] = []
  let truncated = false
  let invalidReason: string | null = null

  // ── Schritt 1 bis 2: die Regel absuchen ───────────────────────────────────
  if (series.mode === 'RRULE') {
    const prepared = prepare(series)
    if ('reason' in prepared) {
      invalidReason = prepared.reason
    } else {
      const spanMinutes =
        nominalDurationMinutes(prepared.duration) + prepared.padAfter + SCAN_MARGIN_MINUTES
      const scanFrom = wallClockOf(new Date(window.from.getTime() - spanMinutes * 60_000), zone)
      const scanTo = wallClockOf(
        new Date(window.to.getTime() + (prepared.padBefore + SCAN_MARGIN_MINUTES) * 60_000),
        zone,
      )

      const batch = occurrenceWallTimesBetween(
        prepared.parts,
        prepared.anchor,
        scanFrom,
        scanTo,
        MAX_OCCURRENCES_PER_WINDOW + 1,
      )
      if (batch.truncated) truncated = true

      for (const wall of batch.times) {
        const occurrenceStart = resolveWallClock(wall, zone)
        const key = occurrenceStart.getTime()

        if (key >= hardEnd) continue
        if (skipped.has(key)) continue
        // Überschriebene kommen in Schritt 3 aus der Ausnahmeliste — von dort
        // auch dann, wenn ihr Original gar nicht in diesem Fenster läge.
        if (overrides.has(key)) continue

        const endsAt = addNominalDuration(occurrenceStart, prepared.duration, zone)
        if (!touchesWindow(occurrenceStart, endsAt, prepared, window)) continue

        if (out.length >= MAX_OCCURRENCES_PER_WINDOW) {
          truncated = true
          break
        }
        out.push({
          instanceKey: instanceKeyOf(series.id, occurrenceStart),
          seriesId: series.id,
          occurrenceStart,
          startsAt: occurrenceStart,
          endsAt,
          overrideEntityId: null,
          isOverridden: false,
          isPast: key < now.getTime(),
        })
      }
    }
  }

  // ── Schritt 3: die Überschreibungen ───────────────────────────────────────
  const pad = {
    padBefore: Math.max(0, series.paddingBeforeMinutes),
    padAfter: Math.max(0, series.paddingAfterMinutes),
  }
  for (const exception of overrides.values()) {
    if (exception.overrideStartsAt === null || exception.overrideEndsAt === null) continue
    // Nach einem „ab hier"-Schnitt gehört alles jenseits der Grenze zur neuen
    // Serie. Die alte darf es nicht ein zweites Mal liefern.
    if (exception.occurrenceStart.getTime() >= hardEnd) continue
    if (!touchesWindow(exception.overrideStartsAt, exception.overrideEndsAt, pad, window)) continue

    if (out.length >= MAX_OCCURRENCES_PER_WINDOW) {
      truncated = true
      break
    }
    out.push({
      instanceKey: instanceKeyOf(series.id, exception.occurrenceStart),
      seriesId: series.id,
      occurrenceStart: exception.occurrenceStart,
      startsAt: exception.overrideStartsAt,
      endsAt: exception.overrideEndsAt,
      overrideEntityId: exception.overrideEntityId,
      isOverridden: true,
      isPast: exception.occurrenceStart.getTime() < now.getTime(),
    })
  }

  // ── Schritt 4: sortieren ──────────────────────────────────────────────────
  out.sort(
    (a, b) =>
      a.startsAt.getTime() - b.startsAt.getTime() ||
      a.occurrenceStart.getTime() - b.occurrenceStart.getTime(),
  )

  return { occurrences: out, truncated, invalidReason }
}

/**
 * Die nächsten `count` Vorkommen ab einem Zeitpunkt — für die Vorschau im
 * Wiederholungs-Editor.
 *
 * Bewusst dieselbe Maschinerie wie die Fensterabfrage: eine Vorschau, die
 * anders rechnet als der Kalender, verspricht Termine, die später woanders
 * stehen.
 */
export function nextOccurrences(
  series: RecurrenceSeriesLike,
  exceptions: readonly RecurrenceExceptionLike[],
  from: Date,
  count: number,
  now: Date,
): RecurrenceOccurrence[] {
  if (count <= 0 || series.mode !== 'RRULE') return []

  const prepared = prepare(series)
  if ('reason' in prepared) return []

  const zone = series.anchorTimezone
  const hardEnd = series.endsAt === null ? Number.POSITIVE_INFINITY : series.endsAt.getTime()
  const mine = exceptions.filter((e) => e.seriesId === series.id)
  const skipped = new Set(
    mine.filter((e) => e.kind === 'SKIPPED').map((e) => e.occurrenceStart.getTime()),
  )
  const overrides = new Map(
    mine.filter((e) => e.kind === 'OVERRIDDEN').map((e) => [e.occurrenceStart.getTime(), e]),
  )

  const out: RecurrenceOccurrence[] = []
  // Mehr holen, als gebraucht wird: Gestrichenes dünnt die Liste aus, und eine
  // Vorschau mit vier statt fünf Terminen wäre ein Fehler, den niemand als
  // solchen erkennt.
  const wanted = count + skipped.size + overrides.size
  for (const wall of occurrenceWallTimesAfter(
    prepared.parts,
    prepared.anchor,
    wallClockOf(from, zone),
    wanted,
  )) {
    const occurrenceStart = resolveWallClock(wall, zone)
    const key = occurrenceStart.getTime()
    if (key >= hardEnd) break
    if (skipped.has(key)) continue

    const override = overrides.get(key)
    if (override && override.overrideStartsAt && override.overrideEndsAt) {
      out.push({
        instanceKey: instanceKeyOf(series.id, occurrenceStart),
        seriesId: series.id,
        occurrenceStart,
        startsAt: override.overrideStartsAt,
        endsAt: override.overrideEndsAt,
        overrideEntityId: override.overrideEntityId,
        isOverridden: true,
        isPast: key < now.getTime(),
      })
    } else if (!override) {
      out.push({
        instanceKey: instanceKeyOf(series.id, occurrenceStart),
        seriesId: series.id,
        occurrenceStart,
        startsAt: occurrenceStart,
        endsAt: addNominalDuration(occurrenceStart, prepared.duration, zone),
        overrideEntityId: null,
        isOverridden: false,
        isPast: key < now.getTime(),
      })
    }
    if (out.length >= count) break
  }

  return out.slice(0, count)
}

/**
 * Wie viele Vorkommen die Regel bis `until` (exklusiv) erzeugt.
 *
 * Gezählt werden die Vorkommen der **Regel**, nicht die sichtbaren Termine:
 * wer eine Instanz absagt, verlängert die Serie damit nicht.
 */
export function countOccurrences(series: RecurrenceSeriesLike, until: Date): number {
  if (series.mode !== 'RRULE') return 0
  const prepared = prepare(series)
  if ('reason' in prepared) return 0

  const zone = series.anchorTimezone
  return occurrenceWallTimesBetween(
    prepared.parts,
    prepared.anchor,
    prepared.anchor,
    wallClockOf(until, zone),
    MAX_OCCURRENCES_PER_WINDOW + 1,
  ).times.length
}

/**
 * Das `endsAt`, das genau `count` Vorkommen übrig lässt.
 *
 * So wird „endet nach 12 Terminen" im Editor zu einer Zahl in der Spalte —
 * ohne dass `COUNT` als zweite Wahrheit in den Regeltext wandert. Das Ergebnis
 * liegt eine Sekunde nach dem letzten gewünschten Vorkommen; die Grenze ist
 * exklusiv, also fällt genau dieses noch hinein und das nächste nicht mehr.
 *
 * `null`, wenn die Regel weniger Vorkommen hergibt als verlangt: dann gibt es
 * keine Grenze zu setzen.
 */
export function endsAtForCount(series: RecurrenceSeriesLike, count: number): Date | null {
  if (series.mode !== 'RRULE' || count <= 0) return null
  const prepared = prepare(series)
  if ('reason' in prepared) return null

  const times = occurrenceWallTimesAfter(prepared.parts, prepared.anchor, prepared.anchor, count)
  const last = times.at(-1)
  if (!last || times.length < count) return null

  return new Date(resolveWallClock(last, series.anchorTimezone).getTime() + 1000)
}
