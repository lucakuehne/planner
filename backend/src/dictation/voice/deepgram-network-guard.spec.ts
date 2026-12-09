import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../../config/env'
import { loadDotEnv } from '../../config/load-dotenv'
import {
  DEEPGRAM_GRANT_URL,
  DEEPGRAM_TOKEN_TTL_SECONDS,
  DeepgramGrantError,
  VoiceDisabledError,
  VoiceNetworkBlockedError,
  createDeepgramTokenClient,
  setDictationVoiceTestFetch,
} from './deepgram-token-client'

/*
 * Testschutz und Ablauf des Deepgram-Token-Clients (`docs/spec-diktat-stimme.md`).
 *
 * Bewiesen wird: Kein Test sieht den echten Schlüssel aus der .env, und kein
 * Test erreicht das Netz. Vergleiche mit Umgebungswerten laufen über `=== …`
 * und `toBe(true)`, damit eine Fehlermeldung nie den Wert zeigt.
 */

const FAKE_KEY = 'dg-test-nicht-echt'
const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  PUBLIC_BASE_URL: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
} satisfies NodeJS.ProcessEnv

const testConfig = (env: NodeJS.ProcessEnv = {}) =>
  loadConfig({ ...base, NODE_ENV: 'test', DEEPGRAM_API_KEY: FAKE_KEY, ...env })

function grantResponse(body: unknown = { access_token: 'jwt.erfunden', expires_in: 60 }) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function spyOnGlobalFetch() {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Das echte fetch darf im Test nie gerufen werden.'))
}

afterEach(() => {
  setDictationVoiceTestFetch(null)
  vi.restoreAllMocks()
})

describe('vitest-Konfiguration', () => {
  it('erzwingt einen leeren Deepgram-Schlüssel, auch nach dem Laden der .env', () => {
    expect(process.env.DEEPGRAM_API_KEY === '').toBe(true)
    const before = { ...process.env }
    try {
      loadDotEnv()
      expect(process.env.DEEPGRAM_API_KEY === '').toBe(true)
      expect(loadConfig({ ...process.env, ...base }).dictation.voice.enabled).toBe(false)
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key]
      Object.assign(process.env, before)
    }
  })
})

describe('createDeepgramTokenClient im Test', () => {
  it('wirft ohne Test-fetch VoiceNetworkBlockedError und ruft das echte fetch nie', async () => {
    const spy = spyOnGlobalFetch()
    await expect(createDeepgramTokenClient(testConfig()).grant()).rejects.toBeInstanceOf(
      VoiceNetworkBlockedError,
    )
    expect(spy).not.toHaveBeenCalled()
  })

  it('fragt /v1/auth/grant mit «Token <Schlüssel>» und TTL an', async () => {
    const spy = spyOnGlobalFetch()
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const fakeFetch: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init })
      return grantResponse()
    }
    const token = await createDeepgramTokenClient(testConfig(), { fetch: fakeFetch }).grant()

    expect(token).toEqual({ accessToken: 'jwt.erfunden', expiresIn: 60 })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe(DEEPGRAM_GRANT_URL)
    expect(calls[0]!.url).toBe('https://api.deepgram.com/v1/auth/grant')
    expect(calls[0]!.init?.method).toBe('POST')
    const headers = new Headers(calls[0]!.init?.headers)
    expect(headers.get('authorization')).toBe(`Token ${FAKE_KEY}`)
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      ttl_seconds: DEEPGRAM_TOKEN_TTL_SECONDS,
    })
    expect(spy).not.toHaveBeenCalled()
  })

  it('nimmt ohne expires_in die angefragte Dauer', async () => {
    const client = createDeepgramTokenClient(testConfig(), {
      fetch: async () => grantResponse({ access_token: 'jwt.erfunden' }),
    })
    await expect(client.grant()).resolves.toEqual({
      accessToken: 'jwt.erfunden',
      expiresIn: DEEPGRAM_TOKEN_TTL_SECONDS,
    })
  })

  it('liest den Test-fetch bei jedem Aufruf neu', async () => {
    const spy = spyOnGlobalFetch()
    const client = createDeepgramTokenClient(testConfig())
    await expect(client.grant()).rejects.toBeInstanceOf(VoiceNetworkBlockedError)
    const fakeFetch = vi.fn<typeof fetch>(async () => grantResponse())
    setDictationVoiceTestFetch(fakeFetch)
    await expect(client.grant()).resolves.toMatchObject({ accessToken: 'jwt.erfunden' })
    setDictationVoiceTestFetch(null)
    await expect(client.grant()).rejects.toBeInstanceOf(VoiceNetworkBlockedError)
    expect(fakeFetch).toHaveBeenCalledTimes(1)
    expect(spy).not.toHaveBeenCalled()
  })

  it('bricht ohne Schlüssel ab, bevor etwas gesendet wird', async () => {
    const fakeFetch = vi.fn<typeof fetch>(async () => grantResponse())
    const client = createDeepgramTokenClient(testConfig({ DEEPGRAM_API_KEY: '' }), {
      fetch: fakeFetch,
    })
    await expect(client.grant()).rejects.toBeInstanceOf(VoiceDisabledError)
    expect(fakeFetch).not.toHaveBeenCalled()
  })

  it('verweigert ausserhalb eines Tests das Netz, solange ein Test-fetch gesetzt ist', async () => {
    const spy = spyOnGlobalFetch()
    const fakeFetch = vi.fn<typeof fetch>(async () => grantResponse())
    setDictationVoiceTestFetch(fakeFetch)
    const client = createDeepgramTokenClient(testConfig({ NODE_ENV: 'development' }))
    await expect(client.grant()).rejects.toBeInstanceOf(VoiceNetworkBlockedError)
    expect(fakeFetch).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('Fehler von Deepgram', () => {
  const failing = async (fetchImpl: typeof fetch) => {
    try {
      await createDeepgramTokenClient(testConfig(), { fetch: fetchImpl, timeoutMs: 50 }).grant()
    } catch (error) {
      return error
    }
    throw new Error('grant hätte scheitern müssen')
  }

  it.each([
    [401, 'REJECTED'],
    [403, 'REJECTED'],
    [400, 'HTTP'],
    [500, 'HTTP'],
  ] as const)('HTTP %i → %s, ohne den Schlüssel in der Meldung', async (status, failure) => {
    const error = await failing(
      async () => new Response(JSON.stringify({ err_msg: 'nein' }), { status }),
    )
    expect(error).toBeInstanceOf(DeepgramGrantError)
    expect((error as DeepgramGrantError).failure).toBe(failure)
    expect((error as DeepgramGrantError).status).toBe(status)
    expect((error as Error).message.includes(FAKE_KEY)).toBe(false)
  })

  it('kaputte Antwort → INVALID_RESPONSE', async () => {
    const error = await failing(async () => new Response('kein json', { status: 200 }))
    expect((error as DeepgramGrantError).failure).toBe('INVALID_RESPONSE')
    const empty = await failing(async () => grantResponse({ access_token: '' }))
    expect((empty as DeepgramGrantError).failure).toBe('INVALID_RESPONSE')
  })

  it('Netzfehler → NETWORK', async () => {
    const error = await failing(async () => {
      throw new TypeError('fetch failed')
    })
    expect((error as DeepgramGrantError).failure).toBe('NETWORK')
  })

  it('Zeitüberschreitung → TIMEOUT', async () => {
    const error = await failing(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
        }),
    )
    expect((error as DeepgramGrantError).failure).toBe('TIMEOUT')
  })
})
