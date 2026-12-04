import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { RecurrenceSeries } from '../recurrence/recurrence-series.entity'
import { Task } from '../tasks/task.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Ein Zeitblock: wann eine Aufgabe tatsächlich bearbeitet werden soll.
 *
 * Der Unterschied zur Deadline ist der Kern von Stufe 2. `latestEndAt` sagt,
 * bis wann etwas fertig sein muss; ein Zeitblock sagt, wann man es tut. Eine
 * Aufgabe darf mehrere haben — dreimal zwei Stunden verteilt über die Woche
 * ist der Normalfall, nicht die Ausnahme.
 *
 * Zeitblöcke zählen wie Termine in die Auslastung. Nur deshalb kann die
 * Überlastungswarnung überhaupt etwas Nützliches sagen: ohne sie wäre ein
 * voller Arbeitstag ohne Termine ein leerer Tag.
 *
 * **Ein ausschliessender Bogen:** entweder `taskId` **oder**
 * `seriesId` + `seriesOccurrenceStart`. Nie beides, nie keines.
 *
 * Der zweite Fall ist der Grund, warum es ihn gibt: eine Serieninstanz in den
 * Kalender zu ziehen darf **keine Materialisierung** auslösen. Würde dabei
 * eine Ausweichzeile entstehen, erzeugte jedes Drag&Drop eine Ausnahme, und
 * ein späterer „ab hier"-Schnitt risse die Instanz aus der Serie. Der Block
 * merkt sich deshalb den **ursprünglichen** Beginn des Vorkommens und hängt
 * damit an der Instanz, nicht an einer Zeile.
 */
@Entity('time_blocks')
@Index('ix_time_blocks_task_id', ['taskId'])
@Index('ix_time_blocks_window', ['workspaceId', 'startsAt'])
@Index('ix_time_blocks_series', ['seriesId', 'seriesOccurrenceStart'])
@Check('ck_time_blocks_order', `ends_at > starts_at`)
@Check(
  'ck_time_blocks_arc',
  `(task_id IS NOT NULL AND series_id IS NULL AND series_occurrence_start IS NULL) OR (task_id IS NULL AND series_id IS NOT NULL AND series_occurrence_start IS NOT NULL)`,
)
export class TimeBlock extends BaseEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid', nullable: true })
  taskId: string | null

  /** Der andere Ast des Bogens: eine Serieninstanz. */
  @Column({ type: 'uuid', nullable: true })
  seriesId: string | null

  /** Der **ursprüngliche** Beginn des Vorkommens — überlebt jeden Schnitt. */
  @Column({ type: 'timestamptz', nullable: true })
  seriesOccurrenceStart: Date | null

  @Column({ type: 'timestamptz' })
  startsAt: Date

  @Column({ type: 'timestamptz' })
  endsAt: Date

  /**
   * Mandantensicher zusammengesetzt: ein Block kann nicht an einer Aufgabe
   * eines fremden Arbeitsbereichs hängen.
   */
  @ManyToOne(() => Task, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'task_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  task: Task | null

  /**
   * `CASCADE`: verschwindet die Serie, verschwinden ihre Zeitblöcke mit. Anders
   * als eine Ausweichzeile hat ein Zeitblock ohne seine Instanz keinen Sinn —
   * er wäre eine Stunde im Kalender, die für nichts reserviert ist.
   */
  @ManyToOne(() => RecurrenceSeries, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'series_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  series: RecurrenceSeries | null

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
