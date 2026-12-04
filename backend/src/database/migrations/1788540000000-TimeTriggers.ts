import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Stufe 4, Paket 13: zeitgesteuerte Auslöser.
 *
 * Drei kleine Ergänzungen, keine neue Fachtabelle:
 *
 * - `automation_rules.armed_at` — seit wann die Regel in ihrer jetzigen Form
 *   scharf ist. Eine neu angelegte oder wieder eingeschaltete Regel feuert
 *   nicht rückwirkend für Zeitpunkte, zu denen es sie so noch nicht gab.
 *   Sonst verschickte „am Tag der Deadline um 08:00", abends angelegt, sofort
 *   einen Hinweis für jede Aufgabe mit Deadline heute.
 * - `automation_runs.missed_count` — der Sammeleintrag `TOO_LATE` nennt, wie
 *   viele Auslösungen nach einem langen Ausfall verfallen sind. Ein Eintrag
 *   je Regel, nicht einer je Objekt: sonst ertränkt ein Wochenendausfall das
 *   Protokoll.
 * - `automation_time_scan` — bis wohin der minütliche Sucher zuletzt gesehen
 *   hat. Nur so lässt sich „verpasst, weil der Server stand" von „nie fällig,
 *   weil das Datum erst später gesetzt wurde" unterscheiden. Genau eine Zeile.
 */
export class TimeTriggers1788540000000 implements MigrationInterface {
  name = 'TimeTriggers1788540000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE automation_rules ADD COLUMN armed_at timestamptz NOT NULL DEFAULT now()
    `)

    await queryRunner.query(`ALTER TABLE automation_runs ADD COLUMN missed_count integer`)
    await queryRunner.query(`
      ALTER TABLE automation_runs ADD CONSTRAINT ck_automation_runs_missed_count
        CHECK (missed_count IS NULL OR (missed_count > 0 AND stop_reason = 'TOO_LATE'))
    `)

    await queryRunner.query(`
      CREATE TABLE automation_time_scan (
        id            boolean PRIMARY KEY DEFAULT true,
        scanned_until timestamptz NOT NULL,
        updated_at    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_automation_time_scan_single CHECK (id)
      )
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS automation_time_scan`)
    await queryRunner.query(
      `ALTER TABLE automation_runs DROP CONSTRAINT IF EXISTS ck_automation_runs_missed_count`,
    )
    await queryRunner.query(`ALTER TABLE automation_runs DROP COLUMN IF EXISTS missed_count`)
    await queryRunner.query(`ALTER TABLE automation_rules DROP COLUMN IF EXISTS armed_at`)
  }
}
