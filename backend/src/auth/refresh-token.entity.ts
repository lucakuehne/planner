import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { User } from '../users/user.entity'

/**
 * Ein Glied einer Rotationsfamilie.
 *
 * Bei jeder Erneuerung entsteht ein neues Token derselben `familyId` und das
 * alte wird als verbraucht markiert. Taucht ein bereits verbrauchtes Token
 * wieder auf, ist es abgeflossen — dann wird die **ganze Familie** entwertet.
 */
@Entity('refresh_tokens')
@Index('ux_refresh_tokens_token_hash', ['tokenHash'], { unique: true })
@Index('ix_refresh_tokens_family_id', ['familyId'])
// Traegt die Aufraeumung abgelaufener Token.
@Index('ix_refresh_tokens_expires_at', ['expiresAt'], { where: 'revoked_at IS NULL' })
export class RefreshToken extends BaseEntity {
  @Column({ type: 'uuid' })
  userId: string

  /** SHA-256 des Tokens. Der Klartext verlaesst den Server nur im Cookie. */
  @Column({ type: 'text' })
  tokenHash: string

  @Column({ type: 'uuid' })
  familyId: string

  @Column({ type: 'timestamptz' })
  expiresAt: Date

  /** Gesetzt, sobald das Token gegen ein neues getauscht wurde. */
  @Column({ type: 'timestamptz', nullable: true })
  consumedAt: Date | null

  /** Gesetzt beim Abmelden oder bei erkannter Wiederverwendung. */
  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null

  @Column({ type: 'text', nullable: true })
  userAgent: string | null

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User
}
