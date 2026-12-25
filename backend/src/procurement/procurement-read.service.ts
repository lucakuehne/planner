import { Injectable } from '@nestjs/common'
import {
  APP_TIMEZONE,
  computeProcurementHints,
  isNeededSoon,
  isShipmentLate,
  itemState,
  shipmentDate,
  shipmentEventDate,
  shipmentState,
  summarizeProcurement,
  tripDateOf,
  type HintItem,
  type HintShipment,
  type HintTrip,
  type ItemShipmentLink,
  type OnlineCardDto,
  type PlainDate,
  type ShipmentChipDto,
  type ShipmentDirection,
  type ShipmentOutKind,
  type ShipmentStateInput,
  type ShopCardDto,
  type ShopKind,
  type TodayProcurementDto,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import type { Scope } from '../common/access-scope.service'

/** Eine offene Sendung samt allem, was Kalender und Heute über sie wissen müssen. */
interface OpenShipmentRow {
  id: string
  title: string
  direction: ShipmentDirection
  out_kind: ShipmentOutKind | null
  expected_on: string | null
  ready_at: Date | null
  pickup_until: string | null
  send_by: string | null
  /** Nur, wenn der Abhol- bzw. Abgabeort nicht gelöscht ist. */
  place_id: string | null
  place_name: string | null
  /** Nur, wenn der Termin nicht gelöscht ist. */
  event_id: string | null
  event_is_all_day: boolean | null
  event_start_date: string | null
  event_starts_at: Date | null
  covered_by_task: boolean
}

/** Eine offene Sendung, schon ausgewertet. */
interface OpenShipment {
  row: OpenShipmentRow
  input: ShipmentStateInput
  hint: HintShipment
}

interface OpenItemRow {
  id: string
  name: string
  needed_by: string | null
  acquired_at: Date | null
  listed_at: Date
  ordered_at: Date | null
}

interface ItemLinkRow extends Omit<ItemShipmentLink, 'linkedAt'> {
  item_id: string
  linked_at: Date
}

/** Ein offener Artikel mit seinem Hauptort (für «Online bestellen»). */
interface OpenItem extends HintItem {
  mainShopId: string | null
  mainShopKind: ShopKind | null
}

interface PlaceRow {
  id: string
  name: string
  kind: ShopKind
  website_url: string | null
}

interface TripRow {
  id: string
  title: string
  shop_id: string
  earliest_start_at: Date | null
  latest_end_at: Date | null
  first_block_starts_at: Date | null
  /** Frist der Aufgabe darüber, wenn der Gang ein Schritt ist. */
  parent_latest_end_at: Date | null
}

/**
 * «Offen» für eine Aufgabe: nicht gelöscht und nicht in einer abschliessenden
 * Kategorie. Abgebrochene Aufgaben tragen kein `completed_at`, deshalb reicht
 * die Spalte allein nicht.
 */
const OPEN_TASK = `t.deleted_at IS NULL AND t.completed_at IS NULL
  AND EXISTS (SELECT 1 FROM statuses st
               WHERE st.id = t.status_id AND st.category NOT IN ('DONE', 'CANCELLED'))`

/**
 * Die Lesesichten von Besorgen für Kalender, Heute und Briefing.
 *
 * Im `ProcurementCoreModule`, damit der Kalender ihn ohne Ringbezug sieht.
 * Liest nur — mit rohem SQL über die Tabellen, weil die Mapper von Artikeln
 * und Sendungen im `ProcurementModule` liegen und hier viel mehr lieferten,
 * als eine Marke oder ein Hinweis braucht.
 *
 * Offene Sendungen und offene Artikel sind im privaten Gebrauch wenige
 * Zeilen; sie werden ganz gelesen und in JS mit denselben reinen Funktionen
 * eingeteilt wie überall sonst (`shipmentState`, `itemState`). Eine zweite
 * Rechnung in SQL liefe früher oder später auseinander.
 */
@Injectable()
export class ProcurementReadService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Kalendermarken der Sendungen ohne Aufgabe und ohne Termin. Mit gesetztem
   * Tag-Filter leer — Sendungen haben keine Tags, und ein nach Tags
   * gefilterter Kalender zeigt nur, was diese Tags trägt.
   *
   * Eine Sendung an einer offenen Aufgabe oder an einem Termin hat keine
   * eigene Marke: sie steht schon über den Fälligkeits-Chip bzw. den Termin
   * im Kalender.
   */
  async shipmentChips(
    scope: Scope,
    from: PlainDate,
    to: PlainDate,
    today: PlainDate,
    filter: { tagIds?: string[] },
  ): Promise<ShipmentChipDto[]> {
    if (filter.tagIds?.length) return []

    const shipments = await this.openShipments(this.dataSource, scope.workspaceId, today)
    const inWindow = (date: string | null): date is PlainDate =>
      date !== null && date >= from && date <= to

    const chips: ShipmentChipDto[] = []
    for (const { row, input, hint } of shipments) {
      if (hint.coveredByTask || hint.coveredByEvent) continue

      let chip: Pick<ShipmentChipDto, 'kind' | 'date'> | null = null
      if (row.direction === 'OUT') {
        if (inWindow(row.send_by)) chip = { kind: 'SEND_BY', date: row.send_by }
      } else if (row.ready_at !== null) {
        if (inWindow(row.pickup_until)) chip = { kind: 'PICKUP_UNTIL', date: row.pickup_until }
      } else if (inWindow(row.expected_on)) {
        chip = { kind: 'EXPECTED', date: row.expected_on }
      }
      if (!chip) continue

      chips.push({
        shipmentId: row.id,
        title: row.title,
        date: chip.date,
        kind: chip.kind,
        direction: row.direction,
        // Ohne Termin (sonst keine Marke) zählt nur das eigene Datum.
        isOverdue: isShipmentLate(input, null, today),
      })
    }

    return chips.sort(
      (a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, 'de-CH'),
    )
  }

  /** Ladenkarten, Hinweise und die Zusammenfassung fürs Briefing. */
  async today(scope: Scope, today: PlainDate): Promise<TodayProcurementDto> {
    const db = this.dataSource
    const [shipments, items, trips, shops] = await Promise.all([
      this.openShipments(db, scope.workspaceId, today),
      this.openItems(db, scope.workspaceId),
      this.trips(db, scope.workspaceId),
      db.query<PlaceRow[]>(
        `SELECT id, name, kind, website_url FROM shops
          WHERE workspace_id = $1 AND deleted_at IS NULL`,
        [scope.workspaceId],
      ),
    ])

    const hintShipments = shipments.map((s) => s.hint)
    const dayOf = (trip: TripRow, latestEndAt: Date | null) =>
      tripDateOf({
        firstBlockStartsAt: trip.first_block_starts_at,
        earliestStartAt: trip.earliest_start_at,
        latestEndAt,
      })
    const datedTrips = trips.flatMap((trip) => {
      const tripDate = dayOf(trip, trip.latest_end_at)
      return tripDate === null ? [] : [{ trip, tripDate }]
    })
    /*
     * Ein Gang als Schritt («Einkauf Baumarkt» in «Kabel verlegen bis Freitag»)
     * hat oft kein eigenes Datum: Für den Hinweis gilt die Frist der Aufgabe
     * darüber, sonst riete er zu einem zweiten Gang.
     */
    const hintTrips = trips.flatMap((trip): HintTrip[] => {
      const tripDate = dayOf(trip, trip.latest_end_at ?? trip.parent_latest_end_at)
      return tripDate === null || tripDate < today ? [] : [{ shopId: trip.shop_id, tripDate }]
    })

    /*
     * Online gibt es keinen Einkauf zu planen: ein bald gebrauchter Artikel
     * mit Online-Hauptort steht unter «Online bestellen», nicht als «Kein
     * Einkauf geplant» (Entwurf Orte, 6.1).
     */
    const onlineItemIds = new Set(
      items.filter((item) => item.mainShopKind === 'ONLINE').map((item) => item.id),
    )
    const hints = computeProcurementHints(
      { shipments: hintShipments, items, trips: hintTrips },
      today,
    ).filter((hint) => !(hint.kind === 'NEEDED_UNPLANNED' && onlineItemIds.has(hint.itemId ?? '')))

    return {
      shopCards: this.shopCards(
        shops.filter((shop) => shop.kind === 'STORE'),
        shipments,
        items,
        datedTrips,
        today,
      ),
      onlineCards: onlineCards(shops, items, today),
      hints,
      summary: summarizeProcurement({ shipments: hintShipments, items }, today),
    }
  }

  // ── Intern ─────────────────────────────────────────────────────────────────

  /**
   * Alle offenen, nicht gelöschten Sendungen, mit Zustand und Abdeckung.
   *
   * Ein gelöschter Termin zählt weder als Abdeckung noch für den Tag; ein
   * gelöschter Ort ist kein Ort (die Sendung hat dann keinen Abholort mehr).
   */
  private async openShipments(
    db: Pick<EntityManager, 'query'>,
    workspaceId: string,
    today: PlainDate,
  ): Promise<OpenShipment[]> {
    const rows = await db.query<OpenShipmentRow[]>(
      `SELECT s.id, s.title, s.direction, s.out_kind, s.expected_on, s.ready_at,
              s.pickup_until, s.send_by,
              ps.id AS place_id, ps.name AS place_name,
              e.id AS event_id, e.is_all_day AS event_is_all_day,
              e.start_date AS event_start_date, e.starts_at AS event_starts_at,
              (s.task_id IS NOT NULL AND EXISTS (
                 SELECT 1 FROM tasks t WHERE t.id = s.task_id AND ${OPEN_TASK}
              )) AS covered_by_task
         FROM shipments s
         LEFT JOIN shops ps ON ps.id = s.pickup_shop_id AND ps.deleted_at IS NULL
         LEFT JOIN events e ON e.id = s.event_id AND e.deleted_at IS NULL
        WHERE s.workspace_id = $1 AND s.deleted_at IS NULL AND s.done_at IS NULL
        ORDER BY s.created_at, s.id`,
      [workspaceId],
    )

    return rows.map((row) => {
      const input: ShipmentStateInput = {
        direction: row.direction,
        doneAt: null,
        readyAt: row.ready_at,
        expectedOn: row.expected_on as PlainDate | null,
        pickupUntil: row.pickup_until as PlainDate | null,
        sendBy: row.send_by as PlainDate | null,
      }
      const eventDate =
        row.event_id && row.event_starts_at
          ? shipmentEventDate(
              {
                isAllDay: row.event_is_all_day ?? false,
                startDate: row.event_start_date as PlainDate | null,
                startsAt: row.event_starts_at,
              },
              APP_TIMEZONE,
            )
          : null
      const hint: HintShipment = {
        id: row.id,
        title: row.title,
        direction: row.direction,
        state: shipmentState(input, eventDate, today),
        date: shipmentDate(input, eventDate),
        pickupUntil: input.pickupUntil,
        sendBy: input.sendBy,
        placeName: row.place_name,
        coveredByTask: row.covered_by_task,
        coveredByEvent: row.event_id !== null,
      }
      return { row, input, hint }
    })
  }

  /**
   * Die noch nicht besorgten Artikel, die für Heute zählen können: mit
   * «bis»-Datum (Hinweis, Briefing) oder mit Laden (Ladenkarte).
   *
   * Der Zustand kommt aus `itemState` über die Verknüpfungen zu **nicht
   * gelöschten** Sendungen — ein Artikel unterwegs ist nicht «offen».
   */
  private async openItems(
    db: Pick<EntityManager, 'query'>,
    workspaceId: string,
  ): Promise<OpenItem[]> {
    const rows = await db.query<OpenItemRow[]>(
      `SELECT i.id, i.name, i.needed_by, i.acquired_at, i.listed_at, i.ordered_at
         FROM procurement_items i
        WHERE i.workspace_id = $1 AND i.deleted_at IS NULL AND i.acquired_at IS NULL
          AND (i.needed_by IS NOT NULL OR EXISTS (
                SELECT 1 FROM procurement_item_shops pis
                  JOIN shops sh ON sh.id = pis.shop_id AND sh.deleted_at IS NULL
                 WHERE pis.item_id = i.id))
        ORDER BY i.listed_at, i.id`,
      [workspaceId],
    )
    if (rows.length === 0) return []

    const ids = rows.map((row) => row.id)
    const [links, shops] = await Promise.all([
      db.query<ItemLinkRow[]>(
        `SELECT si.item_id, s.direction, s.out_kind AS "outKind", s.done_at AS "doneAt",
                s.ready_at AS "readyAt", si.created_at AS linked_at
           FROM shipment_items si
           JOIN shipments s ON s.id = si.shipment_id AND s.deleted_at IS NULL
          WHERE si.item_id = ANY($1::uuid[])`,
        [ids],
      ),
      db.query<Array<{ item_id: string; shop_id: string; shop_name: string; shop_kind: ShopKind }>>(
        `SELECT pis.item_id, pis.shop_id, sh.name AS shop_name, sh.kind AS shop_kind
           FROM procurement_item_shops pis
           JOIN shops sh ON sh.id = pis.shop_id AND sh.deleted_at IS NULL
          WHERE pis.item_id = ANY($1::uuid[])
          ORDER BY pis.item_id, pis.position`,
        [ids],
      ),
    ])

    const linksOf = groupBy(links, (link) => link.item_id)
    const shopsOf = groupBy(shops, (shop) => shop.item_id)

    return rows.map((row) => {
      const itemShops = shopsOf.get(row.id) ?? []
      return {
        id: row.id,
        name: row.name,
        state: itemState(
          { acquiredAt: row.acquired_at, listedAt: row.listed_at, orderedAt: row.ordered_at },
          (linksOf.get(row.id) ?? []).map((link) => ({
            direction: link.direction,
            outKind: link.outKind,
            doneAt: link.doneAt,
            readyAt: link.readyAt,
            linkedAt: link.linked_at,
          })),
        ),
        neededBy: row.needed_by as PlainDate | null,
        shopIds: itemShops.map((shop) => shop.shop_id),
        mainShopName: itemShops[0]?.shop_name ?? null,
        mainShopId: itemShops[0]?.shop_id ?? null,
        mainShopKind: itemShops[0]?.shop_kind ?? null,
      }
    })
  }

  /**
   * Offene Gänge: Aufgaben mit einem (nicht gelöschten) Laden. Der Tag kommt
   * später aus `tripDateOf` — frühester Zeitblock, sonst frühester Beginn,
   * sonst die Deadline.
   */
  private async trips(db: Pick<EntityManager, 'query'>, workspaceId: string): Promise<TripRow[]> {
    return db.query<TripRow[]>(
      `SELECT t.id, t.title, t.shop_id, t.earliest_start_at, t.latest_end_at,
              (SELECT min(tb.starts_at) FROM time_blocks tb WHERE tb.task_id = t.id)
                AS first_block_starts_at,
              p.latest_end_at AS parent_latest_end_at
         FROM tasks t
         JOIN shops sh ON sh.id = t.shop_id AND sh.deleted_at IS NULL
         LEFT JOIN tasks p ON p.id = t.parent_task_id AND p.deleted_at IS NULL
        WHERE t.workspace_id = $1 AND t.shop_id IS NOT NULL AND ${OPEN_TASK}`,
      [workspaceId],
    )
  }

  /**
   * Eine Karte je Laden mit einem Gang bis heute oder mit Paketen, die dort
   * abzuholen oder abzugeben sind. Mit Gang zuerst, dann nach offenen
   * Artikeln — der Laden, in dem man am meisten erledigen kann, steht oben.
   */
  private shopCards(
    shops: ReadonlyArray<{ id: string; name: string; kind: ShopKind }>,
    shipments: readonly OpenShipment[],
    items: readonly HintItem[],
    trips: ReadonlyArray<{ trip: TripRow; tripDate: PlainDate }>,
    today: PlainDate,
  ): ShopCardDto[] {
    // Der früheste Gang bis heute je Laden — auch ein verpasster: wer ihn
    // nicht gemacht hat, muss immer noch hin.
    const tripOf = new Map<string, { trip: TripRow; tripDate: PlainDate }>()
    for (const entry of trips) {
      if (entry.tripDate > today) continue
      const current = tripOf.get(entry.trip.shop_id)
      if (
        !current ||
        entry.tripDate < current.tripDate ||
        (entry.tripDate === current.tripDate && entry.trip.id < current.trip.id)
      ) {
        tripOf.set(entry.trip.shop_id, entry)
      }
    }

    const pickups = new Map<string, number>()
    const dropoffs = new Map<string, number>()
    for (const { row, hint } of shipments) {
      if (!row.place_id) continue
      if (hint.state === 'READY') increment(pickups, row.place_id)
      else if (row.direction === 'OUT') increment(dropoffs, row.place_id)
    }

    const openItems = new Map<string, number>()
    for (const item of items) {
      if (item.state !== 'OPEN') continue
      for (const shopId of new Set(item.shopIds)) increment(openItems, shopId)
    }

    const cards: ShopCardDto[] = []
    for (const shop of shops) {
      const trip = tripOf.get(shop.id) ?? null
      const card: ShopCardDto = {
        shopId: shop.id,
        shopName: shop.name,
        shopKind: shop.kind,
        openItems: openItems.get(shop.id) ?? 0,
        pickups: pickups.get(shop.id) ?? 0,
        dropoffs: dropoffs.get(shop.id) ?? 0,
        taskId: trip?.trip.id ?? null,
        taskTitle: trip?.trip.title ?? null,
        tripDate: trip?.tripDate ?? null,
      }
      if (trip || card.pickups > 0 || card.dropoffs > 0) cards.push(card)
    }

    return cards.sort(
      (a, b) =>
        Number(b.taskId !== null) - Number(a.taskId !== null) ||
        b.openItems - a.openItems ||
        a.shopName.localeCompare(b.shopName, 'de-CH'),
    )
  }
}

/**
 * Online-Orte mit offenen Artikeln, von denen mindestens einer bald gebraucht
 * wird (`isNeededSoon`) — nach
 * Name. Gezählt wird nach Hauptort, wie die Gruppen der Einkaufsliste.
 */
function onlineCards(
  shops: readonly PlaceRow[],
  items: readonly OpenItem[],
  today: PlainDate,
): OnlineCardDto[] {
  const cards: OnlineCardDto[] = []
  for (const shop of shops) {
    if (shop.kind !== 'ONLINE') continue
    const open = items.filter((item) => item.state === 'OPEN' && item.mainShopId === shop.id)
    const due = open.filter((item) => isNeededSoon(item.neededBy, today))
    if (due.length === 0) continue
    cards.push({
      shopId: shop.id,
      shopName: shop.name,
      websiteUrl: shop.website_url,
      openItems: open.length,
      dueItems: due.length,
    })
  }
  return cards.sort((a, b) => a.shopName.localeCompare(b.shopName, 'de-CH'))
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const k = key(row)
    const group = groups.get(k)
    if (group) group.push(row)
    else groups.set(k, [row])
  }
  return groups
}

function increment(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}
