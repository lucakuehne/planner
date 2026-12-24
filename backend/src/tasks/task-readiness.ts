import { isOpen, isWaiting, readyAtOf, type StatusCategory } from '@planner/shared'
import type { WriteContext } from '../activity/change-feed.service'

/** `{ manager, readyJobs: [] }` genügt, wo kein Auftrag nötig ist. */
export type ReadinessContext = Pick<WriteContext, 'manager' | 'readyJobs'>

/**
 * Rechnet `tasks.ready_at` neu: für die übergebenen Aufgaben und ihre direkten
 * Nachfolger (`docs/entwurf-mehrteilige-aufgaben.md`, 6.2). **Jeder Weg, der
 * Status, Abschlusszeit, Papierkorb oder Abhängigkeiten ändert, ruft das nach
 * dem Schreiben, in derselben Transaktion** und vor den Folgen an Sendungen
 * (Sperr-Reihenfolge, `task-lock.ts`).
 *
 * Roh geschrieben, ohne `updated_at`, `version` und Verlauf: Das ist eine
 * Folge, keine Bearbeitung.
 *
 * Aufgaben ohne Wartezeit fasst sie nicht an und sperrt sie auch nicht.
 */
export async function recomputeReadiness(
  wc: ReadinessContext,
  taskIds: readonly string[],
): Promise<void> {
  const ids = [...new Set(taskIds)]
  if (ids.length === 0) return
  const db = wc.manager
  const rows = await db.query<
    Array<{
      id: string
      ready_at: Date | null
      ready_notice: boolean
      deleted_at: Date | null
      category: StatusCategory
    }>
  >(
    `SELECT t.id, t.ready_at, t.ready_notice, t.deleted_at, s.category
       FROM tasks t JOIN statuses s ON s.id = t.status_id
      WHERE (t.id = ANY($1::uuid[])
             OR t.id IN (SELECT d.task_id FROM task_dependencies d
                          WHERE d.blocked_by_task_id = ANY($1::uuid[])))
        AND (t.ready_at IS NOT NULL OR t.ready_notice
             OR EXISTS (SELECT 1 FROM task_dependencies w
                         WHERE w.task_id = t.id AND w.wait_minutes IS NOT NULL))
      ORDER BY t.id
        FOR UPDATE OF t`,
    [ids],
  )
  if (rows.length === 0) return

  const edges = await db.query<
    Array<{
      task_id: string
      wait_minutes: number | null
      completed_at: Date | null
      category: StatusCategory
    }>
  >(
    `SELECT d.task_id, d.wait_minutes, b.completed_at, bs.category
       FROM task_dependencies d
       JOIN tasks b ON b.id = d.blocked_by_task_id AND b.deleted_at IS NULL
       JOIN statuses bs ON bs.id = b.status_id
      WHERE d.task_id = ANY($1::uuid[])`,
    [rows.map((row) => row.id)],
  )

  const now = new Date()
  for (const row of rows) {
    const readyAt = readyAtOf(
      edges
        .filter((edge) => edge.task_id === row.id)
        .map((edge) => ({
          statusCategory: edge.category,
          completedAt: edge.completed_at,
          waitMinutes: edge.wait_minutes,
        })),
    )
    const changed = readyAt?.getTime() !== row.ready_at?.getTime()
    const active = row.deleted_at === null && isOpen(row.category)
    const ahead = isWaiting(readyAt, now)
    // Eben abgelaufen, die Meldung steht noch aus: stehen lassen. Schon beim
    // Setzen abgelaufen: Das hat der Nutzer gerade selbst getan, keine Meldung.
    const notice = active && (ahead || (row.ready_notice && !changed && readyAt !== null))
    if (changed || notice !== row.ready_notice) {
      await db.query(`UPDATE tasks SET ready_at = $2, ready_notice = $3 WHERE id = $1`, [
        row.id,
        readyAt,
        notice,
      ])
    }
    if (ahead && notice && readyAt && (changed || !row.ready_notice)) {
      wc.readyJobs.push({ taskId: row.id, readyAt })
    }
  }
}
