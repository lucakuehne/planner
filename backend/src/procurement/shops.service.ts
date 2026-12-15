import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import {
  diffFields,
  tripDateOf,
  type CreateShopRequest,
  type PlainDate,
  type ShipmentTaskRefDto,
  type ShopDto,
  type ShopKind,
  type ShopModeDto,
  type StatusCategory,
  type UpdateShopRequest,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import { ChangeFeedService, type WriteContext } from '../activity/change-feed.service'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { taskAtPlaceCondition } from '../tasks/task-places'
import { TasksService } from '../tasks/tasks.service'
import { loadItemDtos, openItemCondition, todayLocal } from './item-mapper'
import { loadShipmentDtos } from './shipment-mapper'
import { Shop } from './shop.entity'

type Db = Pick<EntityManager, 'query'>

/** Felder eines Orts, deren Änderung im Verlauf steht. */
const LOGGED_FIELDS = ['name', 'kind', 'address', 'websiteUrl', 'defaultMinutes'] as const

interface ShopRow {
  id: string
  name: string
  kind: ShopKind
  address: string | null
  website_url: string | null
  default_minutes: number | null
  created_at: Date
  updated_at: Date
  open_item_count: string
  pickup_count: string
  pickup_shipment_count: string
  open_task_count: string
}

/**
 * Ein Ort mit seinen Zählern.
 *
 * `open_item_count`: Artikel im Zustand OPEN, die den Ort an irgendeiner
 * Stelle führen — nicht nur als Hauptort, denn «Batterien @digitec @coop»
 * kann man in beiden besorgen. `pickup_count`: was dort abzuholen (IN bereit)
 * oder abzugeben (OUT offen) ist; `pickup_shipment_count` zählt auch noch
 * nicht bereite Pakete (Warnung beim Wechsel auf online). `open_task_count`:
 * genau die Aufgaben, die der Ladenmodus unter «Aufgaben hier» zeigt
 * (`taskAtPlaceCondition`).
 */
const SHOP_SELECT = `
  SELECT s.id, s.name, s.kind, s.address, s.website_url, s.default_minutes,
         s.created_at, s.updated_at,
         (SELECT count(DISTINCT pi.id)
            FROM procurement_item_shops pis
            JOIN procurement_items pi ON pi.id = pis.item_id
           WHERE pis.shop_id = s.id AND ${openItemCondition('pi')}) AS open_item_count,
         (SELECT count(*)
            FROM shipments sh
           WHERE sh.pickup_shop_id = s.id AND sh.deleted_at IS NULL AND sh.done_at IS NULL
             AND (sh.direction = 'OUT' OR sh.ready_at IS NOT NULL)) AS pickup_count,
         (SELECT count(*)
            FROM shipments sh
           WHERE sh.pickup_shop_id = s.id AND sh.deleted_at IS NULL AND sh.done_at IS NULL)
           AS pickup_shipment_count,
         (SELECT count(*)
            FROM tasks ot
           WHERE ot.workspace_id = s.workspace_id
             AND ${taskAtPlaceCondition('ot', 's.id')}) AS open_task_count
    FROM shops s`

function toShopDto(row: ShopRow): ShopDto {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    address: row.address,
    websiteUrl: row.website_url,
    defaultMinutes: row.default_minutes,
    openItemCount: Number(row.open_item_count),
    pickupCount: Number(row.pickup_count),
    pickupShipmentCount: Number(row.pickup_shipment_count),
    openTaskCount: Number(row.open_task_count),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }
}

/** Leer oder nur Leerzeichen heisst «keine Angabe». */
function blankToNull(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

function shopNameTaken(name: string): ConflictException {
  return new ConflictException({
    message: `Einen Ort namens „${name}“ gibt es bereits.`,
    code: 'SHOP_NAME_TAKEN',
  })
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string }).code === '23505'
}

/**
 * Läden: anlegen, umbenennen, in den Papierkorb — und der Ladenmodus.
 *
 * Ein gelöschter Laden verschwindet aus allen DTOs, seine Zeilen bleiben
 * aber bis zum endgültigen Löschen stehen: so verbindet ein Wiederherstellen
 * Artikel und Gänge wieder, ohne dass jemand sie neu zuordnen muss.
 */
@Injectable()
export class ShopsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly changeFeed: ChangeFeedService,
    private readonly tasks: TasksService,
  ) {}

  /** Alle Läden nach Name, mit offenen Artikeln und Paketen am Ort. */
  async list(ctx: AuthContext): Promise<ShopDto[]> {
    const scope = await this.scopes.forUser(ctx)
    const rows = await this.dataSource.query<ShopRow[]>(
      `${SHOP_SELECT} WHERE s.workspace_id = $1 AND s.deleted_at IS NULL
        ORDER BY lower(s.name), s.id`,
      [scope.workspaceId],
    )
    return rows.map(toShopDto)
  }

  /** 409 `SHOP_NAME_TAKEN` bei belegtem Namen. */
  async create(ctx: AuthContext, request: CreateShopRequest): Promise<ShopDto> {
    const name = request.name.trim()
    const shop = await this.changeFeed
      .inTransaction((wc) => this.createWithin(ctx, wc, request))
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw shopNameTaken(name)
        throw error
      })
    return this.getDto(ctx, shop.id)
  }

  /**
   * Anlegen in einer **bestehenden** Transaktion — der Weg der
   * Diktat-Erfassung (neue Läden beim Übernehmen).
   *
   * Prüft Schreibrecht und Namen (409 `SHOP_NAME_TAKEN`), legt an, meldet
   * `created`. Den gleichzeitigen Fall fängt erst der Eindeutigkeitsindex
   * `ux_shops_name` (Postgres `23505`); übersetzen muss ihn der Aufrufer,
   * denn die Transaktion ist danach ohnehin verloren.
   */
  async createWithin(
    ctx: AuthContext,
    wc: WriteContext,
    request: CreateShopRequest,
  ): Promise<Shop> {
    const name = request.name.trim()
    const scope = await this.scopes.forUser(ctx, wc.manager)
    scope.assertCanWrite(scope.workspaceId)
    // Vorabprüfung für eine verständliche Meldung; der Eindeutigkeitsindex
    // fängt den gleichzeitigen Fall (siehe `create`).
    await this.assertNameFree(wc.manager, scope.workspaceId, name, null)

    const repo = wc.manager.getRepository(Shop)
    const shop = await repo.save(
      repo.create({
        workspaceId: scope.workspaceId,
        name,
        kind: request.kind ?? 'STORE',
        address: blankToNull(request.address) ?? null,
        websiteUrl: blankToNull(request.websiteUrl) ?? null,
        defaultMinutes: request.defaultMinutes ?? null,
      }),
    )
    await this.changeFeed.record(ctx, wc, {
      entityType: 'SHOP',
      entityId: shop.id,
      action: 'created',
      workspaceId: shop.workspaceId,
    })
    return shop
  }

  /** 409 `SHOP_NAME_TAKEN` bei belegtem Namen. */
  async update(ctx: AuthContext, shopId: string, request: UpdateShopRequest): Promise<ShopDto> {
    const name = request.name?.trim()
    await this.changeFeed
      .inTransaction(async (wc) => {
        const scope = await this.scopes.forUser(ctx, wc.manager)
        const shop = await this.loadShop(scope, shopId, wc.manager, 'write')
        if (name !== undefined && name.toLowerCase() !== shop.name.toLowerCase()) {
          await this.assertNameFree(wc.manager, shop.workspaceId, name, shop.id)
        }

        const patch: Partial<Shop> = {}
        if (name !== undefined) patch.name = name
        if (request.kind !== undefined) patch.kind = request.kind
        const address = blankToNull(request.address)
        if (address !== undefined) patch.address = address
        const websiteUrl = blankToNull(request.websiteUrl)
        if (websiteUrl !== undefined) patch.websiteUrl = websiteUrl
        if (request.defaultMinutes !== undefined) patch.defaultMinutes = request.defaultMinutes
        const changes = diffFields(
          shop as unknown as Record<string, unknown>,
          patch as Record<string, unknown>,
          LOGGED_FIELDS,
        )
        if (changes.length === 0) return

        await wc.manager.getRepository(Shop).update({ id: shop.id }, patch)
        if (patch.name !== undefined && patch.name !== shop.name) {
          await renameEventPlaces(wc.manager, shop.workspaceId, shop.id, patch.name)
        }
        await this.changeFeed.record(ctx, wc, {
          entityType: 'SHOP',
          entityId: shop.id,
          action: 'updated',
          changes,
          workspaceId: shop.workspaceId,
        })
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw shopNameTaken(name ?? '')
        throw error
      })
    return this.getDto(ctx, shopId)
  }

  /**
   * In den Papierkorb.
   *
   * Verknüpfungen bleiben stehen: Artikel rücken in den DTOs auf ihren
   * nächsten Laden, Gänge zeigen keinen Laden mehr. Erst das endgültige
   * Löschen entfernt die Zeilen (CASCADE bzw. `SET NULL`).
   */
  async remove(ctx: AuthContext, shopId: string): Promise<void> {
    await this.changeFeed.inTransaction(async (wc) => {
      const scope = await this.scopes.forUser(ctx, wc.manager)
      const shop = await this.loadShop(scope, shopId, wc.manager, 'write')
      await wc.manager.getRepository(Shop).softDelete({ id: shop.id })
      await this.changeFeed.record(ctx, wc, {
        entityType: 'SHOP',
        entityId: shop.id,
        action: 'deleted',
        workspaceId: shop.workspaceId,
      })
    })
  }

  /**
   * «Ich bin hier»: offene Artikel nach gelernter Gangreihenfolge, Pakete am
   * Ort und der Gang, den man gerade macht.
   */
  async mode(ctx: AuthContext, shopId: string): Promise<ShopModeDto> {
    const scope = await this.scopes.forUser(ctx)
    const shop = await this.loadShop(scope, shopId, this.dataSource, 'read')
    const today = todayLocal()
    const workspaceId = shop.workspaceId

    /*
     * Artikel ohne gelernten Rang zuletzt: was man noch nie hier gekauft hat,
     * steht hinter dem bekannten Weg durch den Laden, nicht mittendrin.
     */
    const itemRows = await this.dataSource.query<Array<{ id: string }>>(
      `SELECT pi.id
         FROM procurement_item_shops pis
         JOIN procurement_items pi ON pi.id = pis.item_id
        WHERE pis.shop_id = $1 AND pis.workspace_id = $2 AND ${openItemCondition('pi')}
        ORDER BY pis.walk_rank ASC NULLS LAST, lower(pi.name), pi.id`,
      [shop.id, workspaceId],
    )
    const pickupRows = await this.dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM shipments
        WHERE workspace_id = $1 AND pickup_shop_id = $2 AND deleted_at IS NULL
          AND done_at IS NULL AND direction = 'IN' AND ready_at IS NOT NULL
        ORDER BY pickup_until ASC NULLS LAST, ready_at, id`,
      [workspaceId, shop.id],
    )
    const dropoffRows = await this.dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM shipments
        WHERE workspace_id = $1 AND pickup_shop_id = $2 AND deleted_at IS NULL
          AND done_at IS NULL AND direction = 'OUT'
        ORDER BY send_by ASC NULLS LAST, created_at, id`,
      [workspaceId, shop.id],
    )

    const [items, pickups, dropoffs, task, dto, tasks] = await Promise.all([
      loadItemDtos(
        this.dataSource,
        workspaceId,
        itemRows.map((row) => row.id),
        today,
      ),
      loadShipmentDtos(
        this.dataSource,
        workspaceId,
        pickupRows.map((row) => row.id),
        today,
      ),
      loadShipmentDtos(
        this.dataSource,
        workspaceId,
        dropoffRows.map((row) => row.id),
        today,
      ),
      currentTripOf(this.dataSource, workspaceId, shop.id, today),
      this.getDto(ctx, shop.id),
      this.tasks.atPlace(workspaceId, shop.id),
    ])

    return { shop: dto, items, pickups, dropoffs, task, tasks }
  }

  // ── intern ─────────────────────────────────────────────────────────────────

  private async getDto(ctx: AuthContext, shopId: string): Promise<ShopDto> {
    const scope = await this.scopes.forUser(ctx)
    const rows = await this.dataSource.query<ShopRow[]>(
      `${SHOP_SELECT} WHERE s.id = $1 AND s.workspace_id = $2 AND s.deleted_at IS NULL`,
      [shopId, scope.workspaceId],
    )
    const row = rows[0]
    if (!row) throw new NotFoundException('Diesen Ort gibt es nicht.')
    return toShopDto(row)
  }

  private async loadShop(
    scope: Scope,
    shopId: string,
    db: Pick<EntityManager, 'getRepository'>,
    mode: 'read' | 'write',
  ): Promise<Shop> {
    // `findOne` lässt Zeilen im Papierkorb von selbst weg.
    const shop = await db.getRepository(Shop).findOne({ where: { id: shopId } })
    if (!shop) throw new NotFoundException('Diesen Ort gibt es nicht.')
    if (mode === 'write') scope.assertCanWrite(shop.workspaceId)
    else scope.assertCanRead(shop.workspaceId)
    return shop
  }

  /** Gross/Klein zählt nicht — «coop» und «Coop» wären sonst zwei Läden. */
  private async assertNameFree(
    db: Db,
    workspaceId: string,
    name: string,
    exceptShopId: string | null,
  ): Promise<void> {
    const rows = await db.query<Array<{ id: string }>>(
      `SELECT id FROM shops
        WHERE workspace_id = $1 AND lower(name) = lower($2) AND deleted_at IS NULL
          AND ($3::uuid IS NULL OR id <> $3::uuid)
        LIMIT 1`,
      [workspaceId, name, exceptShopId],
    )
    if (rows.length > 0) throw shopNameTaken(name)
  }
}

/**
 * Ein umbenannter Ort heisst auch an seinen Terminen anders (Entwurf Orte,
 * 5.3): `location` trägt bei verknüpften Terminen immer den Namen des Orts —
 * in Terminen (auch Ausweichzeilen) und in den Prototypen von Terminserien.
 * In derselben Transaktion wie das Umbenennen, roh und ohne Verlauf: der Ort
 * hat sich geändert, nicht der Termin.
 */
async function renameEventPlaces(
  db: Db,
  workspaceId: string,
  shopId: string,
  name: string,
): Promise<void> {
  await db.query(`UPDATE events SET location = $3 WHERE workspace_id = $1 AND place_id = $2`, [
    workspaceId,
    shopId,
    name,
  ])
  await db.query(
    `UPDATE recurrence_series
        SET prototype = jsonb_set(prototype, '{location}', to_jsonb($3::text))
      WHERE workspace_id = $1 AND entity_type = 'EVENT' AND prototype->>'placeId' = $2::text`,
    [workspaceId, shopId, name],
  )
}

/**
 * Der Gang, den man gerade macht: der früheste offene, nicht gelöschte Gang
 * zu diesem Laden, dessen Tag heute ist oder schon war.
 *
 * Der Tag kommt aus `tripDateOf` (frühester Zeitblock, sonst frühestmöglicher
 * Beginn, sonst Deadline) — dieselbe Regel wie für Heute und das Anhängen.
 */
async function currentTripOf(
  db: Db,
  workspaceId: string,
  shopId: string,
  today: PlainDate,
): Promise<ShipmentTaskRefDto | null> {
  const rows = await db.query<
    Array<{
      id: string
      title: string
      category: StatusCategory
      earliest_start_at: Date | null
      latest_end_at: Date | null
      first_block_starts_at: Date | null
    }>
  >(
    `SELECT t.id, t.title, st.category, t.earliest_start_at, t.latest_end_at,
            (SELECT min(b.starts_at) FROM time_blocks b WHERE b.task_id = t.id)
              AS first_block_starts_at
       FROM tasks t
       JOIN statuses st ON st.id = t.status_id
      WHERE t.workspace_id = $1 AND t.shop_id = $2 AND t.deleted_at IS NULL
        AND st.category NOT IN ('DONE', 'CANCELLED')`,
    [workspaceId, shopId],
  )

  let best: { row: (typeof rows)[number]; day: PlainDate } | null = null
  for (const row of rows) {
    const day = tripDateOf({
      firstBlockStartsAt: row.first_block_starts_at,
      earliestStartAt: row.earliest_start_at,
      latestEndAt: row.latest_end_at,
    })
    if (day === null || day > today) continue
    if (!best || day < best.day) best = { row, day }
  }
  if (!best) return null
  return {
    id: best.row.id,
    title: best.row.title,
    statusCategory: best.row.category,
    latestEndAt: best.row.latest_end_at?.toISOString() ?? null,
    tripDate: best.day,
  }
}
