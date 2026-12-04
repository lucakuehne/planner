import { z } from 'zod'

/**
 * Kapazität: wie viel Zeit an einem Wochentag zur Verfügung steht.
 *
 * Ein Profil ist eine vollständige Woche, kein Stapel einzelner Tage. Das
 * Schreiben ersetzt es deshalb als Ganzes — ein Tag für sich hätte keine
 * sinnvolle Teilaktualisierung, und zwei halb geschriebene Wochen wären
 * schwerer zu erklären als eine ersetzte.
 */

const minutesPerDay = z
  .number()
  .int()
  .min(0)
  .max(24 * 60, 'Mehr als 24 Stunden hat ein Tag nicht.')

export const capacitySlotSchema = z.object({
  /** ISO-Wochentag: 1 = Montag … 7 = Sonntag. */
  weekday: z.number().int().min(1).max(7),
  minutes: minutesPerDay,
})
export type CapacitySlotDto = z.infer<typeof capacitySlotSchema>

export const capacityProfileSchema = z.object({
  id: z.string(),
  validFrom: z.string(),
  /**
   * Nur die Tage, für die etwas hinterlegt ist.
   *
   * Ein fehlender Wochentag heisst **keine Obergrenze**, nicht null Minuten.
   * Der Unterschied entscheidet darüber, ob überhaupt gewarnt wird: wer nie
   * ein Profil angelegt hat, soll keine Überlastung gemeldet bekommen.
   */
  slots: z.array(capacitySlotSchema),
})
export type CapacityProfileDto = z.infer<typeof capacityProfileSchema>

/** Das Schreiben ersetzt die ganze Woche. Ein leeres Array löscht das Profil. */
export const capacityProfileInputSchema = z.object({
  slots: z.array(capacitySlotSchema).max(7),
})
export type CapacityProfileInput = z.infer<typeof capacityProfileInputSchema>
