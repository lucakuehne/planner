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
import { Event } from '../events/event.entity'
import { RecurrenceSeries } from '../recurrence/recurrence-series.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Eine Vorlaufzeit — an einem Termin **oder** an einer Serie.
 *
 * An der Serie gilt sie für jede Instanz, auch für die nur gerechneten ohne
 * eigene Zeile. Eine Ausweichzeile bekommt beim Entstehen eine Kopie der
 * Serienerinnerungen und ist ab da eigenständig, wie bei jedem anderen Feld.
 */
@Entity('reminders')
@Index('ux_reminders_event', { synchronize: false })
@Index('ux_reminders_series', { synchronize: false })
@Check('ck_reminders_target', `num_nonnulls(event_id, series_id) = 1`)
@Check('ck_reminders_offset', `offset_minutes BETWEEN 0 AND 43200`)
export class Reminder {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid', nullable: true })
  eventId: string | null

  @Column({ type: 'uuid', nullable: true })
  seriesId: string | null

  @Column({ type: 'integer' })
  offsetMinutes: number

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  @ManyToOne(() => Event, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'event_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  event: Event | null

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
