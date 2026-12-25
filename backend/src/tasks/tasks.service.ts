import { assertAssignable } from '../common/assignee'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import {
  APP_TIMEZONE,
  buildSignals,
  canTransitionStatus,
  detectDependencyCycle,
  diffFields,
  firstStatusOfCategory,
  isOpen,
  deadlineDayStart,
  describeReadyAt,
  isWaiting,
  normalizeNotNeeded,
  normalizeTaskDate,
  sameFields,
  settleNotNeeded,
  stepFlowOf,
  validateTaskDates,
  type BlockerRef,
  type CompleteTaskRequest,
  type CreateDependencyRequest,
  type CreateTaskRequest,
  type PlanSlot,
  type StatusCategory,
  type StepFlowDto,
  type StepInput,
  type TaskDto,
  type TaskFilter,
  MAX_TASK_PLACES,
  type TaskPageDto,
  type TriggerChange,
  type UpdateTaskRequest,
} from '@planner/shared'
import { DataSource, IsNull, type EntityManager } from 'typeorm'
import type { ActivityChange } from '../activity/activity-log.entity'
import { ActivityService } from '../activity/activity.service'
import {
  ChangeFeedService,
  systemWriteContext,
  type WriteContext,
} from '../activity/change-feed.service'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { containsPattern } from '../common/like'
import {
  placeTask,
  SortTargetNotFoundError,
  type TaskGroup,
  type TaskPlacement,
} from '../common/sort-order'
import { ShipmentEffectsService } from '../procurement/shipment-effects.service'
import { StatusSet } from '../status-sets/status-set.entity'
import { Status } from '../status-sets/status.entity'
import { toStatusRefs } from '../status-sets/status-sets.service'
import { TagsService } from '../tags/tags.service'
import { RecurrenceSeries } from '../recurrence/recurrence-series.entity'
import { TaskSeriesService } from '../recurrence/task-series.service'
import { bridgeDeleted } from './task-bridges'
import { lockTaskGraph, lockTasks, lockTaskWithParent } from './task-lock'
import {
  hasOpenBlockerSql,
  hasOpenStepSql,
  hasStepEdgeSql,
  isWaitingSql,
  TASK_JOINS,
  TASK_SELECT,
  toTaskDto,
  type TaskRelations,
  type TaskRow,
} from './task-mapper'
import {
  loadTaskPlaces,
  replaceTaskPlaces,
  taskAtPlaceCondition,
  taskPlaceIds,
} from './task-places'
import { recomputeReadiness } from './task-readiness'
import { Task, TaskDependency, TaskDependencyBridge } from './task.entity'
import {
  addStepsWithin,
  addTemplateStepsWithin,
  findTaskTemplate,
  type StepPlan,
} from './template-steps'

/** Die Folgeaufgabe einer Wiederholung samt den Schritten aus ihrer Vorlage. */
interface Successor {
  task: Task
  steps: Task[]
}

/** Felder, deren Änderung im Verlauf protokolliert wird. */
const LOGGED_FIELDS = [
  'title',
  'descriptionMd',
  'statusId',
  'assigneeUserId',
  'earliestStartAt',
  'latestStartAt',
  'latestEndAt',
  'estimatedDurationMinutes',
  'parentTaskId',
  // Im Verlauf als Ladenname, nicht als Id (siehe `withShopNames`).
  'shopId',
] as const

/** Eine Zeichenkette in UUID-Form — sonst scheitert Postgres mit 22P02 statt mit 404. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

@Injectable()
export class TasksService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly changeFeed: ChangeFeedService,
    private readonly taskSeries: TaskSeriesService,
    private readonly tags: TagsService,
    private readonly effects: ShipmentEffectsService,
  ) {
    this.effects.registerTaskHooks({
      settleParent: (...args) => this.settleParentWithin(...args),
      spawnSuccessor: async (ctx, wc, taskId, completedAt) =>
        this.recordSuccessor(ctx, wc, await this.spawnSuccessorWithin(wc, taskId, completedAt)),
      takeBackSuccessor: async (ctx, wc, taskId) => {
        const task = await wc.manager.getRepository(Task).findOneByOrFail({ id: taskId })
        await this.takeBackSuccessor(ctx, wc, task, { named: true })
      },
    })
  }

  // ── Lesen ──────────────────────────────────────────────────────────────────

  async list(ctx: AuthContext, filter: TaskFilter): Promise<TaskPageDto> {
    const scope = await this.scopes.forUser(ctx)
    const limit = filter.limit ?? 50

    const { where, params } = this.buildFilter(scope, filter)
    const order = this.buildOrder(filter)

    const rows = await this.dataSource.query<TaskRow[]>(
      `SELECT ${TASK_SELECT} ${TASK_JOINS} WHERE ${where} ${order} LIMIT ${limit + 1}`,
      params,
    )

    const hasMore = rows.length > limit
    const page = hasMore ? rows.slice(0, limit) : rows

    const totalRows = await this.dataSource.query<Array<{ count: string }>>(
      `SELECT count(*) AS count ${TASK_JOINS} WHERE ${where}`,
      params,
    )

    return {
      items: await this.decorate(page),
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
      total: Number(totalRows[0]?.count ?? 0),
    }
  }

  async get(ctx: AuthContext, taskId: string): Promise<TaskDto> {
    const scope = await this.scopes.forUser(ctx)
    const rows = await this.dataSource.query<TaskRow[]>(
      `SELECT ${TASK_SELECT} ${TASK_JOINS} WHERE t.id = $1 AND t.deleted_at IS NULL`,
      [taskId],
    )
    const row = rows[0]
    if (!row) throw new NotFoundException('Diese Aufgabe gibt es nicht.')
    scope.assertCanRead(row.workspace_id)

    const [dto] = await this.decorate([row])
    return dto!
  }

  /**
   * Aufgaben **eines** Mandanten als DTOs — der Lesepfad der
   * Automatisierung.
   *
   * Ohne die Filterlogik der Listenansicht: erledigte und Unteraufgaben
   * gehören dazu, denn eine Regel fragt nach Feldern und nicht nach dem, was
   * die Liste gerade zeigt. Das DTO ist zugleich der Feldsatz, gegen den der
   * Bedingungsbaum auswertet — Vorschau und Dispatcher lesen dieselben Werte.
   */
  async forAutomation(
    workspaceId: string,
    options: { ids?: string[]; limit: number },
  ): Promise<{ items: TaskDto[]; total: number }> {
    const params: unknown[] = [workspaceId]
    const where = ['t.workspace_id = $1', 't.deleted_at IS NULL']
    if (options.ids) {
      params.push(options.ids)
      where.push(`t.id = ANY($${params.length}::uuid[])`)
    }
    const clause = where.join(' AND ')

    const [rows, total] = await Promise.all([
      this.dataSource.query<TaskRow[]>(
        `SELECT ${TASK_SELECT} ${TASK_JOINS} WHERE ${clause}
          ORDER BY t.updated_at DESC, t.id LIMIT ${Math.max(0, Math.floor(options.limit))}`,
        params,
      ),
      this.dataSource.query<Array<{ count: string }>>(
        `SELECT count(*) AS count ${TASK_JOINS} WHERE ${clause}`,
        params,
      ),
    ])
    return { items: await this.decorate(rows), total: Number(total[0]?.count ?? 0) }
  }

  /**
   * «Aufgaben hier» im Ladenmodus (Entwurf Orte, 6.1): offene Aufgaben mit
   * diesem Ort (`taskAtPlaceCondition`), oberste Ebene und Unteraufgaben, in
   * eigener Reihenfolge — eine Unteraufgabe steht beim Platz ihrer
   * Elternaufgabe. Gelesen wird ohne Rechteprüfung: der Aufrufer hat den Ort
   * schon im Mandanten gefunden.
   */
  async atPlace(workspaceId: string, shopId: string): Promise<TaskDto[]> {
    const rows = await this.dataSource.query<TaskRow[]>(
      `SELECT ${TASK_SELECT} ${TASK_JOINS}
         LEFT JOIN tasks pt ON pt.id = t.parent_task_id
        WHERE t.workspace_id = $1 AND ${taskAtPlaceCondition('t', '$2::uuid')}
        ORDER BY COALESCE(pt.sort_order, t.sort_order), COALESCE(pt.id, t.id),
                 (t.parent_task_id IS NOT NULL), t.sort_order, t.id`,
      [workspaceId, shopId],
    )
    return this.decorate(rows)
  }

  /** Unteraufgaben einer Aufgabe, in Sortierreihenfolge. */
  async subtasks(ctx: AuthContext, taskId: string): Promise<TaskDto[]> {
    await this.get(ctx, taskId)
    const rows = await this.dataSource.query<TaskRow[]>(
      `SELECT ${TASK_SELECT} ${TASK_JOINS}
        WHERE t.parent_task_id = $1 AND t.deleted_at IS NULL
        ORDER BY t.sort_order ASC, t.id ASC`,
      [taskId],
    )
    return this.decorate(rows)
  }

  // ── Schreiben ──────────────────────────────────────────────────────────────

  async create(ctx: AuthContext, request: CreateTaskRequest): Promise<TaskDto> {
    const task = await this.changeFeed.inTransaction((wc) => this.createWithin(ctx, wc, request))
    return this.get(ctx, task.id)
  }

  /**
   * Anlegen in einer **bestehenden** Transaktion — der Weg der Regel-Aktionen.
   *
   * Dieselben Prüfungen wie beim Anlegen von Hand: eine Regel, die an den
   * Fachprüfungen vorbeischriebe, könnte genau den Zustand herstellen, den
   * kein Formular erlaubt. Gelesen wird über den Manager der Transaktion,
   * damit sichtbar ist, was frühere Aktionen derselben Regel schon taten.
   */
  async createWithin(
    ctx: AuthContext,
    wc: WriteContext,
    request: CreateTaskRequest,
    /**
     * `planSlot`: Wochentag-Einrastung eines wiederkehrenden Einkaufs (geht an
     * die Serie). `steps`: einzeln genannte Schritte (Diktat), nie zusammen mit
     * einer Vorlage.
     */
    options?: { planSlot?: PlanSlot | null; steps?: readonly StepPlan[] },
  ): Promise<Task> {
    const planned = options?.steps ?? []
    if (planned.length > 0 && request.templateId) {
      throw new Error('Schritte und Vorlage zugleich: Gemeint sein kann nur eines.')
    }
    const db = wc.manager
    const scope = await this.scopes.forUser(ctx, db)
    // Angelegt wird immer im eigenen Mandanten — wer dort nur lesen darf, nicht.
    scope.assertCanWrite(scope.workspaceId)
    const workspaceId = scope.workspaceId
    // Zuerst: In derselben Transaktion folgen oft weitere Aufgaben (Schritte, Diktat).
    await lockTaskGraph(db, workspaceId)

    if (request.parentTaskId) {
      await lockTasks(db, [request.parentTaskId])
      await this.assertParentUsable(scope, request.parentTaskId, undefined, db)
    }
    await assertAssignable(db, workspaceId, request.assigneeUserId)
    if (request.shopId) await this.assertShopUsable(workspaceId, request.shopId, db)
    const placeIds = await this.usablePlaceIds(workspaceId, request.placeIds ?? [], [], db)
    if (request.shopId && placeIds.length > 0) throw tripHasOnePlace()

    const template = request.templateId
      ? await findTaskTemplate(db, workspaceId, request.templateId)
      : null
    if (request.templateId && !template) {
      throw new NotFoundException('Diese Vorlage gibt es nicht mehr.')
    }
    if (request.parentTaskId && (planned.length > 0 || (template?.stepCount ?? 0) > 0)) {
      throw onlyOneLevel()
    }
    for (const shopId of new Set(planned.map((step) => step.shopId))) {
      if (shopId) await this.assertShopUsable(workspaceId, shopId, db)
    }

    // Ohne Angabe: der erste offene Status aus dem Status-Set des Mandanten.
    const statusId = request.statusId
      ? (await this.assertStatusInWorkspace(workspaceId, request.statusId, db)).id
      : await this.firstStatusId(workspaceId, 'OPEN', db)

    const dates = this.normalizeDates(request)
    this.assertDatesValid(dates)

    // «Ignorieren»: nur für Angaben ohne Wert (Löschregel, E8).
    const notNeeded = settleNotNeeded(request.notNeeded, {
      DURATION: (dates.estimatedDurationMinutes ?? null) !== null,
      DEADLINE: request.afterCompletion
        ? request.afterCompletion.dueOffsetDays !== null
        : (dates.latestEndAt ?? null) !== null,
      PLACE: Boolean(request.shopId) || placeIds.length > 0,
    })

    {
      const manager = wc.manager
      const repo = manager.getRepository(Task)
      const task = await repo.save(
        repo.create({
          workspaceId,
          parentTaskId: request.parentTaskId ?? null,
          title: request.title,
          descriptionMd: request.descriptionMd ?? null,
          statusId,
          assigneeUserId: request.assigneeUserId ?? null,
          shopId: request.shopId ?? null,
          ...dates,
          reminderOffsetMinutes: request.reminderOffsetMinutes ?? null,
          notNeeded,
          // Ein Schritt trägt keine Vorlage, denn er hat selbst keine Schritte.
          templateId: request.parentTaskId ? null : (template?.id ?? null),
          // Neue Aufgaben kommen unten dazu — auch aus Diktat, Vorlagen und Regeln.
          sortOrder: String(
            await this.placeOrThrow(
              manager,
              { workspaceId, parentTaskId: request.parentTaskId ?? null },
              {},
            ),
          ),
        }),
      )

      if (request.tagIds?.length) {
        await this.tags.setTags(manager, {
          workspaceId,
          entityType: 'TASK',
          entityId: task.id,
          tagIds: request.tagIds,
        })
      }
      if (placeIds.length > 0) await replaceTaskPlaces(manager, workspaceId, task.id, placeIds)
      // „X nach Erledigung": die Serie entsteht mit der Aufgabe, in derselben
      // Transaktion. Eine Aufgabe, die sich wiederholen soll und deren Serie
      // fehlt, waere eine stille Kette, die nie beginnt.
      if (request.afterCompletion) {
        await this.taskSeries.attach(
          manager,
          task,
          request.afterCompletion,
          options?.planSlot ?? null,
          placeIds,
        )
      }
      const fromTemplate = template !== null && template.stepCount > 0
      let steps: Task[] = []
      if (fromTemplate || planned.length > 0) {
        const stepOptions = {
          openStatusId: await this.firstStatusId(workspaceId, 'OPEN', db),
          tagIds: request.tagIds ?? [],
        }
        steps = fromTemplate
          ? await addTemplateStepsWithin(manager, task, template.id, stepOptions)
          : await addStepsWithin(manager, task, planned, stepOptions)
      }
      await this.recordCreated(ctx, wc, task, steps, { stepSignals: !fromTemplate })
      await this.settleParentWithin(ctx, wc, task.parentTaskId, { stepBecameDone: false })
      return task
    }
  }

  async update(ctx: AuthContext, taskId: string, request: UpdateTaskRequest): Promise<TaskDto> {
    await this.changeFeed.inTransaction((wc) => this.updateWithin(ctx, wc, taskId, request))
    return this.get(ctx, taskId)
  }

  /** Ändern in einer bestehenden Transaktion — siehe `createWithin`. */
  async updateWithin(
    ctx: AuthContext,
    wc: WriteContext,
    taskId: string,
    request: UpdateTaskRequest,
    /** Nur Rückgängig einer Regel: der frühere Abschluss, falls «erledigt» wiederkehrt. */
    restore: { completedAt?: Date | null } = {},
  ): Promise<void> {
    const db = wc.manager
    const scope = await this.scopes.forUser(ctx, db)
    const placement = this.placementOf(request)
    // Auch beim Umsortieren zuerst die Zeile, dann die Gruppe (`placeTask`):
    // andersherum verklemmte es sich mit einem Statuswechsel derselben Aufgabe.
    if (request.statusId !== undefined || request.parentTaskId !== undefined || placement) {
      await lockTaskWithParent(db, taskId, request.parentTaskId)
    }
    const task = await this.loadWritable(scope, taskId, db)
    await assertAssignable(db, task.workspaceId, request.assigneeUserId)

    const patch: Partial<Task> = {}

    for (const field of ['title', 'descriptionMd', 'assigneeUserId'] as const) {
      if (request[field] !== undefined) Object.assign(patch, { [field]: request[field] })
    }
    if (request.reminderOffsetMinutes !== undefined) {
      patch.reminderOffsetMinutes = request.reminderOffsetMinutes
    }

    const dates = this.normalizeDates(request)
    await this.applyDeadlineLock(wc, task.id, dates)
    Object.assign(patch, dates)
    this.assertDatesValid({ ...this.currentDates(task), ...dates })

    // Der Laden eines Einkaufs bzw. Gangs. Nur ein Wechsel zählt: wer den
    // bisherigen Wert mitschickt, ändert nichts (auch nicht bei einem Laden
    // im Papierkorb — so verbindet Wiederherstellen den Gang wieder).
    if (request.shopId !== undefined && request.shopId !== task.shopId) {
      if (request.shopId !== null) {
        await this.assertShopUsable(task.workspaceId, request.shopId, db)
      }
      patch.shopId = request.shopId
    }

    /*
     * Mögliche Orte (Entwurf Orte, 5.2): `placeIds` ersetzt die Liste ganz.
     * Ein Gang hat genau einen Ort; «Kein Gang mehr» schickt `shopId: null`
     * und den bisherigen Gang-Ort in `placeIds`.
     */
    const placesBefore = await taskPlaceIds(db, taskId)
    let placesAfter: string[] | null = null
    if (request.placeIds !== undefined) {
      const next = await this.usablePlaceIds(task.workspaceId, request.placeIds, placesBefore, db)
      if (!sameIds(next, placesBefore)) placesAfter = next
    }
    const shopAfter = patch.shopId !== undefined ? patch.shopId : task.shopId
    if (shopAfter && (placesAfter ?? placesBefore).length > 0) {
      // Ein Gang zu einem Ort im Papierkorb ist im DTO keiner mehr (`shopId`
      // ist dort `null`); wer ihm Orte gibt, löst ihn — statt eines 400, das
      // im Formular niemand verstünde.
      if (patch.shopId === undefined && placesAfter && !(await this.shopAlive(shopAfter, db))) {
        patch.shopId = null
      } else {
        throw tripHasOnePlace()
      }
    }

    if (request.parentTaskId !== undefined && request.parentTaskId !== task.parentTaskId) {
      if (request.parentTaskId !== null) {
        await this.assertParentUsable(scope, request.parentTaskId, taskId, db)
        // Ein Schritt trägt keine Vorlage.
        if (task.templateId) patch.templateId = null
      }
      patch.parentTaskId = request.parentTaskId
    }

    // Statuswechsel: erst die Sperre aus den Abhaengigkeiten pruefen.
    let leavesDoneFor: StatusCategory | null = null
    if (request.statusId && request.statusId !== task.statusId) {
      const status = await this.assertStatusInWorkspace(task.workspaceId, request.statusId, db)
      await this.assertTransitionAllowed(task, status.category, request.overrideDependencyLock, db)
      patch.statusId = request.statusId
      // Der Abschlusszeitpunkt haengt an der Kategorie, nicht am Statusnamen.
      patch.completedAt =
        status.category === 'DONE' ? (task.completedAt ?? restore.completedAt ?? new Date()) : null
      const wasDone = (await this.categoryOf(db, task.statusId)) === 'DONE'
      if (wasDone && status.category !== 'DONE') leavesDoneFor = status.category
      // Von Hand hinein oder heraus: kein Selbstabschluss (mehr).
      if (wasDone !== (status.category === 'DONE')) patch.completedBySteps = false
    }

    /*
     * Umsortieren (eigene Reihenfolge). Ein Wechsel der Elternaufgabe ohne
     * Angabe hängt ans Ende der neuen Gruppe. Geschrieben wird der Platz
     * getrennt und ohne `updated_at` (unten): Umsortieren ist keine
     * Bearbeitung — ein verschobener Serien-Nachfolger bleibt «unberührt».
     */
    const parentChanged = patch.parentTaskId !== undefined
    let newSortOrder: number | null = null
    if (placement || parentChanged) {
      newSortOrder = await this.placeOrThrow(
        db,
        {
          workspaceId: task.workspaceId,
          parentTaskId: parentChanged ? (patch.parentTaskId ?? null) : task.parentTaskId,
          taskId,
        },
        placement ?? {},
      )
    }

    /*
     * «Ignorieren» (Vervollständigen, E8): aus dem Ergebnis gerechnet. Eine
     * Angabe mit Wert verliert ihre Marke, auch wenn `notNeeded` nicht
     * mitkommt; bei Serienaufgaben zählt die Frist des Prototyps.
     */
    const notNeededBefore = normalizeNotNeeded(task.notNeeded)
    const seriesDueAfter = await this.seriesDueOffsetAfter(task, request, db)
    const shopAfterPatch = patch.shopId !== undefined ? patch.shopId : task.shopId
    const notNeededAfter = settleNotNeeded(request.notNeeded ?? notNeededBefore, {
      DURATION:
        (patch.estimatedDurationMinutes !== undefined
          ? patch.estimatedDurationMinutes
          : task.estimatedDurationMinutes) !== null,
      DEADLINE:
        seriesDueAfter !== undefined
          ? seriesDueAfter !== null
          : (patch.latestEndAt !== undefined ? patch.latestEndAt : task.latestEndAt) !== null,
      PLACE: shopAfterPatch !== null || (placesAfter ?? placesBefore).length > 0,
    })
    const notNeededChanged = !sameFields(notNeededAfter, notNeededBefore)
    if (notNeededChanged) patch.notNeeded = notNeededAfter

    const changes = await this.withShopNames(
      db,
      ActivityService.diff(task, patch, [...LOGGED_FIELDS]),
    )
    // Im Verlauf als Liste der Angaben («Nicht nötig: Ort»).
    if (notNeededChanged) {
      changes.push({ field: 'notNeeded', from: notNeededBefore, to: notNeededAfter })
    }
    // Im Verlauf als Liste von Namen («Orte: + Waschstrasse Wetzikon»).
    if (placesAfter) {
      const names = await this.placeNames(db, [...placesBefore, ...placesAfter])
      const named = (ids: string[]) =>
        ids.map((id) => names.get(id) ?? '?').sort((a, b) => a.localeCompare(b, 'de-CH'))
      changes.push({ field: 'places', from: named(placesBefore), to: named(placesAfter) })
    }

    {
      const manager = wc.manager
      // Vor dem Schreiben gelesen: die Signale brauchen den alten Stand.
      const tagsBefore =
        request.tagIds !== undefined
          ? ((await this.tags.tagIdsFor('TASK', [taskId], manager)).get(taskId) ?? [])
          : null

      // Vor dem Schreiben: Es gibt höchstens eine offene Instanz einer Serie.
      if (leavesDoneFor && isOpen(leavesDoneFor)) await this.takeBackSuccessor(ctx, wc, task)
      else if (leavesDoneFor) await this.leaveSeriesToSuccessor(manager, task)

      if (Object.keys(patch).length > 0) {
        await manager.getRepository(Task).update({ id: taskId }, patch)
      }
      /*
       * Entsteht unten eine Folgeaufgabe, übernimmt sie den bisherigen Platz, und
       * diese hier kommt ans Ende, wie beim Häkchen. Die Stelle in «Erledigt», an
       * die das Board sie zog, gilt darum nur ohne Folgeaufgabe.
       */
      const placeLater = patch.completedAt instanceof Date && !parentChanged
      const writePlace = () =>
        manager.query(`UPDATE tasks SET sort_order = $2 WHERE id = $1`, [taskId, newSortOrder])
      if (newSortOrder !== null && !placeLater) await writePlace()
      if (request.tagIds !== undefined) {
        await this.tags.setTags(manager, {
          workspaceId: task.workspaceId,
          entityType: 'TASK',
          entityId: taskId,
          tagIds: request.tagIds,
        })
      }
      if (placesAfter) {
        await replaceTaskPlaces(manager, task.workspaceId, taskId, placesAfter)
        // Antworten gelten für die Serie (E13): der Nachfolger übernimmt die Orte.
        if (task.seriesId) {
          await manager.query(
            `UPDATE recurrence_series
                SET prototype = prototype || jsonb_build_object('placeIds', $2::jsonb),
                    updated_at = now()
              WHERE id = $1`,
            [task.seriesId, JSON.stringify(placesAfter)],
          )
        }
      }
      /*
       * Antworten gelten für die Serie (E13): Dauer und Ignoriert-Marken gehen
       * auch in den Prototyp, damit der Nachfolger nicht wieder fragt.
       */
      if (task.seriesId) {
        const proto: Record<string, unknown> = {}
        if (patch.estimatedDurationMinutes !== undefined) {
          proto.estimatedDurationMinutes = patch.estimatedDurationMinutes
        }
        if (notNeededChanged) proto.notNeeded = notNeededAfter
        if (Object.keys(proto).length > 0) {
          await manager.query(
            `UPDATE recurrence_series
                SET prototype = prototype || $2::jsonb, updated_at = now()
              WHERE id = $1`,
            [task.seriesId, JSON.stringify(proto)],
          )
        }
      }
      // Für `attach` unten: eine neue Serie soll den neuen Stand tragen.
      if (patch.estimatedDurationMinutes !== undefined) {
        task.estimatedDurationMinutes = patch.estimatedDurationMinutes
      }
      if (notNeededChanged) task.notNeeded = notNeededAfter

      if (patch.shopId !== undefined) {
        /*
         * Der Nachfolger eines Wocheneinkaufs entsteht aus dem Prototyp: ohne
         * diesen Nachzug ginge der nächste Einkauf wieder zum alten Laden.
         */
        if (task.seriesId) {
          await manager.query(
            `UPDATE recurrence_series
                SET prototype = prototype || jsonb_build_object('shopId', $2::uuid),
                    updated_at = now()
              WHERE id = $1`,
            [task.seriesId, patch.shopId],
          )
        }
        // Für `attach` unten: eine neue Serie soll den neuen Laden tragen.
        task.shopId = patch.shopId
      }

      /*
       * Die Wiederholung an- oder abschalten.
       *
       * `undefined` heisst „nicht mitgeschickt" und laesst alles, wie es ist;
       * `null` hebt die Wiederholung ausdruecklich auf. Ohne diese
       * Unterscheidung loeschte jedes Speichern des Dialogs die Serie, das
       * Feld war ja nicht ausgefuellt.
       */
      if (request.afterCompletion !== undefined) {
        const series = task.seriesId
          ? await manager.getRepository(RecurrenceSeries).findOne({ where: { id: task.seriesId } })
          : null

        if (request.afterCompletion === null) {
          await this.taskSeries.detach(manager, task)
        } else if (series) {
          await this.taskSeries.retune(manager, series, request.afterCompletion)
        } else {
          await this.taskSeries.attach(manager, task, request.afterCompletion)
        }
      }

      /*
       * Die Signale tragen mehr als der Verlauf: die Kategorie des Status
       * (sonst müsste `triggerMatches` eine Statustabelle nachschlagen) und
       * die Tags (Bedingungsfeld, aber bisher nicht im Verlauf).
       */
      // Ohne Laden: `shopId` ist kein Feld der Regeln (nicht in
      // `taskWritableFields`), also sehen sie seine Änderung auch nicht.
      // Dasselbe gilt für die möglichen Orte.
      const signalChanges: TriggerChange[] = changes.filter(
        (change) =>
          change.field !== 'shopId' && change.field !== 'places' && change.field !== 'notNeeded',
      )
      const fromCategory = await this.categoryOf(manager, task.statusId)
      const toCategory = patch.statusId
        ? await this.categoryOf(manager, patch.statusId)
        : fromCategory
      if (fromCategory !== toCategory) {
        signalChanges.push({ field: 'statusCategory', from: fromCategory, to: toCategory })
      }
      if (tagsBefore !== null) {
        // Gegen das Gespeicherte vergleichen, nicht gegen die Anfrage:
        // `setTags` entdoppelt, und [a, a] statt [a] ist keine Änderung.
        const tagsAfter = [...new Set(request.tagIds ?? [])]
        signalChanges.push(...diffFields({ tagIds: tagsBefore }, { tagIds: tagsAfter }, ['tagIds']))
      }
      // Wer über das Statusfeld auf „Erledigt" stellt, hat abgehakt — dieselbe
      // Regel soll greifen wie beim Häkchen.
      const op =
        toCategory === 'DONE' && fromCategory !== 'DONE'
          ? 'COMPLETED'
          : fromCategory === 'DONE' && toCategory !== 'DONE'
            ? 'REOPENED'
            : 'UPDATED'

      // Jeder Weg auf „Erledigt" führt die Wiederholung weiter, nicht nur das
      // Häkchen. Erst hier: Dieselbe Anfrage kann sie ein- oder ausschalten.
      const successor =
        op === 'COMPLETED' && patch.completedAt
          ? await this.spawnSuccessorWithin(wc, taskId, patch.completedAt)
          : null
      const tookPlace = successor !== null && task.parentTaskId === null
      if (newSortOrder !== null && placeLater && !tookPlace) await writePlace()

      if (changes.length > 0 || signalChanges.length > 0) {
        await this.changeFeed.record(ctx, wc, {
          entityType: 'TASK',
          entityId: taskId,
          action: 'updated',
          changes,
          // Eine reine Tag-Änderung stand bisher nicht im Verlauf; ein
          // leerer „geändert"-Eintrag sagte dort nichts.
          logActivity: changes.length > 0,
          workspaceId: task.workspaceId,
          signals: buildSignals({
            entityType: 'TASK',
            entityId: taskId,
            op,
            changes: signalChanges,
            triggerDate: taskTriggerDate(
              patch.latestEndAt !== undefined ? patch.latestEndAt : task.latestEndAt,
            ),
          }),
        })
      } else if (newSortOrder !== null) {
        // Nur umsortiert: kein Verlauf, keine Regel — aber die anderen Geräte
        // sollen die neue Reihenfolge sehen (eine gemeinsame je Mandant).
        await this.changeFeed.record(ctx, wc, {
          entityType: 'TASK',
          entityId: taskId,
          action: 'updated',
          logActivity: false,
          workspaceId: task.workspaceId,
        })
      }

      // Auch beim Umhängen, obwohl die Kanten bleiben: So hängt `ready_at` nie
      // davon ab, welcher Weg zuletzt schrieb.
      if (patch.statusId !== undefined || parentChanged) await recomputeReadiness(wc, [taskId])

      // Ein Gang, der über das Statusfeld erledigt wird, erledigt seine
      // Sendungen genauso wie das Häkchen (Folge 5) — und zurück.
      if (op === 'COMPLETED') await this.effects.onTaskCompleted(ctx, wc, taskId)
      else if (op === 'REOPENED') await this.effects.onTaskReopened(ctx, wc, taskId)
      await this.recordSuccessor(ctx, wc, successor)

      // Nur wenn sich am Schritt etwas entschied: erledigt, sonstwie gewechselt
      // oder unter eine andere Aufgabe gehängt.
      if (fromCategory !== toCategory || parentChanged) {
        await this.settleParentWithin(
          ctx,
          wc,
          parentChanged ? (patch.parentTaskId ?? null) : task.parentTaskId,
          { stepBecameDone: op === 'COMPLETED', restored: Boolean(restore.completedAt) },
        )
      }
    }
  }

  /**
   * Abschliessen.
   *
   * Hat die Aufgabe offene Schritte, wird mit 409 geantwortet, damit die
   * Oberfläche fragen kann („3 offene Schritte — alle mit abschliessen?").
   * Stillschweigend mitzuschliessen wäre gefährlich: es kann Automatisierungs-
   * regeln an den Schritten auslösen, die niemand erwartet hat.
   */
  async complete(ctx: AuthContext, taskId: string, request: CompleteTaskRequest): Promise<TaskDto> {
    /*
     * Eine Kaskade für den ganzen Vorgang: die Aufgabe und alle mit
     * abgeschlossenen Unteraufgaben teilen sie. Hätte jede ihre eigene, bekäme
     * jede ihr eigenes Budget von 200 Aktionen.
     */
    await this.changeFeed.inTransaction((wc) => this.completeWithin(ctx, wc, taskId, request))
    return this.get(ctx, taskId)
  }

  /** Abschliessen in einer bestehenden Transaktion (Diktat) — Verhalten wie `complete`. */
  async completeWithin(
    ctx: AuthContext,
    wc: WriteContext,
    taskId: string,
    request: CompleteTaskRequest,
    /** Nur `settleParentWithin`: Marke, Name im Verlauf und Zeitpunkt, sonst wie von Hand. */
    options: { bySteps?: boolean; completedAt?: Date | null } = {},
  ): Promise<void> {
    {
      const manager = wc.manager
      const repo = manager.getRepository(Task)
      const scope = await this.scopes.forUser(ctx, manager)

      /*
       * Die Zeile sperren und DANN lesen. Zwei Häkchen gleichzeitig (Doppel-
       * klick, zweiter Tab, Netzwiederholung) reihen sich hier auf, und das
       * zweite sieht, was das erste tat. Ohne die Sperre lasen beide „offen",
       * und eine Regel „wenn erledigt" lief zweimal. Die Elternaufgabe zuerst:
       * sie schliesst sich vielleicht mit.
       */
      await lockTaskWithParent(manager, taskId)
      const task = await this.loadWritable(scope, taskId, manager)
      // Schon erledigt — etwa nach dem Ziehen in „Erledigt" im Board, wenn
      // danach „Unteraufgaben mit abschliessen?" folgt. Dann ist dies kein
      // zweites Abhaken: kein neuer Abschlusszeitpunkt, kein TASK_COMPLETED.
      const alreadyDone = (await this.categoryOf(manager, task.statusId)) === 'DONE'

      if (!alreadyDone) {
        await this.assertTransitionAllowed(task, 'DONE', request.overrideDependencyLock, manager)
      }

      const openSubtasks = await this.openSubtaskIds(taskId, manager)
      if (openSubtasks.length > 0 && !request.completeSubtasks) {
        throw new ConflictException({
          message:
            openSubtasks.length === 1
              ? 'Diese Aufgabe hat 1 offenen Schritt.'
              : `Diese Aufgabe hat ${openSubtasks.length} offene Schritte.`,
          code: 'OPEN_SUBTASKS',
          openSubtaskCount: openSubtasks.length,
        })
      }

      // Ein Status-Set für den ganzen Mandanten: derselbe Erledigt-Status
      // gilt für die Aufgabe und alle ihre Unteraufgaben.
      const doneStatusId = await this.firstStatusId(task.workspaceId, 'DONE', manager)
      const now = new Date()

      // Die Ist-Dauer gehoert in den Verlauf: sie ist die einzige Zahl an der
      // Aufgabe, die nachtraeglich gemessen und nicht geplant wurde.
      const changes: { field: string; from: unknown; to: unknown }[] = []
      if (openSubtasks.length > 0)
        changes.push({ field: 'subtasks', from: openSubtasks.length, to: 0 })
      if (
        request.actualDurationMinutes !== undefined &&
        request.actualDurationMinutes !== task.actualDurationMinutes
      ) {
        changes.push({
          field: 'actualDurationMinutes',
          from: task.actualDurationMinutes,
          to: request.actualDurationMinutes,
        })
      }
      const durationChanges = changes.filter((change) => change.field === 'actualDurationMinutes')

      const successors: Array<Successor | null> = []
      if (!alreadyDone) {
        const completedAt = options.completedAt ?? now
        await repo.update(
          { id: taskId },
          {
            statusId: doneStatusId,
            completedAt,
            completedBySteps: options.bySteps === true,
            ...(request.actualDurationMinutes !== undefined && {
              actualDurationMinutes: request.actualDurationMinutes,
            }),
          },
        )

        // Der Nachfolger entsteht IN dieser Transaktion. Braeche er nach dem
        // Abschluss weg, waere die Kette stillschweigend gerissen, und niemand
        // bemerkte es, bis der Termin ausbleibt.
        successors.push(await this.spawnSuccessorWithin(wc, taskId, completedAt))

        await this.changeFeed.record(ctx, wc, {
          entityType: 'TASK',
          entityId: taskId,
          action: options.bySteps ? 'completed_by_steps' : 'completed',
          changes: changes.length > 0 ? changes : undefined,
          workspaceId: task.workspaceId,
          signals: buildSignals({
            entityType: 'TASK',
            entityId: taskId,
            op: 'COMPLETED',
            changes: [
              ...(await this.statusChanges(manager, task.statusId, doneStatusId)),
              ...durationChanges,
            ],
            triggerDate: taskTriggerDate(task.latestEndAt),
          }),
        })
      } else if (changes.length > 0) {
        if (durationChanges.length > 0) {
          await repo.update(
            { id: taskId },
            { actualDurationMinutes: request.actualDurationMinutes },
          )
        }
        await this.changeFeed.record(ctx, wc, {
          entityType: 'TASK',
          entityId: taskId,
          action: 'updated',
          changes,
          workspaceId: task.workspaceId,
          signals: buildSignals({
            entityType: 'TASK',
            entityId: taskId,
            op: 'UPDATED',
            changes: durationChanges,
            triggerDate: taskTriggerDate(task.latestEndAt),
          }),
        })
      }

      if (openSubtasks.length > 0) {
        for (const subtaskId of openSubtasks) {
          const subtask = await repo.findOneByOrFail({ id: subtaskId })
          await repo.update(
            { id: subtaskId },
            { statusId: doneStatusId, completedAt: now, completedBySteps: false },
          )
          // Auch ein Schritt kann sich wiederholen; einzeln abgehakt täte er es.
          if (subtask.seriesId) {
            successors.push(await this.spawnSuccessorWithin(wc, subtaskId, now))
          }

          // Jede Unteraufgabe meldet sich selbst — eine Regel „Aufgabe wird
          // erledigt" gilt auch für sie. Dieselbe Kaskade wie die Elternaufgabe.
          await this.changeFeed.record(ctx, wc, {
            entityType: 'TASK',
            entityId: subtaskId,
            action: 'completed',
            workspaceId: subtask.workspaceId,
            signals: buildSignals({
              entityType: 'TASK',
              entityId: subtaskId,
              op: 'COMPLETED',
              changes: await this.statusChanges(manager, subtask.statusId, doneStatusId),
              triggerDate: taskTriggerDate(subtask.latestEndAt),
            }),
          })
        }
      }

      // Alle zusammen: Ein Schritt, dessen Vorgänger eben mitging, wartet nicht mehr.
      const completedIds = [...(alreadyDone ? [] : [taskId]), ...openSubtasks]
      await recomputeReadiness(wc, completedIds)

      /*
       * Erledigte Gänge erledigen ihre Sendungen (Folge 5) — die Aufgabe und
       * jede mit abgeschlossene Unteraufgabe. Erst nachdem alle Aufgaben
       * geschrieben (und damit gesperrt) sind: so bleibt es bei der einen
       * Sperr-Reihenfolge Aufgabe → Termin → Sendung.
       */
      for (const completedId of completedIds) {
        await this.effects.onTaskCompleted(ctx, wc, completedId)
      }

      for (const successor of successors) await this.recordSuccessor(ctx, wc, successor)

      if (!alreadyDone) {
        await this.settleParentWithin(ctx, wc, task.parentTaskId, { stepBecameDone: true })
      }
    }
  }

  /**
   * Die Folgeaufgabe einer Wiederholung — der eine Helfer für alle Wege auf
   * „Erledigt": Häkchen, Statusfeld, Board, Selbstabschluss, Regel, Diktat und
   * Sendung. Die Aufgabe steht schon auf erledigt; gemeldet wird erst nach
   * ihrem eigenen Eintrag (`recordSuccessor`).
   *
   * Titel, Dauer, Frist und Orte kommen aus der Serie, die Tags von der
   * Vorgängerin, die Schritte aus dem **heutigen** Stand ihrer Vorlage. Ohne
   * Vorlage hat die Folgeaufgabe keine Schritte. `null`: keine Wiederholung,
   * oder es gibt schon eine offene Instanz.
   */
  private async spawnSuccessorWithin(
    wc: WriteContext,
    taskId: string,
    completedAt: Date,
  ): Promise<Successor | null> {
    const manager = wc.manager
    const task = await manager.getRepository(Task).findOneByOrFail({ id: taskId })
    if (!task.seriesId) return null
    const series = await manager
      .getRepository(RecurrenceSeries)
      .findOne({ where: { id: task.seriesId } })
    if (!series) return null
    const template = task.templateId
      ? await findTaskTemplate(manager, task.workspaceId, task.templateId)
      : null
    // Der Tag der abgehakten Instanz: ein Wocheneinkauf rastet von ihm aus
    // wieder auf seinen Wochentag ein, egal wann abgehakt wurde.
    const successor = await this.taskSeries.spawnNext(
      manager,
      series,
      completedAt,
      task.seriesOccurrenceStart,
      taskId,
      template?.id,
    )
    if (!successor) return null

    // Die Tags ordnen und färben — der Nachfolger übernimmt sie vom Vorgänger,
    // sonst fiele er beim ersten Abhaken aus seiner Ordnung.
    const tagIds = (await this.tags.tagIdsFor('TASK', [taskId], manager)).get(taskId) ?? []
    if (tagIds.length > 0) {
      await this.tags.setTags(manager, {
        workspaceId: successor.workspaceId,
        entityType: 'TASK',
        entityId: successor.id,
        tagIds,
      })
    }
    const steps =
      template && template.stepCount > 0
        ? await addTemplateStepsWithin(manager, successor, template.id, {
            openStatusId: successor.statusId,
            tagIds,
          })
        : []
    return { task: successor, steps }
  }

  /**
   * Fachlich ist die Folgeaufgabe eine von Hand angelegte: eigene Kaskade,
   * Herkunft SYSTEM. Hat aber eine Regel die Aufgabe erledigt, gehört sie zu
   * deren Kaskade — sonst liefe «Aufgabe angelegt → erledigt» endlos, jede
   * Folgeaufgabe mit frischem Budget.
   */
  private async recordSuccessor(
    ctx: AuthContext,
    wc: WriteContext,
    successor: Successor | null,
  ): Promise<void> {
    if (!successor) return
    const target = wc.origin === 'RULE' ? wc : systemWriteContext(wc)
    await this.recordCreated(ctx, target, successor.task, successor.steps, { stepSignals: false })
  }

  /** Wieder öffnen: zurück auf den ersten OPEN-Status des Mandanten. */
  async reopen(ctx: AuthContext, taskId: string): Promise<TaskDto> {
    await this.changeFeed.inTransaction((wc) => this.reopenWithin(ctx, wc, taskId))
    return this.get(ctx, taskId)
  }

  /** Wieder öffnen in einer bestehenden Transaktion (Rückgängig des Diktats). */
  async reopenWithin(
    ctx: AuthContext,
    wc: WriteContext,
    taskId: string,
    /** Nur `settleParentWithin`: Name im Verlauf und Wortlaut des 409. */
    options: { bySteps?: boolean } = {},
  ): Promise<void> {
    {
      const manager = wc.manager
      const scope = await this.scopes.forUser(ctx, manager)
      // Gesperrt gelesen, wie beim Abhaken: ein doppeltes „wieder öffnen"
      // meldet sich nur einmal.
      await lockTaskWithParent(manager, taskId)
      const task = await this.loadWritable(scope, taskId, manager)
      const fromCategory = await this.categoryOf(manager, task.statusId)
      // Offen oder in Arbeit: es gibt nichts wieder zu öffnen.
      if (fromCategory !== 'DONE' && fromCategory !== 'CANCELLED') return
      const openStatusId = await this.firstStatusId(task.workspaceId, 'OPEN', manager)
      if (fromCategory === 'DONE') {
        await this.takeBackSuccessor(ctx, wc, task, { named: options.bySteps === true })
      }
      await manager
        .getRepository(Task)
        .update(
          { id: taskId },
          { statusId: openStatusId, completedAt: null, completedBySteps: false },
        )
      await this.changeFeed.record(ctx, wc, {
        entityType: 'TASK',
        entityId: taskId,
        action: options.bySteps ? 'reopened_by_steps' : 'reopened',
        workspaceId: task.workspaceId,
        signals: buildSignals({
          entityType: 'TASK',
          entityId: taskId,
          // Nur wer aus „Erledigt" zurückkommt, wird wieder geöffnet; aus
          // „Abgebrochen" ist es ein gewöhnlicher Statuswechsel.
          op: fromCategory === 'DONE' ? 'REOPENED' : 'UPDATED',
          changes: await this.statusChanges(manager, task.statusId, openStatusId),
          triggerDate: taskTriggerDate(task.latestEndAt),
        }),
      })
      await recomputeReadiness(wc, [taskId])
      // Was das Abhaken an Sendungen erledigt hat, wird wieder offen.
      if (fromCategory === 'DONE') await this.effects.onTaskReopened(ctx, wc, taskId)
      await this.settleParentWithin(ctx, wc, task.parentTaskId, { stepBecameDone: false })
    }
  }

  /**
   * Selbstabschluss (`docs/entwurf-mehrteilige-aufgaben.md`, 6.7) — der eine
   * Helfer für alle Wege, auf denen ein Schritt erledigt wird oder wieder offen
   * dasteht. In der Transaktion des Schritts; die Elternaufgabe ist gesperrt
   * (`lockTaskWithParent`).
   *
   * - Ist der letzte offene Schritt eines **Ablaufs** erledigt, schliesst sich
   *   die Elternaufgabe mit. Eine Checkliste nie, ebenso wenig eine
   *   Elternaufgabe, die selbst noch blockiert ist oder wartet: Die Sperre, die
   *   jemand am Schritt übergangen hat, gilt nicht für sie.
   * - Steht unter einer so geschlossenen Elternaufgabe wieder ein offener
   *   Schritt, öffnet sie sich. Von Hand geschlossene bleiben zu.
   *
   * Beides läuft über denselben Weg wie von Hand: Folgeaufgabe, Sendungen und
   * Auslöser für Regeln genau einmal. Löschen und Abbrechen eines Schritts
   * schliessen nichts.
   */
  async settleParentWithin(
    ctx: AuthContext,
    wc: WriteContext,
    parentId: string | null,
    {
      stepBecameDone,
      restored = false,
    }: {
      stepBecameDone: boolean
      /** Rückgängig: Der Abschluss gilt ab dem letzten Schritt von damals, nicht ab jetzt. */
      restored?: boolean
    },
  ): Promise<void> {
    if (parentId === null) return
    const [parent] = await wc.manager.query<
      Array<{
        category: StatusCategory
        completed_by_steps: boolean
        has_open_step: boolean
        is_flow: boolean
        is_blocked: boolean
        ready_at: Date | null
        last_step_at: Date | null
      }>
    >(
      `SELECT s.category, t.completed_by_steps, t.ready_at,
              (SELECT max(c.completed_at) FROM tasks c
                WHERE c.parent_task_id = t.id AND c.deleted_at IS NULL) AS last_step_at,
              ${hasOpenStepSql('t')} AS has_open_step,
              ${hasStepEdgeSql('t')} AS is_flow,
              ${hasOpenBlockerSql('t')} AS is_blocked
         FROM tasks t JOIN statuses s ON s.id = t.status_id
        WHERE t.id = $1 AND t.deleted_at IS NULL`,
      [parentId],
    )
    if (!parent) return

    if (parent.category === 'DONE' && parent.completed_by_steps && parent.has_open_step) {
      await this.reopenWithin(ctx, wc, parentId, { bySteps: true })
      return
    }
    if (
      stepBecameDone &&
      isOpen(parent.category) &&
      !parent.has_open_step &&
      parent.is_flow &&
      !parent.is_blocked &&
      !isWaiting(parent.ready_at, new Date())
    ) {
      await this.completeWithin(
        ctx,
        wc,
        parentId,
        {},
        { bySteps: true, completedAt: restored ? parent.last_step_at : null },
      )
    }
  }

  /**
   * Ein beim Abhaken entstandener Nachfolger wird wieder weggeraeumt, bevor die
   * Aufgabe wieder offen ist - aber nur, wenn ihn seither niemand angefasst hat.
   *
   * Sonst verschwaende Arbeit durch einen Klick, der bloss "doch noch nicht
   * fertig" bedeuten sollte: Wer am Nachfolger oder an einem seiner Schritte
   * schon etwas getan hat, bekommt 409, und nichts aendert sich.
   */
  private async takeBackSuccessor(
    ctx: AuthContext,
    wc: WriteContext,
    task: Task,
    /** `named`: Der 409 nennt die Aufgabe, denn geklickt wurde anderswo (Schritt, Sendung). */
    options: { named?: boolean } = {},
  ): Promise<void> {
    if (!task.seriesId) return
    const manager = wc.manager
    const series = await manager
      .getRepository(RecurrenceSeries)
      .findOne({ where: { id: task.seriesId } })
    if (!series) return
    const ausgang = await this.taskSeries.removeUntouchedSuccessor(manager, series, task.id)
    if (ausgang.blocked) {
      throw new ConflictException({
        message: options.named
          ? `Die Folgeaufgabe von «${task.title}» ist schon bearbeitet, verplant oder ` +
            'kommentiert. Schliesse sie ab oder lösche sie zuerst.'
          : 'Die Folgeaufgabe ist schon bearbeitet, verplant oder kommentiert. Schliesse sie ' +
            'ab oder lösche sie, bevor du diese Aufgabe wieder öffnest.',
        code: 'SUCCESSOR_IN_USE',
      })
    }
    const successor = ausgang.removed
    if (!successor) return
    // In den Papierkorb, nicht weg — und aus der Serie gelöst: holt
    // ihn jemand zurück, ist er eine gewöhnliche Aufgabe und keine
    // zweite offene Instanz neben der wieder geöffneten.
    await manager
      .getRepository(Task)
      .update({ id: successor.id }, { seriesId: null, seriesOccurrenceStart: null })
    await manager.getRepository(Task).softDelete({ id: successor.id })
    // Ihre Schritte gehen in derselben Transaktion mit, also mit demselben
    // Zeitpunkt: So holt der Papierkorb sie auch zusammen zurück.
    const steps = await manager
      .getRepository(Task)
      .find({ where: { parentTaskId: successor.id, deletedAt: IsNull() }, select: { id: true } })
    const stepIds = steps.map((step) => step.id)
    if (stepIds.length > 0) await manager.getRepository(Task).softDelete(stepIds)
    // Die wieder geöffnete Aufgabe bekommt ihren Platz zurück, den
    // der Nachfolger beim Abhaken übernommen hatte (roh, ohne `updated_at`).
    if (task.parentTaskId === null) {
      await manager.query(`UPDATE tasks SET sort_order = $2 WHERE id = $1`, [
        task.id,
        successor.sortOrder,
      ])
    }
    await this.changeFeed.record(ctx, wc, {
      entityType: 'TASK',
      entityId: successor.id,
      action: 'deleted',
      workspaceId: successor.workspaceId,
    })
    await bridgeDeleted({ feed: this.changeFeed, ctx, wc }, successor.id)
    await recomputeReadiness(wc, stepIds)
  }

  /**
   * Eine erledigte Instanz wird nachträglich «abgebrochen». Das öffnet nichts
   * wieder, die Serie läuft also mit der Folgeaufgabe weiter. Weil auch eine
   * abgebrochene Instanz als nicht erledigt zählt, tritt sie dafür aus.
   */
  private async leaveSeriesToSuccessor(manager: EntityManager, task: Task): Promise<void> {
    if (!task.seriesId) return
    const running = await manager.getRepository(Task).count({
      where: { seriesId: task.seriesId, completedAt: IsNull(), deletedAt: IsNull() },
    })
    if (running > 0) await this.taskSeries.detach(manager, task)
  }

  async remove(ctx: AuthContext, taskId: string): Promise<void> {
    const scope = await this.scopes.forUser(ctx)
    await this.loadWritable(scope, taskId)
    // Soft-Delete: Unteraufgaben wandern per Kaskade mit in den Papierkorb.
    // Eine Transaktion: sonst läge bei einem Abbruch die Elternaufgabe im
    // Papierkorb und ihre Unteraufgaben nicht.
    await this.changeFeed.inTransaction((wc) => this.removeWithin(ctx, wc, taskId))
  }

  /**
   * In den Papierkorb in einer bestehenden Transaktion (Diktat), Schritte mit.
   * Einen einzelnen Schritt überbrückt das (`task-bridges.ts`); geht die ganze
   * Aufgabe, bleiben die Kanten ihrer Schritte, wie sie sind.
   */
  async removeWithin(ctx: AuthContext, wc: WriteContext, taskId: string): Promise<void> {
    const scope = await this.scopes.forUser(ctx, wc.manager)
    await lockTaskWithParent(wc.manager, taskId)
    const task = await this.loadWritable(scope, taskId, wc.manager)
    {
      const repo = wc.manager.getRepository(Task)
      const steps = await wc.manager.query<Array<{ id: string }>>(
        `SELECT id FROM tasks WHERE parent_task_id = $1 AND deleted_at IS NULL
          ORDER BY id FOR UPDATE`,
        [taskId],
      )
      await repo.softDelete({ id: taskId })
      // Nur die noch lebenden: Ein früher gelöschter behält seinen Zeitpunkt,
      // daran erkennt das Wiederherstellen, was er schon überbrückt hat.
      if (steps.length > 0) await repo.softDelete(steps.map((step) => step.id))
      await this.changeFeed.record(ctx, wc, {
        entityType: 'TASK',
        entityId: taskId,
        action: 'deleted',
        workspaceId: task.workspaceId,
      })
      await bridgeDeleted({ feed: this.changeFeed, ctx, wc }, taskId)
      await recomputeReadiness(
        wc,
        steps.map((step) => step.id),
      )
    }
  }

  // ── Abhängigkeiten ─────────────────────────────────────────────────────────

  /**
   * «Wartet auf» setzen. Gibt es die Kante schon, setzt `waitMinutes` nur die
   * Wartezeit; eine überbrückte wird damit zur eigenen des Nutzers.
   */
  async addDependency(
    ctx: AuthContext,
    taskId: string,
    { blockedByTaskId, waitMinutes }: CreateDependencyRequest,
  ): Promise<TaskDto> {
    await this.changeFeed.inTransaction(async (wc) => {
      const db = wc.manager
      const scope = await this.scopes.forUser(ctx, db)
      // Zuerst die Graph-Sperre: Zwei gegenläufige Kanten bestünden sonst beide
      // die Prüfung auf Kreise.
      await lockTaskGraph(db, scope.workspaceId)
      const task = await this.loadWritable(scope, taskId, db)
      const blocker = await this.loadWritable(scope, blockedByTaskId, db)
      if (task.id === blocker.id) {
        throw new BadRequestException('Eine Aufgabe kann nicht von sich selbst abhängen.')
      }

      const repo = db.getRepository(TaskDependency)
      const existing = await repo.find({ where: { workspaceId: task.workspaceId } })
      const already = existing.find(
        (edge) => edge.taskId === taskId && edge.blockedByTaskId === blockedByTaskId,
      )
      if (already) {
        await this.setWait(ctx, wc, already, blocker.title, {
          // Ohne Angabe gilt, was schon wirkt.
          waitMinutes: waitMinutes === undefined ? already.waitMinutes : waitMinutes,
          claim: true,
        })
        return
      }

      /*
       * Zyklen werden BEIM ANLEGEN geprueft, nicht erst beim Speichern einer
       * Aufgabe: ein eingetragener Kreis macht jede beteiligte Aufgabe dauerhaft
       * unabschliessbar, weil sich die Beteiligten gegenseitig sperren. Kanten
       * gelöschter Aufgaben zählen mit, sie können zurückkommen.
       */
      const titles = await this.titlesOf(
        [
          ...new Set(existing.flatMap((edge) => [edge.taskId, edge.blockedByTaskId])),
          taskId,
          blockedByTaskId,
        ],
        db,
      )
      const cycle = detectDependencyCycle(
        existing.map((edge) => ({ taskId: edge.taskId, blockedByTaskId: edge.blockedByTaskId })),
        { taskId, blockedByTaskId },
        titles,
      )
      if (!cycle.ok) throw new ConflictException(cycle.reason)

      const wait = waitMinutes ?? null
      await repo.insert({
        workspaceId: task.workspaceId,
        taskId,
        blockedByTaskId,
        waitMinutes: wait,
        ownWaitMinutes: wait,
      })
      const changes: ActivityChange[] = [{ field: 'blockedBy', from: null, to: blocker.title }]
      if (wait !== null) changes.push({ field: 'waitMinutes', from: null, to: wait })
      await this.changeFeed.record(ctx, wc, {
        entityType: 'TASK',
        entityId: taskId,
        action: 'dependency_added',
        changes,
        workspaceId: task.workspaceId,
      })
      await recomputeReadiness(wc, [taskId])
    })
    return this.get(ctx, taskId)
  }

  /** Die Wartezeit nach einem Vorgänger setzen oder (`null`) aufheben. */
  async updateDependency(
    ctx: AuthContext,
    taskId: string,
    blockedByTaskId: string,
    waitMinutes: number | null,
  ): Promise<TaskDto> {
    await this.changeFeed.inTransaction(async (wc) => {
      const db = wc.manager
      const scope = await this.scopes.forUser(ctx, db)
      await lockTaskGraph(db, scope.workspaceId)
      await this.loadWritable(scope, taskId, db)
      const edge = await db
        .getRepository(TaskDependency)
        .findOne({ where: { taskId, blockedByTaskId } })
      const [blocker] = await db.query<Array<{ title: string }>>(
        `SELECT title FROM tasks WHERE id = $1 AND deleted_at IS NULL`,
        [edge?.blockedByTaskId ?? null],
      )
      if (!edge || !blocker) throw new NotFoundException('Diese Abhängigkeit gibt es nicht.')
      await this.setWait(ctx, wc, edge, blocker.title, { waitMinutes, claim: false })
    })
    return this.get(ctx, taskId)
  }

  /**
   * Die Hand des Nutzers an einer bestehenden Kante. Eine überbrückte gehört ihm
   * danach ganz: Ihre Stützen fallen, und das Zurückholen des gelöschten
   * Schritts nimmt sie nicht mehr weg. Dieselbe Wartezeit nochmals gespeichert
   * ändert nichts, ausser er setzt die Kante selbst (`claim`).
   */
  private async setWait(
    ctx: AuthContext,
    wc: WriteContext,
    edge: TaskDependency,
    blockerTitle: string,
    { waitMinutes: wait, claim }: { waitMinutes: number | null; claim: boolean },
  ): Promise<void> {
    if (wait === edge.waitMinutes && !(claim && !edge.isOwn)) return
    const db = wc.manager
    await db.getRepository(TaskDependencyBridge).delete({ dependencyId: edge.id })
    await db
      .getRepository(TaskDependency)
      .update({ id: edge.id }, { isOwn: true, waitMinutes: wait, ownWaitMinutes: wait })
    if (wait === edge.waitMinutes) return
    await this.changeFeed.record(ctx, wc, {
      entityType: 'TASK',
      entityId: edge.taskId,
      action: 'dependency_changed',
      changes: [
        { field: 'blockedBy', from: blockerTitle, to: blockerTitle },
        { field: 'waitMinutes', from: edge.waitMinutes, to: wait },
      ],
      workspaceId: edge.workspaceId,
    })
    await recomputeReadiness(wc, [edge.taskId])
  }

  async removeDependency(
    ctx: AuthContext,
    taskId: string,
    blockedByTaskId: string,
  ): Promise<TaskDto> {
    await this.changeFeed.inTransaction(async (wc) => {
      const scope = await this.scopes.forUser(ctx, wc.manager)
      await lockTaskGraph(wc.manager, scope.workspaceId)
      const task = await this.loadWritable(scope, taskId, wc.manager)
      // Eine überbrückte geht samt ihren Stützen (CASCADE) und entsteht nicht neu.
      await wc.manager.getRepository(TaskDependency).delete({ taskId, blockedByTaskId })
      await this.changeFeed.record(ctx, wc, {
        entityType: 'TASK',
        entityId: taskId,
        action: 'dependency_removed',
        workspaceId: task.workspaceId,
      })
      await recomputeReadiness(wc, [taskId])
    })
    return this.get(ctx, taskId)
  }

  // ── Intern: Melden ─────────────────────────────────────────────────────────

  /**
   * Eine neue Aufgabe meldet sich — beim Anlegen und als Serien-Nachfolger.
   *
   * Schritte aus einer Vorlage stehen im Verlauf, lösen aber keine Regeln aus:
   * Angewandt wurde eine Vorlage, und bis zu 30 Auslöser auf einmal zehrten das
   * Budget der Kaskade auf. Einzeln angelegte und diktierte melden sich wie
   * jede Aufgabe (`stepSignals`).
   */
  private async recordCreated(
    ctx: AuthContext,
    wc: WriteContext,
    task: Task,
    steps: readonly Task[],
    { stepSignals }: { stepSignals: boolean },
  ): Promise<void> {
    const record = (created: Task, withSignals: boolean) =>
      this.changeFeed.record(ctx, wc, {
        entityType: 'TASK',
        entityId: created.id,
        action: 'created',
        workspaceId: created.workspaceId,
        ...(withSignals
          ? {
              signals: buildSignals({
                entityType: 'TASK',
                entityId: created.id,
                op: 'CREATED',
                changes: [],
                triggerDate: taskTriggerDate(created.latestEndAt),
              }),
            }
          : {}),
      })
    await record(task, true)
    for (const step of steps) await record(step, stepSignals)
  }

  /** Die Kategorie eines Status — für das Pseudo-Feld `statusCategory` der Signale. */
  private async categoryOf(manager: EntityManager, statusId: string): Promise<StatusCategory> {
    const status = await manager.getRepository(Status).findOneByOrFail({ id: statusId })
    return status.category
  }

  /** Status und Kategorie als Änderungspaar, so wie `triggerMatches` sie liest. */
  private async statusChanges(
    manager: EntityManager,
    fromStatusId: string,
    toStatusId: string,
  ): Promise<TriggerChange[]> {
    if (fromStatusId === toStatusId) return []
    const [from, to] = await Promise.all([
      this.categoryOf(manager, fromStatusId),
      this.categoryOf(manager, toStatusId),
    ])
    const changes: TriggerChange[] = [{ field: 'statusId', from: fromStatusId, to: toStatusId }]
    if (from !== to) changes.push({ field: 'statusCategory', from, to })
    return changes
  }

  // ── Intern: Laden und Prüfen ───────────────────────────────────────────────

  private async loadWritable(
    scope: Scope,
    taskId: string,
    db: Db = this.dataSource,
  ): Promise<Task> {
    const task = await db
      .getRepository(Task)
      .findOne({ where: { id: taskId, deletedAt: IsNull() } })
    if (!task) throw new NotFoundException('Diese Aufgabe gibt es nicht.')
    scope.assertCanWrite(task.workspaceId)
    return task
  }

  /** Der Laden muss im Mandanten liegen und darf nicht im Papierkorb sein. */
  private async assertShopUsable(workspaceId: string, shopId: string, db: Db): Promise<void> {
    const rows = UUID_PATTERN.test(shopId)
      ? await db.query<Array<{ id: string }>>(
          `SELECT id FROM shops WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
          [shopId, workspaceId],
        )
      : []
    if (rows.length === 0) throw new NotFoundException('Diesen Ort gibt es nicht.')
  }

  /**
   * Die Deadline-Sperre eines Gangs (Folge 6): hängt die Aufgabe an einer
   * Sendung, für die sie erzeugt wurde, gibt deren Frist die Deadline vor.
   *
   * Verglichen wird **nach** `normalizeDates`: der Dialog schickt die Deadline
   * als Mittag des Tages, und derselbe Tag ist keine Änderung. Ein Mensch
   * erfährt mit 409, warum es nicht geht; eine Regel oder das System verliert
   * nur dieses Feld — die übrigen Felder ihrer Aktion gelten, und der Lauf
   * scheitert nicht an etwas, das der Regel-Autor nicht sehen konnte.
   */
  private async applyDeadlineLock(
    wc: WriteContext,
    taskId: string,
    dates: Partial<Task>,
  ): Promise<void> {
    if (dates.latestEndAt === undefined) return
    const lock = await this.effects.deadlineLockOf(wc.manager, taskId)
    if (!lock) return
    const wanted = dates.latestEndAt?.getTime() ?? null
    const locked = lock.latestEndAt?.getTime() ?? null
    if (wanted === locked) return

    if (wc.origin === 'USER') {
      const frist = lock.label.startsWith('aus ') ? lock.label.slice(4) : 'Frist'
      throw new ConflictException({
        message: `Die Deadline folgt der ${frist} der Sendung.`,
        code: 'DEADLINE_FROM_SHIPMENT',
      })
    }
    delete dates.latestEndAt
  }

  /**
   * Die möglichen Orte einer Anfrage, ohne Doppel. Neu verknüpfte Orte müssen
   * im Mandanten liegen und dürfen nicht im Papierkorb sein; schon verknüpfte
   * (`kept`) bleiben auch aus dem Papierkorb erlaubt — das Formular schickt sie
   * beim Speichern einfach mit (E12).
   */
  private async usablePlaceIds(
    workspaceId: string,
    requested: readonly string[],
    kept: readonly string[],
    db: Db,
  ): Promise<string[]> {
    const ids = [...new Set(requested)]
    if (ids.length > MAX_TASK_PLACES) {
      throw new BadRequestException(`Höchstens ${MAX_TASK_PLACES} Orte je Aufgabe.`)
    }
    const fresh = ids.filter((id) => !kept.includes(id))
    if (fresh.some((id) => !UUID_PATTERN.test(id))) {
      throw new NotFoundException('Diesen Ort gibt es nicht.')
    }
    if (fresh.length > 0) {
      const rows = await db.query<Array<{ id: string }>>(
        `SELECT id FROM shops
          WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND deleted_at IS NULL`,
        [fresh, workspaceId],
      )
      if (rows.length !== fresh.length) throw new NotFoundException('Diesen Ort gibt es nicht.')
    }
    return ids.sort()
  }

  /**
   * Der Frist-Versatz der Serie **nach** dieser Anfrage: `undefined`, wenn die
   * Aufgabe danach keine Serie hat; sonst `dueOffsetDays` (auch `null`).
   */
  private async seriesDueOffsetAfter(
    task: Task,
    request: UpdateTaskRequest,
    db: Db,
  ): Promise<number | null | undefined> {
    if (request.afterCompletion === null) return undefined
    if (request.afterCompletion) return request.afterCompletion.dueOffsetDays
    if (!task.seriesId) return undefined
    const rows = await db.query<Array<{ due: number | null }>>(
      `SELECT (prototype->>'dueOffsetDays')::int AS due FROM recurrence_series WHERE id = $1`,
      [task.seriesId],
    )
    return rows[0] ? rows[0].due : undefined
  }

  /** Liegt der Ort ausserhalb des Papierkorbs? */
  private async shopAlive(shopId: string, db: Db): Promise<boolean> {
    const rows = await db.query<Array<{ id: string }>>(
      `SELECT id FROM shops WHERE id = $1 AND deleted_at IS NULL`,
      [shopId],
    )
    return rows.length > 0
  }

  /** Namen von Orten, auch aus dem Papierkorb. */
  private async placeNames(db: Db, ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map()
    const rows = await db.query<Array<{ id: string; name: string }>>(
      `SELECT id, name FROM shops WHERE id = ANY($1::uuid[])`,
      [[...new Set(ids)]],
    )
    return new Map(rows.map((row) => [row.id, row.name]))
  }

  /**
   * Der Verlauf nennt Läden beim Namen: eine UUID sagte dort niemandem etwas.
   * Auch gelöschte Läden haben noch ihren Namen.
   */
  private async withShopNames(db: Db, changes: ActivityChange[]): Promise<ActivityChange[]> {
    const change = changes.find((entry) => entry.field === 'shopId')
    if (!change) return changes
    const ids = [change.from, change.to].filter((id): id is string => typeof id === 'string')
    const rows =
      ids.length > 0
        ? await db.query<Array<{ id: string; name: string }>>(
            `SELECT id, name FROM shops WHERE id = ANY($1::uuid[])`,
            [ids],
          )
        : []
    const names = new Map(rows.map((row) => [row.id, row.name]))
    const nameOf = (id: unknown): string | null =>
      typeof id === 'string' ? (names.get(id) ?? null) : null
    return changes.map((entry) =>
      entry === change
        ? { field: 'shopId', from: nameOf(entry.from), to: nameOf(entry.to) }
        : entry,
    )
  }

  /**
   * Genau eine Ebene: der Elternteil darf selbst keinen Elternteil haben.
   *
   * Dass Elternteil und Unteraufgabe im selben Mandanten liegen, sichert
   * `loadWritable` — ein fremder Elternteil ist dort schlicht nicht zu finden.
   */
  private async assertParentUsable(
    scope: Scope,
    parentTaskId: string,
    childId?: string,
    db: Db = this.dataSource,
  ): Promise<void> {
    if (parentTaskId === childId) {
      throw new BadRequestException('Eine Aufgabe kann nicht ihr eigener Schritt sein.')
    }

    const parent = await this.loadWritable(scope, parentTaskId, db)
    if (parent.parentTaskId !== null) throw onlyOneLevel()
    if (childId) {
      const hasChildren = await db
        .getRepository(Task)
        .count({ where: { parentTaskId: childId, deletedAt: IsNull() } })
      if (hasChildren > 0) {
        throw new ConflictException(
          'Diese Aufgabe hat selbst Schritte und kann deshalb keiner werden.',
        )
      }
    }
  }

  /**
   * Die Status des Mandanten.
   *
   * Es gibt genau ein Status-Set je Mandant (das Standard-Set), und es gilt
   * für alle Aufgaben darin.
   */
  private workspaceStatuses(workspaceId: string, db: Db = this.dataSource) {
    return db
      .getRepository(Status)
      .createQueryBuilder('s')
      .innerJoin(StatusSet, 'ss', 'ss.id = s.statusSetId')
      .where('ss.workspaceId = :workspaceId', { workspaceId })
      .andWhere('ss.isDefault = true')
      .andWhere('ss.deletedAt IS NULL')
  }

  private async assertStatusInWorkspace(
    workspaceId: string,
    statusId: string,
    db: Db = this.dataSource,
  ): Promise<Status> {
    const status = await this.workspaceStatuses(workspaceId, db)
      .andWhere('s.id = :statusId', { statusId })
      .getOne()
    if (!status) {
      throw new BadRequestException('Diesen Status gibt es in diesem Mandanten nicht.')
    }
    return status
  }

  private async firstStatusId(
    workspaceId: string,
    category: StatusCategory,
    db: Db = this.dataSource,
  ): Promise<string> {
    const statuses = toStatusRefs(await this.workspaceStatuses(workspaceId, db).getMany())
    const status = firstStatusOfCategory(statuses, category)
    if (!status) {
      // Kann nicht passieren: ein Status-Set braucht per Pruefung OPEN und DONE.
      throw new Error(`Status-Set von Mandant ${workspaceId} hat keinen ${category}-Status.`)
    }
    return status.id
  }

  /** Prüft die Statussperre aus den Abhängigkeiten: offene Vorgänger, dann die Wartezeit. */
  private async assertTransitionAllowed(
    task: Task,
    targetCategory: StatusCategory,
    override: boolean | undefined,
    db: EntityManager,
  ): Promise<void> {
    // Über die Verbindung der Transaktion: eine Regel, die erst den Blocker
    // erledigt und dann die blockierte Aufgabe weiterschiebt, muss ihre
    // eigene erste Aktion sehen.
    const blockers = await this.blockersOf([task.id], db)
    const verdict = canTransitionStatus({
      targetCategory,
      blockers: blockers.get(task.id) ?? [],
      override,
    })
    if (!verdict.allowed) {
      throw new ConflictException({
        message: verdict.reason,
        code: 'BLOCKED_BY_DEPENDENCY',
        blockers: verdict.blockers,
      })
    }

    // Danach die Wartezeit: Ist noch ein Vorgänger offen, hat sie nicht begonnen.
    if (targetCategory !== 'DONE' || override) return
    if ((await this.categoryOf(db, task.statusId)) === 'DONE') return
    const now = new Date()
    if (task.readyAt && isWaiting(task.readyAt, now)) {
      throw new ConflictException({
        message: `Erst ab ${describeReadyAt(task.readyAt, now)} bereit.`,
        code: 'WAITING_UNTIL',
        readyAt: task.readyAt.toISOString(),
      })
    }
  }

  private async blockersOf(
    taskIds: string[],
    db: Db = this.dataSource,
  ): Promise<Map<string, BlockerRef[]>> {
    if (taskIds.length === 0) return new Map()
    const rows = await db.query<
      Array<{ task_id: string; id: string; title: string; category: StatusCategory }>
    >(
      `SELECT d.task_id, b.id, b.title, s.category
         FROM task_dependencies d
         JOIN tasks b ON b.id = d.blocked_by_task_id AND b.deleted_at IS NULL
         JOIN statuses s ON s.id = b.status_id
        WHERE d.task_id = ANY($1::uuid[])`,
      [taskIds],
    )

    const map = new Map<string, BlockerRef[]>()
    for (const row of rows) {
      const entry = { taskId: row.id, title: row.title, category: row.category }
      const list = map.get(row.task_id)
      if (list) list.push(entry)
      else map.set(row.task_id, [entry])
    }
    return map
  }

  private async openSubtaskIds(taskId: string, db: Db = this.dataSource): Promise<string[]> {
    const rows = await db.query<Array<{ id: string }>>(
      `SELECT c.id FROM tasks c
         JOIN statuses s ON s.id = c.status_id
        WHERE c.parent_task_id = $1 AND c.deleted_at IS NULL
          AND s.category NOT IN ('DONE', 'CANCELLED')`,
      [taskId],
    )
    return rows.map((row) => row.id)
  }

  private async titlesOf(taskIds: string[], db: Db): Promise<Map<string, string>> {
    if (taskIds.length === 0) return new Map()
    const rows = await db.query<Array<{ id: string; title: string }>>(
      `SELECT id, title FROM tasks WHERE id = ANY($1::uuid[])`,
      [taskIds],
    )
    return new Map(rows.map((row) => [row.id, row.title]))
  }

  // ── Intern: Daten aufbereiten ──────────────────────────────────────────────

  /**
   * Ergänzt Tags, Orte, Blocker, Blockierte und den Stand der Abläufe mit einer
   * festen Zahl von Abfragen — unabhängig davon, wie viele Aufgaben die Seite
   * enthält.
   */
  private async decorate(rows: TaskRow[]): Promise<TaskDto[]> {
    if (rows.length === 0) return []
    const ids = rows.map((row) => row.id)
    const now = new Date()

    const [tagIds, places, stepFlow, edges] = await Promise.all([
      this.tags.tagIdsFor('TASK', ids),
      loadTaskPlaces(this.dataSource, ids),
      this.stepFlowsOf(
        rows.filter((row) => Number(row.subtask_count) > 0).map((row) => row.id),
        now,
      ),
      this.dataSource.query<
        Array<{
          task_id: string
          blocked_by_task_id: string
          task_title: string
          task_category: StatusCategory
          blocker_title: string
          blocker_category: StatusCategory
          wait_minutes: number | null
        }>
      >(
        `SELECT d.task_id, d.blocked_by_task_id, d.wait_minutes,
                t.title AS task_title, ts.category AS task_category,
                b.title AS blocker_title, bs.category AS blocker_category
           FROM task_dependencies d
           JOIN tasks t ON t.id = d.task_id AND t.deleted_at IS NULL
           JOIN statuses ts ON ts.id = t.status_id
           JOIN tasks b ON b.id = d.blocked_by_task_id AND b.deleted_at IS NULL
           JOIN statuses bs ON bs.id = b.status_id
          WHERE d.task_id = ANY($1::uuid[]) OR d.blocked_by_task_id = ANY($1::uuid[])`,
        [ids],
      ),
    ])

    const relations: TaskRelations = {
      tagIds,
      places,
      blockedBy: new Map(),
      blocks: new Map(),
      stepFlow,
    }

    for (const edge of edges) {
      push(relations.blockedBy, edge.task_id, {
        id: edge.blocked_by_task_id,
        title: edge.blocker_title,
        statusCategory: edge.blocker_category,
        waitMinutes: edge.wait_minutes,
      })
      push(relations.blocks, edge.blocked_by_task_id, {
        id: edge.task_id,
        title: edge.task_title,
        statusCategory: edge.task_category,
      })
    }

    return rows.map((row) => toTaskDto(row, relations, now))
  }

  /** Der Stand der Abläufe unter diesen Elternaufgaben, in zwei Abfragen. */
  private async stepFlowsOf(parentIds: string[], now: Date): Promise<Map<string, StepFlowDto>> {
    const flows = new Map<string, StepFlowDto>()
    if (parentIds.length === 0) return flows
    const rows = await this.dataSource.query<
      Array<{
        id: string
        parent_task_id: string
        title: string
        category: StatusCategory
        ready_at: Date | null
      }>
    >(
      `SELECT c.id, c.parent_task_id, c.title, c.ready_at, cs.category
         FROM tasks c JOIN statuses cs ON cs.id = c.status_id
        WHERE c.parent_task_id = ANY($1::uuid[]) AND c.deleted_at IS NULL
        ORDER BY c.sort_order, c.id`,
      [parentIds],
    )
    const blockers = await this.blockersOf(rows.map((row) => row.id))
    const stepsByParent = new Map<string, StepInput[]>()
    for (const row of rows) {
      push(stepsByParent, row.parent_task_id, {
        id: row.id,
        title: row.title,
        statusCategory: row.category,
        readyAt: isoOrNull(row.ready_at),
        blockedBy: (blockers.get(row.id) ?? []).map((blocker) => ({
          id: blocker.taskId,
          title: blocker.title,
          statusCategory: blocker.category,
        })),
      })
    }
    for (const [parentId, steps] of stepsByParent) {
      const flow = stepFlowOf(steps, now)
      if (flow) flows.set(parentId, flow)
    }
    return flows
  }

  private normalizeDates(
    request: Pick<
      UpdateTaskRequest,
      'earliestStartAt' | 'latestStartAt' | 'latestEndAt' | 'estimatedDurationMinutes'
    >,
  ): Partial<Task> {
    const patch: Partial<Task> = {}

    /*
     * Die vier Datumsfelder sind Randbedingungen, keine Zeitpunkte — deshalb
     * auf Tagesgrenzen normalisiert. `latestEndAt` wird zur EXKLUSIVEN Grenze
     * (Folgetag 00:00 Ortszeit): mit 23:59:59 laufen Vergleiche an
     * Zeitumstellungstagen um genau eine Sekunde daneben.
     */
    if (request.earliestStartAt !== undefined) {
      patch.earliestStartAt = request.earliestStartAt
        ? normalizeTaskDate(new Date(request.earliestStartAt), 'inclusive', APP_TIMEZONE)
        : null
    }
    if (request.latestStartAt !== undefined) {
      patch.latestStartAt = request.latestStartAt
        ? normalizeTaskDate(new Date(request.latestStartAt), 'inclusive', APP_TIMEZONE)
        : null
    }
    if (request.latestEndAt !== undefined) {
      patch.latestEndAt = request.latestEndAt
        ? normalizeTaskDate(new Date(request.latestEndAt), 'exclusive-end', APP_TIMEZONE)
        : null
    }
    if (request.estimatedDurationMinutes !== undefined) {
      patch.estimatedDurationMinutes = request.estimatedDurationMinutes
    }
    return patch
  }

  private currentDates(task: Task) {
    return {
      earliestStartAt: task.earliestStartAt,
      latestStartAt: task.latestStartAt,
      latestEndAt: task.latestEndAt,
      estimatedDurationMinutes: task.estimatedDurationMinutes,
    }
  }

  private assertDatesValid(fields: Partial<Task>): void {
    const violations = validateTaskDates({
      earliestStartAt: fields.earliestStartAt ?? null,
      latestStartAt: fields.latestStartAt ?? null,
      latestEndAt: fields.latestEndAt ?? null,
      estimatedDurationMinutes: fields.estimatedDurationMinutes ?? null,
    })
    if (violations.length > 0) {
      throw new BadRequestException({
        message: violations.map((violation) => violation.message).join(' '),
        errors: violations.map((violation) => ({
          path: violation.field,
          code: violation.code,
          message: violation.message,
        })),
      })
    }
  }

  /** Was die Anfrage über den Platz sagt — `null`, wenn sie nichts sagt. */
  private placementOf(request: UpdateTaskRequest): TaskPlacement | null {
    const after = request.sortAfterTaskId
    const before = request.sortBeforeTaskId
    if (after !== undefined && before !== undefined) {
      throw new BadRequestException(
        'Entweder «hinter» oder «vor» einer Aufgabe einordnen, nicht beides.',
      )
    }
    if (after !== undefined) return { after }
    if (before !== undefined) return { before }
    return null
  }

  /**
   * Ein Platz in der Geschwistergruppe (`placeTask`). Liegt die Zielaufgabe
   * nicht in derselben Gruppe, ist das ein 404 wie bei jeder fehlenden Aufgabe.
   */
  private async placeOrThrow(db: Db, group: TaskGroup, placement: TaskPlacement): Promise<number> {
    try {
      return (await placeTask(db, group, placement)).sortOrder
    } catch (error) {
      if (error instanceof SortTargetNotFoundError) {
        throw new NotFoundException('Die Zielaufgabe gibt es in dieser Liste nicht.')
      }
      throw error
    }
  }

  // ── Intern: Filter ─────────────────────────────────────────────────────────

  private buildFilter(scope: Scope, filter: TaskFilter): { where: string; params: unknown[] } {
    const params: unknown[] = []
    const clauses: string[] = ['t.deleted_at IS NULL']

    const add = (value: unknown): string => {
      params.push(value)
      return `$${params.length}`
    }

    // Sichtbarkeit: genau der eigene Mandant.
    clauses.push(`t.workspace_id = ${add(scope.workspaceId)}`)

    if (filter.statusIds?.length) {
      clauses.push(`t.status_id = ANY(${add(filter.statusIds)}::uuid[])`)
    }
    if (filter.statusCategories?.length) {
      clauses.push(`s.category = ANY(${add(filter.statusCategories)}::text[])`)
    }
    if (filter.assigneeUserIds?.length) {
      clauses.push(`t.assignee_user_id = ANY(${add(filter.assigneeUserIds)}::uuid[])`)
    }
    if (filter.tagIds?.length) {
      // Alle angegebenen Tags muessen gesetzt sein (UND, nicht ODER).
      clauses.push(
        `(SELECT count(DISTINCT tg.tag_id) FROM taggables tg
           WHERE tg.entity_type = 'TASK' AND tg.entity_id = t.id
             AND tg.tag_id = ANY(${add(filter.tagIds)}::uuid[])) = ${add(filter.tagIds.length)}`,
      )
    }
    if (filter.dueFrom) clauses.push(`t.latest_end_at >= ${add(new Date(filter.dueFrom))}`)
    if (filter.dueTo) clauses.push(`t.latest_end_at <= ${add(new Date(filter.dueTo))}`)
    if (filter.onlyOverdue) {
      clauses.push(`t.latest_end_at <= now() AND t.completed_at IS NULL`)
    }
    if (filter.forPlanning) {
      // Ein Ablauf mit offenen Schritten wird über seine bereiten Schritte
      // geplant; Checklisten und fertige Abläufe wie bisher als Ganzes.
      clauses.push(
        `((t.parent_task_id IS NULL AND NOT (${hasStepEdgeSql('t')} AND ${hasOpenStepSql('t')}))
          OR (par.deleted_at IS NULL AND pars.category NOT IN ('DONE', 'CANCELLED')
              AND s.category NOT IN ('DONE', 'CANCELLED')
              AND ${hasStepEdgeSql('par')} AND NOT ${hasOpenBlockerSql('t')}
              AND NOT ${isWaitingSql('t')}))`,
      )
    } else if (filter.topLevelOnly) clauses.push(`t.parent_task_id IS NULL`)
    const placeId = filter.placeId
    if (placeId !== undefined) {
      // Möglicher Ort oder Gang-Ort. Der Gang-Ort über den Join: ein Ort im
      // Papierkorb hat keine Gänge mehr (wie im DTO, wo `shopId` dann `null`
      // ist). Keine UUID: schlicht kein Treffer.
      if (UUID_PATTERN.test(placeId)) {
        const id = add(placeId)
        clauses.push(
          `(sh.id = ${id} OR EXISTS (SELECT 1 FROM task_places fp
                                     WHERE fp.task_id = t.id AND fp.shop_id = ${id}))`,
        )
      } else {
        clauses.push('false')
      }
    }
    if (filter.onlyUndated) {
      // Ohne jedes Datum, das sie in einen Kalender einordnen könnte. Die
      // geschätzte Dauer zählt nicht: sie sagt nichts über das Wann.
      clauses.push(
        `t.earliest_start_at IS NULL AND t.latest_start_at IS NULL AND t.latest_end_at IS NULL`,
      )
    }

    // Erledigte sind standardmaessig ausgeblendet.
    if (!filter.includeCompleted) clauses.push(`s.category NOT IN ('DONE', 'CANCELLED')`)

    if (filter.query) {
      /*
       * Volltext ueber Titel/Beschreibung der Aufgabe ODER ihre Kommentare.
       * Getrennte tsvector-Spalten statt einer aggregierten Suchtabelle: die
       * Aggregation waere bei jedem Kommentar ein Schreib-Hotspot.
       *
       * Dazu ein Teilwort-Treffer im Titel: Der Volltext kennt nur ganze
       * (gestammte) Woerter, «zzprobe» faende «Zzprobeladen» sonst nicht.
       */
      const q = add(filter.query)
      const like = add(containsPattern(filter.query))
      clauses.push(
        `(t.search_tsv @@ websearch_to_tsquery('german_unaccent', ${q})
          OR lower(t.title) LIKE ${like}
          OR lower(sh.name) LIKE ${like}
          OR EXISTS (SELECT 1 FROM task_places qp JOIN shops qs ON qs.id = qp.shop_id
                      WHERE qp.task_id = t.id AND lower(qs.name) LIKE ${like})
          OR EXISTS (SELECT 1 FROM comments cm
                      WHERE cm.entity_type = 'TASK' AND cm.entity_id = t.id
                        AND cm.deleted_at IS NULL
                        AND cm.search_tsv @@ websearch_to_tsquery('german_unaccent', ${q})))`,
      )
    }

    return { where: clauses.join(' AND '), params }
  }

  private buildOrder(filter: TaskFilter): string {
    const direction = filter.direction === 'desc' ? 'DESC' : 'ASC'
    switch (filter.sort) {
      case 'dueDate':
        // «Zu planen»: Ein Schritt ohne eigene Frist steht bei der seiner Aufgabe.
        if (filter.forPlanning) {
          return `ORDER BY COALESCE(t.latest_end_at, par.latest_end_at) ${direction} NULLS LAST,
            COALESCE(par.sort_order, t.sort_order) ASC, t.sort_order ASC, t.id ASC`
        }
        // NULLS LAST: Aufgaben ohne Deadline gehoeren ans Ende, nicht an den Anfang.
        return `ORDER BY t.latest_end_at ${direction} NULLS LAST, t.sort_order ASC, t.id ASC`
      case 'title':
        return `ORDER BY lower(t.title) ${direction}, t.sort_order ASC, t.id ASC`
      case 'createdAt':
        return `ORDER BY t.created_at ${direction}, t.id ASC`
      case 'updatedAt':
        return `ORDER BY t.updated_at ${direction}, t.id ASC`
      default:
        return `ORDER BY t.sort_order ${direction}, t.id ${direction}`
    }
  }
}

/** 400: ein Gang hat genau einen Ort (Entwurf Orte, E3). */
function tripHasOnePlace(): BadRequestException {
  return new BadRequestException(
    'Ein Einkaufsgang hat genau einen Ort. «Kein Gang mehr» löst ihn, dann sind mehrere möglich.',
  )
}

/** 409: Ein Schritt hat selbst keine Schritte. */
function onlyOneLevel(): ConflictException {
  return new ConflictException('Schritte sind nur eine Ebene tief möglich.')
}

/** Dieselben Ids, Reihenfolge egal. */
function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const set = new Set(a)
  return b.every((id) => set.has(id))
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/** Lesezugang: die Datenquelle oder der Manager einer laufenden Transaktion. */
type Db = Pick<EntityManager, 'getRepository' | 'query'>

/** `trigger_date` einer Aufgabe: der Tag der Deadline, nicht die exklusive Grenze dahinter. */
function taskTriggerDate(latestEndAt: Date | null | undefined): string | null {
  return isoOrNull(deadlineDayStart(latestEndAt ?? null, APP_TIMEZONE))
}

function isoOrNull(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null
}
