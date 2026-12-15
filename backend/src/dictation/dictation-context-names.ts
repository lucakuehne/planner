import { type ShopKind } from '@planner/shared'
import { type EntityManager } from 'typeorm'

/**
 * Die Orte (nicht gelöscht) und Tags eines Mandanten, je nach Name sortiert.
 *
 * Gebraucht vom Aufteilen (Kontext für Claude) und vom Diktat mit Mikrofon
 * (Stichwörter für Deepgram, `docs/spec-diktat-stimme.md`, 5.1): eine Stelle,
 * eine Regel.
 *
 * Seit den Orten im Diktat (Paket D1 des Entwurfs Orte, 10.2) wächst die
 * Liste mit Orten, die nur Aufgaben oder Termine haben. Deshalb gehen nur die
 * **60 zuletzt benutzten** Orte mit (zuletzt angelegt, an einer Besorgung,
 * Aufgabe, einem Termin oder einer Sendung); geordnet werden sie danach nach
 * Name. Ein Ort ausserhalb der 60 wird beim Diktat als neuer Ort vorgeschlagen
 * und beim Übernehmen über seinen Namen gefunden (nicht doppelt angelegt).
 */

type Db = Pick<EntityManager, 'query'>

/** So viele Orte nennt der Kontext höchstens. */
export const CONTEXT_PLACES_MAX = 60

export interface DictationContextNames {
  /** Alle Orte, nach Name: zum Auflösen der gesagten Namen in den Karten. */
  shops: Array<{ id: string; name: string; kind: ShopKind }>
  /** Die 60 zuletzt benutzten, nach Name: für den Kontext an Claude und die Stichwörter. */
  recentShops: Array<{ id: string; name: string; kind: ShopKind }>
  tags: Array<{ id: string; name: string }>
}

export async function loadContextNames(
  db: Db,
  workspaceId: string,
): Promise<DictationContextNames> {
  const shops = await db.query<Array<{ id: string; name: string; kind: ShopKind }>>(
    `SELECT id, name, kind FROM shops
      WHERE workspace_id = $1 AND deleted_at IS NULL
      ORDER BY name, id`,
    [workspaceId],
  )
  const recentShops = await db.query<Array<{ id: string; name: string; kind: ShopKind }>>(
    `SELECT id, name, kind FROM (
       SELECT s.id, s.name, s.kind,
              GREATEST(
                s.created_at,
                (SELECT max(pis.created_at) FROM procurement_item_shops pis WHERE pis.shop_id = s.id),
                (SELECT max(tp.created_at) FROM task_places tp WHERE tp.shop_id = s.id),
                (SELECT max(t.created_at) FROM tasks t WHERE t.shop_id = s.id),
                (SELECT max(e.updated_at) FROM events e WHERE e.place_id = s.id),
                (SELECT max(sh.created_at) FROM shipments sh
                  WHERE sh.shop_id = s.id OR sh.pickup_shop_id = s.id)
              ) AS used_at
         FROM shops s
        WHERE s.workspace_id = $1 AND s.deleted_at IS NULL
        ORDER BY used_at DESC, s.id
        LIMIT $2
     ) recent
     ORDER BY name, id`,
    [workspaceId, CONTEXT_PLACES_MAX],
  )
  const tags = await db.query<Array<{ id: string; name: string }>>(
    `SELECT id, name FROM tags WHERE workspace_id = $1 ORDER BY name, id`,
    [workspaceId],
  )
  return { shops, recentShops, tags }
}

/** Der Name eines Orts im Kontext an Claude: Online-Orte mit «(online)». */
export function contextPlaceName(shop: { name: string; kind: ShopKind }): string {
  return shop.kind === 'ONLINE' ? `${shop.name} (online)` : shop.name
}
