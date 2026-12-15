import type { ShopKind, TaskPlaceDto } from '@planner/shared'
import type { EntityManager } from 'typeorm'

/**
 * Mögliche Orte von Aufgaben (`task_places`, Entwurf Orte, Paket O2): Lesen,
 * Ersetzen und die gemeinsame SQL-Bedingung «Aufgabe an diesem Ort».
 *
 * Ein eigenes Modul ohne Dienste, damit Aufgaben, Orte (Ladenmodus) und
 * Serien es benutzen können, ohne sich gegenseitig zu importieren.
 */

type Db = Pick<EntityManager, 'query'>

/**
 * «Diese Aufgabe kann man an diesem Ort erledigen» (Entwurf Orte, 7.6): offen,
 * nicht gelöscht, und der Ort ist ein möglicher Ort — oder ihr Gang-Ort bei
 * einem **ungeplanten** Gang (ohne Zeitblock, Beginn und Frist). Geplante
 * Gänge laufen über «Einkauf abschliessen» und die Heute-Karte; zählten sie
 * hier, stünde der Wocheneinkauf von nächster Woche schon heute unter
 * «Aufgaben hier». Unteraufgaben zählen mit.
 *
 * `t` ist die Aufgabe, `place` ein SQL-Ausdruck für die Id des Orts.
 */
export function taskAtPlaceCondition(t: string, place: string): string {
  return `(${t}.deleted_at IS NULL AND ${t}.completed_at IS NULL
    AND EXISTS (SELECT 1 FROM statuses tst
                 WHERE tst.id = ${t}.status_id AND tst.category NOT IN ('DONE', 'CANCELLED'))
    AND (EXISTS (SELECT 1 FROM task_places tpl WHERE tpl.task_id = ${t}.id AND tpl.shop_id = ${place})
         OR (${t}.shop_id = ${place}
             AND ${t}.earliest_start_at IS NULL AND ${t}.latest_end_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM time_blocks ttb WHERE ttb.task_id = ${t}.id))))`
}

/**
 * Die möglichen Orte je Aufgabe, nach Name (Gross/Klein egal). Orte im
 * Papierkorb bleiben mit `deleted: true` (E12).
 */
export async function loadTaskPlaces(
  db: Db,
  taskIds: readonly string[],
): Promise<Map<string, TaskPlaceDto[]>> {
  const map = new Map<string, TaskPlaceDto[]>()
  if (taskIds.length === 0) return map
  const rows = await db.query<
    Array<{
      task_id: string
      id: string
      name: string
      kind: ShopKind
      website_url: string | null
      deleted: boolean
    }>
  >(
    `SELECT tp.task_id, s.id, s.name, s.kind, s.website_url, (s.deleted_at IS NOT NULL) AS deleted
       FROM task_places tp
       JOIN shops s ON s.id = tp.shop_id
      WHERE tp.task_id = ANY($1::uuid[])
      ORDER BY tp.task_id, lower(s.name), s.id`,
    [taskIds],
  )
  for (const row of rows) {
    const place: TaskPlaceDto = {
      id: row.id,
      name: row.name,
      kind: row.kind,
      websiteUrl: row.website_url,
      deleted: row.deleted,
    }
    const list = map.get(row.task_id)
    if (list) list.push(place)
    else map.set(row.task_id, [place])
  }
  return map
}

/** Die Ids der möglichen Orte einer Aufgabe (auch Orte im Papierkorb). */
export async function taskPlaceIds(db: Db, taskId: string): Promise<string[]> {
  const rows = await db.query<Array<{ shop_id: string }>>(
    `SELECT shop_id FROM task_places WHERE task_id = $1 ORDER BY shop_id`,
    [taskId],
  )
  return rows.map((row) => row.shop_id)
}

/** Ersetzt die möglichen Orte einer Aufgabe ganz (geprüft ist schon). */
export async function replaceTaskPlaces(
  db: Db,
  workspaceId: string,
  taskId: string,
  placeIds: readonly string[],
): Promise<void> {
  await db.query(`DELETE FROM task_places WHERE task_id = $1 AND NOT (shop_id = ANY($2::uuid[]))`, [
    taskId,
    [...placeIds],
  ])
  if (placeIds.length > 0) {
    await db.query(
      `INSERT INTO task_places (task_id, shop_id, workspace_id)
       SELECT $1, unnest($2::uuid[]), $3
       ON CONFLICT (task_id, shop_id) DO NOTHING`,
      [taskId, [...placeIds], workspaceId],
    )
  }
}

/**
 * Die Ids aus `placeIds`, die es im Mandanten noch gibt (auch im Papierkorb) —
 * für den Nachfolger einer Serie: ein endgültig gelöschter Ort liesse das
 * Einfügen am Fremdschlüssel scheitern und mit ihm das ganze Abhaken.
 */
export async function existingPlaceIds(
  db: Db,
  workspaceId: string,
  placeIds: readonly string[],
): Promise<string[]> {
  if (placeIds.length === 0) return []
  const rows = await db.query<Array<{ id: string }>>(
    `SELECT id FROM shops WHERE workspace_id = $1 AND id::text = ANY($2::text[])`,
    [workspaceId, [...placeIds]],
  )
  return rows.map((row) => row.id)
}
