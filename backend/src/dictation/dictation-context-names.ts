import { type EntityManager } from 'typeorm'

/**
 * Die Läden (nicht gelöscht) und Tags eines Mandanten, je nach Name sortiert.
 *
 * Gebraucht vom Aufteilen (Kontext für Claude) und vom Diktat mit Mikrofon
 * (Stichwörter für Deepgram, `docs/spec-diktat-stimme.md`, 5.1): eine Stelle,
 * eine Regel.
 */

type Db = Pick<EntityManager, 'query'>

export interface DictationContextNames {
  shops: Array<{ id: string; name: string }>
  tags: Array<{ id: string; name: string }>
}

export async function loadContextNames(
  db: Db,
  workspaceId: string,
): Promise<DictationContextNames> {
  const shops = await db.query<Array<{ id: string; name: string }>>(
    `SELECT id, name FROM shops WHERE workspace_id = $1 AND deleted_at IS NULL ORDER BY name, id`,
    [workspaceId],
  )
  const tags = await db.query<Array<{ id: string; name: string }>>(
    `SELECT id, name FROM tags WHERE workspace_id = $1 ORDER BY name, id`,
    [workspaceId],
  )
  return { shops, tags }
}
