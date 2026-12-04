import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common'
import type { Request } from 'express'
import { CONFIG, type AppConfig } from '../config/env'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * CSRF-Schutz fuer Cookie-Authentifizierung.
 *
 * `SameSite=Lax` allein genuegt nicht: es laesst Anfragen aus
 * Navigationen fremder Seiten durch. Deshalb pruefen schreibende Routen
 * zusaetzlich die Herkunft. Kein Token-Umlauf noetig, keine zusaetzliche
 * Zustandshaltung.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  private readonly allowed: Set<string>

  constructor(@Inject(CONFIG) config: AppConfig) {
    this.allowed = new Set([config.publicBaseUrl])
    if (!config.isProduction) {
      // Vite-Entwicklungsserver und direkte Backend-Aufrufe.
      this.allowed.add('http://localhost:5173')
      this.allowed.add('http://127.0.0.1:5173')
      this.allowed.add(`http://localhost:${config.port}`)
    }
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>()
    if (SAFE_METHODS.has(request.method)) return true

    const origin = request.headers.origin
    // Kein Origin-Kopf: kommt von Werkzeugen wie curl, nicht von einem
    // Browser - und damit auch nicht aus einem CSRF-Angriff.
    if (!origin) return true

    if (!this.allowed.has(origin)) {
      throw new ForbiddenException('Anfrage aus unerwarteter Herkunft abgelehnt.')
    }
    return true
  }
}
