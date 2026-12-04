import 'reflect-metadata'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/bootstrap'
import { CONFIG, type AppConfig } from '../src/config/env'
import { buildDataSourceOptions } from '../src/database/data-source'

export interface ApiHarness {
  app: INestApplication
  dataSource: DataSource
  /** Basis-URL des Testservers, z.B. http://127.0.0.1:49812/api/v1 */
  baseUrl: string
  /** Leert alle Fachtabellen zwischen Tests. */
  reset(): Promise<void>
  stop(): Promise<void>
}

/**
 * Startet PostgreSQL im Container, migriert und hebt die echte Anwendung.
 *
 * Bewusst gegen eine echte Datenbank und nicht gegen Attrappen: die Fehler,
 * die hier gefunden werden sollen, sind gerade die, die Attrappen nicht
 * zeigen — nicht übersetzte Find-Operatoren, Transaktionsgrenzen,
 * partielle Indizes, CHECK-Constraints.
 */
export async function startApiHarness(): Promise<ApiHarness> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer('postgres:18-alpine')
    .withDatabase('planner_test')
    .withUsername('planner')
    .withPassword('planner_test')
    .start()

  // Die Anwendung liest die Konfiguration aus der Prozessumgebung. Der
  // Container bekommt bei jedem Lauf einen anderen Port, deshalb hier setzen.
  process.env.DATABASE_URL = container.getConnectionUri()
  process.env.NODE_ENV = 'test'
  process.env.API_PORT = '0'
  // Keine Hintergrundarbeiter im Test: sie griffen nach Outbox-Zeilen,
  // während `reset()` die Tabellen leert. Der Dispatcher wird direkt gerufen.
  process.env.JOBS_ENABLED = 'false'
  process.env.PUBLIC_BASE_URL = 'http://localhost:5173'
  process.env.JWT_ACCESS_SECRET = 'test-access-secret-mindestens-16-zeichen'
  process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-mindestens-16-zeichen'

  // Migrationen laufen vor dem Anwendungsstart — sie legen auch die
  // Erweiterungen und die Suchkonfiguration an, deshalb braucht der
  // Container keine initdb-Skripte.
  const migrator = new DataSource(buildDataSourceOptions())
  await migrator.initialize()
  await migrator.runMigrations({ transaction: 'all' })
  await migrator.destroy()

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  const app = moduleRef.createNestApplication({ logger: false })
  configureApp(app, app.get<AppConfig>(CONFIG))
  await app.init()
  // Ein echter Listener, damit Cookie-Attribute (Path, HttpOnly) und die
  // Herkunftsprüfung genauso wirken wie im Betrieb.
  await app.listen(0)

  const url = await app.getUrl()
  const dataSource = app.get(DataSource)

  /*
   * Sicherheitsnetz gegen einen bereits einmal aufgetretenen Fehler.
   *
   * Wurde die DataSource irgendwo eifrig statt verzögert aufgebaut, hängt die
   * Anwendung an der Entwicklungsdatenbank statt am Container — und `reset()`
   * würde dann bei jedem Testlauf die echten Daten löschen. Die Tests wären
   * trotzdem grün. Deshalb hier eine harte Prüfung, bevor irgendetwas läuft.
   */
  const [connection] = await dataSource.query<Array<{ db: string; port: number }>>(
    'SELECT current_database() AS db, inet_server_port() AS port',
  )
  if (connection?.db !== 'planner_test' || Number(connection.port) !== 5432) {
    await app.close()
    await container.stop()
    throw new Error(
      `Der Testaufbau haengt an der falschen Datenbank (${connection?.db}). ` +
        'Erwartet wird "planner_test" im Container. Pruefe, ob die DataSource ' +
        'verzoegert aufgebaut wird (TypeOrmModule.forRootAsync).',
    )
  }

  return {
    app,
    dataSource,
    // getUrl() liefert unter Windows gelegentlich [::1] — das ist als
    // Origin-Vergleichswert unbrauchbar, deshalb auf IPv4 normalisieren.
    baseUrl: `${url.replace('[::1]', '127.0.0.1').replace('localhost', '127.0.0.1')}/api/v1`,

    async reset() {
      // users und workspaces genuegen: alles andere haengt per CASCADE daran.
      await dataSource.query('TRUNCATE users, workspaces CASCADE')
      // Hängt an keinem Arbeitsbereich — sonst sähe der nächste Test den
      // „letzten Blick" des vorigen und schriebe verfallene Auslösungen.
      await dataSource.query('TRUNCATE automation_time_scan')
    },

    async stop() {
      await app.close()
      await container.stop()
    },
  }
}

/** Kleiner Fetch-Aufsatz, der Cookies über mehrere Aufrufe mitführt. */
export class TestClient {
  private cookies = new Map<string, string>()

  constructor(
    private readonly baseUrl: string,
    private readonly origin = 'http://localhost:5173',
  ) {}

  get cookieNames(): string[] {
    return [...this.cookies.keys()]
  }

  cookie(name: string): string | undefined {
    return this.cookies.get(name)
  }

  setCookie(name: string, value: string): void {
    this.cookies.set(name, value)
  }

  clearCookies(): void {
    this.cookies.clear()
  }

  async request(
    method: string,
    path: string,
    options: {
      body?: unknown
      origin?: string | null
      cookieHeader?: string
      headers?: Record<string, string>
    } = {},
  ): Promise<{ status: number; body: any; headers: Headers }> {
    const headers: Record<string, string> = { ...options.headers }
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    if (options.origin !== null) headers['Origin'] = options.origin ?? this.origin

    const cookieHeader = options.cookieHeader ?? this.serializeCookies()
    if (cookieHeader) headers['Cookie'] = cookieHeader

    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })

    this.absorbSetCookie(response.headers)

    const text = await response.text()
    let body: unknown = null
    if (text) {
      try {
        body = JSON.parse(text)
      } catch {
        body = text
      }
    }
    return { status: response.status, body, headers: response.headers }
  }

  get(path: string, options?: { cookieHeader?: string }) {
    return this.request('GET', path, options)
  }
  post(path: string, body?: unknown, options?: { origin?: string | null; cookieHeader?: string }) {
    return this.request('POST', path, { body, ...options })
  }
  patch(path: string, body?: unknown, options?: { origin?: string | null }) {
    return this.request('PATCH', path, { body, ...options })
  }
  put(path: string, body?: unknown, options?: { origin?: string | null }) {
    return this.request('PUT', path, { body, ...options })
  }
  delete(path: string, options?: { origin?: string | null }) {
    return this.request('DELETE', path, options)
  }

  private serializeCookies(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
  }

  private absorbSetCookie(headers: Headers): void {
    // getSetCookie() liefert die einzelnen Set-Cookie-Kopfzeilen getrennt —
    // ein simples headers.get('set-cookie') würde sie zusammenkleben und
    // an den Kommas in Expires-Datumsangaben falsch zerlegt werden.
    for (const raw of headers.getSetCookie()) {
      const [pair] = raw.split(';')
      const index = pair?.indexOf('=') ?? -1
      if (index <= 0) continue
      const name = pair!.slice(0, index)
      const value = pair!.slice(index + 1)
      if (value === '') this.cookies.delete(name)
      else this.cookies.set(name, value)
    }
  }
}
