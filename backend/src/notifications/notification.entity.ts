import type { BriefingPayload, NotificationKind, NotificationLinkType } from '@planner/shared'
import { NOTIFICATION_KINDS } from '@planner/shared'
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm'
import { User } from '../users/user.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Eine Benachrichtigung — genau einer Person.
 *
 * `dedupeKey` macht sie einmalig: dieselbe Erinnerung zum selben Zeitpunkt,
 * dasselbe Briefing am selben Tag entsteht höchstens einmal, wie oft der
 * Sucher auch nachsieht. Gelöscht wird nichts von Hand, nur gelesen — eine
 * gelöschte Zeile entstünde beim nächsten Durchlauf neu.
 */
@Entity('notifications')
@Unique('ux_notifications_user_id_dedupe_key', ['userId', 'dedupeKey'])
@Index('ix_notifications_list', { synchronize: false })
@Index('ix_notifications_unread', { synchronize: false })
@Check('ck_notifications_kind', `kind IN ('REMINDER', 'BRIEFING', 'RULE_NOTICE')`)
@Check('ck_notifications_title', `length(btrim(title)) BETWEEN 1 AND 300`)
@Check('ck_notifications_link', `(link_entity_type IS NULL) = (link_entity_id IS NULL)`)
@Check(
  'ck_notifications_link_type',
  `link_entity_type IS NULL OR link_entity_type IN ('TASK', 'EVENT', 'SHIPMENT')`,
)
@Check(
  'ck_notifications_briefing',
  `briefing IS NULL OR (kind = 'BRIEFING' AND jsonb_typeof(briefing) = 'object')`,
)
export class Notification {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'uuid' })
  userId: string

  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'text', enum: NOTIFICATION_KINDS })
  kind: NotificationKind

  @Column({ type: 'text' })
  title: string

  @Column({ type: 'text', nullable: true })
  body: string | null

  @Column({ type: 'text', nullable: true })
  linkEntityType: NotificationLinkType | null

  @Column({ type: 'text', nullable: true })
  linkEntityId: string | null

  @Column({ type: 'jsonb', nullable: true })
  briefing: BriefingPayload | null

  @Column({ type: 'text' })
  dedupeKey: string

  @Column({ type: 'timestamptz', nullable: true })
  readAt: Date | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
