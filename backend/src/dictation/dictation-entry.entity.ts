import { DICTATION_ENTITY_KINDS, type DictationEntityKind } from '@planner/shared'
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm'
import { User } from '../users/user.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Welche Karte (`entryId`) welchen Eintrag angelegt hat: macht `commit`
 * idempotent.
 *
 * Die Zeile entsteht als Erstes in der Transaktion des Eintrags und bekommt
 * `entityId` erst am Ende; eine gescheiterte Transaktion rollt sie mit
 * zurück. Jede festgeschriebene Zeile mit `op = 'CREATE'` hat also eine
 * `entityId`; Änderungen (`docs/spec-diktat-aendern.md`) tragen die Zeile des
 * geänderten Eintrags, bei einem übersprungenen Serienvorkommen keine. Nur
 * Kennungen, kein Inhalt; die Tabelle wird nie aufgeräumt.
 */
@Entity('dictation_entries')
@Index('ix_dictation_entries_workspace_id', ['workspaceId', 'createdAt'])
@Check('ck_dictation_entries_kind', `kind IN ('TASK', 'EVENT', 'ITEM', 'SHIPMENT')`)
@Check('ck_dictation_entries_op', `op IN ('CREATE', 'UPDATE', 'DONE', 'DELETE')`)
@Check('ck_dictation_entries_relisted', `NOT relisted OR (kind = 'ITEM' AND op = 'CREATE')`)
export class DictationEntry {
  @PrimaryColumn('uuid')
  entryId: string

  /** Die Prüfliste auf dem Gerät. Nur protokolliert. */
  @Column({ type: 'uuid' })
  dictationId: string

  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  userId: string

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  @Column({ type: 'text', enum: DICTATION_ENTITY_KINDS })
  kind: DictationEntityKind

  /** `CREATE` beim Anlegen, sonst die Änderung. */
  @Column({ type: 'text', default: 'CREATE' })
  op: 'CREATE' | 'UPDATE' | 'DONE' | 'DELETE'

  /** Angelegte bzw. wieder aufgelistete Kennung; bei Terminen die Zeilen-UUID. */
  @Column({ type: 'uuid', nullable: true })
  entityId: string | null

  /** Ein besorgter Artikel gleichen Namens kam wieder auf die Liste. */
  @Column({ type: 'boolean', default: false })
  relisted: boolean

  /** Läden, die beim Übernehmen dieses Eintrags neu entstanden. */
  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  createdShopIds: string[]

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User
}
