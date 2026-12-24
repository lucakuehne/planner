import type { EntityManager } from 'typeorm'

type Db = Pick<EntityManager, 'query'>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Sperrt eine Aufgabe samt ihrer Elternaufgabe bis zum Ende der Transaktion,
 * **zuerst die Eltern, dann der Schritt**. Danach neu lesen.
 *
 * Erledigen und Öffnen eines Schritts können die Elternaufgabe mitnehmen
 * (Selbstabschluss). Ohne die gemeinsame Sperre sähen zwei gleichzeitig
 * erledigte letzte Schritte je den anderen noch offen, und die Elternaufgabe
 * bliebe offen; in anderer Reihenfolge gesperrt, verklemmte sich das mit «Alle
 * mit abschliessen», das bei den Eltern beginnt.
 *
 * `nextParentId`: die Elternaufgabe, unter die der Schritt eben umzieht. Auch
 * Zeilen im Papierkorb werden gesperrt (Wiederherstellen).
 */
export async function lockTaskWithParent(
  db: Db,
  taskId: string,
  nextParentId?: string | null,
): Promise<void> {
  if (!UUID.test(taskId)) return
  for (let attempt = 0; ; attempt++) {
    // Ohne Sperre gelesen: Hängt ihn jemand gleichzeitig um, nochmals von vorn.
    const [seen] = await db.query<Array<{ parent_task_id: string | null }>>(
      `SELECT parent_task_id FROM tasks WHERE id = $1`,
      [taskId],
    )
    if (!seen) return
    await lockTasks(db, [seen.parent_task_id, nextParentId])
    const [locked] = await db.query<Array<{ parent_task_id: string | null }>>(
      `SELECT parent_task_id FROM tasks WHERE id = $1 FOR UPDATE`,
      [taskId],
    )
    if (!locked || locked.parent_task_id === seen.parent_task_id || attempt >= 1) return
  }
}

/**
 * Sperrt mehrere Aufgaben samt ihren Elternaufgaben, zuerst alle Eltern. Für
 * Sendungen, deren Gang ein Schritt sein kann: Mit ihm schliesst oder öffnet
 * sich vielleicht seine Elternaufgabe.
 */
export async function lockTasksWithParents(db: Db, taskIds: readonly string[]): Promise<void> {
  if (taskIds.length === 0) return
  const parents = await db.query<Array<{ parent_task_id: string }>>(
    `SELECT DISTINCT parent_task_id FROM tasks
      WHERE id = ANY($1::uuid[]) AND parent_task_id IS NOT NULL`,
    [taskIds],
  )
  await lockTasks(
    db,
    parents.map((row) => row.parent_task_id),
  )
  await lockTasks(db, taskIds)
}

/** Sperrt Aufgaben nach Id; keine UUID heisst: gibt es nicht, das meldet das Laden danach. */
export async function lockTasks(
  db: Db,
  taskIds: ReadonlyArray<string | null | undefined>,
): Promise<void> {
  const ids = [...new Set(taskIds)].filter((id): id is string => !!id && UUID.test(id))
  if (ids.length === 0) return
  await db.query(`SELECT id FROM tasks WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [ids])
}
