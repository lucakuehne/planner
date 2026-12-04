/**
 * Abhängigkeiten zwischen Aufgaben: „B ist blockiert durch A".
 *
 * Wirkung laut Festlegung: Blockiert-Kennzeichnung und Statussperre.
 * **Keine** Datums-Propagation und **keine** automatische Aktivierung — eine
 * Abhängigkeit verschiebt also nie stillschweigend ein Datum.
 */

export interface DependencyEdge {
  /** Die Aufgabe, die wartet. */
  taskId: string
  /** Die Aufgabe, auf die gewartet wird. */
  blockedByTaskId: string
}

export type CycleCheckResult = { ok: true } | { ok: false; reason: string; path: string[] }

/**
 * Prüft, ob eine neue Abhängigkeit einen Zyklus erzeugen würde.
 *
 * Muss **beim Anlegen** laufen, nicht erst beim Speichern einer Aufgabe: ein
 * einmal eingetragener Zyklus macht jede betroffene Aufgabe dauerhaft
 * unabschliessbar, weil sich die Beteiligten gegenseitig sperren.
 *
 * Es wird vorwärts von `blockedByTaskId` gesucht: erreicht man dabei wieder
 * `taskId`, schliesst sich der Kreis. `titles` dient nur der Fehlermeldung.
 */
export function detectDependencyCycle(
  existing: readonly DependencyEdge[],
  candidate: DependencyEdge,
  titles: ReadonlyMap<string, string> = new Map(),
): CycleCheckResult {
  const label = (id: string) => titles.get(id) ?? id

  if (candidate.taskId === candidate.blockedByTaskId) {
    return {
      ok: false,
      reason: 'Eine Aufgabe kann nicht von sich selbst abhängen.',
      path: [candidate.taskId],
    }
  }

  // Nachschlagetabelle: Aufgabe -> worauf sie wartet.
  const waitsFor = new Map<string, string[]>()
  for (const edge of existing) {
    const list = waitsFor.get(edge.taskId)
    if (list) list.push(edge.blockedByTaskId)
    else waitsFor.set(edge.taskId, [edge.blockedByTaskId])
  }

  // Tiefensuche mit mitgeführtem Pfad, damit die Meldung den Kreis benennt.
  const visited = new Set<string>()
  const stack: Array<{ id: string; path: string[] }> = [
    { id: candidate.blockedByTaskId, path: [candidate.taskId, candidate.blockedByTaskId] },
  ]

  while (stack.length > 0) {
    const current = stack.pop()!

    if (current.id === candidate.taskId) {
      return {
        ok: false,
        reason: `Diese Abhängigkeit ergäbe einen Kreis: ${current.path.map(label).join(' → ')}.`,
        path: current.path,
      }
    }

    if (visited.has(current.id)) continue
    visited.add(current.id)

    for (const next of waitsFor.get(current.id) ?? []) {
      stack.push({ id: next, path: [...current.path, next] })
    }
  }

  return { ok: true }
}

/** Alle Aufgaben, auf die `taskId` direkt oder mittelbar wartet. */
export function transitiveBlockers(edges: readonly DependencyEdge[], taskId: string): Set<string> {
  const waitsFor = new Map<string, string[]>()
  for (const edge of edges) {
    const list = waitsFor.get(edge.taskId)
    if (list) list.push(edge.blockedByTaskId)
    else waitsFor.set(edge.taskId, [edge.blockedByTaskId])
  }

  const found = new Set<string>()
  const stack = [...(waitsFor.get(taskId) ?? [])]

  while (stack.length > 0) {
    const current = stack.pop()!
    // Der Besuchsschutz macht die Funktion auch bei bereits vorhandenen
    // Zyklen abbruchsicher — sie darf nicht endlos laufen, nur weil ein
    // Altbestand einen Kreis enthält.
    if (found.has(current)) continue
    found.add(current)
    stack.push(...(waitsFor.get(current) ?? []))
  }

  return found
}
