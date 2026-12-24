import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  NOMINATIM_URL,
  PHOTON_URL,
  setPlaceSearchTestFetch,
} from '../src/place-search/place-search-client'
import { createFirstUser, type TestUser } from './fixtures'
import { TestClient, startApiHarness, type ApiHarness } from './harness'

/**
 * Ortssuche (`docs/spec-ortssuche.md`): `GET /places/search?q=`.
 *
 * **Nie das echte OpenStreetMap:** Jeder Aufruf geht an einen falschen
 * `fetch` (`setPlaceSearchTestFetch`); ohne ihn wirft der Client im Test.
 * Zwei Anwendungen nacheinander, weil `PLACE_SEARCH_ENABLED` beim Start
 * gelesen wird.
 */

describe('Ortssuche eingeschaltet', () => {
  let harness: ApiHarness
  let luca: TestUser
  const urls: string[] = []
  let reply: (url: string) => Response = () => new Response('{}', { status: 200 })

  beforeAll(async () => {
    delete process.env.PLACE_SEARCH_ENABLED
    setPlaceSearchTestFetch(async (input) => {
      urls.push(String(input))
      return reply(String(input))
    })
    harness = await startApiHarness()
    luca = await createFirstUser(harness)
  }, 180_000)

  afterAll(async () => {
    setPlaceSearchTestFetch(null)
    await harness?.stop()
  })

  beforeEach(() => {
    urls.length = 0
  })

  it('liefert Treffer mit Name und Schweizer Adresse', async () => {
    reply = () =>
      new Response(
        JSON.stringify({
          features: [
            {
              geometry: { coordinates: [8.7167, 47.3477] },
              properties: {
                name: 'Coop',
                street: 'Bankstrasse',
                housenumber: '20',
                postcode: '8610',
                city: 'Uster',
                countrycode: 'CH',
                osm_type: 'N',
                osm_id: 99,
              },
            },
          ],
        }),
        { status: 200 },
      )
    const response = await luca.client.get('/places/search?q=Coop%20Uster')
    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      enabled: true,
      notice: null,
      more: false,
      hits: [
        {
          name: 'Coop Uster',
          address: 'Bankstrasse 20, 8610 Uster',
          kind: 'STORE',
          lat: 47.3477,
          lon: 8.7167,
          source: 'PHOTON',
          osmId: 'N99',
        },
      ],
    })
    expect(urls).toHaveLength(1)
    expect(urls[0]!.startsWith(PHOTON_URL)).toBe(true)
    // Nichts zur Person oder zum Arbeitsbereich geht hinaus.
    expect(urls[0]).not.toMatch(/luca|workspace|@/i)

    // Zwischengespeichert: dieselbe Suche fragt den Dienst nicht nochmals.
    await luca.client.get('/places/search?q=coop%20uster')
    expect(urls).toHaveLength(1)
  })

  it('fragt bei weniger als drei Zeichen keinen Dienst', async () => {
    const response = await luca.client.get('/places/search?q=Co')
    expect(response.status).toBe(200)
    expect(response.body).toEqual({ enabled: true, hits: [], notice: null, more: false })
    expect(urls).toHaveLength(0)
    const missing = await luca.client.get('/places/search')
    expect(missing.body).toEqual({ enabled: true, hits: [], notice: null, more: false })
  })

  it('meldet einen Ausfall als leere Liste mit Hinweis', async () => {
    reply = () => new Response('kaputt', { status: 503 })
    const response = await luca.client.get('/places/search?q=Migros%20Wetzikon')
    expect(response.status).toBe(200)
    expect(response.body.hits).toEqual([])
    expect(response.body.notice).toMatch(/nicht erreichbar/)
    // Beim Tippen nur Photon; Nominatim erst über «Genauer suchen».
    expect(urls).toHaveLength(1)
    expect(urls[0]!.startsWith(PHOTON_URL)).toBe(true)
    expect(response.body.more).toBe(true)
  })

  it('fragt Nominatim nur mit explicit=1 und pausiert es nach einer Störung', async () => {
    reply = (url) =>
      url.startsWith(NOMINATIM_URL)
        ? new Response(JSON.stringify([{ name: 'Migros', address: { town: 'Wetzikon' } }]), {
            status: 200,
          })
        : new Response(JSON.stringify({ features: [] }), { status: 200 })
    const typed = await luca.client.get('/places/search?q=Migros%20Wetzikon%20Zentrum')
    expect(typed.body).toMatchObject({ hits: [], more: true })
    expect(urls).toHaveLength(1)

    const explicit = await luca.client.get(
      '/places/search?q=Migros%20Wetzikon%20Zentrum&explicit=1',
    )
    expect(explicit.body).toMatchObject({
      hits: [{ name: 'Migros Wetzikon', source: 'NOMINATIM' }],
      more: false,
    })
    expect(urls).toHaveLength(2)
    expect(urls[1]!.startsWith(NOMINATIM_URL)).toBe(true)

    reply = (url) =>
      url.startsWith(NOMINATIM_URL)
        ? new Response('', { status: 429 })
        : new Response(JSON.stringify({ features: [] }), { status: 200 })
    const limited = await luca.client.get('/places/search?q=Volg%20Hinwil&explicit=1')
    expect(limited.body).toMatchObject({ hits: [], more: false })
    expect(limited.body.notice).toMatch(/zu viel/)
    // Pause: «Genauer suchen» wird nicht mehr angeboten.
    const after = await luca.client.get('/places/search?q=Volg%20Bubikon')
    expect(after.body).toMatchObject({ hits: [], more: false })
  })

  it('verlangt eine Anmeldung', async () => {
    const anonymous = new TestClient(harness.baseUrl)
    const response = await anonymous.get('/places/search?q=Coop%20Uster')
    expect(response.status).toBe(401)
  })
})

describe('Ortssuche abgeschaltet (PLACE_SEARCH_ENABLED=false)', () => {
  let harness: ApiHarness
  let luca: TestUser
  let called = 0

  beforeAll(async () => {
    process.env.PLACE_SEARCH_ENABLED = 'false'
    setPlaceSearchTestFetch(async () => {
      called += 1
      return new Response('{}', { status: 200 })
    })
    harness = await startApiHarness()
    luca = await createFirstUser(harness)
  }, 180_000)

  afterAll(async () => {
    delete process.env.PLACE_SEARCH_ENABLED
    setPlaceSearchTestFetch(null)
    await harness?.stop()
  })

  it('meldet enabled: false und fragt keinen Dienst', async () => {
    const response = await luca.client.get('/places/search?q=Coop%20Uster')
    expect(response.status).toBe(200)
    expect(response.body).toEqual({ enabled: false, hits: [], notice: null, more: false })
    expect(called).toBe(0)
  })
})
