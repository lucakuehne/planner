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
import { AutomationRun } from '../automation/automation-run.entity'
import { User } from '../users/user.entity'
import { Workspace } from '../workspaces/workspace.entity'

export const ACTIVITY_ENTITY_TYPES = [
  'TASK',
  'EVENT',
  'COMMENT',
  'EVENT_SERIES',
  'AUTOMATION_RULE',
  'TEMPLATE',
  'SHOP',
  'PROCUREMENT_ITEM',
  'SHIPMENT',
] as const
export type ActivityEntityType = (typeof ACTIVITY_ENTITY_TYPES)[number]

/** Eine einzelne Feldaenderung im Protokoll. */
export interface ActivityChange {
  field: string
  from: unknown
  to: unknown
}

/**
 * Automatischer Verlauf.
 *
 * Bei einer Automatisierungs-Engine praktisch Pflicht: ohne Protokoll sucht
 * man Aenderungen blind. Bewusst ohne `updated_at` - Protokolleintraege
 * werden nie veraendert.
 */
@Entity('activity_log')
@Index('ix_activity_log_entity', { synchronize: false })
@Index('ix_activity_log_automation_run', { synchronize: false })
@Check(
  'ck_activity_log_entity_type',
  `entity_type IN ('TASK', 'EVENT', 'COMMENT', 'EVENT_SERIES', 'AUTOMATION_RULE', 'TEMPLATE', 'SHOP', 'PROCUREMENT_ITEM', 'SHIPMENT')`,
)
export class ActivityLog {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'text', enum: ACTIVITY_ENTITY_TYPES })
  entityType: ActivityEntityType

  @Column({ type: 'uuid' })
  entityId: string

  /** z.B. `created`, `updated`, `completed`, `restored`, `commented`. */
  @Column({ type: 'text' })
  action: string

  @Column({ type: 'uuid', nullable: true })
  actorUserId: string | null

  /** Ohne Datenbank-Vorgabe: der Wert wird beim Schreiben immer gesetzt. */
  @Column({ type: 'jsonb' })
  changes: ActivityChange[]

  /**
   * Der Lauf, dessen Aktion diese Änderung erzeugt hat.
   *
   * Ohne ihn sähe eine Regeländerung im Verlauf aus wie eine Handänderung
   * dessen, in dessen Namen die Regel lief.
   */
  @Column({ type: 'uuid', nullable: true })
  automationRunId: string | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'actor_user_id' })
  actor: User | null

  /** Einspaltig: ein zusammengesetztes `SET NULL` nullte `workspace_id` mit. */
  @ManyToOne(() => AutomationRun, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'automation_run_id' })
  automationRun: AutomationRun | null

  /**
   * Mandantenbindung.
   *
   * Als Beziehung deklariert und nicht nur als Spalte, damit TypeORM den
   * Fremdschluessel kennt - sonst wuerde ein spaeteres `migration:generate`
   * eine Migration erzeugen, die ihn entfernt.
   */
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
