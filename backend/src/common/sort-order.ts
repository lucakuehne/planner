/**
 * Fractional Indexing für Sortierreihenfolgen.
 *
 * Statt fortlaufender Ganzzahlen wird zwischen zwei Nachbarn die Mitte
 * gewählt. Ein Element umzusortieren berührt damit **genau eine Zeile** —
 * bei Ganzzahlen müsste die halbe Liste neu nummeriert werden, was bei
 * Drag&Drop im Board jedes Mal einen Schwall Schreibvorgänge auslöste.
 *
 * Der Wert liegt als `numeric(20,10)` in der Datenbank und kommt als String
 * zurück, damit die Genauigkeit nicht über `number` verlorengeht.
 */

/** Abstand zwischen zwei frisch angehängten Elementen. */
const STEP = 1000

/** Kleinster sinnvoller Abstand, bevor neu verteilt werden muss. */
const MIN_GAP = 1e-6

export const SORT_ORDER_START = STEP

/**
 * Position zwischen zwei Nachbarn.
 *
 * `before`/`after` sind die Sortierwerte der Nachbarn, `null` für „ist der
 * Rand". Der Rückgabewert ist eine Zahl mit höchstens zehn Nachkommastellen.
 */
export function orderBetween(before: number | null, after: number | null): number {
  if (before === null && after === null) return SORT_ORDER_START
  if (before === null) return round(after! - STEP)
  if (after === null) return round(before + STEP)

  if (after - before < MIN_GAP) {
    // Der Platz ist aufgebraucht. Der Aufrufer muss die betroffene Liste neu
    // verteilen; ein stillschweigend gleicher Wert wäre schlimmer, weil die
    // Reihenfolge dann von der Datenbank abhinge.
    throw new SortOrderExhaustedError(before, after)
  }
  return round((before + after) / 2)
}

export class SortOrderExhaustedError extends Error {
  constructor(
    readonly before: number,
    readonly after: number,
  ) {
    super(
      `Zwischen ${before} und ${after} ist kein Platz mehr. ` +
        'Die Liste muss neu verteilt werden.',
    )
    this.name = 'SortOrderExhaustedError'
  }
}

/** numeric(20,10): mehr als zehn Nachkommastellen gehen ohnehin verloren. */
function round(value: number): number {
  return Math.round(value * 1e10) / 1e10
}

/** Neue, gleichmässig verteilte Werte für eine ganze Liste. */
export function redistribute(count: number): number[] {
  return Array.from({ length: count }, (_, index) => (index + 1) * STEP)
}

/** numeric kommt als String aus PostgreSQL — hier die einzige Umwandlung. */
export function toSortNumber(value: string | number | null | undefined): number {
  if (value === null || value === undefined) return 0
  return typeof value === 'number' ? value : Number.parseFloat(value)
}
