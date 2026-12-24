import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import {
  APP_TIMEZONE,
  defaultShipmentTitle,
  localDateOf,
  shipmentEventDate,
  shipmentState,
  type CreateReturnRequest,
  type CreateShipmentRequest,
  type DeliveryWindowRequest,
  type ItemState,
  type MarkShipmentReadyRequest,
  type MergeShipmentRequest,
  type PlainDate,
  type PlanErrandRequest,
  type ProcurementUndoDto,
  type SetShipmentDoneRequest,
  type ShipmentActionResultDto,
  type ShipmentDirection,
  type ShipmentDto,
  type ShipmentFilter,
  type ShipmentItemInput,
  type ShipmentPageDto,
  type ShipmentState,
  type SplitShipmentRequest,
  type UpdateShipmentRequest,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import { ActivityService } from '../activity/activity.service'
import type { ActivityChange } from '../activity/activity-log.entity'
import {
  ChangeFeedService,
  systemWriteContext,
  type WriteContext,
} from '../activity/change-feed.service'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { escapeLike } from '../common/like'
import { EventsService } from '../events/events.service'
import { lockTaskGraph } from '../tasks/task-lock'
import { ErrandTaskService } from './errand-task.service'
import { Shipment } from './shipment.entity'
import {
  isOpenTask,
  lockItems,
  lockShipments,
  ShipmentEffectsService,
  type ShipmentRow,
} from './shipment-effects.service'
import { changedItemStates, loadItemStates, loadShipmentDtos } from './shipment-mapper'

type Db = Pick<EntityManager, 'query'>

/** Felder, deren Änderung im Verlauf steht. */
const LOGGED_FIELDS = [
  'title',
  'outKind',
  'shopId',
  'orderRef',
  'carrier',
  'tracking',
  'expectedOn',
  'pickupShopId',
  'pickupUntil',
  'sendBy',
  'replaceNeeded',
  'note',
  'taskId',
] as const

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Was eine Handlung in der Transaktion ermittelt; das DTO entsteht nach dem Commit. */
export interface ShipmentCreateOutcome {
  workspaceId: string
  shipmentId: string
  createdId: string | null
  undo: ProcurementUndoDto | null
  changedItemIds: string[]
  taskId: string | null
  taskCreated: boolean
}
type Outcome = ShipmentCreateOutcome

interface ItemRow {
  id: string
  name: string
  acquired_at: Date | null
}

interface LinkRow {
  item_id: string
  quantity_note: string | null
  created_at: Date
}

/**
 * Sendungen: anlegen, ändern, aufteilen, bereit, erledigt, Rücksendung,
 * Lieferfenster. Jede Handlung antwortet mit ihrem `undo`.
 *
 * Jede Handlung ist **eine** Transaktion. Gesperrt wird in der globalen
 * Reihenfolge Aufgabe → Termin → Sendung(en) → Artikel (siehe
 * `ShipmentEffectsService`); Änderungen an anderen Objekten (Artikel, Gänge,
 * Lieferfenster) melden sich mit Herkunft `SYSTEM`.
 *
 * `changedItemIds` rechnet der Dienst aus dem Zustand der betroffenen
 * Artikel vor und nach der Handlung — so muss keine Handlung einzeln wissen,
 * welche Artikel sie mittelbar verändert (ein Paket «bereit» macht seine
 * Artikel «abholbereit», ohne sie anzufassen).
 */
@Injectable()
export class ShipmentsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly changeFeed: ChangeFeedService,
    private readonly effects: ShipmentEffectsService,
    private readonly errands: ErrandTaskService,
    private readonly events: EventsService,
  ) {}

  // ── Lesen ──────────────────────────────────────────────────────────────────

  /**
   * Offene Sendungen werden ganz gelesen und in JS eingeteilt — der Zustand
   * ist gerechnet (überfällig wird man ohne Schreibvorgang), und es sind nie
   * viele. Erledigte kommen seitenweise per SQL.
   */
  async list(ctx: AuthContext, filter: ShipmentFilter): Promise<ShipmentPageDto> {
    const scope = await this.scopes.forUser(ctx)
    const ws = scope.workspaceId
    const today = todayLocal()
    const { clauses, params } = this.filterClauses(ws, filter)

    const allOpen = await this.openStates(ws, [], [ws])
    const counts = { READY: 0, EXPECTED: 0, TO_SEND: 0 }
    for (const row of allOpen) {
      if (row.state === 'READY') counts.READY++
      else if (row.state === 'TO_SEND') counts.TO_SEND++
      else if (row.state === 'EXPECTED' || row.state === 'OVERDUE') counts.EXPECTED++
    }

    if (filter.tab === 'DONE') {
      const limit = filter.limit ?? 50
      const where = [...clauses, 's.done_at IS NOT NULL']
      const cursor = decodeCursor(filter.cursor)
      if (cursor) {
        params.push(cursor.doneAt, cursor.id)
        where.push(
          `(s.done_at, s.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`,
        )
      }
      const rows = await this.dataSource.query<Array<{ id: string; done_at_text: string }>>(
        `SELECT s.id, s.done_at::text AS done_at_text
           FROM shipments s
          WHERE ${where.join(' AND ')}
          ORDER BY s.done_at DESC, s.id DESC
          LIMIT ${limit + 1}`,
        params,
      )
      const hasMore = rows.length > limit
      const page = hasMore ? rows.slice(0, limit) : rows
      const last = page[page.length - 1]
      return {
        items: await loadShipmentDtos(
          this.dataSource,
          ws,
          page.map((row) => row.id),
          today,
        ),
        nextCursor: hasMore && last ? encodeCursor(last.done_at_text, last.id) : null,
        counts,
      }
    }

    const filtered =
      clauses.length > 2 ? await this.openStates(ws, clauses.slice(2), params) : allOpen
    const wanted = (state: ShipmentState): boolean => {
      switch (filter.tab) {
        case 'READY':
          return state === 'READY'
        case 'EXPECTED':
          return state === 'EXPECTED' || state === 'OVERDUE'
        case 'TO_SEND':
          return state === 'TO_SEND'
        default:
          return true
      }
    }
    const ids = filtered
      .filter((row) => wanted(row.state))
      .sort(
        (a, b) =>
          compareDates(a.date, b.date) || a.createdAt - b.createdAt || a.id.localeCompare(b.id),
      )
      .map((row) => row.id)
    return {
      items: await loadShipmentDtos(this.dataSource, ws, ids, today),
      nextCursor: null,
      counts,
    }
  }

  async get(ctx: AuthContext, shipmentId: string): Promise<ShipmentDto> {
    const scope = await this.scopes.forUser(ctx)
    const rows = await this.dataSource.query<Array<{ workspace_id: string }>>(
      `SELECT workspace_id FROM shipments WHERE id = $1 AND deleted_at IS NULL`,
      [shipmentId],
    )
    const row = rows[0]
    if (!row) throw new NotFoundException('Diese Sendung gibt es nicht.')
    scope.assertCanRead(row.workspace_id)
    const [dto] = await loadShipmentDtos(
      this.dataSource,
      row.workspace_id,
      [shipmentId],
      todayLocal(),
    )
    if (!dto) throw new NotFoundException('Diese Sendung gibt es nicht.')
    return dto
  }

  // ── Anlegen und Ändern ─────────────────────────────────────────────────────

  /** Folge 1 («Bestellt»). 409 `ITEM_ACQUIRED` bei IN mit besorgtem Artikel. */
  async create(ctx: AuthContext, request: CreateShipmentRequest): Promise<ShipmentActionResultDto> {
    return this.toResult(
      await this.changeFeed.inTransaction((wc) => this.createWithin(ctx, wc, request)),
    )
  }

  /**
   * Anlegen in einer **bestehenden** Transaktion — der Weg der
   * Diktat-Erfassung. Dieselben Prüfungen wie `create`; Gang-Aufgabe
   * (`planTask`) und Meldungen der Artikel entstehen hier mit. Die DTOs lädt
   * der Aufrufer erst nach dem Commit.
   */
  async createWithin(
    ctx: AuthContext,
    wc: WriteContext,
    request: CreateShipmentRequest,
  ): Promise<ShipmentCreateOutcome> {
    const db = wc.manager
    const scope = await this.scopes.forUser(ctx, db)
    // Angelegt wird immer im eigenen Mandanten — wer dort nur lesen darf, nicht.
    scope.assertCanWrite(scope.workspaceId)
    const ws = scope.workspaceId
    // Vor Artikeln und Sendung: Am Schluss entsteht vielleicht noch ein Gang.
    await lockTaskGraph(db, ws)
    const direction = request.direction
    const outKind = direction === 'OUT' ? (request.outKind ?? 'SEND') : null
    const isIn = direction === 'IN'

    const shopName = request.shopId ? await this.shopName(db, ws, request.shopId) : null
    const pickupShopId = request.pickupShopId ?? null
    if (pickupShopId) await this.shopName(db, ws, pickupShopId)

    const inputs = dedupeItems(request.items ?? [])
    const itemIds = inputs.map((input) => input.itemId)
    await lockItems(db, itemIds)
    const items = await this.loadItems(db, ws, itemIds)
    // OUT darf Besorgtes enthalten (Rücksendung, Geschenk) — nur bestellen nicht.
    if (isIn) assertNotAcquired(items, itemIds)
    const before = await loadItemStates(db, itemIds)

    const title =
      request.title ??
      defaultShipmentTitle({
        direction,
        outKind,
        shopName,
        itemNames: itemIds.map((id) => items.get(id)!.name),
      })
    const repo = db.getRepository(Shipment)
    const saved = await repo.save(
      repo.create({
        workspaceId: ws,
        direction,
        outKind,
        title,
        shopId: request.shopId ?? null,
        orderRef: blankToNull(request.orderRef),
        carrier: blankToNull(request.carrier),
        tracking: blankToNull(request.tracking),
        expectedOn: isIn ? (request.expectedOn ?? null) : null,
        eventId: null,
        pickupShopId,
        readyAt: isIn && request.readyAt ? new Date(request.readyAt) : null,
        pickupUntil: isIn ? (request.pickupUntil ?? null) : null,
        sendBy: isIn ? null : (request.sendBy ?? null),
        replaceNeeded: outKind === 'RETURN' ? (request.replaceNeeded ?? false) : false,
        taskId: null,
        taskGenerated: false,
        doneAt: null,
        doneVia: null,
        doneEffects: null,
        note: blankToNull(request.note),
      }),
    )
    await insertLinks(
      db,
      saved.id,
      ws,
      inputs.map((input) => ({
        itemId: input.itemId,
        quantityNote: blankToNull(input.quantityNote),
      })),
    )

    await this.changeFeed.record(ctx, wc, {
      entityType: 'SHIPMENT',
      entityId: saved.id,
      action: 'created',
      workspaceId: ws,
    })
    const sys = systemWriteContext(wc)
    await this.recordItems(ctx, sys, ws, itemIds, 'updated')

    // Abholen bzw. Abgeben gleich mit einplanen (Folge 6 beim Anlegen).
    let task: { taskId: string; created: boolean } | null = null
    if (request.planTask) {
      if (isIn && saved.readyAt) {
        task = await this.errands.attachOrCreate(ctx, wc, saved.id, {
          placeShopId: pickupShopId,
          deadline: saved.pickupUntil,
        })
      } else if (!isIn && pickupShopId) {
        task = await this.errands.attachOrCreate(ctx, wc, saved.id, {
          placeShopId: pickupShopId,
          deadline: saved.sendBy,
        })
      }
    }

    const changed = await this.announceChangedItems(ctx, wc, ws, before, itemIds, itemIds)
    return {
      workspaceId: ws,
      shipmentId: saved.id,
      createdId: null,
      undo: { kind: 'DELETE_SHIPMENT', shipmentId: saved.id },
      changedItemIds: changed,
      taskId: task?.taskId ?? null,
      taskCreated: task?.created ?? false,
    }
  }

  /**
   * 409 `WRONG_DIRECTION` bei richtungsfremden Feldern, `ITEM_ACQUIRED` bei
   * neu verknüpften besorgten Artikeln (IN).
   */
  async update(
    ctx: AuthContext,
    shipmentId: string,
    request: UpdateShipmentRequest,
  ): Promise<ShipmentDto> {
    await this.changeFeed.inTransaction((wc) => this.updateWithin(ctx, wc, shipmentId, request))
    return this.get(ctx, shipmentId)
  }

  /** Ändern in einer bestehenden Transaktion (Diktat) — Verhalten wie `update`. */
  async updateWithin(
    ctx: AuthContext,
    wc: WriteContext,
    shipmentId: string,
    request: UpdateShipmentRequest,
  ): Promise<void> {
    {
      const db = wc.manager
      const { row } = await this.lockWritable(ctx, wc, shipmentId, {
        taskIds: request.taskId ? [request.taskId] : [],
      })
      const ws = row.workspace_id
      const isIn = row.direction === 'IN'

      // ── Richtung ──
      const foreign = isIn
        ? request.sendBy != null || request.replaceNeeded === true || request.outKind !== undefined
        : request.expectedOn != null || request.pickupUntil != null
      const outKind = isIn ? null : (request.outKind ?? row.out_kind)
      if (foreign || (request.replaceNeeded === true && outKind !== 'RETURN')) {
        throw wrongDirection()
      }
      if (request.expectedOn != null && row.event_id) {
        throw new ConflictException({
          message: 'Das Datum kommt vom Lieferfenster. Entferne zuerst das Lieferfenster.',
          code: 'DELIVERY_WINDOW_SET',
        })
      }

      // ── Verweise ──
      if (request.shopId) await this.shopName(db, ws, request.shopId)
      if (request.pickupShopId) await this.shopName(db, ws, request.pickupShopId)
      if (request.taskId) await this.assertTask(db, ws, request.taskId)

      const repo = db.getRepository(Shipment)
      const before = await repo.findOneByOrFail({ id: shipmentId })
      const patch: Partial<Shipment> = {}
      if (request.title !== undefined) patch.title = request.title
      if (request.shopId !== undefined) patch.shopId = request.shopId
      if (request.orderRef !== undefined) patch.orderRef = blankToNull(request.orderRef)
      if (request.carrier !== undefined) patch.carrier = blankToNull(request.carrier)
      if (request.tracking !== undefined) patch.tracking = blankToNull(request.tracking)
      if (request.note !== undefined) patch.note = blankToNull(request.note)
      if (request.pickupShopId !== undefined) patch.pickupShopId = request.pickupShopId
      if (isIn) {
        if (request.expectedOn !== undefined) patch.expectedOn = request.expectedOn
        if (request.pickupUntil !== undefined) patch.pickupUntil = request.pickupUntil
      } else {
        if (request.sendBy !== undefined) patch.sendBy = request.sendBy
        if (request.outKind !== undefined) patch.outKind = request.outKind
        if (request.replaceNeeded !== undefined) patch.replaceNeeded = request.replaceNeeded
        // RETURN → SEND: «Ersatz nötig» gibt es beim Verschicken nicht.
        else if (outKind !== 'RETURN' && row.replace_needed) patch.replaceNeeded = false
      }
      // Von Hand an einen Gang gehängt oder gelöst: dann ist er kein erzeugter
      // mehr — weder Sperre noch Wegräumen.
      if (request.taskId !== undefined && request.taskId !== row.task_id) {
        patch.taskId = request.taskId
        patch.taskGenerated = false
      }
      const changes: ActivityChange[] = ActivityService.diff(before, patch, [...LOGGED_FIELDS])

      // ── Artikel ──
      let affected: string[] = []
      let linksChanged: string[] = []
      let itemStatesBefore = new Map<string, ItemState>()
      if (request.items !== undefined) {
        const inputs = dedupeItems(request.items)
        const existing = await this.links(db, shipmentId)
        const existingIds = new Set(existing.map((link) => link.item_id))
        const wantedIds = new Set(inputs.map((input) => input.itemId))
        const added = inputs.filter((input) => !existingIds.has(input.itemId))
        const removed = existing.filter((link) => !wantedIds.has(link.item_id))
        const kept = inputs.filter((input) => existingIds.has(input.itemId))
        affected = [...new Set([...existingIds, ...wantedIds])]

        await lockItems(db, affected)
        const items = await this.loadItems(
          db,
          ws,
          added.map((input) => input.itemId),
        )
        if (isIn) {
          assertNotAcquired(
            items,
            added.map((input) => input.itemId),
          )
        }
        itemStatesBefore = await loadItemStates(db, affected)

        if (removed.length > 0) {
          await db.query(
            `DELETE FROM shipment_items WHERE shipment_id = $1 AND item_id = ANY($2::uuid[])`,
            [shipmentId, removed.map((link) => link.item_id)],
          )
        }
        await insertLinks(
          db,
          shipmentId,
          ws,
          added.map((input) => ({
            itemId: input.itemId,
            quantityNote: blankToNull(input.quantityNote),
          })),
        )
        // Bestehende Verknüpfungen behalten ihr `created_at` — sonst zählte
        // ein altes erledigtes Paket plötzlich wieder für den Artikel.
        for (const input of kept) {
          if (input.quantityNote === undefined) continue
          await db.query(
            `UPDATE shipment_items SET quantity_note = $3 WHERE shipment_id = $1 AND item_id = $2`,
            [shipmentId, input.itemId, blankToNull(input.quantityNote)],
          )
        }
        linksChanged = [
          ...added.map((input) => input.itemId),
          ...removed.map((link) => link.item_id),
        ]
        if (linksChanged.length > 0) {
          changes.push({ field: 'items', from: existing.length, to: inputs.length })
        }
      }

      if (Object.keys(patch).length > 0) {
        await repo.update({ id: shipmentId }, patch)
      } else if (linksChanged.length > 0) {
        await db.query(`UPDATE shipments SET updated_at = now() WHERE id = $1`, [shipmentId])
      }

      // Weggefallene Pakete: hat der Artikel nur noch erledigte, ist er besorgt.
      const reconciled = await this.effects.reconcileAcquisition(wc, linksChanged)

      const fristChanged =
        (patch.pickupUntil !== undefined && patch.pickupUntil !== row.pickup_until) ||
        (patch.sendBy !== undefined && patch.sendBy !== row.send_by)
      if (fristChanged) await this.effects.syncGeneratedTaskDeadline(ctx, wc, shipmentId)

      if (changes.length > 0) {
        await this.changeFeed.record(ctx, wc, {
          entityType: 'SHIPMENT',
          entityId: shipmentId,
          action: 'updated',
          changes,
          workspaceId: ws,
        })
      }
      const sys = systemWriteContext(wc)
      await this.recordItems(ctx, sys, ws, linksChanged, 'updated')
      await this.recordItems(ctx, sys, ws, reconciled, 'acquired')
      await this.announceChangedItems(ctx, wc, ws, itemStatesBefore, affected, [
        ...linksChanged,
        ...reconciled,
      ])
    }
  }

  /**
   * In den Papierkorb — samt unberührter erzeugter Aufgabe ohne weitere
   * Sendungen. Ein verknüpfter Termin bleibt (er ist ein eigener Eintrag im
   * Kalender, den man vielleicht trotzdem wahrnimmt).
   */
  async remove(ctx: AuthContext, shipmentId: string): Promise<void> {
    await this.changeFeed.inTransaction((wc) => this.removeWithin(ctx, wc, shipmentId))
  }

  /** In den Papierkorb in einer bestehenden Transaktion (Diktat). */
  async removeWithin(ctx: AuthContext, wc: WriteContext, shipmentId: string): Promise<void> {
    {
      const db = wc.manager
      const { row } = await this.lockWritable(ctx, wc, shipmentId)
      const ws = row.workspace_id
      const itemIds = (await this.links(db, shipmentId)).map((link) => link.item_id)
      const before = await loadItemStates(db, itemIds)

      const trashed = await this.effects.trashGeneratedTaskIfUntouched(ctx, wc, row)
      await db.query(`UPDATE shipments SET deleted_at = now(), updated_at = now() WHERE id = $1`, [
        shipmentId,
      ])
      // Die Sendung sperrt die Deadline nicht mehr; die Deadline bleibt stehen.
      if (row.task_id && !trashed) await this.effects.syncTaskDeadline(ctx, wc, row.task_id)
      // Das letzte offene Paket ist weg: sind die übrigen da, ist der Artikel besorgt.
      const reconciled = await this.effects.reconcileAcquisition(wc, itemIds)

      await this.changeFeed.record(ctx, wc, {
        entityType: 'SHIPMENT',
        entityId: shipmentId,
        action: 'deleted',
        workspaceId: ws,
      })
      const sys = systemWriteContext(wc)
      await this.recordItems(ctx, sys, ws, reconciled, 'acquired')
      await this.announceChangedItems(ctx, wc, ws, before, itemIds, reconciled)
    }
  }

  // ── Aufteilen und Zusammenführen ───────────────────────────────────────────

  /**
   * Folge 2. Eine Bestellung kommt in mehreren Paketen: die gewählten
   * Artikel wandern in ein neues Paket (`MOVE`) oder stehen in beiden
   * (`SHARE`, «2 von 4 Stühlen»). 409 `SHIPMENT_DONE`, 400
   * `ORDER_REF_REQUIRED`.
   */
  async split(
    ctx: AuthContext,
    shipmentId: string,
    request: SplitShipmentRequest,
  ): Promise<ShipmentActionResultDto> {
    const outcome = await this.changeFeed.inTransaction(async (wc): Promise<Outcome> => {
      const db = wc.manager
      const { row } = await this.lockWritable(ctx, wc, shipmentId)
      const ws = row.workspace_id
      if (row.done_at) throw shipmentDone()

      // «Paket n von m» lebt von der gemeinsamen Bestellnummer — ohne sie
      // wären die beiden Pakete danach nicht mehr als eine Bestellung zu
      // erkennen.
      const orderRef = request.orderRef ?? row.order_ref
      if (!orderRef) {
        throw new BadRequestException({
          message: 'Zum Aufteilen braucht es eine Bestellnummer.',
          code: 'ORDER_REF_REQUIRED',
        })
      }

      const existing = new Map(
        (await this.links(db, shipmentId)).map((link) => [link.item_id, link]),
      )
      const seen = new Set<string>()
      for (const move of request.moves) {
        if (!existing.has(move.itemId)) {
          throw new BadRequestException('Dieser Artikel ist nicht in der Sendung.')
        }
        if (seen.has(move.itemId)) {
          throw new BadRequestException('Ein Artikel steht doppelt in der Aufteilung.')
        }
        seen.add(move.itemId)
      }
      const itemIds = [...seen]
      await lockItems(db, itemIds)
      const before = await loadItemStates(db, itemIds)

      const names = await this.loadItems(db, ws, itemIds, { allowDeleted: true })
      const shopName = row.shop_id ? await this.shopNameOrNull(db, ws, row.shop_id) : null
      const repo = db.getRepository(Shipment)
      const created = await repo.save(
        repo.create({
          workspaceId: ws,
          direction: row.direction,
          outKind: row.out_kind,
          title:
            request.title ??
            defaultShipmentTitle({
              direction: row.direction,
              outKind: row.out_kind,
              shopName,
              itemNames: itemIds.map((id) => names.get(id)?.name ?? '').filter(Boolean),
            }),
          shopId: row.shop_id,
          orderRef,
          carrier: row.carrier,
          tracking: null,
          expectedOn: null,
          eventId: null,
          pickupShopId: null,
          readyAt: null,
          pickupUntil: null,
          sendBy: null,
          replaceNeeded: false,
          taskId: null,
          taskGenerated: false,
          doneAt: null,
          doneVia: null,
          doneEffects: null,
          note: null,
        }),
      )

      const moved: string[] = []
      const newLinks: Array<{ itemId: string; quantityNote: string | null; createdAt: Date }> = []
      for (const move of request.moves) {
        const link = existing.get(move.itemId)!
        newLinks.push({
          itemId: move.itemId,
          quantityNote:
            move.quantityNote !== undefined ? blankToNull(move.quantityNote) : link.quantity_note,
          // Seit wann der Artikel unterwegs ist, ändert das Aufteilen nicht.
          createdAt: link.created_at,
        })
        if (move.mode === 'MOVE') {
          moved.push(move.itemId)
        } else if (move.remainingQuantityNote !== undefined) {
          await db.query(
            `UPDATE shipment_items SET quantity_note = $3 WHERE shipment_id = $1 AND item_id = $2`,
            [shipmentId, move.itemId, blankToNull(move.remainingQuantityNote)],
          )
        }
      }
      if (moved.length > 0) {
        await db.query(
          `DELETE FROM shipment_items WHERE shipment_id = $1 AND item_id = ANY($2::uuid[])`,
          [shipmentId, moved],
        )
      }
      await insertLinks(db, created.id, ws, newLinks)

      const changes: ActivityChange[] = []
      if (orderRef !== row.order_ref) {
        changes.push({ field: 'orderRef', from: row.order_ref, to: orderRef })
      }
      await db.query(`UPDATE shipments SET order_ref = $2, updated_at = now() WHERE id = $1`, [
        shipmentId,
        orderRef,
      ])
      const reconciled = await this.effects.reconcileAcquisition(wc, moved)

      await this.changeFeed.record(ctx, wc, {
        entityType: 'SHIPMENT',
        entityId: shipmentId,
        action: 'split',
        changes: [
          ...changes,
          { field: 'items', from: existing.size, to: existing.size - moved.length },
        ],
        workspaceId: ws,
      })
      await this.changeFeed.record(ctx, wc, {
        entityType: 'SHIPMENT',
        entityId: created.id,
        action: 'created',
        workspaceId: ws,
      })
      const sys = systemWriteContext(wc)
      await this.recordItems(ctx, sys, ws, itemIds, 'updated')
      await this.recordItems(ctx, sys, ws, reconciled, 'acquired')
      const changed = await this.announceChangedItems(ctx, wc, ws, before, itemIds, itemIds)
      return {
        workspaceId: ws,
        shipmentId,
        createdId: created.id,
        undo: { kind: 'MERGE_SHIPMENT', shipmentId: created.id, intoShipmentId: shipmentId },
        changedItemIds: changed,
        taskId: null,
        taskCreated: false,
      }
    })
    return this.toResult(outcome)
  }

  /**
   * Nur für «Rückgängig» des Aufteilens (kein Knopf in der Oberfläche): alle
   * Verknüpfungen wandern in die Zielsendung — bei Doppel gewinnt die
   * Zielzeile —, die Quelle geht in den Papierkorb.
   */
  async merge(
    ctx: AuthContext,
    shipmentId: string,
    request: MergeShipmentRequest,
  ): Promise<ShipmentActionResultDto> {
    const intoId = request.intoShipmentId
    if (intoId === shipmentId) {
      throw new BadRequestException('Eine Sendung lässt sich nicht mit sich selbst zusammenführen.')
    }
    if (!UUID_RE.test(intoId)) throw new NotFoundException('Diese Sendung gibt es nicht.')
    const outcome = await this.changeFeed.inTransaction(async (wc): Promise<Outcome> => {
      const db = wc.manager
      const { rows } = await this.lockWritableMany(ctx, wc, [shipmentId, intoId])
      const source = rows.get(shipmentId)!
      const target = rows.get(intoId)!
      const ws = target.workspace_id
      if (source.done_at || target.done_at) throw shipmentDone()
      if (source.direction !== target.direction || source.out_kind !== target.out_kind) {
        throw wrongDirection()
      }

      const sourceLinks = await this.links(db, shipmentId)
      const targetIds = new Set((await this.links(db, intoId)).map((link) => link.item_id))
      const itemIds = sourceLinks.map((link) => link.item_id)
      await lockItems(db, itemIds)
      const before = await loadItemStates(db, itemIds)

      await insertLinks(
        db,
        intoId,
        ws,
        sourceLinks
          .filter((link) => !targetIds.has(link.item_id))
          .map((link) => ({
            itemId: link.item_id,
            quantityNote: link.quantity_note,
            createdAt: link.created_at,
          })),
      )
      await db.query(`DELETE FROM shipment_items WHERE shipment_id = $1`, [shipmentId])
      // Wie beim Löschen: ein unberührter Gang, den das System nur für die
      // Quelle erzeugt hat («liegt bereit» nach dem Aufteilen), geht mit —
      // sonst bliebe «Paket abholen …» ohne Paket offen.
      const trashed = await this.effects.trashGeneratedTaskIfUntouched(ctx, wc, source)
      await db.query(`UPDATE shipments SET deleted_at = now(), updated_at = now() WHERE id = $1`, [
        shipmentId,
      ])
      await db.query(`UPDATE shipments SET updated_at = now() WHERE id = $1`, [intoId])
      if (source.task_id && !trashed) await this.effects.syncTaskDeadline(ctx, wc, source.task_id)
      const reconciled = await this.effects.reconcileAcquisition(wc, itemIds)

      await this.changeFeed.record(ctx, wc, {
        entityType: 'SHIPMENT',
        entityId: intoId,
        action: 'merged',
        changes: [{ field: 'mergedFrom', from: null, to: shipmentId }],
        workspaceId: ws,
      })
      await this.changeFeed.record(ctx, wc, {
        entityType: 'SHIPMENT',
        entityId: shipmentId,
        action: 'deleted',
        workspaceId: ws,
      })
      const sys = systemWriteContext(wc)
      await this.recordItems(ctx, sys, ws, itemIds, 'updated')
      await this.recordItems(ctx, sys, ws, reconciled, 'acquired')
      const changed = await this.announceChangedItems(ctx, wc, ws, before, itemIds, itemIds)
      return {
        workspaceId: ws,
        shipmentId: intoId,
        createdId: null,
        // Zusammenführen ist selbst das Rückgängig des Aufteilens.
        undo: null,
        changedItemIds: changed,
        taskId: null,
        taskCreated: false,
      }
    })
    return this.toResult(outcome)
  }

  // ── Abholen und Abgeben ────────────────────────────────────────────────────

  /**
   * Abholen bzw. Abgeben nachträglich einplanen: für IN im Zustand «bereit»
   * und für offene OUT-Sendungen. Schon an einer offenen Aufgabe → No-op.
   */
  async planErrand(
    ctx: AuthContext,
    shipmentId: string,
    request: PlanErrandRequest,
  ): Promise<ShipmentActionResultDto> {
    const outcome = await this.changeFeed.inTransaction(async (wc): Promise<Outcome> => {
      const db = wc.manager
      const { row } = await this.lockWritable(ctx, wc, shipmentId)
      const ws = row.workspace_id
      if (row.done_at) throw shipmentDone()
      if (row.direction === 'IN' && !row.ready_at) {
        throw new ConflictException({
          message: 'Abholen lässt sich erst einplanen, wenn das Paket bereitliegt.',
          code: 'WRONG_DIRECTION',
        })
      }
      await this.shopName(db, ws, request.placeShopId)

      if (await isOpenTask(db, row.task_id)) {
        return noop(ws, shipmentId, row.task_id)
      }

      const before = await this.statesOfShipment(db, shipmentId)
      if (row.pickup_shop_id !== request.placeShopId) {
        await db.query(
          `UPDATE shipments SET pickup_shop_id = $2, updated_at = now() WHERE id = $1`,
          [shipmentId, request.placeShopId],
        )
      }
      const task = await this.errands.attachOrCreate(ctx, wc, shipmentId, {
        placeShopId: request.placeShopId,
        deadline: row.direction === 'IN' ? row.pickup_until : row.send_by,
      })
      await this.changeFeed.record(ctx, wc, {
        entityType: 'SHIPMENT',
        entityId: shipmentId,
        action: 'errand_planned',
        changes: [
          ...(row.pickup_shop_id !== request.placeShopId
            ? [{ field: 'pickupShopId', from: row.pickup_shop_id, to: request.placeShopId }]
            : []),
          { field: 'taskId', from: row.task_id, to: task.taskId },
        ],
        workspaceId: ws,
      })
      const changed = await this.announceChangedItems(ctx, wc, ws, before.states, before.ids, [])
      return {
        workspaceId: ws,
        shipmentId,
        createdId: null,
        undo: { kind: 'UNPLAN_ERRAND', shipmentId },
        changedItemIds: changed,
        taskId: task.taskId,
        taskCreated: task.created,
      }
    })
    return this.toResult(outcome)
  }

  /**
   * Den Gang lösen, idempotent. Eine erzeugte, offene, unberührte Aufgabe
   * ohne weitere Sendungen geht in den Papierkorb — wie bei «doch nicht
   * bereit».
   */
  async unplanErrand(ctx: AuthContext, shipmentId: string): Promise<ShipmentActionResultDto> {
    const outcome = await this.changeFeed.inTransaction(async (wc): Promise<Outcome> => {
      const { row } = await this.lockWritable(ctx, wc, shipmentId)
      const ws = row.workspace_id
      if (!row.task_id) return noop(ws, shipmentId, null)

      await this.releaseTask(ctx, wc, row)
      await this.changeFeed.record(ctx, wc, {
        entityType: 'SHIPMENT',
        entityId: shipmentId,
        action: 'errand_removed',
        changes: [{ field: 'taskId', from: row.task_id, to: null }],
        workspaceId: ws,
      })
      return {
        workspaceId: ws,
        shipmentId,
        createdId: null,
        // Das Gegenstück (wieder einplanen) braucht einen Ort — das fragt die
        // Oberfläche, eine Undo-Beschreibung kann es nicht.
        undo: null,
        changedItemIds: [],
        taskId: null,
        taskCreated: false,
      }
    })
    return this.toResult(outcome)
  }

  /**
   * Folge 6 («Liegt bereit»): Abholort und -frist setzen und — vorangehakt —
   * das Abholen einplanen. Nur IN, nicht erledigt.
   */
  async markReady(
    ctx: AuthContext,
    shipmentId: string,
    request: MarkShipmentReadyRequest,
  ): Promise<ShipmentActionResultDto> {
    const outcome = await this.changeFeed.inTransaction((wc) =>
      this.markReadyWithin(ctx, wc, shipmentId, request),
    )
    return this.toResult(outcome)
  }

  /** «Liegt bereit» in einer bestehenden Transaktion (Diktat). */
  async markReadyWithin(
    ctx: AuthContext,
    wc: WriteContext,
    shipmentId: string,
    request: MarkShipmentReadyRequest,
  ): Promise<Outcome> {
    {
      const db = wc.manager
      const { row } = await this.lockWritable(ctx, wc, shipmentId)
      const ws = row.workspace_id
      if (row.direction !== 'IN') throw wrongDirection()
      if (row.done_at) throw shipmentDone()
      if (request.pickupShopId) await this.shopName(db, ws, request.pickupShopId)

      const before = await this.statesOfShipment(db, shipmentId)
      const wasReady = row.ready_at !== null
      const readyAt = request.readyAt ? new Date(request.readyAt) : (row.ready_at ?? new Date())
      await db.query(
        `UPDATE shipments
            SET ready_at = $2, pickup_shop_id = $3, pickup_until = $4, updated_at = now()
          WHERE id = $1`,
        [shipmentId, readyAt, request.pickupShopId, request.pickupUntil],
      )

      let task: { taskId: string; created: boolean } | null = null
      if (await isOpenTask(db, row.task_id)) {
        // Schon an einem Gang: nur die Frist nachziehen.
        await this.effects.syncGeneratedTaskDeadline(ctx, wc, shipmentId)
      } else if (request.planPickup !== false) {
        task = await this.errands.attachOrCreate(ctx, wc, shipmentId, {
          placeShopId: request.pickupShopId,
          deadline: request.pickupUntil,
        })
      }

      const changes: ActivityChange[] = []
      if (row.ready_at?.getTime() !== readyAt.getTime()) {
        changes.push({
          field: 'readyAt',
          from: row.ready_at?.toISOString() ?? null,
          to: readyAt.toISOString(),
        })
      }
      if (row.pickup_shop_id !== request.pickupShopId) {
        changes.push({ field: 'pickupShopId', from: row.pickup_shop_id, to: request.pickupShopId })
      }
      if (row.pickup_until !== request.pickupUntil) {
        changes.push({ field: 'pickupUntil', from: row.pickup_until, to: request.pickupUntil })
      }
      if (task) changes.push({ field: 'taskId', from: row.task_id, to: task.taskId })
      if (!wasReady || changes.length > 0) {
        await this.changeFeed.record(ctx, wc, {
          entityType: 'SHIPMENT',
          entityId: shipmentId,
          action: wasReady ? 'updated' : 'ready',
          changes,
          workspaceId: ws,
        })
      }
      const changed = await this.announceChangedItems(ctx, wc, ws, before.states, before.ids, [])
      return {
        workspaceId: ws,
        shipmentId,
        createdId: null,
        // Lag es schon bereit, gibt es nichts zurückzunehmen — ein «doch
        // nicht bereit» nähme mehr weg, als diese Handlung tat.
        undo: wasReady ? null : { kind: 'UNREADY_SHIPMENT', shipmentId },
        changedItemIds: changed,
        taskId: task?.taskId ?? null,
        taskCreated: task?.created ?? false,
      }
    }
  }

  /**
   * «Doch nicht bereit», idempotent. Der Gang wird gelöst; ist er erzeugt,
   * offen und unberührt, geht er in den Papierkorb. Abholort und -frist
   * bleiben stehen (meist stimmen sie beim nächsten «bereit» wieder).
   */
  async unready(ctx: AuthContext, shipmentId: string): Promise<ShipmentActionResultDto> {
    const outcome = await this.changeFeed.inTransaction((wc) =>
      this.unreadyWithin(ctx, wc, shipmentId),
    )
    return this.toResult(outcome)
  }

  /** «Doch nicht bereit» in einer bestehenden Transaktion (Rückgängig des Diktats). */
  async unreadyWithin(ctx: AuthContext, wc: WriteContext, shipmentId: string): Promise<Outcome> {
    {
      const db = wc.manager
      const { row } = await this.lockWritable(ctx, wc, shipmentId)
      const ws = row.workspace_id
      if (row.direction !== 'IN' || row.ready_at === null) return noop(ws, shipmentId, row.task_id)
      if (row.done_at) throw shipmentDone()

      const before = await this.statesOfShipment(db, shipmentId)
      await db.query(`UPDATE shipments SET ready_at = NULL, updated_at = now() WHERE id = $1`, [
        shipmentId,
      ])
      const changes: ActivityChange[] = [
        { field: 'readyAt', from: row.ready_at.toISOString(), to: null },
      ]
      if (row.task_id) {
        await this.releaseTask(ctx, wc, row)
        changes.push({ field: 'taskId', from: row.task_id, to: null })
      }
      await this.changeFeed.record(ctx, wc, {
        entityType: 'SHIPMENT',
        entityId: shipmentId,
        action: 'unready',
        changes,
        workspaceId: ws,
      })
      const changed = await this.announceChangedItems(ctx, wc, ws, before.states, before.ids, [])
      return {
        workspaceId: ws,
        shipmentId,
        createdId: null,
        undo: null,
        changedItemIds: changed,
        taskId: null,
        taskCreated: false,
      }
    }
  }

  // ── Erledigt ───────────────────────────────────────────────────────────────

  /** Folge 3 bzw. 7 und ihr Gegenstück, idempotent über den Zielzustand. */
  async setDone(
    ctx: AuthContext,
    shipmentId: string,
    request: SetShipmentDoneRequest,
  ): Promise<ShipmentActionResultDto> {
    const outcome = await this.changeFeed.inTransaction((wc) =>
      this.setDoneWithin(ctx, wc, shipmentId, request),
    )
    return this.toResult(outcome)
  }

  /** Erledigt bzw. wieder offen in einer bestehenden Transaktion (Diktat). */
  async setDoneWithin(
    ctx: AuthContext,
    wc: WriteContext,
    shipmentId: string,
    request: SetShipmentDoneRequest,
  ): Promise<Outcome> {
    {
      const db = wc.manager
      const { row } = await this.lockWritable(ctx, wc, shipmentId)
      const ws = row.workspace_id
      const before = await this.statesOfShipment(db, shipmentId)

      let undo: ProcurementUndoDto | null = null
      let announced: string[] = []
      if (request.done) {
        const effects = await this.effects.markDone(ctx, wc, shipmentId, 'MANUAL')
        if (effects) {
          undo = { kind: 'SET_SHIPMENT_DONE', shipmentId, done: false }
          announced = [
            ...effects.acquiredItemIds,
            ...effects.relistedItems.map((entry) => entry.itemId),
          ]
        }
      } else if (await this.effects.markUndone(ctx, wc, shipmentId)) {
        undo = { kind: 'SET_SHIPMENT_DONE', shipmentId, done: true }
        announced = [
          ...(row.done_effects?.acquiredItemIds ?? []),
          ...(row.done_effects?.relistedItems.map((entry) => entry.itemId) ?? []),
        ]
      }
      const changed = await this.announceChangedItems(
        ctx,
        wc,
        ws,
        before.states,
        before.ids,
        announced,
      )
      return {
        workspaceId: ws,
        shipmentId,
        createdId: null,
        undo,
        changedItemIds: changed,
        taskId: null,
        taskCreated: false,
      }
    }
  }

  /**
   * Rücksendung aus einer eingehenden Sendung: neue OUT/RETURN mit Händler
   * und Bestellnummer der Quelle. Die Artikel stehen damit sofort auf
   * «zurück». 409 `WRONG_DIRECTION`.
   */
  async createReturn(
    ctx: AuthContext,
    shipmentId: string,
    request: CreateReturnRequest,
  ): Promise<ShipmentActionResultDto> {
    const outcome = await this.changeFeed.inTransaction(async (wc): Promise<Outcome> => {
      const db = wc.manager
      const { row } = await this.lockWritable(ctx, wc, shipmentId)
      const ws = row.workspace_id
      if (row.direction !== 'IN') throw wrongDirection()

      const sourceIds = new Set((await this.links(db, shipmentId)).map((link) => link.item_id))
      const inputs = dedupeItems(request.items)
      for (const input of inputs) {
        if (!sourceIds.has(input.itemId)) {
          throw new BadRequestException('Dieser Artikel ist nicht in der Sendung.')
        }
      }
      const dropoffShopId = request.dropoffShopId ?? null
      if (dropoffShopId) await this.shopName(db, ws, dropoffShopId)
      const itemIds = inputs.map((input) => input.itemId)
      await lockItems(db, itemIds)
      await this.loadItems(db, ws, itemIds)
      const before = await loadItemStates(db, itemIds)

      const shopName = row.shop_id ? await this.shopNameOrNull(db, ws, row.shop_id) : null
      const repo = db.getRepository(Shipment)
      const created = await repo.save(
        repo.create({
          workspaceId: ws,
          direction: 'OUT',
          outKind: 'RETURN',
          title:
            request.title ??
            defaultShipmentTitle({ direction: 'OUT', outKind: 'RETURN', shopName, itemNames: [] }),
          shopId: row.shop_id,
          orderRef: row.order_ref,
          carrier: null,
          tracking: null,
          expectedOn: null,
          eventId: null,
          pickupShopId: dropoffShopId,
          readyAt: null,
          pickupUntil: null,
          sendBy: request.sendBy ?? null,
          replaceNeeded: request.replaceNeeded ?? false,
          taskId: null,
          taskGenerated: false,
          doneAt: null,
          doneVia: null,
          doneEffects: null,
          note: null,
        }),
      )
      // `created_at = now()`: die Rücksendung beginnt jetzt — Folge 7 vergleicht
      // damit, ob der Artikel seither von Hand wieder auf die Liste kam.
      await insertLinks(
        db,
        created.id,
        ws,
        inputs.map((input) => ({
          itemId: input.itemId,
          quantityNote: blankToNull(input.quantityNote),
        })),
      )

      let task: { taskId: string; created: boolean } | null = null
      if (request.planDropoff && dropoffShopId) {
        task = await this.errands.attachOrCreate(ctx, wc, created.id, {
          placeShopId: dropoffShopId,
          deadline: created.sendBy,
        })
      }

      await this.changeFeed.record(ctx, wc, {
        entityType: 'SHIPMENT',
        entityId: created.id,
        action: 'created',
        changes: [{ field: 'returnOf', from: null, to: shipmentId }],
        workspaceId: ws,
      })
      const sys = systemWriteContext(wc)
      await this.recordItems(ctx, sys, ws, itemIds, 'updated')
      const changed = await this.announceChangedItems(ctx, wc, ws, before, itemIds, itemIds)
      return {
        workspaceId: ws,
        shipmentId,
        createdId: created.id,
        undo: { kind: 'DELETE_SHIPMENT', shipmentId: created.id },
        changedItemIds: changed,
        taskId: task?.taskId ?? null,
        taskCreated: task?.created ?? false,
      }
    })
    return this.toResult(outcome)
  }

  // ── Lieferfenster ──────────────────────────────────────────────────────────

  /**
   * Lieferfenster anlegen oder ändern. Der Termin «belegt keine Zeit»: man
   * wartet zu Hause, arbeitet aber nebenher. Nur IN, nicht erledigt.
   */
  async setDeliveryWindow(
    ctx: AuthContext,
    shipmentId: string,
    request: DeliveryWindowRequest,
  ): Promise<ShipmentActionResultDto> {
    const outcome = await this.changeFeed.inTransaction(async (wc): Promise<Outcome> => {
      const db = wc.manager
      const { row } = await this.lockWritable(ctx, wc, shipmentId)
      const ws = row.workspace_id
      if (row.direction !== 'IN') throw wrongDirection()
      if (row.done_at) throw shipmentDone()
      const sys = systemWriteContext(wc)
      const status = request.confirmed ? 'PLANNED' : 'PROVISIONAL'
      const before = await this.statesOfShipment(db, shipmentId)

      const current = row.event_id
        ? (
            await db.query<Array<{ id: string; series_id: string | null }>>(
              `SELECT id, series_id FROM events WHERE id = $1 AND deleted_at IS NULL`,
              [row.event_id],
            )
          )[0]
        : undefined

      let undo: ProcurementUndoDto | null = null
      if (current && !current.series_id) {
        await this.events.updateWithin(ctx, sys, current.id, {
          isAllDay: false,
          startsAt: request.startsAt,
          endsAt: request.endsAt,
          status,
        })
        await db.query(`UPDATE shipments SET updated_at = now() WHERE id = $1`, [shipmentId])
      } else {
        // Ein Serientermin wird nie Lieferfenster: ein Paket kommt einmal.
        const event = await this.events.createWithin(ctx, sys, {
          title: `Lieferung: ${row.title}`,
          isAllDay: false,
          startsAt: request.startsAt,
          endsAt: request.endsAt,
          status,
          busy: false,
        })
        await db.query(
          `UPDATE shipments SET event_id = $2, expected_on = NULL, updated_at = now() WHERE id = $1`,
          [shipmentId, event.id],
        )
        undo = { kind: 'REMOVE_DELIVERY_WINDOW', shipmentId }
      }

      await this.changeFeed.record(ctx, wc, {
        entityType: 'SHIPMENT',
        entityId: shipmentId,
        action: 'delivery_window_set',
        changes: [
          { field: 'deliveryWindow', from: null, to: `${request.startsAt}/${request.endsAt}` },
        ],
        workspaceId: ws,
      })
      const changed = await this.announceChangedItems(ctx, wc, ws, before.states, before.ids, [])
      return {
        workspaceId: ws,
        shipmentId,
        createdId: null,
        undo,
        changedItemIds: changed,
        taskId: null,
        taskCreated: false,
      }
    })
    return this.toResult(outcome)
  }

  /**
   * Lieferfenster entfernen, idempotent. Sein Tag wandert nach «erwartet
   * am» — so geht das Datum nicht verloren —, der Termin in den Papierkorb.
   */
  async removeDeliveryWindow(
    ctx: AuthContext,
    shipmentId: string,
  ): Promise<ShipmentActionResultDto> {
    const outcome = await this.changeFeed.inTransaction(async (wc): Promise<Outcome> => {
      const db = wc.manager
      const { row } = await this.lockWritable(ctx, wc, shipmentId)
      const ws = row.workspace_id
      if (!row.event_id) return noop(ws, shipmentId, null)

      const before = await this.statesOfShipment(db, shipmentId)
      const events = await db.query<
        Array<{
          is_all_day: boolean
          start_date: PlainDate | null
          starts_at: Date
          deleted_at: Date | null
        }>
      >(`SELECT is_all_day, start_date, starts_at, deleted_at FROM events WHERE id = $1`, [
        row.event_id,
      ])
      const event = events[0]
      const day = event
        ? shipmentEventDate({
            isAllDay: event.is_all_day,
            startDate: event.start_date,
            startsAt: event.starts_at,
          })
        : null
      await db.query(
        `UPDATE shipments
            SET expected_on = COALESCE($2::date, expected_on), event_id = NULL, updated_at = now()
          WHERE id = $1`,
        [shipmentId, day],
      )
      if (event && !event.deleted_at) {
        await db.query(`UPDATE events SET deleted_at = now(), updated_at = now() WHERE id = $1`, [
          row.event_id,
        ])
        await this.changeFeed.record(ctx, systemWriteContext(wc), {
          entityType: 'EVENT',
          entityId: row.event_id,
          action: 'deleted',
          workspaceId: ws,
        })
      }
      await this.changeFeed.record(ctx, wc, {
        entityType: 'SHIPMENT',
        entityId: shipmentId,
        action: 'delivery_window_removed',
        changes: [
          { field: 'eventId', from: row.event_id, to: null },
          { field: 'expectedOn', from: row.expected_on, to: day ?? row.expected_on },
        ],
        workspaceId: ws,
      })
      const changed = await this.announceChangedItems(ctx, wc, ws, before.states, before.ids, [])
      return {
        workspaceId: ws,
        shipmentId,
        createdId: null,
        undo: null,
        changedItemIds: changed,
        taskId: null,
        taskCreated: false,
      }
    })
    return this.toResult(outcome)
  }

  // ── Intern: Laden, Sperren, Prüfen ─────────────────────────────────────────

  /**
   * Prüft Mandant und Rolle **vor** dem Sperren (eine fremde Zeile wird nicht
   * einmal kurz gesperrt) und sperrt dann in der globalen Reihenfolge.
   */
  private async lockWritable(
    ctx: AuthContext,
    wc: WriteContext,
    shipmentId: string,
    extra: { taskIds?: string[] } = {},
  ): Promise<{ scope: Scope; row: ShipmentRow }> {
    const { scope, rows } = await this.lockWritableMany(ctx, wc, [shipmentId], extra)
    return { scope, row: rows.get(shipmentId)! }
  }

  private async lockWritableMany(
    ctx: AuthContext,
    wc: WriteContext,
    shipmentIds: string[],
    extra: { taskIds?: string[] } = {},
  ): Promise<{ scope: Scope; rows: Map<string, ShipmentRow> }> {
    const db = wc.manager
    const scope = await this.scopes.forUser(ctx, db)
    const peek = await db.query<Array<{ id: string; workspace_id: string }>>(
      `SELECT id, workspace_id FROM shipments WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`,
      [shipmentIds],
    )
    const owners = new Map(peek.map((row) => [row.id, row.workspace_id]))
    for (const id of shipmentIds) {
      const owner = owners.get(id)
      if (!owner) throw new NotFoundException('Diese Sendung gibt es nicht.')
      scope.assertCanWrite(owner)
    }
    const validTasks = (extra.taskIds ?? []).filter((id) => UUID_RE.test(id))
    const rows = await lockShipments(db, shipmentIds, { taskIds: validTasks })
    for (const id of shipmentIds) {
      const row = rows.get(id)
      // Zwischen Prüfen und Sperren gelöscht worden.
      if (!row || row.deleted_at) throw new NotFoundException('Diese Sendung gibt es nicht.')
    }
    return { scope, rows }
  }

  private async shopName(db: Db, workspaceId: string, shopId: string): Promise<string> {
    const name = UUID_RE.test(shopId) ? await this.shopNameOrNull(db, workspaceId, shopId) : null
    if (name === null) throw new NotFoundException('Diesen Ort gibt es nicht.')
    return name
  }

  private async shopNameOrNull(
    db: Db,
    workspaceId: string,
    shopId: string,
  ): Promise<string | null> {
    const rows = await db.query<Array<{ name: string }>>(
      `SELECT name FROM shops WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
      [shopId, workspaceId],
    )
    return rows[0]?.name ?? null
  }

  private async assertTask(db: Db, workspaceId: string, taskId: string): Promise<void> {
    const rows = UUID_RE.test(taskId)
      ? await db.query<Array<{ id: string }>>(
          `SELECT id FROM tasks WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
          [taskId, workspaceId],
        )
      : []
    if (rows.length === 0) throw new NotFoundException('Diese Aufgabe gibt es nicht.')
  }

  /** Artikel im Mandanten; fehlt einer (oder ist gelöscht) → 404. */
  private async loadItems(
    db: Db,
    workspaceId: string,
    itemIds: readonly string[],
    options: { allowDeleted?: boolean } = {},
  ): Promise<Map<string, ItemRow>> {
    if (itemIds.length === 0) return new Map()
    const valid = itemIds.filter((id) => UUID_RE.test(id))
    const rows = await db.query<ItemRow[]>(
      `SELECT id, name, acquired_at FROM procurement_items
        WHERE id = ANY($1::uuid[]) AND workspace_id = $2
          ${options.allowDeleted ? '' : 'AND deleted_at IS NULL'}`,
      [valid, workspaceId],
    )
    const map = new Map(rows.map((row) => [row.id, row]))
    if (!options.allowDeleted && itemIds.some((id) => !map.has(id))) {
      throw new NotFoundException('Diesen Artikel gibt es nicht.')
    }
    return map
  }

  private async links(db: Db, shipmentId: string): Promise<LinkRow[]> {
    return db.query<LinkRow[]>(
      `SELECT item_id, quantity_note, created_at FROM shipment_items
        WHERE shipment_id = $1 ORDER BY created_at, item_id`,
      [shipmentId],
    )
  }

  private async statesOfShipment(
    db: Db,
    shipmentId: string,
  ): Promise<{ ids: string[]; states: Map<string, ItemState> }> {
    const ids = (await this.links(db, shipmentId)).map((link) => link.item_id)
    return { ids, states: await loadItemStates(db, ids) }
  }

  /**
   * Gang lösen: erzeugt, offen, unberührt und ohne weitere Sendungen → in den
   * Papierkorb; sonst bleibt er, nur ohne diese Sendung (deren Frist sperrt
   * dann seine Deadline nicht mehr).
   */
  private async releaseTask(ctx: AuthContext, wc: WriteContext, row: ShipmentRow): Promise<void> {
    const trashed = await this.effects.trashGeneratedTaskIfUntouched(ctx, wc, row)
    await wc.manager.query(
      `UPDATE shipments SET task_id = NULL, task_generated = false, updated_at = now()
        WHERE id = $1`,
      [row.id],
    )
    if (row.task_id && !trashed) await this.effects.syncTaskDeadline(ctx, wc, row.task_id)
  }

  /**
   * Die Artikel, deren Zustand sich geändert hat — und ein Live-Zeiger für
   * die, die sich nicht schon selbst gemeldet haben (`announced`). Ein Paket
   * «bereit» ändert die Zeile des Artikels nicht, seine Anzeige aber schon.
   */
  private async announceChangedItems(
    ctx: AuthContext,
    wc: WriteContext,
    workspaceId: string,
    before: Map<string, ItemState>,
    itemIds: readonly string[],
    announced: readonly string[],
  ): Promise<string[]> {
    const after = await loadItemStates(wc.manager, itemIds)
    const changed = changedItemStates(before, after)
    const done = new Set(announced)
    const sys = systemWriteContext(wc)
    for (const itemId of changed) {
      if (done.has(itemId)) continue
      await this.changeFeed.record(ctx, sys, {
        entityType: 'PROCUREMENT_ITEM',
        entityId: itemId,
        action: 'updated',
        workspaceId,
        logActivity: false,
      })
    }
    return changed
  }

  private async recordItems(
    ctx: AuthContext,
    wc: WriteContext,
    workspaceId: string,
    itemIds: readonly string[],
    action: string,
  ): Promise<void> {
    for (const itemId of new Set(itemIds)) {
      await this.changeFeed.record(ctx, wc, {
        entityType: 'PROCUREMENT_ITEM',
        entityId: itemId,
        action,
        workspaceId,
      })
    }
  }

  // ── Intern: Liste ──────────────────────────────────────────────────────────

  /** Die ersten zwei Klauseln sind Mandant und «nicht gelöscht». */
  private filterClauses(
    workspaceId: string,
    filter: ShipmentFilter,
  ): { clauses: string[]; params: unknown[] } {
    const params: unknown[] = [workspaceId]
    const clauses = ['s.workspace_id = $1', 's.deleted_at IS NULL']
    if (filter.query) {
      params.push(filter.query)
      const q = `$${params.length}`
      params.push(`%${escapeLike(filter.query)}%`)
      const like = `$${params.length}`
      clauses.push(
        `(s.search_tsv @@ websearch_to_tsquery('german_unaccent', ${q})
          OR lower(s.title) LIKE lower(${like})
          OR s.tracking ILIKE ${like})`,
      )
    }
    if (filter.taskId !== undefined) {
      if (UUID_RE.test(filter.taskId)) {
        params.push(filter.taskId)
        clauses.push(`s.task_id = $${params.length}`)
      } else {
        clauses.push('false')
      }
    }
    if (filter.itemId !== undefined) {
      if (UUID_RE.test(filter.itemId)) {
        params.push(filter.itemId)
        clauses.push(
          `EXISTS (SELECT 1 FROM shipment_items si
                    WHERE si.shipment_id = s.id AND si.item_id = $${params.length})`,
        )
      } else {
        clauses.push('false')
      }
    }
    return { clauses, params }
  }

  /** Offene Sendungen mit gerechnetem Zustand und Tag. */
  private async openStates(
    workspaceId: string,
    extraClauses: string[],
    params: unknown[],
  ): Promise<
    Array<{ id: string; state: ShipmentState; date: PlainDate | null; createdAt: number }>
  > {
    const where = [
      's.workspace_id = $1',
      's.deleted_at IS NULL',
      's.done_at IS NULL',
      ...extraClauses,
    ]
    const rows = await this.dataSource.query<
      Array<{
        id: string
        direction: ShipmentDirection
        ready_at: Date | null
        expected_on: PlainDate | null
        pickup_until: PlainDate | null
        send_by: PlainDate | null
        created_at: Date
        ev_is_all_day: boolean | null
        ev_start_date: PlainDate | null
        ev_starts_at: Date | null
      }>
    >(
      `SELECT s.id, s.direction, s.ready_at, s.expected_on, s.pickup_until, s.send_by, s.created_at,
              e.is_all_day AS ev_is_all_day, e.start_date AS ev_start_date,
              e.starts_at AS ev_starts_at
         FROM shipments s
         LEFT JOIN events e ON e.id = s.event_id AND e.deleted_at IS NULL
        WHERE ${where.join(' AND ')}`,
      params.length > 0 ? params : [workspaceId],
    )
    const today = todayLocal()
    return rows.map((row) => {
      const input = {
        direction: row.direction,
        doneAt: null,
        readyAt: row.ready_at,
        expectedOn: row.expected_on,
        pickupUntil: row.pickup_until,
        sendBy: row.send_by,
      }
      const eventDate = row.ev_starts_at
        ? shipmentEventDate({
            isAllDay: row.ev_is_all_day ?? false,
            startDate: row.ev_start_date,
            startsAt: row.ev_starts_at,
          })
        : null
      const state = shipmentState(input, eventDate, today)
      // Sortiert wird nach dem Tag, der in der Liste zählt: bereit → Abholfrist.
      const date =
        state === 'READY'
          ? row.pickup_until
          : row.direction === 'OUT'
            ? row.send_by
            : (eventDate ?? row.expected_on)
      return { id: row.id, state, date, createdAt: row.created_at.getTime() }
    })
  }

  private async toResult(outcome: Outcome): Promise<ShipmentActionResultDto> {
    const today = todayLocal()
    const ids = [outcome.shipmentId, ...(outcome.createdId ? [outcome.createdId] : [])]
    const dtos = await loadShipmentDtos(this.dataSource, outcome.workspaceId, ids, today)
    const shipment = dtos.find((dto) => dto.id === outcome.shipmentId)
    if (!shipment) throw new NotFoundException('Diese Sendung gibt es nicht.')
    return {
      shipment,
      created: outcome.createdId
        ? (dtos.find((dto) => dto.id === outcome.createdId) ?? null)
        : null,
      undo: outcome.undo,
      changedItemIds: outcome.changedItemIds,
      taskId: outcome.taskId,
      taskCreated: outcome.taskCreated,
    }
  }
}

// ── Hilfen ───────────────────────────────────────────────────────────────────

function todayLocal(): PlainDate {
  return localDateOf(new Date(), APP_TIMEZONE)
}

function noop(workspaceId: string, shipmentId: string, taskId: string | null): Outcome {
  return {
    workspaceId,
    shipmentId,
    createdId: null,
    undo: null,
    changedItemIds: [],
    taskId,
    taskCreated: false,
  }
}

function wrongDirection(): ConflictException {
  return new ConflictException({
    message: 'Das passt nicht zur Richtung dieser Sendung.',
    code: 'WRONG_DIRECTION',
  })
}

function shipmentDone(): ConflictException {
  return new ConflictException({
    message: 'Diese Sendung ist schon erledigt.',
    code: 'SHIPMENT_DONE',
  })
}

function assertNotAcquired(items: Map<string, ItemRow>, itemIds: readonly string[]): void {
  for (const id of itemIds) {
    const item = items.get(id)
    if (item && item.acquired_at !== null) {
      throw new ConflictException({
        message: `«${item.name}» ist bereits besorgt. Setze ihn zuerst wieder auf die Liste.`,
        code: 'ITEM_ACQUIRED',
      })
    }
  }
}

/** Ein Artikel steht höchstens einmal in einer Sendung; das erste Vorkommen gilt. */
function dedupeItems(inputs: readonly ShipmentItemInput[]): ShipmentItemInput[] {
  const seen = new Set<string>()
  return inputs.filter((input) => {
    if (seen.has(input.itemId)) return false
    seen.add(input.itemId)
    return true
  })
}

function blankToNull(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null
  return value.trim() === '' ? null : value
}

async function insertLinks(
  db: Db,
  shipmentId: string,
  workspaceId: string,
  links: ReadonlyArray<{ itemId: string; quantityNote: string | null; createdAt?: Date | null }>,
): Promise<void> {
  if (links.length === 0) return
  await db.query(
    `INSERT INTO shipment_items (shipment_id, item_id, workspace_id, quantity_note, created_at)
     SELECT $1, x.item_id, $2, x.quantity_note, COALESCE(x.created_at, now())
       FROM unnest($3::uuid[], $4::text[], $5::timestamptz[]) AS x(item_id, quantity_note, created_at)`,
    [
      shipmentId,
      workspaceId,
      links.map((link) => link.itemId),
      links.map((link) => link.quantityNote),
      links.map((link) => link.createdAt?.toISOString() ?? null),
    ],
  )
}

function compareDates(a: PlainDate | null, b: PlainDate | null): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a < b ? -1 : 1
}

function encodeCursor(doneAt: string, id: string): string {
  return Buffer.from(`${doneAt}|${id}`, 'utf8').toString('base64url')
}

/** Ein kaputter Cursor beginnt von vorn, statt die Ansicht zu sprengen. */
function decodeCursor(cursor: string | undefined): { doneAt: string; id: string } | null {
  if (!cursor) return null
  const text = Buffer.from(cursor, 'base64url').toString('utf8')
  const split = text.lastIndexOf('|')
  if (split < 0) return null
  const doneAt = text.slice(0, split)
  const id = text.slice(split + 1)
  // Die Textform von `timestamptz` (wie die Datenbank sie ausgab), sonst nichts.
  if (!UUID_RE.test(id) || !/^\d{4}-\d{2}-\d{2}[ T][\d:.]+([+-]\d{2}(:?\d{2})?|Z)?$/.test(doneAt)) {
    return null
  }
  return { doneAt, id }
}
