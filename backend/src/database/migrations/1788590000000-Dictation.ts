import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Diktat-Erfassung, Stufe 1: Protokoll, abholbares Ergebnis, Idempotenz.
 *
 * - **`dictation_runs`**: ein Aufruf von Claude pro `parse_id`. Trägt nur, was
 *   Tageslimit, Kosten und eine Wiederholung derselben `parse_id` brauchen:
 *   Ausgang, gemeldeten Fehlercode, Modell, `stop_reason`, Token-Zahlen und
 *   die Request-ID von Anthropic.
 * - **`dictation_results`**: das Ergebnis eines Laufs (Karten mit Entwurf und
 *   ursprünglichem Modelleintrag), 24 Stunden abholbar, danach räumt der
 *   stündliche Auftrag auf. Der Satzteil einer Karte ist auf 60 Zeichen
 *   gekürzt.
 * - **`dictation_entries`**: welche Karte (`entry_id`) welchen Eintrag angelegt
 *   hat. Nur Kennungen, kein Inhalt; wird nie aufgeräumt. Die Zeile entsteht
 *   als Erstes in der Transaktion des Eintrags und bekommt `entity_id` erst am
 *   Ende. Eine gescheiterte Transaktion rollt sie mit zurück, also hat jede
 *   festgeschriebene Zeile eine `entity_id`.
 *
 * **Nie gespeichert: der Diktattext.** Er bleibt auf dem Gerät; auch das
 * Protokoll und die Ergebnisse tragen ihn nicht (nur gekürzte Satzteile in
 * den Karten).
 *
 * Alle drei Tabellen hängen per `ON DELETE CASCADE` an `workspaces` und
 * `users`; `TRUNCATE users, workspaces CASCADE` leert sie mit.
 */
export class Dictation1788590000000 implements MigrationInterface {
  name = 'Dictation1788590000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── dictation_runs ──────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE dictation_runs (
        id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        parse_id      uuid NOT NULL,
        workspace_id  uuid NOT NULL,
        user_id       uuid NOT NULL,
        created_at    timestamptz NOT NULL DEFAULT now(),
        finished_at   timestamptz,
        outcome       text NOT NULL DEFAULT 'PENDING',
        error_code    text,
        model         text NOT NULL,
        stop_reason   text,
        input_tokens  integer,
        output_tokens integer,
        request_id    text,
        CONSTRAINT ux_dictation_runs_parse_id UNIQUE (parse_id),
        CONSTRAINT fk_dictation_runs_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_dictation_runs_user_id
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_dictation_runs_outcome CHECK (outcome IN
          ('PENDING', 'OK', 'REFUSED', 'UNPARSABLE', 'MAX_TOKENS', 'TIMEOUT', 'NOT_SENT', 'ERROR')),
        CONSTRAINT ck_dictation_runs_finished CHECK ((outcome = 'PENDING') = (finished_at IS NULL)),
        CONSTRAINT ck_dictation_runs_error_code
          CHECK (error_code IS NULL OR error_code LIKE 'DICTATION\\_%'),
        CONSTRAINT ck_dictation_runs_tokens CHECK (
          (input_tokens IS NULL OR input_tokens >= 0) AND (output_tokens IS NULL OR output_tokens >= 0)),
        CONSTRAINT ck_dictation_runs_lengths CHECK (
          length(model) <= 100 AND length(coalesce(stop_reason, '')) <= 100
          AND length(coalesce(request_id, '')) <= 200)
      )
    `)
    // Tageslimit: Zeilen seit Mitternacht Zürich.
    await queryRunner.query(
      `CREATE INDEX ix_dictation_runs_created_at ON dictation_runs (created_at)`,
    )

    // ── dictation_results ───────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE dictation_results (
        parse_id      uuid PRIMARY KEY,
        workspace_id  uuid NOT NULL,
        user_id       uuid NOT NULL,
        created_at    timestamptz NOT NULL DEFAULT now(),
        expires_at    timestamptz NOT NULL,
        payload       jsonb NOT NULL,
        CONSTRAINT fk_dictation_results_parse_id
          FOREIGN KEY (parse_id) REFERENCES dictation_runs (parse_id) ON DELETE CASCADE,
        CONSTRAINT fk_dictation_results_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_dictation_results_user_id
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_dictation_results_expires_at CHECK (expires_at > created_at),
        CONSTRAINT ck_dictation_results_payload CHECK (jsonb_typeof(payload) = 'object')
      )
    `)
    await queryRunner.query(
      `CREATE INDEX ix_dictation_results_expires_at ON dictation_results (expires_at)`,
    )

    // ── dictation_entries ───────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE dictation_entries (
        entry_id          uuid PRIMARY KEY,
        dictation_id      uuid NOT NULL,
        workspace_id      uuid NOT NULL,
        user_id           uuid NOT NULL,
        created_at        timestamptz NOT NULL DEFAULT now(),
        kind              text NOT NULL,
        entity_id         uuid,
        relisted          boolean NOT NULL DEFAULT false,
        created_shop_ids  uuid[] NOT NULL DEFAULT '{}',
        CONSTRAINT fk_dictation_entries_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_dictation_entries_user_id
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_dictation_entries_kind CHECK (kind IN ('TASK', 'EVENT', 'ITEM', 'SHIPMENT')),
        CONSTRAINT ck_dictation_entries_relisted CHECK (NOT relisted OR kind = 'ITEM')
      )
    `)
    await queryRunner.query(
      `CREATE INDEX ix_dictation_entries_workspace_id ON dictation_entries (workspace_id, created_at)`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE dictation_entries`)
    await queryRunner.query(`DROP TABLE dictation_results`)
    await queryRunner.query(`DROP TABLE dictation_runs`)
  }
}
