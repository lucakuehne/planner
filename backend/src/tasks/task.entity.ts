import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
  VersionColumn,
} from 'typeorm'
import type { CompletenessField } from '@planner/shared'
import { BaseEntity, SoftDeletableEntity } from '../database/base.entity'
import { RecurrenceSeries } from '../recurrence/recurrence-series.entity'
import { Status } from '../status-sets/status.entity'
import { User } from '../users/user.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Eine Aufgabe.
 *
 * Kern sind die **vier Datumsfelder** statt der üblichen zwei. Sie sind
 * Randbedingungen der Planung, keine Zeitpunkte, und werden auf lokale
 * Mitternacht normalisiert gespeichert.
 *
 * `latestEndAt` ist eine **exklusive** Grenze (Folgetag 00:00 Ortszeit) und
 * bewusst nicht 23:59:59: sonst laufen Vergleiche an Zeitumstellungstagen und
 * Monatsgrenzen um genau eine Sekunde daneben.
 */
@Entity('tasks')
@Unique('ux_tasks_workspace_id_id', ['workspaceId', 'id'])
@Index('ix_tasks_parent', { synchronize: false })
@Index('ix_tasks_status', { synchronize: false })
@Index('ix_tasks_due', { synchronize: false })
@Index('ix_tasks_assignee', { synchronize: false })
@Index('ix_tasks_search', { synchronize: false })
@Check('ck_tasks_title_length', `length(btrim(title)) BETWEEN 1 AND 500`)
@Check(
  'ck_tasks_estimated_duration',
  `estimated_duration_minutes IS NULL OR (estimated_duration_minutes > 0 AND estimated_duration_minutes <= 144000)`,
)
@Check(
  'ck_tasks_actual_duration',
  `actual_duration_minutes IS NULL OR (actual_duration_minutes > 0 AND actual_duration_minutes <= 144000)`,
)
@Check(
  'ck_tasks_date_order_start',
  `earliest_start_at IS NULL OR latest_start_at IS NULL OR earliest_start_at <= latest_start_at`,
)
@Check(
  'ck_tasks_date_order_end',
  `latest_start_at IS NULL OR latest_end_at IS NULL OR latest_start_at <= latest_end_at`,
)
@Check(
  'ck_tasks_date_order_span',
  `earliest_start_at IS NULL OR latest_end_at IS NULL OR earliest_start_at <= latest_end_at`,
)
@Check('ck_tasks_no_self_parent', `parent_task_id IS DISTINCT FROM id`)
@Check('ck_tasks_series_pair', `(series_id IS NULL) = (series_occurrence_start IS NULL)`)
@Index('ux_tasks_series_occurrence', { synchronize: false })
@Index('ux_tasks_open_series_instance', { synchronize: false })
@Index('ix_tasks_shop', { synchronize: false })
@Index('ix_tasks_ready_notice', { synchronize: false })
@Index('ix_tasks_template', { synchronize: false })
export class Task extends SoftDeletableEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  /** Genau eine Ebene tief — per Datenbank-Trigger erzwungen. */
  @Column({ type: 'uuid', nullable: true })
  parentTaskId: string | null

  @Column({ type: 'text' })
  title: string

  @Column({ type: 'text', nullable: true })
  descriptionMd: string | null

  @Column({ type: 'uuid' })
  statusId: string

  @Column({ type: 'uuid', nullable: true })
  assigneeUserId: string | null

  /** Frühestens beginnen. */
  @Column({ type: 'timestamptz', nullable: true })
  earliestStartAt: Date | null

  /** Spätestens beginnen — bildet externe Fristen ab, nicht bloss eine Rechnung. */
  @Column({ type: 'timestamptz', nullable: true })
  latestStartAt: Date | null

  /** Spätestens abschliessen. Exklusive Grenze. */
  @Column({ type: 'timestamptz', nullable: true })
  latestEndAt: Date | null

  @Column({ type: 'integer', nullable: true })
  estimatedDurationMinutes: number | null

  /** Ist-Dauer, beim Abhaken abgefragt. Kein Timer, keine Zeiteinträge. */
  @Column({ type: 'integer', nullable: true })
  actualDurationMinutes: number | null

  /** Erinnerung X Minuten vor `latestEndAt`. Wirksam ab Stufe 5. */
  @Column({ type: 'integer', nullable: true })
  reminderOffsetMinutes: number | null

  @Column({ type: 'timestamptz', nullable: true })
  completedAt: Date | null

  /**
   * Selbstabschluss: Die Aufgabe hat sich mit ihrem letzten Schritt selbst
   * abgeschlossen. `true` nur, solange sie erledigt ist — wer `completed_at`
   * setzt oder leert, schreibt hier `false`; nur
   * `TasksService.settleParentWithin` schreibt `true`.
   */
  @Column({ type: 'boolean', default: false })
  completedBySteps: boolean

  /**
   * Ende der Wartezeit nach den Vorgängern (`readyAtOf`), gepflegt nur von
   * `recomputeReadiness`. Nie dasselbe wie `earliestStartAt`.
   */
  @Column({ type: 'timestamptz', nullable: true })
  readyAt: Date | null

  /** Die Meldung «ist bereit» zu `readyAt` steht noch aus. */
  @Column({ type: 'boolean', default: false })
  readyNotice: boolean

  /**
   * Die Serie, aus der diese Aufgabe hervorgegangen ist.
   *
   * Anders als bei Terminen sind Aufgaben-Instanzen **echte Zeilen**: eine
   * Aufgabe hat einen Status, Unteraufgaben, Kommentare und Zeitblöcke, und
   * nichts davon liesse sich an einem gerechneten Vorkommen festmachen. In
   * Stufe 3 gibt es Aufgabenserien deshalb nur im Modus „X nach Erledigung" —
   * dort entsteht die nächste Zeile beim Abhaken.
   */
  @Column({ type: 'uuid', nullable: true })
  seriesId: string | null

  @Column({ type: 'timestamptz', nullable: true })
  seriesOccurrenceStart: Date | null

  /**
   * Der Laden eines Einkaufs bzw. eines Abhol- oder Abgabegangs.
   *
   * Schlichte Spalte: der Fremdschlüssel ist mandantensicher zusammengesetzt
   * mit `ON DELETE SET NULL (shop_id)` und steht nur in der Migration
   * `1788580000000-Procurement.ts` — TypeORM kann die Spaltenliste nicht
   * ausdrücken (siehe `Shipment`).
   */
  @Column({ type: 'uuid', nullable: true })
  shopId: string | null

  /**
   * Die Vorlage, aus der die Folgeaufgabe einer Wiederholung ihre Schritte
   * nimmt. Nur auf oberster Ebene; das Löschen der Vorlage leert die Spalte.
   *
   * Schlichte Spalte wie `shopId`: der Fremdschlüssel mit
   * `ON DELETE SET NULL (template_id)` steht nur in der Migration
   * `1788730000000-TaskTemplate.ts`.
   */
  @Column({ type: 'uuid', nullable: true })
  templateId: string | null

  /**
   * «Ignorieren» (Vervollständigen, Entwurf Orte 5.4): Angaben, die diese
   * Aufgabe nicht braucht. CHECK in der Migration `1788670000000-NotNeeded`.
   */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  notNeeded: CompletenessField[]

  @Column({ type: 'numeric', precision: 20, scale: 10 })
  sortOrder: string

  /** Verhindert Lost Updates bei Mehrgerätenutzung. */
  // Vorgabe 1 auch in der Datenbank: sonst ist jedes rohe SQL-Insert
  // (Migration, Datenkorrektur, Testskript) eine Stolperfalle.
  @VersionColumn({ default: 1 })
  version: number

  /**
   * Generierte Volltextspalte.
   *
   * `asExpression` steht bewusst in PostgreSQLs **normalisierter** Form (mit
   * `::regconfig`- und `::text`-Casts): TypeORM vergleicht beim Schema-Abgleich
   * gegen den introspizierten Ausdruck, nicht gegen den geschriebenen. Eine
   * lesbarere Schreibweise wuerde bei jedem `schema:log` eine Scheinaenderung
   * melden und damit das Signal fuer echte Abweichungen zerstoeren.
   * Die Migration selbst darf lesbar bleiben - PostgreSQL normalisiert ohnehin.
   *
   * `insert`/`update` false: PostgreSQL pflegt die Spalte selbst.
   */
  @Column({
    type: 'tsvector',
    select: false,
    insert: false,
    update: false,
    generatedType: 'STORED',
    asExpression: `to_tsvector('german_unaccent'::regconfig, ((COALESCE(title, ''::text) || ' '::text) || COALESCE(description_md, ''::text)))`,
  })
  searchTsv: string

  @ManyToOne(() => Status, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
    { name: 'status_id', referencedColumnName: 'id' },
  ])
  status: Status

  @ManyToOne(() => Task, (task) => task.subtasks, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'parent_task_id' })
  parent: Task | null

  @OneToMany(() => Task, (task) => task.parent)
  subtasks: Task[]

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'assignee_user_id' })
  assignee: User | null

  /** `RESTRICT`: erst aus der Serie lösen, dann die Serie entfernen. */
  @ManyToOne(() => RecurrenceSeries, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'series_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  series: RecurrenceSeries | null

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

/**
 * „B ist blockiert durch A".
 *
 * Wirkung: Blockiert-Kennzeichnung und Statussperre. **Keine**
 * Datums-Propagation und keine automatische Aktivierung — eine Abhängigkeit
 * verschiebt nie stillschweigend ein Datum.
 */
@Entity('task_dependencies')
@Unique('ux_task_dependencies', ['taskId', 'blockedByTaskId'])
@Index('ix_task_dependencies_blocked_by', ['blockedByTaskId'])
@Check('ck_task_dependencies_no_self', `task_id <> blocked_by_task_id`)
@Check('ck_task_dependencies_wait_minutes', `wait_minutes BETWEEN 1 AND 10080`)
@Check('ck_task_dependencies_own_wait_minutes', `own_wait_minutes BETWEEN 1 AND 10080`)
export class TaskDependency extends BaseEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  /** Die Aufgabe, die wartet. */
  @Column({ type: 'uuid' })
  taskId: string

  /** Die Aufgabe, auf die gewartet wird. */
  @Column({ type: 'uuid' })
  blockedByTaskId: string

  /**
   * Wirksame Wartezeit nach dem Abschluss des Vorgängers: das Längste aus dem
   * eigenen Anteil und den Stützen (`effectiveWait`).
   */
  @Column({ type: 'integer', nullable: true })
  waitMinutes: number | null

  /** Vom Nutzer gesetzt. `false`: besteht nur dank Stützen (`TaskDependencyBridge`). */
  @Column({ type: 'boolean', default: true })
  isOwn: boolean

  /** Der Anteil des Nutzers an `waitMinutes`. */
  @Column({ type: 'integer', nullable: true })
  ownWaitMinutes: number | null

  @ManyToOne(() => Task, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'task_id' })
  task: Task

  @ManyToOne(() => Task, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'blocked_by_task_id' })
  blockedByTask: Task

  /** Mandantenbindung — als Beziehung, damit TypeORM den Fremdschluessel kennt. */
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}

/**
 * Worauf eine überbrückte Kante ruht: A → B → C, B gelöscht, also wartet C auf
 * A, gestützt durch B. Kommt B zurück, fällt die Stütze und mit ihr die Kante
 * (`shared/src/tasks/bridges.ts`, geschrieben nur von `task-bridges.ts`).
 */
@Entity('task_dependency_bridges')
@Unique('ux_task_dependency_bridges', ['dependencyId', 'viaTaskId'])
@Index('ix_task_dependency_bridges_via', ['viaTaskId'])
@Check('ck_task_dependency_bridges_wait_minutes', `wait_minutes BETWEEN 1 AND 10080`)
export class TaskDependencyBridge {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  dependencyId: string

  /** Der gelöschte Schritt; leer, wenn er endgültig weg ist. */
  @Column({ type: 'uuid', nullable: true })
  viaTaskId: string | null

  @Column({ type: 'integer', nullable: true })
  waitMinutes: number | null

  @ManyToOne(() => TaskDependency, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'dependency_id' })
  dependency: TaskDependency

  @ManyToOne(() => Task, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'via_task_id' })
  viaTask: Task | null

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
