import type {
  CalendarUnit,
  RecurrenceEntityType,
  RecurrenceMode,
  EventPrototype,
  TaskPrototype,
} from '@planner/shared'
import { RECURRENCE_ENTITY_TYPES, RECURRENCE_MODES } from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Eine Serie: die Regel und der Prototyp, aus dem ihre Instanzen entstehen.
 *
 * **Ohne `deleted_at`.** Serien gehen nicht in den Papierkorb. „Alle löschen"
 * löst zuerst die Ausweichzeilen aus der Serie — sie werden Einzeltermine und
 * landen als solche im Papierkorb — und entfernt danach die Serie hart. Der
 * Fremdschlüssel `ON DELETE RESTRICT` an `events` erzwingt genau diese
 * Reihenfolge. Eine wiederherstellbare Serie ohne ihre Instanzen wäre eine
 * Regel ohne Gegenstand.
 */
@Entity('recurrence_series')
@Unique('ux_recurrence_series_workspace_id_id', ['workspaceId', 'id'])
@Index('ix_recurrence_series_window', ['workspaceId', 'anchorStartAt'])
@Check('ck_recurrence_series_entity_type', `entity_type IN ('TASK', 'EVENT')`)
@Check('ck_recurrence_series_mode', `mode IN ('RRULE', 'AFTER_COMPLETION')`)
@Check('ck_recurrence_series_task_mode', `entity_type <> 'TASK' OR mode = 'AFTER_COMPLETION'`)
@Check(
  'ck_recurrence_series_mode_fields',
  `(mode = 'RRULE' AND rrule IS NOT NULL AND after_completion_count IS NULL AND after_completion_unit IS NULL) OR (mode = 'AFTER_COMPLETION' AND rrule IS NULL AND after_completion_count IS NOT NULL AND after_completion_unit IS NOT NULL)`,
)
@Check(
  'ck_recurrence_series_after_completion_unit',
  `after_completion_unit IS NULL OR after_completion_unit IN ('DAY', 'WEEK', 'MONTH', 'YEAR')`,
)
@Check(
  'ck_recurrence_series_after_completion_count',
  `after_completion_count IS NULL OR after_completion_count BETWEEN 1 AND 365`,
)
@Check('ck_recurrence_series_rrule_no_end', `rrule IS NULL OR rrule !~* '(COUNT|UNTIL)='`)
@Check('ck_recurrence_series_anchor_order', `anchor_end_at >= anchor_start_at`)
@Check('ck_recurrence_series_ends_after_anchor', `ends_at IS NULL OR ends_at > anchor_start_at`)
@Check(
  'ck_recurrence_series_no_self_split',
  `split_from_series_id IS NULL OR split_from_series_id <> id`,
)
export class RecurrenceSeries extends BaseEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'text', enum: RECURRENCE_ENTITY_TYPES })
  entityType: RecurrenceEntityType

  @Column({ type: 'text', enum: RECURRENCE_MODES })
  mode: RecurrenceMode

  /**
   * Die Regel — **ohne** `DTSTART`, **ohne** `COUNT`, **ohne** `UNTIL`.
   *
   * Der Beginn steht im Anker, das Ende in `endsAt`. Ein CHECK hält es fest:
   * zwei Wahrheiten über das Serienende sind die Quelle der klassischen
   * Serienfehler.
   */
  @Column({ type: 'text', nullable: true })
  rrule: string | null

  /** Nur bei `AFTER_COMPLETION`: „6 Wochen nach dem Abhaken". */
  @Column({ type: 'integer', nullable: true })
  afterCompletionCount: number | null

  @Column({ type: 'text', nullable: true })
  afterCompletionUnit: CalendarUnit | null

  /**
   * Die **Phase** der Regel: Uhrzeit und Bezugspunkt, von dem `INTERVAL`
   * zählt. Nicht zwingend die erste lebende Instanz — die erste kann
   * gestrichen sein.
   */
  @Column({ type: 'timestamptz' })
  anchorStartAt: Date

  /** Das Ende des Ankers. Seine Länge gilt für alle Instanzen. */
  @Column({ type: 'timestamptz' })
  anchorEndAt: Date

  /**
   * Die Zeitzone, in der die Uhrzeit der Serie gemeint ist.
   *
   * Der Grund, warum die Expansion nicht auf Zeitstempeln rechnen kann: „jeden
   * Montag 09:00" heisst 09:00 Ortszeit, und über die Zeitumstellung hinweg
   * ist das ein anderer UTC-Zeitpunkt.
   */
  @Column({ type: 'text' })
  anchorTimezone: string

  /** **Exklusive** Obergrenze. Die einzige Wahrheit über das Serienende. */
  @Column({ type: 'timestamptz', nullable: true })
  endsAt: Date | null

  /** Die Feldwerte, aus denen jede nicht abweichende Instanz entsteht. */
  @Column({ type: 'jsonb' })
  prototype: EventPrototype | TaskPrototype

  /** Woher ein „ab hier"-Schnitt kam — nur zur Nachvollziehbarkeit. */
  @Column({ type: 'uuid', nullable: true })
  splitFromSeriesId: string | null

  /**
   * Einspaltig und bewusst nicht mandantensicher zusammengesetzt: ein
   * zusammengesetztes `ON DELETE SET NULL` würde `workspace_id` mitnullen und
   * an dessen `NOT NULL` scheitern — erst im Betrieb und dann unerklärlich.
   */
  @ManyToOne(() => RecurrenceSeries, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'split_from_series_id' })
  splitFrom: RecurrenceSeries | null

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
