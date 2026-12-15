import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Ignoriert-Marken für «Vervollständigen»
 * (`docs/entwurf-orte-reihenfolge-nachfragen.md`, Paket V1; 5.4, E8).
 *
 * `not_needed text[]` an Aufgaben, Terminen und Besorgungen: «diese Angabe
 * braucht dieser Eintrag nicht» (Knöpfe «Dauer egal», «Keine Frist», «Kein
 * bestimmter Ort», «Kein Ort»). Eine Spalte je Eintrag statt einer eigenen
 * Tabelle: Die Zählung bleibt eine einfache Bedingung, und Papierkorb wie
 * Wiederherstellen nehmen die Marken von selbst mit.
 *
 * Die Werte prüft je Tabelle ein CHECK (Aufgaben: Dauer, Frist, Ort; Termine
 * und Besorgungen: nur Ort). Serien tragen die Marke zusätzlich im Prototyp
 * (`notNeeded`, jsonb ohne CHECK; der Dienst prüft).
 *
 * Keine Datenübernahme: alle Spalten beginnen leer, die Anzeige zählt ab dem
 * ersten Tag alle bestehenden Einträge (festgelegter Entscheid 9).
 */
export class NotNeeded1788670000000 implements MigrationInterface {
  name = 'NotNeeded1788670000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE tasks ADD COLUMN not_needed text[] NOT NULL DEFAULT '{}'::text[]`,
    )
    await queryRunner.query(`
      ALTER TABLE tasks ADD CONSTRAINT ck_tasks_not_needed
        CHECK (not_needed <@ ARRAY['DURATION', 'DEADLINE', 'PLACE']::text[])
    `)
    await queryRunner.query(
      `ALTER TABLE events ADD COLUMN not_needed text[] NOT NULL DEFAULT '{}'::text[]`,
    )
    await queryRunner.query(`
      ALTER TABLE events ADD CONSTRAINT ck_events_not_needed
        CHECK (not_needed <@ ARRAY['PLACE']::text[])
    `)
    await queryRunner.query(
      `ALTER TABLE procurement_items ADD COLUMN not_needed text[] NOT NULL DEFAULT '{}'::text[]`,
    )
    await queryRunner.query(`
      ALTER TABLE procurement_items ADD CONSTRAINT ck_procurement_items_not_needed
        CHECK (not_needed <@ ARRAY['PLACE']::text[])
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE recurrence_series SET prototype = prototype - 'notNeeded'
       WHERE prototype ? 'notNeeded'
    `)
    await queryRunner.query(
      `ALTER TABLE procurement_items DROP CONSTRAINT IF EXISTS ck_procurement_items_not_needed`,
    )
    await queryRunner.query(`ALTER TABLE procurement_items DROP COLUMN IF EXISTS not_needed`)
    await queryRunner.query(`ALTER TABLE events DROP CONSTRAINT IF EXISTS ck_events_not_needed`)
    await queryRunner.query(`ALTER TABLE events DROP COLUMN IF EXISTS not_needed`)
    await queryRunner.query(`ALTER TABLE tasks DROP CONSTRAINT IF EXISTS ck_tasks_not_needed`)
    await queryRunner.query(`ALTER TABLE tasks DROP COLUMN IF EXISTS not_needed`)
  }
}
