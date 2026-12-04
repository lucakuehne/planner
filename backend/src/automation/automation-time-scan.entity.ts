import { Check, Column, Entity, PrimaryColumn } from 'typeorm'

/**
 * Bis wohin der minütliche Sucher der Zeitauslöser zuletzt gesehen hat.
 *
 * Genau eine Zeile. Nur mit ihr lässt sich ein **verpasster** Zeitpunkt (der
 * Server stand) von einem **nie fälligen** unterscheiden (das Datum wurde
 * erst gesetzt, als der Zeitpunkt schon vorbei war) — nur der erste bekommt
 * einen `TOO_LATE`-Eintrag.
 */
@Entity('automation_time_scan')
@Check('ck_automation_time_scan_single', `id`)
export class AutomationTimeScan {
  @PrimaryColumn({ type: 'boolean', default: true })
  id: boolean

  @Column({ type: 'timestamptz' })
  scannedUntil: Date

  @Column({ type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date
}
