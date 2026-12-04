import 'reflect-metadata'
import { Test } from '@nestjs/testing'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DataSource } from 'typeorm'
import { AppModule } from '../app.module'
import { loadDotEnv } from '../config/load-dotenv'
import { buildDataSourceOptions } from '../database/data-source'
import { RealtimeBus } from '../realtime/realtime-bus.service'
import { buildOpenApiDocument } from './document'

/**
 * Schreibt die OpenAPI-Beschreibung als Datei.
 *
 * Laeuft ohne Netzwerk-Listener und OHNE Datenbank: die Beschreibung haengt
 * nur an Controllern und Schemas. Deshalb ersetzt der Emitter die drei
 * Stellen, die beim Start eine Verbindung oeffnen wuerden:
 *
 * - die TypeORM-DataSource durch eine nie initialisierte Instanz,
 * - den Postgres-Bus (LISTEN) durch einen Platzhalter,
 * - die Hintergrundarbeit (pg-boss) per JOBS_ENABLED=false.
 *
 * Nur so laesst sich das Frontend im Docker-Build erzeugen, wo es keine
 * Datenbank gibt. Die Datei ist Eingabe fuer die Typgenerierung im Frontend.
 */
async function emit(): Promise<void> {
  loadDotEnv()
  process.env.JOBS_ENABLED = 'false'

  const unconnected = new DataSource(buildDataSourceOptions())
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DataSource)
    .useValue(unconnected)
    .overrideProvider(RealtimeBus)
    .useValue({ onMessage: () => undefined, publish: async () => undefined })
    .compile()

  const app = moduleRef.createNestApplication({ logger: false })
  app.setGlobalPrefix('api/v1')
  await app.init()

  const document = buildOpenApiDocument(app)
  const target = resolve(__dirname, '../../openapi.json')
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`, 'utf8')

  await app.close()

  const routes = Object.keys(document.paths ?? {}).length
  process.stdout.write(`OpenAPI geschrieben: ${target} (${routes} Pfade)\n`)
}

void emit().catch((error: unknown) => {
  process.stderr.write(`OpenAPI-Emitter fehlgeschlagen: ${String(error)}\n`)
  process.exitCode = 1
})
