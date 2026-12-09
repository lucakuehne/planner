import { z } from 'zod'

/**
 * Diktat mit Mikrofon (Deepgram; `docs/spec-diktat-stimme.md`).
 *
 * Der Server gibt nie den Schlüssel heraus, nur einen kurzlebigen Token, mit
 * dem das Gerät die Verbindung zu Deepgram öffnet. Ton und Text laufen nie
 * über den Server. Er zählt nur die Minuten (reservieren beim Token, nach dem
 * Ende mit der gemeldeten Tondauer korrigieren).
 */

/** Vorgabe für `DICTATION_VOICE_MAX_SECONDS`: höchstens so lange eine Aufnahme. */
export const DICTATION_VOICE_DEFAULT_MAX_SECONDS = 300
/** Vorgabe für `DICTATION_VOICE_DAILY_MINUTES`: Minuten pro Zürcher Tag, ganze Installation. */
export const DICTATION_VOICE_DEFAULT_DAILY_MINUTES = 60
/** Weniger Rest als das: kein Token mehr (eine Aufnahme lohnt nicht). */
export const VOICE_MIN_SECONDS = 10
/** Höchstens so viele Stichwörter je Verbindung (Deepgram empfiehlt 20 bis 50). */
export const VOICE_KEYTERM_MAX_COUNT = 50
/** Spielraum einer Meldung über der Reservierung (gepufferter Ton, Abschluss). */
export const VOICE_REPORT_SLACK_SECONDS = 30
/** Obergrenze einer Aufnahme laut Konfiguration. */
export const VOICE_MAX_SECONDS_LIMIT = 3600

export const dictationVoiceStatusSchema = z.object({
  /** `true`, wenn `DEEPGRAM_API_KEY` gesetzt ist. */
  enabled: z.boolean(),
  /** Höchstdauer einer Aufnahme in Sekunden. */
  maxSeconds: z.number().int(),
  /** Tageskontingent der Installation in Sekunden (0 sperrt). */
  dailySeconds: z.number().int(),
  /** Heute (Zürcher Tag) verbraucht oder reserviert, in Sekunden. */
  usedSecondsToday: z.number().int(),
})
export type DictationVoiceStatusDto = z.infer<typeof dictationVoiceStatusSchema>

export const dictationVoiceTokenSchema = z.object({
  /** Kurzlebiger Token (JWT) von Deepgram; gilt nur für den Verbindungsaufbau. */
  accessToken: z.string().min(1),
  /** Sekunden, bis der Token abläuft. */
  expiresIn: z.number().positive(),
  /** Die Sitzung, unter der das Gerät nach dem Ende die Tondauer meldet. */
  sessionId: z.uuid(),
  /** So lange darf diese Aufnahme höchstens dauern (Grenze oder Rest des Tages). */
  maxSeconds: z.number().int().min(1),
  /** Läden- und Tag-Namen des Mandanten als Stichwörter (`keyterm`). */
  keyterms: z.array(z.string().min(1)).max(VOICE_KEYTERM_MAX_COUNT),
})
export type DictationVoiceTokenDto = z.infer<typeof dictationVoiceTokenSchema>

export const dictationVoiceUsageRequestSchema = z.object({
  sessionId: z.uuid(),
  /** Gestreamte Tondauer in ganzen Sekunden (aufgerundet). */
  seconds: z
    .number()
    .int()
    .min(0)
    .max(VOICE_MAX_SECONDS_LIMIT + VOICE_REPORT_SLACK_SECONDS),
})
export type DictationVoiceUsageRequest = z.infer<typeof dictationVoiceUsageRequestSchema>

/**
 * Fehlercodes des Mikrofons (`{ statusCode, message, code }`). Eigene Liste,
 * nicht in `DICTATION_ERROR_CODES`: die gehören dem Aufteilen.
 */
export const DICTATION_VOICE_ERROR_CODES = [
  'DICTATION_VOICE_DISABLED', // 503 kein Schlüssel
  'DICTATION_VOICE_UPSTREAM', // 502 Deepgram gibt keinen Token
  'DICTATION_VOICE_RATE_LIMIT', // 429 zu viele Token pro Person und Minute
  'DICTATION_VOICE_DAILY_LIMIT', // 429 Tageskontingent aufgebraucht
  'DICTATION_VOICE_SESSION_UNKNOWN', // 404 Meldung zu fremder oder unbekannter Sitzung
] as const
export type DictationVoiceErrorCode = (typeof DICTATION_VOICE_ERROR_CODES)[number]
