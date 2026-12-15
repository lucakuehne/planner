import { SHOP_KINDS, type ShopKind } from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm'
import { SoftDeletableEntity } from '../database/base.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Ein Ort (bisher «Laden») — vor Ort oder online.
 *
 * Bewusst eine Tabelle für beides: derselbe Ort ist Hauptort eines
 * Artikels, Händler eines Pakets, Abholort eines anderen und möglicher Ort
 * einer Aufgabe. Getrennte Tabellen für «Geschäft» und «Händler» müssten
 * Digitec zweimal führen.
 *
 * **Namensregel (Entwurf Orte, E1):** Datenbank, Entität und API-Pfade heissen
 * weiter `shops`/`shop_id`/`Shop`; Verträge und Oberfläche sagen «Ort»
 * (`placeSchema`, `placeIds`, `placeId`). Neue Tabellen und Spalten, die auf
 * Orte zeigen, heissen wie im Vertrag (`task_places`, `events.place_id`).
 * Nichts Bestehendes weiter umbenennen, damit das Nebeneinander nicht wächst.
 */
@Entity('shops')
@Unique('ux_shops_workspace_id_id', ['workspaceId', 'id'])
@Index('ux_shops_name', { synchronize: false })
@Check('ck_shops_name_length', `length(btrim(name)) BETWEEN 1 AND 100`)
@Check('ck_shops_kind', `kind IN ('STORE', 'ONLINE')`)
@Check('ck_shops_default_minutes', `default_minutes IS NULL OR default_minutes BETWEEN 5 AND 1440`)
@Check('ck_shops_address', `address IS NULL OR length(address) BETWEEN 1 AND 300`)
@Check(
  'ck_shops_website_url',
  `website_url IS NULL OR (length(website_url) <= 2000 AND website_url ~* '^https?://')`,
)
export class Shop extends SoftDeletableEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'text' })
  name: string

  @Column({ type: 'text', default: 'STORE', enum: SHOP_KINDS })
  kind: ShopKind

  /** Adresse (vor Ort) für «In Karten öffnen»; freiwillig. */
  @Column({ type: 'text', nullable: true })
  address: string | null

  /** Website (online, freiwillig auch vor Ort). */
  @Column({ type: 'text', nullable: true })
  websiteUrl: string | null

  /** Übliche Dauer eines Einkaufs in Minuten; `null` = Vorgabe. */
  @Column({ type: 'integer', nullable: true })
  defaultMinutes: number | null

  /** Mandantenbindung — als Beziehung, damit TypeORM den Fremdschlüssel kennt. */
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
