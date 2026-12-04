import { Injectable, NotFoundException } from '@nestjs/common'
import {
  APP_TIMEZONE,
  ERRAND_TASK_MINUTES,
  errandTaskTitle,
  localDateOf,
  startOfLocalDay,
  tripDateOf,
  type PlainDate,
  type ShipmentDirection,
  type ShipmentOutKind,
} from '@planner/shared'
import { systemWriteContext, type WriteContext } from '../activity/change-feed.service'
import type { AuthContext } from '../auth/auth-context'
import { TasksService } from '../tasks/tasks.service'
import { ShipmentEffectsService } from './shipment-effects.service'

/**
 * Abholen bzw. Abgeben einplanen: an einen passenden Gang hängen oder einen
 * anlegen (Folge 6).
 *
 * Erst anhängen, dann anlegen: wer am Donnerstag ohnehin zur Post geht, soll
 * nicht eine zweite Aufgabe «Paket abholen (Post)» daneben bekommen.
 */
@Injectable()
export class ErrandTaskService {
  constructor(
    private readonly tasks: TasksService,
    private readonly effects: ShipmentEffectsService,
  ) {}

  /**
   * Hängt die Sendung an einen Gang. Der Aufrufer hat die Sendung schon
   * gesperrt und meldet sie selbst; hier entstehen nur der Gang (Herkunft
   * `SYSTEM`) und die Verknüpfung.
   */
  async attachOrCreate(
    ctx: AuthContext,
    wc: WriteContext,
    shipmentId: string,
    p: { placeShopId: string | null; deadline: PlainDate | null },
  ): Promise<{ taskId: string; created: boolean }> {
    const db = wc.manager
    const shipments = await db.query<
      Array<{
        workspace_id: string
        direction: ShipmentDirection
        out_kind: ShipmentOutKind | null
      }>
    >(
      `SELECT workspace_id, direction, out_kind FROM shipments
        WHERE id = $1 AND deleted_at IS NULL`,
      [shipmentId],
    )
    const shipment = shipments[0]
    if (!shipment) throw new NotFoundException('Diese Sendung gibt es nicht.')

    let placeName: string | null = null
    if (p.placeShopId) {
      const shops = await db.query<Array<{ name: string }>>(
        `SELECT name FROM shops WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
        [p.placeShopId, shipment.workspace_id],
      )
      if (!shops[0]) throw new NotFoundException('Diesen Laden gibt es nicht.')
      placeName = shops[0].name
    }

    const existing = p.placeShopId
      ? await this.findTrip(db, shipment.workspace_id, p.placeShopId, p.deadline)
      : null
    if (existing) {
      /*
       * Hat das System den Gang für eine andere Sendung erzeugt, ist er auch
       * für diese ein erzeugter Gang: «erzeugt» gehört zur Aufgabe, nicht zur
       * einzelnen Sendung. Sonst schlösse «Paket von Hand erledigt» den Gang
       * nur, wenn zufällig die erzeugende Sendung als letzte fertig wird, die
       * Frist dieser Sendung sperrte die Deadline nicht mit, und nach zwei
       * «doch nicht bereit» bliebe ein verwaister Gang liegen.
       */
      const generated = await db.query<Array<{ id: string }>>(
        `SELECT id FROM shipments
          WHERE task_id = $1 AND task_generated AND deleted_at IS NULL AND id <> $2
          LIMIT 1`,
        [existing, shipmentId],
      )
      await this.link(db, shipmentId, existing, generated.length > 0)
      // Die frühere Frist dieser Sendung zieht die Deadline des Gangs mit.
      if (generated.length > 0) await this.effects.syncTaskDeadline(ctx, wc, existing)
      return { taskId: existing, created: false }
    }

    /*
     * Die Deadline als **Beginn** des Fristtags: `normalizeDates` macht aus
     * `latestEndAt` selbst die exklusive Grenze (Folgetag 00:00). Wer hier
     * schon die Grenze übergibt, landet einen Tag zu spät.
     */
    const task = await this.tasks.createWithin(ctx, systemWriteContext(wc), {
      title: errandTaskTitle(shipment.direction, shipment.out_kind, placeName),
      shopId: p.placeShopId,
      estimatedDurationMinutes: ERRAND_TASK_MINUTES,
      latestEndAt: p.deadline ? startOfLocalDay(p.deadline).toISOString() : null,
    })
    await this.link(db, shipmentId, task.id, true)
    return { taskId: task.id, created: true }
  }

  /**
   * Der früheste offene Gang zu diesem Ort mit Tag zwischen heute und der
   * Frist (ohne Frist: ab heute).
   *
   * Gänge in der Vergangenheit zählen nicht — ein überfälliger Einkauf von
   * letzter Woche ist kein Plan, dort vorbeizugehen. Ungeplante Gänge (ohne
   * Tag) auch nicht: man wüsste nicht, ob sie vor der Frist liegen.
   */
  private async findTrip(
    db: WriteContext['manager'],
    workspaceId: string,
    placeShopId: string,
    deadline: PlainDate | null,
  ): Promise<string | null> {
    const rows = await db.query<
      Array<{
        id: string
        created_at: Date
        earliest_start_at: Date | null
        latest_end_at: Date | null
        first_block_starts_at: Date | null
      }>
    >(
      `SELECT t.id, t.created_at, t.earliest_start_at, t.latest_end_at,
              (SELECT min(b.starts_at) FROM time_blocks b WHERE b.task_id = t.id)
                AS first_block_starts_at
         FROM tasks t
         JOIN statuses st ON st.id = t.status_id
        WHERE t.workspace_id = $1 AND t.shop_id = $2
          AND t.deleted_at IS NULL AND t.completed_at IS NULL
          AND st.category NOT IN ('DONE', 'CANCELLED')`,
      [workspaceId, placeShopId],
    )
    const today = localDateOf(new Date(), APP_TIMEZONE)
    const candidates = rows
      .map((row) => ({
        id: row.id,
        createdAt: row.created_at.getTime(),
        tripDate: tripDateOf({
          firstBlockStartsAt: row.first_block_starts_at,
          earliestStartAt: row.earliest_start_at,
          latestEndAt: row.latest_end_at,
        }),
      }))
      .filter(
        (row): row is { id: string; createdAt: number; tripDate: PlainDate } =>
          row.tripDate !== null &&
          row.tripDate >= today &&
          (deadline === null || row.tripDate <= deadline),
      )
      .sort(
        (a, b) =>
          a.tripDate.localeCompare(b.tripDate) ||
          a.createdAt - b.createdAt ||
          a.id.localeCompare(b.id),
      )
    /*
     * Den Gang sperren, bevor die Sendung daran gehängt wird — aber mit
     * `SKIP LOCKED`: die Sendung ist schon gesperrt, und ein Warten auf die
     * Aufgabe kehrte die Sperr-Reihenfolge (Aufgabe → Sendung) um. Hat jemand
     * anderes den Gang gerade in der Hand (etwa beim Abhaken), nimmt man den
     * nächsten oder legt einen neuen an. Ohne Sperre sähe das gleichzeitige
     * Abhaken die neue Verknüpfung nicht, und das Paket hinge offen an einem
     * erledigten Gang. Der Status wird nach dem Sperren neu geprüft.
     */
    for (const candidate of candidates) {
      const locked = await db.query<Array<{ id: string }>>(
        `SELECT t.id FROM tasks t JOIN statuses st ON st.id = t.status_id
          WHERE t.id = $1 AND t.deleted_at IS NULL AND t.completed_at IS NULL
            AND st.category NOT IN ('DONE', 'CANCELLED')
          FOR UPDATE OF t SKIP LOCKED`,
        [candidate.id],
      )
      if (locked.length > 0) return candidate.id
    }
    return null
  }

  private async link(
    db: WriteContext['manager'],
    shipmentId: string,
    taskId: string,
    generated: boolean,
  ): Promise<void> {
    await db.query(
      `UPDATE shipments SET task_id = $2, task_generated = $3, updated_at = now() WHERE id = $1`,
      [shipmentId, taskId, generated],
    )
  }
}
