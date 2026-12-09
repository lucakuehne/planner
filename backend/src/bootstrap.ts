import type { INestApplication } from '@nestjs/common'
import cookieParser from 'cookie-parser'
import helmet from 'helmet'
import { requestContextMiddleware } from './common/request-context'
import type { AppConfig } from './config/env'

export const API_PREFIX = 'api/v1'

/**
 * Die Content Security Policy in Produktion. Eigene Funktion, damit ein Test
 * die bedingte Freigabe für Deepgram prüfen kann (`bootstrap.spec.ts`).
 */
export function contentSecurityDirectives(config: {
  dictation: { voice: { enabled: boolean } }
}): Record<string, string[]> {
  return {
    defaultSrc: ["'self'"],
    // Service Worker und Web-Push-Anmeldung brauchen 'self';
    // externe Quellen sind nicht vorgesehen.
    scriptSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:', 'blob:'],
    // Das Diktat mit Mikrofon verbindet das Gerät direkt mit Deepgram; nur
    // erlaubt, wenn es eingerichtet ist (`docs/spec-diktat-stimme.md`).
    connectSrc: config.dictation.voice.enabled ? ["'self'", 'wss://api.deepgram.com'] : ["'self'"],
    fontSrc: ["'self'", 'data:'],
    objectSrc: ["'none'"],
    frameAncestors: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
  }
}

/**
 * Richtet die Anwendung ein — gemeinsam genutzt von `main.ts` und den
 * Integrationstests.
 *
 * Ohne diese gemeinsame Funktion würden Tests gegen eine anders
 * konfigurierte Anwendung laufen als der Betrieb: ein fehlender
 * cookie-parser oder ein abweichender Pfad-Präfix im Test macht die
 * Absicherung der Anmeldung ungeprüft.
 */
export function configureApp(app: INestApplication, config: AppConfig): void {
  app.setGlobalPrefix(API_PREFIX)
  app.use(cookieParser())
  app.use(requestContextMiddleware)

  app.use(
    helmet({
      // HSTS nur in Produktion: in der Entwicklung würde der Browser sich
      // localhost dauerhaft als HTTPS-only merken.
      hsts: config.isProduction
        ? { maxAge: 31_536_000, includeSubDomains: true, preload: false }
        : false,
      contentSecurityPolicy: config.isProduction
        ? { directives: contentSecurityDirectives(config) }
        : false,
      crossOriginEmbedderPolicy: false,
    }),
  )

  // Nur für den Vite-Entwicklungsserver. In Produktion liefert das Backend
  // Frontend und API unter derselben Herkunft aus (FRONTEND_DIR, siehe
  // common/frontend.ts) — dann braucht es kein CORS.
  if (!config.isProduction) {
    app.enableCors({
      origin: ['http://localhost:5173', 'http://127.0.0.1:5173'],
      credentials: true,
    })
  }

  // Bewusst KEINE ValidationPipe aus @nestjs/common: sie setzt class-validator
  // voraus und wäre damit eine zweite Validierungs-Wahrheit neben Zod. Körper
  // prüft die global registrierte ZodValidationPipe, Pfadparameter die
  // ParseUUIDPipe an der jeweiligen Route.
}
