import type { AppConfig } from '../../config/env'

/**
 * Kurzlebige Token von Deepgram für das Diktat mit Mikrofon
 * (`docs/spec-diktat-stimme.md`).
 *
 * `POST https://api.deepgram.com/v1/auth/grant` mit `Authorization: Token
 * <Schlüssel>` und `{ "ttl_seconds": … }`; die Antwort trägt `access_token`
 * (JWT) und `expires_in` (Sekunden). Quelle:
 * https://developers.deepgram.com/reference/auth/tokens/grant und
 * https://developers.deepgram.com/guides/fundamentals/token-based-authentication
 * (Vorgabe 30 s, höchstens 3600 s; der Token muss nur beim Verbindungsaufbau
 * gültig sein).
 *
 * **Testschutz** wie beim Diktat (`dictation-model-client.ts`): Bei
 * `config.isTest` geht der Aufruf an `options.fetch ?? testFetch ?? Falle`;
 * die Falle wirft `VoiceNetworkBlockedError`, ohne `globalThis.fetch`
 * anzufassen. Beweis in `deepgram-network-guard.spec.ts`.
 *
 * Der Schlüssel steht nie in einer Fehlermeldung und wird nie geloggt.
 */

export const DICTATION_VOICE_TOKEN_CLIENT = Symbol('DICTATION_VOICE_TOKEN_CLIENT')

export const DEEPGRAM_GRANT_URL = 'https://api.deepgram.com/v1/auth/grant'
/** Genug für Verbindungsaufbau samt Mikrofon-Freigabe; die Verbindung selbst läuft weiter. */
export const DEEPGRAM_TOKEN_TTL_SECONDS = 60
export const DEEPGRAM_GRANT_TIMEOUT_MS = 10_000

export interface DeepgramToken {
  accessToken: string
  expiresIn: number
}

export interface DeepgramTokenClient {
  grant(): Promise<DeepgramToken>
}

/** Ein Test hat versucht, das Netz zu erreichen. */
export class VoiceNetworkBlockedError extends Error {
  constructor(message = 'Im Test ist kein Netzaufruf erlaubt.') {
    super(message)
    this.name = 'VoiceNetworkBlockedError'
  }
}

/** Ohne Schlüssel gibt es kein Mikrofon. */
export class VoiceDisabledError extends Error {
  constructor() {
    super('Das Diktat mit Mikrofon ist deaktiviert (kein DEEPGRAM_API_KEY).')
    this.name = 'VoiceDisabledError'
  }
}

export type DeepgramGrantFailure = 'REJECTED' | 'HTTP' | 'TIMEOUT' | 'NETWORK' | 'INVALID_RESPONSE'

/** Deepgram hat keinen Token ausgegeben. Trägt nie den Schlüssel. */
export class DeepgramGrantError extends Error {
  constructor(
    readonly failure: DeepgramGrantFailure,
    readonly status?: number,
  ) {
    super(`Deepgram-Token fehlgeschlagen (${failure}${status ? `, HTTP ${status}` : ''}).`)
    this.name = 'DeepgramGrantError'
  }
}

let testFetch: typeof fetch | null = null

/**
 * Der falsche `fetch` für API-Tests. Wird bei jedem Aufruf neu gelesen. Nur
 * bei `config.isTest` wirksam; ausserhalb eines Tests gesetzt, wirft `grant`.
 */
export function setDictationVoiceTestFetch(fetchImpl: typeof fetch | null): void {
  testFetch = fetchImpl
}

const blockedFetch: typeof fetch = () => Promise.reject(new VoiceNetworkBlockedError())

function isAbort(error: unknown): boolean {
  const name = (error as { name?: unknown })?.name
  return name === 'AbortError' || name === 'TimeoutError'
}

export function createDeepgramTokenClient(
  config: AppConfig,
  options?: { fetch?: typeof fetch; timeoutMs?: number },
): DeepgramTokenClient {
  const fetchImpl: typeof fetch = config.isTest
    ? (input, init) => (options?.fetch ?? testFetch ?? blockedFetch)(input, init)
    : (input, init) => {
        if (testFetch) {
          return Promise.reject(
            new VoiceNetworkBlockedError('Ein Test-fetch ist ausserhalb eines Tests gesetzt.'),
          )
        }
        return (options?.fetch ?? globalThis.fetch)(input, init)
      }

  return {
    async grant() {
      if (!config.dictation.voice.enabled) throw new VoiceDisabledError()

      let response: Response
      let payload: unknown
      try {
        response = await fetchImpl(DEEPGRAM_GRANT_URL, {
          method: 'POST',
          headers: {
            Authorization: `Token ${config.dictation.voice.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ttl_seconds: DEEPGRAM_TOKEN_TTL_SECONDS }),
          signal: AbortSignal.timeout(options?.timeoutMs ?? DEEPGRAM_GRANT_TIMEOUT_MS),
        })
        if (!response.ok) {
          // Körper verwerfen: er könnte Einzelheiten zum Konto enthalten.
          await response.body?.cancel().catch(() => undefined)
          const rejected = response.status === 401 || response.status === 403
          throw new DeepgramGrantError(rejected ? 'REJECTED' : 'HTTP', response.status)
        }
        payload = await response.json().catch(() => null)
      } catch (error) {
        if (error instanceof VoiceNetworkBlockedError) throw error
        if (error instanceof DeepgramGrantError) throw error
        if (isAbort(error)) throw new DeepgramGrantError('TIMEOUT')
        throw new DeepgramGrantError('NETWORK')
      }

      const body = (payload ?? {}) as { access_token?: unknown; expires_in?: unknown }
      if (typeof body.access_token !== 'string' || body.access_token === '') {
        throw new DeepgramGrantError('INVALID_RESPONSE', response.status)
      }
      // `expires_in` ist laut Doku optional; ohne Angabe gilt die angefragte Dauer.
      const expiresIn =
        typeof body.expires_in === 'number' && body.expires_in > 0
          ? body.expires_in
          : DEEPGRAM_TOKEN_TTL_SECONDS
      return { accessToken: body.access_token, expiresIn }
    },
  }
}
