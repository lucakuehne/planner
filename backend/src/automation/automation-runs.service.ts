import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import {
  deadlineDayStart,
  STOP_REASON_LABELS,
  updateEventSchema,
  updateTaskSchema,
  type AutomationEntityType,
  type AutomationRunChangeDto,
  type AutomationRunDto,
  type AutomationRunFilter,
  type AutomationRunPageDto,
  type RunStopReason,
  type UndoResultDto,
  type UndoRunRequest,
} from '@planner/shared'
import { DataSource } from 'typeorm'
import {
  ChangeFeedService,
  freshCascade,
  type CommitSink,
  type WriteContext,
} from '../activity/change-feed.service'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService } from '../common/access-scope.service'
import { currentRequest } from '../common/request-context'
import { EventsService } from '../events/events.service'
import { bridgeDeleted } from '../tasks/task-bridges'
import { lockTaskGraph } from '../tasks/task-lock'
import { recomputeReadiness } from '../tasks/task-readiness'
import { TasksService } from '../tasks/tasks.service'
import { readFieldValues, sameValue } from './field-values'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Der Zeitteil eines Cursors — auf die Mikrosekunde, wie Postgres ihn speichert. */
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/

interface RunRow {
  id: string
  rule_id: string | null
  rule_name: string
  cascade_id: string
  depth: number
  parent_run_id: string | null
  trigger_type: AutomationRunDto['triggerType']
  entity_type: AutomationEntityType
  entity_id: string
  entity_title: string | null
  status: AutomationRunDto['status']
  stop_reason: RunStopReason | null
  error_message: string | null
  undone_at: Date | null
  child_count: string
  actor_name: string | null
  started_cursor: string
  fire_slot: Date | null
  missed_count: number | null
  started_at: Date
  finished_at: Date | null
}

interface ChangeRow {
  id: string
  run_id: string
  position: number
  action_position: number
  op: AutomationRunChangeDto['op']
  entity_type: string
  entity_id: string
  field: string | null
  before: unknown
  after: unknown
  completed_before: Date | null
  undo_state: AutomationRunChangeDto['undoState']
  undone_at: Date | null
}

type Conflict = UndoResultDto['conflicts'][number]

/**
 * Das Ausführungsprotokoll — und das Zurücknehmen.
 *
 * Sichtbar für den Mandanten, in dem die Läufe stehen: das ist der des
 * **Objekts**. Zurücknehmen darf nur, wer im Mandanten schreiben darf.
 *
 * **Rückgängig ist ehrlich über seine Grenzen.** Ein Feld, das seit der
 * Regel jemand von Hand geändert hat, wird nicht still überschrieben: die
 * Antwort nennt genau dieses Feld mit erwartetem und jetzigem Wert, und erst
 * `force` setzt es trotzdem zurück. Ein Hinweis ist nicht zurückzuholen, und
 * ein Termin, den ein Mensch aus einem Vorschlag gespeichert hat, gehört ihm.
 */
@Injectable()
export class AutomationRunsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly changeFeed: ChangeFeedService,
    private readonly tasks: TasksService,
    private readonly events: EventsService,
  ) {}

  async list(ctx: AuthContext, filter: AutomationRunFilter): Promise<AutomationRunPageDto> {
    const limit = filter.limit ?? 50
    const params: unknown[] = [ctx.workspaceId]
    const where = ['r.workspace_id = $1']
    const add = (clause: (index: number) => string, value: unknown): void => {
      params.push(value)
      where.push(clause(params.length))
    }
    for (const [key, column] of [
      ['ruleId', 'r.rule_id'],
      ['cascadeId', 'r.cascade_id'],
      ['entityId', 'r.entity_id'],
    ] as const) {
      const value = filter[key]
      if (value === undefined) continue
      if (!UUID.test(value)) return { items: [], nextCursor: null }
      add((i) => `${column} = $${i}`, value)
    }
    if (filter.status) add((i) => `r.status = $${i}`, filter.status)
    if (filter.cursor) {
      const [at, id] = filter.cursor.split('|')
      if (at && id && UUID.test(id) && CURSOR_TIME.test(at)) {
        params.push(at, id)
        where.push(`(r.started_at, r.id) < ($${params.length - 1}::timestamptz, $${params.length})`)
      }
    }

    const rows = await this.dataSource.query<RunRow[]>(
      `${RUN_SELECT} WHERE ${where.join(' AND ')}
        ORDER BY r.started_at DESC, r.id DESC LIMIT ${limit + 1}`,
      params,
    )
    const page = rows.slice(0, limit)
    const last = page.at(-1)
    return {
      items: await this.toDtos(page),
      // Mikrosekunden, nicht das Millisekunden-Datum: sonst fielen Läufe
      // derselben Millisekunde an der Seitengrenze durch.
      nextCursor: rows.length > limit && last ? `${last.started_cursor}|${last.id}` : null,
    }
  }

  async get(ctx: AuthContext, runId: string): Promise<AutomationRunDto> {
    const [dto] = await this.toDtos(await this.loadRows(ctx, runId))
    return dto!
  }

  /**
   * Nimmt einen Lauf zurück — ganz oder einzelne Änderungen.
   *
   * Erst werden **alle** Konflikte gesammelt, bevor irgendetwas geschieht:
   * ein halb zurückgenommener Lauf mit einer Rückfrage mittendrin wäre der
   * schlechteste aller Zustände. Die Zurücknahme selbst läuft in einer
   * Transaktion und still — sie löst keine Regeln aus, sonst täte die
   * nächste Regel es gleich wieder.
   */
  async undo(ctx: AuthContext, runId: string, request: UndoRunRequest): Promise<UndoResultDto> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)
    await this.loadRows(ctx, runId)
    const all = await this.dataSource.query<ChangeRow[]>(
      `SELECT * FROM automation_run_changes WHERE run_id = $1 ORDER BY position DESC`,
      [runId],
    )
    let selected = all
    if (request.changeIds) {
      const known = new Set(all.map((change) => change.id))
      const unknown = request.changeIds.filter((id) => !known.has(id))
      if (unknown.length > 0) {
        throw new BadRequestException(
          'Mindestens eine dieser Änderungen gehört nicht zu diesem Lauf.',
        )
      }
      const wanted = new Set(request.changeIds)
      selected = all.filter((change) => wanted.has(change.id))
    }

    const notUndoable: UndoResultDto['notUndoable'] = selected
      .filter((change) => change.undo_state === 'NOT_UNDOABLE')
      .map((change) => ({ changeId: change.id, message: notUndoableMessage(change) }))
    const candidates = selected.filter((change) => change.undo_state === 'UNDOABLE')
    if (candidates.length === 0) {
      return {
        status: 'NOTHING_TO_UNDO',
        revertedFieldCount: 0,
        deletedEntityCount: 0,
        notUndoable,
        conflicts: [],
      }
    }

    const titles = await this.titlesOf(candidates)
    const sink: CommitSink = { outboxIds: [], realtime: [], readyJobs: [] }
    const result = await this.dataSource.transaction(async (manager) => {
      const wc: WriteContext = {
        manager,
        origin: 'USER',
        cascade: freshCascade(),
        sessionId: currentRequest().sessionId,
        automationRunId: null,
        outboxIds: sink.outboxIds,
        realtime: sink.realtime,
        readyJobs: sink.readyJobs,
        quiet: true,
      }
      await lockTaskGraph(manager, ctx.workspaceId)

      // 1. Konflikte — bevor irgendetwas geschieht.
      const conflicts: Conflict[] = []
      const updates = candidates.filter((change) => change.op === 'UPDATE')
      const gone = new Set<string>()
      for (const change of updates) {
        const target = {
          entityType: change.entity_type as AutomationEntityType,
          entityId: change.entity_id,
        }
        const current = await readFieldValues(manager, target, [change.field!])
        if (!current) {
          gone.add(change.id)
          notUndoable.push({
            changeId: change.id,
            message: 'Das geänderte Objekt liegt im Papierkorb oder existiert nicht mehr.',
          })
          continue
        }
        if (!sameValue(current[change.field!], change.after)) {
          conflicts.push({
            changeId: change.id,
            entityType: change.entity_type,
            entityId: change.entity_id,
            entityTitle: titles.get(change.entity_id) ?? null,
            field: change.field!,
            expected: change.after,
            current: current[change.field!],
          })
        }
      }
      if (conflicts.length > 0 && !request.force) {
        throw new ConflictException({
          message:
            conflicts.length === 1
              ? 'Ein Feld wurde seit der Regel geändert. Trotzdem zurücksetzen?'
              : `${conflicts.length} Felder wurden seit der Regel geändert. Trotzdem zurücksetzen?`,
          status: 'CONFLICT',
          revertedFieldCount: 0,
          deletedEntityCount: 0,
          notUndoable,
          conflicts,
        } satisfies UndoResultDto & { message: string })
      }

      // 2. Felder zurücksetzen — je Objekt ein Aufruf durch den Fachdienst.
      //    Absteigend nach Position: bei zwei Änderungen desselben Felds
      //    gewinnt der Wert vor der ersten.
      const perEntity = new Map<
        string,
        {
          type: AutomationEntityType
          fields: Record<string, unknown>
          completedAt: Date | null
        }
      >()
      for (const change of updates) {
        if (gone.has(change.id)) continue
        const entry = perEntity.get(change.entity_id) ?? {
          type: change.entity_type as AutomationEntityType,
          fields: {},
          completedAt: null,
        }
        entry.fields[change.field!] = change.before
        if (change.field === 'statusId') entry.completedAt = change.completed_before
        perEntity.set(change.entity_id, entry)
      }
      let revertedFieldCount = 0
      for (const [entityId, entry] of perEntity) {
        if (entry.type === 'TASK') {
          const fields = { ...entry.fields }
          // Gespeichert ist die exklusive Grenze (Folgetag 00:00). Der
          // Fachdienst erwartet den gemeinten Tag und rechnet die Grenze
          // selbst — der Rohwert rückte die Deadline um einen Tag nach hinten.
          if (typeof fields.latestEndAt === 'string') {
            fields.latestEndAt = deadlineDayStart(new Date(fields.latestEndAt))!.toISOString()
          }
          const parsed = updateTaskSchema.safeParse(fields)
          if (!parsed.success)
            throw new BadRequestException('Der alte Wert passt nicht mehr ins Formular.')
          // Der alte Stand galt schon einmal: Weder ein offener Vorgänger noch
          // eine Wartezeit hält das Zurücksetzen auf, und war die Aufgabe
          // erledigt, gilt wieder der Zeitpunkt von damals.
          await this.tasks.updateWithin(
            ctx,
            wc,
            entityId,
            { ...parsed.data, overrideDependencyLock: true },
            { completedAt: entry.completedAt },
          )
        } else {
          const parsed = updateEventSchema.safeParse(entry.fields)
          if (!parsed.success)
            throw new BadRequestException('Der alte Wert passt nicht mehr ins Formular.')
          await this.events.updateWithin(ctx, wc, entityId, parsed.data)
        }
        revertedFieldCount += Object.keys(entry.fields).length
      }

      // 3. Entstandenes entfernen — in den Papierkorb, nicht endgültig.
      let deletedEntityCount = 0
      const done: string[] = updates.filter((change) => !gone.has(change.id)).map((c) => c.id)
      for (const change of candidates) {
        if (change.op === 'CREATE' && change.entity_type === 'TASK') {
          const [removed, count] = await manager.query<[Array<{ id: string }>, number]>(
            `UPDATE tasks SET deleted_at = now()
              WHERE (id = $1 OR parent_task_id = $1) AND deleted_at IS NULL
            RETURNING id`,
            [change.entity_id],
          )
          if (count > 0) {
            deletedEntityCount += 1
            const [task] = await manager.query<Array<{ workspace_id: string }>>(
              'SELECT workspace_id FROM tasks WHERE id = $1',
              [change.entity_id],
            )
            if (task) {
              await this.changeFeed.record(ctx, wc, {
                entityType: 'TASK',
                entityId: change.entity_id,
                action: 'deleted',
                workspaceId: task.workspace_id,
              })
              if (removed.some((row) => row.id === change.entity_id)) {
                await bridgeDeleted({ feed: this.changeFeed, ctx, wc }, change.entity_id)
              }
              await recomputeReadiness(
                wc,
                removed.map((row) => row.id),
              )
            }
          }
          done.push(change.id)
        } else if (change.op === 'COMMENT') {
          const [, count] = await manager.query<[unknown[], number]>(
            `UPDATE comments SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL`,
            [change.entity_id],
          )
          if (count > 0) deletedEntityCount += 1
          done.push(change.id)
        } else if (change.op === 'OFFER') {
          // Ein gespeicherter Termin gehört dem, der ihn gespeichert hat.
          const [dismissed] = await manager.query<
            [Array<{ user_id: string; workspace_id: string }>, number]
          >(
            `UPDATE pending_confirmations
                SET status = 'DISMISSED', resolved_at = now(), updated_at = now()
              WHERE id = $1 AND status IN ('OPEN', 'OFFERED')
            RETURNING user_id, workspace_id`,
            [change.entity_id],
          )
          const owner = dismissed[0]
          if (owner) {
            done.push(change.id)
            // Abzeichen, Liste und ein offener Dialog beim Empfänger — er ist
            // oft nicht der, der hier zurücknimmt.
            wc.realtime.push({
              userIds: [owner.user_id],
              event: {
                entity_type: 'PENDING_CONFIRMATION',
                entity_id: change.entity_id,
                op: 'updated',
                workspace_id: owner.workspace_id,
              },
            })
          } else {
            notUndoable.push({
              changeId: change.id,
              message:
                'Der Termin wurde aus dem Vorschlag gespeichert und bleibt beim Rückgängigmachen bestehen.',
            })
          }
        }
      }

      // 4. Festhalten, was zurückgenommen ist.
      if (done.length > 0) {
        await manager.query(
          `UPDATE automation_run_changes SET undo_state = 'UNDONE', undone_at = now()
            WHERE id = ANY($1::uuid[])`,
          [done],
        )
      }
      await manager.query(
        `UPDATE automation_runs SET undone_at = now(), undone_by_user_id = $2, updated_at = now()
          WHERE id = $1 AND undone_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM automation_run_changes
                             WHERE run_id = $1 AND undo_state = 'UNDOABLE')`,
        [runId, ctx.userId],
      )

      return {
        status: 'UNDONE' as const,
        revertedFieldCount,
        deletedEntityCount,
        notUndoable,
        conflicts,
      }
    })
    this.changeFeed.afterCommit(sink)
    return result
  }

  // ── Intern ─────────────────────────────────────────────────────────────────

  private async loadRows(ctx: AuthContext, runId: string): Promise<RunRow[]> {
    const rows = UUID.test(runId)
      ? await this.dataSource.query<RunRow[]>(
          `${RUN_SELECT} WHERE r.id = $1 AND r.workspace_id = $2`,
          [runId, ctx.workspaceId],
        )
      : []
    if (rows.length === 0) throw new NotFoundException('Diesen Lauf gibt es nicht.')
    return rows
  }

  private async toDtos(rows: RunRow[]): Promise<AutomationRunDto[]> {
    if (rows.length === 0) return []
    const changes = await this.dataSource.query<ChangeRow[]>(
      `SELECT * FROM automation_run_changes WHERE run_id = ANY($1::uuid[]) ORDER BY position`,
      [rows.map((row) => row.id)],
    )
    const titles = await this.titlesOf(changes)
    const byRun = new Map<string, ChangeRow[]>()
    for (const change of changes) {
      const list = byRun.get(change.run_id)
      if (list) list.push(change)
      else byRun.set(change.run_id, [change])
    }

    return rows.map((row) => {
      const own = byRun.get(row.id) ?? []
      return {
        id: row.id,
        ruleId: row.rule_id,
        ruleName: row.rule_name,
        cascadeId: row.cascade_id,
        depth: row.depth,
        parentRunId: row.parent_run_id,
        triggerType: row.trigger_type,
        entityType: row.entity_type,
        entityId: row.entity_id,
        entityTitle: row.entity_title,
        status: row.status,
        stopReason: row.stop_reason,
        stopExplanation: row.stop_reason ? STOP_REASON_LABELS[row.stop_reason] : null,
        errorMessage: row.error_message,
        notifyMessages: own
          .filter((change) => change.op === 'NOTIFY')
          .map((change) => String((change.after as { message?: unknown } | null)?.message ?? '')),
        changes: own.map((change) => ({
          id: change.id,
          position: change.position,
          actionPosition: change.action_position,
          op: change.op,
          entityType: change.entity_type,
          entityId: change.entity_id,
          entityTitle: titles.get(change.entity_id) ?? null,
          field: change.field,
          before: change.before,
          after: change.after,
          undoState: change.undo_state,
          undoneAt: change.undone_at?.toISOString() ?? null,
        })),
        undoable: own.some((change) => change.undo_state === 'UNDOABLE'),
        undoneAt: row.undone_at?.toISOString() ?? null,
        childRunCount: Number(row.child_count),
        actorDisplayName: row.actor_name,
        fireSlot: row.fire_slot?.toISOString() ?? null,
        missedCount: row.missed_count,
        startedAt: row.started_at.toISOString(),
        finishedAt: row.finished_at?.toISOString() ?? null,
      }
    })
  }

  /** Titel der betroffenen Objekte — auch aus dem Papierkorb, das Protokoll muss sie benennen. */
  private async titlesOf(changes: ChangeRow[]): Promise<Map<string, string>> {
    const ids = [...new Set(changes.map((change) => change.entity_id))]
    if (ids.length === 0) return new Map()
    const rows = await this.dataSource.query<Array<{ id: string; title: string }>>(
      `SELECT id, title FROM tasks WHERE id = ANY($1::uuid[])
       UNION ALL SELECT id, title FROM events WHERE id = ANY($1::uuid[])
       UNION ALL SELECT id, left(body_md, 80) AS title FROM comments WHERE id = ANY($1::uuid[])
       UNION ALL SELECT id, COALESCE(payload->>'title', 'Termin-Vorschlag') AS title
                   FROM pending_confirmations WHERE id = ANY($1::uuid[])`,
      [ids],
    )
    return new Map(rows.map((row) => [row.id, row.title]))
  }
}

const RUN_SELECT = `
  SELECT r.id, r.rule_id, r.rule_name, r.cascade_id, r.depth, r.parent_run_id, r.trigger_type,
         r.entity_type, r.entity_id, COALESCE(t.title, e.title) AS entity_title,
         r.status, r.stop_reason, r.error_message,
         r.undone_at, au.display_name AS actor_name,
         (SELECT count(*) FROM automation_runs c WHERE c.parent_run_id = r.id) AS child_count,
         r.fire_slot, r.missed_count, r.started_at, r.finished_at,
         to_char(r.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
           AS started_cursor
    FROM automation_runs r
    LEFT JOIN tasks t ON r.entity_type = 'TASK' AND t.id = r.entity_id
    LEFT JOIN events e ON r.entity_type = 'EVENT' AND e.id = r.entity_id
    LEFT JOIN users au ON au.id = r.actor_user_id`

function notUndoableMessage(change: ChangeRow): string {
  return change.op === 'NOTIFY'
    ? 'Ein Hinweis lässt sich nicht zurückholen.'
    : 'Diese Änderung lässt sich nicht zurücknehmen.'
}
