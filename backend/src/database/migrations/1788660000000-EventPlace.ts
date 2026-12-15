import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Ort eines Termins (`docs/entwurf-orte-reihenfolge-nachfragen.md`, Paket O3;
 * 5.3, 11).
 *
 * Neue Spalte `events.place_id` als reine Verknüpfung auf einen Ort.
 * `location` bleibt und enthält **immer** den angezeigten Text (E4): mit
 * Verknüpfung den Namen des Orts, sonst einen freien Ort («bei Anna»). So
 * bleiben Anzeigen, Suche (`search_tsv`) und Diktat unverändert.
 *
 * Fremdschlüssel mandantensicher und mit `ON DELETE SET NULL (place_id)` —
 * nur hier, TypeORM kann die Spaltenliste nicht ausdrücken (siehe Kopf von
 * `1788580000000-Procurement.ts`). Endgültiges Löschen des Orts lässt
 * `location` als freien Ort stehen.
 *
 * **Datenübernahme:** Stimmt `location` eines Termins (auch einer
 * Ausweichzeile) oder eines Terminserien-Prototyps genau mit dem Namen eines
 * Orts im selben Mandanten überein — ohne Gross/Klein und ohne Leerzeichen am
 * Rand —, wird verknüpft und `location` auf die genaue Schreibweise des Orts
 * gebracht. Orte im Papierkorb zählen nicht. Aus Terminen entstehen **keine**
 * neuen Orte. Roh, ohne `updated_at` und ohne Verlauf. Die Zahlen stehen im
 * Protokoll.
 *
 * `down` entfernt die Spalte und `placeId` aus den Prototypen; `location`
 * behält die (höchstens in der Schreibweise angeglichene) Bezeichnung.
 */
export class EventPlace1788660000000 implements MigrationInterface {
  name = 'EventPlace1788660000000'

  /** Die Zahlen des letzten Laufs (für Protokoll und Test). */
  report: { events: number; series: number } | null = null

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE events ADD COLUMN place_id uuid`)
    await queryRunner.query(`
      ALTER TABLE events ADD CONSTRAINT fk_events_place_id_workspace_id
        FOREIGN KEY (place_id, workspace_id) REFERENCES shops (id, workspace_id)
        ON DELETE SET NULL (place_id)
    `)
    await queryRunner.query(`
      CREATE INDEX ix_events_place ON events (workspace_id, place_id) WHERE place_id IS NOT NULL
    `)

    const events = await queryRunner.query(`
      UPDATE events e SET place_id = s.id, location = s.name
        FROM shops s
       WHERE s.workspace_id = e.workspace_id AND s.deleted_at IS NULL
         AND e.location IS NOT NULL
         AND lower(btrim(e.location)) = lower(s.name)
      RETURNING e.id
    `)
    const series = await queryRunner.query(`
      UPDATE recurrence_series r
         SET prototype = r.prototype
               || jsonb_build_object('placeId', s.id::text, 'location', s.name)
        FROM shops s
       WHERE r.entity_type = 'EVENT' AND s.workspace_id = r.workspace_id
         AND s.deleted_at IS NULL
         AND r.prototype->>'location' IS NOT NULL
         AND lower(btrim(r.prototype->>'location')) = lower(s.name)
      RETURNING r.id
    `)
    this.report = { events: countOf(events), series: countOf(series) }
    if (process.env.NODE_ENV !== 'test') {
      console.info(
        `Termin-Orte: ${this.report.events} Termine und ${this.report.series} Serien ` +
          'mit einem Ort verknüpft.',
      )
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE recurrence_series SET prototype = prototype - 'placeId'
       WHERE entity_type = 'EVENT' AND prototype ? 'placeId'
    `)
    await queryRunner.query(`DROP INDEX IF EXISTS ix_events_place`)
    await queryRunner.query(
      `ALTER TABLE events DROP CONSTRAINT IF EXISTS fk_events_place_id_workspace_id`,
    )
    await queryRunner.query(`ALTER TABLE events DROP COLUMN IF EXISTS place_id`)
  }
}

/** `query` liefert bei UPDATE … RETURNING `[rows, count]`. */
function countOf(result: unknown): number {
  if (Array.isArray(result) && Array.isArray(result[0])) return result[0].length
  return Array.isArray(result) ? result.length : 0
}
