import { AsyncLocalStorage } from 'node:async_hooks'
import type { NextFunction, Request, Response } from 'express'

/**
 * Was eine Anfrage über sich weiss, ohne dass es jede Methode durchreichen muss.
 *
 * Heute nur die Live-Sitzung (`X-Session-Id`): welcher Browsertab die
 * Änderung gemacht hat. Ein Termin-Vorschlag soll genau dort aufgehen — ein
 * Cookie ginge nicht, der gilt für alle Tabs.
 *
 * Über `AsyncLocalStorage` statt als Parameter: sonst trüge jede
 * Schreibmethode jedes Fachdienstes ein Argument, das sie selbst nie liest.
 */
export interface RequestContext {
  sessionId: string | null
}

const storage = new AsyncLocalStorage<RequestContext>()

/** Der Kontext der laufenden Anfrage — ausserhalb einer Anfrage leer. */
export function currentRequest(): RequestContext {
  return storage.getStore() ?? { sessionId: null }
}

/**
 * Liest `X-Session-Id`. Vom Client gesetzt und damit fälschbar — aber
 * ungefährlich: der Wert ist keine Berechtigungsbehauptung. Die Zustellung
 * prüft, dass die Sitzung dem angemeldeten Benutzer gehört; schlimmstenfalls
 * öffnet sich ein Dialog im falschen eigenen Tab.
 */
export function requestContextMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const raw = req.header('x-session-id')
  const sessionId = raw && /^[0-9a-f-]{36}$/i.test(raw) ? raw : null
  storage.run({ sessionId }, next)
}
