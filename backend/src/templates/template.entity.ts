import type { AutomationEntityType } from '@planner/shared'
import { AUTOMATION_ENTITY_TYPES } from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm'
import { SoftDeletableEntity } from '../database/base.entity'
import { User } from '../users/user.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Eine Vorlage: Feld-Vorbefüllung **eines** Objekts.
 *
 * Die Werte stehen nicht hier, sondern in genau einer Zeile von
 * `template_items`. Heute ist das ein Umweg; er hält Ablaufvorlagen offen,
 * ohne dass es sie gibt.
 */
@Entity('templates')
@Unique('ux_templates_workspace_id_id', ['workspaceId', 'id'])
@Index('ux_templates_name', { synchronize: false })
@Index('ix_templates_lookup', { synchronize: false })
@Check('ck_templates_entity_type', `entity_type IN ('TASK', 'EVENT')`)
@Check('ck_templates_name', `length(btrim(name)) BETWEEN 1 AND 200`)
export class Template extends SoftDeletableEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'text', enum: AUTOMATION_ENTITY_TYPES })
  entityType: AutomationEntityType

  @Column({ type: 'text' })
  name: string

  @Column({ type: 'text', nullable: true })
  description: string | null

  @Column({ type: 'uuid', nullable: true })
  createdByUserId: string | null

  @Column({ type: 'numeric', precision: 20, scale: 10, default: 0 })
  sortOrder: string

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by_user_id' })
  createdBy: User | null

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
