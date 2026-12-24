import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Selbstabschluss bei Abläufen (`docs/entwurf-mehrteilige-aufgaben.md`, 6.7).
 *
 * `completed_by_steps` merkt sich, dass die Aufgabe sich mit ihrem letzten
 * Schritt selbst abgeschlossen hat: Nur dann öffnet sie sich wieder, wenn ein
 * Schritt wieder offen ist. `true` gilt nur, solange die Aufgabe erledigt ist.
 *
 * Keine Datenübernahme: Bestehende Abschlüsse gelten als von Hand gemacht.
 */
export class CompletedBySteps1788710000000 implements MigrationInterface {
  name = 'CompletedBySteps1788710000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE tasks ADD COLUMN completed_by_steps boolean NOT NULL DEFAULT false`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE tasks DROP COLUMN IF EXISTS completed_by_steps`)
  }
}
