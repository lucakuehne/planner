import { type DictationResultPayload } from '@planner/shared'
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm'
import { User } from '../users/user.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { DictationRun } from './dictation-run.entity'

/**
 * Das Ergebnis eines Laufs, 24 Stunden abholbar (`expires_at`).
 *
 * Gelesen wird nur mit `parse_id`, eigenem `workspace_id` und
 * `expires_at > now()`. Der stündliche Auftrag `dictation.cleanup` löscht
 * Abgelaufenes.
 */
@Entity('dictation_results')
@Index('ix_dictation_results_expires_at', ['expiresAt'])
@Check('ck_dictation_results_expires_at', `expires_at > created_at`)
@Check('ck_dictation_results_payload', `jsonb_typeof(payload) = 'object'`)
export class DictationResult {
  @PrimaryColumn('uuid')
  parseId: string

  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  userId: string

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  @Column({ type: 'timestamptz' })
  expiresAt: Date

  /** `dictationResultPayloadSchema`: Karten, `truncated`, `dictatedAt`, `today`. */
  @Column({ type: 'jsonb' })
  payload: DictationResultPayload

  @ManyToOne(() => DictationRun, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'parse_id', referencedColumnName: 'parseId' })
  run: DictationRun

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User
}
