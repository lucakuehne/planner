import { z } from 'zod'

/**
 * Persönliche Einstellungen — genau eine Zeile je Benutzer.
 *
 * Das Morgen-Briefing ist **standardmässig aus**: wer es will, schaltet es
 * ein und wählt die Stunde. Eine Benachrichtigung, um die niemand gebeten
 * hat, lernt man schnell zu übersehen.
 */
export const START_VIEWS = ['today', 'list', 'calendar'] as const

export const userSettingsSchema = z.object({
  startView: z.enum(START_VIEWS),
  briefingEnabled: z.boolean(),
  /** Die Stunde (Ortszeit), ab der das Briefing des Tages entsteht. */
  briefingHour: z.number().int().min(0).max(23),
  /** In der App melden, wenn die Wartezeit vor einem Schritt vorbei ist (standardmässig ein). */
  stepReadyEnabled: z.boolean(),
  showCompleted: z.boolean(),
  calendarSnapMinutes: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(30)]),
  /**
   * Diktate zum Verbessern aufbewahren (`contracts/dictation-samples.ts`):
   * **standardmässig ein** (Entscheid vom 24.12.2026), je Person abschaltbar.
   */
  dictationSamplesEnabled: z.boolean(),
  /** Aufbewahrung in Tagen; «Behalten» nimmt einzelne Diktate aus. */
  dictationSampleDays: z.union([z.literal(30), z.literal(90), z.literal(365)]),
})
export type UserSettingsDto = z.infer<typeof userSettingsSchema>

export const updateUserSettingsSchema = userSettingsSchema.partial()
export type UpdateUserSettingsRequest = z.infer<typeof updateUserSettingsSchema>
