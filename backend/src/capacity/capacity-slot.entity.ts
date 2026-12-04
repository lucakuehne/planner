import { Check, Column, Entity, JoinColumn, ManyToOne, Unique } from 'typeorm'
import { BaseEntity } from '../database/base.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { CapacityProfile } from './capacity-profile.entity'

/**
 * Die Zeit eines Wochentags innerhalb eines Profils.
 *
 * Normalisiert statt als `int[7]`: ein Array liesse sich weder mit einem
 * Check auf gültige Minutenwerte versehen noch je Wochentag einzeln
 * schreiben, und ein fehlender Eintrag hätte keine Entsprechung — genau der
 * Unterschied zwischen „kein Limit" und „null Minuten", an dem die ganze
 * Überlastungswarnung hängt.
 */
@Entity('capacity_slots')
@Unique('ux_capacity_slots_profile_weekday', ['profileId', 'weekday'])
@Check('ck_capacity_slots_weekday', `weekday BETWEEN 1 AND 7`)
@Check('ck_capacity_slots_minutes', `minutes BETWEEN 0 AND 1440`)
export class CapacitySlot extends BaseEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'uuid' })
  profileId: string

  /** ISO-Wochentag: 1 = Montag … 7 = Sonntag. */
  @Column({ type: 'smallint' })
  weekday: number

  @Column({ type: 'integer' })
  minutes: number

  @ManyToOne(() => CapacityProfile, (profile) => profile.slots, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'profile_id' })
  profile: CapacityProfile

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
