import {
  SHIPMENT_DIRECTIONS,
  SHIPMENT_DONE_VIA,
  SHIPMENT_OUT_KINDS,
  type ShipmentDirection,
  type ShipmentDoneEffects,
  type ShipmentDoneVia,
  type ShipmentOutKind,
} from '@planner/shared'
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
} from 'typeorm'
import { SoftDeletableEntity } from '../database/base.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { ProcurementItem } from './procurement-item.entity'

/**
 * Eine Sendung — ein Paket, das kommt (IN), oder eines, das weggeht (OUT).
 *
 * Der Zustand (erwartet, bereit, überfällig, zu verschicken, erledigt) wird
 * gerechnet (`shipmentState`), nie gespeichert.
 *
 * **Die Verweise `shopId`, `pickupShopId`, `eventId`, `taskId` sind schlichte
 * Spalten.** Ihre Fremdschlüssel sind mandantensicher zusammengesetzt mit
 * `ON DELETE SET NULL (spalte)` und stehen nur in der Migration
 * `1788580000000-Procurement.ts` — TypeORM kann die Spaltenliste nicht
 * ausdrücken, und ein zusammengesetztes `SET NULL` ohne sie nullte
 * `workspace_id` mit. `schema:log` meldet sie deshalb als zu löschen; das ist
 * bekannt. Nie Relationsobjekte zuweisen, nur die Id-Spalten.
 */
@Entity('shipments')
@Unique('ux_shipments_workspace_id_id', ['workspaceId', 'id'])
@Index('ix_shipments_open', { synchronize: false })
@Index('ix_shipments_done', { synchronize: false })
@Index('ix_shipments_task', { synchronize: false })
@Index('ux_shipments_event', { synchronize: false })
@Index('ix_shipments_order_ref', { synchronize: false })
@Index('ix_shipments_shop', { synchronize: false })
@Index('ix_shipments_pickup_shop', { synchronize: false })
@Index('ix_shipments_search', { synchronize: false })
@Check('ck_shipments_direction', `direction IN ('IN', 'OUT')`)
@Check(
  'ck_shipments_out_kind',
  `(direction = 'OUT') = (out_kind IS NOT NULL) AND (out_kind IS NULL OR out_kind IN ('RETURN', 'SEND'))`,
)
@Check('ck_shipments_title_length', `length(btrim(title)) BETWEEN 1 AND 300`)
@Check('ck_shipments_order_ref_length', `order_ref IS NULL OR length(order_ref) <= 200`)
@Check('ck_shipments_carrier_length', `carrier IS NULL OR length(carrier) <= 100`)
@Check('ck_shipments_tracking_length', `tracking IS NULL OR length(tracking) <= 2000`)
@Check('ck_shipments_note_length', `note IS NULL OR length(note) <= 5000`)
@Check(
  'ck_shipments_in_only',
  `direction = 'IN' OR (expected_on IS NULL AND event_id IS NULL AND ready_at IS NULL AND pickup_until IS NULL)`,
)
@Check('ck_shipments_out_only', `direction = 'OUT' OR send_by IS NULL`)
@Check('ck_shipments_replace', `NOT replace_needed OR out_kind = 'RETURN'`)
@Check('ck_shipments_expected_xor_event', `expected_on IS NULL OR event_id IS NULL`)
@Check(
  'ck_shipments_done_via',
  `(done_at IS NULL) = (done_via IS NULL) AND (done_via IS NULL OR done_via IN ('MANUAL', 'TASK', 'EVENT'))`,
)
@Check(
  'ck_shipments_done_effects',
  `done_effects IS NULL OR (done_at IS NOT NULL AND jsonb_typeof(done_effects) = 'object')`,
)
export class Shipment extends SoftDeletableEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'text', enum: SHIPMENT_DIRECTIONS })
  direction: ShipmentDirection

  /** Nur OUT: Rücksendung oder Verschicken. */
  @Column({ type: 'text', nullable: true, enum: SHIPMENT_OUT_KINDS })
  outKind: ShipmentOutKind | null

  @Column({ type: 'text' })
  title: string

  /** Händler. FK nur in der Migration (siehe Klassenkommentar). */
  @Column({ type: 'uuid', nullable: true })
  shopId: string | null

  /** Gruppiert die Pakete einer Bestellung. */
  @Column({ type: 'text', nullable: true })
  orderRef: string | null

  @Column({ type: 'text', nullable: true })
  carrier: string | null

  /** Nummer oder Link — es wird nichts abgefragt. */
  @Column({ type: 'text', nullable: true })
  tracking: string | null

  /** Nur IN; leer, solange ein Lieferfenster (`eventId`) den Tag vorgibt. */
  @Column({ type: 'date', nullable: true })
  expectedOn: string | null

  /** Das Lieferfenster (nur IN). FK nur in der Migration. */
  @Column({ type: 'uuid', nullable: true })
  eventId: string | null

  /** Abhol- bzw. Abgabeort. FK nur in der Migration. */
  @Column({ type: 'uuid', nullable: true })
  pickupShopId: string | null

  /** Nur IN: liegt zur Abholung bereit. */
  @Column({ type: 'timestamptz', nullable: true })
  readyAt: Date | null

  /** Nur IN. */
  @Column({ type: 'date', nullable: true })
  pickupUntil: string | null

  /** Nur OUT: «aufgeben bis». */
  @Column({ type: 'date', nullable: true })
  sendBy: string | null

  /** Nur OUT/RETURN: beim Abgeben kommt der Artikel wieder auf die Liste. */
  @Column({ type: 'boolean', default: false })
  replaceNeeded: boolean

  /** Der Gang; n Sendungen je Aufgabe. FK nur in der Migration. */
  @Column({ type: 'uuid', nullable: true })
  taskId: string | null

  /** Die Aufgabe wurde für diese Sendung erzeugt (und darf mit ihr verschwinden). */
  @Column({ type: 'boolean', default: false })
  taskGenerated: boolean

  /** IN: erhalten, OUT: abgegeben. */
  @Column({ type: 'timestamptz', nullable: true })
  doneAt: Date | null

  @Column({ type: 'text', nullable: true, enum: SHIPMENT_DONE_VIA })
  doneVia: ShipmentDoneVia | null

  /** Was «erledigt» ausgelöst hat — für das Rückgängigmachen. */
  @Column({ type: 'jsonb', nullable: true })
  doneEffects: ShipmentDoneEffects | null

  @Column({ type: 'text', nullable: true })
  note: string | null

  @Column({
    type: 'tsvector',
    select: false,
    insert: false,
    update: false,
    generatedType: 'STORED',
    asExpression: `to_tsvector('german_unaccent'::regconfig, ((((((((COALESCE(title, ''::text) || ' '::text) || COALESCE(order_ref, ''::text)) || ' '::text) || COALESCE(carrier, ''::text)) || ' '::text) || COALESCE(tracking, ''::text)) || ' '::text) || COALESCE(note, ''::text)))`,
  })
  searchTsv: string

  /** Mandantenbindung — als Beziehung, damit TypeORM den Fremdschlüssel kennt. */
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}

/**
 * Ein Artikel in einer Sendung.
 *
 * Ohne `id` und ohne `updated_at`: der Schlüssel ist das Paar, und
 * `created_at` heisst «verknüpft seit» — der Vergleich mit `listed_at`
 * entscheidet, ob ein erledigtes Paket für den Artikel noch zählt.
 */
@Entity('shipment_items')
@Index('ix_shipment_items_item', { synchronize: false })
@Check('ck_shipment_items_quantity_note', `quantity_note IS NULL OR length(quantity_note) <= 100`)
export class ShipmentItem {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_shipment_items' })
  shipmentId: string

  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_shipment_items' })
  itemId: string

  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'text', nullable: true })
  quantityNote: string | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** Mandantensicher zusammengesetzt. Nie Relationsobjekte zuweisen — nur die Spalten. */
  @ManyToOne(() => Shipment, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'shipment_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  shipment: Shipment

  @ManyToOne(() => ProcurementItem, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'item_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  item: ProcurementItem

  /** Mandantenbindung — als Beziehung, damit TypeORM den Fremdschlüssel kennt. */
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
