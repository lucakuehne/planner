import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common'
import {
  APP_TIMEZONE,
  shipmentEventDate,
  type PlainDate,
  type TrashEntityType,
  type TrashEntryDto,
  type TrashPlaceUsage as PlaceUsage,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import {
  ChangeFeedService,
  systemWriteContext,
  type WriteContext,
} from '../activity/change-feed.service'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService } from '../common/access-scope.service'
import { separateRestoredTask } from '../common/sort-order'
import { tagColorSql } from '../common/tag-color'
import { CONFIG, type AppConfig } from '../config/env'
import { ShipmentEffectsService } from '../procurement/shipment-effects.service'
import { bridgePurged, unbridgeRestored } from '../tasks/task-bridges'
import { lockTaskGraph, lockTaskWithParent } from '../tasks/task-lock'
import { TasksService } from '../tasks/tasks.service'

export type { TrashEntityType, TrashEntryDto }

/** Die Tabelle je Papierkorb-Typ. Fest verdrahtet — nie aus der Anfrage. */
const TABLES: Record<TrashEntityType, string> = {
  TASK: 'tasks',
  EVENT: 'events',
  PROCUREMENT_ITEM: 'procurement_items',
  SHIPMENT: 'shipments',
  SHOP: 'shops',
}

/**
 * Papierkorb über alle Objekttypen.
 *
 * Bewusst ohne eigene Indextabelle: `deleted_at` steht bereits auf den
 * Fachtabellen, und eine zweite Tabelle müsste bei jedem Löschen und
 * Wiederherstellen konsistent gehalten werden. Der Papierkorb wird selten
 * geöffnet — eine UNION über die Teilindizes ist dafür günstig genug.
 */
@Injectable()
export class TrashService {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly changeFeed: ChangeFeedService,
    private readonly shipmentEffects: ShipmentEffectsService,
    private readonly tasks: TasksService,
  ) {}

  async list(ctx: AuthContext): Promise<TrashEntryDto[]> {
    const scope = await this.scopes.forUser(ctx)

    const rows = await this.dataSource.query<
      Array<{
        entity_type: TrashEntityType
        entity_id: string
        title: string
        color: string | null
        deleted_at: Date
        parent_title: string | null
      }>
    >(
      // Läden, Artikel und Sendungen haben keine Tags und damit keine Farbe.
      `SELECT 'TASK' AS entity_type, t.id AS entity_id, t.title,
              ${tagColorSql('TASK', 't.id')} AS color, t.deleted_at,
              parent.title AS parent_title
         FROM tasks t
         LEFT JOIN tasks parent ON parent.id = t.parent_task_id
        WHERE t.deleted_at IS NOT NULL
          AND t.workspace_id = $1
       UNION ALL
       SELECT 'EVENT', e.id, e.title,
              ${tagColorSql('EVENT', 'e.id')}, e.deleted_at, NULL
         FROM events e
        WHERE e.deleted_at IS NOT NULL
          AND e.workspace_id = $1
       UNION ALL
       SELECT 'PROCUREMENT_ITEM', pi.id, pi.name, NULL, pi.deleted_at, NULL
         FROM procurement_items pi
        WHERE pi.deleted_at IS NOT NULL
          AND pi.workspace_id = $1
       UNION ALL
       SELECT 'SHIPMENT', sp.id, sp.title, NULL, sp.deleted_at, NULL
         FROM shipments sp
        WHERE sp.deleted_at IS NOT NULL
          AND sp.workspace_id = $1
       UNION ALL
       SELECT 'SHOP', sh.id, sh.name, NULL, sh.deleted_at, NULL
         FROM shops sh
        WHERE sh.deleted_at IS NOT NULL
          AND sh.workspace_id = $1
        ORDER BY deleted_at DESC
        LIMIT 500`,
      [scope.workspaceId],
    )

    const retentionMs = this.config.trash.retentionDays * 86_400_000
    const usage = await this.placeUsage(
      scope.workspaceId,
      rows.filter((row) => row.entity_type === 'SHOP').map((row) => row.entity_id),
    )
    return rows.map((row) => ({
      entityType: row.entity_type,
      entityId: row.entity_id,
      title: row.title,
      color: row.color,
      deletedAt: row.deleted_at.toISOString(),
      purgeAt: new Date(row.deleted_at.getTime() + retentionMs).toISOString(),
      parentTitle: row.parent_title,
      placeUsage: row.entity_type === 'SHOP' ? (usage.get(row.entity_id) ?? null) : null,
    }))
  }

  /**
   * Wo Orte im Papierkorb noch stehen (Entwurf Orte, 5.2 und E12): offene
   * Aufgaben (möglicher Ort oder Gang-Ort, nicht gelöscht), künftige Termine,
   * offene Besorgungen (an diesem Ort oder dort bestellt), offene Sendungen
   * (Händler oder Abholort) und laufende Serien: deren Prototyp nennt den Ort
   * ohne Fremdschlüssel, gerechnete Vorkommen haben keine Zeile (endgültig
   * gelöscht fiele er dort still weg).
   */
  private async placeUsage(
    workspaceId: string,
    shopIds: readonly string[],
  ): Promise<Map<string, PlaceUsage>> {
    const out = new Map<string, PlaceUsage>()
    if (shopIds.length === 0) return out
    const rows = await this.dataSource.query<Array<PlaceUsage & { id: string }>>(
      `SELECT sh.id,
              (SELECT count(DISTINCT t.id)::int
                 FROM tasks t JOIN statuses st ON st.id = t.status_id
                WHERE t.workspace_id = sh.workspace_id AND t.deleted_at IS NULL
                  AND st.category NOT IN ('DONE', 'CANCELLED')
                  AND (t.shop_id = sh.id
                       OR EXISTS (SELECT 1 FROM task_places tp
                                   WHERE tp.task_id = t.id AND tp.shop_id = sh.id))) AS tasks,
              (SELECT count(*)::int FROM events e
                WHERE e.workspace_id = sh.workspace_id AND e.place_id = sh.id
                  AND e.deleted_at IS NULL AND e.ends_at > now()) AS events,
              (SELECT count(*)::int FROM procurement_items pi
                WHERE pi.workspace_id = sh.workspace_id AND pi.deleted_at IS NULL
                  AND pi.acquired_at IS NULL
                  AND (EXISTS (SELECT 1 FROM procurement_item_shops pis
                                WHERE pis.item_id = pi.id AND pis.shop_id = sh.id)
                       OR (pi.ordered_shop_id = sh.id
                           AND pi.ordered_at >= pi.listed_at))) AS items,
              (SELECT count(*)::int FROM shipments sp
                WHERE sp.workspace_id = sh.workspace_id AND sp.deleted_at IS NULL
                  AND sp.done_at IS NULL
                  AND (sp.shop_id = sh.id OR sp.pickup_shop_id = sh.id)) AS shipments,
              (SELECT count(*)::int FROM recurrence_series rs
                WHERE rs.workspace_id = sh.workspace_id
                  AND (rs.ends_at IS NULL OR rs.ends_at > now())
                  AND ((rs.entity_type = 'EVENT' AND rs.prototype->>'placeId' = sh.id::text)
                       OR (rs.entity_type = 'TASK'
                           AND (rs.prototype->'placeIds' ? sh.id::text
                                OR rs.prototype->>'shopId' = sh.id::text)))) AS series
         FROM shops sh
        WHERE sh.workspace_id = $1 AND sh.id = ANY($2::uuid[])`,
      [workspaceId, shopIds],
    )
    for (const row of rows) {
      out.set(row.id, {
        tasks: row.tasks,
        events: row.events,
        items: row.items,
        shipments: row.shipments,
        series: row.series,
      })
    }
    return out
  }

  /**
   * Stellt ein Objekt wieder her.
   *
   * Bei einer Unteraufgabe wird der Elternteil mit wiederhergestellt — sonst
   * hinge sie an einem gelöschten Objekt und wäre nirgends sichtbar.
   */
  async restore(ctx: AuthContext, entityType: TrashEntityType, entityId: string): Promise<void> {
    const scope = await this.scopes.forUser(ctx)
    const table = TABLES[entityType]

    const rows = await this.dataSource.query<Array<{ workspace_id: string }>>(
      `SELECT workspace_id FROM ${table} WHERE id = $1 AND deleted_at IS NOT NULL`,
      [entityId],
    )
    const row = rows[0]
    if (!row) throw new NotFoundException('Dieser Eintrag liegt nicht im Papierkorb.')
    scope.assertCanWrite(row.workspace_id)

    /*
     * Alle Arten über den Änderungs-Strom (`docs/spec-diktat-aendern.md`,
     * 11.2): so geht der Live-Zeiger an die offenen Browser, und dieselbe
     * Wiederherstellung lässt sich aus «Rückgängig» des Diktats in dessen
     * Transaktion aufrufen (`restoreWithin`).
     */
    await this.changeFeed.inTransaction((wc) => this.restoreWithin(ctx, wc, entityType, entityId))
  }

  /** Wiederherstellen in einer bestehenden Transaktion — Verhalten wie `restore`. */
  async restoreWithin(
    ctx: AuthContext,
    wc: WriteContext,
    entityType: TrashEntityType,
    entityId: string,
  ): Promise<void> {
    const manager = wc.manager
    const table = TABLES[entityType]
    // Elternaufgabe vor dem Schritt, wie überall.
    if (entityType === 'TASK') await lockTaskWithParent(manager, entityId)
    // Gesperrt gelesen: zwei gleichzeitige Wiederherstellungen reihen sich auf.
    const locked = await manager.query<
      Array<{ id: string; workspace_id: string; parent_task_id: string | null }>
    >(
      `SELECT id, workspace_id,
              ${entityType === 'TASK' ? 'parent_task_id' : 'NULL AS parent_task_id'}
         FROM ${table} WHERE id = $1 AND deleted_at IS NOT NULL FOR UPDATE`,
      [entityId],
    )
    const row = locked[0]
    if (!row) throw new NotFoundException('Dieser Eintrag liegt nicht im Papierkorb.')
    const scope = await this.scopes.forUser(ctx, manager)
    scope.assertCanWrite(row.workspace_id)

    if (entityType === 'TASK' || entityType === 'EVENT') {
      // Vor dem Zurücksetzen: Der Zeitpunkt sagt, was seither überbrückt wurde.
      const restored =
        entityType === 'TASK'
          ? await manager.query<Array<{ id: string; deletedAt: Date }>>(
              `SELECT id, deleted_at AS "deletedAt" FROM tasks
                WHERE deleted_at IS NOT NULL
                  AND (id = $1 OR id = $2
                       -- Mit der Aufgabe gelöscht: dieselbe Transaktion, dieselbe Zeit.
                       -- Verglichen in SQL, ein Date verlöre die Mikrosekunden.
                       OR (parent_task_id = $1
                           AND deleted_at = (SELECT p.deleted_at FROM tasks p WHERE p.id = $1)))`,
              [entityId, row.parent_task_id],
            )
          : []
      await manager.query(`UPDATE ${table} SET deleted_at = NULL WHERE id = $1`, [entityId])

      if (entityType === 'TASK') {
        if (row.parent_task_id) {
          await manager.query(`UPDATE tasks SET deleted_at = NULL WHERE id = $1`, [
            row.parent_task_id,
          ])
        }
        // Schritte, die zusammen mit dieser Aufgabe gelöscht wurden, kommen mit
        // zurück. Früher einzeln gelöschte bleiben im Papierkorb.
        await manager.query(`UPDATE tasks SET deleted_at = NULL WHERE id = ANY($1::uuid[])`, [
          restored.map((entry) => entry.id),
        ])
        // Gleichstand mit einer inzwischen angelegten Aufgabe auflösen
        // (Eltern zuerst: ihre Gruppe ist die obere).
        for (const id of [row.parent_task_id, entityId]) {
          if (!id) continue
          const [placed] = await manager.query<
            Array<{ workspace_id: string; parent_task_id: string | null }>
          >(`SELECT workspace_id, parent_task_id FROM tasks WHERE id = $1`, [id])
          if (!placed) continue
          await separateRestoredTask(manager, {
            workspaceId: placed.workspace_id,
            parentTaskId: placed.parent_task_id,
            taskId: id,
          })
        }
      }
      // Über den Änderungs-Strom, damit auch andere offene Geräte es erfahren.
      await this.changeFeed.record(ctx, wc, {
        entityType,
        entityId,
        action: 'restored',
        workspaceId: row.workspace_id,
      })
      if (entityType === 'TASK') {
        await unbridgeRestored({ feed: this.changeFeed, ctx, wc }, restored)
        // Ein offener Schritt unter einer selbst abgeschlossenen Aufgabe öffnet sie.
        const settle = { stepBecameDone: false }
        await this.tasks.settleParentWithin(ctx, wc, row.parent_task_id, settle)
        await this.tasks.settleParentWithin(ctx, wc, entityId, settle)
      }
      return
    }

    if (entityType === 'SHOP') await this.assertShopNameFree(manager, entityId)
    if (entityType === 'SHIPMENT') await this.releaseTakenEvent(manager, entityId)

    // Kein Trigger setzt `updated_at` — ein rohes UPDATE muss es selbst tun.
    await manager.query(`UPDATE ${table} SET deleted_at = NULL, updated_at = now() WHERE id = $1`, [
      entityId,
    ])
    await this.changeFeed.record(ctx, wc, {
      entityType,
      entityId,
      action: 'restored',
      workspaceId: row.workspace_id,
    })
    /*
     * Ist das einzige Paket des Artikels angekommen, während er im
     * Papierkorb lag, hat `markDone` ihn übergangen. Zurückgeholt wäre er
     * sonst für immer offen — derselbe Abgleich wie nach dem Löschen einer
     * Sendung.
     */
    if (entityType === 'PROCUREMENT_ITEM') {
      const acquired = await this.shipmentEffects.reconcileAcquisition(wc, [entityId])
      if (acquired.length > 0) {
        await this.changeFeed.record(ctx, systemWriteContext(wc), {
          entityType,
          entityId,
          action: 'acquired',
          workspaceId: row.workspace_id,
        })
      }
    }
  }

  /** Endgültig entfernen. Ohne Rückweg. */
  async purge(ctx: AuthContext, entityType: TrashEntityType, entityId: string): Promise<void> {
    const scope = await this.scopes.forUser(ctx)
    const table = TABLES[entityType]

    const rows = await this.dataSource.query<Array<{ workspace_id: string }>>(
      `SELECT workspace_id FROM ${table} WHERE id = $1 AND deleted_at IS NOT NULL`,
      [entityId],
    )
    const row = rows[0]
    if (!row) throw new NotFoundException('Dieser Eintrag liegt nicht im Papierkorb.')
    scope.assertCanWrite(row.workspace_id)

    await this.dataSource.transaction(async (manager) => {
      // Der Fremdschlüssel löst danach Gänge, Kanten und Stützen anderer Aufgaben.
      await lockTaskGraph(manager, row.workspace_id)
      // Inzwischen zurückgeholt oder schon weg: nichts anfassen.
      const still = await manager.query<unknown[]>(
        `SELECT 1 FROM ${table} WHERE id = $1 AND deleted_at IS NOT NULL FOR UPDATE`,
        [entityId],
      )
      if (still.length === 0) {
        throw new NotFoundException('Dieser Eintrag liegt nicht im Papierkorb.')
      }
      if (entityType === 'TASK') await bridgePurged({ manager, readyJobs: [] }, entityId)
      if (entityType === 'TASK' || entityType === 'EVENT') {
        // Die polymorphen Tabellen haben keinen Fremdschluessel auf entity_id,
        // also hier von Hand aufraeumen.
        await manager.query(`DELETE FROM taggables WHERE entity_type = $1 AND entity_id = $2`, [
          entityType,
          entityId,
        ])
        await manager.query(`DELETE FROM comments WHERE entity_type = $1 AND entity_id = $2`, [
          entityType,
          entityId,
        ])
      }
      if (entityType === 'SHOP') {
        /*
         * Prototypen von Serien kennen keinen Fremdschlüssel: ihr Ort wird von
         * Hand gelöst. `location` bleibt als freier Ort stehen (Entwurf Orte,
         * 5.3) — wie bei den Terminen selbst, deren `place_id` die Migration
         * auf `NULL` setzt. Mögliche Orte von Aufgaben gehen per CASCADE mit.
         */
        await manager.query(
          `UPDATE recurrence_series SET prototype = prototype - 'placeId'
            WHERE entity_type = 'EVENT' AND prototype->>'placeId' = $1::text`,
          [entityId],
        )
        await manager.query(
          `UPDATE recurrence_series
              SET prototype = jsonb_set(prototype, '{placeIds}',
                    COALESCE((SELECT jsonb_agg(p) FROM jsonb_array_elements(prototype->'placeIds') p
                               WHERE p <> to_jsonb($1::text)), '[]'::jsonb))
            WHERE entity_type = 'TASK' AND prototype->'placeIds' ? $1::text`,
          [entityId],
        )
      }
      /*
       * Der Rest folgt den Fremdschlüsseln der Migration: Verknüpfungen
       * (Läden eines Artikels, Artikel einer Sendung) gehen per CASCADE mit;
       * Aufgaben und Sendungen, die auf einen Laden zeigen, verlieren nur den
       * Verweis (`SET NULL (shop_id)`), der Mandant bleibt stehen.
       */
      await manager.query(`DELETE FROM ${table} WHERE id = $1 AND deleted_at IS NOT NULL`, [
        entityId,
      ])
    })
  }

  /** Leert den ganzen Papierkorb des Mandanten. */
  async empty(ctx: AuthContext): Promise<{ removed: number }> {
    const scope = await this.scopes.forUser(ctx)
    // Wer nur lesen darf, bekommt 403 statt eines stillen „0 entfernt".
    scope.assertCanWrite(scope.workspaceId)
    const entries = await this.list(ctx)

    let removed = 0
    for (const entry of entries) {
      try {
        await this.purge(ctx, entry.entityType, entry.entityId)
        removed += 1
      } catch {
        // Ein Eintrag, den inzwischen jemand anderes entfernt oder
        // wiederhergestellt hat, bleibt aussen vor - der ganze Vorgang soll
        // daran nicht scheitern.
      }
    }
    return { removed }
  }

  /**
   * Ein Laden kommt nur zurück, wenn sein Name frei ist — sonst gäbe es zwei
   * «Coop», und `ux_shops_name` schlüge ohnehin an.
   */
  private async assertShopNameFree(manager: EntityManager, shopId: string): Promise<void> {
    const clash = await manager.query<Array<{ id: string }>>(
      `SELECT other.id
         FROM shops me
         JOIN shops other
           ON other.workspace_id = me.workspace_id
          AND lower(other.name) = lower(me.name)
          AND other.id <> me.id
          AND other.deleted_at IS NULL
        WHERE me.id = $1
        LIMIT 1`,
      [shopId],
    )
    if (clash.length > 0) {
      throw new ConflictException({
        message: 'Es gibt schon einen Ort mit diesem Namen. Benenne ihn zuerst um.',
        code: 'SHOP_NAME_TAKEN',
      })
    }
  }

  /**
   * Eine Sendung kommt ohne ein Lieferfenster zurück, das inzwischen nicht
   * mehr ihres sein kann: hängt der Termin schon an einer anderen Sendung
   * (`ux_shipments_event`) oder liegt er selbst im Papierkorb, wird
   * `event_id` geleert. Der Tag des Termins wandert nach `expected_on`, wie
   * beim Entfernen des Fensters — so geht das Datum nicht verloren.
   */
  private async releaseTakenEvent(manager: EntityManager, shipmentId: string): Promise<void> {
    const rows = await manager.query<
      Array<{
        event_id: string
        is_all_day: boolean | null
        start_date: string | null
        starts_at: Date | null
        event_gone: boolean
        taken: boolean
      }>
    >(
      `SELECT sp.event_id, e.is_all_day, e.start_date, e.starts_at,
              (e.id IS NULL OR e.deleted_at IS NOT NULL) AS event_gone,
              EXISTS (SELECT 1 FROM shipments other
                       WHERE other.event_id = sp.event_id AND other.id <> sp.id
                         AND other.deleted_at IS NULL) AS taken
         FROM shipments sp
         LEFT JOIN events e ON e.id = sp.event_id
        WHERE sp.id = $1 AND sp.event_id IS NOT NULL`,
      [shipmentId],
    )
    const row = rows[0]
    if (!row || (!row.taken && !row.event_gone)) return

    const day =
      row.starts_at !== null && row.is_all_day !== null
        ? shipmentEventDate(
            {
              isAllDay: row.is_all_day,
              startDate: row.start_date as PlainDate | null,
              startsAt: row.starts_at,
            },
            APP_TIMEZONE,
          )
        : null
    await manager.query(
      `UPDATE shipments
          SET event_id = NULL, expected_on = COALESCE(expected_on, $2::date), updated_at = now()
        WHERE id = $1`,
      [shipmentId, day],
    )
  }
}
