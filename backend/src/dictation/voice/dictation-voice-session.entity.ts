import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm'
import { User } from '../../users/user.entity'
import { Workspace } from '../../workspaces/workspace.entity'

/**
 * Eine Aufnahme mit dem Mikrofon (`docs/spec-diktat-stimme.md`, 4.4): wer,
 * wann, wie viele Sekunden reserviert und wie viele gemeldet.
 *
 * Kein Token, kein Text, keine Stichwörter. Gezählt wird
 * `COALESCE(reported_seconds, reserved_seconds)` über den Zürcher Tag.
 * Geschrieben wird mit rohem SQL (`DictationVoiceUsageService`); die Entität
 * beschreibt das Schema für `schema:log`.
 */
@Entity('dictation_voice_sessions')
@Index('ix_dictation_voice_sessions_created_at', ['createdAt'])
@Check('ck_dictation_voice_sessions_reserved', `reserved_seconds BETWEEN 1 AND 3600`)
@Check(
  'ck_dictation_voice_sessions_reported',
  `reported_seconds IS NULL OR reported_seconds BETWEEN 0 AND 3630`,
)
@Check(
  'ck_dictation_voice_sessions_report_pair',
  `(reported_seconds IS NULL) = (reported_at IS NULL)`,
)
export class DictationVoiceSession {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  userId: string

  /** Zeitpunkt der Token-Ausgabe (Uhr des Diktats); bestimmt den Zürcher Tag. */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt: Date

  /** Erlaubte Dauer dieser Aufnahme; zählt, bis eine Meldung kommt. */
  @Column({ type: 'integer' })
  reservedSeconds: number

  /** Gemeldete Tondauer (erste Meldung, gekappt); ersetzt die Reservierung. */
  @Column({ type: 'integer', nullable: true })
  reportedSeconds: number | null

  @Column({ type: 'timestamptz', nullable: true })
  reportedAt: Date | null

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User
}
