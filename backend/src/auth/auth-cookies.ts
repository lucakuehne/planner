import type { CookieOptions, Response } from 'express'
import { parseDurationMs } from '@planner/shared'
import type { AppConfig } from '../config/env'

export const ACCESS_COOKIE = 'planner_at'
export const REFRESH_COOKIE = 'planner_rt'

/**
 * Pfad des Erneuerungs-Cookies.
 *
 * Absichtlich eng: das Cookie wird nur an die Endpunkte gesendet, die es
 * tatsächlich brauchen. Damit taucht es nicht in jeder API-Anfrage auf und
 * kann bei einem anderen Fehler nicht mitprotokolliert werden.
 */
const REFRESH_PATH = '/api/v1/auth'

function baseOptions(config: AppConfig): CookieOptions {
  return {
    httpOnly: true,
    // In Produktion läuft die Anwendung ausschliesslich über HTTPS (Pflicht
    // für Web-Push und PWA-Installation), in der Entwicklung über http.
    secure: config.isProduction,
    // `Lax` und nicht `Strict`: bei `Strict` wäre der Benutzer nach dem Klick
    // auf einen Einladungslink aus einer anderen Anwendung abgemeldet.
    // Gegen CSRF schützt zusätzlich die Origin-Prüfung auf schreibenden Routen.
    sameSite: 'lax',
  }
}

export function setAuthCookies(
  res: Response,
  config: AppConfig,
  tokens: { accessToken: string; refreshToken: string },
): void {
  res.cookie(ACCESS_COOKIE, tokens.accessToken, {
    ...baseOptions(config),
    path: '/api',
    maxAge: parseDurationMs(config.auth.accessTokenTtl),
  })
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...baseOptions(config),
    path: REFRESH_PATH,
    maxAge: parseDurationMs(config.auth.refreshTokenTtl),
  })
}

export function clearAuthCookies(res: Response, config: AppConfig): void {
  // Die Löschung muss dieselben Attribute tragen wie das Setzen, sonst
  // ignoriert der Browser sie und das Cookie bleibt stehen.
  res.clearCookie(ACCESS_COOKIE, { ...baseOptions(config), path: '/api' })
  res.clearCookie(REFRESH_COOKIE, { ...baseOptions(config), path: REFRESH_PATH })
}
