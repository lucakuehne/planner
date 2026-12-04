import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { config as loadEnvFile } from 'dotenv'

/**
 * Laedt die .env aus der Repository-Wurzel, falls vorhanden.
 *
 * Muss von jedem Einstiegspunkt aufgerufen werden, der ohne NestJS laeuft:
 * TypeORM-CLI, Seeds, OpenAPI-Emitter. Bereits gesetzte Umgebungsvariablen
 * gewinnen (dotenv override ist standardmaessig aus) - im Container gibt es
 * keine .env, dort kommt alles aus der Prozessumgebung.
 */
export function loadDotEnv(): void {
  for (const candidate of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '..', '.env')]) {
    if (existsSync(candidate)) {
      loadEnvFile({ path: candidate, quiet: true })
      return
    }
  }
}
