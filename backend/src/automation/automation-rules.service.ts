import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common'
import {
  APP_TIMEZONE,
  describeRule,
  evaluateConditionTree,
  previewScopeNote,
  validateActionConfig,
  validateConditionTree,
  validateTriggerConfig,
  type ActionConfig,
  type AutomationEntityType,
  type AutomationRuleDto,
  type AutomationRuleFilter,
  type ConditionNode,
  type CreateAutomationRuleRequest,
  type EventDto,
  type RulePreviewDto,
  type RulePreviewRequest,
  type RuleScope,
  type TaskDto,
  type TriggerConfig,
  type UpdateAutomationRuleRequest,
} from '@planner/shared'
import { DataSource, In, IsNull, type EntityManager } from 'typeorm'
import { ActivityService } from '../activity/activity.service'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { CONFIG, type AppConfig } from '../config/env'
import { EventsService } from '../events/events.service'
import { TasksService } from '../tasks/tasks.service'
import { AutomationAction } from './automation-action.entity'
import { AutomationRule } from './automation-rule.entity'

/** So viele Objekte prüft die Vorschau höchstens — sie muss beim Tippen antworten. */
const PREVIEW_SCAN_LIMIT = 1000
const PREVIEW_SAMPLES = 5
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Ein Verstoss mit Feldbezug — dieselbe Form wie die der Validierungs-Pipe. */
interface Issue {
  path: string
  code: string
  message: string
}

/** Was eine Regel ausmacht, unabhängig davon, ob sie neu ist oder geändert wird. */
interface RuleDefinition {
  entityType: AutomationEntityType
  scope: RuleScope
  triggerConfig: TriggerConfig
  conditionTree: ConditionNode | null
  actions: ReadonlyArray<{ id?: string; config: ActionConfig }>
}

interface ResolvedScope {
  targetTaskId: string | null
  targetEventId: string | null
}

interface RuleRow {
  id: string
  scope: RuleScope
  target_task_id: string | null
  target_event_id: string | null
  target_title: string | null
  entity_type: AutomationEntityType
  name: string
  enabled: boolean
  trigger_config: TriggerConfig
  condition_tree: ConditionNode | null
  react_to_automation: boolean
  sort_order: string
  consecutive_failures: number
  last_error: string | null
  last_run_at: Date | null
  run_count: string
  created_at: Date
  updated_at: Date
}

/**
 * Regeln anlegen, ändern, löschen — und die Vorschau.
 *
 * **Alles, was sich beim Speichern prüfen lässt, wird beim Speichern
 * geprüft.** Eine Regel, die sich speichern lässt und erst beim Auslösen
 * auffliegt, ist die unangenehmste Sorte Fehler: sie fällt niemandem auf,
 * weil eine Regel, die nicht greift, aussieht wie eine, deren Fall nie
 * eingetreten ist. Deshalb laufen Baum, Auslöser und jede Aktion durch die
 * reinen Prüfungen aus `/shared`, und was nur die Datenbank weiss (gibt es
 * die Vorlage, gehört der Status zum Status-Set des Mandanten), prüft dieser
 * Dienst.
 *
 * Regeln gehören dem Mandanten, in dem sie angelegt werden, und lassen sich
 * nur an Objekte **dieses** Mandanten binden. Anlegen, ändern und löschen
 * darf nur, wer im Mandanten schreiben darf.
 */
@Injectable()
export class AutomationRulesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly activity: ActivityService,
    private readonly tasks: TasksService,
    private readonly events: EventsService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  // ── Lesen ──────────────────────────────────────────────────────────────────

  async list(ctx: AuthContext, filter: AutomationRuleFilter): Promise<AutomationRuleDto[]> {
    const scope = await this.scopes.forUser(ctx)
    const params: unknown[] = [scope.workspaceId]
    const where = ['r.workspace_id = $1', 'r.deleted_at IS NULL']

    const add = (clause: (index: number) => string, value: unknown): void => {
      params.push(value)
      where.push(clause(params.length))
    }
    if (filter.scope) add((i) => `r.scope = $${i}`, filter.scope)
    if (filter.entityType) add((i) => `r.entity_type = $${i}`, filter.entityType)
    if (filter.targetEntityId) {
      if (!UUID.test(filter.targetEntityId)) return []
      add((i) => `COALESCE(r.target_task_id, r.target_event_id) = $${i}`, filter.targetEntityId)
    }

    const rows = await this.dataSource.query<RuleRow[]>(
      `${RULE_SELECT} WHERE ${where.join(' AND ')} ORDER BY r.sort_order, r.created_at, r.id`,
      params,
    )
    return this.toDtos(rows)
  }

  async get(ctx: AuthContext, ruleId: string): Promise<AutomationRuleDto> {
    const scope = await this.scopes.forUser(ctx)
    return this.loadDto(scope, ruleId)
  }

  // ── Schreiben ──────────────────────────────────────────────────────────────

  async create(ctx: AuthContext, request: CreateAutomationRuleRequest): Promise<AutomationRuleDto> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)
    const resolved = await this.resolveScope(scope, request)
    const definition: RuleDefinition = {
      entityType: request.entityType,
      scope: request.scope,
      triggerConfig: request.triggerConfig,
      conditionTree: request.conditionTree ?? null,
      actions: request.actions,
    }
    rejectIfInvalid(await this.validateDefinition(scope, definition))
    if (request.actions.some((action) => action.id !== undefined)) {
      throw invalid([
        {
          path: 'actions',
          code: 'UNKNOWN_ACTION',
          message: 'Eine neue Regel hat noch keine Aktionen mit Id.',
        },
      ])
    }

    const id = await this.dataSource.transaction(async (manager) => {
      const [next] = await manager.query<Array<{ next: string }>>(
        `SELECT COALESCE(max(sort_order), 0) + 1 AS next FROM automation_rules
          WHERE workspace_id = $1 AND deleted_at IS NULL`,
        [scope.workspaceId],
      )
      const rules = manager.getRepository(AutomationRule)
      const rule = await rules.save(
        rules.create({
          workspaceId: scope.workspaceId,
          ownerUserId: ctx.userId,
          scope: request.scope,
          entityType: request.entityType,
          targetTaskId: resolved.targetTaskId,
          targetEventId: resolved.targetEventId,
          name: request.name,
          enabled: request.enabled ?? true,
          triggerType: request.triggerConfig.type,
          triggerConfig: request.triggerConfig,
          conditionTree: request.conditionTree ?? null,
          reactToAutomation: request.reactToAutomation ?? false,
          sortOrder: next?.next ?? '1',
        }),
      )
      await this.writeActions(manager, rule, request.actions, [])
      await this.activity.record(
        ctx,
        { entityType: 'AUTOMATION_RULE', entityId: rule.id, action: 'created' },
        manager,
      )
      return rule.id
    })
    return this.loadDto(scope, id)
  }

  /**
   * Ändert eine Regel.
   *
   * Geltungsbereich, Objektart und Ziel bleiben fest: eine Regel, die von
   * „diese eine Aufgabe" zu „Termine überall" wird, ist eine andere Regel,
   * und ihr Protokoll gehörte nicht mehr zu ihr.
   *
   * Geprüft wird der **Endzustand**, nicht die Änderung: wer den Auslöser auf
   * „vor der Deadline" stellt, während die Regel einen Termin vorschlägt,
   * bekommt den Widerspruch jetzt gemeldet.
   */
  async update(
    ctx: AuthContext,
    ruleId: string,
    request: UpdateAutomationRuleRequest,
  ): Promise<AutomationRuleDto> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)
    const rule = await this.load(scope, ruleId)
    const existing = await this.dataSource
      .getRepository(AutomationAction)
      .find({ where: { ruleId }, order: { position: 'ASC' } })

    const next = {
      name: request.name ?? rule.name,
      enabled: request.enabled ?? rule.enabled,
      triggerConfig: request.triggerConfig ?? rule.triggerConfig,
      conditionTree:
        request.conditionTree !== undefined ? request.conditionTree : rule.conditionTree,
      reactToAutomation: request.reactToAutomation ?? rule.reactToAutomation,
      actions:
        request.actions ?? existing.map((action) => ({ id: action.id, config: action.config })),
    }
    rejectIfInvalid(
      await this.validateDefinition(scope, {
        entityType: rule.entityType,
        scope: rule.scope,
        triggerConfig: next.triggerConfig,
        conditionTree: next.conditionTree,
        actions: next.actions,
      }),
    )

    const before = {
      name: rule.name,
      enabled: rule.enabled,
      triggerConfig: rule.triggerConfig,
      conditionTree: rule.conditionTree,
      reactToAutomation: rule.reactToAutomation,
      actions: existing.map((action) => action.config),
    }

    await this.dataSource.transaction(async (manager) => {
      // Wiedereinschalten setzt die Fehlerserie zurück: wer eine abgeschaltete
      // Regel bewusst wieder anstellt, will ihr eine neue Chance geben, nicht
      // die sofortige Abschaltung beim nächsten Fehlschlag.
      const reenabled = !rule.enabled && next.enabled
      // Scharf ab jetzt: ein Zeitauslöser holt nichts nach, was vor dem
      // Einschalten oder unter einem anderen Auslöser fällig war.
      const rearmed = reenabled || !sameJson(rule.triggerConfig, next.triggerConfig)
      await manager.getRepository(AutomationRule).save({
        ...rule,
        name: next.name,
        enabled: next.enabled,
        triggerType: next.triggerConfig.type,
        triggerConfig: next.triggerConfig,
        conditionTree: next.conditionTree,
        reactToAutomation: next.reactToAutomation,
        ...(reenabled ? { consecutiveFailures: 0, lastError: null } : {}),
        ...(rearmed ? { armedAt: new Date() } : {}),
      })
      if (request.actions) await this.writeActions(manager, rule, request.actions, existing)

      const after = { ...next, actions: next.actions.map((action) => action.config) }
      const changes = (Object.keys(before) as Array<keyof typeof before>)
        .filter((field) => !sameJson(before[field], after[field]))
        .map((field) => ({ field, from: before[field], to: after[field] }))
      if (changes.length > 0) {
        await this.activity.record(
          ctx,
          { entityType: 'AUTOMATION_RULE', entityId: ruleId, action: 'updated', changes },
          manager,
        )
      }
    })
    return this.loadDto(scope, ruleId)
  }

  /** Weich: das Protokoll zeigt weiter, welche Regel was getan hat. */
  async remove(ctx: AuthContext, ruleId: string): Promise<void> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)
    await this.load(scope, ruleId)
    await this.dataSource.transaction(async (manager) => {
      await manager.getRepository(AutomationRule).softDelete({ id: ruleId })
      await this.activity.record(
        ctx,
        { entityType: 'AUTOMATION_RULE', entityId: ruleId, action: 'deleted' },
        manager,
      )
    })
  }

  // ── Vorschau ───────────────────────────────────────────────────────────────

  /**
   * „Diese Regel trifft aktuell auf 7 Aufgaben zu."
   *
   * Dieselbe Auswertung wie im Dispatcher, gegen dieselben Feldwerte (das
   * DTO). Probleme im Baum kommen als `problems` zurück und nicht als 400:
   * die Vorschau läuft während des Tippens, ein halb gebauter Baum ist dort
   * der Normalfall.
   */
  async preview(ctx: AuthContext, request: RulePreviewRequest): Promise<RulePreviewDto> {
    const scope = await this.scopes.forUser(ctx)
    const scopeNote = previewScopeNote(request.triggerType)

    const problems = validateConditionTree(
      request.conditionTree,
      request.entityType,
      this.config.automation,
    )
    if (problems.length > 0) {
      return {
        matchCount: 0,
        scannedCount: 0,
        truncated: false,
        scopeNote,
        samples: [],
        problems: problems.map((problem) => ({
          code: problem.code,
          message: problem.message,
          ...('field' in problem ? { field: problem.field } : {}),
        })),
      }
    }

    const resolved = await this.resolveScope(scope, request)
    return this.evaluate(
      scope.workspaceId,
      request.entityType,
      resolved,
      request.conditionTree,
      scopeNote,
    )
  }

  /** Die Vorschau einer gespeicherten Regel — mit ihrem Geltungsbereich und Baum. */
  async previewSaved(ctx: AuthContext, ruleId: string): Promise<RulePreviewDto> {
    const scope = await this.scopes.forUser(ctx)
    const rule = await this.load(scope, ruleId)
    return this.evaluate(
      scope.workspaceId,
      rule.entityType,
      { targetTaskId: rule.targetTaskId, targetEventId: rule.targetEventId },
      rule.conditionTree,
      previewScopeNote(rule.triggerType),
    )
  }

  private async evaluate(
    workspaceId: string,
    entityType: AutomationEntityType,
    resolved: ResolvedScope,
    tree: ConditionNode | null,
    scopeNote: string | null,
  ): Promise<RulePreviewDto> {
    const target = resolved.targetTaskId ?? resolved.targetEventId
    const options = { limit: PREVIEW_SCAN_LIMIT, ...(target ? { ids: [target] } : {}) }
    const page: { items: Array<TaskDto | EventDto>; total: number } =
      entityType === 'TASK'
        ? await this.tasks.forAutomation(workspaceId, options)
        : await this.events.forAutomation(workspaceId, options)

    const now = new Date()
    const zone = await this.zoneOf(workspaceId)
    const matches = page.items.filter((item) =>
      evaluateConditionTree(tree, {
        fields: item as unknown as Record<string, unknown>,
        now,
        zone,
      }),
    )

    return {
      matchCount: matches.length,
      scannedCount: page.items.length,
      truncated: page.total > page.items.length,
      scopeNote,
      samples: matches
        .slice(0, PREVIEW_SAMPLES)
        .map((item) => ({ id: item.id, title: item.title })),
      problems: [],
    }
  }

  // ── Prüfung ────────────────────────────────────────────────────────────────

  /**
   * Alles, was an einer Regel falsch sein kann, in einer Liste mit Feldbezug.
   *
   * Nicht beim ersten Fehler abbrechen: wer drei Dinge falsch hat, soll nicht
   * dreimal speichern müssen, um sie alle zu erfahren.
   */
  private async validateDefinition(scope: Scope, rule: RuleDefinition): Promise<Issue[]> {
    const issues: Issue[] = []

    for (const problem of validateConditionTree(
      rule.conditionTree,
      rule.entityType,
      this.config.automation,
    )) {
      issues.push({ path: 'conditionTree', code: problem.code, message: problem.message })
    }
    for (const problem of validateTriggerConfig(rule.triggerConfig, rule.entityType)) {
      issues.push({ path: 'triggerConfig', code: problem.code, message: problem.message })
    }
    rule.actions.forEach((action, index) => {
      for (const problem of validateActionConfig(
        action.config,
        rule.entityType,
        rule.triggerConfig.type,
      )) {
        const field = 'field' in problem ? `.fields.${problem.field}` : ''
        issues.push({
          path: `actions.${index}.config${field}`,
          code: problem.code,
          message: problem.message,
        })
      }
    })

    issues.push(...(await this.checkTemplates(scope, rule)))
    issues.push(...(await this.checkStatuses(scope, rule)))
    issues.push(...(await this.checkTags(scope, rule)))
    return issues
  }

  /**
   * Vorlagen: es muss sie geben, sie muss zur Aktion passen, eine mit Schritten
   * kann nicht selbst ein Schritt werden, und eine neue Aufgabe braucht am Ende
   * einen Titel — aus der Vorlage oder aus der Aktion.
   */
  private async checkTemplates(scope: Scope, rule: RuleDefinition): Promise<Issue[]> {
    const ids = rule.actions
      .map((action) => templateIdOf(action.config))
      .filter((id): id is string => id !== null && UUID.test(id))
    const rows =
      ids.length === 0
        ? []
        : await this.dataSource.query<
            Array<{
              id: string
              entity_type: AutomationEntityType
              title: unknown
              has_steps: boolean
            }>
          >(
            `SELECT t.id, t.entity_type, i.payload->'title' AS title,
                    EXISTS (SELECT 1 FROM template_items s
                             WHERE s.template_id = t.id AND s.parent_item_id IS NOT NULL)
                      AS has_steps
               FROM templates t
               LEFT JOIN template_items i ON i.template_id = t.id AND i.position = 0
              WHERE t.workspace_id = $1 AND t.deleted_at IS NULL AND t.id = ANY($2::uuid[])`,
            [scope.workspaceId, ids],
          )
    const found = new Map(rows.map((row) => [row.id, row]))

    const issues: Issue[] = []
    rule.actions.forEach((action, index) => {
      const config = action.config
      if (config.type !== 'CREATE_TASK' && config.type !== 'CREATE_EVENT') return
      const path = `actions.${index}.config.templateId`
      const template = config.templateId === null ? null : found.get(config.templateId)

      if (config.templateId !== null && !template) {
        issues.push({ path, code: 'UNKNOWN_TEMPLATE', message: 'Diese Vorlage gibt es nicht.' })
        return
      }
      const wanted = config.type === 'CREATE_TASK' ? 'TASK' : 'EVENT'
      if (template && template.entity_type !== wanted) {
        issues.push({
          path,
          code: 'TEMPLATE_MISMATCH',
          message:
            wanted === 'TASK'
              ? 'Eine Termin-Vorlage passt nicht zu „Aufgabe anlegen".'
              : 'Eine Aufgaben-Vorlage passt nicht zu „Termin vorschlagen".',
        })
        return
      }
      if (config.type === 'CREATE_TASK' && config.asSubtaskOfTrigger && template?.has_steps) {
        issues.push({
          path,
          code: 'TEMPLATE_HAS_STEPS',
          message: 'Eine Vorlage mit Schritten kann nicht selbst ein Schritt werden.',
        })
        return
      }
      // Ein Termin-Vorschlag darf ohne Titel sein — den trägt, wer ihn
      // bestätigt. Eine Aufgabe entsteht ohne Mensch und braucht ihn vorher.
      const title = config.fields.title
      const hasTitle =
        (typeof template?.title === 'string' && template.title.trim() !== '') ||
        (title?.kind === 'LITERAL' && typeof title.value === 'string' && title.value.trim() !== '')
      if (config.type === 'CREATE_TASK' && !hasTitle) {
        issues.push({
          path: `actions.${index}.config.fields.title`,
          code: 'TITLE_MISSING',
          message: 'Eine neue Aufgabe braucht einen Titel — aus der Vorlage oder in der Aktion.',
        })
      }
    })
    return issues
  }

  /**
   * Status kommen aus dem einen Status-Set des Mandanten, das für alle
   * Aufgaben gilt.
   *
   * Ein wörtlicher Status in einer Aktion und ein Auslöser nach konkretem
   * Status müssen deshalb Status dieses Sets nennen — einer aus einem
   * gelöschten Set passt auf keine Aufgabe mehr.
   */
  private async checkStatuses(scope: Scope, rule: RuleDefinition): Promise<Issue[]> {
    const literal: Array<{ path: string; statusId: string }> = []
    rule.actions.forEach((action, index) => {
      const config = action.config
      if (config.type !== 'CREATE_TASK' && config.type !== 'UPDATE_FIELDS') return
      if (config.type === 'UPDATE_FIELDS' && rule.entityType !== 'TASK') return
      const value = config.fields.statusId
      if (value?.kind === 'LITERAL' && typeof value.value === 'string') {
        literal.push({ path: `actions.${index}.config.fields.statusId`, statusId: value.value })
      }
    })
    const trigger =
      rule.triggerConfig.type === 'STATUS_CHANGED' && rule.triggerConfig.match === 'STATUS'
        ? [...(rule.triggerConfig.from ?? []), ...(rule.triggerConfig.to ?? [])]
        : []
    if (literal.length === 0 && trigger.length === 0) return []

    const all = [...new Set([...literal.map((entry) => entry.statusId), ...trigger])].filter((id) =>
      UUID.test(id),
    )
    const rows =
      all.length === 0
        ? []
        : await this.dataSource.query<Array<{ id: string }>>(
            `SELECT s.id
               FROM statuses s
               JOIN status_sets ss ON ss.id = s.status_set_id
              WHERE ss.workspace_id = $1 AND ss.is_default AND ss.deleted_at IS NULL
                AND s.id = ANY($2::uuid[])`,
            [scope.workspaceId, all],
          )
    const known = new Set(rows.map((row) => row.id))

    const issues: Issue[] = []
    for (const id of new Set(trigger)) {
      if (!known.has(id)) {
        issues.push({
          path: 'triggerConfig',
          code: 'UNKNOWN_STATUS',
          message: 'Mindestens einer der Status im Auslöser existiert nicht.',
        })
        break
      }
    }
    for (const entry of literal) {
      if (!known.has(entry.statusId)) {
        issues.push({
          path: entry.path,
          code: 'UNKNOWN_STATUS',
          message: 'Diesen Status gibt es im Status-Set des Mandanten nicht.',
        })
      }
    }
    return issues
  }

  /** Wörtliche Tags müssen dem Arbeitsbereich der Regel gehören. */
  private async checkTags(scope: Scope, rule: RuleDefinition): Promise<Issue[]> {
    const wanted: Array<{ path: string; ids: string[] }> = []
    rule.actions.forEach((action, index) => {
      const config = action.config
      if (config.type === 'ADD_COMMENT' || config.type === 'NOTIFY') return
      const value = config.fields.tagIds
      if (value?.kind === 'LITERAL' && Array.isArray(value.value) && value.value.length > 0) {
        wanted.push({ path: `actions.${index}.config.fields.tagIds`, ids: value.value })
      }
    })
    if (wanted.length === 0) return []

    const all = [...new Set(wanted.flatMap((entry) => entry.ids))].filter((id) => UUID.test(id))
    const rows =
      all.length === 0
        ? []
        : await this.dataSource.query<Array<{ id: string }>>(
            'SELECT id FROM tags WHERE workspace_id = $1 AND id = ANY($2::uuid[])',
            [scope.workspaceId, all],
          )
    const known = new Set(rows.map((row) => row.id))
    return wanted
      .filter((entry) => entry.ids.some((id) => !known.has(id)))
      .map((entry) => ({
        path: entry.path,
        code: 'UNKNOWN_TAG',
        message: 'Mindestens einer der angegebenen Tags gibt es nicht.',
      }))
  }

  // ── Geltungsbereich ────────────────────────────────────────────────────────

  private async resolveScope(
    scope: Scope,
    input: {
      scope: RuleScope
      entityType: AutomationEntityType
      targetEntityId?: string | null
    },
  ): Promise<ResolvedScope> {
    if (input.scope === 'GLOBAL') return { targetTaskId: null, targetEventId: null }

    const target = await this.ownTarget(scope, input.entityType, input.targetEntityId ?? '')
    return {
      targetTaskId: input.entityType === 'TASK' ? target : null,
      targetEventId: input.entityType === 'EVENT' ? target : null,
    }
  }

  /** Ein Objekt des eigenen Mandanten — alles andere ist 404. */
  private async ownTarget(
    scope: Scope,
    entityType: AutomationEntityType,
    entityId: string,
  ): Promise<string> {
    if (entityType === 'EVENT' && entityId.includes('@')) {
      throw invalid([
        {
          path: 'targetEntityId',
          code: 'VIRTUAL_INSTANCE',
          message:
            'Eine Verkettung braucht einen gespeicherten Termin — an einem nur gerechneten Serienvorkommen kann sie nicht hängen.',
        },
      ])
    }
    const table = entityType === 'TASK' ? 'tasks' : 'events'
    const rows = UUID.test(entityId)
      ? await this.dataSource.query<Array<{ id: string }>>(
          `SELECT id FROM ${table} WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
          [entityId, scope.workspaceId],
        )
      : []
    const target = rows[0]
    if (!target) {
      throw new NotFoundException(
        entityType === 'TASK' ? 'Diese Aufgabe gibt es nicht.' : 'Diesen Termin gibt es nicht.',
      )
    }
    return target.id
  }

  // ── Aktionen ───────────────────────────────────────────────────────────────

  /**
   * Schreibt die Aktionsliste — **per Id**.
   *
   * Eine Aktion mit `id` bleibt dieselbe Zeile, auch wenn sie ihre Position
   * wechselt; nur was fehlt, wird gelöscht, nur was keine Id hat, neu
   * angelegt. Sonst verlöre jede Umsortierung den Bezug, über den das
   * Protokoll eine Änderung einer Aktion zuordnet.
   */
  private async writeActions(
    manager: EntityManager,
    rule: AutomationRule,
    inputs: ReadonlyArray<{ id?: string; config: ActionConfig }>,
    existing: AutomationAction[],
  ): Promise<void> {
    const byId = new Map(existing.map((action) => [action.id, action]))
    const seen = new Set<string>()
    inputs.forEach((input, index) => {
      if (input.id === undefined) return
      if (!byId.has(input.id) || seen.has(input.id)) {
        throw invalid([
          {
            path: `actions.${index}.id`,
            code: 'UNKNOWN_ACTION',
            message: 'Diese Aktion gehört nicht zu dieser Regel.',
          },
        ])
      }
      seen.add(input.id)
    })

    const repo = manager.getRepository(AutomationAction)
    const removed = existing.filter((action) => !seen.has(action.id)).map((action) => action.id)
    if (removed.length > 0) await repo.delete({ id: In(removed) })

    // Zweistufig umnummerieren: die Eindeutigkeit (rule_id, position) wird je
    // Zeile geprüft, ein Tausch zweier Positionen scheiterte sonst mittendrin.
    if (seen.size > 0) {
      await manager.query(
        'UPDATE automation_actions SET position = position + 1000 WHERE rule_id = $1',
        [rule.id],
      )
    }

    for (const [position, input] of inputs.entries()) {
      const values = {
        position,
        actionType: input.config.type,
        config: input.config,
        templateId: templateIdOf(input.config),
      }
      if (input.id !== undefined) {
        await repo.save({ ...byId.get(input.id)!, ...values })
      } else {
        await repo.save(repo.create({ workspaceId: rule.workspaceId, ruleId: rule.id, ...values }))
      }
    }
  }

  // ── Intern ─────────────────────────────────────────────────────────────────

  private async load(scope: Scope, ruleId: string): Promise<AutomationRule> {
    const rule = UUID.test(ruleId)
      ? await this.dataSource.getRepository(AutomationRule).findOne({
          where: { id: ruleId, workspaceId: scope.workspaceId, deletedAt: IsNull() },
        })
      : null
    if (!rule) throw new NotFoundException('Diese Regel gibt es nicht.')
    return rule
  }

  private async loadDto(scope: Scope, ruleId: string): Promise<AutomationRuleDto> {
    const rows = await this.dataSource.query<RuleRow[]>(
      `${RULE_SELECT} WHERE r.id = $1 AND r.workspace_id = $2 AND r.deleted_at IS NULL`,
      [ruleId, scope.workspaceId],
    )
    const [dto] = await this.toDtos(rows)
    if (!dto) throw new NotFoundException('Diese Regel gibt es nicht.')
    return dto
  }

  private async toDtos(rows: RuleRow[]): Promise<AutomationRuleDto[]> {
    if (rows.length === 0) return []
    const actions = await this.dataSource.getRepository(AutomationAction).find({
      where: { ruleId: In(rows.map((row) => row.id)) },
      order: { position: 'ASC' },
    })
    const byRule = new Map<string, AutomationAction[]>()
    for (const action of actions) {
      const list = byRule.get(action.ruleId)
      if (list) list.push(action)
      else byRule.set(action.ruleId, [action])
    }

    return rows.map((row) => {
      const ruleActions = (byRule.get(row.id) ?? []).map((action) => ({
        id: action.id,
        position: action.position,
        config: action.config,
      }))
      return {
        id: row.id,
        scope: row.scope,
        targetEntityId: row.target_task_id ?? row.target_event_id,
        targetEntityTitle: row.target_title,
        entityType: row.entity_type,
        name: row.name,
        enabled: row.enabled,
        triggerConfig: row.trigger_config,
        conditionTree: row.condition_tree,
        reactToAutomation: row.react_to_automation,
        actions: ruleActions,
        sortOrder: Number(row.sort_order),
        summary: describeRule({
          triggerConfig: row.trigger_config,
          conditionTree: row.condition_tree,
          actions: ruleActions,
        }),
        consecutiveFailures: row.consecutive_failures,
        lastError: row.last_error,
        lastRunAt: row.last_run_at?.toISOString() ?? null,
        runCount24h: Number(row.run_count),
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      }
    })
  }

  private async zoneOf(workspaceId: string): Promise<string> {
    const rows = await this.dataSource.query<Array<{ timezone: string | null }>>(
      'SELECT timezone FROM workspaces WHERE id = $1',
      [workspaceId],
    )
    return rows[0]?.timezone || APP_TIMEZONE
  }
}

/*
 * Die Laufzahl zählt nur ausgeführte Läufe — dieselbe Menge, die auch die
 * Drosselung zählt. Blockaden mitzuzählen hiesse, eine Regel sähe umso
 * aktiver aus, je öfter sie gebremst wird.
 */
const RULE_SELECT = `
  SELECT r.id, r.scope,
         r.target_task_id, r.target_event_id, COALESCE(tt.title, te.title) AS target_title,
         r.entity_type, r.name, r.enabled, r.trigger_config, r.condition_tree,
         r.react_to_automation, r.sort_order, r.consecutive_failures, r.last_error, r.last_run_at,
         (SELECT count(*) FROM automation_runs ar
           WHERE ar.rule_id = r.id
             AND ar.started_at > now() - interval '24 hours'
             AND ar.status IN ('RUNNING', 'SUCCEEDED', 'FAILED')) AS run_count,
         r.created_at, r.updated_at
    FROM automation_rules r
    LEFT JOIN tasks tt ON tt.id = r.target_task_id
    LEFT JOIN events te ON te.id = r.target_event_id`

function templateIdOf(config: ActionConfig): string | null {
  return config.type === 'CREATE_TASK' || config.type === 'CREATE_EVENT' ? config.templateId : null
}

function invalid(issues: Issue[]): BadRequestException {
  return new BadRequestException({ message: issues[0]!.message, errors: issues })
}

function rejectIfInvalid(issues: Issue[]): void {
  if (issues.length > 0) throw invalid(issues)
}

/**
 * Gleicher Inhalt, gleich in welcher Schlüsselreihenfolge.
 *
 * `jsonb` sortiert Schlüssel um, Zod liefert sie in Schemareihenfolge. Ein
 * Textvergleich hielte deshalb jede gespeicherte Regel für geändert — der
 * Verlauf meldete Änderungen, die keine sind, und jedes Speichern stellte
 * eine Zeitregel neu scharf.
 */
function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
    )
  }
  return value
}
