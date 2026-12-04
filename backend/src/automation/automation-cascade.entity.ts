import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Die geteilten Zähler einer Kaskade.
 *
 * Sie können nicht als Kopie in jeder Outbox-Zeile mitfahren: verzweigt eine
 * Kaskade, bekäme sonst jeder Zweig sein eigenes Budget, und aus „200
 * Aktionen je Auslösung" würde „200 je Zweig". Der Dispatcher liest die
 * Zeile mit `FOR UPDATE`, bevor er eine Aktion ausführt.
 */
@Entity('automation_cascades')
@Check('ck_automation_cascades_touches', `jsonb_typeof(object_touches) = 'object'`)
@Check('ck_automation_cascades_actions', `actions_used >= 0`)
export class AutomationCascade {
  @PrimaryColumn({ type: 'uuid' })
  cascadeId: string

  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'integer', default: 0 })
  actionsUsed: number

  /** `"TASK:<uuid>"` → Anzahl Berührungen in dieser Kaskade. */
  @Column({ type: 'jsonb', default: {} })
  objectTouches: Record<string, number>

  @Column({ type: 'timestamptz', default: () => 'now()' })
  startedAt: Date

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
