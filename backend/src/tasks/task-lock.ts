import type { EntityManager } from 'typeorm'

type Db = Pick<EntityManager, 'query'>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Die eine Sperre für den Aufgabengraphen eines Mandanten, bis zum Ende der
 * Transaktion. **Wer mehr als eine Aufgabe sperrt oder schreibt oder eine
 * Abhängigkeit ändert, nimmt zuerst sie.**
 *
 * Ein Abschluss trifft die Eltern, die Nachfolger (Wartezeit) und deren
 * Sendungen; über Kreuz in zwei Elternaufgaben gäbe es dafür keine
 * Zeilenreihenfolge, die nie verklemmt. Reihenfolge überall:
 *
 * **Graph → Aufgaben (Eltern, Schritt, Nachfolger) → Reihenfolge
 * (`task-order`) → Termin → Sendung → Artikel.**
 *
 * Vorlagen mit ihren Schritten gehören zum Graphen: Wer sie überschreibt oder
 * löscht, nimmt zuerst sie und erst danach die Zeilen der Vorlage. So sieht das
 * Anwenden nie eine halb geänderte.
 *
 * Reine Feldänderungen an einer Aufgabe brauchen sie nicht. Mehrfach genommen
 * kostet sie nichts.
 */
export async function lockTaskGraph(db: Db, workspaceId: string): Promise<void> {
  await db.query(`SELECT pg_advisory_xact_lock(hashtextextended('task-graph:' || $1::text, 0))`, [
    workspaceId,
  ])
}

/** Für Wege, die nur die Aufgaben kennen; mehrere Mandanten in fester Folge. */
async function lockGraphsOf(db: Db, taskIds: readonly string[]): Promise<void> {
  const rows = await db.query<Array<{ workspace_id: string }>>(
    `SELECT DISTINCT workspace_id FROM tasks WHERE id = ANY($1::uuid[]) ORDER BY workspace_id`,
    [taskIds],
  )
  for (const row of rows) await lockTaskGraph(db, row.workspace_id)
}

/**
 * Sperrt eine Aufgabe samt ihrer Elternaufgabe bis zum Ende der Transaktion,
 * **zuerst die Eltern, dann der Schritt**. Danach neu lesen.
 *
 * Erledigen und Öffnen eines Schritts können die Elternaufgabe mitnehmen
 * (Selbstabschluss). Ohne die gemeinsame Sperre sähen zwei gleichzeitig
 * erledigte letzte Schritte je den anderen noch offen, und die Elternaufgabe
 * bliebe offen.
 *
 * `nextParentId`: die Elternaufgabe, unter die der Schritt eben umzieht. Auch
 * Zeilen im Papierkorb werden gesperrt (Wiederherstellen).
 */
export async function lockTaskWithParent(
  db: Db,
  taskId: string,
  nextParentId?: string | null,
): Promise<void> {
  await lockTasksWithParents(db, [taskId], nextParentId)
}

/**
 * Sperrt mehrere Aufgaben samt ihren Elternaufgaben, zuerst alle Eltern. Auch
 * für Sendungen, deren Gang ein Schritt sein kann: Mit ihm schliesst oder
 * öffnet sich vielleicht seine Elternaufgabe.
 */
export async function lockTasksWithParents(
  db: Db,
  taskIds: readonly string[],
  nextParentId?: string | null,
): Promise<void> {
  const ids = uuidsOf(taskIds)
  if (ids.length === 0) return
  await lockGraphsOf(db, ids)
  // Erst unter der Graph-Sperre gelesen: Umhängen kann jetzt niemand mehr.
  const parents = await db.query<Array<{ parent_task_id: string }>>(
    `SELECT DISTINCT parent_task_id FROM tasks
      WHERE id = ANY($1::uuid[]) AND parent_task_id IS NOT NULL`,
    [ids],
  )
  await lockRows(db, uuidsOf([...parents.map((row) => row.parent_task_id), nextParentId]))
  await lockRows(db, ids)
}

/** Sperrt Aufgaben nach Id; keine UUID heisst: gibt es nicht, das meldet das Laden danach. */
export async function lockTasks(
  db: Db,
  taskIds: ReadonlyArray<string | null | undefined>,
): Promise<void> {
  const ids = uuidsOf(taskIds)
  if (ids.length === 0) return
  await lockGraphsOf(db, ids)
  await lockRows(db, ids)
}

async function lockRows(db: Db, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  await db.query(`SELECT id FROM tasks WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [ids])
}

function uuidsOf(ids: ReadonlyArray<string | null | undefined>): string[] {
  return [...new Set(ids)].filter((id): id is string => !!id && UUID.test(id))
}
