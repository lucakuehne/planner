import { STATUS_CATEGORIES, type StatusCategory } from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { StatusSet } from './status-set.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Ein einzelner Status.
 *
 * Name und Farbe sind frei waehlbar, die **Kategorie ist Pflicht**: nur sie
 * erlaubt einheitliche Ansichten, Filter und die Statussperre bei frei
 * benannten Status.
 */
@Entity('statuses')
@Unique('ux_statuses_workspace_id_id', ['workspaceId', 'id'])
@Index('ix_statuses_status_set_id', ['statusSetId'])
@Index('ux_statuses_name', { synchronize: false })
@Check('ck_statuses_category', `category IN ('OPEN', 'ACTIVE', 'BLOCKED', 'DONE', 'CANCELLED')`)
@Check('ck_statuses_color', `color ~ '^#[0-9a-fA-F]{6}$'`)
@Check('ck_statuses_name_length', `length(btrim(name)) BETWEEN 1 AND 200`)
export class Status extends BaseEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  statusSetId: string

  @Column({ type: 'text' })
  name: string

  @Column({ type: 'char', length: 7, default: '#6B7280' })
  color: string

  @Column({ type: 'text', enum: STATUS_CATEGORIES })
  category: StatusCategory

  /** Fractional Indexing: Einfuegen zwischen zwei Status ohne Umnummerierung. */
  @Column({ type: 'numeric', precision: 20, scale: 10 })
  sortOrder: string

  @ManyToOne(() => StatusSet, (set) => set.statuses, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'status_set_id' })
  statusSet: StatusSet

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
