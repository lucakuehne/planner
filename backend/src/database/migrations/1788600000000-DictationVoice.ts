import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Diktat mit Mikrofon (Deepgram; `docs/spec-diktat-stimme.md`, 4.4).
 *
 * **`dictation_voice_sessions`**: eine Zeile pro ausgegebenem Token. Jede
 * Token-Ausgabe reserviert die erlaubte Dauer der Aufnahme; nach dem Ende
 * meldet das Gerät die tatsächliche Tondauer, und die erste Meldung ersetzt
 * die Reservierung. Das Tageskontingent zählt
 * `SUM(COALESCE(reported_seconds, reserved_seconds))` über den Zürcher Tag.
 * Vergessene und abgebrochene Aufnahmen zählen so mit der vollen Dauer.
 *
 * Kein Ton, kein Text, kein Token, keine Stichwörter. Kein Aufräumen (wie
 * `dictation_runs`): eine winzige Zeile pro Aufnahme.
 *
 * Hängt per `ON DELETE CASCADE` an `workspaces` und `users`.
 */
export class DictationVoice1788600000000 implements MigrationInterface {
  name = 'DictationVoice1788600000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE dictation_voice_sessions (
        id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id     uuid NOT NULL,
        user_id          uuid NOT NULL,
        created_at       timestamptz NOT NULL DEFAULT now(),
        reserved_seconds integer NOT NULL,
        reported_seconds integer,
        reported_at      timestamptz,
        CONSTRAINT fk_dictation_voice_sessions_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_dictation_voice_sessions_user_id
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_dictation_voice_sessions_reserved CHECK (reserved_seconds BETWEEN 1 AND 3600),
        CONSTRAINT ck_dictation_voice_sessions_reported
          CHECK (reported_seconds IS NULL OR reported_seconds BETWEEN 0 AND 3630),
        CONSTRAINT ck_dictation_voice_sessions_report_pair
          CHECK ((reported_seconds IS NULL) = (reported_at IS NULL))
      )
    `)
    await queryRunner.query(
      `CREATE INDEX ix_dictation_voice_sessions_created_at ON dictation_voice_sessions (created_at)`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE dictation_voice_sessions`)
  }
}
