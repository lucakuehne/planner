import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm'
import { type DictationSampleDays } from '@planner/shared'
import { User } from './user.entity'

/** Persoenliche Einstellungen. 1:1 zum Benutzer, deshalb user_id als PK. */
@Entity('user_settings')
@Check('ck_user_settings_start_view', `start_view IN ('today', 'list', 'calendar')`)
@Check('ck_user_settings_briefing_hour', `briefing_hour BETWEEN 0 AND 23`)
@Check('ck_user_settings_snap', `calendar_snap_minutes IN (5, 10, 15, 30)`)
@Check('ck_user_settings_dictation_sample_days', `dictation_sample_days IN (30, 90, 365)`)
export class UserSettings {
  @PrimaryColumn({ type: 'uuid' })
  userId: string

  @Column({ type: 'text', default: 'today' })
  startView: 'today' | 'list' | 'calendar'

  /** Das Morgen-Briefing ist standardmässig aus — wer es will, schaltet es ein. */
  @Column({ type: 'boolean', default: false })
  briefingEnabled: boolean

  /** Die Stunde (Ortszeit), ab der das Briefing des Tages entsteht. */
  @Column({ type: 'integer', default: 7 })
  briefingHour: number

  /** «… ist bereit» nach einer Wartezeit in der App melden. */
  @Column({ type: 'boolean', default: true })
  stepReadyEnabled: boolean

  /** Erledigte Aufgaben sind standardmaessig ausgeblendet. */
  @Column({ type: 'boolean', default: false })
  showCompleted: boolean

  @Column({ type: 'integer', default: 15 })
  calendarSnapMinutes: number

  /** Diktate zum Verbessern aufbewahren: standardmässig ein (Entscheid vom 24.12.2026). */
  @Column({ type: 'boolean', default: true })
  dictationSamplesEnabled: boolean

  @Column({ type: 'integer', default: 90 })
  dictationSampleDays: DictationSampleDays

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date

  @OneToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User
}
