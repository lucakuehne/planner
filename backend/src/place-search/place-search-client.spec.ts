import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../config/env'
import {
  NOMINATIM_PAUSE_MS,
  NOMINATIM_SPACING_MS,
  NOMINATIM_URL,
  PHOTON_URL,
  PLACE_SEARCH_CACHE_MS,
  PLACE_SEARCH_MAX_BYTES,
  PLACE_SEARCH_UPSTREAM_PER_MINUTE,
  PLACE_SEARCH_USER_AGENT,
  PlaceSearchNetworkBlockedError,
  PlaceSearchUpstreamError,
  createPlaceSearchClient,
  setPlaceSearchTestFetch,
} from './place-search-client'

/*
 * Ortssuche (`docs/spec-ortssuche.md`): Kein Test erreicht Photon oder
 * Nominatim; jeder Aufruf geht an einen falschen `fetch`.
 */

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  PUBLIC_BASE_URL: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
} satisfies NodeJS.ProcessEnv

const testConfig = () => loadConfig({ ...base, NODE_ENV: 'test' })

const photonReply = (features: unknown[]) =>
  new Response(JSON.stringify({ type: 'FeatureCollection', features }), { status: 200 })
const nominatimReply = (rows: unknown[]) => new Response(JSON.stringify(rows), { status: 200 })
const coop = { properties: { name: 'Coop', city: 'Uster', countrycode: 'CH' } }

function fakeClock() {
  let t = 1_000_000
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms
    },
    sleep: vi.fn(async (ms: number) => {
      t += ms
    }),
  }
}

afterEach(() => {
  setPlaceSearchTestFetch(null)
  vi.restoreAllMocks()
})

describe('Testschutz', () => {
  it('wirft ohne falschen fetch, ohne das echte fetch anzufassen', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('nie'))
    const client = createPlaceSearchClient(testConfig())
    await expect(client.search('Coop Uster')).rejects.toBeInstanceOf(PlaceSearchNetworkBlockedError)
    expect(spy).not.toHaveBeenCalled()
  })

  it('verweigert ausserhalb eines Tests, wenn ein Test-fetch gesetzt ist', async () => {
    setPlaceSearchTestFetch(async () => photonReply([]))
    const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('nie'))
    const client = createPlaceSearchClient(loadConfig({ ...base, NODE_ENV: 'development' }))
    await expect(client.search('Coop Uster')).rejects.toBeInstanceOf(PlaceSearchNetworkBlockedError)
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('Suche', () => {
  it('fragt Photon mit Sprache, Schweiz-Schwerpunkt und generischem User-Agent', async () => {
    const calls: Array<{ url: URL; agent: string | null }> = []
    const client = createPlaceSearchClient(testConfig(), {
      fetch: async (input, init) => {
        calls.push({
          url: new URL(String(input)),
          agent: new Headers(init?.headers).get('user-agent'),
        })
        return photonReply([coop])
      },
    })
    const hits = await client.search('  Coop   Uster ')
    expect(hits.map((h) => h.name)).toEqual(['Coop Uster'])
    expect(calls).toHaveLength(1)
    const url = calls[0]!.url
    expect(`${url.origin}${url.pathname}`).toBe(PHOTON_URL)
    expect(url.searchParams.get('q')).toBe('Coop Uster')
    expect(url.searchParams.get('lang')).toBe('de')
    expect(url.searchParams.get('limit')).toBe('8')
    expect(url.searchParams.get('lat')).toBeTruthy()
    expect(calls[0]!.agent).toBe(PLACE_SEARCH_USER_AGENT)
  })

  it('ruft für weniger als drei Zeichen keinen Dienst', async () => {
    const fetch = vi.fn()
    const client = createPlaceSearchClient(testConfig(), { fetch })
    expect(await client.search('Co')).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('fragt beim Tippen nur Photon, auch ohne Treffer oder bei einer Störung', async () => {
    const urls: string[] = []
    const empty = createPlaceSearchClient(testConfig(), {
      fetch: async (input) => {
        urls.push(String(input))
        return photonReply([])
      },
    })
    expect(await empty.search('Nirgendwo')).toEqual([])
    const broken = createPlaceSearchClient(testConfig(), {
      fetch: async (input) => {
        urls.push(String(input))
        return new Response('kaputt', { status: 502 })
      },
    })
    await expect(broken.search('Coop Uster')).rejects.toBeInstanceOf(PlaceSearchUpstreamError)
    expect(urls).toHaveLength(2)
    expect(urls.every((url) => url.startsWith(PHOTON_URL))).toBe(true)
  })

  it('fragt Nominatim (Schweiz) nur ausdrücklich («Genauer suchen»)', async () => {
    const urls: URL[] = []
    const client = createPlaceSearchClient(testConfig(), {
      fetch: async (input) => {
        urls.push(new URL(String(input)))
        return nominatimReply([{ name: 'Coop', address: { town: 'Uster' } }])
      },
    })
    const hits = await client.search('Coop Uster', { explicit: true })
    expect(hits).toMatchObject([{ name: 'Coop Uster', source: 'NOMINATIM' }])
    expect(urls).toHaveLength(1)
    const nominatim = urls[0]!
    expect(`${nominatim.origin}${nominatim.pathname}`).toBe(NOMINATIM_URL)
    expect(nominatim.searchParams.get('format')).toBe('jsonv2')
    expect(nominatim.searchParams.get('addressdetails')).toBe('1')
    expect(nominatim.searchParams.get('countrycodes')).toBe('ch')
  })

  it('pausiert Nominatim nach 429 und beachtet Retry-After', async () => {
    const clock = fakeClock()
    const fetch = vi.fn(
      async () => new Response('', { status: 429, headers: { 'Retry-After': '3600' } }),
    )
    const client = createPlaceSearchClient(testConfig(), { fetch, now: clock.now })
    expect(client.nominatimReady()).toBe(true)
    await expect(client.search('Coop Uster', { explicit: true })).rejects.toMatchObject({
      failure: 'RATE_LIMIT',
    })
    expect(client.nominatimReady()).toBe(false)
    clock.advance(NOMINATIM_PAUSE_MS + 1)
    // Retry-After (1 h) ist länger als die Pause: noch immer still.
    await expect(client.search('Migros Uster', { explicit: true })).rejects.toMatchObject({
      failure: 'RATE_LIMIT',
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    clock.advance(3_600_000)
    expect(client.nominatimReady()).toBe(true)
  })

  it('liest höchstens 1 MB', async () => {
    const declared = createPlaceSearchClient(testConfig(), {
      fetch: async () =>
        new Response('[]', {
          status: 200,
          headers: { 'Content-Length': String(PLACE_SEARCH_MAX_BYTES + 1) },
        }),
    })
    await expect(declared.search('Coop Uster')).rejects.toMatchObject({
      failure: 'INVALID_RESPONSE',
    })
    const streamed = createPlaceSearchClient(testConfig(), {
      maxBytes: 10,
      fetch: async () => photonReply([coop]),
    })
    await expect(streamed.search('Coop Uster')).rejects.toMatchObject({
      failure: 'INVALID_RESPONSE',
    })
  })

  it('übersetzt Zeitüberschreitung und kaputtes JSON', async () => {
    const timeout = createPlaceSearchClient(testConfig(), {
      fetch: () => Promise.reject(Object.assign(new Error('t'), { name: 'TimeoutError' })),
    })
    await expect(timeout.search('Coop Uster')).rejects.toMatchObject({ failure: 'TIMEOUT' })
    const garbage = createPlaceSearchClient(testConfig(), {
      fetch: async () => new Response('<html>', { status: 200 }),
    })
    await expect(garbage.search('Coop Uster')).rejects.toMatchObject({
      failure: 'INVALID_RESPONSE',
    })
  })

  it('merkt Ergebnisse zehn Minuten (gross/klein egal)', async () => {
    const clock = fakeClock()
    const fetch = vi.fn(async () => photonReply([coop]))
    const client = createPlaceSearchClient(testConfig(), { fetch, now: clock.now })
    await client.search('Coop Uster')
    await client.search('coop uster')
    expect(fetch).toHaveBeenCalledTimes(1)
    clock.advance(PLACE_SEARCH_CACHE_MS + 1)
    await client.search('Coop Uster')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('hält bei Nominatim mindestens eine Sekunde Abstand', async () => {
    const clock = fakeClock()
    const client = createPlaceSearchClient(testConfig(), {
      now: clock.now,
      sleep: clock.sleep,
      fetch: async (input) =>
        String(input).startsWith(PHOTON_URL) ? photonReply([]) : nominatimReply([]),
    })
    await client.search('Erste Suche', { explicit: true })
    expect(clock.sleep).not.toHaveBeenCalled()
    await client.search('Zweite Suche', { explicit: true })
    expect(clock.sleep).toHaveBeenCalledWith(NOMINATIM_SPACING_MS)
  })

  it('begrenzt die Aufrufe der ganzen Installation pro Minute', async () => {
    const clock = fakeClock()
    const fetch = vi.fn(async () => photonReply([coop]))
    const client = createPlaceSearchClient(testConfig(), { fetch, now: clock.now })
    for (let i = 0; i < PLACE_SEARCH_UPSTREAM_PER_MINUTE; i += 1) {
      await client.search(`Suche ${i}`)
    }
    await expect(client.search('Eine zu viel')).rejects.toMatchObject({ failure: 'RATE_LIMIT' })
    clock.advance(60_001)
    await expect(client.search('Wieder erlaubt')).resolves.toHaveLength(1)
  })
})
