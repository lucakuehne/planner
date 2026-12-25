import type Anthropic from '@anthropic-ai/sdk'
import { APIConnectionError, APIConnectionTimeoutError, APIError } from '@anthropic-ai/sdk'
import { describe, expect, it } from 'vitest'
import { DictationDisabledError, DictationNetworkBlockedError } from './dictation-model-client'
import { classifyModelError, interpretModelMessage } from './dictation-model-errors'

/*
 * Fehlerabbildung und Auswertung (`docs/spec-diktat.md`, 4.5): jede Zeile der
 * Tabellen. Abgebildet wird nach Status, Typ und `error_code`, nie nach dem
 * Meldungstext.
 */

function apiError(
  status: number,
  type: string,
  options: { errorCode?: string; message?: string } = {},
): APIError {
  const body = {
    type: 'error',
    error: {
      type,
      message: options.message ?? 'Erfundener Fehler.',
      ...(options.errorCode ? { details: { error_code: options.errorCode } } : {}),
    },
  }
  return APIError.generate(status, body, undefined, new Headers({ 'request-id': 'req_test' }))
}

function connectionError(code: string): APIConnectionError {
  const cause = Object.assign(new Error(`connect ${code} 192.0.2.1:443`), { code })
  return new APIConnectionError({ cause: new TypeError('fetch failed', { cause }) })
}

describe('classifyModelError', () => {
  it.each([
    [402, 'billing_error', undefined],
    [429, 'rate_limit_error', 'enforced_spend_limit_reached'],
  ])('%i %s %s → ERROR, BUDGET_EXHAUSTED, keine Wiederholung', (status, type, errorCode) => {
    const result = classifyModelError(apiError(status, type, { errorCode }))
    expect(result).toMatchObject({
      outcome: 'ERROR',
      code: 'DICTATION_BUDGET_EXHAUSTED',
      retry: false,
    })
    expect(result.log).toMatchObject({ status, type, requestId: 'req_test' })
    expect(result.log.errorCode).toBe(errorCode ?? null)
  })

  it.each([
    [429, 'rate_limit_error'],
    [500, 'api_error'],
    [502, 'api_error'],
    [503, 'api_error'],
    [529, 'overloaded_error'],
  ])('%i %s → NOT_SENT, UNAVAILABLE, einmal wiederholen', (status, type) => {
    expect(classifyModelError(apiError(status, type))).toMatchObject({
      outcome: 'NOT_SENT',
      code: 'DICTATION_UNAVAILABLE',
      retry: true,
      log: { status, type },
    })
  })

  it.each(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH'])(
    'Verbindungsfehler %s → NOT_SENT, einmal wiederholen',
    (code) => {
      expect(classifyModelError(connectionError(code))).toMatchObject({
        outcome: 'NOT_SENT',
        code: 'DICTATION_UNAVAILABLE',
        retry: true,
      })
    },
  )

  it('findet den Code auch in einem AggregateError (mehrere Adressen)', () => {
    const inner = Object.assign(new Error('connect'), { code: 'ECONNREFUSED' })
    const error = new APIConnectionError({
      cause: new TypeError('fetch failed', { cause: new AggregateError([inner]) }),
    })
    expect(classifyModelError(error).outcome).toBe('NOT_SENT')
  })

  it('APIConnectionTimeoutError → TIMEOUT, zählt, nie wiederholt', () => {
    expect(classifyModelError(new APIConnectionTimeoutError())).toMatchObject({
      outcome: 'TIMEOUT',
      code: 'DICTATION_TIMEOUT',
      retry: false,
    })
  })

  it.each([
    ['ECONNRESET', connectionError('ECONNRESET')],
    ['ohne Ursache', new APIConnectionError({})],
  ])('übrige APIConnectionError (%s) → TIMEOUT, nie wiederholt', (_label, error) => {
    expect(classifyModelError(error)).toMatchObject({
      outcome: 'TIMEOUT',
      code: 'DICTATION_TIMEOUT',
      retry: false,
    })
  })

  it.each([
    [408, 'timeout_error'],
    [499, 'api_error'],
    [504, 'timeout_error'],
  ])('%i → TIMEOUT, nie wiederholt', (status, type) => {
    expect(classifyModelError(apiError(status, type))).toMatchObject({
      outcome: 'TIMEOUT',
      code: 'DICTATION_TIMEOUT',
      retry: false,
    })
  })

  it.each([
    [400, 'invalid_request_error'],
    [401, 'authentication_error'],
    [403, 'permission_error'],
    [404, 'not_found_error'],
    [413, 'request_too_large'],
    [422, 'invalid_request_error'],
  ])('%i → ERROR, MISCONFIGURED, keine Wiederholung', (status, type) => {
    expect(classifyModelError(apiError(status, type))).toMatchObject({
      outcome: 'ERROR',
      code: 'DICTATION_MISCONFIGURED',
      retry: false,
    })
  })

  it.each([
    ['DictationNetworkBlockedError', new DictationNetworkBlockedError()],
    ['DictationDisabledError', new DictationDisabledError()],
    ['Error', new Error('irgendwas')],
    ['kein Error', 'nur ein Text'],
  ])('%s → ERROR, MISCONFIGURED', (_label, error) => {
    expect(classifyModelError(error)).toMatchObject({
      outcome: 'ERROR',
      code: 'DICTATION_MISCONFIGURED',
      retry: false,
      log: { status: null, type: null, errorCode: null, requestId: null },
    })
  })

  it('bildet nie nach Meldungstext ab', () => {
    // Ein 400, dessen Text nach Überlastung oder Guthaben klingt, bleibt 400.
    expect(
      classifyModelError(apiError(400, 'invalid_request_error', { message: 'Overloaded, 529' })),
    ).toMatchObject({ outcome: 'ERROR', code: 'DICTATION_MISCONFIGURED' })
    expect(
      classifyModelError(
        apiError(429, 'rate_limit_error', { message: 'enforced_spend_limit_reached billing' }),
      ),
    ).toMatchObject({ outcome: 'NOT_SENT', code: 'DICTATION_UNAVAILABLE' })
    // Ein gewöhnlicher Fehler mit Netz-Wörtern im Text ist kein Netzfehler.
    expect(classifyModelError(new Error('ECONNREFUSED timeout 504'))).toMatchObject({
      outcome: 'ERROR',
      code: 'DICTATION_MISCONFIGURED',
    })
    // Ein Verbindungsfehler, dessen Text einen Code nennt, dessen `code` aber fehlt.
    expect(
      classifyModelError(
        new APIConnectionError({ cause: new TypeError('connect ECONNREFUSED 192.0.2.1:443') }),
      ).outcome,
    ).toBe('TIMEOUT')
  })

  it('liest Typ und error_code auch aus dem Rumpf', () => {
    const error = apiError(429, 'rate_limit_error', { errorCode: 'enforced_spend_limit_reached' })
    // Der Rumpf allein entscheidet, wenn die Felder des SDK fehlen.
    Object.defineProperty(error, 'errorCode', { value: null })
    Object.defineProperty(error, 'type', { value: null })
    expect(classifyModelError(error)).toMatchObject({
      code: 'DICTATION_BUDGET_EXHAUSTED',
      log: { type: 'rate_limit_error', errorCode: 'enforced_spend_limit_reached' },
    })
  })
})

// ── Antwort auswerten ───────────────────────────────────────────────────────

const VALID_TEXT = JSON.stringify({
  entries: [
    {
      kind: 'TASK',
      title: 'Formular unterschreiben',
      fragment: 'Formular unterschreiben',
      unsure: [],
      recognitionFixes: [],
      tags: [],
      note: '',
      recurrence: '',
      dates: [{ field: 'dueDate', value: '2026-12-04', basis: 'WEEKDAY', weekday: 5, offset: 0 }],
      times: [],
      durationMinutes: 0,
      allDay: false,
      showAsFree: false,
      location: '',
      quantity: '',
      places: [],
      shipmentType: 'NONE',
      merchant: '',
      pickupPlace: '',
      tracking: '',
      changeOp: 'NONE',
      targetKind: 'NONE',
      targetTitle: '',
      targetPlace: '',
      shiftMinutes: 0,
      removePlaces: [],
      steps: [],
      stepsInOrder: false,
      stepWaits: [],
    },
  ],
})

function message(
  overrides: Partial<Anthropic.Message> & Record<string, unknown>,
): Anthropic.Message {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-5',
    content: [{ type: 'text', text: VALID_TEXT, citations: null }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 1500, output_tokens: 250 },
    _request_id: 'req_msg',
    ...overrides,
  } as unknown as Anthropic.Message
}

describe('interpretModelMessage', () => {
  it('end_turn mit gültigem JSON → flache Form samt Kennzahlen', () => {
    const result = interpretModelMessage(message({}))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.output.entries).toHaveLength(1)
    expect(result.output.entries[0]).toMatchObject({
      kind: 'TASK',
      title: 'Formular unterschreiben',
      dueDate: { value: '2026-12-04', basis: 'WEEKDAY', weekday: 5, offset: 0 },
      onDate: { value: '', basis: 'NONE' },
    })
    expect(result.info).toMatchObject({
      stopReason: 'end_turn',
      inputTokens: 1500,
      outputTokens: 250,
      requestId: 'req_msg',
      failure: null,
    })
  })

  it('nimmt den ersten Textblock nach Typ (ein thinking-Block geht voran)', () => {
    const result = interpretModelMessage(
      message({
        content: [
          { type: 'thinking', thinking: '{"entries": "kein JSON hier"', signature: 's' },
          { type: 'text', text: VALID_TEXT, citations: null },
        ] as Anthropic.ContentBlock[],
      }),
    )
    expect(result.ok).toBe(true)
  })

  it('stop_sequence wird wie end_turn gelesen', () => {
    expect(interpretModelMessage(message({ stop_reason: 'stop_sequence' })).ok).toBe(true)
  })

  it('refusal → REFUSED, UNPARSABLE, Kategorie fürs Protokoll; vor jedem Inhalt', () => {
    const result = interpretModelMessage(
      message({
        stop_reason: 'refusal',
        stop_details: { type: 'refusal', category: 'cyber', explanation: null },
      }),
    )
    expect(result).toMatchObject({
      ok: false,
      outcome: 'REFUSED',
      code: 'DICTATION_UNPARSABLE',
      info: { stopReason: 'refusal', stopCategory: 'cyber' },
    })
  })

  it('max_tokens → MAX_TOKENS, TOO_LONG, auch wenn der Text noch lesbar wäre', () => {
    expect(interpretModelMessage(message({ stop_reason: 'max_tokens' }))).toMatchObject({
      ok: false,
      outcome: 'MAX_TOKENS',
      code: 'DICTATION_TOO_LONG',
    })
  })

  it.each(['tool_use', 'pause_turn', 'model_context_window_exceeded', null])(
    'stop_reason %s → UNPARSABLE',
    (stopReason) => {
      expect(
        interpretModelMessage(message({ stop_reason: stopReason as Anthropic.StopReason })),
      ).toMatchObject({
        ok: false,
        outcome: 'UNPARSABLE',
        code: 'DICTATION_UNPARSABLE',
        info: { failure: 'STOP_REASON' },
      })
    },
  )

  it('kein Textblock → UNPARSABLE', () => {
    expect(
      interpretModelMessage(
        message({
          content: [{ type: 'thinking', thinking: 'nur Denken', signature: 's' }] as never,
        }),
      ),
    ).toMatchObject({ ok: false, outcome: 'UNPARSABLE', info: { failure: 'NO_TEXT' } })
  })

  it('ungültiges JSON → UNPARSABLE ohne Meldung von JSON.parse', () => {
    const result = interpretModelMessage(
      message({ content: [{ type: 'text', text: '{"entries": [', citations: null }] }),
    )
    expect(result).toMatchObject({ ok: false, outcome: 'UNPARSABLE', info: { failure: 'JSON' } })
    expect(JSON.stringify(result)).not.toContain('entries')
  })

  it('schemafremde Antwort → UNPARSABLE mit Anzahl der Abweichungen, ohne Inhalt', () => {
    const result = interpretModelMessage(
      message({
        content: [
          {
            type: 'text',
            text: JSON.stringify({ entries: [{ kind: 'TASK', title: 'Geheimer Titel' }] }),
            citations: null,
          },
        ],
      }),
    )
    expect(result).toMatchObject({ ok: false, outcome: 'UNPARSABLE', info: { failure: 'SCHEMA' } })
    if (result.ok) return
    expect(result.info.schemaIssues).toBeGreaterThan(0)
    expect(JSON.stringify(result)).not.toContain('Geheimer Titel')
  })
})
