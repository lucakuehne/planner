import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Stufe 2, Paket 3: Zeitblöcke.
 *
 * Wann eine Aufgabe bearbeitet wird — im Unterschied zu `latest_end_at`, das
 * sagt, bis wann sie fertig sein muss. Eine Aufgabe darf mehrere haben.
 */
export class TimeBlocks1788510000000 implements MigrationInterface {
  name = 'TimeBlocks1788510000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE time_blocks (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        task_id      uuid NOT NULL,
        starts_at    timestamptz NOT NULL,
        ends_at      timestamptz NOT NULL,
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now(),
        -- Mandantensicher zusammengesetzt: ein Block kann nicht an einer
        -- Aufgabe eines fremden Arbeitsbereichs haengen.
        CONSTRAINT fk_time_blocks_task_id_workspace_id
          FOREIGN KEY (task_id, workspace_id) REFERENCES tasks (id, workspace_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_time_blocks_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        -- Ein Block ohne Dauer waere im Kalender unsichtbar und in der
        -- Auslastung wirkungslos.
        CONSTRAINT ck_time_blocks_order CHECK (ends_at > starts_at)
      )
    `)
    await queryRunner.query(`CREATE INDEX ix_time_blocks_task_id ON time_blocks (task_id)`)
    // Traegt die Fensterabfrage des Kalenders.
    await queryRunner.query(
      `CREATE INDEX ix_time_blocks_window ON time_blocks (workspace_id, starts_at)`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS time_blocks`)
  }
}
