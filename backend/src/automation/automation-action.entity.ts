import type { ActionConfig, AutomationActionType } from '@planner/shared'
import { AUTOMATION_ACTIONS } from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { Template } from '../templates/template.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { AutomationRule } from './automation-rule.entity'

/**
 * Eine Aktion einer Regel, in fester Reihenfolge.
 *
 * `templateId` steht doppelt — hier und in der Konfiguration —, weil nur die
 * Spalte einen Fremdschlüssel tragen kann: eine Vorlage, die eine Regel
 * benutzt, lässt sich nicht endgültig entfernen, ohne dass es auffällt.
 */
@Entity('automation_actions')
@Unique('ux_automation_actions_workspace_id_id', ['workspaceId', 'id'])
@Unique('ux_automation_actions_rule_id_position', ['ruleId', 'position'])
@Index('ix_automation_actions_template', { synchronize: false })
@Check(
  'ck_automation_actions_type',
  `action_type IN ('CREATE_TASK', 'UPDATE_FIELDS', 'ADD_COMMENT', 'NOTIFY', 'CREATE_EVENT')`,
)
@Check(
  'ck_automation_actions_config',
  `jsonb_typeof(config) = 'object' AND config->>'type' = action_type`,
)
@Check('ck_automation_actions_position', `position >= 0`)
@Check(
  'ck_automation_actions_template',
  `template_id IS NULL OR action_type IN ('CREATE_TASK', 'CREATE_EVENT')`,
)
export class AutomationAction extends BaseEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  ruleId: string

  @Column({ type: 'integer' })
  position: number

  @Column({ type: 'text', enum: AUTOMATION_ACTIONS })
  actionType: AutomationActionType

  @Column({ type: 'jsonb' })
  config: ActionConfig

  @Column({ type: 'uuid', nullable: true })
  templateId: string | null

  @ManyToOne(() => AutomationRule, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'rule_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  rule: AutomationRule

  @ManyToOne(() => Template, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'template_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  template: Template | null

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
