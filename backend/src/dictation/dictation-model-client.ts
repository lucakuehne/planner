import Anthropic from '@anthropic-ai/sdk'
import type { AppConfig } from '../config/env'

/**
 * Der Zugang zu Claude für das Aufteilen eines Diktats (`docs/spec-diktat.md`, 4.4).
 *
 * Besitz: P0 hat die Datei angelegt (samt Testschutz), weiter gehört sie B1.
 *
 * **Testschutz:** Bei `config.isTest` bekommt das SDK nie das echte Netz. Sein
 * `fetch` ist dann `options.fetch ?? testFetch ?? Falle`; die Falle wirft
 * `DictationNetworkBlockedError`, ohne `globalThis.fetch` anzufassen. Der
 * Beweis steht in `dictation-network-guard.spec.ts`.
 *
 * Alles, was das SDK sonst aus der Umgebung läse, ist hier festgelegt:
 * Schlüssel aus der Konfiguration (`ANTHROPIC_API_KEY` liest nur `env.ts`),
 * `authToken: null` (kein `ANTHROPIC_AUTH_TOKEN`), feste `baseURL` (kein
 * `ANTHROPIC_BASE_URL`), `logLevel: 'warn'` (kein `ANTHROPIC_LOG`, also nie
 * ein Debug-Log mit Request-Inhalten), keine Wiederholungen im SDK (die
 * Wiederholung regelt `dictation-model-errors.ts`).
 */

export const DICTATION_MODEL_CLIENT = Symbol('DICTATION_MODEL_CLIENT')

export const DICTATION_API_BASE_URL = 'https://api.anthropic.com'
export const DICTATION_TIMEOUT_MS = 120_000

export interface DictationModelClient {
  /** `client.messages.create(params)`, ohne `AbortSignal`: ein Abbruch am Gerät bricht nicht ab. */
  createMessage(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>
}

/** Ein Test hat versucht, das Netz zu erreichen. */
export class DictationNetworkBlockedError extends Error {
  constructor(message = 'Im Test ist kein Netzaufruf erlaubt.') {
    super(message)
    this.name = 'DictationNetworkBlockedError'
  }
}

/** Die Diktat-Erfassung ist ohne Schlüssel aus; `parse` meldet vorher `DICTATION_DISABLED`. */
export class DictationDisabledError extends Error {
  constructor() {
    super('Die Diktat-Erfassung ist deaktiviert (kein ANTHROPIC_API_KEY).')
    this.name = 'DictationDisabledError'
  }
}

let testFetch: typeof fetch | null = null

/** Antworten, die keinen Körper haben dürfen (`new Response` wirft sonst). */
const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([101, 204, 205, 304])

/**
 * Der falsche `fetch` für API-Tests, die `parse` brauchen. Wird bei jedem
 * Aufruf neu gelesen, gilt also auch für einen schon gebauten Client.
 *
 * Nur bei `config.isTest` wirksam. Ist er ausserhalb eines Tests gesetzt,
 * wirft `createMessage`, statt still das echte Netz zu nehmen.
 */
export function setDictationTestFetch(fetchImpl: typeof fetch | null): void {
  testFetch = fetchImpl
}

const blockedFetch: typeof fetch = () =>
  Promise.reject(new DictationNetworkBlockedError('Im Test ist kein Netzaufruf erlaubt.'))

export function createDictationModelClient(
  config: AppConfig,
  options?: { fetch?: typeof fetch; timeoutMs?: number },
): DictationModelClient {
  const fetchImpl: typeof fetch = config.isTest
    ? (input, init) => (options?.fetch ?? testFetch ?? blockedFetch)(input, init)
    : (input, init) => {
        if (testFetch) {
          return Promise.reject(
            new DictationNetworkBlockedError('Ein Test-fetch ist ausserhalb eines Tests gesetzt.'),
          )
        }
        return globalThis.fetch(input, init)
      }

  /*
   * Den Körper schon im `fetch` lesen: Der Timer des SDK läuft nur bis zu den
   * Kopfzeilen, das SDK liest den Körper danach ohne Timeout und ohne ihn als
   * Verbindungsfehler zu verpacken. Gepuffert gilt der Timeout für die ganze
   * Antwort, und ein abgebrochener Körper kommt als Verbindungsfehler an
   * (TIMEOUT: gezählt, nicht wiederholt), nicht als Einrichtungsfehler.
   */
  const bufferedFetch: typeof fetch = async (input, init) => {
    const response = await fetchImpl(input, init)
    const body = NULL_BODY_STATUSES.has(response.status) ? null : await response.arrayBuffer()
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  }

  const client = new Anthropic({
    // Nie leer übergeben: ohne Schlüssel fiele das SDK auf Umgebung und
    // Anmeldeprofile zurück. Der Platzhalter erreicht die API nie, weil
    // `createMessage` ohne Schlüssel vorher abbricht.
    apiKey: config.dictation.apiKey || 'deaktiviert',
    authToken: null,
    baseURL: DICTATION_API_BASE_URL,
    timeout: options?.timeoutMs ?? DICTATION_TIMEOUT_MS,
    maxRetries: 0,
    logLevel: 'warn',
    fetch: bufferedFetch,
  })

  return {
    async createMessage(params) {
      if (!config.dictation.enabled) throw new DictationDisabledError()
      try {
        return await client.messages.create(params)
      } catch (error) {
        // Das SDK verpackt einen werfenden `fetch` als Verbindungsfehler
        // (der als TIMEOUT zählen würde). Die Falle soll als sie selbst
        // ankommen: ein Fehler der Einrichtung, kein Netzproblem.
        const cause = (error as { cause?: unknown }).cause
        if (cause instanceof DictationNetworkBlockedError) throw cause
        throw error
      }
    },
  }
}
