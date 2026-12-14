import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Bestehendes per Diktat ändern (`docs/spec-diktat-aendern.md`, 13).
 *
 * - **`dictation_entries.op`**: `CREATE` (wie bisher) oder die Änderung
 *   `UPDATE`, `DONE`, `DELETE`. Nur beim Anlegen hat jede festgeschriebene
 *   Zeile eine `entity_id`; ein übersprungenes Serienvorkommen hat keine.
 * - **`dictation_changes`**: Ergebnis und Rückgängig-Angaben einer Änderung.
 *   `undo` (berührte Felder, vorher, nachher, Zusatz je Operation) wird nach
 *   24 Stunden vom stündlichen Aufräumauftrag auf `NULL` gesetzt; die Zeile
 *   bleibt für die Idempotenz des Übernehmens (nur Kennungen und Status).
 *   Nie Diktattext, nie Notiz- oder Beschreibungstext ausser dem angehängten
 *   Teil.
 *
 * Hängt per `ON DELETE CASCADE` an `dictation_entries`, `workspaces` und
 * `users`.
 */
export class DictationChanges1788610000000 implements MigrationInterface {
  name = 'DictationChanges1788610000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE dictation_entries
        ADD COLUMN op text NOT NULL DEFAULT 'CREATE',
        ADD CONSTRAINT ck_dictation_entries_op CHECK (op IN ('CREATE', 'UPDATE', 'DONE', 'DELETE'))
    `)
    // «Wieder auf die Liste» gibt es nur beim Anlegen eines Artikels.
    await queryRunner.query(`
      ALTER TABLE dictation_entries
        DROP CONSTRAINT ck_dictation_entries_relisted,
        ADD CONSTRAINT ck_dictation_entries_relisted
          CHECK (NOT relisted OR (kind = 'ITEM' AND op = 'CREATE'))
    `)
    await queryRunner.query(`
      CREATE TABLE dictation_changes (
        entry_id         uuid PRIMARY KEY,
        workspace_id     uuid NOT NULL,
        user_id          uuid NOT NULL,
        created_at       timestamptz NOT NULL DEFAULT now(),
        entity_kind      text NOT NULL,
        entity_key       text NOT NULL,
        op               text NOT NULL,
        status           text NOT NULL,
        noop             boolean NOT NULL DEFAULT false,
        undo             jsonb,
        undo_expires_at  timestamptz NOT NULL,
        undone_at        timestamptz,
        undo_status      text,
        CONSTRAINT fk_dictation_changes_entry_id
          FOREIGN KEY (entry_id) REFERENCES dictation_entries (entry_id) ON DELETE CASCADE,
        CONSTRAINT fk_dictation_changes_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_dictation_changes_user_id
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_dictation_changes_entity_kind
          CHECK (entity_kind IN ('TASK', 'EVENT', 'ITEM', 'SHIPMENT')),
        CONSTRAINT ck_dictation_changes_entity_key CHECK (length(entity_key) <= 120),
        CONSTRAINT ck_dictation_changes_op CHECK (op IN ('UPDATE', 'DONE', 'DELETE')),
        CONSTRAINT ck_dictation_changes_status CHECK (status IN ('CHANGED', 'DONE', 'DELETED')),
        CONSTRAINT ck_dictation_changes_undo CHECK (undo IS NULL OR jsonb_typeof(undo) = 'object'),
        CONSTRAINT ck_dictation_changes_undo_status CHECK (
          undo_status IS NULL
          OR undo_status IN ('UNDONE', 'ALREADY', 'CONFLICT', 'GONE', 'EXPIRED', 'FAILED')
        )
      )
    `)
    await queryRunner.query(`
      CREATE INDEX ix_dictation_changes_expires
        ON dictation_changes (undo_expires_at) WHERE undo IS NOT NULL
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE dictation_changes`)
    await queryRunner.query(`
      ALTER TABLE dictation_entries
        DROP CONSTRAINT ck_dictation_entries_relisted,
        ADD CONSTRAINT ck_dictation_entries_relisted CHECK (NOT relisted OR kind = 'ITEM')
    `)
    await queryRunner.query(`
      ALTER TABLE dictation_entries DROP CONSTRAINT ck_dictation_entries_op, DROP COLUMN op
    `)
  }
}
