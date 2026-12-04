import {
  CreateDateColumn,
  DeleteDateColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'

/**
 * Gemeinsame Spalten aller Fachtabellen.
 *
 * `timestamptz` ausnahmslos: die Datenbank haelt UTC, die Umrechnung nach
 * Europe/Zurich passiert erst an der UI-Grenze.
 */
export abstract class BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}

/**
 * Zusaetzlich mit Papierkorb-Faehigkeit.
 *
 * Alle Unique-Constraints auf solchen Tabellen muessen partiell sein
 * (`WHERE deleted_at IS NULL`), sonst blockiert ein geloeschter Datensatz
 * dauerhaft seinen Namen.
 */
export abstract class SoftDeletableEntity extends BaseEntity {
  @DeleteDateColumn({ type: 'timestamptz', nullable: true })
  deletedAt: Date | null
}
