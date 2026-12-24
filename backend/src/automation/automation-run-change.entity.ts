import type { RunChangeOp, UndoState } from '@planner/shared'
import { RUN_CHANGE_OPS, UNDO_STATES } from '@planner/shared'
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm'
import { Workspace } from '../workspaces/workspace.entity'
import { AutomationRun } from './automation-run.entity'

export const RUN_CHANGE_ENTITY_TYPES = [
  'TASK',
  'EVENT',
  'COMMENT',
  'NOTIFICATION',
  'PENDING_CONFIRMATION',
] as const
export type RunChangeEntityType = (typeof RUN_CHANGE_ENTITY_TYPES)[number]

/**
 * Eine einzelne Änderung eines Laufs — die Grundlage fürs Zurücksetzen.
 *
 * Ohne `updated_at`: eine Änderung wird nie umgeschrieben, nur ihr
 * Rücksetzzustand wechselt, und der trägt seinen eigenen Zeitstempel.
 *
 * Kein Fremdschlüssel auf das veränderte Objekt: es kann im Papierkorb
 * liegen, und das Protokoll muss es trotzdem benennen können.
 */
@Entity('automation_run_changes')
@Unique('ux_automation_run_changes_workspace_id_id', ['workspaceId', 'id'])
@Unique('ux_automation_run_changes_run_id_position', ['runId', 'position'])
@Index('ix_automation_run_changes_entity', { synchronize: false })
@Check('ck_automation_run_changes_op', `op IN ('CREATE', 'UPDATE', 'COMMENT', 'NOTIFY', 'OFFER')`)
@Check(
  'ck_automation_run_changes_entity_type',
  `entity_type IN ('TASK', 'EVENT', 'COMMENT', 'NOTIFICATION', 'PENDING_CONFIRMATION')`,
)
@Check('ck_automation_run_changes_field', `(op = 'UPDATE') = (field IS NOT NULL)`)
@Check(
  'ck_automation_run_changes_undo_state',
  `undo_state IN ('UNDOABLE', 'UNDONE', 'NOT_UNDOABLE')`,
)
@Check('ck_automation_run_changes_notify_final', `op <> 'NOTIFY' OR undo_state = 'NOT_UNDOABLE'`)
@Check('ck_automation_run_changes_undone', `(undo_state = 'UNDONE') = (undone_at IS NOT NULL)`)
export class AutomationRunChange {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  runId: string

  /** Die Position und nicht die Id der Aktion: die Id kann verschwinden. */
  @Column({ type: 'integer' })
  actionPosition: number

  @Column({ type: 'integer' })
  position: number

  @Column({ type: 'text', enum: RUN_CHANGE_OPS })
  op: RunChangeOp

  @Column({ type: 'text', enum: RUN_CHANGE_ENTITY_TYPES })
  entityType: RunChangeEntityType

  @Column({ type: 'uuid' })
  entityId: string

  /** Nur bei `UPDATE`. */
  @Column({ type: 'text', nullable: true })
  field: string | null

  /**
   * `jsonb`, nicht `text`: Zahl, Wahrheitswert und leerer Wert müssen beim
   * Zurücksetzen unterscheidbar wiederkommen.
   */
  @Column({ type: 'jsonb', nullable: true })
  before: unknown

  @Column({ type: 'jsonb', nullable: true })
  after: unknown

  /**
   * Nur beim Statuswechsel einer erledigten Aufgabe: wann sie erledigt war.
   * Wartezeiten zählen ab da, auch nach dem Rückgängigmachen.
   */
  @Column({ type: 'timestamptz', nullable: true })
  completedBefore: Date | null

  @Column({ type: 'text', enum: UNDO_STATES, default: 'UNDOABLE' })
  undoState: UndoState

  @Column({ type: 'timestamptz', nullable: true })
  undoneAt: Date | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  @ManyToOne(() => AutomationRun, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'run_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  run: AutomationRun

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
