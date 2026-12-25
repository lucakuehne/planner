import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import {
  stepsToTemplate,
  stepTemplatePayloadSchema,
  TEMPLATE_MAX_STEPS,
  templatePayloadSchemaFor,
  type CreateTemplateRequest,
  type EventDto,
  type StepTemplatePayload,
  type TaskDto,
  type TemplateDto,
  type TemplateFilter,
  type TemplateFromEntityRequest,
  type UpdateTemplateRequest,
} from '@planner/shared'
import { DataSource, In, IsNull, type EntityManager } from 'typeorm'
import type { ActivityChange } from '../activity/activity-log.entity'
import { ActivityService } from '../activity/activity.service'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { EventsService } from '../events/events.service'
import { Tag } from '../tags/tag.entity'
import { lockTaskGraph } from '../tasks/task-lock'
import { TasksService } from '../tasks/tasks.service'
import { TemplateItem } from './template-item.entity'
import { Template } from './template.entity'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type EntityType = 'TASK' | 'EVENT'
type Payload = Record<string, unknown>

interface TemplateRow {
  id: string
  entity_type: EntityType
  name: string
  description: string | null
  used_by_rule_count: string
  created_at: Date
  updated_at: Date
}

/**
 * Vorlagen: halb ausgefüllte Formulare für ein Objekt, bei Aufgaben samt ihren
 * Schritten. Angewandt werden diese in `tasks/template-steps.ts`.
 *
 * Eine Vorlage gehört dem Mandanten, in dem sie angelegt wird, und gilt dort
 * überall.
 *
 * Gelöscht wird weich (`deleted_at`). Regelaktionen zeigen auf Vorlagen; ein
 * hartes Löschen scheiterte dort am `RESTRICT`.
 */
@Injectable()
export class TemplatesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly activity: ActivityService,
    private readonly tasks: TasksService,
    private readonly events: EventsService,
  ) {}

  async list(ctx: AuthContext, filter: TemplateFilter): Promise<TemplateDto[]> {
    const scope = await this.scopes.forUser(ctx)
    const params: unknown[] = [scope.workspaceId]
    const where = ['t.workspace_id = $1', 't.deleted_at IS NULL']

    if (filter.entityType) {
      params.push(filter.entityType)
      where.push(`t.entity_type = $${params.length}`)
    }

    const rows = await this.dataSource.query<TemplateRow[]>(
      `${TEMPLATE_SELECT} WHERE ${where.join(' AND ')}
        ORDER BY t.sort_order, lower(t.name), t.id`,
      params,
    )
    return this.toDtos(rows)
  }

  async get(ctx: AuthContext, templateId: string): Promise<TemplateDto> {
    const scope = await this.scopes.forUser(ctx)
    return this.loadDto(scope, templateId)
  }

  async create(ctx: AuthContext, request: CreateTemplateRequest): Promise<TemplateDto> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)
    const payload = await this.checkPayload(scope, request.payload)

    const id = await this.namingConflicts(scope, request.entityType, request.name, () =>
      this.dataSource.transaction(async (manager) => {
        const template = await this.insert(manager, scope, ctx, {
          entityType: request.entityType,
          name: request.name,
          description: request.description ?? null,
          payload,
          steps: [],
        })
        await this.activity.record(
          ctx,
          { entityType: 'TEMPLATE', entityId: template.id, action: 'created' },
          manager,
        )
        return template.id
      }),
    )
    return this.loadDto(scope, id)
  }

  /**
   * Macht aus einer bestehenden Aufgabe oder einem Termin eine Vorlage.
   *
   * Gelesen wird über die Fachdienste, damit dieselbe Sichtprüfung gilt wie
   * beim Öffnen des Objekts. Übernommen wird nur, was eine Vorlage tragen
   * darf — die Nutzlast-Schemata entscheiden das, nicht diese Methode. Von den
   * Abhängigkeiten der Schritte bleibt «nach vorherigem» (`stepsToTemplate`);
   * was dabei wegfällt, nennt die Oberfläche vor dem Speichern.
   *
   * Eine Aufgabe oberster Ebene merkt sich die Vorlage: Ihre nächste
   * Wiederholung nimmt die Schritte von dort.
   */
  async fromEntity(ctx: AuthContext, request: TemplateFromEntityRequest): Promise<TemplateDto> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)
    // Eine Aufgabe hat nur UUIDs; ein Termin auch den Instanzschlüssel einer Serie.
    if (request.entityType === 'TASK' && !UUID.test(request.entityId)) {
      throw new NotFoundException('Diese Aufgabe gibt es nicht.')
    }
    const task = request.entityType === 'TASK' ? await this.tasks.get(ctx, request.entityId) : null
    const steps = task && task.subtaskCount > 0 ? await this.stepsOf(ctx, task.id) : []
    const raw = task
      ? taskToPayload(task)
      : eventToPayload(await this.events.get(ctx, request.entityId))

    const result = templatePayloadSchemaFor(request.entityType).safeParse(raw)
    if (!result.success) {
      throw new BadRequestException('Aus diesem Objekt lässt sich keine Vorlage machen.')
    }
    const parsed = withoutDefaults(result.data as Payload)
    // Nur Tags des eigenen Mandanten: eine Vorlage mit fremden Tag-Ids
    // scheiterte bei jedem Anwenden.
    const payload = await this.ownTagsOnly(scope, parsed)

    const source = {
      field: 'source',
      from: null,
      to: `${request.entityType}:${request.entityId}`,
    }
    const id = await this.namingConflicts(scope, request.entityType, request.name, () =>
      this.dataSource.transaction(async (manager) => {
        // Zuerst der Graph, dann die Vorlage (`task-lock.ts`).
        if (task) await lockTaskGraph(manager, scope.workspaceId)
        let templateId = request.replaceTemplateId
        if (templateId === undefined) {
          const template = await this.insert(manager, scope, ctx, {
            entityType: request.entityType,
            name: request.name,
            description: null,
            payload,
            steps,
          })
          templateId = template.id
          await this.activity.record(
            ctx,
            { entityType: 'TEMPLATE', entityId: templateId, action: 'created', changes: [source] },
            manager,
          )
        } else {
          const changes = await this.replace(manager, scope, templateId, {
            entityType: request.entityType,
            name: request.name,
            payload,
            steps,
          })
          await this.activity.record(
            ctx,
            {
              entityType: 'TEMPLATE',
              entityId: templateId,
              action: 'updated',
              changes: [source, ...changes],
            },
            manager,
          )
        }
        if (task && task.parentTaskId === null) await rememberOrigin(manager, task.id, templateId)
        return templateId
      }),
    )
    return this.loadDto(scope, id)
  }

  /** Ändert Kopf und Wurzel. Die Schritte bleiben stehen; die ersetzt nur `fromEntity`. */
  async update(
    ctx: AuthContext,
    templateId: string,
    request: UpdateTemplateRequest,
  ): Promise<TemplateDto> {
    const scope = await this.scopes.forUser(ctx)
    const template = await this.load(scope, templateId)
    scope.assertCanWrite(template.workspaceId)
    const item = await this.dataSource
      .getRepository(TemplateItem)
      .findOneOrFail({ where: { templateId, position: 0 } })

    let payload: Payload | null = null
    if (request.payload !== undefined) {
      const parsed = templatePayloadSchemaFor(template.entityType).safeParse(request.payload)
      if (!parsed.success) {
        throw new BadRequestException({
          message: 'Die Werte der Vorlage passen nicht zu dieser Objektart.',
          errors: parsed.error.issues.map((issue) => ({
            path: ['payload', ...issue.path.map(String)].join('.'),
            code: issue.code,
            message: issue.message,
          })),
        })
      }
      payload = await this.checkPayload(scope, parsed.data as Payload)
    }

    const before = {
      name: template.name,
      description: template.description,
    }
    const after = {
      name: request.name ?? template.name,
      description: request.description !== undefined ? request.description : template.description,
    }

    await this.namingConflicts(scope, template.entityType, after.name, () =>
      this.dataSource.transaction(async (manager) => {
        await manager.getRepository(Template).update({ id: templateId }, after)

        const changes = ActivityService.diff(before, after, ['name', 'description'])
        if (payload !== null && JSON.stringify(payload) !== JSON.stringify(item.payload)) {
          await manager.getRepository(TemplateItem).update({ id: item.id }, { payload })
          changes.push({ field: 'payload', from: item.payload, to: payload })
        }
        if (changes.length > 0) {
          await this.activity.record(
            ctx,
            { entityType: 'TEMPLATE', entityId: templateId, action: 'updated', changes },
            manager,
          )
        }
      }),
    )
    return this.loadDto(scope, templateId)
  }

  /**
   * Löscht weich — aber nicht, solange eine Regel die Vorlage benutzt.
   *
   * Die Regel liefe sonst mit einer Vorlage, die es für niemanden mehr gibt,
   * und legte beim nächsten Auslösen Objekte aus Werten an, die man nirgends
   * mehr sehen kann. Die Meldung nennt die Regel, damit man weiss, wo man
   * sie zuerst austauscht.
   *
   * Aufgaben daraus behalten ihre Schritte und vergessen die Herkunft: Ihre
   * nächste Wiederholung kommt ohne Schritte. Roh geschrieben, denn an der
   * Aufgabe hat niemand etwas geändert.
   */
  async remove(ctx: AuthContext, templateId: string): Promise<void> {
    const scope = await this.scopes.forUser(ctx)
    const template = await this.load(scope, templateId)
    scope.assertCanWrite(template.workspaceId)

    await this.dataSource.transaction(async (manager) => {
      await lockTaskGraph(manager, scope.workspaceId)
      const users = await rulesUsing(manager, templateId)
      if (users.length > 0) {
        const names = users.map((name) => `„${name}“`).join(', ')
        throw new ConflictException(
          users.length === 1
            ? `Die Regel ${names} benutzt diese Vorlage. Entferne sie dort zuerst.`
            : `Die Regeln ${names} benutzen diese Vorlage. Entferne sie dort zuerst.`,
        )
      }
      await manager.getRepository(Template).softDelete({ id: templateId })
      await manager.query(
        `UPDATE tasks SET template_id = NULL WHERE template_id = $1 AND workspace_id = $2`,
        [templateId, scope.workspaceId],
      )
      await this.activity.record(
        ctx,
        { entityType: 'TEMPLATE', entityId: templateId, action: 'deleted' },
        manager,
      )
    })
  }

  // ── Intern ─────────────────────────────────────────────────────────────────

  private async insert(
    manager: EntityManager,
    scope: Scope,
    ctx: AuthContext,
    values: {
      entityType: EntityType
      name: string
      description: string | null
      payload: Payload
      steps: readonly StepTemplatePayload[]
    },
  ): Promise<Template> {
    const templates = manager.getRepository(Template)
    const template = await templates.save(
      templates.create({
        workspaceId: scope.workspaceId,
        entityType: values.entityType,
        name: values.name,
        description: values.description,
        createdByUserId: ctx.userId,
      }),
    )

    const items = manager.getRepository(TemplateItem)
    const root = await items.save(
      items.create({
        workspaceId: scope.workspaceId,
        templateId: template.id,
        position: 0,
        entityType: values.entityType,
        payload: values.payload,
        parentItemId: null,
      }),
    )
    await this.insertSteps(manager, root, values.steps)
    return template
  }

  /**
   * Überschreibt Name, Wurzel und Schritte einer Vorlage. Die Id bleibt, damit
   * Regeln und Aufgaben weiter auf sie zeigen, die Beschreibung ebenso: Die
   * kennt die Aufgabe nicht.
   */
  private async replace(
    manager: EntityManager,
    scope: Scope,
    templateId: string,
    values: {
      entityType: EntityType
      name: string
      payload: Payload
      steps: readonly StepTemplatePayload[]
    },
  ): Promise<ActivityChange[]> {
    const template = UUID.test(templateId)
      ? await manager.getRepository(Template).findOne({
          where: {
            id: templateId,
            workspaceId: scope.workspaceId,
            entityType: values.entityType,
            deletedAt: IsNull(),
          },
          lock: { mode: 'pessimistic_write' },
        })
      : null
    if (!template) throw new NotFoundException('Diese Vorlage gibt es nicht.')

    if (values.steps.length > 0) {
      const [rule] = await rulesUsing(manager, templateId, { asStep: true })
      if (rule !== undefined) {
        throw new ConflictException(
          `Die Regel „${rule}“ legt aus dieser Vorlage einen Schritt an. Ändere sie dort zuerst.`,
        )
      }
    }

    const items = manager.getRepository(TemplateItem)
    const before = await items.find({ where: { templateId }, order: { position: 'ASC' } })
    const root = before.find((item) => item.parentItemId === null)
    if (!root) throw new Error(`Vorlage ${templateId} hat keine Wurzel.`)
    await items.delete({ templateId, parentItemId: root.id })
    await items.update({ id: root.id }, { payload: values.payload })
    await this.insertSteps(manager, root, values.steps)
    await manager.getRepository(Template).update({ id: templateId }, { name: values.name })

    const changes = ActivityService.diff({ name: template.name }, { name: values.name }, ['name'])
    if (JSON.stringify(values.payload) !== JSON.stringify(root.payload)) {
      changes.push({ field: 'payload', from: root.payload, to: values.payload })
    }
    if (before.length > 1 || values.steps.length > 0) {
      changes.push({ field: 'steps', from: before.length - 1, to: values.steps.length })
    }
    return changes
  }

  private async insertSteps(
    manager: EntityManager,
    root: TemplateItem,
    steps: readonly StepTemplatePayload[],
  ): Promise<void> {
    if (steps.length === 0) return
    await manager.getRepository(TemplateItem).insert(
      steps.map((payload, index) => ({
        workspaceId: root.workspaceId,
        templateId: root.templateId,
        position: index + 1,
        entityType: root.entityType,
        payload,
        parentItemId: root.id,
      })),
    )
  }

  /** Die Schritte einer Aufgabe, so wie eine Vorlage sie trägt. */
  private async stepsOf(ctx: AuthContext, taskId: string): Promise<StepTemplatePayload[]> {
    const { steps } = stepsToTemplate(await this.tasks.subtasks(ctx, taskId))
    if (steps.length > TEMPLATE_MAX_STEPS) {
      throw new BadRequestException(`Eine Vorlage fasst höchstens ${TEMPLATE_MAX_STEPS} Schritte.`)
    }
    return steps.map((step) => stepTemplatePayloadSchema.parse(step))
  }

  /**
   * Führt `work` aus und macht aus einem vergebenen Namen ein 409, das die
   * bestehende Vorlage nennt: Die Oberfläche bietet damit «Überschreiben» an.
   * Nachgelesen wird erst nach dem Zurückrollen, vorher ist die Transaktion tot.
   */
  private async namingConflicts<T>(
    scope: Scope,
    entityType: EntityType,
    name: string,
    work: () => Promise<T>,
  ): Promise<T> {
    try {
      return await work()
    } catch (error) {
      if ((error as { code?: string }).code !== '23505') throw error
      const [taken] = await this.dataSource.query<Array<{ id: string; step_count: number }>>(
        `SELECT t.id,
                (SELECT count(*)::int FROM template_items i
                  WHERE i.template_id = t.id AND i.parent_item_id IS NOT NULL) AS step_count
           FROM templates t
          WHERE t.workspace_id = $1 AND t.entity_type = $2 AND lower(t.name) = lower($3)
            AND t.deleted_at IS NULL`,
        [scope.workspaceId, entityType, name],
      )
      throw new ConflictException({
        message: `Eine Vorlage namens „${name}“ gibt es bereits.`,
        code: 'TEMPLATE_NAME_TAKEN',
        templateId: taken?.id ?? null,
        // Für die Frage vor dem Überschreiben: so viele Schritte fielen weg.
        stepCount: taken?.step_count ?? 0,
      })
    }
  }

  /** Tags müssen dem eigenen Mandanten gehören — sonst scheitert jedes Speichern daraus. */
  private async checkPayload(scope: Scope, payload: Payload): Promise<Payload> {
    const tagIds = payload.tagIds as string[] | undefined
    if (tagIds && tagIds.length > 0) {
      const unique = [...new Set(tagIds)]
      if (!unique.every((id) => UUID.test(id))) {
        throw new NotFoundException('Mindestens einer der angegebenen Tags gibt es nicht.')
      }
      const found = await this.dataSource
        .getRepository(Tag)
        .count({ where: { id: In(unique), workspaceId: scope.workspaceId } })
      if (found !== unique.length) {
        throw new NotFoundException('Mindestens einer der angegebenen Tags gibt es nicht.')
      }
      return { ...payload, tagIds: unique }
    }
    return payload
  }

  private async ownTagsOnly(scope: Scope, payload: Payload): Promise<Payload> {
    const tagIds = payload.tagIds as string[] | undefined
    if (!tagIds || tagIds.length === 0) return payload
    const own = await this.dataSource
      .getRepository(Tag)
      .find({ where: { id: In(tagIds), workspaceId: scope.workspaceId }, select: { id: true } })
    const ownIds = new Set(own.map((tag) => tag.id))
    const kept = tagIds.filter((id) => ownIds.has(id))
    const { tagIds: _dropped, ...rest } = payload
    return kept.length > 0 ? { ...rest, tagIds: kept } : rest
  }

  private async load(scope: Scope, templateId: string): Promise<Template> {
    const template = await this.dataSource.getRepository(Template).findOne({
      where: { id: templateId, workspaceId: scope.workspaceId, deletedAt: IsNull() },
    })
    if (!template) throw new NotFoundException('Diese Vorlage gibt es nicht.')
    return template
  }

  private async loadDto(scope: Scope, templateId: string): Promise<TemplateDto> {
    const rows = await this.dataSource.query<TemplateRow[]>(
      `${TEMPLATE_SELECT} WHERE t.id = $1 AND t.workspace_id = $2 AND t.deleted_at IS NULL`,
      [templateId, scope.workspaceId],
    )
    const [dto] = await this.toDtos(rows)
    if (!dto) throw new NotFoundException('Diese Vorlage gibt es nicht.')
    return dto
  }

  private async toDtos(rows: TemplateRow[]): Promise<TemplateDto[]> {
    if (rows.length === 0) return []
    const items = await this.dataSource.getRepository(TemplateItem).find({
      where: { templateId: In(rows.map((row) => row.id)) },
      order: { position: 'ASC' },
    })
    const byTemplate = new Map<string, TemplateItem[]>()
    for (const item of items) {
      const list = byTemplate.get(item.templateId)
      if (list) list.push(item)
      else byTemplate.set(item.templateId, [item])
    }

    return rows.map((row) => ({
      id: row.id,
      entityType: row.entity_type,
      name: row.name,
      description: row.description,
      usedByRuleCount: Number(row.used_by_rule_count),
      items: (byTemplate.get(row.id) ?? []).map((item) => ({
        id: item.id,
        position: item.position,
        parentItemId: item.parentItemId,
        entityType: item.entityType,
        payload: item.payload as Payload,
      })),
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    }))
  }
}

const TEMPLATE_SELECT = `
  SELECT t.id, t.entity_type, t.name, t.description,
         (SELECT count(DISTINCT a.rule_id) FROM automation_actions a
            JOIN automation_rules r ON r.id = a.rule_id AND r.deleted_at IS NULL
           WHERE a.template_id = t.id) AS used_by_rule_count,
         t.created_at, t.updated_at
    FROM templates t`

/** Namen der lebenden Regeln mit dieser Vorlage; `asStep`: nur die, die daraus einen Schritt anlegen. */
async function rulesUsing(
  manager: EntityManager,
  templateId: string,
  { asStep = false }: { asStep?: boolean } = {},
): Promise<string[]> {
  const rows = await manager.query<Array<{ name: string }>>(
    `SELECT DISTINCT r.name FROM automation_actions a
       JOIN automation_rules r ON r.id = a.rule_id AND r.deleted_at IS NULL
      WHERE a.template_id = $1
        AND (NOT $2::boolean OR a.config->>'asSubtaskOfTrigger' = 'true')
      ORDER BY r.name`,
    [templateId, asStep],
  )
  return rows.map((row) => row.name)
}

/**
 * Die Aufgabe merkt sich ihre Vorlage. Ist sie schon erledigt und die
 * Folgeaufgabe da, zieht auch diese mit, sofern sie keine Herkunft hat oder
 * noch dieselbe wie die Aufgabe bisher (`own` ist der Stand vor dem UPDATE).
 * Sonst liefe die Serie still mit der alten Vorlage weiter. Eine an der
 * Folgeaufgabe selbst gespeicherte Vorlage bleibt. Schritte werden nicht
 * nachgereicht; der neue Stand gilt ab der Aufgabe danach.
 *
 * Roh, ohne `updated_at` und Verlauf: Eine unberührte Folgeaufgabe bleibt
 * unberührt.
 */
async function rememberOrigin(
  manager: EntityManager,
  taskId: string,
  templateId: string,
): Promise<void> {
  await manager.query(
    `UPDATE tasks t SET template_id = $2
       FROM tasks own
      WHERE own.id = $1 AND t.parent_task_id IS NULL
        AND (t.id = own.id
             OR (t.series_id = own.series_id
                 AND (t.template_id IS NULL OR t.template_id = own.template_id)
                 AND t.completed_at IS NULL AND t.deleted_at IS NULL))`,
    [taskId, templateId],
  )
}

/**
 * Lässt Leeres und Vorgaben weg.
 *
 * Eine Vorlage überschreibt beim Anwenden nur, was sie enthält. Trüge sie
 * `isAllDay: false` oder eine leere Tag-Liste, setzte sie beim Anwenden einen
 * schon gewählten Wert oder schon gewählte Tags zurück — genau das, was
 * der Editor in den Einstellungen mit „leere Felder bleiben leer" verspricht,
 * nicht zu tun.
 */
function withoutDefaults(payload: Payload): Payload {
  const DEFAULTS: Record<string, unknown> = {
    isAllDay: false,
    status: 'PLANNED',
    blocksCapacity: false,
    travelBeforeMinutes: 0,
    travelAfterMinutes: 0,
  }
  return Object.fromEntries(
    Object.entries(payload).filter(([key, value]) => {
      if (value === null || value === undefined || value === '') return false
      if (Array.isArray(value) && value.length === 0) return false
      return DEFAULTS[key] !== value
    }),
  )
}

/** Die Felder einer Aufgabe, die eine Vorlage tragen kann. Das Schema filtert den Rest. */
function taskToPayload(task: TaskDto): Payload {
  return {
    title: task.title,
    descriptionMd: task.descriptionMd,
    estimatedDurationMinutes: task.estimatedDurationMinutes,
    reminderOffsetMinutes: task.reminderOffsetMinutes,
    assigneeUserId: task.assigneeUserId,
    tagIds: task.tagIds,
    // Orte im Papierkorb nicht: eine Vorlage soll keinen toten Ort weitergeben.
    placeIds: task.places.filter((place) => !place.deleted).map((place) => place.id),
    // «Nicht nötig» geht mit (Entwurf Orte, 8: «Coiffeur anrufen» ohne Ort).
    notNeeded: task.notNeeded,
  }
}

/**
 * Die Felder eines Termins, die eine Vorlage tragen kann.
 *
 * Aus Beginn und Ende wird die **Länge** — bei einem Ganztagstermin gibt es
 * keine sinnvolle Minutenzahl, dort trägt `isAllDay` die Aussage.
 */
function eventToPayload(event: EventDto): Payload {
  const payload: Payload = {
    title: event.title,
    descriptionMd: event.descriptionMd,
    location: event.location,
    placeId: event.placeDeleted ? null : event.placeId,
    notNeeded: event.notNeeded,
    isAllDay: event.isAllDay,
    travelBeforeMinutes: event.travelBeforeMinutes,
    travelAfterMinutes: event.travelAfterMinutes,
    blocksCapacity: event.blocksCapacity,
    assigneeUserId: event.assigneeUserId,
    tagIds: event.tagIds,
  }
  if (event.status === 'PROVISIONAL' || event.status === 'PLANNED') payload.status = event.status
  if (!event.isAllDay) {
    const minutes = Math.round(
      (new Date(event.endsAt).getTime() - new Date(event.startsAt).getTime()) / 60_000,
    )
    // Über zwei Wochen ist keine Termin-Länge mehr, die eine Vorlage vorschlägt.
    if (minutes > 0 && minutes <= 14 * 24 * 60) payload.durationMinutes = minutes
  }
  return payload
}
