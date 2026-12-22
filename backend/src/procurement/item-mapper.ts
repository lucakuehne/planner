import {
  APP_TIMEZONE,
  isOrderRelevant,
  itemState,
  localDateOf,
  missingItemFields,
  normalizeNotNeeded,
  shipmentEventDate,
  shipmentState,
  type ItemShipmentLink,
  type ItemShipmentRefDto,
  type ItemShopDto,
  type PlainDate,
  type ProcurementItemDto,
  type ShipmentDirection,
  type ShipmentOutKind,
  type ShipmentStateInput,
  type ShopKind,
} from '@planner/shared'
import type { EntityManager } from 'typeorm'

type Db = Pick<EntityManager, 'query'>

/** Heute in Ortszeit — der Stichtag für Zustände und «Gang bis heute». */
export function todayLocal(): PlainDate {
  return localDateOf(new Date(), APP_TIMEZONE)
}

/**
 * SQL-Bedingung «Artikel im Zustand OPEN» für den Alias `alias`.
 *
 * Dieselbe Regel wie `itemState`, nur in SQL: nicht besorgt und ohne offene
 * Verknüpfung zu einer nicht gelöschten Sendung. Erledigte Verknüpfungen
 * spielen für OPEN keine Rolle (sie machen einen offenen Artikel nie zu
 * etwas anderem), und `OUT/SEND` zählt nie. Gebraucht für Zählungen, bei
 * denen es sich nicht lohnt, jeden Artikel als DTO zu laden.
 *
 * Bestellte Artikel (`ORDERED`, seit 22.12.2026) sind nicht offen: Sie
 * zählen weder im Ladenmodus noch bei «Ich bin bei …», Vervollständigen oder
 * den Zählern der Orte.
 */
export function openItemCondition(alias: string): string {
  return `(${alias}.deleted_at IS NULL AND ${alias}.acquired_at IS NULL
    AND NOT ${orderedItemCondition(alias)} AND NOT EXISTS (
    SELECT 1 FROM shipment_items osi
      JOIN shipments osh ON osh.id = osi.shipment_id
     WHERE osi.item_id = ${alias}.id AND osh.deleted_at IS NULL AND osh.done_at IS NULL
       AND NOT (osh.direction = 'OUT' AND osh.out_kind = 'SEND')))`
}

/**
 * SQL-Bedingung «die Bestellung zählt» für den Alias `alias` — dieselbe Regel
 * wie `isOrderRelevant`: bestellt seit dem letzten «auf die Liste». Sagt
 * nichts über besorgt oder unterwegs; das prüft der Aufrufer.
 */
export function orderedItemCondition(alias: string): string {
  return `(${alias}.ordered_at IS NOT NULL AND ${alias}.ordered_at >= ${alias}.listed_at)`
}

interface ItemRow {
  id: string
  name: string
  quantity: string | null
  note: string | null
  needed_by: string | null
  acquired_at: Date | null
  listed_at: Date
  ordered_at: Date | null
  ordered_shop_id: string | null
  /** Name des Bestellorts, `null` ohne Angabe oder im Papierkorb. */
  ordered_shop_name: string | null
  created_at: Date
  updated_at: Date
  not_needed: string[] | null
  /** Hat der Artikel Orte — auch solche im Papierkorb (E12)? */
  has_place: boolean
}

interface ItemShopRow {
  item_id: string
  shop_id: string
  shop_name: string
  shop_kind: ShopKind
  price_rappen: number | null
  url: string | null
  walk_rank: number | null
}

interface LinkRow {
  item_id: string
  quantity_note: string | null
  linked_at: Date
  shipment_id: string
  title: string
  direction: ShipmentDirection
  out_kind: ShipmentOutKind | null
  done_at: Date | null
  ready_at: Date | null
  expected_on: string | null
  pickup_until: string | null
  send_by: string | null
  ev_is_all_day: boolean | null
  ev_start_date: string | null
  ev_starts_at: Date | null
}

/**
 * Artikel als DTO — mit Läden (ohne gelöschte), relevanten Sendungen und dem
 * gerechneten Zustand. Reihenfolge wie `ids`; gelöschte oder fremde Ids
 * fallen still weg.
 *
 * Drei Abfragen für beliebig viele Artikel statt drei je Artikel: die Liste
 * lädt alle offenen auf einmal.
 */
export async function loadItemDtos(
  db: Db,
  workspaceId: string,
  ids: readonly string[],
  today: PlainDate,
): Promise<ProcurementItemDto[]> {
  if (ids.length === 0) return []
  const unique = [...new Set(ids)]

  const [items, shops, links] = await Promise.all([
    db.query<ItemRow[]>(
      `SELECT pi.id, pi.name, pi.quantity, pi.note, pi.needed_by, pi.acquired_at, pi.listed_at,
              pi.ordered_at, pi.ordered_shop_id, os.name AS ordered_shop_name,
              pi.created_at, pi.updated_at, pi.not_needed,
              EXISTS (SELECT 1 FROM procurement_item_shops ps WHERE ps.item_id = pi.id) AS has_place
         FROM procurement_items pi
         LEFT JOIN shops os ON os.id = pi.ordered_shop_id AND os.deleted_at IS NULL
        WHERE pi.workspace_id = $1 AND pi.id = ANY($2::uuid[]) AND pi.deleted_at IS NULL`,
      [workspaceId, unique],
    ),
    // Gelöschte Läden fallen weg — der nächste Laden rückt zum Hauptladen auf,
    // die Zeile bleibt aber für ein Wiederherstellen stehen.
    db.query<ItemShopRow[]>(
      `SELECT pis.item_id, pis.shop_id, s.name AS shop_name, s.kind AS shop_kind,
              pis.price_rappen, pis.url, pis.walk_rank
         FROM procurement_item_shops pis
         JOIN shops s ON s.id = pis.shop_id AND s.deleted_at IS NULL
        WHERE pis.workspace_id = $1 AND pis.item_id = ANY($2::uuid[])
        ORDER BY pis.item_id, pis.position`,
      [workspaceId, unique],
    ),
    // Nur Sendungen ausserhalb des Papierkorbs: eine gelöschte zählt für
    // keinen Artikel (Spez. 2.3). Ein gelöschter Termin ist kein Lieferfenster.
    db.query<LinkRow[]>(
      `SELECT si.item_id, si.quantity_note, si.created_at AS linked_at,
              sh.id AS shipment_id, sh.title, sh.direction, sh.out_kind, sh.done_at,
              sh.ready_at, sh.expected_on, sh.pickup_until, sh.send_by,
              ev.is_all_day AS ev_is_all_day, ev.start_date AS ev_start_date,
              ev.starts_at AS ev_starts_at
         FROM shipment_items si
         JOIN shipments sh ON sh.id = si.shipment_id AND sh.deleted_at IS NULL
         LEFT JOIN events ev ON ev.id = sh.event_id AND ev.deleted_at IS NULL
        WHERE si.workspace_id = $1 AND si.item_id = ANY($2::uuid[])
        ORDER BY si.created_at, sh.id`,
      [workspaceId, unique],
    ),
  ])

  const shopsByItem = groupBy(shops, (row) => row.item_id)
  const linksByItem = groupBy(links, (row) => row.item_id)
  const byId = new Map(items.map((row) => [row.id, row]))

  const out: ProcurementItemDto[] = []
  for (const id of ids) {
    const row = byId.get(id)
    if (!row) continue
    out.push(toItemDto(row, shopsByItem.get(id) ?? [], linksByItem.get(id) ?? [], today))
  }
  return out
}

function toItemDto(
  row: ItemRow,
  shopRows: readonly ItemShopRow[],
  linkRows: readonly LinkRow[],
  today: PlainDate,
): ProcurementItemDto {
  const item = { acquiredAt: row.acquired_at, listedAt: row.listed_at, orderedAt: row.ordered_at }
  const ordered = isOrderRelevant(item)
  const links: ItemShipmentLink[] = linkRows.map((link) => ({
    direction: link.direction,
    outKind: link.out_kind,
    doneAt: link.done_at,
    readyAt: link.ready_at,
    linkedAt: link.linked_at,
  }))

  /*
   * `position` ist die sichtbare Stelle, nicht die gespeicherte: liegt der
   * Hauptladen im Papierkorb, ist der nächste nun Stelle 0 — so zeigt die
   * Oberfläche ihn auch als Hauptladen, und ein Speichern der Liste schreibt
   * dieselbe Reihenfolge zurück.
   */
  const shops: ItemShopDto[] = shopRows.map((shop, index) => ({
    shopId: shop.shop_id,
    shopName: shop.shop_name,
    shopKind: shop.shop_kind,
    position: index,
    priceRappen: shop.price_rappen,
    url: shop.url,
    walkRank: shop.walk_rank,
  }))

  const listedAt = row.listed_at.getTime()
  const shipments: ItemShipmentRefDto[] = linkRows
    // Dieselbe Relevanz wie in `itemState`: offene immer, erledigte nur seit
    // dem letzten «auf die Liste», `OUT/SEND` nie.
    .filter(
      (link) =>
        !(link.direction === 'OUT' && link.out_kind === 'SEND') &&
        (link.done_at === null || link.linked_at.getTime() >= listedAt),
    )
    .map((link) => {
      const input: ShipmentStateInput = {
        direction: link.direction,
        doneAt: link.done_at,
        readyAt: link.ready_at,
        expectedOn: link.expected_on,
        pickupUntil: link.pickup_until,
        sendBy: link.send_by,
      }
      const eventDate =
        link.ev_starts_at !== null
          ? shipmentEventDate({
              isAllDay: link.ev_is_all_day ?? false,
              startDate: link.ev_start_date,
              startsAt: link.ev_starts_at,
            })
          : null
      return {
        shipmentId: link.shipment_id,
        title: link.title,
        direction: link.direction,
        outKind: link.out_kind,
        state: shipmentState(input, eventDate, today),
        quantityNote: link.quantity_note,
      }
    })

  const state = itemState(item, links)
  const notNeeded = normalizeNotNeeded(row.not_needed, 'PROCUREMENT_ITEM')
  return {
    id: row.id,
    name: row.name,
    quantity: row.quantity,
    note: row.note,
    neededBy: row.needed_by,
    acquiredAt: row.acquired_at?.toISOString() ?? null,
    listedAt: row.listed_at.toISOString(),
    orderedAt: ordered ? row.ordered_at!.toISOString() : null,
    orderedShopId: ordered && row.ordered_shop_name !== null ? row.ordered_shop_id : null,
    orderedShopName: ordered ? row.ordered_shop_name : null,
    state,
    mainShopId: shops[0]?.shopId ?? null,
    shops,
    shipments,
    // Vervollständigen (Entwurf Orte, 6.6): dieselbe Regel wie die Zählung.
    missing: missingItemFields({ state, hasPlace: row.has_place, notNeeded }),
    notNeeded,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const row of rows) {
    const k = key(row)
    const list = map.get(k)
    if (list) list.push(row)
    else map.set(k, [row])
  }
  return map
}
