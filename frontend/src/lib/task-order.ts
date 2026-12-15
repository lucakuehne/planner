import { TASK_SORTS, type TaskSort } from '@planner/shared'

/**
 * Eigene Reihenfolge der Aufgaben (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * 2.2, 6.2 und 7.2) — reine Rechnungen ohne Vue, für Liste und Board.
 *
 * **Eine Reihenfolge für alles.** Eine gefilterte Ansicht zeigt einen
 * Ausschnitt derselben Reihenfolge. Verschoben wird deshalb immer relativ zu
 * einer **sichtbaren** Nachbarin (`sortAfterTaskId`/`sortBeforeTaskId`); der
 * Server rechnet gegen die aktuellen Nachbarn in der Datenbank.
 */

/** Was der Server zum Umsortieren bekommt (PATCH `/tasks/:id`). */
export type MoveRequest = { sortAfterTaskId: string | null } | { sortBeforeTaskId: string | null }

/** Die vier Befehle des Menüs ⋯ und der Tastatur. */
export type MoveCommand = 'top' | 'up' | 'down' | 'bottom'

export const MOVE_COMMAND_LABELS: Record<MoveCommand, string> = {
  top: 'Ganz nach oben',
  up: 'Eins hoch',
  down: 'Eins runter',
  bottom: 'Ganz nach unten',
}

/** Die Sortierung aus der Adresse; «priority» (alte Adressen) und Unbekanntes werden eigene Reihenfolge. */
export function normalizeTaskSort(value: string | null | undefined): TaskSort {
  return (TASK_SORTS as readonly string[]).includes(value ?? '') ? (value as TaskSort) : 'manual'
}

/** Ziehen und das Menü gibt es nur in der eigenen Reihenfolge. */
export function canReorder(sort: TaskSort): boolean {
  return sort === 'manual'
}

/**
 * Ein Befehl aus dem Menü bzw. Alt + ↑/↓ — oder `null`, wenn er hier nichts
 * bewirkt (oberste sichtbare Aufgabe «eins hoch»).
 *
 * «Eins hoch» springt über die **sichtbare** Vorgängerin (vor sie), «eins
 * runter» hinter die sichtbare Nachfolgerin. «Ganz nach oben/unten» meint
 * die ganze Gruppe, auch ausgeblendete Aufgaben.
 */
export function moveRequest(
  visibleIds: readonly string[],
  id: string,
  command: MoveCommand,
): MoveRequest | null {
  const index = visibleIds.indexOf(id)
  if (index === -1) return null
  switch (command) {
    case 'top':
      return { sortAfterTaskId: null }
    case 'bottom':
      return { sortBeforeTaskId: null }
    case 'up': {
      const previous = visibleIds[index - 1]
      return previous === undefined ? null : { sortBeforeTaskId: previous }
    }
    case 'down': {
      const next = visibleIds[index + 1]
      return next === undefined ? null : { sortAfterTaskId: next }
    }
  }
}

/** Welche Befehle für diese Aufgabe etwas bewirken (für das Menü). */
export function availableCommands(visibleIds: readonly string[], id: string): MoveCommand[] {
  const index = visibleIds.indexOf(id)
  if (index === -1) return []
  const last = visibleIds.length - 1
  return (['top', 'up', 'down', 'bottom'] as const).filter((command) => {
    if (command === 'top' || command === 'up') return index > 0
    return index < last
  })
}

/**
 * Loslassen beim Ziehen: `gap` ist die Lücke in der sichtbaren Liste **ohne**
 * die gezogene Aufgabe (0 = ganz oben, Länge = ganz unten).
 *
 * Die Aufgabe kommt direkt hinter die sichtbare Aufgabe, die über ihr steht;
 * ganz oben direkt vor die erste sichtbare. `null`, wenn sich nichts ändert
 * (gleicher Platz) oder die Liste sonst leer ist.
 */
export function dropRequest(
  visibleIds: readonly string[],
  id: string,
  gap: number,
  options: { sameList: boolean } = { sameList: true },
): MoveRequest | null {
  const rest = visibleIds.filter((other) => other !== id)
  const clamped = Math.max(0, Math.min(gap, rest.length))
  if (options.sameList && visibleIds.indexOf(id) === clamped) return null
  if (clamped > 0) return { sortAfterTaskId: rest[clamped - 1]! }
  if (rest.length > 0) return { sortBeforeTaskId: rest[0]! }
  return null
}

/**
 * Die Lücke unter einem Punkt: vor der ersten Zeile, deren Mitte unter dem
 * Zeiger liegt. `rows` sind die Mitten der sichtbaren Zeilen **ohne** die
 * gezogene, von oben nach unten.
 */
export function gapAt(rowMiddles: readonly number[], y: number): number {
  const index = rowMiddles.findIndex((middle) => y < middle)
  return index === -1 ? rowMiddles.length : index
}

/**
 * Die Reihenfolge, die das Gerät zeigt, bis der Server antwortet
 * (optimistisch). Ein Ziel, das nicht in der Liste steht, ändert nichts.
 */
export function applyMove(ids: readonly string[], id: string, request: MoveRequest): string[] {
  if (!ids.includes(id)) return [...ids]
  const rest = ids.filter((other) => other !== id)
  if ('sortAfterTaskId' in request) {
    if (request.sortAfterTaskId === null) return [id, ...rest]
    const at = rest.indexOf(request.sortAfterTaskId)
    if (at === -1) return [...ids]
    return [...rest.slice(0, at + 1), id, ...rest.slice(at + 1)]
  }
  if (request.sortBeforeTaskId === null) return [...rest, id]
  const at = rest.indexOf(request.sortBeforeTaskId)
  if (at === -1) return [...ids]
  return [...rest.slice(0, at), id, ...rest.slice(at)]
}

/** Elemente nach einer gemerkten Reihenfolge; Unbekannte behalten ihren Platz am Ende. */
export function orderedBy<T extends { id: string }>(
  items: readonly T[],
  order: readonly string[],
): T[] {
  const rank = new Map(order.map((id, index) => [id, index]))
  return [...items].sort(
    (a, b) =>
      (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER),
  )
}

/** «1 Aufgabe», «3 Aufgaben». */
export function taskCountLabel(total: number): string {
  return total === 1 ? '1 Aufgabe' : `${total} Aufgaben`
}
