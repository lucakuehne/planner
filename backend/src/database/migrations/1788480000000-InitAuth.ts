import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Grundgeruest: Erweiterungen, Suchkonfiguration, Mandanten und Anmeldung.
 *
 * Die Erweiterungen werden hier und nicht ueber initdb-Skripte angelegt,
 * damit eine frische Datenbank aus Testcontainers ohne zusaetzliche
 * Einrichtung migrierbar ist.
 */
export class InitAuth1788480000000 implements MigrationInterface {
  name = 'InitAuth1788480000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── Erweiterungen ────────────────────────────────────────────────────────
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto`)
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS citext`)
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS btree_gist`)
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS unaccent`)

    // ── Volltextsuche: deutsches Stemming plus Akzentfaltung ─────────────────
    // Eine benannte Konfiguration, weil eine generierte tsvector-Spalte nur
    // IMMUTABLE-Ausdruecke erlaubt und ein unaccent()-Aufruf das allein nicht ist.
    await queryRunner.query(`
      DO $do$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_ts_config WHERE cfgname = 'german_unaccent') THEN
          CREATE TEXT SEARCH CONFIGURATION german_unaccent (COPY = german);
          ALTER TEXT SEARCH CONFIGURATION german_unaccent
            ALTER MAPPING FOR hword, hword_part, word
            WITH unaccent, german_stem;
        END IF;
      END
      $do$;
    `)

    // ── users ───────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE users (
        id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email         citext NOT NULL,
        password_hash text   NOT NULL,
        display_name  text   NOT NULL,
        is_active     boolean NOT NULL DEFAULT true,
        last_login_at timestamptz,
        created_at    timestamptz NOT NULL DEFAULT now(),
        updated_at    timestamptz NOT NULL DEFAULT now(),
        deleted_at    timestamptz,
        CONSTRAINT ck_users_email_shape
          CHECK (position('@' in email) > 1 AND length(email) BETWEEN 3 AND 320),
        CONSTRAINT ck_users_display_name_length
          CHECK (length(btrim(display_name)) BETWEEN 1 AND 200)
      )
    `)
    // Partiell: ein geloeschter Benutzer darf seine Adresse nicht dauerhaft blockieren.
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_users_email ON users (email) WHERE deleted_at IS NULL
    `)

    // ── workspaces ──────────────────────────────────────────────────────────
    // default_project_id bleibt vorerst ohne Fremdschluessel: die Tabelle
    // projects entsteht erst in Stufe 1. Der Verweis wird dort als
    // DEFERRABLE INITIALLY DEFERRED nachgezogen, weil Workspace und
    // Sammelprojekt in derselben Transaktion angelegt werden.
    await queryRunner.query(`
      CREATE TABLE workspaces (
        id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name               text NOT NULL,
        owner_user_id      uuid NOT NULL,
        timezone           text NOT NULL DEFAULT 'Europe/Zurich',
        default_project_id uuid,
        created_at         timestamptz NOT NULL DEFAULT now(),
        updated_at         timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_workspaces_owner_user_id
          FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_workspaces_name_length
          CHECK (length(btrim(name)) BETWEEN 1 AND 200)
      )
    `)
    await queryRunner.query(
      `CREATE INDEX ix_workspaces_owner_user_id ON workspaces (owner_user_id)`,
    )

    // ── workspace_members ───────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE workspace_members (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        user_id      uuid NOT NULL,
        role         text NOT NULL DEFAULT 'OWNER',
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_workspace_members_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_workspace_members_user_id
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_workspace_members_role
          CHECK (role IN ('OWNER', 'MEMBER', 'VIEWER')),
        CONSTRAINT ux_workspace_members_workspace_id_user_id
          UNIQUE (workspace_id, user_id)
      )
    `)
    await queryRunner.query(
      `CREATE INDEX ix_workspace_members_user_id ON workspace_members (user_id)`,
    )

    // ── refresh_tokens ──────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE refresh_tokens (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id     uuid NOT NULL,
        token_hash  text NOT NULL,
        family_id   uuid NOT NULL,
        expires_at  timestamptz NOT NULL,
        consumed_at timestamptz,
        revoked_at  timestamptz,
        user_agent  text,
        created_at  timestamptz NOT NULL DEFAULT now(),
        updated_at  timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_refresh_tokens_user_id
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
      )
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_refresh_tokens_token_hash ON refresh_tokens (token_hash)
    `)
    await queryRunner.query(`
      CREATE INDEX ix_refresh_tokens_family_id ON refresh_tokens (family_id)
    `)
    // Traegt die Aufraeumung abgelaufener Token.
    await queryRunner.query(`
      CREATE INDEX ix_refresh_tokens_expires_at ON refresh_tokens (expires_at)
        WHERE revoked_at IS NULL
    `)

    // ── invitations ─────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE invitations (
        id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        token_hash          text NOT NULL,
        email               citext,
        invited_by_user_id  uuid NOT NULL,
        expires_at          timestamptz NOT NULL,
        redeemed_at         timestamptz,
        redeemed_by_user_id uuid,
        revoked_at          timestamptz,
        created_at          timestamptz NOT NULL DEFAULT now(),
        updated_at          timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_invitations_invited_by_user_id
          FOREIGN KEY (invited_by_user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT fk_invitations_redeemed_by_user_id
          FOREIGN KEY (redeemed_by_user_id) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_invitations_redeemed_consistency
          CHECK ((redeemed_at IS NULL) = (redeemed_by_user_id IS NULL))
      )
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_invitations_token_hash ON invitations (token_hash)
    `)
    // Traegt die Liste offener Einladungen.
    await queryRunner.query(`
      CREATE INDEX ix_invitations_open ON invitations (expires_at)
        WHERE redeemed_at IS NULL AND revoked_at IS NULL
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS invitations`)
    await queryRunner.query(`DROP TABLE IF EXISTS refresh_tokens`)
    await queryRunner.query(`DROP TABLE IF EXISTS workspace_members`)
    await queryRunner.query(`DROP TABLE IF EXISTS workspaces`)
    await queryRunner.query(`DROP TABLE IF EXISTS users`)
    // Suchkonfiguration und Erweiterungen bleiben stehen: sie sind
    // datenbankweit und spaetere Migrationen bauen darauf auf.
  }
}
