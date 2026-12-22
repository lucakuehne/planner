import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm'
import type { CompletenessField } from '@planner/shared'
import { SoftDeletableEntity } from '../database/base.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { Shop } from './shop.entity'

/**
 * Ein Artikel auf der Einkaufsliste.
 *
 * «Besorgt» ist eine Tatsache (`acquiredAt`), kein abgelegter Zustand:
 * unterwegs, bereit und zurück ergeben sich aus den Sendungen. `listedAt`
 * hält fest, wann der Artikel (wieder) auf die Liste kam — erledigte Pakete
 * von davor zählen nicht mehr, sonst gälte «Milch» nach dem Wieder-Auflisten
 * sofort wieder als besorgt. Ebenso «bestellt» (`orderedAt`, seit 22.12.2026):
 * eine Bestellung von vor dem letzten «auf die Liste» zählt nicht mehr.
 */
@Entity('procurement_items')
@Unique('ux_procurement_items_workspace_id_id', ['workspaceId', 'id'])
@Index('ix_procurement_items_open', { synchronize: false })
@Index('ix_procurement_items_acquired', { synchronize: false })
@Index('ix_procurement_items_name', { synchronize: false })
@Index('ix_procurement_items_search', { synchronize: false })
@Check('ck_procurement_items_name_length', `length(btrim(name)) BETWEEN 1 AND 200`)
@Check('ck_procurement_items_quantity_length', `quantity IS NULL OR length(quantity) <= 50`)
@Check('ck_procurement_items_note_length', `note IS NULL OR length(note) <= 2000`)
@Check('ck_procurement_items_ordered', `ordered_shop_id IS NULL OR ordered_at IS NOT NULL`)
export class ProcurementItem extends SoftDeletableEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'text' })
  name: string

  /** Freitext wie «2l» oder «4» — keine Einheitenrechnung. */
  @Column({ type: 'text', nullable: true })
  quantity: string | null

  @Column({ type: 'text', nullable: true })
  note: string | null

  /** Reines Kalenderdatum (`JJJJ-MM-TT`), kommt dank Typparser 1082 als Zeichenkette. */
  @Column({ type: 'date', nullable: true })
  neededBy: string | null

  @Column({ type: 'timestamptz', nullable: true })
  acquiredAt: Date | null

  @Column({ type: 'timestamptz', default: () => 'now()' })
  listedAt: Date

  /**
   * «Bestellt» ohne Sendung, seit wann (Migration `1788690000000-OrderedItems`).
   * Zählt nur, solange `orderedAt >= listedAt` (siehe `isOrderRelevant`).
   */
  @Column({ type: 'timestamptz', nullable: true })
  orderedAt: Date | null

  /**
   * Wo bestellt. Schlichte Spalte: Der zusammengesetzte Fremdschlüssel mit
   * `ON DELETE SET NULL (ordered_shop_id)` steht nur in der Migration (wie
   * bei `Shipment.shopId`).
   */
  @Column({ type: 'uuid', nullable: true })
  orderedShopId: string | null

  /** «Kein bestimmter Ort · nicht mehr fragen» (Vervollständigen); CHECK in der Migration. */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  notNeeded: CompletenessField[]

  /**
   * Generierte Volltextspalte — `asExpression` in PostgreSQLs normalisierter
   * Form, aus `typeorm_metadata` abgelesen (siehe `Task.searchTsv`).
   */
  @Column({
    type: 'tsvector',
    select: false,
    insert: false,
    update: false,
    generatedType: 'STORED',
    asExpression: `to_tsvector('german_unaccent'::regconfig, ((COALESCE(name, ''::text) || ' '::text) || COALESCE(note, ''::text)))`,
  })
  searchTsv: string

  /** Mandantenbindung — als Beziehung, damit TypeORM den Fremdschlüssel kennt. */
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}

/**
 * Ein Laden eines Artikels, mit Preis, Link und gelernter Gangreihenfolge.
 *
 * Eigene Klasse ohne `BaseEntity`: der Schlüssel ist das Paar
 * (Artikel, Laden), eine eigene `id` hätte nichts zu tragen. Ohne
 * `deleted_at` — die Zeile hängt per CASCADE an beiden Eltern.
 */
@Entity('procurement_item_shops')
@Unique('ux_procurement_item_shops_position', ['itemId', 'position'])
@Index('ix_procurement_item_shops_shop', { synchronize: false })
@Check('ck_procurement_item_shops_position', `position BETWEEN 0 AND 19`)
@Check(
  'ck_procurement_item_shops_price',
  `price_rappen IS NULL OR price_rappen BETWEEN 0 AND 100000000`,
)
@Check(
  'ck_procurement_item_shops_url',
  `url IS NULL OR (length(url) <= 2000 AND url ~* '^https?://')`,
)
export class ProcurementItemShop {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_procurement_item_shops' })
  itemId: string

  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_procurement_item_shops' })
  shopId: string

  @Column({ type: 'uuid' })
  workspaceId: string

  /** 0 = Hauptladen. */
  @Column({ type: 'smallint' })
  position: number

  @Column({ type: 'integer', nullable: true })
  priceRappen: number | null

  @Column({ type: 'text', nullable: true })
  url: string | null

  @Column({ type: 'double precision', nullable: true })
  walkRank: number | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date

  /** Mandantensicher zusammengesetzt. Nie Relationsobjekte zuweisen — nur die Spalten. */
  @ManyToOne(() => ProcurementItem, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'item_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  item: ProcurementItem

  @ManyToOne(() => Shop, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'shop_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  shop: Shop

  /** Mandantenbindung — als Beziehung, damit TypeORM den Fremdschlüssel kennt. */
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
