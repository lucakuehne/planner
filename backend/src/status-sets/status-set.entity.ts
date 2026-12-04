import { Check, Column, Entity, Index, JoinColumn, ManyToOne, OneToMany, Unique } from 'typeorm'
import { SoftDeletableEntity } from '../database/base.entity'
import { Status } from './status.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Die Statussammlung eines Mandanten.
 *
 * Es gilt genau ein Set je Mandant (`is_default AND deleted_at IS NULL`,
 * per eindeutigem Index), und zwar fuer alle Aufgaben.
 */
@Entity('status_sets')
@Unique('ux_status_sets_workspace_id_id', ['workspaceId', 'id'])
@Index('ux_status_sets_name', { synchronize: false })
@Index('ux_status_sets_default', { synchronize: false })
@Check('ck_status_sets_name_length', `length(btrim(name)) BETWEEN 1 AND 200`)
export class StatusSet extends SoftDeletableEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'text' })
  name: string

  @Column({ type: 'boolean', default: false })
  isDefault: boolean

  @OneToMany(() => Status, (status) => status.statusSet)
  statuses: Status[]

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
