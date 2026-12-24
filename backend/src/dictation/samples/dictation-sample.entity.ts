import {
  type DictationModelEntry,
  type DictationSampleCard,
  type DictationSampleSource,
} from '@planner/shared'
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
import { User } from '../../users/user.entity'
import { Workspace } from '../../workspaces/workspace.entity'
import { DictationRun } from '../dictation-run.entity'

/**
 * Ein aufbewahrtes Diktat: Volltext, Antwort der KI und was daraus wurde
 * (`docs/entwurf-mehrteilige-aufgaben.md`, 9.2).
 *
 * Sichtbar nur für die Person selbst, auch nicht für Verwalter. Der Inhalt
 * kommt nie ins Protokoll. Gelesen und geschrieben wird mit rohem SQL im
 * `DictationSamplesService`.
 */
@Entity('dictation_samples')
@Unique('ux_dictation_samples_parse_id', ['parseId'])
@Index('ix_dictation_samples_owner', ['workspaceId', 'userId', 'createdAt'])
@Index('ix_dictation_samples_expiry', ['createdAt'], { where: 'NOT keep' })
@Check('ck_dictation_samples_source', `source IN ('setting', 'manual')`)
@Check(
  'ck_dictation_samples_json',
  `jsonb_typeof(model_output) = 'array' AND jsonb_typeof(outcome) = 'array'`,
)
@Check('ck_dictation_samples_lengths', `length(text) <= 4000 AND length(coalesce(note, '')) <= 500`)
@Check('ck_dictation_samples_eval_case', `NOT (eval_case AND answer)`)
export class DictationSample {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  userId: string

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** Die Prüfliste auf dem Gerät (kann mehrere Texte umfassen). */
  @Column({ type: 'uuid' })
  dictationId: string

  @Column({ type: 'uuid' })
  parseId: string

  @Column({ type: 'text' })
  text: string

  /** Der wirksame Zeitpunkt des Diktats («morgen» rechnet ab hier). */
  @Column({ type: 'timestamptz' })
  referenceAt: Date

  @Column({ type: 'text' })
  timeZone: string

  @Column({ type: 'text' })
  model: string

  /** Prüfsummen von Anleitung und Schema zur Zeit des Aufrufs. */
  @Column({ type: 'text', nullable: true })
  promptHash: string | null

  @Column({ type: 'text', nullable: true })
  schemaHash: string | null

  /** Die Einträge der KI in der flachen Form, in derselben Reihenfolge wie `outcome`. */
  @Column({ type: 'jsonb' })
  modelOutput: DictationModelEntry[]

  @Column({ type: 'jsonb' })
  outcome: DictationSampleCard[]

  @Column({ type: 'text' })
  source: DictationSampleSource

  @Column({ type: 'text', nullable: true })
  note: string | null

  /** «Antwort sagen» im Vervollständigen; taugt nicht als Messfall. */
  @Column({ type: 'boolean', default: false })
  answer: boolean

  /** Vom automatischen Löschen ausgenommen. */
  @Column({ type: 'boolean', default: false })
  keep: boolean

  @Column({ type: 'boolean', default: false })
  evalCase: boolean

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
