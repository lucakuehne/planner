import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Eigene Reihenfolge, Vorarbeit (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * Paket R0, 5.5).
 *
 * Nur der Index `ix_tasks_order` für die Nachbarsuche von `placeTask`
 * (`LIMIT 1` je Richtung statt der ganzen Geschwistergruppe) und für
 * `ORDER BY sort_order, id`. Der frühere `ix_tasks_project` ist mit
 * `1788570000000-RemoveProjects` weggefallen. Bestehende Daten bleiben
 * unberührt; die einmalige Neuverteilung nach Priorität folgt in R1a.
 */
export class OwnOrder1788620000000 implements MigrationInterface {
  name = 'OwnOrder1788620000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX ix_tasks_order ON tasks (workspace_id, parent_task_id, sort_order, id)
        WHERE deleted_at IS NULL
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS ix_tasks_order`)
  }
}
