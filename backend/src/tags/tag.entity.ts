import { TAGGABLE_ENTITY_TYPES, type TaggableEntityType } from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Freies Label, mehrfach zuweisbar, gueltig fuer Aufgaben UND Termine.
 *
 * Die Ordnung des Mandanten: frei und mehrfach. Ein Objekt trägt die Farbe
 * seines ersten Tags (nach Name).
 */
@Entity('tags')
@Unique('ux_tags_workspace_id_id', ['workspaceId', 'id'])
@Index('ux_tags_name', { synchronize: false })
@Check('ck_tags_name_length', `length(btrim(name)) BETWEEN 1 AND 50`)
@Check('ck_tags_color', `color ~ '^#[0-9a-fA-F]{6}$'`)
export class Tag extends BaseEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'text' })
  name: string

  @Column({ type: 'char', length: 7, default: '#6B7280' })
  color: string

  /** Mandantenbindung — als Beziehung, damit TypeORM den Fremdschluessel kennt. */
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}

/**
 * Polymorphe Tag-Zuweisung.
 *
 * Bewusst eine Tabelle statt zwei Join-Tabellen: der einzige Zweck der Tags
 * ist die typuebergreifende Abfrage ("alles mit @Telefon"). Zwei Tabellen
 * wuerden dafuer jedes Mal eine UNION erzwingen. Der Preis ist die fehlende
 * Fremdschluessel-Integritaet auf `entity_id`; sie wird beim Loeschen der
 * Objekte in der Anwendung nachgezogen.
 */
@Entity('taggables')
@Unique('ux_taggables', ['tagId', 'entityType', 'entityId'])
@Index('ix_taggables_entity', ['entityType', 'entityId'])
@Index('ix_taggables_tag', ['workspaceId', 'tagId', 'entityType'])
@Check('ck_taggables_entity_type', `entity_type IN ('TASK', 'EVENT')`)
export class Taggable extends BaseEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  tagId: string

  @Column({ type: 'text', enum: TAGGABLE_ENTITY_TYPES })
  entityType: TaggableEntityType

  @Column({ type: 'uuid' })
  entityId: string

  @ManyToOne(() => Tag, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
    { name: 'tag_id', referencedColumnName: 'id' },
  ])
  tag: Tag

  /** Mandantenbindung — als Beziehung, damit TypeORM den Fremdschluessel kennt. */
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
