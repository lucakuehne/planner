import createClient, { type Middleware } from 'openapi-fetch'
import type { paths } from './schema'

/**
 * Fehler mit Statuscode und - falls vorhanden - Feldfehlern aus Zod.
 *
 * `code` ist der fachliche Fehlercode einer 409-Antwort (etwa `ITEM_ACQUIRED`
 * oder `SHOP_NAME_TAKEN`). Ohne ihn koennte die Oberflaeche verschiedene
 * Konflikte nur am Statuscode erkennen und muesste raten, welcher es war.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fieldErrors: Record<string, string> = {},
    readonly code?: string,
    /** Bei `WAITING_UNTIL`: das Ende der Wartezeit (ISO). */
    readonly readyAt?: string,
    /** Bei `TEMPLATE_NAME_TAKEN`: die Vorlage, die schon so heisst. */
    readonly takenTemplate?: { id: string; stepCount: number },
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

interface ErrorBody {
  message?: string | string[]
  code?: unknown
  readyAt?: unknown
  templateId?: unknown
  stepCount?: unknown
  errors?: Array<{ path: string; message: string }>
}

/**
 * Wandelt eine Fehlerantwort in eine ApiError um.
 *
 * Die Feldfehler kommen aus der ZodValidationPipe des Backends und werden
 * direkt an die Formularfelder gehaengt - keine zweite Fehlerzuordnung im
 * Frontend.
 */
export function toApiError(status: number, body: unknown): ApiError {
  const parsed = (body ?? {}) as ErrorBody
  const message = Array.isArray(parsed.message)
    ? parsed.message.join(' ')
    : (parsed.message ?? 'Es ist ein unerwarteter Fehler aufgetreten.')

  const fieldErrors: Record<string, string> = {}
  for (const issue of parsed.errors ?? []) {
    if (issue.path && !fieldErrors[issue.path]) fieldErrors[issue.path] = issue.message
  }
  const code = typeof parsed.code === 'string' ? parsed.code : undefined
  const readyAt = typeof parsed.readyAt === 'string' ? parsed.readyAt : undefined
  const takenTemplate =
    typeof parsed.templateId === 'string'
      ? { id: parsed.templateId, stepCount: Number(parsed.stepCount ?? 0) }
      : undefined
  return new ApiError(status, message, fieldErrors, code, readyAt, takenTemplate)
}

/**
 * Erneuert die Sitzung genau einmal und haelt parallele Anfragen zusammen.
 *
 * Ohne diese Buendelung wuerden bei einem abgelaufenen Zugriffstoken alle
 * gleichzeitig laufenden Abfragen je eine eigene Erneuerung ausloesen. Da
 * Erneuerungstoken rotieren, wuerde die zweite als Wiederverwendung gewertet
 * und die gesamte Sitzung aus Sicherheitsgruenden beendet.
 */
let refreshInFlight: Promise<RefreshOutcome> | null = null

/**
 * `ok`: erneuert. `denied`: der Server lehnt ab (401/403), die Sitzung ist
 * wirklich verloren. `unavailable`: der Server ist gerade nicht erreichbar
 * (Netz, 5xx, etwa während eines Neustarts oder Updates) – dann nicht
 * abmelden, die Anfrage scheitert nur dieses Mal.
 */
export type RefreshOutcome = 'ok' | 'denied' | 'unavailable'

/** Ordnet die Antwort der Erneuerung ein (rein, testbar). */
export function refreshOutcomeOf(status: number | null): RefreshOutcome {
  if (status === null) return 'unavailable'
  if (status >= 200 && status < 300) return 'ok'
  if (status === 401 || status === 403) return 'denied'
  return status >= 500 || status === 408 || status === 429 ? 'unavailable' : 'denied'
}

async function refreshSession(): Promise<RefreshOutcome> {
  refreshInFlight ??= (async () => {
    try {
      const response = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
      })
      return refreshOutcomeOf(response.status)
    } catch {
      return refreshOutcomeOf(null)
    } finally {
      // Erst nach dem Abschluss freigeben, damit Nachzuegler das Ergebnis
      // dieses Laufs sehen und keinen zweiten starten.
      queueMicrotask(() => {
        refreshInFlight = null
      })
    }
  })()
  return refreshInFlight
}

/** Wird gesetzt, wenn die Sitzung endgueltig verloren ist. */
export type SessionLostHandler = () => void
let onSessionLost: SessionLostHandler = () => {}
export function setSessionLostHandler(handler: SessionLostHandler): void {
  onSessionLost = handler
}

const AUTH_FREE_PATHS = ['/auth/login', '/auth/setup', '/auth/setup-status', '/auth/refresh']

const retryOnUnauthorized: Middleware = {
  async onResponse({ request, response }) {
    if (response.status !== 401) return response

    const url = new URL(request.url)
    if (AUTH_FREE_PATHS.some((path) => url.pathname.endsWith(path))) return response

    const outcome = await refreshSession()
    // Nicht als «nicht angemeldet» (401) weiterreichen: der Aufrufer soll einen
    // vorübergehenden Ausfall sehen und es später nochmals versuchen.
    if (outcome === 'unavailable') return new Response(null, { status: 503 })
    if (outcome === 'denied') {
      onSessionLost()
      return response
    }

    // Der Anfragekoerper wurde beim ersten Versuch verbraucht, deshalb ueber
    // den geklonten Request wiederholen.
    return fetch(request.clone())
  },
}

// Kein baseUrl-Praefix: die aus dem OpenAPI-Vertrag erzeugten Pfade
// enthalten `/api/v1` bereits. Beides zusammen ergaebe `/api/v1/api/v1/...`.
export const api = createClient<paths>({
  baseUrl: '/',
  credentials: 'same-origin',
})

/**
 * Die Live-Sitzung dieses Tabs (aus dem `hello` des Ereignisstroms).
 *
 * Geht als `X-Session-Id` mit jeder Anfrage: ein Termin-Vorschlag, den eine
 * Änderung auslöst, soll in genau dem Tab aufgehen, in dem sie gemacht wurde.
 */
let liveSessionId: string | null = null
export function setLiveSessionId(sessionId: string | null): void {
  liveSessionId = sessionId
}
export function getLiveSessionId(): string | null {
  return liveSessionId
}

const sessionHeader: Middleware = {
  onRequest({ request }) {
    if (liveSessionId) request.headers.set('X-Session-Id', liveSessionId)
    return request
  },
}

api.use(sessionHeader)
api.use(retryOnUnauthorized)
