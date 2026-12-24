import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Wartezeit und Überbrücken (`docs/entwurf-mehrteilige-aufgaben.md`, 6.1 bis
 * 6.3 und 18; Paket P2).
 *
 * - **`task_dependencies.wait_minutes`**: so lange nach dem Abschluss des
 *   Vorgängers ist die Aufgabe bereit. Die wirksame Zahl, das Längste aus dem
 *   Anteil des Nutzers (`own_wait_minutes`) und den Stützen.
 * - **`task_dependency_bridges`**: worauf eine überbrückte Kante ruht, je
 *   gelöschtem Schritt eine Zeile. Eine Kante besteht, solange `is_own` gilt
 *   oder eine Stütze da ist. `via_task_id` leer: endgültig gelöscht, die
 *   Überbrückung bleibt für immer.
 * - **`tasks.ready_at`**: gepflegtes Ende der Wartezeit (nie
 *   `earliest_start_at`, das plant der Mensch). `ready_notice`: Die Meldung
 *   «ist bereit» steht noch aus.
 * - **`user_settings.step_ready_enabled`**: diese Meldung, standardmässig ein.
 * - **`automation_run_changes.completed_before`**: der Abschluss, den ein
 *   Statuswechsel einer Regel gelöscht hat. Ohne ihn begänne die Wartezeit
 *   danach beim Rückgängigmachen von vorn.
 *
 * Keine Datenübernahme: Alle bestehenden Kanten sind eigene, ohne Wartezeit.
 */
export class DependencyWait1788720000000 implements MigrationInterface {
  name = 'DependencyWait1788720000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE task_dependencies
        ADD COLUMN wait_minutes integer,
        ADD COLUMN is_own boolean NOT NULL DEFAULT true,
        ADD COLUMN own_wait_minutes integer,
        ADD CONSTRAINT ck_task_dependencies_wait_minutes
          CHECK (wait_minutes BETWEEN 1 AND 10080),
        ADD CONSTRAINT ck_task_dependencies_own_wait_minutes
          CHECK (own_wait_minutes BETWEEN 1 AND 10080)
    `)
    await queryRunner.query(`
      CREATE TABLE task_dependency_bridges (
        id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id   uuid NOT NULL,
        dependency_id  uuid NOT NULL,
        via_task_id    uuid,
        wait_minutes   integer,
        CONSTRAINT ux_task_dependency_bridges UNIQUE (dependency_id, via_task_id),
        CONSTRAINT fk_task_dependency_bridges_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_task_dependency_bridges_dependency_id
          FOREIGN KEY (dependency_id) REFERENCES task_dependencies (id) ON DELETE CASCADE,
        CONSTRAINT fk_task_dependency_bridges_via_task_id
          FOREIGN KEY (via_task_id) REFERENCES tasks (id) ON DELETE SET NULL,
        CONSTRAINT ck_task_dependency_bridges_wait_minutes
          CHECK (wait_minutes BETWEEN 1 AND 10080)
      )
    `)
    await queryRunner.query(`
      CREATE INDEX ix_task_dependency_bridges_via ON task_dependency_bridges (via_task_id)
    `)
    await queryRunner.query(`
      ALTER TABLE tasks
        ADD COLUMN ready_at timestamptz,
        ADD COLUMN ready_notice boolean NOT NULL DEFAULT false
    `)
    await queryRunner.query(`
      CREATE INDEX ix_tasks_ready_notice ON tasks (ready_at) WHERE ready_notice
    `)
    await queryRunner.query(`
      ALTER TABLE user_settings ADD COLUMN step_ready_enabled boolean NOT NULL DEFAULT true
    `)
    await queryRunner.query(`
      ALTER TABLE automation_run_changes ADD COLUMN completed_before timestamptz
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Ohne Stützen wären überbrückte Kanten für immer eigene: erst sie weg.
    await queryRunner.query(`DELETE FROM task_dependencies WHERE NOT is_own`)
    await queryRunner.query(`DROP TABLE task_dependency_bridges`)
    await queryRunner.query(`DROP INDEX ix_tasks_ready_notice`)
    await queryRunner.query(`ALTER TABLE tasks DROP COLUMN ready_notice, DROP COLUMN ready_at`)
    await queryRunner.query(`
      ALTER TABLE task_dependencies
        DROP CONSTRAINT ck_task_dependencies_own_wait_minutes,
        DROP CONSTRAINT ck_task_dependencies_wait_minutes,
        DROP COLUMN own_wait_minutes,
        DROP COLUMN is_own,
        DROP COLUMN wait_minutes
    `)
    await queryRunner.query(`ALTER TABLE user_settings DROP COLUMN step_ready_enabled`)
    await queryRunner.query(`ALTER TABLE automation_run_changes DROP COLUMN completed_before`)
  }
}
