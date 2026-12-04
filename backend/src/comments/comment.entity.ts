import { TAGGABLE_ENTITY_TYPES, type TaggableEntityType } from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm'
import { SoftDeletableEntity } from '../database/base.entity'
import { User } from '../users/user.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Kommentar an einer Aufgabe oder einem Termin.
 *
 * Die Volltextspalte liegt hier statt in einer aggregierten Suchtabelle:
 * ein `string_agg` ueber alle Kommentare des Elternobjekts bei jedem Insert
 * waere ein Schreib-Hotspot mit Sperren. Die Suche vereinigt stattdessen die
 * Treffer aus tasks, events und comments.
 */
@Entity('comments')
@Index('ix_comments_entity', { synchronize: false })
@Index('ix_comments_search', { synchronize: false })
@Check('ck_comments_entity_type', `entity_type IN ('TASK', 'EVENT')`)
@Check('ck_comments_body_length', `length(btrim(body_md)) BETWEEN 1 AND 20000`)
export class Comment extends SoftDeletableEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'text', enum: TAGGABLE_ENTITY_TYPES })
  entityType: TaggableEntityType

  @Column({ type: 'uuid' })
  entityId: string

  @Column({ type: 'uuid', nullable: true })
  authorUserId: string | null

  @Column({ type: 'text' })
  bodyMd: string

  @Column({
    type: 'tsvector',
    select: false,
    insert: false,
    update: false,
    generatedType: 'STORED',
    asExpression: `to_tsvector('german_unaccent'::regconfig, COALESCE(body_md, ''::text))`,
  })
  searchTsv: string

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'author_user_id' })
  author: User | null

  /**
   * Mandantenbindung.
   *
   * Als Beziehung deklariert und nicht nur als Spalte, damit TypeORM den
   * Fremdschluessel kennt - sonst wuerde ein spaeteres `migration:generate`
   * eine Migration erzeugen, die ihn entfernt.
   */
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
