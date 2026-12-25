import type {
  AutomationEntityType,
  EventTemplatePayload,
  StepTemplatePayload,
  TaskTemplatePayload,
} from '@planner/shared'
import { AUTOMATION_ENTITY_TYPES } from '@planner/shared'
import { Check, Column, Entity, JoinColumn, ManyToOne, Unique } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { Template } from './template.entity'

/**
 * Die Werte einer Vorlage: Position 0 ist die Wurzel (das Objekt selbst), 1 bis
 * n sind ihre Schritte.
 *
 * `jsonb`, damit ein neues Feld an Aufgaben oder Terminen keine Migration
 * braucht. Die Form prüft der Vertrag beim Schreiben — die Datenbank hält
 * nur fest, dass es ein Objekt ist.
 */
@Entity('template_items')
@Unique('ux_template_items_workspace_id_id', ['workspaceId', 'id'])
@Unique('ux_template_items_template_id_position', ['templateId', 'position'])
@Check('ck_template_items_entity_type', `entity_type IN ('TASK', 'EVENT')`)
@Check('ck_template_items_payload', `jsonb_typeof(payload) = 'object'`)
@Check('ck_template_items_position', `position >= 0`)
@Check('ck_template_items_no_self', `parent_item_id IS DISTINCT FROM id`)
export class TemplateItem extends BaseEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  templateId: string

  @Column({ type: 'integer' })
  position: number

  @Column({ type: 'text', enum: AUTOMATION_ENTITY_TYPES })
  entityType: AutomationEntityType

  @Column({ type: 'jsonb' })
  payload: TaskTemplatePayload | EventTemplatePayload | StepTemplatePayload

  /** `null` bei der Wurzel, bei einem Schritt die Wurzel. */
  @Column({ type: 'uuid', nullable: true })
  parentItemId: string | null

  @ManyToOne(() => Template, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'template_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  template: Template

  @ManyToOne(() => TemplateItem, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'parent_item_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  parentItem: TemplateItem | null

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
