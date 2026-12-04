import { WORKSPACE_ROLES, type WorkspaceRole } from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { User } from './user.entity'

/**
 * Zugehoerigkeit eines Benutzers zu einem Workspace.
 *
 * In V1 hat jeder Benutzer genau eine Zeile auf seinen eigenen Workspace.
 * Die Tabelle existiert trotzdem, damit die Oeffnung fuer weitere Mitglieder
 * spaeter reine Anwendungslogik bleibt.
 */
@Entity('workspace_members')
@Unique('ux_workspace_members_workspace_id_user_id', ['workspaceId', 'userId'])
@Index('ix_workspace_members_user_id', ['userId'])
@Check('ck_workspace_members_role', `role IN ('OWNER', 'MEMBER', 'VIEWER')`)
export class WorkspaceMember extends BaseEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  userId: string

  /**
   * Textspalte mit CHECK statt PostgreSQL-ENUM: einen Wert ergaenzen ist so
   * eine Constraint-Aenderung und kein ALTER TYPE mit Tabellensperre.
   */
  @Column({ type: 'text', default: 'OWNER', enum: WORKSPACE_ROLES })
  role: WorkspaceRole

  @ManyToOne(() => Workspace, (workspace) => workspace.members, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace

  @ManyToOne(() => User, (user) => user.memberships, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User
}
