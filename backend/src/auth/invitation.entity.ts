import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { User } from '../users/user.entity'

/**
 * Einladung eines weiteren Benutzers.
 *
 * Es steht kein SMTP-Zugang zur Verfuegung, deshalb ist eine Einladung ein
 * einmalig einloesbarer Link mit Ablaufdatum, den der Einladende selbst
 * weitergibt. Gespeichert wird nur der Hash — der Klartext existiert genau
 * einmal, in der Antwort auf die Erstellung.
 */
@Entity('invitations')
@Index('ux_invitations_token_hash', ['tokenHash'], { unique: true })
// Traegt die Liste offener Einladungen.
@Index('ix_invitations_open', ['expiresAt'], {
  where: 'redeemed_at IS NULL AND revoked_at IS NULL',
})
// Eingeloest heisst: es gibt auch einen Benutzer dazu.
@Check(
  'ck_invitations_redeemed_consistency',
  `(redeemed_at IS NULL) = (redeemed_by_user_id IS NULL)`,
)
export class Invitation extends BaseEntity {
  @Column({ type: 'text' })
  tokenHash: string

  /** Rein informativ, damit der Einladende weiss, fuer wen der Link war. */
  @Column({ type: 'citext', nullable: true })
  email: string | null

  @Column({ type: 'uuid' })
  invitedByUserId: string

  @Column({ type: 'timestamptz' })
  expiresAt: Date

  @Column({ type: 'timestamptz', nullable: true })
  redeemedAt: Date | null

  @Column({ type: 'uuid', nullable: true })
  redeemedByUserId: string | null

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'invited_by_user_id' })
  invitedBy: User

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'redeemed_by_user_id' })
  redeemedBy: User | null
}
