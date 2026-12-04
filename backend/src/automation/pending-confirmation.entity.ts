import type { AutomationEntityType, EventPrefill, PendingStatus } from '@planner/shared'
import { AUTOMATION_ENTITY_TYPES, PENDING_STATUSES } from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { Event } from '../events/event.entity'
import { User } from '../users/user.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { AutomationRule } from './automation-rule.entity'
import { AutomationRun } from './automation-run.entity'

/**
 * Ein Auftrag „Zu bestätigen": eine Regel schlägt einen Termin vor, und ein
 * Mensch legt ihn an — oder verwirft ihn.
 *
 * `OPEN` ist der **Ruhezustand**, nicht ein Übergang: ein Auftrag, den gerade
 * kein Browsertab anzeigt, bleibt offen und wartet in der Liste. `OFFERED`
 * heisst nur, dass eine bestimmte Sitzung den Dialog gerade zeigt.
 *
 * Der Kaskadenzustand reist mit. Sonst wäre jeder Termin-Vorschlag ein
 * Schlupfloch durch den Schleifenschutz: der bestätigte Termin würde als
 * frische Benutzeraktion gemeldet und begänne eine neue Kaskade.
 */
@Entity('pending_confirmations')
@Unique('ux_pending_confirmations_workspace_id_id', ['workspaceId', 'id'])
@Unique('ux_pending_confirmations_run_id_action_position', ['runId', 'actionPosition'])
@Index('ix_pending_confirmations_user', { synchronize: false })
@Index('ix_pending_confirmations_reaper', { synchronize: false })
@Check('ck_pending_confirmations_kind', `kind = 'CREATE_EVENT'`)
@Check(
  'ck_pending_confirmations_status',
  `status IN ('OPEN', 'OFFERED', 'COMPLETED', 'DISMISSED', 'EXPIRED')`,
)
@Check('ck_pending_confirmations_payload', `jsonb_typeof(payload) = 'object'`)
@Check('ck_pending_confirmations_source_entity_type', `source_entity_type IN ('TASK', 'EVENT')`)
@Check('ck_pending_confirmations_offered', `status <> 'OFFERED' OR offered_session_id IS NOT NULL`)
@Check(
  'ck_pending_confirmations_resolved',
  `(status IN ('COMPLETED', 'DISMISSED', 'EXPIRED')) = (resolved_at IS NOT NULL)`,
)
@Check('ck_pending_confirmations_completed', `completed_entity_id IS NULL OR status = 'COMPLETED'`)
export class PendingConfirmation extends BaseEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  runId: string

  @Column({ type: 'integer' })
  actionPosition: number

  @Column({ type: 'uuid', nullable: true })
  ruleId: string | null

  @Column({ type: 'text' })
  ruleName: string

  /** Wem der Auftrag gilt: wer ausgelöst hat. */
  @Column({ type: 'uuid' })
  userId: string

  @Column({ type: 'text', default: 'CREATE_EVENT' })
  kind: 'CREATE_EVENT'

  @Column({ type: 'jsonb' })
  payload: EventPrefill

  @Column({ type: 'uuid' })
  cascadeId: string

  @Column({ type: 'integer' })
  cascadeDepth: number

  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  cascadeRuleChain: string[]

  @Column({ type: 'text', enum: AUTOMATION_ENTITY_TYPES })
  sourceEntityType: AutomationEntityType

  @Column({ type: 'uuid' })
  sourceEntityId: string

  @Column({ type: 'text', enum: PENDING_STATUSES, default: 'OPEN' })
  status: PendingStatus

  @Column({ type: 'text', nullable: true })
  offeredSessionId: string | null

  @Column({ type: 'timestamptz', nullable: true })
  offeredAt: Date | null

  @Column({ type: 'uuid', nullable: true })
  completedEntityId: string | null

  @Column({ type: 'timestamptz', nullable: true })
  resolvedAt: Date | null

  @Column({ type: 'timestamptz' })
  expiresAt: Date

  @ManyToOne(() => AutomationRun, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'run_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  run: AutomationRun

  @ManyToOne(() => AutomationRule, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'rule_id' })
  rule: AutomationRule | null

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User

  /** Einspaltig: der Papierkorb löscht Termine endgültig. */
  @ManyToOne(() => Event, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'completed_entity_id' })
  completedEntity: Event | null

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
