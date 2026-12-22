import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import {
  diffFields,
  isOrderRelevant,
  itemState,
  nextWalkRank,
  normalizeNotNeeded,
  sameFields,
  settleNotNeeded,
  type AcquireItemRequest,
  type CreateProcurementItemRequest,
  type ItemShopInput,
  type ItemSuggestionDto,
  type OrderItemsRequest,
  type OrderItemsResultDto,
  type ProcurementItemDto,
  type ProcurementItemFilter,
  type ProcurementItemListDto,
  type ProcurementItemWriteResultDto,
  type UpdateProcurementItemRequest,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import { ChangeFeedService, type WriteContext } from '../activity/change-feed.service'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { escapeLike } from '../common/like'
import { loadItemDtos, todayLocal } from './item-mapper'
import { ProcurementItem, ProcurementItemShop } from './procurement-item.entity'
import { loadItemLinks } from './shipment-mapper'

type Db = Pick<EntityManager, 'query'>

/** Felder eines Artikels, deren Änderung im Verlauf steht. */
const LOGGED_FIELDS = ['name', 'quantity', 'note', 'neededBy'] as const

/** Vorgabe für «Besorgtes anzeigen» — «Mehr anzeigen» erhöht in 50er-Schritten. */
const DEFAULT_ACQUIRED_LIMIT = 50

/** Ein Offline-Haken, der älter ist, gilt als «jetzt» (Spez. 3.4). */
const MAX_TICK_AGE_MS = 7 * 24 * 60 * 60 * 1000

const SUGGEST_LIMIT = 10

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `%`, `_` und `\` stehen in LIKE für Muster — im Suchtext meint man sie wörtlich. */
/**
 * Die Einkaufsliste.
 *
 * «Besorgt» ist eine Tatsache (`acquired_at`), ebenso «bestellt»
 * (`ordered_at`); alles andere — unterwegs, bereit, zurück — rechnet
 * `itemState` aus den Sendungen. Dieser Dienst
 * schreibt deshalb nur Artikel, Läden und die beiden Zeitstempel; die
 * Sendungen gehören dem Sendungsdienst.
 */
@Injectable()
export class ItemsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly changeFeed: ChangeFeedService,
  ) {}

  // ── Lesen ──────────────────────────────────────────────────────────────────

  /**
   * Alle offenen Artikel plus die neuesten `acquiredLimit` besorgten.
   *
   * Keine Seiten: eine private Einkaufsliste hat Dutzende offene Artikel,
   * nicht Tausende. Begrenzt wird nur das Besorgte, das ohne Grenze mit
   * jedem Einkauf wüchse.
   */
  async list(ctx: AuthContext, filter: ProcurementItemFilter): Promise<ProcurementItemListDto> {
    const scope = await this.scopes.forUser(ctx)
    const params: unknown[] = [scope.workspaceId]
    const where = ['pi.workspace_id = $1', 'pi.deleted_at IS NULL']

    const query = filter.query?.trim()
    if (query) {
      params.push(query)
      const q = `$${params.length}`
      params.push(`${escapeLike(query.toLowerCase())}%`)
      const prefix = `$${params.length}`
      where.push(
        `(pi.search_tsv @@ websearch_to_tsquery('german_unaccent', ${q})
          OR lower(pi.name) LIKE ${prefix})`,
      )
    }
    if (filter.shopId) {
      params.push(filter.shopId)
      where.push(
        `EXISTS (SELECT 1 FROM procurement_item_shops fpis
                  JOIN shops fs ON fs.id = fpis.shop_id AND fs.deleted_at IS NULL
                 WHERE fpis.item_id = pi.id AND fpis.shop_id::text = $${params.length})`,
      )
    }
    const clause = where.join(' AND ')
    const acquiredLimit = filter.acquiredLimit ?? DEFAULT_ACQUIRED_LIMIT

    const [openRows, acquiredRows, totalRows] = await Promise.all([
      this.dataSource.query<Array<{ id: string }>>(
        `SELECT pi.id FROM procurement_items pi
          WHERE ${clause} AND pi.acquired_at IS NULL
          ORDER BY pi.listed_at, pi.id`,
        params,
      ),
      this.dataSource.query<Array<{ id: string }>>(
        `SELECT pi.id FROM procurement_items pi
          WHERE ${clause} AND pi.acquired_at IS NOT NULL
          ORDER BY pi.acquired_at DESC, pi.id DESC
          LIMIT ${acquiredLimit}`,
        params,
      ),
      this.dataSource.query<Array<{ count: string }>>(
        `SELECT count(*) AS count FROM procurement_items pi
          WHERE ${clause} AND pi.acquired_at IS NOT NULL`,
        params,
      ),
    ])

    let items = await loadItemDtos(
      this.dataSource,
      scope.workspaceId,
      [...openRows, ...acquiredRows].map((row) => row.id),
      todayLocal(),
    )
    // Zustände sind gerechnet, nicht gespeichert — gefiltert wird danach.
    if (filter.states?.length) {
      const states = new Set(filter.states)
      items = items.filter((item) => states.has(item.state))
    }
    return { items, acquiredTotal: Number(totalRows[0]?.count ?? 0) }
  }

  /**
   * Autovervollständigung: höchstens 10 Treffer, Präfix oder enthalten.
   *
   * Besorgte zuerst, die jüngsten vorn: beim Erfassen sucht man meist den
   * Grundbedarf, den man letzte Woche schon gekauft hat — ihn wählen setzt
   * ihn samt Läden wieder auf die Liste.
   */
  async suggest(ctx: AuthContext, query: string): Promise<ItemSuggestionDto[]> {
    const scope = await this.scopes.forUser(ctx)
    const needle = escapeLike(query.trim().toLowerCase())
    const rows = await this.dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM procurement_items
        WHERE workspace_id = $1 AND deleted_at IS NULL AND lower(name) LIKE $2
        ORDER BY (acquired_at IS NULL), acquired_at DESC NULLS LAST,
                 (lower(name) LIKE $3) DESC, lower(name), id
        LIMIT ${SUGGEST_LIMIT}`,
      [scope.workspaceId, `%${needle}%`, `${needle}%`],
    )
    const items = await loadItemDtos(
      this.dataSource,
      scope.workspaceId,
      rows.map((row) => row.id),
      todayLocal(),
    )
    return items.map((item) => ({
      itemId: item.id,
      name: item.name,
      quantity: item.quantity,
      state: item.state,
      shopIds: item.shops.map((shop) => shop.shopId),
    }))
  }

  async get(ctx: AuthContext, itemId: string): Promise<ProcurementItemDto> {
    const scope = await this.scopes.forUser(ctx)
    await this.loadItem(scope, itemId, this.dataSource, 'read')
    return this.dto(scope.workspaceId, itemId)
  }

  // ── Schreiben ──────────────────────────────────────────────────────────────

  /**
   * Auf die Liste setzen.
   *
   * Gibt es einen besorgten Artikel gleichen Namens, kommt **dieser** wieder
   * auf die Liste — sonst stünde nach ein paar Wochen fünfmal «Milch» im
   * Besorgten, und die gelernte Gangreihenfolge begänne jedes Mal von vorn.
   * Seine Läden bleiben dabei, solange die Anfrage keine anderen nennt.
   */
  async create(
    ctx: AuthContext,
    request: CreateProcurementItemRequest,
  ): Promise<ProcurementItemWriteResultDto> {
    const { itemId, relisted, workspaceId } = await this.changeFeed.inTransaction((wc) =>
      this.createWithin(ctx, wc, request),
    )
    return { item: await this.dto(workspaceId, itemId), relisted }
  }

  /**
   * Auf die Liste setzen in einer **bestehenden** Transaktion — der Weg der
   * Diktat-Erfassung. Dieselben Prüfungen und dasselbe Wiederaufnehmen eines
   * besorgten Artikels gleichen Namens wie `create`.
   */
  async createWithin(
    ctx: AuthContext,
    wc: WriteContext,
    request: CreateProcurementItemRequest,
  ): Promise<{ itemId: string; relisted: boolean; workspaceId: string }> {
    const name = request.name.trim()
    const manager = wc.manager
    const scope = await this.scopes.forUser(ctx, manager)
    scope.assertCanWrite(scope.workspaceId)
    const shops = request.shops ?? []
    await this.assertShopsUsable(manager, scope.workspaceId, shops)

    const previous = await this.findAcquiredNamesake(manager, scope.workspaceId, name)
    const repo = manager.getRepository(ProcurementItem)

    if (previous) {
      const patch: Partial<ProcurementItem> = { name }
      if (request.quantity !== undefined) patch.quantity = request.quantity
      if (request.note !== undefined) patch.note = request.note
      if (request.neededBy !== undefined) patch.neededBy = request.neededBy
      const changes = diffFields(
        previous as unknown as Record<string, unknown>,
        patch as Record<string, unknown>,
        LOGGED_FIELDS,
      )
      // Rohes UPDATE wegen `listed_at = now()`: derselbe Zeitpunkt wie die
      // Transaktion, nicht die Uhr des Backends — sonst könnte eine im
      // selben Augenblick angelegte Verknüpfung davor liegen.
      await repo.update({ id: previous.id }, patch)
      await manager.query(
        `UPDATE procurement_items
            SET acquired_at = NULL, listed_at = now(), updated_at = now()
          WHERE id = $1`,
        [previous.id],
      )
      // Leer oder fehlend: die bisherigen Läden samt Preis, Link und Rang
      // bleiben («samt Laden wieder auf die Liste»).
      if (shops.length > 0) await this.replaceShops(manager, previous, shops)
      await this.settleMarks(manager, previous.id, request.notNeeded ?? previous.notNeeded)
      await this.changeFeed.record(ctx, wc, {
        entityType: 'PROCUREMENT_ITEM',
        entityId: previous.id,
        action: 'relisted',
        changes: changes.length > 0 ? changes : undefined,
        workspaceId: previous.workspaceId,
      })
      return { itemId: previous.id, relisted: true, workspaceId: previous.workspaceId }
    }

    const item = await repo.save(
      repo.create({
        workspaceId: scope.workspaceId,
        name,
        quantity: request.quantity ?? null,
        note: request.note ?? null,
        neededBy: request.neededBy ?? null,
        acquiredAt: null,
        // «Kein bestimmter Ort» nur ohne Orte (Löschregel, E8).
        notNeeded: settleNotNeeded(
          request.notNeeded,
          { PLACE: shops.length > 0 },
          'PROCUREMENT_ITEM',
        ),
      }),
    )
    if (shops.length > 0) await this.replaceShops(manager, item, shops)
    await this.changeFeed.record(ctx, wc, {
      entityType: 'PROCUREMENT_ITEM',
      entityId: item.id,
      action: 'created',
      workspaceId: item.workspaceId,
    })
    return { itemId: item.id, relisted: false, workspaceId: item.workspaceId }
  }

  /** `shops` ersetzt die Liste ganz — die gelernte Gangreihenfolge bleibt je Laden. */
  async update(
    ctx: AuthContext,
    itemId: string,
    request: UpdateProcurementItemRequest,
  ): Promise<ProcurementItemDto> {
    const workspaceId = await this.changeFeed.inTransaction((wc) =>
      this.updateWithin(ctx, wc, itemId, request),
    )
    return this.dto(workspaceId, itemId)
  }

  /** Ändern in einer bestehenden Transaktion (Diktat) — Verhalten wie `update`. */
  async updateWithin(
    ctx: AuthContext,
    wc: WriteContext,
    itemId: string,
    request: UpdateProcurementItemRequest,
  ): Promise<string> {
    {
      const manager = wc.manager
      const scope = await this.scopes.forUser(ctx, manager)
      const item = await this.loadItem(scope, itemId, manager, 'write', true)

      const patch: Partial<ProcurementItem> = {}
      if (request.name !== undefined) patch.name = request.name.trim()
      if (request.quantity !== undefined) patch.quantity = request.quantity
      if (request.note !== undefined) patch.note = request.note
      if (request.neededBy !== undefined) patch.neededBy = request.neededBy
      const changes = diffFields(
        item as unknown as Record<string, unknown>,
        patch as Record<string, unknown>,
        LOGGED_FIELDS,
      )

      if (request.shops !== undefined) {
        await this.assertShopsUsable(manager, item.workspaceId, request.shops)
        const before = await this.shopNamesOf(manager, item.id)
        await this.replaceShops(manager, item, request.shops)
        const after = await this.shopNamesOf(manager, item.id)
        if (before.join('\n') !== after.join('\n')) {
          // Namen statt Ids: eine UUID im Verlauf sagt niemandem etwas.
          changes.push({ field: 'shops', from: before, to: after })
        }
      }

      // «Kein bestimmter Ort» (Vervollständigen): nach dem Schreiben der Orte.
      const marks = await this.settleMarks(manager, item.id, request.notNeeded ?? item.notNeeded)
      if (marks) changes.push({ field: 'notNeeded', from: marks.from, to: marks.to })

      if (Object.keys(patch).length > 0) {
        await manager.getRepository(ProcurementItem).update({ id: item.id }, patch)
      } else if (request.shops !== undefined || marks) {
        // Nur die Läden geändert: der Artikel gilt trotzdem als geändert.
        await manager.query(`UPDATE procurement_items SET updated_at = now() WHERE id = $1`, [
          item.id,
        ])
      }
      if (changes.length > 0) {
        await this.changeFeed.record(ctx, wc, {
          entityType: 'PROCUREMENT_ITEM',
          entityId: item.id,
          action: 'updated',
          changes,
          workspaceId: item.workspaceId,
        })
      }
      return item.workspaceId
    }
  }

  /** In den Papierkorb — Läden und Sendungs-Verknüpfungen bleiben für ein Wiederherstellen. */
  async remove(ctx: AuthContext, itemId: string): Promise<void> {
    await this.changeFeed.inTransaction((wc) => this.removeWithin(ctx, wc, itemId))
  }

  /** In den Papierkorb in einer bestehenden Transaktion (Diktat). */
  async removeWithin(ctx: AuthContext, wc: WriteContext, itemId: string): Promise<void> {
    {
      const scope = await this.scopes.forUser(ctx, wc.manager)
      const item = await this.loadItem(scope, itemId, wc.manager, 'write', true)
      await wc.manager.getRepository(ProcurementItem).softDelete({ id: item.id })
      await this.changeFeed.record(ctx, wc, {
        entityType: 'PROCUREMENT_ITEM',
        entityId: item.id,
        action: 'deleted',
        workspaceId: item.workspaceId,
      })
    }
  }

  /**
   * Abhaken bzw. zurücknehmen, idempotent über den Zielzustand.
   *
   * Im Ladenmodus (mit `shopId` und `tickPosition`) lernt der Artikel dabei
   * seine Stelle im Laden. Ohne Laden — die Liste am Schreibtisch — wird nichts
   * gelernt: die Reihenfolge dort sagt nichts über den Weg durch den Laden.
   */
  async acquire(
    ctx: AuthContext,
    itemId: string,
    request: AcquireItemRequest,
  ): Promise<ProcurementItemDto> {
    const workspaceId = await this.changeFeed.inTransaction((wc) =>
      this.acquireWithin(ctx, wc, itemId, request),
    )
    return this.dto(workspaceId, itemId)
  }

  /** Abhaken bzw. zurücknehmen in einer bestehenden Transaktion (Diktat). */
  async acquireWithin(
    ctx: AuthContext,
    wc: WriteContext,
    itemId: string,
    request: AcquireItemRequest,
  ): Promise<string> {
    {
      const manager = wc.manager
      const scope = await this.scopes.forUser(ctx, manager)
      const item = await this.loadItem(scope, itemId, manager, 'write', true)

      if (request.acquired && item.acquiredAt === null) {
        await this.markAcquired(manager, item, request)
        await this.recordSimple(ctx, wc, item, 'acquired')
      } else if (!request.acquired && item.acquiredAt !== null) {
        // `listed_at` bleibt: der Artikel war ja nie weg von der Liste, der
        // Haken war bloss falsch gesetzt.
        await manager.query(
          `UPDATE procurement_items SET acquired_at = NULL, updated_at = now() WHERE id = $1`,
          [item.id],
        )
        await this.recordSimple(ctx, wc, item, 'unacquired')
      }
      return item.workspaceId
    }
  }

  /**
   * Wieder auf die Liste, idempotent.
   *
   * Gilt für jeden besorgten Artikel — auch einen, der gerade zurückgeht
   * («RETURNING» hat ebenfalls `acquired_at`): wer das Ersatzteil schon vor
   * dem Ende der Rücksendung wieder auf die Liste setzt, soll das können.
   */
  async relist(ctx: AuthContext, itemId: string): Promise<ProcurementItemDto> {
    const workspaceId = await this.changeFeed.inTransaction(async (wc) => {
      const manager = wc.manager
      const scope = await this.scopes.forUser(ctx, manager)
      const item = await this.loadItem(scope, itemId, manager, 'write', true)
      if (item.acquiredAt !== null) {
        await manager.query(
          `UPDATE procurement_items
              SET acquired_at = NULL, listed_at = now(), updated_at = now()
            WHERE id = $1`,
          [item.id],
        )
        await this.recordSimple(ctx, wc, item, 'relisted')
      }
      return item.workspaceId
    })
    return this.dto(workspaceId, itemId)
  }

  /**
   * «Bestellt» setzen bzw. zurücknehmen, für mehrere Artikel auf einmal
   * (Entscheid 22.12.2026). Idempotent über den Zielzustand:
   *
   * - `ordered: true` trifft nur Artikel im Zustand OPEN. Wer schon bestellt,
   *   besorgt, unterwegs oder auf dem Rückweg ist, bleibt still, wie er ist:
   *   So überschreibt ein zweites «Bestellt bei …» weder Ort noch «seit», und
   *   das Rückgängig nimmt nie eine fremde Bestellung zurück.
   * - `ordered: false` trifft nur Artikel, deren Bestellung zählt und die
   *   nicht besorgt sind (ein besorgter Artikel wird über den Haken offen).
   *   Mit `ifOrderedAt` (Rückgängig von «Bestellt bei …») nur die mit genau
   *   diesem «seit»: eine inzwischen anderswo neu gesetzte Bestellung bleibt.
   *
   * Ein fehlender, gelöschter oder fremder Artikel lässt das Ganze scheitern
   * (404): eine halbe Bestellung wäre schwerer zu verstehen als keine.
   */
  async order(ctx: AuthContext, request: OrderItemsRequest): Promise<OrderItemsResultDto> {
    const ids = request.itemIds
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Ein Artikel steht doppelt in der Liste.')
    }
    if (!ids.every((id) => UUID_RE.test(id))) {
      throw new NotFoundException('Diesen Artikel gibt es nicht.')
    }
    if (!request.ordered && request.shopId) {
      throw new BadRequestException('Ein Bestellort passt nur zu «bestellt».')
    }
    if (request.ordered && request.ifOrderedAt) {
      throw new BadRequestException('«Nur wenn bestellt seit» passt nur zum Zurücknehmen.')
    }
    const ifOrderedAt = request.ifOrderedAt ? Date.parse(request.ifOrderedAt) : null

    const { workspaceId, changed } = await this.changeFeed.inTransaction(async (wc) => {
      const manager = wc.manager
      const scope = await this.scopes.forUser(ctx, manager)
      scope.assertCanWrite(scope.workspaceId)
      // Sperren in fester Reihenfolge: zwei gleichzeitige Bestellungen mit
      // überlappender Auswahl warten aufeinander, statt sich zu verklemmen.
      await manager.query(
        `SELECT id FROM procurement_items WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
        [ids],
      )
      const rows = await manager.query<
        Array<{
          id: string
          acquired_at: Date | null
          listed_at: Date
          ordered_at: Date | null
        }>
      >(
        `SELECT id, acquired_at, listed_at, ordered_at FROM procurement_items
          WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND deleted_at IS NULL`,
        [ids, scope.workspaceId],
      )
      if (rows.length !== ids.length) throw new NotFoundException('Diesen Artikel gibt es nicht.')

      let target: string[]
      if (request.ordered) {
        const shopId = request.shopId ?? null
        if (shopId) await this.assertShopsUsable(manager, scope.workspaceId, [{ shopId }])
        const links = await loadItemLinks(manager, ids)
        target = rows
          .filter(
            (row) =>
              itemState(
                { acquiredAt: row.acquired_at, listedAt: row.listed_at, orderedAt: row.ordered_at },
                links.get(row.id) ?? [],
              ) === 'OPEN',
          )
          .map((row) => row.id)
        if (target.length > 0) {
          // Das alte «seit» (Rückgängig von «Wieder offen») nur, wenn es
          // nicht in der Zukunft und nicht vor dem letzten «auf die Liste» liegt.
          await manager.query(
            `UPDATE procurement_items
                SET ordered_at = CASE
                      WHEN $3::timestamptz IS NOT NULL AND $3::timestamptz <= now()
                           AND $3::timestamptz >= listed_at THEN $3::timestamptz
                      ELSE now() END,
                    ordered_shop_id = $2, updated_at = now()
              WHERE id = ANY($1::uuid[])`,
            [target, shopId, request.orderedAt ? new Date(request.orderedAt).toISOString() : null],
          )
        }
      } else {
        target = rows
          .filter(
            (row) =>
              row.acquired_at === null &&
              isOrderRelevant({
                acquiredAt: null,
                listedAt: row.listed_at,
                orderedAt: row.ordered_at,
              }) &&
              (ifOrderedAt === null || row.ordered_at?.getTime() === ifOrderedAt),
          )
          .map((row) => row.id)
        if (target.length > 0) {
          await manager.query(
            `UPDATE procurement_items
                SET ordered_at = NULL, ordered_shop_id = NULL, updated_at = now()
              WHERE id = ANY($1::uuid[])`,
            [target],
          )
        }
      }
      const changedSet = new Set(target)
      // Verlauf und Echtzeit in der Reihenfolge der Anfrage.
      for (const id of ids) {
        if (!changedSet.has(id)) continue
        await this.changeFeed.record(ctx, wc, {
          entityType: 'PROCUREMENT_ITEM',
          entityId: id,
          action: request.ordered ? 'ordered' : 'unordered',
          workspaceId: scope.workspaceId,
        })
      }
      return { workspaceId: scope.workspaceId, changed: ids.filter((id) => changedSet.has(id)) }
    })

    const items = await loadItemDtos(this.dataSource, workspaceId, ids, todayLocal())
    return { items, changedItemIds: changed }
  }

  // ── intern ─────────────────────────────────────────────────────────────────

  private async dto(workspaceId: string, itemId: string): Promise<ProcurementItemDto> {
    const [dto] = await loadItemDtos(this.dataSource, workspaceId, [itemId], todayLocal())
    if (!dto) throw new NotFoundException('Diesen Artikel gibt es nicht.')
    return dto
  }

  /**
   * Lädt einen Artikel ausserhalb des Papierkorbs.
   *
   * `lock`: Zeile zuerst sperren, dann lesen — zwei Haken gleichzeitig
   * (Doppeltipp, Nachsenden aus der Offline-Warteschlange) reihen sich auf,
   * und der zweite sieht den Zielzustand schon erreicht.
   */
  private async loadItem(
    scope: Scope,
    itemId: string,
    db: Pick<EntityManager, 'getRepository' | 'query'>,
    mode: 'read' | 'write',
    lock = false,
  ): Promise<ProcurementItem> {
    if (lock) {
      await db.query(`SELECT id FROM procurement_items WHERE id = $1 FOR UPDATE`, [itemId])
    }
    const item = await db.getRepository(ProcurementItem).findOne({ where: { id: itemId } })
    if (!item) throw new NotFoundException('Diesen Artikel gibt es nicht.')
    if (mode === 'write') scope.assertCanWrite(item.workspaceId)
    else scope.assertCanRead(item.workspaceId)
    return item
  }

  /**
   * Der besorgte Artikel gleichen Namens (ohne Gross/Klein und Rand-Leerzeichen),
   * der jüngste zuerst. Nur im Zustand ACQUIRED: was gerade zurückgeht, bleibt
   * beim Rücksendungs-Ablauf.
   */
  private async findAcquiredNamesake(
    manager: EntityManager,
    workspaceId: string,
    name: string,
  ): Promise<ProcurementItem | null> {
    const rows = await manager.query<Array<{ id: string }>>(
      `SELECT pi.id FROM procurement_items pi
        WHERE pi.workspace_id = $1 AND pi.deleted_at IS NULL AND pi.acquired_at IS NOT NULL
          AND lower(btrim(pi.name)) = lower(btrim($2))
          AND NOT EXISTS (
            SELECT 1 FROM shipment_items si
              JOIN shipments sh ON sh.id = si.shipment_id
             WHERE si.item_id = pi.id AND sh.deleted_at IS NULL AND sh.done_at IS NULL
               AND sh.direction = 'OUT' AND sh.out_kind = 'RETURN')
        ORDER BY pi.acquired_at DESC, pi.id
        LIMIT 1
        FOR UPDATE OF pi`,
      [workspaceId, name],
    )
    const id = rows[0]?.id
    if (!id) return null
    return manager.getRepository(ProcurementItem).findOneByOrFail({ id })
  }

  /** Jeder genannte Laden muss im Mandanten liegen und darf nicht gelöscht sein. */
  private async assertShopsUsable(
    db: Db,
    workspaceId: string,
    shops: readonly ItemShopInput[],
  ): Promise<void> {
    if (shops.length === 0) return
    const ids = shops.map((shop) => shop.shopId)
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Ein Ort steht doppelt in der Liste.')
    }
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    if (!ids.every((id) => uuid.test(id))) {
      throw new NotFoundException('Diesen Ort gibt es nicht.')
    }
    const rows = await db.query<Array<{ id: string }>>(
      `SELECT id FROM shops
        WHERE workspace_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL`,
      [workspaceId, ids],
    )
    if (rows.length !== ids.length) throw new NotFoundException('Diesen Ort gibt es nicht.')
  }

  /**
   * Ersetzt die Läden eines Artikels; `position` = Stelle im Feld.
   *
   * Löschen und neu einfügen statt einzeln umzustellen: so kollidiert
   * `ux_procurement_item_shops_position` beim Umsortieren nie. Die gelernte
   * Gangreihenfolge gehört aber zum Paar (Artikel, Laden) und überlebt das —
   * sie wird vorher gemerkt.
   *
   * Zeilen zu Läden im Papierkorb bleiben stehen (die Oberfläche kennt sie
   * nicht und kann sie nicht mitschicken); sie rücken hinter die neue Liste.
   */
  private async replaceShops(
    manager: EntityManager,
    item: Pick<ProcurementItem, 'id' | 'workspaceId'>,
    shops: readonly ItemShopInput[],
  ): Promise<void> {
    const existing = await manager.query<
      Array<{
        shop_id: string
        walk_rank: number | null
        price_rappen: number | null
        url: string | null
        deleted: boolean
        position: number
      }>
    >(
      `SELECT pis.shop_id, pis.walk_rank, pis.price_rappen, pis.url, pis.position,
              (s.deleted_at IS NOT NULL) AS deleted
         FROM procurement_item_shops pis
         JOIN shops s ON s.id = pis.shop_id
        WHERE pis.item_id = $1
        ORDER BY pis.position`,
      [item.id],
    )
    const rankOf = new Map(existing.map((row) => [row.shop_id, row.walk_rank]))
    const wanted = new Set(shops.map((shop) => shop.shopId))
    const kept = existing.filter((row) => row.deleted && !wanted.has(row.shop_id))

    await manager.query(`DELETE FROM procurement_item_shops WHERE item_id = $1`, [item.id])

    const repo = manager.getRepository(ProcurementItemShop)
    const rows = [
      ...shops.map((shop) => ({
        itemId: item.id,
        shopId: shop.shopId,
        workspaceId: item.workspaceId,
        priceRappen: shop.priceRappen ?? null,
        url: shop.url ?? null,
        walkRank: rankOf.get(shop.shopId) ?? null,
      })),
      ...kept.map((row) => ({
        itemId: item.id,
        shopId: row.shop_id,
        workspaceId: item.workspaceId,
        priceRappen: row.price_rappen,
        url: row.url,
        walkRank: row.walk_rank,
      })),
    ]
    // Höchstens 20 Stellen (CHECK 0…19): was darüber hinausginge, wären
    // ohnehin nur Läden im Papierkorb — die fallen dann weg.
    const limited = rows.slice(0, 20)
    if (limited.length > 0) {
      await repo.insert(limited.map((row, position) => repo.create({ ...row, position })))
    }
  }

  /**
   * Setzt die Ignoriert-Marken nach der Löschregel (E8): «Kein bestimmter
   * Ort» nur, solange der Artikel keinen Ort hat (auch keinen im
   * Papierkorb). Liefert die Änderung oder `null`.
   */
  private async settleMarks(
    db: Db,
    itemId: string,
    wanted: readonly string[],
  ): Promise<{ from: string[]; to: string[] } | null> {
    const [row] = await db.query<Array<{ not_needed: string[]; has_place: boolean }>>(
      `SELECT not_needed,
              EXISTS (SELECT 1 FROM procurement_item_shops ps WHERE ps.item_id = pi.id) AS has_place
         FROM procurement_items pi WHERE pi.id = $1`,
      [itemId],
    )
    if (!row) return null
    const from = normalizeNotNeeded(row.not_needed, 'PROCUREMENT_ITEM')
    const to = settleNotNeeded(wanted, { PLACE: row.has_place }, 'PROCUREMENT_ITEM')
    if (sameFields(from, to)) return null
    await db.query(`UPDATE procurement_items SET not_needed = $2::text[] WHERE id = $1`, [
      itemId,
      to,
    ])
    return { from, to }
  }

  private async shopNamesOf(db: Db, itemId: string): Promise<string[]> {
    const rows = await db.query<Array<{ name: string }>>(
      `SELECT s.name FROM procurement_item_shops pis
         JOIN shops s ON s.id = pis.shop_id AND s.deleted_at IS NULL
        WHERE pis.item_id = $1
        ORDER BY pis.position`,
      [itemId],
    )
    return rows.map((row) => row.name)
  }

  private async markAcquired(
    manager: EntityManager,
    item: ProcurementItem,
    request: AcquireItemRequest,
  ): Promise<void> {
    /*
     * Offline abgehakt: der Zeitpunkt des Hakens zählt, nicht der des
     * Nachsendens — aber nie in der Zukunft, und ein Haken, der länger als
     * eine Woche in der Warteschlange lag, ist eher ein vergessenes Gerät als
     * eine verlässliche Uhrzeit.
     */
    const now = Date.now()
    const ticked = request.tickedAt ? Date.parse(request.tickedAt) : Number.NaN
    const useTicked = Number.isFinite(ticked) && now - ticked <= MAX_TICK_AGE_MS && ticked < now
    await manager.query(
      `UPDATE procurement_items
          SET acquired_at = ${useTicked ? '$2::timestamptz' : 'now()'}, updated_at = now()
        WHERE id = $1`,
      useTicked ? [item.id, new Date(ticked).toISOString()] : [item.id],
    )

    if (request.shopId && request.tickPosition !== null && request.tickPosition !== undefined) {
      const rows = await manager.query<Array<{ walk_rank: number | null }>>(
        `SELECT walk_rank FROM procurement_item_shops
          WHERE item_id = $1 AND shop_id::text = $2
          FOR UPDATE`,
        [item.id, request.shopId],
      )
      const row = rows[0]
      // Hängt der Laden nicht am Artikel, gibt es nichts zu lernen.
      if (row) {
        await manager.query(
          `UPDATE procurement_item_shops SET walk_rank = $3, updated_at = now()
            WHERE item_id = $1 AND shop_id::text = $2`,
          [item.id, request.shopId, nextWalkRank(row.walk_rank, request.tickPosition)],
        )
      }
    }
  }

  private async recordSimple(
    ctx: AuthContext,
    wc: WriteContext,
    item: ProcurementItem,
    action: 'acquired' | 'unacquired' | 'relisted',
  ): Promise<void> {
    await this.changeFeed.record(ctx, wc, {
      entityType: 'PROCUREMENT_ITEM',
      entityId: item.id,
      action,
      workspaceId: item.workspaceId,
    })
  }
}
