import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Aufräumen (Paket A1, `docs/entwurf-orte-reihenfolge-nachfragen.md`, 13):
 * Die Priorität der Aufgaben ist seit R1a (Migration `1788630000000-RemovePriority`,
 * ausgeliefert mit 3919332) weder gelesen noch geschrieben; die eigene
 * Reihenfolge ersetzt sie. Jetzt fällt die Spalte `tasks.priority` samt
 * CHECK `ck_tasks_priority` weg.
 *
 * Die Sicherungen `_backup_task_order` (alter `sort_order` und `priority`)
 * und `_backup_priority_payloads` (Vorlagen, Prototypen, Regeln vor R1a)
 * bleiben stehen: Sie sind die einzige Kopie der alten Werte.
 *
 * Alte Verlaufseinträge («Priorität: Hoch → Keine») bleiben lesbar; sie
 * stehen als Text in der Aktivität, nicht in dieser Spalte.
 *
 * `down` stellt die Spalte wieder her und füllt sie aus `_backup_task_order`;
 * danach kann `RemovePriority.down` wie gewohnt laufen.
 */
export class DropPriority1788680000000 implements MigrationInterface {
  name = 'DropPriority1788680000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE tasks DROP CONSTRAINT IF EXISTS ck_tasks_priority`)
    await queryRunner.query(`ALTER TABLE tasks DROP COLUMN IF EXISTS priority`)
    // Die Sicherungen aus RemovePriority bleiben bewusst stehen: Sie sind die
    // einzige Kopie der alten Prioritäten und kosten fast nichts.
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE tasks ADD COLUMN priority text NOT NULL DEFAULT 'NONE'`)
    await queryRunner.query(`
      ALTER TABLE tasks ADD CONSTRAINT ck_tasks_priority
        CHECK (priority IN ('NONE', 'LOW', 'MEDIUM', 'HIGH', 'URGENT'))
    `)
    // Die alten Werte stehen noch in der Sicherung von RemovePriority.
    await queryRunner.query(`
      UPDATE tasks t SET priority = b.priority
        FROM _backup_task_order b WHERE b.task_id = t.id
    `)
  }
}
