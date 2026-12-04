import { type Interval } from './interval.js'

/**
 * Positions- und Überlappungsrechnung für Kalender und Zeitstrahl.
 *
 * Reine Funktionen in `/shared` statt in einer Vue-Komponente: dieselbe
 * Rechnung trägt später die Gantt-Ansicht, und Layoutfehler in einer
 * Komponente sind praktisch nicht testbar.
 */

/** Ein Element, das im Raster platziert werden soll. */
export interface Placeable {
  id: string
  start: Date
  end: Date
}

/** Ergebnis: Position und Breite in Anteilen der Spalte (0…1). */
export interface Placed<T extends Placeable> {
  item: T
  /** Anteil von oben, 0 = Beginn des Fensters. */
  top: number
  /** Anteil der Höhe. */
  height: number
  /** Anteil von links. */
  left: number
  /** Anteil der Breite. */
  width: number
}

/** Minutenanteil eines Zeitpunkts innerhalb eines Fensters. */
export function fractionOf(instant: Date, window: Interval): number {
  const total = window.end.getTime() - window.start.getTime()
  if (total <= 0) return 0
  return (instant.getTime() - window.start.getTime()) / total
}

/**
 * Verteilt überlappende Elemente auf Spalten.
 *
 * Vorgehen:
 * 1. nach Beginn sortieren,
 * 2. in *Cluster* gruppieren — zusammenhängende Ketten überlappender Elemente,
 * 3. innerhalb eines Clusters gierig in die erste freie Spalte packen.
 *
 * Die Clusterbildung ist der Grund, warum zwei Termine am Morgen nicht
 * schmaler werden, nur weil am Abend drei weitere übereinanderliegen: die
 * Breite richtet sich nach dem eigenen Cluster, nicht nach dem ganzen Tag.
 */
export function layoutOverlapping<T extends Placeable>(
  items: readonly T[],
  window: Interval,
): Array<Placed<T>> {
  const sorted = [...items]
    .filter((item) => item.end.getTime() > item.start.getTime())
    .sort((a, b) => a.start.getTime() - b.start.getTime() || b.end.getTime() - a.end.getTime())

  const placed: Array<Placed<T>> = []

  let cluster: T[] = []
  let clusterEnd = -Infinity

  const flush = (): void => {
    if (cluster.length === 0) return

    // Gierige Spaltenzuteilung: die erste Spalte nehmen, deren letztes
    // Element bereits vorbei ist.
    const columnEnds: number[] = []
    const columnOf = new Map<string, number>()

    for (const item of cluster) {
      let column = columnEnds.findIndex((end) => end <= item.start.getTime())
      if (column === -1) {
        column = columnEnds.length
        columnEnds.push(0)
      }
      columnEnds[column] = item.end.getTime()
      columnOf.set(item.id, column)
    }

    const columns = columnEnds.length
    for (const item of cluster) {
      const column = columnOf.get(item.id)!
      const top = fractionOf(item.start, window)
      const bottom = fractionOf(item.end, window)
      placed.push({
        item,
        top: clamp(top),
        height: Math.max(clamp(bottom) - clamp(top), 0),
        left: column / columns,
        width: 1 / columns,
      })
    }
    cluster = []
    clusterEnd = -Infinity
  }

  for (const item of sorted) {
    // Kein Überlapp mit dem laufenden Cluster: neuer Cluster.
    if (cluster.length > 0 && item.start.getTime() >= clusterEnd) flush()
    cluster.push(item)
    clusterEnd = Math.max(clusterEnd, item.end.getTime())
  }
  flush()

  return placed
}

function clamp(value: number): number {
  return Math.min(Math.max(value, 0), 1)
}

/**
 * Rastert eine Position innerhalb eines Fensters auf ganze Schritte.
 *
 * Für das spätere Ziehen von Zeitblöcken (Stufe 2): ein Kalender ohne
 * Rasterung erzeugt Termine, die um drei Minuten verschoben sind.
 */
export function snapFraction(fraction: number, window: Interval, snapMinutes: number): number {
  const totalMinutes = (window.end.getTime() - window.start.getTime()) / 60_000
  if (totalMinutes <= 0 || snapMinutes <= 0) return fraction
  const steps = totalMinutes / snapMinutes
  return Math.round(fraction * steps) / steps
}
