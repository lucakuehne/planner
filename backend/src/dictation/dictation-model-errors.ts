import type Anthropic from '@anthropic-ai/sdk'
import { APIConnectionError, APIConnectionTimeoutError, APIError } from '@anthropic-ai/sdk'
import { type DictationErrorCode, type DictationModelOutput } from '@planner/shared'
import { type DictationClock } from './dictation-clock'
import { type DictationModelClient } from './dictation-model-client'
import { dictationWireSchema, toFlatOutput } from './dictation-model-schema'

/**
 * Fehlerabbildung und Auswertung eines Aufrufs von Claude
 * (`docs/spec-diktat.md`, 4.5).
 *
 * Abgebildet wird nach HTTP-Status, Fehlertyp und `error_code` der API, **nie
 * nach Meldungstext** (dessen Wortlaut kann sich ändern). Eine Antwort wird
 * immer zuerst nach `stop_reason` beurteilt.
 *
 * Nichts hier gibt Inhalte weiter: keine Ausgabe der KI, keine Meldung von
 * `JSON.parse` (sie enthält Ausgabe), keine zod-Issues (nur deren Anzahl).
 */

/** Ausgang eines gescheiterten Aufrufs, wie er in `dictation_runs.outcome` landet. */
export type ModelCallOutcome =
  'REFUSED' | 'UNPARSABLE' | 'MAX_TOKENS' | 'TIMEOUT' | 'NOT_SENT' | 'ERROR'

/** Was über einen Fehler ins Protokoll darf. */
export interface ModelErrorLog {
  name: string
  status: number | null
  type: string | null
  errorCode: string | null
  requestId: string | null
}

export interface ModelErrorClass {
  outcome: ModelCallOutcome
  code: DictationErrorCode
  /** Einmal wiederholen (nach 2 s), nur wenn noch keine Ausgabe entstanden ist. */
  retry: boolean
  log: ModelErrorLog
}

/** Wartezeit vor der einen Wiederholung. */
export const DICTATION_RETRY_DELAY_MS = 2000

/** Status, die einmal wiederholt werden (die API hat nichts verarbeitet). */
const RETRY_STATUSES: ReadonlySet<number> = new Set([429, 500, 502, 503, 529])
/** Die Anfrage kam an, die Antwort blieb aus: es kann gekostet haben. */
const TIMEOUT_STATUSES: ReadonlySet<number> = new Set([408, 499, 504])
/** Verbindungsfehler, die sicher vor dem Senden lagen. */
const NOT_SENT_CONNECTION_CODES: ReadonlySet<string> = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
])

const SPEND_LIMIT_ERROR_CODE = 'enforced_spend_limit_reached'

function errorName(error: unknown): string {
  if (error instanceof Error) return error.constructor.name || error.name || 'Error'
  return typeof error
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/** `err.error?.error?.<key>` aus dem JSON-Rumpf der Fehlerantwort. */
function bodyError(error: APIError): { type?: unknown; details?: { error_code?: unknown } } {
  const body = error.error as { error?: unknown } | undefined
  const inner = body && typeof body === 'object' ? body.error : undefined
  return inner && typeof inner === 'object'
    ? (inner as { type?: unknown; details?: { error_code?: unknown } })
    : {}
}

/**
 * Hat ein Verbindungsfehler einen der eindeutigen Codes «vor dem Senden»?
 *
 * undici wirft `TypeError('fetch failed')` mit der Ursache im `cause`
 * (bei mehreren Adressen ein `AggregateError` mit `errors`); das SDK legt
 * diesen Fehler wiederum in `cause`. Deshalb die Kette entlang, nie über den
 * Meldungstext.
 */
function hasNotSentCode(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 5) return false
  const code = (error as { code?: unknown }).code
  if (typeof code === 'string' && NOT_SENT_CONNECTION_CODES.has(code)) return true
  const nested = (error as { errors?: unknown }).errors
  if (Array.isArray(nested) && nested.some((inner) => hasNotSentCode(inner, depth + 1))) return true
  return hasNotSentCode((error as { cause?: unknown }).cause, depth + 1)
}

/** Fehler eines Aufrufs → Ausgang, Code fürs Gerät, Wiederholung, Protokoll. */
export function classifyModelError(error: unknown): ModelErrorClass {
  const name = errorName(error)

  if (error instanceof APIConnectionTimeoutError) {
    return {
      outcome: 'TIMEOUT',
      code: 'DICTATION_TIMEOUT',
      retry: false,
      log: { name, status: null, type: null, errorCode: null, requestId: null },
    }
  }
  if (error instanceof APIConnectionError) {
    const log = { name, status: null, type: null, errorCode: null, requestId: null }
    // Nur eindeutig nicht Gesendetes zählt nicht; jeder andere Abbruch kann
    // gekostet haben und zählt als TIMEOUT (lieber einmal zu viel gezählt).
    return hasNotSentCode(error)
      ? { outcome: 'NOT_SENT', code: 'DICTATION_UNAVAILABLE', retry: true, log }
      : { outcome: 'TIMEOUT', code: 'DICTATION_TIMEOUT', retry: false, log }
  }
  if (error instanceof APIError && typeof error.status === 'number') {
    const inner = bodyError(error)
    const status = error.status
    const type = stringOrNull(error.type) ?? stringOrNull(inner.type)
    const errorCode = stringOrNull(error.errorCode) ?? stringOrNull(inner.details?.error_code)
    const log = { name, status, type, errorCode, requestId: stringOrNull(error.requestID) }

    if (status === 402 || (status === 429 && errorCode === SPEND_LIMIT_ERROR_CODE)) {
      return { outcome: 'ERROR', code: 'DICTATION_BUDGET_EXHAUSTED', retry: false, log }
    }
    if (RETRY_STATUSES.has(status)) {
      return { outcome: 'NOT_SENT', code: 'DICTATION_UNAVAILABLE', retry: true, log }
    }
    if (TIMEOUT_STATUSES.has(status)) {
      return { outcome: 'TIMEOUT', code: 'DICTATION_TIMEOUT', retry: false, log }
    }
    return { outcome: 'ERROR', code: 'DICTATION_MISCONFIGURED', retry: false, log }
  }
  // DictationNetworkBlockedError, DictationDisabledError und alles andere:
  // ein Fehler der Einrichtung, nichts wurde gesendet.
  return {
    outcome: 'ERROR',
    code: 'DICTATION_MISCONFIGURED',
    retry: false,
    log: { name, status: null, type: null, errorCode: null, requestId: null },
  }
}

// ── Antwort auswerten ───────────────────────────────────────────────────────

/** Warum eine Antwort unbrauchbar war, ohne ihren Inhalt. */
export type ModelAnswerFailure = 'STOP_REASON' | 'NO_TEXT' | 'JSON' | 'SCHEMA'

/** Alles, was über einen Aufruf ins Protokoll und in `dictation_runs` darf. */
export interface ModelCallInfo {
  /** Anzahl Aufrufe (2 nach einer Wiederholung). */
  attempts: number
  stopReason: string | null
  /** `stop_details.category` bei einer Absage. */
  stopCategory: string | null
  inputTokens: number | null
  outputTokens: number | null
  requestId: string | null
  failure: ModelAnswerFailure | null
  /** Anzahl zod-Issues, nie die Issues selbst. */
  schemaIssues: number | null
  error: ModelErrorLog | null
}

export type DictationModelCallResult =
  | { ok: true; output: DictationModelOutput; info: ModelCallInfo }
  | { ok: false; outcome: ModelCallOutcome; code: DictationErrorCode; info: ModelCallInfo }

function emptyInfo(): ModelCallInfo {
  return {
    attempts: 1,
    stopReason: null,
    stopCategory: null,
    inputTokens: null,
    outputTokens: null,
    requestId: null,
    failure: null,
    schemaIssues: null,
    error: null,
  }
}

function tokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
}

/**
 * Eine Antwort von Claude beurteilen, **immer zuerst nach `stop_reason`**:
 * `refusal` → REFUSED, `max_tokens` → MAX_TOKENS (keine Wiederholung),
 * `end_turn`/`stop_sequence` → ersten Textblock (nach Typ; ein
 * `thinking`-Block kann vorangehen) als JSON lesen, gegen die Wire-Form
 * prüfen und in die flache Form bringen; alles andere → UNPARSABLE.
 */
export function interpretModelMessage(message: Anthropic.Message): DictationModelCallResult {
  const details = message.stop_details as { category?: unknown } | null | undefined
  const info: ModelCallInfo = {
    ...emptyInfo(),
    stopReason: stringOrNull(message.stop_reason),
    stopCategory: stringOrNull(details?.category),
    inputTokens: tokenCount(message.usage?.input_tokens),
    outputTokens: tokenCount(message.usage?.output_tokens),
    requestId: stringOrNull((message as { _request_id?: unknown })._request_id),
  }
  const fail = (
    outcome: ModelCallOutcome,
    code: DictationErrorCode,
    failure: ModelAnswerFailure | null,
  ): DictationModelCallResult => ({ ok: false, outcome, code, info: { ...info, failure } })

  switch (message.stop_reason) {
    case 'refusal':
      return fail('REFUSED', 'DICTATION_UNPARSABLE', null)
    case 'max_tokens':
      return fail('MAX_TOKENS', 'DICTATION_TOO_LONG', null)
    case 'end_turn':
    case 'stop_sequence':
      break
    default:
      return fail('UNPARSABLE', 'DICTATION_UNPARSABLE', 'STOP_REASON')
  }

  const block = (message.content ?? []).find((candidate) => candidate.type === 'text')
  if (!block || block.type !== 'text') return fail('UNPARSABLE', 'DICTATION_UNPARSABLE', 'NO_TEXT')

  let json: unknown
  try {
    json = JSON.parse(block.text)
  } catch {
    // Die Meldung von JSON.parse enthält Ausgabe: sie bleibt hier.
    return fail('UNPARSABLE', 'DICTATION_UNPARSABLE', 'JSON')
  }
  const parsed = dictationWireSchema.safeParse(json)
  if (!parsed.success) {
    return {
      ok: false,
      outcome: 'UNPARSABLE',
      code: 'DICTATION_UNPARSABLE',
      info: { ...info, failure: 'SCHEMA', schemaIssues: parsed.error.issues.length },
    }
  }
  return { ok: true, output: toFlatOutput(parsed.data), info }
}

/**
 * Claude aufrufen, Fehler abbilden, höchstens einmal wiederholen.
 *
 * Wiederholt wird nur, was sicher nichts verarbeitet hat (`retry`), und nur,
 * solange keine Antwort vorliegt; gewartet wird mit `clock.sleep(2000)`.
 * Scheitert auch die Wiederholung, gilt die Klasse des zweiten Fehlers.
 */
export async function callDictationModel(
  client: DictationModelClient,
  params: Anthropic.MessageCreateParamsNonStreaming,
  clock: Pick<DictationClock, 'sleep'>,
): Promise<DictationModelCallResult> {
  for (let attempts = 1; ; attempts += 1) {
    let message: Anthropic.Message
    try {
      message = await client.createMessage(params)
    } catch (error) {
      const failure = classifyModelError(error)
      if (failure.retry && attempts === 1) {
        await clock.sleep(DICTATION_RETRY_DELAY_MS)
        continue
      }
      return {
        ok: false,
        outcome: failure.outcome,
        code: failure.code,
        info: { ...emptyInfo(), attempts, requestId: failure.log.requestId, error: failure.log },
      }
    }
    const result = interpretModelMessage(message)
    result.info.attempts = attempts
    return result
  }
}
