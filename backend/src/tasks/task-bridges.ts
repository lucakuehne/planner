import {
  bridgeOnDelete,
  bridgeOnPurge,
  bridgeOnRestore,
  effectiveWait,
  type BridgeChange,
  type BridgeEdge,
  type BridgeTask,
} from '@planner/shared'
import type { EntityManager } from 'typeorm'
import type { ChangeFeedService, WriteContext } from '../activity/change-feed.service'
import type { AuthContext } from '../auth/auth-context'
import { recomputeReadiness, type ReadinessContext } from './task-readiness'

/**
 * Überbrücken in der Datenbank (`docs/entwurf-mehrteilige-aufgaben.md`, 18).
 * Gerechnet wird in `shared/src/tasks/bridges.ts`; hier wird der Ausschnitt
 * geladen und nur der Unterschied geschrieben. Der Aufrufer hält die
 * Graph-Sperre (`task-lock.ts`) und hat `deleted_at` schon geschrieben.
 */

/** Wer den Verlauf schreibt; ohne ihn (Papierkorb leeren) entsteht kein Eintrag. */
export interface BridgeAuthor {
  feed: ChangeFeedService
  ctx: AuthContext
  wc: WriteContext
}

/** Nach dem Löschen **eines** Schritts. Nicht, wenn die ganze Aufgabe geht. */
export async function bridgeDeleted(author: BridgeAuthor, taskId: string): Promise<void> {
  const graph = await loadGraph(author.wc.manager, [taskId])
  await write(author.wc, graph, bridgeOnDelete(graph.tasks, graph.edges, taskId), author)
  await recomputeReadiness(author.wc, [taskId])
}

/** Nach dem Zurückholen, mit dem `deletedAt` von vorher; alle auf einmal. */
export async function unbridgeRestored(
  author: BridgeAuthor,
  restored: ReadonlyArray<{ id: string; deletedAt: Date }>,
): Promise<void> {
  const ids = restored.map((entry) => entry.id)
  const graph = await loadGraph(author.wc.manager, ids)
  await write(author.wc, graph, bridgeOnRestore(graph.tasks, graph.edges, restored), author)
  await recomputeReadiness(author.wc, ids)
}

/** Vor dem endgültigen Löschen; die Stützen werden danach vom Fremdschlüssel dauerhaft. */
export async function bridgePurged(wc: ReadinessContext, taskId: string): Promise<void> {
  const graph = await loadGraph(wc.manager, [taskId])
  await write(wc, graph, bridgeOnPurge(graph.tasks, graph.edges, taskId), null)
}

interface Graph {
  tasks: Array<BridgeTask & { title: string }>
  edges: StoredEdge[]
  workspaceId: string
}

interface StoredEdge extends BridgeEdge {
  id: string
}

/**
 * Alle Aufgaben des Mandanten, an denen eine Kante hängt, auch die gelöschten.
 *
 * Nicht nur die Geschwister: Ein Schritt kann seit dem Überbrücken umgezogen
 * sein, und eine Stütze ruht auf zwei weiteren Kanten. Hängt an den genannten
 * Aufgaben keine Kante, der Normalfall, bleibt es bei der ersten Abfrage.
 */
async function loadGraph(db: Pick<EntityManager, 'query'>, ids: readonly string[]): Promise<Graph> {
  const [linked] = await db.query<Array<{ workspace_id: string }>>(
    `SELECT d.workspace_id FROM task_dependencies d
      WHERE d.task_id = ANY($1::uuid[]) OR d.blocked_by_task_id = ANY($1::uuid[])
     UNION ALL
     SELECT p.workspace_id FROM task_dependency_bridges p WHERE p.via_task_id = ANY($1::uuid[])
      LIMIT 1`,
    [ids],
  )
  if (!linked) return { workspaceId: '', tasks: [], edges: [] }
  const tasks = await db.query<
    Array<{ id: string; parent_task_id: string | null; deleted_at: Date | null; title: string }>
  >(
    `SELECT t.id, t.parent_task_id, t.deleted_at, t.title FROM tasks t
      WHERE t.workspace_id = $1
        AND EXISTS (SELECT 1 FROM task_dependencies d
                     WHERE d.task_id = t.id OR d.blocked_by_task_id = t.id)`,
    [linked.workspace_id],
  )
  const edges = await db.query<
    Array<{
      id: string
      task_id: string
      blocked_by_task_id: string
      is_own: boolean
      own_wait_minutes: number | null
      props: Array<{ via: string | null; wait: number | null }>
    }>
  >(
    `SELECT d.id, d.task_id, d.blocked_by_task_id, d.is_own, d.own_wait_minutes,
            COALESCE((SELECT json_agg(json_build_object(
                               'via', p.via_task_id, 'wait', p.wait_minutes) ORDER BY p.id)
                        FROM task_dependency_bridges p WHERE p.dependency_id = d.id),
                     '[]'::json) AS props
       FROM task_dependencies d
      WHERE d.workspace_id = $1`,
    [linked.workspace_id],
  )
  return {
    workspaceId: linked.workspace_id,
    tasks: tasks.map((task) => ({
      id: task.id,
      parentTaskId: task.parent_task_id,
      deletedAt: task.deleted_at,
      title: task.title,
    })),
    edges: edges.map((edge) => ({
      id: edge.id,
      taskId: edge.task_id,
      blockedByTaskId: edge.blocked_by_task_id,
      isOwn: edge.is_own,
      ownWaitMinutes: edge.own_wait_minutes,
      props: edge.props.map((prop) => ({ viaTaskId: prop.via, waitMinutes: prop.wait })),
    })),
  }
}

async function write(
  wc: ReadinessContext,
  graph: Graph,
  change: BridgeChange,
  author: BridgeAuthor | null,
): Promise<void> {
  const db = wc.manager
  const stored = new Map(graph.edges.map((edge) => [keyOf(edge), edge]))
  const alive = new Map(
    graph.tasks.filter((task) => task.deletedAt === null).map((task) => [task.id, task.title]),
  )
  const touched = new Set<string>()
  /** Im Verlauf nur, was der Nutzer sieht: Kanten zwischen zwei lebenden Schritten. */
  const log = async (
    edge: Pick<BridgeEdge, 'taskId' | 'blockedByTaskId'>,
    action: 'dependency_added' | 'dependency_removed',
  ) => {
    const blocker = alive.get(edge.blockedByTaskId)
    if (!author || blocker === undefined || !alive.has(edge.taskId)) return
    await author.feed.record(author.ctx, author.wc, {
      entityType: 'TASK',
      entityId: edge.taskId,
      action,
      changes: [
        action === 'dependency_added'
          ? { field: 'blockedBy', from: null, to: blocker }
          : { field: 'blockedBy', from: blocker, to: null },
      ],
      workspaceId: graph.workspaceId,
    })
  }

  for (const edge of change.removals) {
    // Die Stützen gehen per CASCADE mit.
    await db.query(`DELETE FROM task_dependencies WHERE id = $1`, [stored.get(keyOf(edge))!.id])
    touched.add(edge.taskId)
    await log(edge, 'dependency_removed')
  }

  for (const edge of change.upserts) {
    const before = stored.get(keyOf(edge))
    const wait = effectiveWait(edge)
    let id = before?.id
    if (id) {
      await db.query(
        `UPDATE task_dependencies SET wait_minutes = $2, updated_at = now()
          WHERE id = $1 AND wait_minutes IS DISTINCT FROM $2`,
        [id, wait],
      )
    } else {
      const [row] = await db.query<Array<{ id: string }>>(
        `INSERT INTO task_dependencies
                (workspace_id, task_id, blocked_by_task_id, wait_minutes, is_own)
         VALUES ($1, $2, $3, $4, false) RETURNING id`,
        [graph.workspaceId, edge.taskId, edge.blockedByTaskId, wait],
      )
      id = row!.id
    }
    // Stützen ohne `via` sind dauerhaft und werden nie angefasst.
    await db.query(
      `DELETE FROM task_dependency_bridges
        WHERE dependency_id = $1 AND via_task_id IS NOT NULL AND via_task_id <> ALL($2::uuid[])`,
      [id, edge.props.flatMap((prop) => prop.viaTaskId ?? [])],
    )
    for (const prop of edge.props) {
      if (prop.viaTaskId === null) continue
      await db.query(
        `INSERT INTO task_dependency_bridges (workspace_id, dependency_id, via_task_id, wait_minutes)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT ON CONSTRAINT ux_task_dependency_bridges
         DO UPDATE SET wait_minutes = EXCLUDED.wait_minutes`,
        [graph.workspaceId, id, prop.viaTaskId, prop.waitMinutes],
      )
    }
    touched.add(edge.taskId)
    if (!before) await log(edge, 'dependency_added')
  }

  await recomputeReadiness(wc, [...touched])
}

function keyOf(edge: Pick<BridgeEdge, 'taskId' | 'blockedByTaskId'>): string {
  return `${edge.blockedByTaskId}>${edge.taskId}`
}
