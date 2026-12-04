import type {
  AutomationEntityType,
  AutomationTrigger,
  RunStatus,
  RunStopReason,
} from '@planner/shared'
import { AUTOMATION_ENTITY_TYPES, RUN_STATUSES, RUN_STOP_REASONS } from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { User } from '../users/user.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { AutomationRule } from './automation-rule.entity'

/**
 * Ein Lauf: eine Regel, einmal ausgewertet für ein Objekt.
 *
 * `workspaceId` ist der Mandant des **Objekts**: wer dort arbeitet, sieht,
 * was an seinen Daten automatisch geschah.
 *
 * Name und Auslöser werden kopiert, damit das Protokoll lesbar bleibt, auch
 * wenn die Regel längst gelöscht ist. Alle `SET NULL`-Schlüssel sind
 * einspaltig — ein zusammengesetzter würde `workspace_id` mitnullen.
 */
@Entity('automation_runs')
@Unique('ux_automation_runs_workspace_id_id', ['workspaceId', 'id'])
@Unique('ux_automation_runs_outbox_id_rule_id', ['outboxId', 'ruleId'])
@Unique('ux_automation_runs_rule_id_entity_id_fire_slot', ['ruleId', 'entityId', 'fireSlot'])
@Index('ix_automation_runs_list', { synchronize: false })
@Index('ix_automation_runs_cascade', { synchronize: false })
@Index('ix_automation_runs_entity', { synchronize: false })
@Index('ix_automation_runs_throttle', { synchronize: false })
@Index('ix_automation_runs_running', { synchronize: false })
@Check(
  'ck_automation_runs_status',
  `status IN ('RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED', 'BLOCKED')`,
)
@Check('ck_automation_runs_entity_type', `entity_type IN ('TASK', 'EVENT')`)
@Check(
  'ck_automation_runs_stop_reason',
  `stop_reason IS NULL OR stop_reason IN ('REENTRY', 'DEPTH', 'ACTIONS', 'OBJECT_TOUCHES', 'WALLCLOCK', 'THROTTLE', 'SUPPRESSED', 'CONDITIONS', 'ENTITY_GONE', 'NO_ACTOR', 'NO_ACCESS', 'TOO_LATE', 'RESTART')`,
)
@Check(
  'ck_automation_runs_stopped',
  `(status IN ('SKIPPED', 'BLOCKED')) = (stop_reason IS NOT NULL)`,
)
@Check('ck_automation_runs_error', `(status = 'FAILED') = (error_message IS NOT NULL)`)
@Check('ck_automation_runs_finished', `(status = 'RUNNING') = (finished_at IS NULL)`)
@Check('ck_automation_runs_undone', `undone_by_user_id IS NULL OR undone_at IS NOT NULL`)
@Check('ck_automation_runs_depth', `depth >= 0`)
@Check(
  'ck_automation_runs_missed_count',
  `missed_count IS NULL OR (missed_count > 0 AND stop_reason = 'TOO_LATE')`,
)
export class AutomationRun extends BaseEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  /** `null`, wenn die Regel inzwischen gelöscht ist — der Lauf bleibt. */
  @Column({ type: 'uuid', nullable: true })
  ruleId: string | null

  @Column({ type: 'text' })
  ruleName: string

  @Column({ type: 'uuid' })
  cascadeId: string

  @Column({ type: 'uuid', nullable: true })
  parentRunId: string | null

  /** Die Outbox-Zeile, aus der dieser Lauf stammt — der Wiederanlauf-Riegel. */
  @Column({ type: 'uuid', nullable: true })
  outboxId: string | null

  @Column({ type: 'integer', default: 0 })
  depth: number

  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  ruleChain: string[]

  @Column({ type: 'text' })
  triggerType: AutomationTrigger

  @Column({ type: 'text', enum: AUTOMATION_ENTITY_TYPES })
  entityType: AutomationEntityType

  @Column({ type: 'uuid' })
  entityId: string

  /** Nur bei zeitbasierten Auslösern: der Zeitpunkt, für den der Lauf galt. */
  @Column({ type: 'timestamptz', nullable: true })
  fireSlot: Date | null

  /** Nur am Sammeleintrag `TOO_LATE`: wie viele Auslösungen verfallen sind. */
  @Column({ type: 'integer', nullable: true })
  missedCount: number | null

  @Column({ type: 'text', enum: RUN_STATUSES, default: 'RUNNING' })
  status: RunStatus

  @Column({ type: 'text', enum: RUN_STOP_REASONS, nullable: true })
  stopReason: RunStopReason | null

  @Column({ type: 'text', nullable: true })
  errorMessage: string | null

  /** Wer ausgelöst hat; `null` bei Zeitauslösern. */
  @Column({ type: 'uuid', nullable: true })
  actorUserId: string | null

  /** In wessen Sichtbarkeitsbereich die Aktionen liefen. */
  @Column({ type: 'uuid', nullable: true })
  runAsUserId: string | null

  @Column({ type: 'timestamptz', nullable: true })
  undoneAt: Date | null

  @Column({ type: 'uuid', nullable: true })
  undoneByUserId: string | null

  @Column({ type: 'timestamptz', default: () => 'now()' })
  startedAt: Date

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt: Date | null

  @ManyToOne(() => AutomationRule, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'rule_id' })
  rule: AutomationRule | null

  @ManyToOne(() => AutomationRun, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'parent_run_id' })
  parentRun: AutomationRun | null

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'actor_user_id' })
  actor: User | null

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'run_as_user_id' })
  runAs: User | null

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'undone_by_user_id' })
  undoneBy: User | null

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
