import type {
  AutomationEntityType,
  AutomationTrigger,
  ConditionNode,
  RuleScope,
  TriggerConfig,
} from '@planner/shared'
import { AUTOMATION_ENTITY_TYPES, AUTOMATION_TRIGGERS, RULE_SCOPES } from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm'
import { SoftDeletableEntity } from '../database/base.entity'
import { Event } from '../events/event.entity'
import { Task } from '../tasks/task.entity'
import { User } from '../users/user.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Eine Regel: Geltungsbereich, Auslöser, Bedingungsbaum, geordnete Aktionen.
 *
 * `workspaceId` ist der Mandant, in dem die Regel gilt — eine globale Regel
 * überall darin, eine Verkettung an einem seiner Objekte. `ownerUserId` sagt, in
 * wessen Namen die Regel läuft: sein Sichtbarkeitsbereich gilt beim
 * Ausführen, nicht der dessen, der gerade etwas geändert hat.
 *
 * Zwei nullbare Zielspalten statt einer polymorphen: nur so gibt es einen
 * echten Fremdschlüssel, und eine Verkettung verschwindet mit ihrem Objekt.
 */
@Entity('automation_rules')
@Unique('ux_automation_rules_workspace_id_id', ['workspaceId', 'id'])
@Index('ix_automation_rules_dispatch', { synchronize: false })
@Index('ix_automation_rules_target_task', { synchronize: false })
@Index('ix_automation_rules_target_event', { synchronize: false })
@Check('ck_automation_rules_scope', `scope IN ('GLOBAL', 'OBJECT')`)
@Check('ck_automation_rules_entity_type', `entity_type IN ('TASK', 'EVENT')`)
@Check('ck_automation_rules_name', `length(btrim(name)) BETWEEN 1 AND 200`)
@Check(
  'ck_automation_rules_scope_target',
  `(scope = 'OBJECT') = (num_nonnulls(target_task_id, target_event_id) = 1)`,
)
@Check(
  'ck_automation_rules_target_matches_type',
  `(target_task_id IS NULL OR entity_type = 'TASK') AND (target_event_id IS NULL OR entity_type = 'EVENT')`,
)
@Check(
  'ck_automation_rules_trigger_type',
  `trigger_type IN ('STATUS_CHANGED', 'TASK_COMPLETED', 'EVENT_STATUS_CHANGED', 'ENTITY_CREATED', 'FIELD_CHANGED', 'DATE_REACHED', 'BEFORE_DEADLINE', 'EVENT_ENDED')`,
)
@Check(
  'ck_automation_rules_trigger_config',
  `jsonb_typeof(trigger_config) = 'object' AND trigger_config->>'type' = trigger_type`,
)
@Check(
  'ck_automation_rules_condition_tree',
  `condition_tree IS NULL OR jsonb_typeof(condition_tree) = 'object'`,
)
@Check('ck_automation_rules_failures', `consecutive_failures >= 0`)
export class AutomationRule extends SoftDeletableEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid', nullable: true })
  ownerUserId: string | null

  @Column({ type: 'text', enum: RULE_SCOPES })
  scope: RuleScope

  @Column({ type: 'text', enum: AUTOMATION_ENTITY_TYPES })
  entityType: AutomationEntityType

  @Column({ type: 'uuid', nullable: true })
  targetTaskId: string | null

  @Column({ type: 'uuid', nullable: true })
  targetEventId: string | null

  @Column({ type: 'text' })
  name: string

  @Column({ type: 'boolean', default: true })
  enabled: boolean

  /** Als Spalte für den Index des Dispatchers; ein CHECK hält sie mit der Konfiguration gleich. */
  @Column({ type: 'text', enum: AUTOMATION_TRIGGERS })
  triggerType: AutomationTrigger

  @Column({ type: 'jsonb' })
  triggerConfig: TriggerConfig

  /** `null` = keine Bedingung. */
  @Column({ type: 'jsonb', nullable: true })
  conditionTree: ConditionNode | null

  /** Ob Änderungen anderer Regeln diese Regel auslösen dürfen. */
  @Column({ type: 'boolean', default: false })
  reactToAutomation: boolean

  /**
   * Seit wann die Regel in ihrer jetzigen Form scharf ist. Zeitauslöser
   * feuern nicht rückwirkend für Zeitpunkte davor — neu gesetzt beim
   * Einschalten und bei jeder Änderung des Auslösers.
   */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  armedAt: Date

  @Column({ type: 'numeric', precision: 20, scale: 10, default: 0 })
  sortOrder: string

  /** Nach fünf Fehlschlägen in Folge schaltet sich die Regel sichtbar ab. */
  @Column({ type: 'integer', default: 0 })
  consecutiveFailures: number

  @Column({ type: 'text', nullable: true })
  lastError: string | null

  @Column({ type: 'timestamptz', nullable: true })
  lastRunAt: Date | null

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'owner_user_id' })
  owner: User | null

  @ManyToOne(() => Task, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'target_task_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  targetTask: Task | null

  @ManyToOne(() => Event, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'target_event_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  targetEvent: Event | null

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
