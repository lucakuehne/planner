import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Der Objektzustand, gegen den eine Outbox-Zeile ausgewertet wird.
 *
 * Alle Regeln einer Zeile werten gegen **denselben** Zustand aus. Bricht ein
 * Versuch nach der ersten Regel ab, las der Wiederanlauf das Objekt neu —
 * inzwischen von der ersten Regel verändert — und eine beim ersten Mal zu
 * Recht übersprungene Regel lief plötzlich doch. Der Zustand des ersten
 * Versuchs steht deshalb an der Zeile, und jeder weitere Versuch nimmt ihn.
 */
export class OutboxSnapshot1788550000000 implements MigrationInterface {
  name = 'OutboxSnapshot1788550000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE automation_outbox ADD COLUMN entity_snapshot jsonb`)
    await queryRunner.query(`
      ALTER TABLE automation_outbox ADD CONSTRAINT ck_automation_outbox_entity_snapshot
        CHECK (entity_snapshot IS NULL OR jsonb_typeof(entity_snapshot) = 'object')
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE automation_outbox DROP CONSTRAINT IF EXISTS ck_automation_outbox_entity_snapshot`,
    )
    await queryRunner.query(`ALTER TABLE automation_outbox DROP COLUMN IF EXISTS entity_snapshot`)
  }
}
