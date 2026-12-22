import {
  isShipmentLate,
  itemState,
  shipmentDate,
  shipmentEventDate,
  shipmentState,
  tripDateOf,
  type EventStatus,
  type ItemShipmentLink,
  type ItemState,
  type PlainDate,
  type ShipmentDirection,
  type ShipmentDoneVia,
  type ShipmentDto,
  type ShipmentItemDto,
  type ShipmentOutKind,
  type ShipmentStateInput,
  type StatusCategory,
} from '@planner/shared'
import type { EntityManager } from 'typeorm'

/**
 * Sendungen als DTO — mit Laden, Ort, Termin, Gang, Artikeln und dem
 * gerechneten Zustand.
 *
 * Gelesen wird mit rohem SQL über den übergebenen Manager: so sieht eine
 * Antwort, die noch in der Transaktion entsteht, dieselben Zeilen wie die
 * Änderung selbst, und Läden, Termine und Aufgaben kommen in einem Zug statt
 * je Sendung einzeln.
 */

type Db = Pick<EntityManager, 'query'>

interface ShipmentDtoRow {
  id: string
  direction: ShipmentDirection
  out_kind: ShipmentOutKind | null
  title: string
  shop_alive_id: string | null
  shop_name: string | null
  order_ref: string | null
  carrier: string | null
  tracking: string | null
  expected_on: PlainDate | null
  ev_id: string | null
  ev_starts_at: Date | null
  ev_ends_at: Date | null
  ev_is_all_day: boolean | null
  ev_start_date: PlainDate | null
  ev_status: EventStatus | null
  pickup_alive_id: string | null
  pickup_shop_name: string | null
  ready_at: Date | null
  pickup_until: PlainDate | null
  send_by: PlainDate | null
  replace_needed: boolean
  t_id: string | null
  t_title: string | null
  t_category: StatusCategory | null
  t_latest_end_at: Date | null
  t_earliest_start_at: Date | null
  t_first_block_starts_at: Date | null
  task_generated: boolean
  done_at: Date | null
  done_via: ShipmentDoneVia | null
  note: string | null
  sibling_count: number
  created_at: Date
  updated_at: Date
}

interface ShipmentItemRow {
  shipment_id: string
  item_id: string
  quantity_note: string | null
  name: string
  quantity: string | null
  acquired_at: Date | null
  listed_at: Date
  ordered_at: Date | null
}

/**
 * Reihenfolge wie `ids`; Ids, die es im Mandanten nicht gibt, fallen weg.
 *
 * Gelöschte Sendungen liefert die Funktion mit (der Aufrufer entscheidet);
 * gelöschte Läden, Termine, Aufgaben und Artikel verschwinden aus dem DTO.
 */
export async function loadShipmentDtos(
  db: Db,
  workspaceId: string,
  ids: readonly string[],
  today: PlainDate,
): Promise<ShipmentDto[]> {
  if (ids.length === 0) return []
  const unique = [...new Set(ids)]

  const rows = await db.query<ShipmentDtoRow[]>(
    `SELECT s.id, s.direction, s.out_kind, s.title,
            sh.id AS shop_alive_id, sh.name AS shop_name,
            s.order_ref, s.carrier, s.tracking, s.expected_on,
            e.id AS ev_id, e.starts_at AS ev_starts_at, e.ends_at AS ev_ends_at,
            e.is_all_day AS ev_is_all_day, e.start_date AS ev_start_date,
            e.event_status AS ev_status,
            ps.id AS pickup_alive_id, ps.name AS pickup_shop_name,
            s.ready_at, s.pickup_until, s.send_by, s.replace_needed,
            t.id AS t_id, t.title AS t_title, st.category AS t_category,
            t.latest_end_at AS t_latest_end_at, t.earliest_start_at AS t_earliest_start_at,
            (SELECT min(b.starts_at) FROM time_blocks b WHERE b.task_id = t.id)
              AS t_first_block_starts_at,
            s.task_generated, s.done_at, s.done_via, s.note,
            (SELECT count(*)::int FROM shipments o
              WHERE s.order_ref IS NOT NULL
                AND o.workspace_id = s.workspace_id
                AND o.id <> s.id
                AND o.deleted_at IS NULL
                AND lower(o.order_ref) = lower(s.order_ref)) AS sibling_count,
            s.created_at, s.updated_at
       FROM shipments s
       LEFT JOIN shops sh ON sh.id = s.shop_id AND sh.deleted_at IS NULL
       LEFT JOIN shops ps ON ps.id = s.pickup_shop_id AND ps.deleted_at IS NULL
       LEFT JOIN events e ON e.id = s.event_id AND e.deleted_at IS NULL
       LEFT JOIN tasks t ON t.id = s.task_id AND t.deleted_at IS NULL
       LEFT JOIN statuses st ON st.id = t.status_id
      WHERE s.workspace_id = $1 AND s.id = ANY($2::uuid[])`,
    [workspaceId, unique],
  )

  const itemRows = await db.query<ShipmentItemRow[]>(
    `SELECT si.shipment_id, si.item_id, si.quantity_note,
            i.name, i.quantity, i.acquired_at, i.listed_at, i.ordered_at
       FROM shipment_items si
       JOIN procurement_items i ON i.id = si.item_id AND i.deleted_at IS NULL
      WHERE si.shipment_id = ANY($1::uuid[])
      ORDER BY si.created_at ASC, lower(i.name) ASC, si.item_id ASC`,
    [unique],
  )
  const links = await loadItemLinks(db, [...new Set(itemRows.map((row) => row.item_id))])

  const itemsByShipment = new Map<string, ShipmentItemDto[]>()
  for (const row of itemRows) {
    const list = itemsByShipment.get(row.shipment_id) ?? []
    list.push({
      itemId: row.item_id,
      name: row.name,
      quantity: row.quantity,
      quantityNote: row.quantity_note,
      state: itemState(
        { acquiredAt: row.acquired_at, listedAt: row.listed_at, orderedAt: row.ordered_at },
        links.get(row.item_id) ?? [],
      ),
    })
    itemsByShipment.set(row.shipment_id, list)
  }

  const byId = new Map(rows.map((row) => [row.id, toShipmentDto(row, itemsByShipment, today)]))
  return ids.map((id) => byId.get(id)).filter((dto): dto is ShipmentDto => dto !== undefined)
}

function toShipmentDto(
  row: ShipmentDtoRow,
  itemsByShipment: Map<string, ShipmentItemDto[]>,
  today: PlainDate,
): ShipmentDto {
  const stateInput: ShipmentStateInput = {
    direction: row.direction,
    doneAt: row.done_at,
    readyAt: row.ready_at,
    expectedOn: row.expected_on,
    pickupUntil: row.pickup_until,
    sendBy: row.send_by,
  }
  const event =
    row.ev_id && row.ev_starts_at && row.ev_ends_at && row.ev_status
      ? {
          id: row.ev_id,
          startsAt: row.ev_starts_at.toISOString(),
          endsAt: row.ev_ends_at.toISOString(),
          isAllDay: row.ev_is_all_day ?? false,
          status: row.ev_status,
        }
      : null
  const eventDate = row.ev_starts_at
    ? shipmentEventDate({
        isAllDay: row.ev_is_all_day ?? false,
        startDate: row.ev_start_date,
        startsAt: row.ev_starts_at,
      })
    : null

  return {
    id: row.id,
    direction: row.direction,
    outKind: row.out_kind,
    title: row.title,
    shopId: row.shop_alive_id,
    shopName: row.shop_name,
    orderRef: row.order_ref,
    carrier: row.carrier,
    tracking: row.tracking,
    expectedOn: row.expected_on,
    event,
    date: shipmentDate(stateInput, eventDate),
    pickupShopId: row.pickup_alive_id,
    pickupShopName: row.pickup_shop_name,
    readyAt: iso(row.ready_at),
    pickupUntil: row.pickup_until,
    sendBy: row.send_by,
    replaceNeeded: row.replace_needed,
    task:
      row.t_id && row.t_title !== null && row.t_category
        ? {
            id: row.t_id,
            title: row.t_title,
            statusCategory: row.t_category,
            latestEndAt: iso(row.t_latest_end_at),
            tripDate: tripDateOf({
              firstBlockStartsAt: row.t_first_block_starts_at,
              earliestStartAt: row.t_earliest_start_at,
              latestEndAt: row.t_latest_end_at,
            }),
          }
        : null,
    taskGenerated: row.task_generated,
    doneAt: iso(row.done_at),
    doneVia: row.done_via,
    state: shipmentState(stateInput, eventDate, today),
    isLate: isShipmentLate(stateInput, eventDate, today),
    items: itemsByShipment.get(row.id) ?? [],
    siblingCount: Number(row.sibling_count ?? 0),
    note: row.note,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }
}

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null
}

// ── Artikelzustände ──────────────────────────────────────────────────────────

/**
 * Die Verknüpfungen der Artikel zu **nicht gelöschten** Sendungen — eine
 * Sendung im Papierkorb zählt für keinen Artikel (`itemState`).
 */
export async function loadItemLinks(
  db: Db,
  itemIds: readonly string[],
): Promise<Map<string, ItemShipmentLink[]>> {
  const result = new Map<string, ItemShipmentLink[]>()
  if (itemIds.length === 0) return result
  const rows = await db.query<
    Array<{
      item_id: string
      direction: ShipmentDirection
      out_kind: ShipmentOutKind | null
      done_at: Date | null
      ready_at: Date | null
      linked_at: Date
    }>
  >(
    `SELECT si.item_id, s.direction, s.out_kind, s.done_at, s.ready_at, si.created_at AS linked_at
       FROM shipment_items si
       JOIN shipments s ON s.id = si.shipment_id AND s.deleted_at IS NULL
      WHERE si.item_id = ANY($1::uuid[])`,
    [[...new Set(itemIds)]],
  )
  for (const row of rows) {
    const list = result.get(row.item_id) ?? []
    list.push({
      direction: row.direction,
      outKind: row.out_kind,
      doneAt: row.done_at,
      readyAt: row.ready_at,
      linkedAt: row.linked_at,
    })
    result.set(row.item_id, list)
  }
  return result
}

/**
 * Der gerechnete Zustand der (nicht gelöschten) Artikel.
 *
 * Für `changedItemIds`: der Dienst nimmt den Stand vor und nach einer
 * Handlung und meldet, was sich unterscheidet — so muss keine Handlung
 * einzeln wissen, welche Artikel sie mittelbar verändert.
 */
export async function loadItemStates(
  db: Db,
  itemIds: readonly string[],
): Promise<Map<string, ItemState>> {
  const result = new Map<string, ItemState>()
  if (itemIds.length === 0) return result
  const ids = [...new Set(itemIds)]
  const rows = await db.query<
    Array<{ id: string; acquired_at: Date | null; listed_at: Date; ordered_at: Date | null }>
  >(
    `SELECT id, acquired_at, listed_at, ordered_at FROM procurement_items
      WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`,
    [ids],
  )
  const links = await loadItemLinks(db, ids)
  for (const row of rows) {
    result.set(
      row.id,
      itemState(
        { acquiredAt: row.acquired_at, listedAt: row.listed_at, orderedAt: row.ordered_at },
        links.get(row.id) ?? [],
      ),
    )
  }
  return result
}

/** Die Artikel, deren Zustand sich zwischen zwei Ständen unterscheidet. */
export function changedItemStates(
  before: Map<string, ItemState>,
  after: Map<string, ItemState>,
): string[] {
  const ids = new Set([...before.keys(), ...after.keys()])
  return [...ids].filter((id) => before.get(id) !== after.get(id)).sort()
}
