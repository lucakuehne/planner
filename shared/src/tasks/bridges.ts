/**
 * Überbrücken beim Löschen eines Schritts (`docs/entwurf-mehrteilige-aufgaben.md`,
 * 18): Wird bei A → B → C der Schritt B gelöscht, wartet C danach auf A.
 *
 * Eine Kante besteht, solange der Nutzer sie gesetzt hat (`isOwn`) oder
 * mindestens eine **Stütze** da ist: der gelöschte Schritt, über den sie führt.
 * So lässt sich beim Zurückholen genau das wieder entfernen, was das Löschen
 * hinzugefügt hat, und nichts, was der Nutzer selbst gesetzt hat.
 *
 * Die Kanten eines gelöschten Schritts bleiben liegen. Sie sind das Gedächtnis
 * für das Zurückholen, und die Kreisprüfung zählt sie mit; deshalb kann eine
 * Überbrückung nie einen Kreis ergeben (der Weg bestand schon).
 *
 * Reine Rechnung: Hinein geht der Ausschnitt (Schritte einer Aufgabe samt
 * gelöschten, mit ihren Kanten), heraus kommt nur der Unterschied.
 */

export interface BridgeTask {
  id: string
  parentTaskId: string | null
  deletedAt: Date | null
}

export interface BridgeProp {
  /** Der gelöschte Schritt; `null`, wenn er endgültig weg ist. Dann bleibt die Stütze für immer. */
  viaTaskId: string | null
  waitMinutes: number | null
}

export interface BridgeEdge {
  /** Die Aufgabe, die wartet. */
  taskId: string
  blockedByTaskId: string
  isOwn: boolean
  /** Der Anteil des Nutzers; ohne `isOwn` immer `null`. */
  ownWaitMinutes: number | null
  props: readonly BridgeProp[]
}

export interface BridgeChange {
  /** Neue und geänderte Kanten, ganz. */
  upserts: BridgeEdge[]
  removals: Array<Pick<BridgeEdge, 'taskId' | 'blockedByTaskId'>>
}

/** Die wirksame Wartezeit: das Längste aus eigenem Anteil und Stützen. */
export function effectiveWait(
  edge: Pick<BridgeEdge, 'isOwn' | 'ownWaitMinutes' | 'props'>,
): number | null {
  const longest = Math.max(
    edge.isOwn ? (edge.ownWaitMinutes ?? 0) : 0,
    ...edge.props.map((prop) => prop.waitMinutes ?? 0),
  )
  return longest > 0 ? longest : null
}

/** Nach dem Löschen von `removedId`: jeder Vorgänger mal jeder Nachfolger. */
export function bridgeOnDelete(
  tasks: readonly BridgeTask[],
  edges: readonly BridgeEdge[],
  removedId: string,
): BridgeChange {
  const graph = new Graph(tasks, edges)
  const isAlive = (task: BridgeTask) => task.deletedAt === null
  graph.bridge(removedId, (before, after) => isAlive(before) && isAlive(after))
  return graph.change()
}

/**
 * Nach dem Zurückholen. `tasks` trägt schon den neuen Stand, `restored` das
 * frühere `deletedAt` jeder zurückgeholten Aufgabe.
 */
export function bridgeOnRestore(
  tasks: readonly BridgeTask[],
  edges: readonly BridgeEdge[],
  restored: ReadonlyArray<{ id: string; deletedAt: Date }>,
): BridgeChange {
  const graph = new Graph(tasks, edges)
  const back = new Map(restored.map((entry) => [entry.id, entry.deletedAt.getTime()]))
  graph.dropPropsVia(new Set(back.keys()))
  graph.settleProps()

  /*
   * Was nach dem Zurückgeholten gelöscht wurde, hat ihn nicht gesehen: Diese
   * Überbrückungen nachholen, in der Reihenfolge des Löschens. Was vorher
   * gelöscht wurde, hat seine Stütze schon, oder der Nutzer hat sie bewusst
   * entfernt. Gleiche Zeit heisst dieselbe Transaktion: Die Reihenfolge steht
   * dann nicht fest, deshalb bis nichts mehr dazukommt.
   */
  const gone = tasks
    .filter((task) => task.deletedAt !== null)
    .sort((a, b) => a.deletedAt!.getTime() - b.deletedAt!.getTime())
  for (let added = true; added;) {
    added = false
    for (const via of gone) {
      const at = via.deletedAt!.getTime()
      // War damals noch da: lebt, oder ging nicht früher.
      const wasThere = (task: BridgeTask) =>
        task.deletedAt === null || task.deletedAt.getTime() >= at
      const cameBack = (task: BridgeTask) => (back.get(task.id) ?? Infinity) <= at
      if (
        graph.bridge(
          via.id,
          (before, after) =>
            wasThere(before) && wasThere(after) && (cameBack(before) || cameBack(after)),
        )
      ) {
        added = true
      }
    }
  }
  return graph.change()
}

/**
 * Vor dem endgültigen Löschen: auch die Paare überbrücken, bei denen eine Seite
 * schon vorher im Papierkorb lag. Sonst verlöre ein später Zurückgeholter den
 * Anschluss. Lebten beide noch, als `purgedId` gelöscht wurde, hat das schon das
 * Löschen getan; fehlt die Kante trotzdem, hat der Nutzer sie entfernt.
 */
export function bridgeOnPurge(
  tasks: readonly BridgeTask[],
  edges: readonly BridgeEdge[],
  purgedId: string,
): BridgeChange {
  const graph = new Graph(tasks, edges)
  const at = tasks.find((task) => task.id === purgedId)?.deletedAt?.getTime() ?? Infinity
  // Gleiche Zeit heisst dieselbe Transaktion, die Reihenfolge ist offen: überbrücken.
  const wasGone = (task: BridgeTask) => task.deletedAt !== null && task.deletedAt.getTime() <= at
  graph.bridge(purgedId, (before, after) => wasGone(before) || wasGone(after))
  return graph.change()
}

interface MutableEdge {
  taskId: string
  blockedByTaskId: string
  isOwn: boolean
  ownWaitMinutes: number | null
  props: BridgeProp[]
}

class Graph {
  private readonly tasks: Map<string, BridgeTask>
  private readonly original: Map<string, BridgeEdge>
  private readonly edges: Map<string, MutableEdge>

  constructor(tasks: readonly BridgeTask[], edges: readonly BridgeEdge[]) {
    this.tasks = new Map(tasks.map((task) => [task.id, task]))
    this.original = new Map(edges.map((edge) => [keyOf(edge), edge]))
    this.edges = new Map(
      edges.map((edge) => [
        keyOf(edge),
        { ...edge, props: edge.props.map((prop) => ({ ...prop })) },
      ]),
    )
  }

  /**
   * Überbrückt `viaId` für jedes passende Paar unter derselben Elternaufgabe.
   * Die Wartezeit nach dem Vorgänger gehört zu ihm und geht mit über; die nach
   * `viaId` entfällt. Liefert, ob eine Stütze dazukam oder sich änderte.
   */
  bridge(viaId: string, wanted: (before: BridgeTask, after: BridgeTask) => boolean): boolean {
    const via = this.tasks.get(viaId)
    if (!via || via.parentTaskId === null) return false
    const sibling = (id: string): BridgeTask | null => {
      const task = this.tasks.get(id)
      return task && task.parentTaskId === via.parentTaskId ? task : null
    }
    const all = [...this.edges.values()]
    const incoming = all.filter((edge) => edge.taskId === viaId)
    const outgoing = all.filter((edge) => edge.blockedByTaskId === viaId)
    let changed = false
    for (const into of incoming) {
      const before = sibling(into.blockedByTaskId)
      if (!before) continue
      for (const out of outgoing) {
        const after = sibling(out.taskId)
        if (!after || after.id === before.id || !wanted(before, after)) continue
        if (this.prop(after.id, before.id, viaId, effectiveWait(into))) changed = true
      }
    }
    return changed
  }

  dropPropsVia(ids: ReadonlySet<string>): void {
    for (const edge of this.edges.values()) {
      edge.props = edge.props.filter((prop) => prop.viaTaskId === null || !ids.has(prop.viaTaskId))
    }
    this.dropUnsupported()
  }

  /**
   * Eine Stütze über Y an P → S ruht auf P → Y und Y → S. Fehlt eine davon,
   * fällt sie; die Wartezeit ist immer die von P → Y. Bis nichts mehr nachgibt.
   */
  settleProps(): void {
    for (let changed = true; changed;) {
      changed = false
      for (const edge of this.edges.values()) {
        const kept = edge.props.flatMap((prop) => {
          if (prop.viaTaskId === null) return [prop]
          const into = this.edges.get(
            keyOf({ taskId: prop.viaTaskId, blockedByTaskId: edge.blockedByTaskId }),
          )
          const out = this.edges.get(
            keyOf({ taskId: edge.taskId, blockedByTaskId: prop.viaTaskId }),
          )
          if (!into || !out) return []
          const waitMinutes = effectiveWait(into)
          return waitMinutes === prop.waitMinutes ? [prop] : [{ ...prop, waitMinutes }]
        })
        if (kept.length !== edge.props.length || kept.some((prop, i) => prop !== edge.props[i])) {
          edge.props = kept
          changed = true
        }
      }
      if (this.dropUnsupported()) changed = true
    }
  }

  change(): BridgeChange {
    const upserts = [...this.edges.values()].filter((edge) => {
      const before = this.original.get(keyOf(edge))
      return !before || !sameProps(before.props, edge.props)
    })
    const removals = [...this.original.values()]
      .filter((edge) => !this.edges.has(keyOf(edge)))
      .map(({ taskId, blockedByTaskId }) => ({ taskId, blockedByTaskId }))
    return { upserts, removals }
  }

  private prop(
    taskId: string,
    blockedByTaskId: string,
    viaTaskId: string,
    waitMinutes: number | null,
  ): boolean {
    const key = keyOf({ taskId, blockedByTaskId })
    let edge = this.edges.get(key)
    if (!edge) {
      edge = { taskId, blockedByTaskId, isOwn: false, ownWaitMinutes: null, props: [] }
      this.edges.set(key, edge)
    }
    const existing = edge.props.find((prop) => prop.viaTaskId === viaTaskId)
    if (existing?.waitMinutes === waitMinutes) return false
    if (existing) existing.waitMinutes = waitMinutes
    else edge.props.push({ viaTaskId, waitMinutes })
    return true
  }

  private dropUnsupported(): boolean {
    let dropped = false
    for (const [key, edge] of this.edges) {
      if (edge.isOwn || edge.props.length > 0) continue
      this.edges.delete(key)
      dropped = true
    }
    return dropped
  }
}

function keyOf(edge: Pick<BridgeEdge, 'taskId' | 'blockedByTaskId'>): string {
  return `${edge.blockedByTaskId}>${edge.taskId}`
}

function sameProps(a: readonly BridgeProp[], b: readonly BridgeProp[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (prop, i) => prop.viaTaskId === b[i]!.viaTaskId && prop.waitMinutes === b[i]!.waitMinutes,
    )
  )
}
