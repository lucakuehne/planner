import { HttpException } from '@nestjs/common'
import { type DictationErrorCode } from '@planner/shared'

/**
 * Fehler der Diktat-Erfassung als HTTP-Antwort `{ statusCode, message, code }`
 * (`docs/spec-diktat.md`, 4.3). Das Frontend liest `code` als `ApiError.code`.
 *
 * Jede Meldung sagt, dass der Text erhalten bleibt (er liegt auf dem Gerät).
 */

export const DICTATION_ERROR_STATUS: Record<DictationErrorCode, number> = {
  DICTATION_DISABLED: 503,
  DICTATION_BUDGET_EXHAUSTED: 402,
  DICTATION_UNAVAILABLE: 503,
  DICTATION_TIMEOUT: 504,
  DICTATION_MISCONFIGURED: 500,
  DICTATION_DAILY_LIMIT: 429,
  DICTATION_BUSY: 409,
  DICTATION_RESULT_EXPIRED: 410,
  DICTATION_UNPARSABLE: 422,
  DICTATION_TOO_LONG: 422,
}

export const DICTATION_ERROR_MESSAGES: Record<DictationErrorCode, string> = {
  DICTATION_DISABLED: 'Die Diktat-Erfassung ist nicht eingerichtet. Dein Text bleibt gespeichert.',
  DICTATION_BUDGET_EXHAUSTED: 'Das KI-Guthaben ist aufgebraucht. Dein Text bleibt gespeichert.',
  DICTATION_UNAVAILABLE: 'Der Dienst ist gerade nicht erreichbar. Dein Text bleibt gespeichert.',
  DICTATION_TIMEOUT: 'Die KI hat nicht rechtzeitig geantwortet. Dein Text bleibt gespeichert.',
  DICTATION_MISCONFIGURED:
    'Die Diktat-Erfassung ist falsch eingerichtet. Dein Text bleibt gespeichert.',
  // Ohne Zahl; mit Zahl über `dictationDailyLimitMessage(limit)`.
  DICTATION_DAILY_LIMIT:
    'Das Tageslimit für Diktate ist erreicht. Dein Text bleibt gespeichert; ab morgen geht es wieder.',
  DICTATION_BUSY: 'Ein Diktat wird gerade aufgeteilt, bitte kurz warten.',
  DICTATION_RESULT_EXPIRED: 'Ergebnis nicht mehr vorhanden.',
  DICTATION_UNPARSABLE: 'Konnte nicht automatisch aufgeteilt werden. Dein Text bleibt gespeichert.',
  DICTATION_TOO_LONG: 'Bitte in zwei Diktate aufteilen.',
}

/** «Heute wurden schon 50 Diktate aufgeteilt. …» */
export function dictationDailyLimitMessage(limit: number): string {
  return `Heute wurden schon ${limit} Diktate aufgeteilt. Dein Text bleibt gespeichert; ab morgen geht es wieder.`
}

export function dictationError(code: DictationErrorCode, message?: string): HttpException {
  const statusCode = DICTATION_ERROR_STATUS[code]
  return new HttpException(
    { statusCode, message: message ?? DICTATION_ERROR_MESSAGES[code], code },
    statusCode,
  )
}
