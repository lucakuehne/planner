import {
  PLACE_SEARCH_LIMIT,
  PLACE_SEARCH_MAX_CHARS,
  PLACE_SEARCH_MIN_CHARS,
  type PlaceSearchHitDto,
} from '@planner/shared'
import type { AppConfig } from '../config/env'
import { nominatimHits, photonHits } from './place-search-normalize'

/**
 * Ortssuche über OpenStreetMap, ohne Schlüssel (`docs/spec-ortssuche.md`).
 *
 * Beim Tippen fragt der Server nur Photon (komoot), das für Suche beim
 * Tippen gebaut ist. Nominatim nur auf ausdrücklichen Wunsch («Genauer
 * suchen»), nie beim Tippen: Die Nutzungsregeln der OSMF verbieten
 * Autovervollständigung auf der Nominatim-API. Beide sind freie Dienste mit
 * Nutzungsregeln: ein ehrlicher, generischer User-Agent ohne persönliche
 * Angaben, kein Dauerfeuer (Nominatim höchstens eine Anfrage pro Sekunde,
 * nach 429/403/5xx eine Pause, `Retry-After` gilt), Ergebnisse kurz
 * zwischenspeichern. Quellen: https://photon.komoot.io und
 * https://operations.osmfoundation.org/policies/nominatim/.
 *
 * Es geht nur der getippte Suchtext hinaus, nie Angaben zur Person oder zum
 * Arbeitsbereich. Geloggt wird der Suchtext nicht.
 *
 * **Testschutz** wie beim Mikrofon (`deepgram-token-client.ts`): Bei
 * `config.isTest` geht jeder Aufruf an `options.fetch ?? testFetch ??
 * Falle`; die Falle wirft `PlaceSearchNetworkBlockedError`, ohne
 * `globalThis.fetch` anzufassen.
 */

export const PLACE_SEARCH_CLIENT = Symbol('PLACE_SEARCH_CLIENT')

export const PHOTON_URL = 'https://photon.komoot.io/api/'
export const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search'
/** Generisch, ohne Namen, Adresse oder E-Mail der Person. */
export const PLACE_SEARCH_USER_AGENT = 'Planner-selfhosted/1.0'
export const PLACE_SEARCH_TIMEOUT_MS = 5_000
/** Grösste Antwort, die gelesen wird; acht Treffer sind wenige KB. */
export const PLACE_SEARCH_MAX_BYTES = 1_000_000
/** Zwischenspeicher: so lange gilt ein Ergebnis. */
export const PLACE_SEARCH_CACHE_MS = 10 * 60_000
export const PLACE_SEARCH_CACHE_MAX = 200
/** Nominatim: höchstens eine Anfrage pro Sekunde (mit etwas Luft). */
export const NOMINATIM_SPACING_MS = 1_100
/** Länger als so lange wartet niemand auf den nächsten Nominatim-Platz. */
export const NOMINATIM_MAX_WAIT_MS = 2_500
/** Pause nach 429, 403 oder 5xx von Nominatim (oder länger, wenn `Retry-After` es sagt). */
export const NOMINATIM_PAUSE_MS = 10 * 60_000
/** Für die ganze Installation: höchstens so viele Aufrufe an die Dienste pro Minute. */
export const PLACE_SEARCH_UPSTREAM_PER_MINUTE = 60

/** Schwerpunkt der Schweiz: Photon bevorzugt Treffer in der Nähe. */
const SWISS_BIAS = { lat: '46.8', lon: '8.23' }

export interface PlaceSearchOptions {
  /**
   * Ausdrücklich gewünscht («Genauer suchen»): dann Nominatim statt Photon.
   * Beim Tippen nie.
   */
  explicit?: boolean
}

export interface PlaceSearchClient {
  search(query: string, options?: PlaceSearchOptions): Promise<PlaceSearchHitDto[]>
  /** Nimmt Nominatim gerade Anfragen an (keine Pause nach 429/403/5xx)? */
  nominatimReady(): boolean
}

/** Ein Test hat versucht, das Netz zu erreichen. */
export class PlaceSearchNetworkBlockedError extends Error {
  constructor(message = 'Im Test ist kein Netzaufruf erlaubt.') {
    super(message)
    this.name = 'PlaceSearchNetworkBlockedError'
  }
}

export type PlaceSearchFailure = 'HTTP' | 'TIMEOUT' | 'NETWORK' | 'INVALID_RESPONSE' | 'RATE_LIMIT'

/** Kein Dienst hat geantwortet. Trägt nie den Suchtext. */
export class PlaceSearchUpstreamError extends Error {
  constructor(
    readonly failure: PlaceSearchFailure,
    readonly status?: number,
    /** Aus `Retry-After`, in Millisekunden. */
    readonly retryAfterMs?: number,
  ) {
    super(`Ortssuche fehlgeschlagen (${failure}${status ? `, HTTP ${status}` : ''}).`)
    this.name = 'PlaceSearchUpstreamError'
  }
}

let testFetch: typeof fetch | null = null

/** Der falsche `fetch` für API-Tests; nur bei `config.isTest` wirksam. */
export function setPlaceSearchTestFetch(fetchImpl: typeof fetch | null): void {
  testFetch = fetchImpl
}

const blockedFetch: typeof fetch = () => Promise.reject(new PlaceSearchNetworkBlockedError())

function isAbort(error: unknown): boolean {
  const name = (error as { name?: unknown })?.name
  return name === 'AbortError' || name === 'TimeoutError'
}

/** Der Schlüssel des Zwischenspeichers: klein, Leerraum zusammengefasst. */
export function placeSearchKey(query: string): string {
  return query.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-CH')
}

/** `Retry-After` in Millisekunden: Sekunden oder ein HTTP-Datum; sonst `undefined`. */
export function retryAfterMs(header: string | null, now: number): number | undefined {
  if (!header) return undefined
  const trimmed = header.trim()
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000
  const date = Date.parse(trimmed)
  return Number.isNaN(date) ? undefined : Math.max(0, date - now)
}

/** Liest den Text höchstens bis `limit` Bytes; darüber `INVALID_RESPONSE`. */
async function readLimited(response: Response, limit: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > limit) {
    await response.body?.cancel().catch(() => undefined)
    throw new PlaceSearchUpstreamError('INVALID_RESPONSE', response.status)
  }
  if (!response.body) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel().catch(() => undefined)
      throw new PlaceSearchUpstreamError('INVALID_RESPONSE', response.status)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export interface PlaceSearchClientOptions {
  fetch?: typeof fetch
  timeoutMs?: number
  maxBytes?: number
  /** Uhr und Warten, für Tests. */
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

export function createPlaceSearchClient(
  config: AppConfig,
  options: PlaceSearchClientOptions = {},
): PlaceSearchClient {
  const fetchImpl: typeof fetch = config.isTest
    ? (input, init) => (options.fetch ?? testFetch ?? blockedFetch)(input, init)
    : (input, init) => {
        if (testFetch) {
          return Promise.reject(
            new PlaceSearchNetworkBlockedError(
              'Ein Test-fetch ist ausserhalb eines Tests gesetzt.',
            ),
          )
        }
        return (options.fetch ?? globalThis.fetch)(input, init)
      }
  const now = options.now ?? (() => Date.now())
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const timeoutMs = options.timeoutMs ?? PLACE_SEARCH_TIMEOUT_MS
  const maxBytes = options.maxBytes ?? PLACE_SEARCH_MAX_BYTES

  const cache = new Map<string, { expires: number; hits: PlaceSearchHitDto[] }>()
  /** Zeitpunkte der Aufrufe der letzten Minute (Grenze der Installation). */
  const recentCalls: number[] = []
  /** Frühester Zeitpunkt für den nächsten Nominatim-Aufruf. */
  let nominatimFree = 0
  /** Bis dann fragt niemand Nominatim (nach 429/403/5xx). */
  let nominatimPausedUntil = 0

  function takeUpstreamSlot(): void {
    const t = now()
    while (recentCalls.length > 0 && recentCalls[0]! <= t - 60_000) recentCalls.shift()
    if (recentCalls.length >= PLACE_SEARCH_UPSTREAM_PER_MINUTE) {
      throw new PlaceSearchUpstreamError('RATE_LIMIT')
    }
    recentCalls.push(t)
  }

  async function getJson(url: string): Promise<unknown> {
    takeUpstreamSlot()
    let response: Response
    try {
      response = await fetchImpl(url, {
        headers: {
          'User-Agent': PLACE_SEARCH_USER_AGENT,
          Accept: 'application/json',
          'Accept-Language': 'de-CH,de',
        },
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      if (error instanceof PlaceSearchNetworkBlockedError) throw error
      throw new PlaceSearchUpstreamError(isAbort(error) ? 'TIMEOUT' : 'NETWORK')
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new PlaceSearchUpstreamError(
        response.status === 429 ? 'RATE_LIMIT' : 'HTTP',
        response.status,
        retryAfterMs(response.headers.get('retry-after'), now()),
      )
    }
    let text: string
    try {
      text = await readLimited(response, maxBytes)
    } catch (error) {
      if (error instanceof PlaceSearchUpstreamError) throw error
      if (isAbort(error)) throw new PlaceSearchUpstreamError('TIMEOUT')
      throw new PlaceSearchUpstreamError('NETWORK')
    }
    try {
      return JSON.parse(text) as unknown
    } catch {
      throw new PlaceSearchUpstreamError('INVALID_RESPONSE', response.status)
    }
  }

  async function photon(query: string): Promise<PlaceSearchHitDto[]> {
    const params = new URLSearchParams({
      q: query,
      lang: 'de',
      limit: String(PLACE_SEARCH_LIMIT),
      lat: SWISS_BIAS.lat,
      lon: SWISS_BIAS.lon,
    })
    // Photon sucht weltweit; die Schweiz-Tendenz kommt über den Schwerpunkt.
    return photonHits(await getJson(`${PHOTON_URL}?${params.toString()}`))
  }

  async function nominatim(query: string): Promise<PlaceSearchHitDto[]> {
    if (now() < nominatimPausedUntil) throw new PlaceSearchUpstreamError('RATE_LIMIT')
    const wait = nominatimFree - now()
    if (wait > NOMINATIM_MAX_WAIT_MS) throw new PlaceSearchUpstreamError('RATE_LIMIT')
    nominatimFree = Math.max(now(), nominatimFree) + NOMINATIM_SPACING_MS
    if (wait > 0) await sleep(wait)
    const params = new URLSearchParams({
      format: 'jsonv2',
      addressdetails: '1',
      countrycodes: 'ch',
      limit: String(PLACE_SEARCH_LIMIT),
      'accept-language': 'de',
      q: query,
    })
    try {
      return nominatimHits(await getJson(`${NOMINATIM_URL}?${params.toString()}`))
    } catch (error) {
      if (error instanceof PlaceSearchUpstreamError && error.status !== undefined) {
        const status = error.status
        if (status === 429 || status === 403 || status >= 500) {
          const pause = Math.max(NOMINATIM_PAUSE_MS, error.retryAfterMs ?? 0)
          nominatimPausedUntil = now() + pause
        }
      }
      throw error
    }
  }

  return {
    nominatimReady: () => now() >= nominatimPausedUntil,

    async search(raw, searchOptions = {}) {
      const query = raw.trim().replace(/\s+/g, ' ').slice(0, PLACE_SEARCH_MAX_CHARS)
      if (query.length < PLACE_SEARCH_MIN_CHARS) return []
      const explicit = searchOptions.explicit === true
      const key = `${explicit ? 'n' : 'p'}:${placeSearchKey(query)}`
      const cached = cache.get(key)
      if (cached && cached.expires > now()) return cached.hits
      if (cached) cache.delete(key)

      // Fehler werden nicht gemerkt: Sie fliegen vor dem Speichern hinaus.
      const hits = explicit ? await nominatim(query) : await photon(query)

      if (cache.size >= PLACE_SEARCH_CACHE_MAX) {
        const oldest = cache.keys().next().value
        if (oldest !== undefined) cache.delete(oldest)
      }
      cache.set(key, { expires: now() + PLACE_SEARCH_CACHE_MS, hits })
      return hits
    },
  }
}
