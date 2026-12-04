import { SHOP_KINDS, type ShopKind } from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm'
import { SoftDeletableEntity } from '../database/base.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Ein Laden — vor Ort oder online.
 *
 * Bewusst eine Tabelle für beides: derselbe Laden ist Hauptladen eines
 * Artikels, Händler eines Pakets und Abholort eines anderen. Getrennte
 * Tabellen für «Geschäft» und «Händler» müssten Digitec zweimal führen.
 */
@Entity('shops')
@Unique('ux_shops_workspace_id_id', ['workspaceId', 'id'])
@Index('ux_shops_name', { synchronize: false })
@Check('ck_shops_name_length', `length(btrim(name)) BETWEEN 1 AND 100`)
@Check('ck_shops_kind', `kind IN ('STORE', 'ONLINE')`)
@Check('ck_shops_default_minutes', `default_minutes IS NULL OR default_minutes BETWEEN 5 AND 1440`)
export class Shop extends SoftDeletableEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'text' })
  name: string

  @Column({ type: 'text', default: 'STORE', enum: SHOP_KINDS })
  kind: ShopKind

  /** Übliche Dauer eines Einkaufs in Minuten; `null` = Vorgabe. */
  @Column({ type: 'integer', nullable: true })
  defaultMinutes: number | null

  /** Mandantenbindung — als Beziehung, damit TypeORM den Fremdschlüssel kennt. */
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
