import { APP_TIMEZONE } from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { User } from '../users/user.entity'
import { WorkspaceMember } from '../users/workspace-member.entity'

/**
 * Mandantenwurzel.
 *
 * Existiert ab Tag 1, obwohl jeder Benutzer zunaechst genau einen eigenen
 * Workspace hat. Ohne diese Spalte auf jeder Fachtabelle waere die spaetere
 * Trennung der Datenbestaende eine Datenmigration statt einer
 * Abfragebedingung.
 */
@Entity('workspaces')
@Index('ix_workspaces_owner_user_id', ['ownerUserId'])
@Check('ck_workspaces_name_length', `length(btrim(name)) BETWEEN 1 AND 200`)
export class Workspace extends BaseEntity {
  @Column({ type: 'text' })
  name: string

  @Column({ type: 'uuid' })
  ownerUserId: string

  /**
   * Zeitzone des Workspace. In V1 nicht ueber die Oberflaeche aenderbar,
   * die Spalte haelt die spaetere Erweiterung aber offen.
   */
  @Column({ type: 'text', default: APP_TIMEZONE })
  timezone: string

  /** RESTRICT: ein Benutzer mit eigenem Workspace wird nie hart geloescht. */
  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'owner_user_id' })
  owner: User

  @OneToMany(() => WorkspaceMember, (member) => member.workspace)
  members: WorkspaceMember[]
}
