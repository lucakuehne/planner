/**
 * Halboffene Zeitintervalle [start, end) und die Mengenoperationen darauf.
 *
 * Grundlage für Auslastungsrechnung (Vereinigungsmenge) und Konflikterkennung
 * (Überschneidung). Halboffen, damit ein Termin 09:00–10:00 und einer
 * 10:00–11:00 nicht als Konflikt gelten.
 */
export interface Interval {
  /** Beginn, inklusiv. */
  start: Date
  /** Ende, exklusiv. */
  end: Date
}

export function makeInterval(start: Date, end: Date): Interval {
  if (end.getTime() < start.getTime()) {
    throw new RangeError('Ende eines Intervalls darf nicht vor dem Beginn liegen')
  }
  return { start, end }
}

export function durationMinutes(interval: Interval): number {
  return Math.round((interval.end.getTime() - interval.start.getTime()) / 60_000)
}

export function isEmpty(interval: Interval): boolean {
  return interval.end.getTime() <= interval.start.getTime()
}

/** Echte Überschneidung zweier halboffener Intervalle. Berührung zählt nicht. */
export function overlaps(a: Interval, b: Interval): boolean {
  return a.start.getTime() < b.end.getTime() && b.start.getTime() < a.end.getTime()
}

/** Schnittmenge, oder `null` wenn sie leer ist. */
export function intersect(a: Interval, b: Interval): Interval | null {
  const start = Math.max(a.start.getTime(), b.start.getTime())
  const end = Math.min(a.end.getTime(), b.end.getTime())
  return end > start ? { start: new Date(start), end: new Date(end) } : null
}

/** Beschneidet ein Intervall auf ein Fenster. `null`, wenn nichts übrig bleibt. */
export function clipTo(interval: Interval, window: Interval): Interval | null {
  return intersect(interval, window)
}

/**
 * Vereinigungsmenge: überlappende und aneinandergrenzende Intervalle werden
 * verschmolzen, das Ergebnis ist aufsteigend sortiert und disjunkt.
 *
 * Das ist der Grund, warum zwei sich überlappende Termine nicht die Summe
 * ihrer Dauern belegen.
 */
export function union(intervals: readonly Interval[]): Interval[] {
  const sorted = intervals
    .filter((i) => !isEmpty(i))
    .slice()
    .sort((a, b) => a.start.getTime() - b.start.getTime())

  const out: Interval[] = []
  for (const current of sorted) {
    const last = out[out.length - 1]
    if (last && current.start.getTime() <= last.end.getTime()) {
      if (current.end.getTime() > last.end.getTime()) last.end = current.end
    } else {
      out.push({ start: current.start, end: current.end })
    }
  }
  return out
}

/**
 * Gesamtdauer der Vereinigungsmenge in Minuten — nie doppelt gezählt.
 *
 * Gerundet wird **einmal am Ende**, nicht je Block. Zwei Blöcke von 45:30 und
 * 14:30 sind zusammen exakt eine Stunde; einzeln gerundet ergäben sie 46 + 15
 * = 61 Minuten, und der Fehler wüchse mit jedem weiteren Block.
 */
export function unionMinutes(intervals: readonly Interval[]): number {
  const ms = union(intervals).reduce((sum, i) => sum + (i.end.getTime() - i.start.getTime()), 0)
  return Math.round(ms / 60_000)
}

/** Alle Paare, die sich echt überschneiden. Für die Konflikterkennung. */
export function findOverlappingPairs<T>(
  items: readonly T[],
  toInterval: (item: T) => Interval,
): Array<[T, T]> {
  const decorated = items
    .map((item) => ({ item, interval: toInterval(item) }))
    .filter((d) => !isEmpty(d.interval))
    .sort((a, b) => a.interval.start.getTime() - b.interval.start.getTime())

  const pairs: Array<[T, T]> = []
  for (let i = 0; i < decorated.length; i++) {
    const a = decorated[i]!
    for (let j = i + 1; j < decorated.length; j++) {
      const b = decorated[j]!
      // Sortiert nach Start: sobald b nach dem Ende von a beginnt, kann
      // kein weiteres b mehr überlappen.
      if (b.interval.start.getTime() >= a.interval.end.getTime()) break
      pairs.push([a.item, b.item])
    }
  }
  return pairs
}
