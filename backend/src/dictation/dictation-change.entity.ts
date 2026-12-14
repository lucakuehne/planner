import { DICTATION_ENTITY_KINDS, type DictationEntityKind } from '@planner/shared'
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryColumn,
} from 'typeorm'
import { User } from '../users/user.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { DictationEntry } from './dictation-entry.entity'

/**
 * Ergebnis und Rückgängig-Angaben einer Änderung per Diktat
 * (`docs/spec-diktat-aendern.md`, 12 und 13).
 *
 * `undo` trägt die berührten Felder, «vorher» und «nachher» und je Operation
 * einen Zusatz (angehängte Notiz, Serienvorkommen, Läden eines Artikels).
 * Nach 24 Stunden setzt der Aufräumauftrag `undo` auf `NULL`; die Zeile
 * bleibt für die Idempotenz des Übernehmens.
 */
@Entity('dictation_changes')
@Index('ix_dictation_changes_expires', ['undoExpiresAt'], { where: 'undo IS NOT NULL' })
@Check('ck_dictation_changes_entity_kind', `entity_kind IN ('TASK', 'EVENT', 'ITEM', 'SHIPMENT')`)
@Check('ck_dictation_changes_entity_key', `length(entity_key) <= 120`)
@Check('ck_dictation_changes_op', `op IN ('UPDATE', 'DONE', 'DELETE')`)
@Check('ck_dictation_changes_status', `status IN ('CHANGED', 'DONE', 'DELETED')`)
@Check('ck_dictation_changes_undo', `undo IS NULL OR jsonb_typeof(undo) = 'object'`)
@Check(
  'ck_dictation_changes_undo_status',
  `undo_status IS NULL OR undo_status IN ('UNDONE', 'ALREADY', 'CONFLICT', 'GONE', 'EXPIRED', 'FAILED')`,
)
export class DictationChange {
  @PrimaryColumn('uuid')
  entryId: string

  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  userId: string

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  @Column({ type: 'text', enum: DICTATION_ENTITY_KINDS })
  entityKind: DictationEntityKind

  /** UUID oder Instanzschlüssel eines Serienvorkommens. */
  @Column({ type: 'text' })
  entityKey: string

  @Column({ type: 'text' })
  op: 'UPDATE' | 'DONE' | 'DELETE'

  @Column({ type: 'text' })
  status: 'CHANGED' | 'DONE' | 'DELETED'

  /** Schon im Zielzustand, nichts geändert. */
  @Column({ type: 'boolean', default: false })
  noop: boolean

  @Column({ type: 'jsonb', nullable: true })
  undo: Record<string, unknown> | null

  @Column({ type: 'timestamptz' })
  undoExpiresAt: Date

  @Column({ type: 'timestamptz', nullable: true })
  undoneAt: Date | null

  @Column({ type: 'text', nullable: true })
  undoStatus: string | null

  @OneToOne(() => DictationEntry, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'entry_id' })
  entry: DictationEntry

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User
}
