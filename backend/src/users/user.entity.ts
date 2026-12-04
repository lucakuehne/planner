import { Check, Column, Entity, Index, OneToMany } from 'typeorm'
import { SoftDeletableEntity } from '../database/base.entity'
import { WorkspaceMember } from './workspace-member.entity'

/**
 * Indizes und CHECK-Constraints werden bewusst auf der Entitaet deklariert,
 * obwohl die Migration sie handgeschrieben anlegt.
 *
 * Sonst haelt TypeORM sie fuer ueberfluessig: `schema:log` und
 * `migration:generate` wuerden eine Migration erzeugen, die genau diese
 * Constraints wieder entfernt. Entitaeten und Schema muessen deckungsgleich
 * bleiben.
 */
@Entity('users')
// Partiell: ein geloeschter Benutzer darf seine Adresse nicht dauerhaft blockieren.
@Index('ux_users_email', ['email'], { unique: true, where: 'deleted_at IS NULL' })
@Check('ck_users_email_shape', `position('@' in email) > 1 AND length(email) BETWEEN 3 AND 320`)
@Check('ck_users_display_name_length', `length(btrim(display_name)) BETWEEN 1 AND 200`)
export class User extends SoftDeletableEntity {
  /**
   * `citext` statt `text`: die Anmeldung ist ohne Ruecksicht auf Gross- und
   * Kleinschreibung, und der Unique-Index braucht kein `lower()`.
   */
  @Column({ type: 'citext' })
  email: string

  /**
   * Argon2id. Die Parameter stehen im Hash-String selbst.
   * `select: false` — der Hash darf nie versehentlich in einer Antwort landen.
   */
  @Column({ type: 'text', select: false })
  passwordHash: string

  @Column({ type: 'text' })
  displayName: string

  @Column({ type: 'boolean', default: true })
  isActive: boolean

  @Column({ type: 'timestamptz', nullable: true })
  lastLoginAt: Date | null

  @OneToMany(() => WorkspaceMember, (member) => member.user)
  memberships: WorkspaceMember[]
}
