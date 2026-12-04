import type { AutomationEntityType, ChangeOrigin, TriggerSignal } from '@planner/shared'
import { AUTOMATION_ENTITY_TYPES, CHANGE_ORIGINS } from '@planner/shared'
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm'
import { User } from '../users/user.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Der Outbox-Eintrag einer Änderung: er löst den Dispatcher aus.
 *
 * Er steht in **derselben Transaktion** wie die Änderung selbst und ist damit
 * genau dann da, wenn die Änderung da ist. Ein Auftrag an die Warteschlange
 * direkt aus dem Schreibpfad ginge beim Absturz zwischen Commit und Auftrag
 * verloren — oder liefe, obwohl die Änderung zurückgerollt wurde.
 *
 * EIN Schreibvorgang = EINE Zeile = mehrere Signale. So läuft jede Regel
 * höchstens einmal je Benutzeraktion.
 */
@Entity('automation_outbox')
@Index('ix_automation_outbox_pending', { synchronize: false })
@Check('ck_automation_outbox_origin', `origin IN ('USER', 'RULE', 'SYSTEM')`)
@Check('ck_automation_outbox_entity_type', `entity_type IN ('TASK', 'EVENT')`)
@Check('ck_automation_outbox_signals', `jsonb_typeof(signals) = 'array'`)
@Check(
  'ck_automation_outbox_entity_snapshot',
  `entity_snapshot IS NULL OR jsonb_typeof(entity_snapshot) = 'object'`,
)
export class AutomationOutbox {
  @PrimaryGeneratedColumn('uuid')
  id: string

  /** Arbeitsbereich des **Objekts**, nicht des Handelnden. */
  @Column({ type: 'uuid' })
  workspaceId: string

  /** `null` nur bei Zeitauslösern. */
  @Column({ type: 'uuid', nullable: true })
  actorUserId: string | null

  @Column({ type: 'text', enum: AUTOMATION_ENTITY_TYPES })
  entityType: AutomationEntityType

  @Column({ type: 'uuid' })
  entityId: string

  @Column({ type: 'jsonb' })
  signals: TriggerSignal[]

  @Column({ type: 'text', enum: CHANGE_ORIGINS, default: 'USER' })
  origin: ChangeOrigin

  @Column({ type: 'uuid' })
  cascadeId: string

  @Column({ type: 'integer', default: 0 })
  cascadeDepth: number

  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  cascadeRuleChain: string[]

  /** Die Live-Sitzung der auslösenden Anfrage — für Termin-Vorschläge. */
  @Column({ type: 'text', nullable: true })
  sessionId: string | null

  /** Der Lauf, dessen Aktion diese Änderung erzeugt hat. */
  @Column({ type: 'uuid', nullable: true })
  parentRunId: string | null

  @Column({ type: 'timestamptz', nullable: true })
  claimedAt: Date | null

  @Column({ type: 'timestamptz', nullable: true })
  processedAt: Date | null

  @Column({ type: 'integer', default: 0 })
  attempts: number

  @Column({ type: 'text', nullable: true })
  lastError: string | null

  /**
   * Der Objektzustand des ersten Versuchs. Jeder Wiederanlauf wertet gegen
   * ihn aus — sonst entschiede eine Regel beim zweiten Versuch anders, weil
   * eine andere Regel das Objekt inzwischen verändert hat.
   */
  @Column({ type: 'jsonb', nullable: true })
  entitySnapshot: Record<string, unknown> | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'actor_user_id' })
  actor: User | null

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
