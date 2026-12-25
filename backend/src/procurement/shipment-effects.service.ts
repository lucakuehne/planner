import { Injectable } from '@nestjs/common'
import {
  allInboundDone,
  endOfLocalDayExclusive,
  shipmentEventDate,
  type EventStatus,
  type PlainDate,
  type ShipmentDirection,
  type ShipmentDoneEffects,
  type ShipmentDoneVia,
  type ShipmentOutKind,
  type StatusCategory,
} from '@planner/shared'
import type { EntityManager } from 'typeorm'
import {
  ChangeFeedService,
  systemWriteContext,
  type WriteContext,
} from '../activity/change-feed.service'
import type { AuthContext } from '../auth/auth-context'
import { bridgeDeleted } from '../tasks/task-bridges'
import { lockTaskGraph, lockTasksWithParents } from '../tasks/task-lock'
import { recomputeReadiness } from '../tasks/task-readiness'
import { loadItemLinks } from './shipment-mapper'

/**
 * Die Folgen, die Aufgaben und Termine für Sendungen auslösen — und
 * umgekehrt (Folgen 3–7 der Spezifikation).
 *
 * Liegt im `ProcurementCoreModule`, damit `TasksModule` und `EventsModule`
 * ihn importieren können, ohne an `ProcurementModule` (und damit an sich
 * selbst) zu hängen. Arbeitet deshalb mit rohem SQL statt über
 * `TasksService`/`EventsService`.
 *
 * **Sperr-Reihenfolge**, überall gleich: Aufgabengraph (`lockTaskGraph`) →
 * Elternaufgabe → Aufgabe → Termin → Sendung(en) nach Id → Artikel nach Id. Zwei Vorgänge, die dieselben Zeilen in anderer
 * Reihenfolge sperren, verklemmen sich sonst gegenseitig — etwa «Paket von
 * Hand erledigt» (beginnt bei der Sendung) und «Gang abgehakt» (beginnt bei
 * der Aufgabe) im selben Augenblick.
 *
 * **Rohe `UPDATE`s setzen `updated_at` selbst** — es gibt keinen Trigger. Die
 * einzige Ausnahme ist das Nachziehen der Deadline: das System berührt die
 * Aufgabe damit nicht (sonst gälte sie nie mehr als unberührt und bliebe
 * beim Zurücknehmen liegen).
 */

type Db = Pick<EntityManager, 'query'>

/**
 * Was zum Erledigen einer Aufgabe gehört und nur `TasksService` kann. Schliesst
 * oder öffnet eine Sendung ihren Gang, gilt dafür dasselbe wie beim Häkchen.
 */
export interface TaskHooks {
  /** Selbstabschluss: Ist der Gang ein Schritt, zieht seine Elternaufgabe nach. */
  settleParent(
    ctx: AuthContext,
    wc: WriteContext,
    parentId: string | null,
    options: { stepBecameDone: boolean },
  ): Promise<void>
  /** Nach dem Abschluss: Wiederholt sich der Gang, entsteht die Folgeaufgabe. */
  spawnSuccessor(
    ctx: AuthContext,
    wc: WriteContext,
    taskId: string,
    completedAt: Date,
  ): Promise<void>
  /** Vor dem Öffnen: die Folgeaufgabe weglegen, oder 409 `SUCCESSOR_IN_USE`. */
  takeBackSuccessor(ctx: AuthContext, wc: WriteContext, taskId: string): Promise<void>
}

/** Eine Sendungszeile, wie `SELECT *` sie liefert. */
export interface ShipmentRow {
  id: string
  workspace_id: string
  direction: ShipmentDirection
  out_kind: ShipmentOutKind | null
  title: string
  shop_id: string | null
  order_ref: string | null
  carrier: string | null
  tracking: string | null
  expected_on: PlainDate | null
  event_id: string | null
  pickup_shop_id: string | null
  ready_at: Date | null
  pickup_until: PlainDate | null
  send_by: PlainDate | null
  replace_needed: boolean
  task_id: string | null
  task_generated: boolean
  done_at: Date | null
  done_via: ShipmentDoneVia | null
  done_effects: ShipmentDoneEffects | null
  note: string | null
  created_at: Date
  updated_at: Date
  deleted_at: Date | null
}

const SHIPMENT_COLUMNS = `id, workspace_id, direction, out_kind, title, shop_id, order_ref, carrier,
  tracking, expected_on, event_id, pickup_shop_id, ready_at, pickup_until, send_by, replace_needed,
  task_id, task_generated, done_at, done_via, done_effects, note, created_at, updated_at, deleted_at`

function sortedUnique(values: ReadonlyArray<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => !!value))].sort()
}

/**
 * Sperrt Sendungen in der globalen Reihenfolge: zuerst den Aufgabengraphen,
 * auch wenn (noch) keine Aufgabe an ihnen hängt, denn gleich kann ein Gang
 * entstehen. Dann ihre Aufgaben (deren Elternaufgaben davor), ihre Termine und
 * die Sendungen selbst (je nach Id).
 *
 * `task_id`/`event_id` werden zuerst **ohne** Sperre gelesen. Hat sie
 * zwischen Lesen und Sperren jemand umgehängt, wird einmal von vorn
 * gesperrt; danach gilt, was gesperrt ist (ein drittes Umhängen im selben
 * Augenblick ist nicht realistisch). `extra` sperrt weitere Aufgaben bzw.
 * Termine an derselben Stelle der Reihenfolge — etwa die Aufgabe, an die ein
 * PATCH die Sendung neu hängt.
 */
export async function lockShipments(
  db: Db,
  shipmentIds: readonly string[],
  extra: { taskIds?: readonly string[]; eventIds?: readonly string[] } = {},
): Promise<Map<string, ShipmentRow>> {
  const ids = sortedUnique(shipmentIds)
  const result = new Map<string, ShipmentRow>()
  if (ids.length === 0) return result

  const workspaces = await db.query<Array<{ workspace_id: string }>>(
    `SELECT DISTINCT workspace_id FROM shipments WHERE id = ANY($1::uuid[]) ORDER BY workspace_id`,
    [ids],
  )
  for (const { workspace_id } of workspaces) await lockTaskGraph(db, workspace_id)

  for (let attempt = 0; ; attempt++) {
    const peek = await db.query<
      Array<{ id: string; task_id: string | null; event_id: string | null }>
    >(`SELECT id, task_id, event_id FROM shipments WHERE id = ANY($1::uuid[])`, [ids])
    const taskIds = sortedUnique([...peek.map((row) => row.task_id), ...(extra.taskIds ?? [])])
    const eventIds = sortedUnique([...peek.map((row) => row.event_id), ...(extra.eventIds ?? [])])
    await lockTasksWithParents(db, taskIds)
    if (eventIds.length > 0) {
      await db.query(`SELECT id FROM events WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [
        eventIds,
      ])
    }
    const rows = await db.query<ShipmentRow[]>(
      `SELECT ${SHIPMENT_COLUMNS} FROM shipments WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
      [ids],
    )
    const before = new Map(peek.map((row) => [row.id, row]))
    const stable = rows.every((row) => {
      const seen = before.get(row.id)
      return seen && seen.task_id === row.task_id && seen.event_id === row.event_id
    })
    if (stable || attempt >= 1) {
      for (const row of rows) result.set(row.id, row)
      return result
    }
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Sperrt Artikel nach Id — immer als Letztes in der Reihenfolge.
 *
 * Keine UUID heisst: den Artikel gibt es nicht. Solche Ids fallen hier still
 * weg, sonst scheiterte schon der Cast `::uuid[]` mit einem 500 — das 404
 * meldet danach das Laden der Artikel.
 */
export async function lockItems(db: Db, itemIds: readonly string[]): Promise<void> {
  const ids = sortedUnique(itemIds).filter((id) => UUID_RE.test(id))
  if (ids.length === 0) return
  await db.query(
    `SELECT id FROM procurement_items WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
    [ids],
  )
}

/** Der erste Status einer Kategorie im (einzigen) Status-Set des Mandanten. */
export async function firstStatusIdOf(
  db: Db,
  workspaceId: string,
  category: StatusCategory,
): Promise<string> {
  const rows = await db.query<Array<{ id: string }>>(
    `SELECT s.id
       FROM statuses s
       JOIN status_sets ss ON ss.id = s.status_set_id
      WHERE ss.workspace_id = $1 AND ss.is_default = true AND ss.deleted_at IS NULL
        AND s.category = $2
      ORDER BY s.sort_order ASC
      LIMIT 1`,
    [workspaceId, category],
  )
  const id = rows[0]?.id
  // Kann nicht passieren: ein Status-Set braucht per Prüfung OPEN und DONE.
  if (!id) throw new Error(`Status-Set von Mandant ${workspaceId} hat keinen ${category}-Status.`)
  return id
}

/** Eine offene, nicht gelöschte Aufgabe (nicht erledigt, nicht abgebrochen)? */
export async function isOpenTask(db: Db, taskId: string | null): Promise<boolean> {
  if (!taskId) return false
  const rows = await db.query<Array<{ id: string }>>(
    `SELECT t.id FROM tasks t JOIN statuses st ON st.id = t.status_id
      WHERE t.id = $1 AND t.deleted_at IS NULL AND t.completed_at IS NULL
        AND st.category NOT IN ('DONE', 'CANCELLED')`,
    [taskId],
  )
  return rows.length > 0
}

const EMPTY_EFFECTS: ShipmentDoneEffects = {
  acquiredItemIds: [],
  relistedItems: [],
  completedEventId: null,
  previousEventStatus: null,
  completedTaskId: null,
}

const FINAL_EVENT_STATUSES: ReadonlySet<EventStatus> = new Set(['COMPLETED', 'NOT_COMPLETED'])

@Injectable()
export class ShipmentEffectsService {
  constructor(private readonly changeFeed: ChangeFeedService) {}

  private taskHooks: TaskHooks | null = null

  /** Meldet `TasksService` beim Start an: Dieser Kern darf ihn nicht importieren. */
  registerTaskHooks(hooks: TaskHooks): void {
    this.taskHooks = hooks
  }

  /** Nach allem Übrigen: Der Gang ist erledigt bzw. wieder offen, seine Elternaufgabe zieht nach. */
  private async settleParentOf(
    ctx: AuthContext,
    wc: WriteContext,
    taskId: string,
    stepBecameDone: boolean,
  ): Promise<void> {
    const [row] = await wc.manager.query<Array<{ parent_task_id: string | null }>>(
      `SELECT parent_task_id FROM tasks WHERE id = $1`,
      [taskId],
    )
    if (row?.parent_task_id) {
      await this.taskHooks?.settleParent(ctx, wc, row.parent_task_id, { stepBecameDone })
    }
  }

  // ── Haken des Bestands ─────────────────────────────────────────────────────

  /**
   * Aufgabe erledigt: offene Sendungen am Gang werden erledigt (Folge 5).
   *
   * Ein Einkauf hakt dabei **nie** Artikel der Einkaufsliste ab — erledigt
   * werden nur die Pakete, die am Gang hängen (abholen, abgeben).
   */
  async onTaskCompleted(ctx: AuthContext, wc: WriteContext, taskId: string): Promise<void> {
    const db = wc.manager
    const open = await db.query<Array<{ id: string }>>(
      `SELECT id FROM shipments
        WHERE task_id = $1 AND deleted_at IS NULL AND done_at IS NULL
        ORDER BY id`,
      [taskId],
    )
    if (open.length === 0) return
    const ids = open.map((row) => row.id)
    // Alles vorab in der globalen Reihenfolge sperren — einzeln, Sendung um
    // Sendung, käme ein Termin der zweiten erst nach der ersten Sendung dran.
    await lockShipments(db, ids)
    await lockItems(db, await this.linkedItemIds(db, ids))
    const sys = systemWriteContext(wc)
    for (const id of ids) {
      await this.markDone(ctx, sys, id, 'TASK', { skipTaskId: taskId })
    }
  }

  /** Aufgabe wieder offen: über die Aufgabe erledigte Sendungen werden wieder offen. */
  async onTaskReopened(ctx: AuthContext, wc: WriteContext, taskId: string): Promise<void> {
    const db = wc.manager
    const done = await db.query<Array<{ id: string }>>(
      `SELECT id FROM shipments
        WHERE task_id = $1 AND deleted_at IS NULL AND done_at IS NOT NULL AND done_via = 'TASK'
        ORDER BY id`,
      [taskId],
    )
    if (done.length === 0) return
    const ids = done.map((row) => row.id)
    await lockShipments(db, ids)
    const sys = systemWriteContext(wc)
    for (const id of ids) await this.markUndone(ctx, sys, id)
  }

  /**
   * Lieferfenster auf «Durchgeführt» bzw. zurück (Folge 4).
   *
   * Zurück wird nur genommen, was der Termin erledigt hat: ein Paket, das
   * man von Hand als erhalten markiert hat, bleibt erhalten, auch wenn der
   * Termin später wieder auf «Geplant» springt.
   */
  async onEventStatusChanged(
    ctx: AuthContext,
    wc: WriteContext,
    eventId: string,
    from: EventStatus,
    to: EventStatus,
  ): Promise<void> {
    if (from === to) return
    const rows = await wc.manager.query<
      Array<{ id: string; done_at: Date | null; done_via: ShipmentDoneVia | null }>
    >(`SELECT id, done_at, done_via FROM shipments WHERE event_id = $1 AND deleted_at IS NULL`, [
      eventId,
    ])
    const shipment = rows[0]
    if (!shipment) return
    const sys = systemWriteContext(wc)
    if (to === 'COMPLETED' && shipment.done_at === null) {
      await this.markDone(ctx, sys, shipment.id, 'EVENT', { skipEventId: eventId })
    } else if (from === 'COMPLETED' && shipment.done_at !== null && shipment.done_via === 'EVENT') {
      await this.markUndone(ctx, sys, shipment.id)
    }
  }

  /**
   * Termin geht in den Papierkorb: hängt ein Lieferfenster daran, wird sein
   * Tag nach `expected_on` zurückgeschrieben und `event_id` geleert.
   *
   * Sonst ginge mit dem Termin auch das erwartete Datum verloren, und die
   * Sendung fiele aus Kalender und Hinweisen. Auch Sendungen im Papierkorb
   * werden gelöst — holt man sie zurück, zeigen sie nicht auf einen
   * gelöschten Termin.
   */
  async onEventDeleted(ctx: AuthContext, wc: WriteContext, eventId: string): Promise<void> {
    const db = wc.manager
    const events = await db.query<
      Array<{ is_all_day: boolean; start_date: PlainDate | null; starts_at: Date }>
    >(`SELECT is_all_day, start_date, starts_at FROM events WHERE id = $1`, [eventId])
    const event = events[0]
    if (!event) return
    const day = shipmentEventDate({
      isAllDay: event.is_all_day,
      startDate: event.start_date,
      startsAt: event.starts_at,
    })
    const updated = await db.query<
      [Array<{ id: string; workspace_id: string; deleted_at: Date | null }>, number]
    >(
      `UPDATE shipments
          SET expected_on = $2, event_id = NULL, updated_at = now()
        WHERE event_id = $1
        RETURNING id, workspace_id, deleted_at`,
      [eventId, day],
    )
    const sys = systemWriteContext(wc)
    for (const row of updated[0]) {
      if (row.deleted_at) continue
      await this.changeFeed.record(ctx, sys, {
        entityType: 'SHIPMENT',
        entityId: row.id,
        action: 'updated',
        changes: [
          { field: 'eventId', from: eventId, to: null },
          { field: 'expectedOn', from: null, to: day },
        ],
        workspaceId: row.workspace_id,
      })
    }
  }

  // ── Artikel ────────────────────────────────────────────────────────────────

  /**
   * Abgleich nach Wegfall von Verknüpfungen (DELETE, PATCH items, merge,
   * split): offene Artikel, deren relevante IN-Verknüpfungen nun alle
   * erledigt sind → `acquired_at = now()`. Liefert die Ids.
   *
   * Ohne den Abgleich bliebe ein Artikel, dessen restliche Pakete längst
   * angekommen sind, für immer offen — nur weil das letzte offene Paket
   * gelöscht statt erhalten wurde. Den Verlauf schreibt der Aufrufer (hier
   * fehlt der Benutzer).
   */
  async reconcileAcquisition(wc: WriteContext, itemIds: readonly string[]): Promise<string[]> {
    const ids = sortedUnique(itemIds)
    if (ids.length === 0) return []
    const db = wc.manager
    const items = await db.query<Array<{ id: string; acquired_at: Date | null; listed_at: Date }>>(
      `SELECT id, acquired_at, listed_at FROM procurement_items
        WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL AND acquired_at IS NULL
        ORDER BY id FOR UPDATE`,
      [ids],
    )
    if (items.length === 0) return []
    const links = await loadItemLinks(
      db,
      items.map((item) => item.id),
    )
    const acquire = items
      .filter((item) =>
        allInboundDone(
          { acquiredAt: item.acquired_at, listedAt: item.listed_at },
          links.get(item.id) ?? [],
        ),
      )
      .map((item) => item.id)
    if (acquire.length === 0) return []
    await db.query(
      `UPDATE procurement_items SET acquired_at = now(), updated_at = now()
        WHERE id = ANY($1::uuid[]) AND acquired_at IS NULL`,
      [acquire],
    )
    return acquire
  }

  // ── Deadline-Sperre ────────────────────────────────────────────────────────

  /**
   * `null` = keine Sperre. Sonst die Deadline, die die Sendung vorgibt
   * (Speicherform: exklusive Grenze, oder `null` ohne Frist).
   *
   * Nur **erzeugte** Gänge sind gesperrt: an einen eigenen Einkauf gehängt,
   * bestimmt weiter der Benutzer die Deadline. Bei mehreren Sendungen gilt die
   * früheste Frist — die verpasst man sonst.
   */
  async deadlineLockOf(
    db: Pick<EntityManager, 'query'>,
    taskId: string,
  ): Promise<{ latestEndAt: Date | null; label: string } | null> {
    // Dieselbe Reihenfolge wie `deadline_lock_direction` in `task-mapper.ts`:
    // sonst zeigte der Dialog «aus Abholfrist», die 409 aber «Abgabefrist».
    // Eine OUT-Sendung hat nie `pickup_until`, eine IN nie `send_by`.
    const rows = await db.query<Array<{ direction: ShipmentDirection; frist: PlainDate | null }>>(
      `SELECT direction, COALESCE(pickup_until, send_by) AS frist FROM shipments
        WHERE task_id = $1 AND task_generated AND deleted_at IS NULL AND done_at IS NULL
        ORDER BY COALESCE(pickup_until, send_by) ASC NULLS LAST, id
        LIMIT 1`,
      [taskId],
    )
    const earliest = rows[0]
    if (!earliest) return null
    return {
      latestEndAt: earliest.frist === null ? null : endOfLocalDayExclusive(earliest.frist),
      label: earliest.direction === 'IN' ? 'aus Abholfrist' : 'aus Abgabefrist',
    }
  }

  /** Zieht die Deadline des Gangs dieser Sendung nach ihrer Frist nach. */
  async syncGeneratedTaskDeadline(
    ctx: AuthContext,
    wc: WriteContext,
    shipmentId: string,
  ): Promise<void> {
    const rows = await wc.manager.query<Array<{ task_id: string | null }>>(
      `SELECT task_id FROM shipments WHERE id = $1`,
      [shipmentId],
    )
    const taskId = rows[0]?.task_id
    if (taskId) await this.syncTaskDeadline(ctx, wc, taskId)
  }

  /**
   * Die Deadline einer Aufgabe auf die Sperre setzen, wenn sie abweicht.
   *
   * **Ohne** `updated_at`: das Nachziehen durch das System ist keine
   * Berührung — sonst bliebe eine erzeugte Aufgabe nach «doch nicht bereit»
   * liegen, nur weil man zwischendurch die Abholfrist korrigiert hat. Ohne
   * Sperre (keine offene erzeugende Sendung mehr) bleibt die Deadline stehen.
   *
   * Rückt die Frist vor einen Beginn, den der Benutzer am Gang gesetzt hat
   * («frühestens» bzw. «spätestens beginnen»), wird dieser geleert: er kann
   * nicht mehr gelten, und stehen gelassen bräche er die Datumsprüfungen der
   * Tabelle — die Frist liesse sich dann gar nicht mehr ändern (500). Die
   * Frist des Pakets ist die harte Grenze, der Beginn nur ein Wunsch.
   */
  async syncTaskDeadline(ctx: AuthContext, wc: WriteContext, taskId: string): Promise<void> {
    const db = wc.manager
    const lock = await this.deadlineLockOf(db, taskId)
    if (!lock) return
    const tasks = await db.query<
      Array<{
        latest_end_at: Date | null
        earliest_start_at: Date | null
        latest_start_at: Date | null
        workspace_id: string
      }>
    >(
      `SELECT latest_end_at, earliest_start_at, latest_start_at, workspace_id FROM tasks
        WHERE id = $1 AND deleted_at IS NULL AND completed_at IS NULL`,
      [taskId],
    )
    const task = tasks[0]
    if (!task) return
    const current = task.latest_end_at?.getTime() ?? null
    const wanted = lock.latestEndAt?.getTime() ?? null
    if (current === wanted) return
    const isAfterDeadline = (value: Date | null): value is Date =>
      value !== null && wanted !== null && value.getTime() > wanted
    const clearEarliest = isAfterDeadline(task.earliest_start_at)
    const clearLatestStart = isAfterDeadline(task.latest_start_at)
    await db.query(
      `UPDATE tasks
          SET latest_end_at = $2,
              earliest_start_at = CASE WHEN $3::boolean THEN NULL ELSE earliest_start_at END,
              latest_start_at = CASE WHEN $4::boolean THEN NULL ELSE latest_start_at END,
              -- Löschregel (Entwurf Orte, 5.4): eine gesetzte Frist löscht «Keine Frist».
              not_needed = CASE WHEN $2::timestamptz IS NOT NULL
                                THEN array_remove(not_needed, 'DEADLINE') ELSE not_needed END
        WHERE id = $1`,
      [taskId, lock.latestEndAt, clearEarliest, clearLatestStart],
    )
    const changes: Array<{ field: string; from: string | null; to: string | null }> = [
      {
        field: 'latestEndAt',
        from: task.latest_end_at?.toISOString() ?? null,
        to: lock.latestEndAt?.toISOString() ?? null,
      },
    ]
    if (clearEarliest) {
      changes.push({
        field: 'earliestStartAt',
        from: task.earliest_start_at?.toISOString() ?? null,
        to: null,
      })
    }
    if (clearLatestStart) {
      changes.push({
        field: 'latestStartAt',
        from: task.latest_start_at?.toISOString() ?? null,
        to: null,
      })
    }
    await this.changeFeed.record(ctx, systemWriteContext(wc), {
      entityType: 'TASK',
      entityId: taskId,
      action: 'updated',
      changes,
      workspaceId: task.workspace_id,
    })
  }

  // ── Erledigt ───────────────────────────────────────────────────────────────

  /**
   * Sendung erledigt (Folgen 3 und 7) — mit allem, was daraus folgt, und
   * einem Protokoll davon in `done_effects`, damit «Rückgängig» genau das
   * zurücknimmt und nicht rät.
   *
   * Die Sendung meldet sich über `wc` (der Aufrufer bestimmt die Herkunft:
   * von Hand `USER`, aus einem Haken `SYSTEM`); alles an **anderen** Objekten
   * meldet sich mit Herkunft `SYSTEM`. Die Abschlüsse von Termin und Aufgabe
   * tragen **keine** Automatisierungs-Signale — sie sind Folge, nicht
   * Handlung, und eine Regel «wenn erledigt» liefe sonst für eine Aufgabe,
   * die niemand abgehakt hat.
   *
   * `null` = war schon erledigt (oder ist gelöscht).
   */
  async markDone(
    ctx: AuthContext,
    wc: WriteContext,
    shipmentId: string,
    via: ShipmentDoneVia,
    opts: { skipTaskId?: string; skipEventId?: string } = {},
  ): Promise<ShipmentDoneEffects | null> {
    const db = wc.manager
    const shipment = (await lockShipments(db, [shipmentId])).get(shipmentId)
    if (!shipment || shipment.deleted_at || shipment.done_at) return null
    const sys = systemWriteContext(wc)
    const effects: ShipmentDoneEffects = {
      acquiredItemIds: [],
      relistedItems: [],
      completedEventId: null,
      previousEventStatus: null,
      completedTaskId: null,
    }

    const doneRows = await db.query<[Array<{ done_at: Date }>, number]>(
      `UPDATE shipments SET done_at = now(), done_via = $2, updated_at = now()
        WHERE id = $1 RETURNING done_at`,
      [shipmentId, via],
    )
    const doneAt = doneRows[0][0]?.done_at ?? new Date()

    // ── Artikel ──
    // Erst sperren, dann lesen: sonst sähe ein gleichzeitiges «Wieder auf die
    // Liste» bzw. ein Haken von Hand hier noch den alten Stand, und die
    // Folgen (samt späterem Rückgängig) beruhten darauf.
    await lockItems(db, await this.linkedItemIds(db, [shipmentId]))
    const linked = await db.query<
      Array<{ item_id: string; linked_at: Date; acquired_at: Date | null; listed_at: Date }>
    >(
      `SELECT si.item_id, si.created_at AS linked_at, i.acquired_at, i.listed_at
         FROM shipment_items si
         JOIN procurement_items i ON i.id = si.item_id AND i.deleted_at IS NULL
        WHERE si.shipment_id = $1
        ORDER BY si.item_id`,
      [shipmentId],
    )

    if (shipment.direction === 'IN') {
      // Folge 3: besorgt erst, wenn **alle** Pakete des Artikels da sind —
      // bei einer aufgeteilten Bestellung zählt das letzte.
      const open = linked.filter((row) => row.acquired_at === null)
      const links = await loadItemLinks(
        db,
        open.map((row) => row.item_id),
      )
      for (const row of open) {
        if (
          allInboundDone(
            { acquiredAt: null, listedAt: row.listed_at },
            links.get(row.item_id) ?? [],
          )
        ) {
          effects.acquiredItemIds.push(row.item_id)
        }
      }
      if (effects.acquiredItemIds.length > 0) {
        // `now()` ist dieselbe Zeit wie `done_at` oben (eine Transaktion):
        // daran erkennt `markUndone`, dass der Haken noch von hier stammt.
        await db.query(
          `UPDATE procurement_items SET acquired_at = now(), updated_at = now()
            WHERE id = ANY($1::uuid[]) AND acquired_at IS NULL`,
          [effects.acquiredItemIds],
        )
      }
    } else if (shipment.out_kind === 'RETURN' && shipment.replace_needed) {
      // Folge 7: zurückgeschickt, Ersatz nötig → wieder auf die Liste. Aber
      // nicht, wenn der Artikel seit der Rücksendung schon von Hand wieder
      // auf die Liste kam — dann ist er vielleicht längst neu besorgt.
      for (const row of linked) {
        if (row.listed_at.getTime() > row.linked_at.getTime()) continue
        effects.relistedItems.push({
          itemId: row.item_id,
          previousAcquiredAt: row.acquired_at?.toISOString() ?? null,
          previousListedAt: row.listed_at.toISOString(),
        })
      }
      if (effects.relistedItems.length > 0) {
        await db.query(
          `UPDATE procurement_items
              SET acquired_at = NULL, listed_at = now(), updated_at = now()
            WHERE id = ANY($1::uuid[])`,
          [effects.relistedItems.map((entry) => entry.itemId)],
        )
      }
    }

    // ── Termin (Lieferfenster) ──
    if (shipment.event_id && shipment.event_id !== opts.skipEventId) {
      const events = await db.query<Array<{ event_status: EventStatus }>>(
        `SELECT event_status FROM events WHERE id = $1 AND deleted_at IS NULL`,
        [shipment.event_id],
      )
      const event = events[0]
      if (event && event.event_status !== 'COMPLETED') {
        await db.query(
          `UPDATE events
              SET event_status = 'COMPLETED', status_set_at = now(), updated_at = now(),
                  version = version + 1
            WHERE id = $1`,
          [shipment.event_id],
        )
        effects.completedEventId = shipment.event_id
        effects.previousEventStatus = event.event_status
        await this.changeFeed.record(ctx, sys, {
          entityType: 'EVENT',
          entityId: shipment.event_id,
          action: 'updated',
          changes: [{ field: 'eventStatus', from: event.event_status, to: 'COMPLETED' }],
          workspaceId: shipment.workspace_id,
        })
      }
    }

    // ── Erzeugte Aufgabe ──
    // Offene Unteraufgaben halten den Gang offen — wie beim Abhaken von Hand
    // (`OPEN_SUBTASKS`); sonst stünde ein erledigter Gang mit offener
    // Unteraufgabe da.
    if (shipment.task_generated && shipment.task_id && shipment.task_id !== opts.skipTaskId) {
      const tasks = await db.query<Array<{ status_id: string }>>(
        `SELECT t.status_id FROM tasks t JOIN statuses st ON st.id = t.status_id
          WHERE t.id = $1 AND t.deleted_at IS NULL AND t.completed_at IS NULL
            AND st.category NOT IN ('DONE', 'CANCELLED')
            AND NOT EXISTS (
              SELECT 1 FROM tasks sub JOIN statuses ss ON ss.id = sub.status_id
               WHERE sub.parent_task_id = t.id AND sub.deleted_at IS NULL
                 AND sub.completed_at IS NULL AND ss.category NOT IN ('DONE', 'CANCELLED'))`,
        [shipment.task_id],
      )
      const task = tasks[0]
      if (task) {
        const others = await db.query<Array<{ count: number }>>(
          `SELECT count(*)::int AS count FROM shipments
            WHERE task_id = $1 AND deleted_at IS NULL AND done_at IS NULL`,
          [shipment.task_id],
        )
        if ((others[0]?.count ?? 0) === 0) {
          const doneStatusId = await firstStatusIdOf(db, shipment.workspace_id, 'DONE')
          await db.query(
            `UPDATE tasks
                SET status_id = $2, completed_at = now(), completed_by_steps = false,
                    updated_at = now(), version = version + 1
              WHERE id = $1`,
            [shipment.task_id, doneStatusId],
          )
          effects.completedTaskId = shipment.task_id
          await this.changeFeed.record(ctx, sys, {
            entityType: 'TASK',
            entityId: shipment.task_id,
            action: 'completed',
            changes:
              task.status_id === doneStatusId
                ? undefined
                : [{ field: 'statusId', from: task.status_id, to: doneStatusId }],
            workspaceId: shipment.workspace_id,
          })
        }
      }
    }

    await db.query(`UPDATE shipments SET done_effects = $2::jsonb WHERE id = $1`, [
      shipmentId,
      JSON.stringify(effects),
    ])
    // Die Sendung sperrt die Deadline nicht mehr — gibt es weitere offene,
    // gilt deren Frist.
    if (shipment.task_id && effects.completedTaskId === null) {
      await this.syncTaskDeadline(ctx, wc, shipment.task_id)
    }

    await this.changeFeed.record(ctx, wc, {
      entityType: 'SHIPMENT',
      entityId: shipmentId,
      action: 'done',
      changes: [
        { field: 'doneAt', from: null, to: doneAt.toISOString() },
        { field: 'doneVia', from: null, to: via },
      ],
      workspaceId: shipment.workspace_id,
    })
    for (const itemId of effects.acquiredItemIds) {
      await this.recordItem(ctx, sys, shipment.workspace_id, itemId, 'acquired')
    }
    for (const entry of effects.relistedItems) {
      await this.recordItem(ctx, sys, shipment.workspace_id, entry.itemId, 'relisted')
    }
    if (effects.completedTaskId) {
      await recomputeReadiness(sys, [effects.completedTaskId])
      await this.taskHooks?.spawnSuccessor(ctx, sys, effects.completedTaskId, doneAt)
      await this.settleParentOf(ctx, sys, effects.completedTaskId, true)
    }
    return effects
  }

  /**
   * Erledigt zurücknehmen — rückwärts aus `done_effects`, und jeweils nur,
   * wenn der Folgezustand noch besteht. Hat jemand den Termin inzwischen von
   * Hand umgestellt oder den Artikel neu abgehakt, bleibt das stehen.
   *
   * `false` = war nicht erledigt (oder ist gelöscht).
   */
  async markUndone(ctx: AuthContext, wc: WriteContext, shipmentId: string): Promise<boolean> {
    const db = wc.manager
    const shipment = (await lockShipments(db, [shipmentId])).get(shipmentId)
    if (!shipment || shipment.deleted_at || !shipment.done_at) return false
    const sys = systemWriteContext(wc)
    const effects = { ...EMPTY_EFFECTS, ...(shipment.done_effects ?? {}) }

    // Die erzeugte Aufgabe und der Termin wurden schon mit der Sendung
    // gesperrt (sie hängen an ihr); bleiben die Artikel.
    await lockItems(db, [
      ...effects.acquiredItemIds,
      ...effects.relistedItems.map((entry) => entry.itemId),
    ])

    if (effects.acquiredItemIds.length > 0) {
      // Nur Haken, die noch von diesem Erledigt stammen (gleiche Zeit wie
      // `done_at`, siehe `markDone`): ist der Artikel seither über ein
      // Ersatzpaket oder von Hand neu besorgt worden, bleibt er besorgt.
      const reverted = await db.query<[Array<{ id: string }>, number]>(
        `UPDATE procurement_items SET acquired_at = NULL, updated_at = now()
          WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL
            AND acquired_at = (SELECT done_at FROM shipments WHERE id = $2)
          RETURNING id`,
        [effects.acquiredItemIds, shipmentId],
      )
      for (const row of reverted[0]) {
        await this.recordItem(ctx, sys, shipment.workspace_id, row.id, 'unacquired')
      }
    }
    for (const entry of effects.relistedItems) {
      const restored = await db.query<[Array<{ id: string }>, number]>(
        `UPDATE procurement_items
            SET acquired_at = $2, listed_at = $3, updated_at = now()
          WHERE id = $1 AND acquired_at IS NULL AND deleted_at IS NULL
          RETURNING id`,
        [entry.itemId, entry.previousAcquiredAt, entry.previousListedAt],
      )
      if (restored[0].length > 0) {
        await this.recordItem(
          ctx,
          sys,
          shipment.workspace_id,
          entry.itemId,
          entry.previousAcquiredAt ? 'acquired' : 'updated',
        )
      }
    }

    if (effects.completedEventId && effects.previousEventStatus) {
      const previous = effects.previousEventStatus
      const reverted = await db.query<[Array<{ id: string }>, number]>(
        `UPDATE events
            SET event_status = $2, status_set_at = $3, updated_at = now(), version = version + 1
          WHERE id = $1 AND event_status = 'COMPLETED' AND deleted_at IS NULL
          RETURNING id`,
        [
          effects.completedEventId,
          previous,
          FINAL_EVENT_STATUSES.has(previous) ? new Date() : null,
        ],
      )
      if (reverted[0].length > 0) {
        await this.changeFeed.record(ctx, sys, {
          entityType: 'EVENT',
          entityId: effects.completedEventId,
          action: 'updated',
          changes: [{ field: 'eventStatus', from: 'COMPLETED', to: previous }],
          workspaceId: shipment.workspace_id,
        })
      }
    }

    let reopenedTaskId: string | null = null
    if (effects.completedTaskId) {
      const openStatusId = await firstStatusIdOf(db, shipment.workspace_id, 'OPEN')
      // Zuerst: Eine Serie hat höchstens eine offene Instanz.
      const [stillDone] = await db.query<Array<{ id: string }>>(
        `SELECT t.id FROM tasks t JOIN statuses st ON st.id = t.status_id
          WHERE t.id = $1 AND st.category = 'DONE' AND t.deleted_at IS NULL`,
        [effects.completedTaskId],
      )
      if (stillDone) await this.taskHooks?.takeBackSuccessor(ctx, sys, stillDone.id)
      const reopened = await db.query<[Array<{ id: string }>, number]>(
        `UPDATE tasks t
            SET status_id = $2, completed_at = NULL, completed_by_steps = false, updated_at = now(),
                version = t.version + 1
          FROM statuses st
         WHERE t.id = $1 AND st.id = t.status_id AND st.category = 'DONE'
           AND t.deleted_at IS NULL
         RETURNING t.id`,
        [effects.completedTaskId, openStatusId],
      )
      if (reopened[0].length > 0) {
        reopenedTaskId = effects.completedTaskId
        await this.changeFeed.record(ctx, sys, {
          entityType: 'TASK',
          entityId: effects.completedTaskId,
          action: 'reopened',
          workspaceId: shipment.workspace_id,
        })
      }
    }

    await db.query(
      `UPDATE shipments
          SET done_at = NULL, done_via = NULL, done_effects = NULL, updated_at = now()
        WHERE id = $1`,
      [shipmentId],
    )
    // Wieder offen: die Frist sperrt die Deadline wieder.
    if (shipment.task_id) await this.syncTaskDeadline(ctx, wc, shipment.task_id)

    await this.changeFeed.record(ctx, wc, {
      entityType: 'SHIPMENT',
      entityId: shipmentId,
      action: 'undone',
      changes: [
        { field: 'doneAt', from: shipment.done_at.toISOString(), to: null },
        { field: 'doneVia', from: shipment.done_via, to: null },
      ],
      workspaceId: shipment.workspace_id,
    })
    if (reopenedTaskId) {
      await recomputeReadiness(sys, [reopenedTaskId])
      await this.settleParentOf(ctx, sys, reopenedTaskId, false)
    }
    return true
  }

  // ── Erzeugte Gänge ─────────────────────────────────────────────────────────

  /**
   * Eine erzeugte, offene, **unberührte** Aufgabe ohne weitere Sendungen in
   * den Papierkorb (Herkunft `SYSTEM`). Liefert, ob sie wegging.
   *
   * «Unberührt» wie beim Serien-Nachfolger (`removeUntouchedSuccessor`):
   * nicht geändert (`updated_at − created_at ≤ 1 s`), keine Zeitblöcke, keine
   * Kommentare, keine Unteraufgaben. Wer am Gang schon geplant oder etwas
   * notiert hat, behält ihn — ein «doch nicht» an der Sendung soll keine
   * Arbeit wegwerfen.
   */
  async trashGeneratedTaskIfUntouched(
    ctx: AuthContext,
    wc: WriteContext,
    shipment: Pick<ShipmentRow, 'id' | 'task_id' | 'task_generated' | 'workspace_id'>,
  ): Promise<boolean> {
    if (!shipment.task_generated || !shipment.task_id) return false
    const db = wc.manager
    const taskId = shipment.task_id
    const rows = await db.query<Array<{ id: string }>>(
      `SELECT t.id
         FROM tasks t JOIN statuses st ON st.id = t.status_id
        WHERE t.id = $1 AND t.deleted_at IS NULL AND t.completed_at IS NULL
          AND st.category NOT IN ('DONE', 'CANCELLED')
          AND t.updated_at - t.created_at <= interval '1 second'
          AND NOT EXISTS (SELECT 1 FROM time_blocks b WHERE b.task_id = t.id)
          AND NOT EXISTS (SELECT 1 FROM comments c
                           WHERE c.entity_type = 'TASK' AND c.entity_id = t.id)
          AND NOT EXISTS (SELECT 1 FROM tasks sub
                           WHERE sub.parent_task_id = t.id AND sub.deleted_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM shipments o
                           WHERE o.task_id = t.id AND o.id <> $2 AND o.deleted_at IS NULL)`,
      [taskId, shipment.id],
    )
    if (rows.length === 0) return false
    await db.query(`UPDATE tasks SET deleted_at = now() WHERE id = $1`, [taskId])
    const sys = systemWriteContext(wc)
    await this.changeFeed.record(ctx, sys, {
      entityType: 'TASK',
      entityId: taskId,
      action: 'deleted',
      workspaceId: shipment.workspace_id,
    })
    await bridgeDeleted({ feed: this.changeFeed, ctx, wc: sys }, taskId)
    return true
  }

  // ── Intern ─────────────────────────────────────────────────────────────────

  private async linkedItemIds(db: Db, shipmentIds: readonly string[]): Promise<string[]> {
    if (shipmentIds.length === 0) return []
    const rows = await db.query<Array<{ item_id: string }>>(
      `SELECT DISTINCT item_id FROM shipment_items WHERE shipment_id = ANY($1::uuid[])`,
      [[...shipmentIds]],
    )
    return rows.map((row) => row.item_id)
  }

  private async recordItem(
    ctx: AuthContext,
    wc: WriteContext,
    workspaceId: string,
    itemId: string,
    action: string,
  ): Promise<void> {
    await this.changeFeed.record(ctx, wc, {
      entityType: 'PROCUREMENT_ITEM',
      entityId: itemId,
      action,
      workspaceId,
    })
  }
}
