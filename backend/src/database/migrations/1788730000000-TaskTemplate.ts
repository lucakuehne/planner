import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Ablaufvorlagen (`docs/entwurf-mehrteilige-aufgaben.md`, 6.5 und 6.6; Paket P3).
 *
 * **`tasks.template_id`**: die Vorlage, aus der die Elternaufgabe stammt oder
 * als die sie gespeichert wurde. Die Folgeaufgabe einer Wiederholung nimmt ihre
 * Schritte von dort. Eine Vorlage geht weich in den Papierkorb und leert die
 * Spalte dabei selbst; das `SET NULL` ist das Netz fürs harte Löschen.
 *
 * Die Schritte selbst brauchen keine Migration: `template_items` trägt
 * `parent_item_id` und `position` seit der Automatisierung.
 */
export class TaskTemplate1788730000000 implements MigrationInterface {
  name = 'TaskTemplate1788730000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE tasks ADD COLUMN template_id uuid`)
    // Nur die eine Spalte leeren: `workspace_id` ist Pflicht.
    await queryRunner.query(`
      ALTER TABLE tasks ADD CONSTRAINT fk_tasks_template_id_workspace_id
        FOREIGN KEY (template_id, workspace_id) REFERENCES templates (id, workspace_id)
        ON DELETE SET NULL (template_id)
    `)
    await queryRunner.query(`
      CREATE INDEX ix_tasks_template ON tasks (template_id) WHERE template_id IS NOT NULL
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Der ältere Stand kennt nur Vorlagen mit einem Element.
    await queryRunner.query(`DELETE FROM template_items WHERE parent_item_id IS NOT NULL`)
    await queryRunner.query(`DROP INDEX ix_tasks_template`)
    await queryRunner.query(`
      ALTER TABLE tasks
        DROP CONSTRAINT fk_tasks_template_id_workspace_id,
        DROP COLUMN template_id
    `)
  }
}
