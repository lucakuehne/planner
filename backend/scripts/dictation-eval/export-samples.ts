import 'reflect-metadata'
import { writeFileSync } from 'node:fs'
import { DataSource } from 'typeorm'
import { loadDotEnv } from '../../src/config/load-dotenv'
import { buildDataSourceOptions } from '../../src/database/data-source'
import { exportSamples } from '../../src/dictation/samples/dictation-sample-export'
import { LOCAL_DATASET_PATH } from './eval-common'

/**
 * Schreibt die als Messfall markierten Diktate einer Person aus der Datenbank
 * (`DATABASE_URL`) in die gitignorierte `dataset.local.json`. Liest nur.
 *
 * Im Betrieb (Portainer) ist die Datenbank nicht erreichbar: dort in der App
 * unter Einstellungen → Diktat → Aufbewahrte Diktate «Messfälle herunterladen»
 * und die Datei hierher legen (gleiches Format).
 *
 * Aufruf: `export-samples.ts [--email=name@example.ch]`; die E-Mail braucht
 * es nur, wenn mehrere Personen Messfälle markiert haben.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((arg) => arg !== '--')
  const unknown = args.find((arg) => !arg.startsWith('--email='))
  if (unknown) throw new Error(`Unbekannte Option: ${unknown}`)
  const email = args[0]?.slice('--email='.length).trim() || null

  loadDotEnv()
  const dataSource = new DataSource(buildDataSourceOptions())
  await dataSource.initialize()
  try {
    const owners = await dataSource.query<Array<{ workspace_id: string; user_id: string }>>(
      `SELECT DISTINCT s.workspace_id, s.user_id
         FROM dictation_samples s JOIN users u ON u.id = s.user_id
        WHERE s.eval_case AND ($1::text IS NULL OR u.email = $1::citext)`,
      [email],
    )
    if (owners.length > 1) {
      throw new Error('Mehrere Personen haben Messfälle markiert: bitte --email=… angeben.')
    }
    const owner = owners[0]
    if (!owner) {
      console.log('Keine als Messfall markierten Diktate gefunden; nichts geschrieben.')
      return
    }
    const data = await exportSamples(dataSource, {
      workspaceId: owner.workspace_id,
      userId: owner.user_id,
    })
    writeFileSync(LOCAL_DATASET_PATH, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    console.log(`${data.cases.length} Fälle geschrieben: ${LOCAL_DATASET_PATH}`)
    console.log('Enthält echte Diktate: nicht einchecken, vor einem Messlauf von Hand prüfen.')
  } finally {
    await dataSource.destroy()
  }
}

main().catch((error: unknown) => {
  // Nie Parameter oder Zeilen: nur die Meldung.
  console.error(error instanceof Error ? error.message : 'Unbekannter Fehler')
  process.exitCode = 1
})
