import { randomUUID } from 'node:crypto'
import { HttpException, Inject, Injectable, Logger } from '@nestjs/common'
import {
  APP_TIMEZONE,
  canEnterRule,
  canTouchObject,
  createTaskSchema,
  deadlineDayStart,
  descendForChild,
  eventPrefillSchema,
  evaluateConditionTree,
  fireInstantOf,
  isAutomationWritable,
  isTimeTriggerConfig,
  isThrottled,
  resolveActionFields,
  resolveActionTarget,
  triggerMatches,
  updateEventSchema,
  updateTaskSchema,
  type ActionConfig,
  type AutomationEntityType,
  type CascadeDenial,
  type CascadeState,
  type ChangeOrigin,
  type EventDto,
  type RunStopReason,
  type TaskDto,
  type TriggerSignal,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import {
  ChangeFeedService,
  type ReadyJob,
  type RealtimeNotice,
  type WriteContext,
} from '../activity/change-feed.service'
import type { AuthContext } from '../auth/auth-context'
import { CommentsService } from '../comments/comments.service'
import { CONFIG, type AppConfig } from '../config/env'
import { EventsService } from '../events/events.service'
import {
  NotificationsService,
  type CreatedNotification,
} from '../notifications/notifications.service'
import { RealtimeService } from '../realtime/realtime.service'
import { lockTaskGraph } from '../tasks/task-lock'
import { TasksService } from '../tasks/tasks.service'
import { AutomationAction } from './automation-action.entity'
import { AutomationRule } from './automation-rule.entity'
import { readFieldValues, sameValue } from './field-values'

/**
 * Eine beanspruchte Outbox-Zeile, so wie der Dispatcher sie braucht.
 *
 * Ein Zeitauslöser hat keine Outbox-Zeile — nur eine Uhr, die weiterläuft.
 * Er fährt mit derselben Form durch den Dispatcher, ohne `id` und mit dem
 * Zeitschlitz, der ihn auf genau einen Lauf begrenzt.
 */
export interface ClaimedOutbox {
  id: string | null
  workspaceId: string
  actorUserId: string | null
  entityType: AutomationEntityType
  entityId: string
  signals: TriggerSignal[]
  origin: ChangeOrigin
  cascadeId: string
  cascadeDepth: number
  cascadeRuleChain: string[]
  sessionId: string | null
  parentRunId: string | null
  attempts: number
  createdAt: Date
  /** Nur bei Zeitauslösern: der Zeitpunkt, für den dieser Lauf gilt. */
  fireSlot: Date | null
}

/**
 * Eine fällige Zeitauslösung, wie der minütliche Sucher sie einstellt.
 *
 * `userId` ist der Regelinhaber — in seinem Namen läuft die Regel. Es gibt
 * niemanden, der ausgelöst hätte; die Uhr ist kein Benutzer.
 */
export interface TimedFire {
  workspaceId: string
  /** `null` bei einer Regel ohne Inhaber — sie wird als `NO_ACTOR` protokolliert. */
  userId: string | null
  ruleId: string
  entityType: AutomationEntityType
  entityId: string
  /** ISO-8601 — über die Warteschlange als Text. */
  fireSlot: string
}

/** Was mit einer Regel auf einer Zeile geschah — für Tests und Protokoll. */
export interface RuleOutcome {
  ruleId: string
  runId: string | null
  status: 'SUCCEEDED' | 'FAILED' | 'SKIPPED' | 'BLOCKED' | 'ALREADY_DONE'
  stopReason?: RunStopReason
}

type EntityDto = TaskDto | EventDto

/** Was eine Aktion über ihren Lauf wissen muss. */
interface ActionRun {
  manager: EntityManager
  row: ClaimedOutbox
  rule: AutomationRule
  runId: string
  /** Der Regelinhaber im Arbeitsbereich des Objekts — in seinem Namen wird geschrieben. */
  runCtx: AuthContext
  entity: EntityDto
  signal: TriggerSignal
  zone: string
  now: Date
  /** Outbox-Zeilen, die die Aktionen erzeugen — Anstoss nach dem Commit. */
  outboxIds: string[]
  /** Live-Ereignisse der Aktionen — nach dem Commit an die Browser. */
  realtime: RealtimeNotice[]
  /** Wartezeiten, die durch die Aktionen beginnen — nach dem Commit ein Auftrag. */
  readyJobs: ReadyJob[]
  /** Termin-Vorschläge dieses Laufs — nach dem Commit zustellen. */
  offers: Array<{ id: string; userId: string }>
  /** Ob der Lauf einen Hinweis erzeugt hat — nach dem Commit melden. */
  notified: { value: boolean }
  /** Hinweise im Benachrichtigungszentrum — nach dem Commit melden. */
  notices: CreatedNotification[]
  /** Laufende Nummer der Einzeländerungen dieses Laufs. */
  changes: { position: number }
}

/**
 * Eine Kaskadengrenze, die mitten in einer Regel greift.
 *
 * Kein Fehler der Regel: sie rollt zurück und wird `BLOCKED` — ohne die
 * Fehlerserie zu erhöhen, die eine Regel nach fünf Fehlschlägen abschaltet.
 */
class CascadeAbort extends Error {
  constructor(readonly denial: CascadeDenial) {
    super(denial.message)
  }
}

/** Eine Aktion, die nicht ausgeführt werden kann — die Regel scheitert. */
export class ActionFailure extends Error {}

/** Nach so vielen Fehlschlägen in Folge schaltet sich eine Regel ab (Entscheidung D). */
const MAX_CONSECUTIVE_FAILURES = 5

/**
 * Der Dispatcher: arbeitet eine Outbox-Zeile ab.
 *
 * **Schritt für Schritt, und jeder Schritt überlebt einen Absturz.** Die
 * Zeile wird beansprucht (TX B), das Objekt einmal frisch gelesen, die
 * passenden Regeln des Arbeitsbereichs **des Objekts** geladen. Je Regel
 * sechs Tore; wer sie passiert, bekommt einen Lauf, der sofort committet
 * (TX C) — ab da existiert er, auch wenn der Prozess in der nächsten
 * Millisekunde stirbt. Die Arbeit selbst läuft in einer eigenen Transaktion
 * (TX D) und rollt ganz oder gar nicht; das Ergebnis schreibt TX E.
 *
 * Alle Regeln einer Zeile werten gegen **denselben** Objektzustand aus.
 * Sonst würde die Reihenfolge der Regeln still bedeutungstragend.
 */
@Injectable()
export class AutomationDispatcher {
  private readonly logger = new Logger('Automatisierung')

  constructor(
    private readonly dataSource: DataSource,
    private readonly tasks: TasksService,
    private readonly events: EventsService,
    private readonly comments: CommentsService,
    private readonly changeFeed: ChangeFeedService,
    private readonly realtimeService: RealtimeService,
    private readonly notifications: NotificationsService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Arbeitet eine Zeile ab. Wirft bei einem unerwarteten Fehler weiter, damit
   * die Warteschlange es erneut versucht — die Zeile ist dann wieder frei.
   */
  async processOutbox(outboxId: string): Promise<RuleOutcome[] | null> {
    const row = await this.claim(outboxId)
    if (!row) return null

    try {
      const outcomes = await this.dispatch(row)
      await this.dataSource.query(
        `UPDATE automation_outbox SET processed_at = now(), last_error = NULL WHERE id = $1`,
        [row.id],
      )
      return outcomes
    } catch (error) {
      const message = errorMessage(error)
      this.logger.error(`Outbox-Zeile ${row.id} gescheitert: ${message}`)
      // Nach fünf Versuchen gilt die Zeile als erledigt: eine ewig
      // wiederkehrende Zeile ist schlimmer als eine verlorene.
      await this.dataSource.query(
        `UPDATE automation_outbox
            SET claimed_at = NULL,
                last_error = $2,
                processed_at = CASE WHEN attempts >= 5 THEN now() ELSE NULL END
          WHERE id = $1`,
        [row.id, message],
      )
      throw error
    }
  }

  // ── TX B: beanspruchen ─────────────────────────────────────────────────────

  /**
   * Null Zeilen heisst: ein anderer Arbeiter hat sie, oder sie ist fertig.
   * Eine Beanspruchung, die älter als fünf Minuten ist, gilt als verwaist.
   */
  private async claim(outboxId: string): Promise<ClaimedOutbox | null> {
    const [rows] = await this.dataSource.query<[Array<Record<string, unknown>>, number]>(
      `UPDATE automation_outbox
          SET claimed_at = now(), attempts = attempts + 1
        WHERE id = $1 AND processed_at IS NULL
          AND (claimed_at IS NULL OR claimed_at < now() - interval '5 minutes')
      RETURNING *`,
      [outboxId],
    )
    const raw = rows[0]
    if (!raw) return null
    return {
      id: raw.id as string,
      workspaceId: raw.workspace_id as string,
      actorUserId: (raw.actor_user_id as string | null) ?? null,
      entityType: raw.entity_type as AutomationEntityType,
      entityId: raw.entity_id as string,
      signals: raw.signals as TriggerSignal[],
      origin: raw.origin as ChangeOrigin,
      cascadeId: raw.cascade_id as string,
      cascadeDepth: raw.cascade_depth as number,
      cascadeRuleChain: (raw.cascade_rule_chain as string[] | null) ?? [],
      sessionId: (raw.session_id as string | null) ?? null,
      parentRunId: (raw.parent_run_id as string | null) ?? null,
      attempts: raw.attempts as number,
      createdAt: raw.created_at as Date,
      fireSlot: null,
    }
  }

  // ── Zeitauslöser ───────────────────────────────────────────────────────────

  /**
   * Eine fällige Zeitauslösung abarbeiten.
   *
   * Zwischen Sucher und hier können Sekunden liegen, bei einem Rückstau
   * Minuten. Deshalb wird der Zeitschlitz **aus dem frischen Objekt neu
   * gerechnet**: wurde die Deadline inzwischen verschoben, gilt dieser Schlitz
   * nicht mehr — der Sucher findet den neuen, wenn er fällig ist. Danach läuft
   * die Regel durch dieselben Tore wie jede andere; den Anspruch auf den
   * Schlitz erhebt der Lauf selbst (`UNIQUE (rule_id, entity_id, fire_slot)`).
   */
  async processTimed(fire: TimedFire, now: Date = new Date()): Promise<RuleOutcome | null> {
    const rule = await this.dataSource
      .getRepository(AutomationRule)
      .findOne({ where: { id: fire.ruleId, workspaceId: fire.workspaceId } })
    if (!rule || !rule.enabled || !isTimeTriggerConfig(rule.triggerConfig)) return null
    if (rule.entityType !== fire.entityType) return null

    const row: ClaimedOutbox = {
      id: null,
      workspaceId: fire.workspaceId,
      actorUserId: null,
      entityType: fire.entityType,
      entityId: fire.entityId,
      signals: [],
      // Die Uhr ist keine Regel: Zeitauslöser werden nie unterdrückt.
      origin: 'SYSTEM',
      cascadeId: randomUUID(),
      cascadeDepth: 0,
      cascadeRuleChain: [],
      sessionId: null,
      parentRunId: null,
      attempts: 1,
      createdAt: now,
      fireSlot: new Date(fire.fireSlot),
    }

    const entity = await this.loadEntity(row)
    if (!entity) return null
    const zone = await this.zoneOf(fire.workspaceId)
    const fields = entity as unknown as Record<string, unknown>
    const slot = fireInstantOf(rule.triggerConfig, rule.entityType, fields, zone)
    if (!slot || slot.getTime() !== row.fireSlot!.getTime()) return null
    // Ein Auftrag aus der Zeit vor dem Scharfschalten, oder ein Objekt, das
    // inzwischen nicht mehr im Geltungsbereich liegt: veraltet, nicht ausführen.
    if (slot < rule.armedAt) return null
    if (rule.scope === 'OBJECT' && (rule.targetTaskId ?? rule.targetEventId) !== fire.entityId) {
      return null
    }

    // Der Anker für `trigger_date` ist derselbe wie bei jedem anderen
    // Auslöser dieses Objekts: Deadline der Aufgabe, Beginn des Termins —
    // bei „Datum erreicht" das gewählte Datumsfeld.
    const anchorField =
      rule.triggerConfig.type === 'DATE_REACHED'
        ? rule.triggerConfig.anchorField
        : rule.entityType === 'TASK'
          ? 'latestEndAt'
          : 'startsAt'
    const anchor = fields[anchorField]
    // Die Deadline meint den Tag vor der gespeicherten exklusiven Grenze —
    // derselbe Anker, den der Schreibpfad meldet.
    const triggerDate =
      typeof anchor !== 'string'
        ? null
        : rule.entityType === 'TASK' && anchorField === 'latestEndAt'
          ? (deadlineDayStart(new Date(anchor), zone)?.toISOString() ?? null)
          : anchor
    const signal: TriggerSignal = {
      trigger: rule.triggerConfig.type,
      entityType: fire.entityType,
      entityId: fire.entityId,
      op: 'UPDATED',
      changes: [],
      triggerDate,
    }
    row.signals = [signal]

    await this.ensureCascade(row, now)
    return this.runRule(row, rule, signal, entity, zone, now)
  }

  // ── Regeln einer Zeile ─────────────────────────────────────────────────────

  private async dispatch(row: ClaimedOutbox): Promise<RuleOutcome[]> {
    const now = new Date()
    const entity = await this.loadEntity(row)

    const rules = await this.candidateRules(row)
    // T1 — ohne Protokoll: eine Zeile je nicht passender Regel und Tastendruck
    // machte das Protokoll nach einer Woche unlesbar.
    const matching = rules
      .map((rule) => ({
        rule,
        signal: row.signals.find((signal) => triggerMatches(rule.triggerConfig, signal).fires),
      }))
      .filter((entry): entry is { rule: AutomationRule; signal: TriggerSignal } =>
        Boolean(entry.signal),
      )
    if (matching.length === 0) return []

    // Wer den Folgetermin sucht, muss die Erklärung finden — deshalb wird
    // ein verschwundenes Objekt protokolliert und nicht still übergangen.
    if (!entity) {
      const outcomes: RuleOutcome[] = []
      for (const { rule, signal } of matching) {
        outcomes.push(await this.logStopped(row, rule, signal, 'SKIPPED', 'ENTITY_GONE'))
      }
      return outcomes
    }

    const state = await this.snapshotOf(row, entity)
    await this.ensureCascade(row, now)
    const zone = await this.zoneOf(row.workspaceId)
    const outcomes: RuleOutcome[] = []
    for (const { rule, signal } of matching) {
      outcomes.push(await this.runRule(row, rule, signal, state, zone, now))
    }
    return outcomes
  }

  /**
   * Der Zustand, gegen den alle Regeln dieser Zeile auswerten.
   *
   * Beim ersten Versuch der frisch gelesene — und er wird an der Zeile
   * festgehalten. Jeder Wiederanlauf nimmt den festgehaltenen: bräche ein
   * Versuch nach der ersten Regel ab, sähe der zweite sonst schon deren
   * Änderung, und eine zu Recht übersprungene Regel liefe plötzlich doch.
   */
  private async snapshotOf(row: ClaimedOutbox, fresh: EntityDto): Promise<EntityDto> {
    if (!row.id) return fresh
    const [rows] = await this.dataSource.query<
      [Array<{ entity_snapshot: EntityDto | null }>, number]
    >(
      `UPDATE automation_outbox
          SET entity_snapshot = COALESCE(entity_snapshot, $2::jsonb)
        WHERE id = $1
      RETURNING entity_snapshot`,
      [row.id, JSON.stringify(fresh)],
    )
    return rows[0]?.entity_snapshot ?? fresh
  }

  /**
   * Die Regelauswahl — ausschliesslich aus dem Mandanten des Objekts.
   *
   * Eine GLOBAL-Regel gilt überall im Mandanten; die Verkettung am Objekt
   * ist der zweite Zweig derselben Abfrage.
   */
  private async candidateRules(row: ClaimedOutbox): Promise<AutomationRule[]> {
    const triggers = [...new Set(row.signals.map((signal) => signal.trigger))]
    if (triggers.length === 0) return []
    return this.dataSource
      .getRepository(AutomationRule)
      .createQueryBuilder('r')
      .where('r.workspace_id = :workspaceId', { workspaceId: row.workspaceId })
      .andWhere('r.enabled')
      .andWhere('r.entity_type = :entityType', { entityType: row.entityType })
      .andWhere('r.trigger_type IN (:...triggers)', { triggers })
      .andWhere(
        `(r.scope = 'GLOBAL'
          OR (r.scope = 'OBJECT' AND COALESCE(r.target_task_id, r.target_event_id) = :entityId))`,
        { entityId: row.entityId },
      )
      .orderBy('r.sort_order', 'ASC')
      .addOrderBy('r.created_at', 'ASC')
      .getMany()
  }

  // ── Eine Regel ─────────────────────────────────────────────────────────────

  private async runRule(
    row: ClaimedOutbox,
    rule: AutomationRule,
    signal: TriggerSignal,
    entity: EntityDto,
    zone: string,
    now: Date,
  ): Promise<RuleOutcome> {
    const limits = this.config.automation

    // T2 — ohne Protokoll, wie T1. Ausser bei Zeitauslösern: dort belegt
    // die Zeile den Zeitschlitz, sonst prüfte der Sucher die Regel jede
    // Minute neu. Die Menge deckelt der eindeutige Schlüssel.
    const fields = entity as unknown as Record<string, unknown>
    if (!evaluateConditionTree(rule.conditionTree, { fields, now, zone })) {
      if (row.fireSlot) {
        return this.logStopped(row, rule, signal, 'SKIPPED', 'CONDITIONS')
      }
      return { ruleId: rule.id, runId: null, status: 'SKIPPED', stopReason: 'CONDITIONS' }
    }

    // T3 — protokolliert: „warum ist meine zweite Regel nicht gelaufen?" ist
    // genau die Frage, die man sonst nie beantwortet bekommt.
    if (row.origin === 'RULE' && !rule.reactToAutomation) {
      return this.logStopped(row, rule, signal, 'SKIPPED', 'SUPPRESSED')
    }

    // Ausgeführt wird als Regelinhaber. Kein Rückfall auf den Auslöser: der
    // höbe genau die Sicherung auf, die der Inhaber begründet.
    if (!rule.ownerUserId) {
      return this.logStopped(row, rule, signal, 'BLOCKED', 'NO_ACTOR')
    }

    // T4 — Kaskadengrenzen.
    const base = await this.cascadeState(row, now)
    const denied = canEnterRule(base, rule.id, now, limits)
    if (denied) {
      return this.logStopped(row, rule, signal, 'BLOCKED', denied.code)
    }

    // T5 — Drosselung. Gezählt werden nur ausgeführte Läufe: zählten
    // Blockaden mit, verstärkte sich die Drosselung selbst.
    const [recent] = await this.dataSource.query<Array<{ n: string }>>(
      `SELECT count(*) AS n FROM automation_runs
        WHERE rule_id = $1 AND entity_id = $2
          AND started_at > now() - interval '1 hour'
          AND status IN ('RUNNING', 'SUCCEEDED', 'FAILED')`,
      [rule.id, row.entityId],
    )
    if (isThrottled(Number(recent?.n ?? 0), limits)) {
      return this.logStopped(row, rule, signal, 'BLOCKED', 'THROTTLE')
    }

    // T6 — darf der Regelinhaber hier schreiben? Live, ohne Cache: wer den
    // Mandanten verlässt oder nur noch lesen darf, dessen Regeln schreiben
    // ab sofort nicht mehr.
    if (!(await this.canWriteIn(this.dataSource, rule.ownerUserId, row.workspaceId))) {
      return this.logStopped(row, rule, signal, 'BLOCKED', 'NO_ACCESS')
    }

    // TX C — der Lauf existiert ab hier. Der Riegel (outbox_id, rule_id)
    // verhindert, dass ein Wiederanlauf eine schon gelaufene Regel wiederholt.
    const runId = await this.insertRun(row, rule, signal, {
      status: 'RUNNING',
    })
    if (!runId) return { ruleId: rule.id, runId: null, status: 'ALREADY_DONE' }

    const actions = await this.dataSource
      .getRepository(AutomationAction)
      .find({ where: { ruleId: rule.id }, order: { position: 'ASC' } })

    // TX D — die Arbeit. Alles oder nichts.
    const outboxIds: string[] = []
    const realtime: RealtimeNotice[] = []
    const readyJobs: ReadyJob[] = []
    const offers: Array<{ id: string; userId: string }> = []
    const notified = { value: false }
    const notices: CreatedNotification[] = []
    try {
      await this.dataSource.transaction(async (manager) => {
        let state = await this.lockCascade(manager, row, base)
        // Vor der ersten Aktion: Mehrere Aktionen schreiben mehrere Aufgaben.
        await lockTaskGraph(manager, row.workspaceId)
        const run: ActionRun = {
          manager,
          row,
          rule,
          runId,
          runCtx: { userId: rule.ownerUserId!, workspaceId: row.workspaceId },
          entity,
          signal,
          zone,
          now,
          outboxIds,
          realtime,
          readyJobs,
          offers,
          notified,
          notices,
          changes: { position: 0 },
        }
        for (const action of actions) {
          state = await this.executeAction(run, state, action)
        }
        await manager.query(
          `UPDATE automation_cascades SET actions_used = $2, object_touches = $3::jsonb
            WHERE cascade_id = $1`,
          [row.cascadeId, state.actionsUsed, JSON.stringify(state.objectTouches)],
        )
      })
    } catch (error) {
      if (error instanceof CascadeAbort) {
        await this.finishRun(runId, { status: 'BLOCKED', stopReason: error.denial.code })
        return { ruleId: rule.id, runId, status: 'BLOCKED', stopReason: error.denial.code }
      }
      // TX E (Fehlschlag) — ausserhalb der zurückgerollten Transaktion:
      // sonst gäbe es keinen Beleg, dass überhaupt etwas versucht wurde.
      const message = errorMessage(error)
      await this.finishRun(runId, { status: 'FAILED', errorMessage: message })
      await this.recordFailure(rule, message)
      return { ruleId: rule.id, runId, status: 'FAILED' }
    }

    // Die Kind-Zeilen anstossen — erst jetzt, nach dem Commit.
    this.changeFeed.afterCommit({ outboxIds, realtime, readyJobs })
    // Die Hinweise stehen jetzt im Zentrum; die offenen Tabs erfahren davon.
    await this.notifications.announce(notices)
    // Ein Hinweis: nichts wird gesendet, kein Mail, kein Push. Die offenen
    // Tabs der Beteiligten erfahren davon und zeigen ihn an.
    if (notified.value) {
      // Nur an wen den Lauf auch lesen darf — die Mitglieder des Arbeits-
      // bereichs, dem er gehört. Wer den Mandanten inzwischen verlassen hat,
      // bekäme sonst einen Zeiger, den er nicht öffnen kann.
      await this.realtimeService.publishTo({
        userIds: await this.membersOf(
          row.workspaceId,
          [row.actorUserId, rule.ownerUserId].filter((id): id is string => Boolean(id)),
        ),
        event: {
          entity_type: 'AUTOMATION_RUN',
          entity_id: runId,
          op: 'notify',
          workspace_id: row.workspaceId,
        },
      })
    }

    // Vorschläge zustellen: bevorzugt dem Tab, aus dem die Änderung kam.
    for (const offer of offers) {
      await this.realtimeService.publishTo({
        userIds: [offer.userId],
        preferredSessionId: row.sessionId,
        event: {
          entity_type: 'PENDING_CONFIRMATION',
          entity_id: offer.id,
          op: 'offered',
          workspace_id: row.workspaceId,
        },
      })
    }

    // TX E — Erfolg.
    await this.finishRun(runId, { status: 'SUCCEEDED' })
    await this.dataSource.query(
      `UPDATE automation_rules SET last_run_at = now(), consecutive_failures = 0, last_error = NULL
        WHERE id = $1`,
      [rule.id],
    )
    return { ruleId: rule.id, runId, status: 'SUCCEEDED' }
  }

  /**
   * Eine Aktion.
   *
   * 1. Ziel auflösen — das **tatsächlich veränderte** Objekt, nicht das
   *    auslösende; eine Aktion an der Elternaufgabe berührt die Elternaufgabe.
   * 2. Kaskadengrenzen auf diesem Ziel prüfen.
   * 3. Schreiben **ausschliesslich über die Fachdienste**, mit Schreibkontext:
   *    so gelten Datumsordnung, Statusprüfung und Abhängigkeitssperre für eine
   *    Regel genauso wie für einen Menschen. Die Kind-Outbox-Zeile entsteht
   *    dort, mit derselben Kaskade, eine Stufe tiefer — das ist die Kaskade.
   * 4. Jede Einzeländerung ins Protokoll, **aus der frisch gelesenen Zeile**
   *    und nicht aus dem beabsichtigten Patch.
   */
  private async executeAction(
    run: ActionRun,
    state: CascadeState,
    action: AutomationAction,
  ): Promise<CascadeState> {
    const limits = this.config.automation
    const config = action.config
    const target = resolveActionTarget(config, {
      entityType: run.row.entityType,
      entityId: run.row.entityId,
      parentTaskId: 'parentTaskId' in run.entity ? run.entity.parentTaskId : null,
    })
    if (target.kind === 'MISSING') {
      throw new ActionFailure('Die Aufgabe hat keine übergeordnete Aufgabe.')
    }

    // Auch was nur entsteht oder nur hinweist, verbraucht Budget; berührt
    // wird aber nur ein bestehendes Objekt.
    const denial =
      target.kind === 'EXISTING'
        ? canTouchObject(state, target.entityType, target.entityId, run.now, limits)
        : canTouchObject(state, 'NEW', '-', run.now, limits)
    if (denial) throw new CascadeAbort(denial)

    // Die gespeicherte Regel kann aus einer älteren Fassung stammen, in der
    // ein Feld noch schreibbar war.
    if ('fields' in config) {
      const ziel =
        config.type === 'CREATE_EVENT'
          ? 'EVENT'
          : config.type === 'CREATE_TASK'
            ? 'TASK'
            : target.kind === 'EXISTING'
              ? target.entityType
              : run.row.entityType
      for (const field of Object.keys(config.fields)) {
        if (!isAutomationWritable(ziel, field)) {
          throw new ActionFailure(`Das Feld „${field}" kann eine Regel nicht setzen.`)
        }
      }
    }

    const wc: WriteContext = {
      manager: run.manager,
      origin: 'RULE',
      cascade: descendForChild(state, run.rule.id),
      sessionId: run.row.sessionId,
      automationRunId: run.runId,
      outboxIds: run.outboxIds,
      realtime: run.realtime,
      readyJobs: run.readyJobs,
    }

    await this.guard(async () => {
      switch (config.type) {
        case 'CREATE_TASK':
          return this.createTask(run, wc, action.position, config)
        case 'UPDATE_FIELDS':
          if (target.kind !== 'EXISTING') return
          return this.updateFields(run, wc, action.position, config, target)
        case 'ADD_COMMENT':
          if (target.kind !== 'EXISTING') return
          return this.addComment(run, wc, action.position, config.bodyMd, target)
        case 'NOTIFY':
          return this.notify(run, action.position, config.message)
        case 'CREATE_EVENT':
          return this.offerEvent(run, wc, action.position, config)
      }
    })

    if (target.kind !== 'EXISTING') return { ...state, actionsUsed: state.actionsUsed + 1 }
    const key = `${target.entityType}:${target.entityId}`
    return {
      ...state,
      actionsUsed: state.actionsUsed + 1,
      objectTouches: { ...state.objectTouches, [key]: (state.objectTouches[key] ?? 0) + 1 },
    }
  }

  /** Eine neue Aufgabe: Vorlage zuerst, die Felder der Aktion darüber. */
  private async createTask(
    run: ActionRun,
    wc: WriteContext,
    position: number,
    config: Extract<ActionConfig, { type: 'CREATE_TASK' }>,
  ): Promise<void> {
    const template = config.templateId
      ? await this.templatePayload(run.manager, config.templateId)
      : null
    const resolved = resolveActionFields(config.fields, {
      now: run.now,
      triggerDate: run.signal.triggerDate ? new Date(run.signal.triggerDate) : null,
      zone: run.zone,
      template,
    })
    if (resolved.problems.length > 0) {
      throw new ActionFailure(resolved.problems.map((problem) => problem.message).join(' '))
    }

    const parsed = createTaskSchema.safeParse({
      ...resolved.fields,
      ...(config.asSubtaskOfTrigger ? { parentTaskId: run.row.entityId } : {}),
    })
    if (!parsed.success) throw invalidRequest('Die neue Aufgabe', parsed.error.issues)

    // Mögliche Orte aus der Vorlage: ein Ort im Papierkorb oder ein endgültig
    // gelöschter fällt weg, statt die ganze Regel scheitern zu lassen.
    if (parsed.data.placeIds?.length) {
      const alive = await run.manager.query<Array<{ id: string }>>(
        `SELECT id FROM shops
          WHERE id::text = ANY($1::text[]) AND workspace_id = $2 AND deleted_at IS NULL`,
        [parsed.data.placeIds, run.row.workspaceId],
      )
      parsed.data.placeIds = alive.map((row) => row.id)
    }

    const task = await this.tasks.createWithin(run.runCtx, wc, parsed.data)
    await this.recordChange(run, position, {
      op: 'CREATE',
      entityType: 'TASK',
      entityId: task.id,
      after: { title: task.title },
    })
  }

  /**
   * Einen Termin vorschlagen — **ohne** ihn anzulegen.
   *
   * Wann der nächste Coiffeur-Termin ist, weiss die Regel nicht; das weiss
   * erst, wer angerufen hat. Deshalb entsteht ein Auftrag mit vorbefülltem
   * Termin, und ein Mensch legt den Termin im ganz normalen Dialog an. Die
   * Aktion hat damit getan, was sie soll — der Lauf ist erfolgreich.
   *
   * `ON CONFLICT DO NOTHING` ist die Idempotenz-Sperre: ein wiederholter
   * Versuch erzeugt keinen zweiten Auftrag.
   */
  private async offerEvent(
    run: ActionRun,
    wc: WriteContext,
    position: number,
    config: Extract<ActionConfig, { type: 'CREATE_EVENT' }>,
  ): Promise<void> {
    const template = config.templateId
      ? await this.templatePayload(run.manager, config.templateId)
      : null
    const resolved = resolveActionFields(config.fields, {
      now: run.now,
      triggerDate: run.signal.triggerDate ? new Date(run.signal.triggerDate) : null,
      zone: run.zone,
      template,
    })
    if (resolved.problems.length > 0) {
      throw new ActionFailure(resolved.problems.map((problem) => problem.message).join(' '))
    }

    // Die Länge der Vorlage und ein fester Beginn ergeben ein festes Ende.
    const fields: Record<string, unknown> = { ...resolved.fields }
    if (typeof fields.startsAt === 'string' && typeof fields.durationMinutes === 'number') {
      if (fields.endsAt === undefined) {
        fields.endsAt = new Date(
          new Date(fields.startsAt).getTime() + fields.durationMinutes * 60_000,
        ).toISOString()
      }
      delete fields.durationMinutes
    }
    const parsed = eventPrefillSchema.safeParse(fields)
    if (!parsed.success) throw invalidRequest('Der Termin-Vorschlag', parsed.error.issues)

    // Er gilt dem, der die Änderung gemacht hat — solange der hier noch
    // schreiben darf. Hat er den Mandanten zwischen Änderung und Abarbeitung
    // verlassen oder darf er nur noch lesen, könnte er den Termin nicht
    // anlegen; dann geht der Vorschlag an den Regelinhaber.
    const actor = run.row.actorUserId
    const userId =
      actor && (await this.canWriteIn(run.manager, actor, run.row.workspaceId))
        ? actor
        : run.rule.ownerUserId!
    const rows = await run.manager.query<Array<{ id: string }>>(
      `INSERT INTO pending_confirmations (
         workspace_id, run_id, action_position, rule_id, rule_name, user_id, payload,
         cascade_id, cascade_depth, cascade_rule_chain, source_entity_type, source_entity_id,
         expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10::uuid[], $11, $12,
               now() + interval '90 days')
       ON CONFLICT (run_id, action_position) DO NOTHING
       RETURNING id`,
      [
        run.row.workspaceId,
        run.runId,
        position,
        run.rule.id,
        run.rule.name,
        userId,
        JSON.stringify(parsed.data),
        wc.cascade.cascadeId,
        wc.cascade.depth,
        [...wc.cascade.ruleChain],
        run.row.entityType,
        run.row.entityId,
      ],
    )
    const id = rows[0]?.id
    if (!id) return
    await this.recordChange(run, position, {
      op: 'OFFER',
      entityType: 'PENDING_CONFIRMATION',
      entityId: id,
      after: { title: parsed.data.title ?? null },
    })
    run.offers.push({ id, userId })
  }

  /** Felder ändern — und jede tatsächliche Änderung einzeln festhalten. */
  private async updateFields(
    run: ActionRun,
    wc: WriteContext,
    position: number,
    config: Extract<ActionConfig, { type: 'UPDATE_FIELDS' }>,
    target: { entityType: AutomationEntityType; entityId: string },
  ): Promise<void> {
    const resolved = resolveActionFields(config.fields, {
      now: run.now,
      triggerDate: run.signal.triggerDate ? new Date(run.signal.triggerDate) : null,
      zone: run.zone,
      template: null,
    })
    if (resolved.problems.length > 0) {
      throw new ActionFailure(resolved.problems.map((problem) => problem.message).join(' '))
    }
    const fields = Object.keys(resolved.fields)
    // `completedAt` dazu: Ein Statuswechsel löscht es, das Rückgängig braucht es.
    const before = (await readFieldValues(run.manager, target, [...fields, 'completedAt'])) ?? {}

    if (target.entityType === 'TASK') {
      const parsed = updateTaskSchema.safeParse(resolved.fields)
      if (!parsed.success) throw invalidRequest('Die Änderung', parsed.error.issues)
      await this.tasks.updateWithin(run.runCtx, wc, target.entityId, parsed.data)
    } else {
      const parsed = updateEventSchema.safeParse(resolved.fields)
      if (!parsed.success) throw invalidRequest('Die Änderung', parsed.error.issues)
      await this.events.updateWithin(run.runCtx, wc, target.entityId, parsed.data)
    }

    const after = (await readFieldValues(run.manager, target, fields)) ?? {}
    for (const field of fields) {
      if (sameValue(before[field], after[field])) continue
      await this.recordChange(run, position, {
        op: 'UPDATE',
        entityType: target.entityType,
        entityId: target.entityId,
        field,
        before: before[field],
        after: after[field],
        completedBefore: field === 'statusId' ? before.completedAt : null,
      })
    }
  }

  private async addComment(
    run: ActionRun,
    wc: WriteContext,
    position: number,
    bodyMd: string,
    target: { entityType: AutomationEntityType; entityId: string },
  ): Promise<void> {
    const comment = await this.comments.createWithin(
      run.runCtx,
      wc,
      target.entityType,
      target.entityId,
      bodyMd,
    )
    await this.recordChange(run, position, {
      op: 'COMMENT',
      entityType: 'COMMENT',
      entityId: comment.id,
      after: { bodyMd, on: `${target.entityType}:${target.entityId}` },
    })
  }

  /**
   * Ein Hinweis — **nichts wird gesendet** (kein Mailversand in dieser
   * Anwendung). Er steht im Protokoll und ist nicht zurückholbar.
   */
  /**
   * Ein Hinweis: ins Benachrichtigungszentrum der Beteiligten, die den Lauf
   * lesen dürfen — Regelinhaber und Auslöser, sofern Mitglied des
   * Arbeitsbereichs. Kein Mail, kein Push.
   *
   * In derselben Transaktion wie die übrigen Aktionen: scheitert die Regel,
   * gibt es auch keinen Hinweis auf etwas, das nicht geschah.
   */
  private async notify(run: ActionRun, position: number, message: string): Promise<void> {
    await this.recordChange(run, position, {
      op: 'NOTIFY',
      entityType: 'NOTIFICATION',
      entityId: randomUUID(),
      after: { message },
      undoState: 'NOT_UNDOABLE',
    })
    run.notified.value = true

    const recipients = await this.membersOf(
      run.row.workspaceId,
      [run.row.actorUserId, run.rule.ownerUserId].filter((id): id is string => Boolean(id)),
      run.manager,
    )
    for (const userId of recipients) {
      const created = await this.notifications.insert(
        {
          userId,
          workspaceId: run.row.workspaceId,
          kind: 'RULE_NOTICE',
          title: `Regel »${run.rule.name}«`,
          body: message,
          link: { entityType: run.row.entityType, entityId: run.row.entityId },
          dedupeKey: `rule:${run.runId}:${position}`,
        },
        run.manager,
      )
      if (created) run.notices.push(created)
    }
  }

  private async recordChange(
    run: ActionRun,
    actionPosition: number,
    change: {
      op: 'CREATE' | 'UPDATE' | 'COMMENT' | 'NOTIFY' | 'OFFER'
      entityType: string
      entityId: string
      field?: string
      before?: unknown
      after?: unknown
      completedBefore?: unknown
      undoState?: 'UNDOABLE' | 'NOT_UNDOABLE'
    },
  ): Promise<void> {
    const position = run.changes.position
    run.changes.position += 1
    await run.manager.query(
      `INSERT INTO automation_run_changes (
         workspace_id, run_id, action_position, position, op, entity_type, entity_id, field,
         before, after, undo_state, completed_before)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12)`,
      [
        run.row.workspaceId,
        run.runId,
        actionPosition,
        position,
        change.op,
        change.entityType,
        change.entityId,
        change.field ?? null,
        change.before === undefined ? null : JSON.stringify(change.before),
        change.after === undefined ? null : JSON.stringify(change.after),
        change.undoState ?? 'UNDOABLE',
        change.completedBefore ?? null,
      ],
    )
  }

  private async templatePayload(
    manager: EntityManager,
    templateId: string,
  ): Promise<Record<string, unknown>> {
    const [row] = await manager.query<Array<{ payload: Record<string, unknown> }>>(
      `SELECT i.payload FROM templates t
         JOIN template_items i ON i.template_id = t.id AND i.position = 0
        WHERE t.id = $1 AND t.deleted_at IS NULL`,
      [templateId],
    )
    if (!row) throw new ActionFailure('Die Vorlage dieser Aktion gibt es nicht mehr.')
    return row.payload
  }

  /**
   * Übersetzt Fachfehler in einen Fehlschlag der Aktion.
   *
   * Die Fachdienste melden sich mit HTTP-Ausnahmen (404, 409, 400) — in einer
   * Regel ist das kein Anfragefehler, sondern der Grund, warum sie scheitert,
   * und er gehört lesbar ins Protokoll.
   */
  private async guard(work: () => Promise<void>): Promise<void> {
    try {
      await work()
    } catch (error) {
      if (error instanceof HttpException) {
        const response = error.getResponse()
        const message =
          typeof response === 'object' && response !== null && 'message' in response
            ? String((response as { message: unknown }).message)
            : error.message
        throw new ActionFailure(message)
      }
      throw error
    }
  }

  // ── Kaskade ────────────────────────────────────────────────────────────────

  /**
   * Die geteilten Zähler gibt es einmal je Kaskade — die erste Zeile legt sie an.
   *
   * Die Wanduhr beginnt, wenn die erste Zeile **abgearbeitet** wird, nicht
   * wenn sie entstand: nach einem Neustart holt der Kehrbesen Zeilen nach,
   * die länger warteten, als die Wanduhr erlaubt — sie wären sonst alle
   * blockiert, ohne dass je eine Regel lief.
   */
  private async ensureCascade(row: ClaimedOutbox, now: Date): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO automation_cascades (cascade_id, workspace_id, started_at)
       VALUES ($1, $2, $3) ON CONFLICT (cascade_id) DO NOTHING`,
      [row.cascadeId, row.workspaceId, now],
    )
  }

  /**
   * Der Zustand, gegen den die Tore prüfen: Tiefe und Kette aus der Zeile,
   * Budget und Berührungen aus der geteilten Kaskadenzeile.
   *
   * **Beim Wiederanlauf keine Wanduhr.** Sie misst ab dem Beginn der
   * Kaskade; ein Versuch nach einer Minute träfe sonst immer auf eine
   * abgelaufene Kaskade und würde still blockiert.
   */
  private async cascadeState(row: ClaimedOutbox, now: Date): Promise<CascadeState> {
    // Lag die Zeile länger in der Warteschlange, als die Wanduhr erlaubt,
    // misst die Wanduhr Wartezeit statt Arbeit — wie beim Wiederanlauf gilt
    // sie dann ab jetzt. Eine echte Endloskette arbeitet ihre Zeilen in
    // Millisekunden ab und bleibt davon unberührt.
    const waitedTooLong =
      now.getTime() - row.createdAt.getTime() > this.config.automation.cascadeWallclockMs
    const [cascade] = await this.dataSource.query<
      Array<{ actions_used: number; object_touches: Record<string, number>; started_at: Date }>
    >(
      `SELECT actions_used, object_touches, started_at FROM automation_cascades WHERE cascade_id = $1`,
      [row.cascadeId],
    )
    return {
      cascadeId: row.cascadeId,
      depth: row.cascadeDepth,
      ruleChain: row.cascadeRuleChain,
      actionsUsed: cascade?.actions_used ?? 0,
      objectTouches: cascade?.object_touches ?? {},
      startedAt: row.attempts > 1 || waitedTooLong ? now : (cascade?.started_at ?? now),
    }
  }

  /**
   * Liest die Kaskadenzeile mit `FOR UPDATE` in der Arbeitstransaktion.
   * Nebenläufige Zweige derselben Kaskade reihen sich genau hier auf — sonst
   * hätte jeder Zweig sein eigenes Budget.
   */
  private async lockCascade(
    manager: EntityManager,
    row: ClaimedOutbox,
    base: CascadeState,
  ): Promise<CascadeState> {
    const [cascade] = await manager.query<
      Array<{ actions_used: number; object_touches: Record<string, number> }>
    >(
      `SELECT actions_used, object_touches FROM automation_cascades
        WHERE cascade_id = $1 FOR UPDATE`,
      [row.cascadeId],
    )
    return {
      ...base,
      actionsUsed: cascade?.actions_used ?? 0,
      objectTouches: cascade?.object_touches ?? {},
    }
  }

  // ── Protokoll ──────────────────────────────────────────────────────────────

  private async insertRun(
    row: ClaimedOutbox,
    rule: AutomationRule,
    signal: TriggerSignal,
    result: { status: 'RUNNING' } | { status: 'SKIPPED' | 'BLOCKED'; stopReason: RunStopReason },
  ): Promise<string | null> {
    const finished = result.status !== 'RUNNING'
    // INSERT … RETURNING liefert die Zeilen selbst — anders als UPDATE, wo
    // TypeORM ein Paar aus Zeilen und Anzahl zurückgibt.
    //
    // Ohne Konfliktziel: es gibt zwei Riegel. `(outbox_id, rule_id)` für
    // den Wiederanlauf einer Outbox-Zeile, `(rule_id, entity_id, fire_slot)`
    // für den Zeitschlitz. Jeder greift nur dort, wo seine Spalten gesetzt
    // sind — NULL kollidiert nicht.
    const rows = await this.dataSource.query<Array<{ id: string }>>(
      `INSERT INTO automation_runs (
         workspace_id, rule_id, rule_name, cascade_id, parent_run_id, outbox_id,
         depth, rule_chain, trigger_type, entity_type, entity_id, status, stop_reason,
         actor_user_id, run_as_user_id, finished_at, fire_slot)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::uuid[], $9, $10, $11, $12, $13, $14, $15,
               CASE WHEN $16::boolean THEN now() ELSE NULL END, $17)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [
        row.workspaceId,
        rule.id,
        rule.name,
        row.cascadeId,
        row.parentRunId,
        row.id,
        row.cascadeDepth,
        row.cascadeRuleChain,
        signal.trigger,
        row.entityType,
        row.entityId,
        result.status,
        result.status === 'RUNNING' ? null : result.stopReason,
        row.actorUserId,
        rule.ownerUserId,
        finished,
        row.fireSlot,
      ],
    )
    return rows[0]?.id ?? null
  }

  private async logStopped(
    row: ClaimedOutbox,
    rule: AutomationRule,
    signal: TriggerSignal,
    status: 'SKIPPED' | 'BLOCKED',
    stopReason: RunStopReason,
  ): Promise<RuleOutcome> {
    const runId = await this.insertRun(row, rule, signal, { status, stopReason })
    return runId
      ? { ruleId: rule.id, runId, status, stopReason }
      : { ruleId: rule.id, runId: null, status: 'ALREADY_DONE' }
  }

  private async finishRun(
    runId: string,
    result:
      | { status: 'SUCCEEDED' }
      | { status: 'FAILED'; errorMessage: string }
      | { status: 'BLOCKED'; stopReason: RunStopReason },
  ): Promise<void> {
    await this.dataSource.query(
      `UPDATE automation_runs
          SET status = $2, stop_reason = $3, error_message = $4, finished_at = now(),
              updated_at = now()
        WHERE id = $1`,
      [
        runId,
        result.status,
        result.status === 'BLOCKED' ? result.stopReason : null,
        result.status === 'FAILED' ? result.errorMessage : null,
      ],
    )
  }

  /**
   * Fehlschlag verbuchen — und nach fünf in Folge die Regel abschalten.
   *
   * Sichtbar, nicht still: `last_error` steht an der Regel, und wer sie
   * wieder einschaltet, beginnt bei null.
   */
  private async recordFailure(rule: AutomationRule, message: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE automation_rules
          SET consecutive_failures = consecutive_failures + 1,
              last_error = $2,
              last_run_at = now(),
              enabled = CASE WHEN consecutive_failures + 1 >= $3 THEN false ELSE enabled END
        WHERE id = $1`,
      [rule.id, message, MAX_CONSECUTIVE_FAILURES],
    )
  }

  // ── Intern ─────────────────────────────────────────────────────────────────

  private async loadEntity(row: ClaimedOutbox): Promise<EntityDto | null> {
    const options = { ids: [row.entityId], limit: 1 }
    const page =
      row.entityType === 'TASK'
        ? await this.tasks.forAutomation(row.workspaceId, options)
        : await this.events.forAutomation(row.workspaceId, options)
    return page.items[0] ?? null
  }

  /** Wer von diesen Benutzern Mitglied des Arbeitsbereichs ist — und damit seine Läufe lesen darf. */
  private async membersOf(
    workspaceId: string,
    userIds: string[],
    db: Pick<EntityManager, 'query'> = this.dataSource,
  ): Promise<string[]> {
    if (userIds.length === 0) return []
    const rows = await db.query<Array<{ user_id: string }>>(
      `SELECT DISTINCT user_id FROM workspace_members
        WHERE workspace_id = $1 AND user_id = ANY($2::uuid[])`,
      [workspaceId, [...new Set(userIds)]],
    )
    return rows.map((row) => row.user_id)
  }

  /**
   * Darf dieser Benutzer jetzt im Mandanten schreiben — Mitglied, und nicht
   * nur lesend? Live gelesen: wer entfernt wird, verliert es sofort.
   */
  private async canWriteIn(
    db: Pick<EntityManager, 'query'>,
    userId: string,
    workspaceId: string,
  ): Promise<boolean> {
    const [row] = await db.query<Array<{ ok: boolean }>>(
      `SELECT EXISTS (SELECT 1 FROM workspace_members
                       WHERE workspace_id = $2 AND user_id = $1 AND role <> 'VIEWER') AS ok`,
      [userId, workspaceId],
    )
    return Boolean(row?.ok)
  }

  private async zoneOf(workspaceId: string): Promise<string> {
    const rows = await this.dataSource.query<Array<{ timezone: string | null }>>(
      'SELECT timezone FROM workspaces WHERE id = $1',
      [workspaceId],
    )
    return rows[0]?.timezone || APP_TIMEZONE
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 2000)
  return String(error).slice(0, 2000)
}

function invalidRequest(
  what: string,
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
): ActionFailure {
  const details = issues
    .map((issue) => `${issue.path.map(String).join('.') || '(Wurzel)'}: ${issue.message}`)
    .join('; ')
  return new ActionFailure(`${what} ist ungültig — ${details}`)
}
