import { type DictationErrorCode } from '@planner/shared'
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
import { User } from '../users/user.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Ausgang eines Laufs. `PENDING` heisst: der Aufruf läuft (oder ist
 * abgestürzt). Zum Tageslimit zählen `PENDING`, `OK`, `REFUSED`,
 * `UNPARSABLE`, `MAX_TOKENS` und `TIMEOUT`; `NOT_SENT` und `ERROR` nicht.
 */
export const DICTATION_RUN_OUTCOMES = [
  'PENDING',
  'OK',
  'REFUSED',
  'UNPARSABLE',
  'MAX_TOKENS',
  'TIMEOUT',
  'NOT_SENT',
  'ERROR',
] as const
export type DictationRunOutcome = (typeof DICTATION_RUN_OUTCOMES)[number]

/**
 * Ein Aufruf von Claude pro `parseId`: Protokoll, Tageslimit, Kosten.
 *
 * Kein Diktattext, keine Entwürfe; aufbewahrte Diktate stehen getrennt davon
 * in `dictation_samples`. Geschrieben wird mit rohem SQL im
 * Diktat-Dienst; die Entität beschreibt das Schema für `schema:log`.
 */
@Entity('dictation_runs')
@Unique('ux_dictation_runs_parse_id', ['parseId'])
@Index('ix_dictation_runs_created_at', ['createdAt'])
@Check(
  'ck_dictation_runs_outcome',
  `outcome IN ('PENDING', 'OK', 'REFUSED', 'UNPARSABLE', 'MAX_TOKENS', 'TIMEOUT', 'NOT_SENT', 'ERROR')`,
)
@Check('ck_dictation_runs_finished', `(outcome = 'PENDING') = (finished_at IS NULL)`)
@Check('ck_dictation_runs_error_code', `error_code IS NULL OR error_code LIKE 'DICTATION\\_%'`)
@Check(
  'ck_dictation_runs_tokens',
  `(input_tokens IS NULL OR input_tokens >= 0) AND (output_tokens IS NULL OR output_tokens >= 0)`,
)
@Check(
  'ck_dictation_runs_lengths',
  `length(model) <= 100 AND length(coalesce(stop_reason, '')) <= 100 AND length(coalesce(request_id, '')) <= 200`,
)
export class DictationRun {
  @PrimaryGeneratedColumn('uuid')
  id: string

  /** Vom Gerät pro Aufteilen-Vorgang erzeugt; dieselbe parseId holt dasselbe Ergebnis. */
  @Column({ type: 'uuid' })
  parseId: string

  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  userId: string

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt: Date | null

  @Column({ type: 'text', default: 'PENDING', enum: DICTATION_RUN_OUTCOMES })
  outcome: DictationRunOutcome

  /** Der Code, den das Gerät bekam; eine Wiederholung derselben parseId bekommt denselben. */
  @Column({ type: 'text', nullable: true })
  errorCode: DictationErrorCode | null

  /** Mit welchem Modell gerechnet wurde (spätere Monatssumme). */
  @Column({ type: 'text' })
  model: string

  @Column({ type: 'text', nullable: true })
  stopReason: string | null

  @Column({ type: 'integer', nullable: true })
  inputTokens: number | null

  @Column({ type: 'integer', nullable: true })
  outputTokens: number | null

  /** Request-ID von Anthropic, für Rückfragen dort. */
  @Column({ type: 'text', nullable: true })
  requestId: string | null

  /** Prüfsummen von Anleitung und Schema dieses Aufrufs (`samples/dictation-fingerprint.ts`). */
  @Column({ type: 'text', nullable: true })
  promptHash: string | null

  @Column({ type: 'text', nullable: true })
  schemaHash: string | null

  /** Wann daraus eine Probe entstand (`dictation_samples`); eine zweite gibt es nie. */
  @Column({ type: 'timestamptz', nullable: true })
  sampledAt: Date | null

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User
}
