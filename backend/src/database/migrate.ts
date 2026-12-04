import 'reflect-metadata'
import { DataSource } from 'typeorm'
import { buildDataSourceOptions } from './data-source'

/**
 * Führt ausstehende Migrationen aus — der erste Schritt beim Containerstart.
 *
 * Läuft mit den kompilierten Migrationen aus `dist/` und braucht weder
 * ts-node noch die TypeORM-CLI. Scheitert eine Migration, endet der Prozess
 * mit Exit-Code 1 und der Container startet die Anwendung gar nicht erst:
 * besser kein Dienst als einer gegen ein halb umgebautes Schema.
 *
 * Sicher bei Neustart:
 * - Jede Migration läuft in einer eigenen Transaktion; was schon in der
 *   Tabelle `migrations` steht, wird übersprungen.
 * - Eine Advisory-Sperre verhindert, dass zwei gleichzeitig startende
 *   Container dieselbe Migration doppelt beginnen.
 *
 * Erweiterungen (pgcrypto, citext, btree_gist, unaccent) und die
 * Suchkonfiguration `german_unaccent` legt die erste Migration idempotent an;
 * die Skripte unter `ops/initdb` braucht der Betrieb deshalb nicht.
 */

/** Beliebige, aber feste Zahl: «planner-migrate». */
const LOCK_KEY = 7_204_311_915

/** Wie lange auf die Datenbank gewartet wird, bevor der Start aufgibt. */
const CONNECT_ATTEMPTS = 30
const CONNECT_DELAY_MS = 2_000

async function connect(): Promise<DataSource> {
  for (let attempt = 1; ; attempt++) {
    const dataSource = new DataSource(buildDataSourceOptions())
    try {
      return await dataSource.initialize()
    } catch (error) {
      if (attempt >= CONNECT_ATTEMPTS) throw error
      process.stdout.write(
        `Datenbank noch nicht erreichbar (Versuch ${attempt}/${CONNECT_ATTEMPTS}), neuer Versuch …\n`,
      )
      await new Promise((resolve) => setTimeout(resolve, CONNECT_DELAY_MS))
    }
  }
}

async function migrate(): Promise<void> {
  const dataSource = await connect()
  const runner = dataSource.createQueryRunner()
  try {
    await runner.connect()
    await runner.query('SELECT pg_advisory_lock($1)', [LOCK_KEY])
    try {
      const applied = await dataSource.runMigrations({ transaction: 'each' })
      process.stdout.write(
        applied.length === 0
          ? 'Migrationen: Schema ist aktuell.\n'
          : `Migrationen ausgeführt: ${applied.map((m) => m.name).join(', ')}\n`,
      )
    } finally {
      await runner.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY])
    }
  } finally {
    await runner.release()
    await dataSource.destroy()
  }
}

migrate().catch((error: unknown) => {
  process.stderr.write(`Migration fehlgeschlagen: ${String(error)}\n`)
  process.exit(1)
})
