import type { RecurrenceExceptionKind } from '@planner/shared'
import { RECURRENCE_EXCEPTION_KINDS } from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { RecurrenceSeries } from './recurrence-series.entity'

/**
 * Eine Abweichung vom Rhythmus.
 *
 * Genau zwei Arten: `SKIPPED` — das Vorkommen fällt aus. `OVERRIDDEN` — es
 * findet statt, aber anders; dann steht dafür eine echte Zeile in `events`,
 * auf die `overrideEntityId` zeigt.
 *
 * Die Tabelle ist klein, weil nur Abweichungen darin stehen. Eine wöchentliche
 * Serie über zehn Jahre, von der zweimal etwas verschoben wurde, hat genau
 * zwei Zeilen.
 */
@Entity('recurrence_exceptions')
@Index('ux_recurrence_exceptions_series_occurrence', { synchronize: false })
@Index('ux_recurrence_exceptions_override_entity_id', { synchronize: false })
@Check('ck_recurrence_exceptions_kind', `kind IN ('SKIPPED', 'OVERRIDDEN')`)
@Check(
  'ck_recurrence_exceptions_override',
  `(kind = 'OVERRIDDEN') = (override_entity_id IS NOT NULL)`,
)
export class RecurrenceException extends BaseEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  seriesId: string

  /**
   * Die **ursprüngliche** Startzeit aus der Regel — der Schlüssel der Instanz,
   * nicht ihre neue Zeit.
   *
   * Sonst wäre nach dem Verschieben nicht mehr feststellbar, welches Vorkommen
   * ersetzt wurde, und die Regel brächte es ein zweites Mal hervor.
   */
  @Column({ type: 'timestamptz' })
  occurrenceStart: Date

  @Column({ type: 'text', enum: RECURRENCE_EXCEPTION_KINDS })
  kind: RecurrenceExceptionKind

  /** Bei `OVERRIDDEN`: die Zeile, die an die Stelle des Vorkommens tritt. */
  @Column({ type: 'uuid', nullable: true })
  overrideEntityId: string | null

  @ManyToOne(() => RecurrenceSeries, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'series_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  series: RecurrenceSeries

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
