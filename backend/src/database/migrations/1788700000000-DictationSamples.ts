import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Diktate zum Verbessern aufbewahren (`docs/entwurf-mehrteilige-aufgaben.md`,
 * 9 und 14; Paket P0).
 *
 * Hebt den bisherigen Grundsatz «nie Diktattext auf dem Server» auf (Entscheid
 * des Nutzers vom 24.12.2026).
 *
 * - **`dictation_samples`**: je Lauf höchstens eine Probe, geschrieben am Ende
 *   des Durchgangs: Volltext, Antwort der KI, was daraus wurde. Gehört genau
 *   einer Person; gelöscht wird nach der Frist der Person
 *   (`user_settings.dictation_sample_days`), ausser mit `keep` oder `eval_case`.
 * - **`dictation_runs`** bleibt ohne Inhalt und bekommt nur Prüfsummen von
 *   Anleitung und Schema zur Zeit des Aufrufs (eine Probe entsteht oft später,
 *   vielleicht nach einem Update) und `sampled_at`: Eine Wiederholung legt die
 *   Probe nicht nochmals an, auch nicht, wenn sie inzwischen gelöscht wurde.
 * - **`user_settings`**: Schalter, **standardmässig ein**, auch für bestehende
 *   Personen (Vorgabe der Spalte), und Frist in Tagen.
 *
 * Hängt per `ON DELETE CASCADE` an Lauf, Mandant und Person.
 */
export class DictationSamples1788700000000 implements MigrationInterface {
  name = 'DictationSamples1788700000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE user_settings
        ADD COLUMN dictation_samples_enabled boolean NOT NULL DEFAULT true,
        ADD COLUMN dictation_sample_days integer NOT NULL DEFAULT 90,
        ADD CONSTRAINT ck_user_settings_dictation_sample_days
          CHECK (dictation_sample_days IN (30, 90, 365))
    `)
    await queryRunner.query(`
      ALTER TABLE dictation_runs
        ADD COLUMN prompt_hash text,
        ADD COLUMN schema_hash text,
        ADD COLUMN sampled_at timestamptz
    `)
    await queryRunner.query(`
      CREATE TABLE dictation_samples (
        id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id  uuid NOT NULL,
        user_id       uuid NOT NULL,
        created_at    timestamptz NOT NULL DEFAULT now(),
        dictation_id  uuid NOT NULL,
        parse_id      uuid NOT NULL,
        text          text NOT NULL,
        reference_at  timestamptz NOT NULL,
        time_zone     text NOT NULL,
        model         text NOT NULL,
        prompt_hash   text,
        schema_hash   text,
        model_output  jsonb NOT NULL,
        outcome       jsonb NOT NULL,
        source        text NOT NULL,
        note          text,
        answer        boolean NOT NULL DEFAULT false,
        keep          boolean NOT NULL DEFAULT false,
        eval_case     boolean NOT NULL DEFAULT false,
        CONSTRAINT ux_dictation_samples_parse_id UNIQUE (parse_id),
        CONSTRAINT fk_dictation_samples_parse_id
          FOREIGN KEY (parse_id) REFERENCES dictation_runs (parse_id) ON DELETE CASCADE,
        CONSTRAINT fk_dictation_samples_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_dictation_samples_user_id
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_dictation_samples_source CHECK (source IN ('setting', 'manual')),
        CONSTRAINT ck_dictation_samples_json CHECK (
          jsonb_typeof(model_output) = 'array' AND jsonb_typeof(outcome) = 'array'),
        CONSTRAINT ck_dictation_samples_lengths CHECK (
          length(text) <= 4000 AND length(coalesce(note, '')) <= 500),
        CONSTRAINT ck_dictation_samples_eval_case CHECK (NOT (eval_case AND answer))
      )
    `)
    await queryRunner.query(`
      CREATE INDEX ix_dictation_samples_owner
        ON dictation_samples (workspace_id, user_id, created_at)
    `)
    await queryRunner.query(`
      CREATE INDEX ix_dictation_samples_expiry ON dictation_samples (created_at) WHERE NOT keep
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE dictation_samples`)
    await queryRunner.query(`
      ALTER TABLE dictation_runs
        DROP COLUMN sampled_at, DROP COLUMN schema_hash, DROP COLUMN prompt_hash
    `)
    await queryRunner.query(`
      ALTER TABLE user_settings
        DROP CONSTRAINT ck_user_settings_dictation_sample_days,
        DROP COLUMN dictation_sample_days,
        DROP COLUMN dictation_samples_enabled
    `)
  }
}
