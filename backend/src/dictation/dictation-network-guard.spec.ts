import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config as loadEnvFile } from 'dotenv'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../config/env'
import { loadDotEnv } from '../config/load-dotenv'
import { callDictationModel } from './dictation-model-errors'
import { buildDictationRequest } from './dictation-prompt'
import {
  DictationDisabledError,
  DictationNetworkBlockedError,
  createDictationModelClient,
  setDictationTestFetch,
} from './dictation-model-client'

/*
 * Testschutz der Diktat-Erfassung (`docs/spec-diktat.md`, 2.3).
 *
 * Bewiesen wird: Kein Test sieht den echten Schlüssel aus der .env, und kein
 * Test erreicht das Netz. Dieser Test gibt nie Werte aus der Umgebung aus:
 * Vergleiche mit Umgebungswerten laufen über `=== …` und `toBe(true)`, damit
 * eine Fehlermeldung nur «true/false» zeigt, nie den Wert.
 *
 * Besitz: angelegt von P0, weiter bei B1 (Ablauf mit der Falle ergänzt).
 */

const FAKE_KEY = 'sk-ant-test-nicht-echt'
const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  PUBLIC_BASE_URL: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
} satisfies NodeJS.ProcessEnv

const testConfig = (env: NodeJS.ProcessEnv = {}) =>
  loadConfig({ ...base, NODE_ENV: 'test', ANTHROPIC_API_KEY: FAKE_KEY, ...env })

const request = buildDictationRequest({
  text: 'Morgen um halb drei Zahnarzt',
  dictatedAt: new Date('2026-12-02T08:15:00Z'),
  shops: ['Coop'],
  tags: ['Arbeit'],
  model: 'claude-sonnet-5-5',
})

/** Eine erfundene, gültige Antwort von Claude. */
function fakeMessageResponse(): Response {
  return new Response(
    JSON.stringify({
      id: 'msg_test',
      type: 'message',
      role: 'assistant',
      model: 'claude-sonnet-5-5',
      content: [{ type: 'text', text: '{"entries":[]}' }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
    { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } },
  )
}

/** Ein Spion auf das echte `fetch`, der selbst nie ins Netz geht. */
function spyOnGlobalFetch() {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Das echte fetch darf im Test nie gerufen werden.'))
}

afterEach(() => {
  setDictationTestFetch(null)
  vi.restoreAllMocks()
})

describe('vitest-Konfiguration', () => {
  it('erzwingt einen leeren Schlüssel und eine tote Basis-URL', () => {
    expect(process.env.ANTHROPIC_API_KEY === '').toBe(true)
    expect(process.env.ANTHROPIC_AUTH_TOKEN === '').toBe(true)
    expect(process.env.ANTHROPIC_BASE_URL === 'http://127.0.0.1:9').toBe(true)
  })

  it('lässt sich von der .env nicht überschreiben', () => {
    const before = { ...process.env }
    try {
      loadDotEnv()
      expect(process.env.ANTHROPIC_API_KEY === '').toBe(true)
      expect(process.env.ANTHROPIC_AUTH_TOKEN === '').toBe(true)
      expect(process.env.ANTHROPIC_BASE_URL === 'http://127.0.0.1:9').toBe(true)
      // Mit dieser Umgebung bleibt das Diktat aus.
      expect(loadConfig({ ...process.env, ...base }).dictation.enabled).toBe(false)
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key]
      Object.assign(process.env, before)
    }
  })

  it('dotenv überschreibt einen gesetzten, leeren Wert nicht (auch mit einem Schlüssel in der Datei)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'planner-guard-'))
    const env: NodeJS.ProcessEnv = { ANTHROPIC_API_KEY: '' }
    try {
      writeFileSync(join(dir, '.env'), `ANTHROPIC_API_KEY=${FAKE_KEY}\nNUR_IN_DER_DATEI=ja\n`)
      loadEnvFile({ path: join(dir, '.env'), quiet: true, processEnv: env })
      expect(env.ANTHROPIC_API_KEY).toBe('')
      expect(env.NUR_IN_DER_DATEI).toBe('ja')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('createDictationModelClient im Test', () => {
  it('wirft ohne Test-fetch DictationNetworkBlockedError und ruft das echte fetch nie', async () => {
    const spy = spyOnGlobalFetch()
    const client = createDictationModelClient(testConfig())
    await expect(client.createMessage(request)).rejects.toBeInstanceOf(DictationNetworkBlockedError)
    expect(spy).not.toHaveBeenCalled()
  })

  it('geht mit Override an api.anthropic.com (nicht an ANTHROPIC_BASE_URL), Schlüssel aus der Konfiguration', async () => {
    const spy = spyOnGlobalFetch()
    const calls: Array<{ url: string; headers: Headers }> = []
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      calls.push({ url, headers: new Headers(init?.headers) })
      return fakeMessageResponse()
    }
    const client = createDictationModelClient(testConfig(), { fetch: fakeFetch })
    const message = await client.createMessage(request)

    expect(message.stop_reason).toBe('end_turn')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://api.anthropic.com/v1/messages')
    // SDK 1.16.0 sendet den Schlüssel als Bearer-Token, nicht als x-api-key.
    expect(calls[0]!.headers.get('authorization')).toBe(`Bearer ${FAKE_KEY}`)
    expect(calls[0]!.headers.has('x-api-key')).toBe(false)
    expect(spy).not.toHaveBeenCalled()
  })

  it('liest den Test-fetch aus setDictationTestFetch bei jedem Aufruf neu', async () => {
    const spy = spyOnGlobalFetch()
    const client = createDictationModelClient(testConfig())
    await expect(client.createMessage(request)).rejects.toBeInstanceOf(DictationNetworkBlockedError)

    const fakeFetch = vi.fn<typeof fetch>(async () => fakeMessageResponse())
    setDictationTestFetch(fakeFetch)
    await expect(client.createMessage(request)).resolves.toMatchObject({ id: 'msg_test' })
    expect(fakeFetch).toHaveBeenCalledTimes(1)

    setDictationTestFetch(null)
    await expect(client.createMessage(request)).rejects.toBeInstanceOf(DictationNetworkBlockedError)
    expect(spy).not.toHaveBeenCalled()
  })

  it('bricht ohne Schlüssel ab, bevor etwas gesendet wird', async () => {
    const spy = spyOnGlobalFetch()
    const fakeFetch = vi.fn<typeof fetch>(async () => fakeMessageResponse())
    const client = createDictationModelClient(testConfig({ ANTHROPIC_API_KEY: '' }), {
      fetch: fakeFetch,
    })
    await expect(client.createMessage(request)).rejects.toBeInstanceOf(DictationDisabledError)
    expect(fakeFetch).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()
  })

  it('verweigert ausserhalb eines Tests das Netz, solange ein Test-fetch gesetzt ist', async () => {
    const spy = spyOnGlobalFetch()
    const fakeFetch = vi.fn<typeof fetch>(async () => fakeMessageResponse())
    setDictationTestFetch(fakeFetch)
    const client = createDictationModelClient(testConfig({ NODE_ENV: 'development' }))
    await expect(client.createMessage(request)).rejects.toBeInstanceOf(DictationNetworkBlockedError)
    expect(fakeFetch).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('Ablauf mit der Falle', () => {
  it('callDictationModel: die Falle gilt als Fehler der Einrichtung, ohne Wiederholung und ohne Netz', async () => {
    const spy = spyOnGlobalFetch()
    const sleep = vi.fn(async () => {})
    const result = await callDictationModel(createDictationModelClient(testConfig()), request, {
      sleep,
    })
    expect(result).toMatchObject({
      ok: false,
      outcome: 'ERROR',
      code: 'DICTATION_MISCONFIGURED',
      info: { attempts: 1, error: { name: 'DictationNetworkBlockedError' } },
    })
    expect(sleep).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()
  })

  it('der Client der Moduldatei nimmt im Test den Schlüssel nie aus der Umgebung', async () => {
    const spy = spyOnGlobalFetch()
    const calls: Headers[] = []
    setDictationTestFetch(async (_input, init) => {
      calls.push(new Headers(init?.headers))
      return fakeMessageResponse()
    })
    // Konfiguration aus der erzwungenen Testumgebung: ohne Schlüssel bricht
    // der Client ab, bevor er etwas sendet.
    const fromEnv = createDictationModelClient(loadConfig({ ...process.env, ...base }))
    await expect(fromEnv.createMessage(request)).rejects.toBeInstanceOf(DictationDisabledError)
    expect(calls).toHaveLength(0)
    expect(spy).not.toHaveBeenCalled()
  })
})
