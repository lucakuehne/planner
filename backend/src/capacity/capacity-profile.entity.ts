import { Column, Entity, JoinColumn, ManyToOne, OneToMany, Unique } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { CapacitySlot } from './capacity-slot.entity'

/**
 * Wie viel Zeit zur Verfügung steht — die Arbeitszeit des Mandanten.
 *
 * `validFrom` hält die spätere Historisierung offen: wer im Januar seine
 * Arbeitszeit ändert, soll den Dezember nicht rückwirkend umdeuten. Heute
 * wird immer nur das jüngste Profil gelesen; die Spalte kostet nichts und
 * erspart später eine Migration auf einer dann gefüllten Tabelle.
 */
@Entity('capacity_profiles')
@Unique('ux_capacity_profiles_workspace_id_id', ['workspaceId', 'id'])
@Unique('ux_capacity_profiles_valid_from', ['workspaceId', 'validFrom'])
export class CapacityProfile extends BaseEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  /**
   * Ab wann dieses Profil gilt. Ein reines Kalenderdatum: eine Arbeitszeit
   * beginnt an einem Tag, nicht zu einer Uhrzeit.
   *
   * Ohne Vorgabewert in der Datenbank — der Dienst setzt ihn immer selbst,
   * und `CURRENT_DATE` liesse sich zwischen Entität und Schema nicht stabil
   * vergleichen (PostgreSQL normalisiert es zu `('now'::text)::date`).
   */
  @Column({ type: 'date' })
  validFrom: string

  @OneToMany(() => CapacitySlot, (slot) => slot.profile)
  slots: CapacitySlot[]

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
