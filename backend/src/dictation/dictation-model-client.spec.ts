import { DICTATION_MODELS } from '@planner/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../config/env'
import {
  FAKE_ANTHROPIC_MESSAGES_URL,
  FakeAnthropic,
  connectionErrorReply,
  entriesReply,
  errorReply,
  hangingReply,
  maxTokensReply,
  messageReply,
  refusalReply,
} from './dictation-fake-anthropic'
import { createDictationModelClient, setDictationTestFetch } from './dictation-model-client'
import { DICTATION_RETRY_DELAY_MS, callDictationModel } from './dictation-model-errors'
import { buildDictationRequest } from './dictation-prompt'

/*
 * Der echte SDK-Client (`@anthropic-ai/sdk` 1.16.0) mit falschem `fetch` und
 * HTTP-Fixtures (`docs/spec-diktat.md`, 7.3). Kein Netz: jeder Test benutzt
 * `FakeAnthropic`, ein Spion auf `globalThis.fetch` darf nie anspringen. Die
 * Uhr wartet nicht (`sleep` kehrt sofort zurück) und zählt die Wartezeiten.
 */

const FAKE_KEY = 'sk-ant-test-nicht-echt'
const config = loadConfig({
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  PUBLIC_BASE_URL: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  NODE_ENV: 'test',
  ANTHROPIC_API_KEY: FAKE_KEY,
})

/** Titel bestehender Einträge: Sie dürfen nie im Request stehen. */
const EXISTING_TITLES = [
  'Steuererklärung abschicken',
  'Zahnarzt Kontrolle Dr. Brunner',
  'Galaxus Monitor 27 Zoll',
  'Hafermilch Barista',
]

function request(model: string = config.dictation.model) {
  return buildDictationRequest({
    text: 'Morgen um halb drei Zahnarzt, und bis Freitag die Steuern erledigen.',
    dictatedAt: new Date('2026-12-02T08:15:00Z'),
    shops: ['Coop', 'Migros'],
    tags: ['Arbeit', 'Familie'],
    model,
  })
}

function setup(options: { timeoutMs?: number } = {}) {
  const realFetch = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Das echte fetch darf im Test nie gerufen werden.'))
  const anthropic = new FakeAnthropic()
  const client = createDictationModelClient(config, {
    fetch: anthropic.fetch,
    timeoutMs: options.timeoutMs,
  })
  const sleeps: number[] = []
  const clock = {
    sleep: async (ms: number) => {
      sleeps.push(ms)
    },
  }
  const call = () => callDictationModel(client, request(), clock)
  return { anthropic, call, sleeps, realFetch }
}

afterEach(() => {
  setDictationTestFetch(null)
  vi.restoreAllMocks()
})

describe('callDictationModel mit dem echten SDK-Client', () => {
  it('gültige Antwort: flache Form, Kennzahlen, ein Aufruf an api.anthropic.com', async () => {
    const { anthropic, call, sleeps, realFetch } = setup()
    anthropic.reply(
      entriesReply([{ kind: 'TASK', title: 'Steuern erledigen', fragment: 'Steuern erledigen' }], {
        requestId: 'req_ok',
        usage: { input_tokens: 1800, output_tokens: 220 },
      }),
    )
    const result = await call()

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.output.entries).toEqual([
      expect.objectContaining({ kind: 'TASK', title: 'Steuern erledigen' }),
    ])
    expect(result.info).toMatchObject({
      attempts: 1,
      stopReason: 'end_turn',
      inputTokens: 1800,
      outputTokens: 220,
      requestId: 'req_ok',
    })
    expect(anthropic.calls).toHaveLength(1)
    expect(anthropic.calls[0]!.url).toBe(FAKE_ANTHROPIC_MESSAGES_URL)
    expect(anthropic.calls[0]!.method).toBe('POST')
    expect(sleeps).toEqual([])
    expect(realFetch).not.toHaveBeenCalled()
  })

  it('thinking-Block zuerst: der Textblock wird nach Typ gefunden', async () => {
    const { anthropic, call } = setup()
    anthropic.reply(entriesReply([{ kind: 'EVENT', title: 'Zahnarzt' }], { thinkingFirst: true }))
    const result = await call()
    expect(result.ok).toBe(true)
  })

  it('refusal mit stop_details → REFUSED, Kategorie im Protokoll, keine Wiederholung', async () => {
    const { anthropic, call, sleeps } = setup()
    anthropic.reply(refusalReply('cyber'))
    expect(await call()).toMatchObject({
      ok: false,
      outcome: 'REFUSED',
      code: 'DICTATION_UNPARSABLE',
      info: { stopReason: 'refusal', stopCategory: 'cyber', attempts: 1 },
    })
    expect(anthropic.calls).toHaveLength(1)
    expect(sleeps).toEqual([])
  })

  it('max_tokens mit abgeschnittenem JSON → MAX_TOKENS, TOO_LONG, keine Wiederholung', async () => {
    const { anthropic, call } = setup()
    anthropic.reply(maxTokensReply())
    expect(await call()).toMatchObject({
      ok: false,
      outcome: 'MAX_TOKENS',
      code: 'DICTATION_TOO_LONG',
      info: { outputTokens: 8000 },
    })
    expect(anthropic.calls).toHaveLength(1)
  })

  it('kein Textblock → UNPARSABLE', async () => {
    const { anthropic, call } = setup()
    anthropic.reply(
      messageReply({ content: [{ type: 'thinking', thinking: 'nur Denken', signature: 's' }] }),
    )
    expect(await call()).toMatchObject({
      ok: false,
      outcome: 'UNPARSABLE',
      code: 'DICTATION_UNPARSABLE',
      info: { failure: 'NO_TEXT' },
    })
  })

  it('ungültiges JSON → UNPARSABLE', async () => {
    const { anthropic, call } = setup()
    anthropic.reply(messageReply({ content: [{ type: 'text', text: 'Hier sind die Einträge:' }] }))
    expect(await call()).toMatchObject({
      ok: false,
      outcome: 'UNPARSABLE',
      info: { failure: 'JSON' },
    })
  })

  it('schemafremde Antwort → UNPARSABLE', async () => {
    const { anthropic, call } = setup()
    anthropic.reply(
      messageReply({ content: [{ type: 'text', text: '{"items":[{"kind":"TASK"}]}' }] }),
    )
    expect(await call()).toMatchObject({
      ok: false,
      outcome: 'UNPARSABLE',
      info: { failure: 'SCHEMA' },
    })
  })

  it('402 billing_error → BUDGET_EXHAUSTED, ERROR, keine Wiederholung', async () => {
    const { anthropic, call, sleeps } = setup()
    anthropic.reply(errorReply(402, 'billing_error', { requestId: 'req_402' }))
    expect(await call()).toMatchObject({
      ok: false,
      outcome: 'ERROR',
      code: 'DICTATION_BUDGET_EXHAUSTED',
      info: {
        attempts: 1,
        requestId: 'req_402',
        error: { status: 402, type: 'billing_error' },
      },
    })
    expect(anthropic.calls).toHaveLength(1)
    expect(sleeps).toEqual([])
  })

  it('429 mit enforced_spend_limit_reached → BUDGET_EXHAUSTED, keine Wiederholung', async () => {
    const { anthropic, call } = setup()
    anthropic.reply(
      errorReply(429, 'rate_limit_error', { errorCode: 'enforced_spend_limit_reached' }),
    )
    expect(await call()).toMatchObject({
      ok: false,
      outcome: 'ERROR',
      code: 'DICTATION_BUDGET_EXHAUSTED',
      info: { error: { status: 429, errorCode: 'enforced_spend_limit_reached' } },
    })
    expect(anthropic.calls).toHaveLength(1)
  })

  it('gewöhnliche 429: einmal nach 2 s wiederholt, dann NOT_SENT', async () => {
    const { anthropic, call, sleeps } = setup()
    anthropic.reply(errorReply(429, 'rate_limit_error'), errorReply(429, 'rate_limit_error'))
    expect(await call()).toMatchObject({
      ok: false,
      outcome: 'NOT_SENT',
      code: 'DICTATION_UNAVAILABLE',
      info: { attempts: 2, error: { status: 429 } },
    })
    expect(anthropic.calls).toHaveLength(2)
    expect(sleeps).toEqual([DICTATION_RETRY_DELAY_MS])
    expect(DICTATION_RETRY_DELAY_MS).toBe(2000)
  })

  it('529: wiederholt, der zweite Versuch gelingt', async () => {
    const { anthropic, call, sleeps } = setup()
    anthropic.reply(errorReply(529, 'overloaded_error'), entriesReply([]))
    const result = await call()
    expect(result).toMatchObject({ ok: true, info: { attempts: 2 } })
    expect(anthropic.calls).toHaveLength(2)
    expect(sleeps).toEqual([2000])
  })

  it('500 zweimal → NOT_SENT; nach der Wiederholung gilt die Klasse des zweiten Fehlers', async () => {
    const { anthropic, call } = setup()
    anthropic.reply(errorReply(500, 'api_error'), errorReply(500, 'api_error'))
    expect(await call()).toMatchObject({
      ok: false,
      outcome: 'NOT_SENT',
      code: 'DICTATION_UNAVAILABLE',
      info: { attempts: 2 },
    })

    const second = setup()
    second.anthropic.reply(errorReply(503, 'api_error'), errorReply(401, 'authentication_error'))
    expect(await second.call()).toMatchObject({
      ok: false,
      outcome: 'ERROR',
      code: 'DICTATION_MISCONFIGURED',
      info: { attempts: 2, error: { status: 401 } },
    })
  })

  it('Verbindungsfehler ECONNREFUSED → einmal wiederholt, dann NOT_SENT', async () => {
    const { anthropic, call, sleeps } = setup()
    anthropic.reply(connectionErrorReply('ECONNREFUSED'), connectionErrorReply('ECONNREFUSED'))
    expect(await call()).toMatchObject({
      ok: false,
      outcome: 'NOT_SENT',
      code: 'DICTATION_UNAVAILABLE',
      info: { attempts: 2, error: { name: 'APIConnectionError' } },
    })
    expect(anthropic.calls).toHaveLength(2)
    expect(sleeps).toEqual([2000])
  })

  it('Timeout (timeoutMs 50) → TIMEOUT, nie wiederholt', async () => {
    const { anthropic, call, sleeps } = setup({ timeoutMs: 50 })
    anthropic.reply(hangingReply(), entriesReply([]))
    expect(await call()).toMatchObject({
      ok: false,
      outcome: 'TIMEOUT',
      code: 'DICTATION_TIMEOUT',
      info: { attempts: 1, error: { name: 'APIConnectionTimeoutError' } },
    })
    expect(anthropic.calls).toHaveLength(1)
    expect(anthropic.pending).toBe(1)
    expect(sleeps).toEqual([])
  })

  it('200-Kopf, dann bricht der Körper ab → TIMEOUT (gezählt), nicht MISCONFIGURED', async () => {
    const { anthropic, call, sleeps } = setup()
    anthropic.reply(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"id":"msg_1","type":"mes'))
          controller.error(new TypeError('terminated'))
        },
      })
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'application/json', 'request-id': 'req_body' },
      })
    })
    expect(await call()).toMatchObject({ ok: false, outcome: 'TIMEOUT', code: 'DICTATION_TIMEOUT' })
    expect(anthropic.calls).toHaveLength(1)
    expect(sleeps).toEqual([])
  })

  it('200-Kopf, dann hängt der Körper → der Timeout gilt auch für ihn', async () => {
    const { anthropic, call } = setup({ timeoutMs: 50 })
    anthropic.reply(async (_call, init) => {
      const signal = init?.signal
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"id":'))
          signal?.addEventListener('abort', () => controller.error(signal.reason), { once: true })
        },
      })
      return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } })
    })
    const started = Date.now()
    expect(await call()).toMatchObject({ ok: false, outcome: 'TIMEOUT', code: 'DICTATION_TIMEOUT' })
    expect(Date.now() - started).toBeLessThan(5_000)
  })

  it.each([
    [401, 'authentication_error'],
    [404, 'not_found_error'],
    [400, 'invalid_request_error'],
  ])('%i → MISCONFIGURED, keine Wiederholung', async (status, type) => {
    const { anthropic, call, sleeps } = setup()
    anthropic.reply(errorReply(status, type))
    expect(await call()).toMatchObject({
      ok: false,
      outcome: 'ERROR',
      code: 'DICTATION_MISCONFIGURED',
      info: { attempts: 1, error: { status, type } },
    })
    expect(anthropic.calls).toHaveLength(1)
    expect(sleeps).toEqual([])
  })
})

describe('Request-Body', () => {
  it.each(DICTATION_MODELS)(
    'für %s: Modell, Prompt und Schema wie gebaut, keine bestehenden Einträge',
    async (model) => {
      const realFetch = vi.spyOn(globalThis, 'fetch')
      const anthropic = new FakeAnthropic().reply(entriesReply([]))
      const client = createDictationModelClient(config, { fetch: anthropic.fetch })
      const params = request(model)
      await expect(
        callDictationModel(client, params, { sleep: async () => {} }),
      ).resolves.toMatchObject({
        ok: true,
      })

      const body = anthropic.calls[0]!.body!
      expect(body.model).toBe(model)
      expect(body.max_tokens).toBe(params.max_tokens)
      expect(body.system).toBe(params.system)
      expect(body.output_config).toEqual(JSON.parse(JSON.stringify(params.output_config)))
      // Keine Wiederholungen im SDK, kein Streaming, keine Sampling-Parameter.
      expect(body).not.toHaveProperty('stream')
      expect(body).not.toHaveProperty('temperature')
      // Bestehende Einträge gehen nie an Anthropic.
      const sent = anthropic.allBodies()
      for (const title of EXISTING_TITLES) expect(sent).not.toContain(title)
      expect(realFetch).not.toHaveBeenCalled()
    },
  )
})
