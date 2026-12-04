import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Stufe 2, Paket 2: die Kapazitätsprofile.
 *
 * Eine Tabelle für beide Fälle — die Tagesobergrenze insgesamt und das
 * optionale Budget eines Projekts. Getrennte Tabellen hätten dieselbe
 * Rechnung zweimal gebraucht, und `computeDayLoad` in `@planner/shared` nimmt
 * ohnehin beides in derselben Form entgegen.
 */
export class Capacity1788500000000 implements MigrationInterface {
  name = 'Capacity1788500000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── capacity_profiles ───────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE capacity_profiles (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        scope        text NOT NULL,
        project_id   uuid,
        valid_from   date NOT NULL,
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_capacity_profiles_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        -- Mandantensicher zusammengesetzt: ein Budget kann nicht auf ein
        -- Projekt eines fremden Arbeitsbereichs zeigen.
        CONSTRAINT fk_capacity_profiles_project_id_workspace_id
          FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id)
          ON DELETE CASCADE,
        CONSTRAINT ck_capacity_profiles_scope CHECK (scope IN ('GLOBAL', 'PROJECT')),
        -- Der Geltungsbereich und die Projekt-Id müssen zueinander passen.
        CONSTRAINT ck_capacity_profiles_project_id
          CHECK ((scope = 'GLOBAL' AND project_id IS NULL)
                 OR (scope = 'PROJECT' AND project_id IS NOT NULL)),
        CONSTRAINT ux_capacity_profiles_workspace_id_id UNIQUE (workspace_id, id)
      )
    `)

    // Je Arbeitsbereich und Stichtag genau ein globales Profil …
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_capacity_profiles_global
        ON capacity_profiles (workspace_id, valid_from)
        WHERE scope = 'GLOBAL'
    `)
    // … und je Projekt und Stichtag genau ein Budget.
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_capacity_profiles_project
        ON capacity_profiles (project_id, valid_from)
        WHERE scope = 'PROJECT'
    `)

    // ── capacity_slots ──────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE capacity_slots (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        profile_id   uuid NOT NULL,
        weekday      smallint NOT NULL,
        minutes      integer NOT NULL,
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_capacity_slots_profile_id
          FOREIGN KEY (profile_id) REFERENCES capacity_profiles (id) ON DELETE CASCADE,
        CONSTRAINT fk_capacity_slots_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        -- ISO-Wochentag: 1 = Montag … 7 = Sonntag.
        CONSTRAINT ck_capacity_slots_weekday CHECK (weekday BETWEEN 1 AND 7),
        -- Mehr als ein Tag lässt sich an einem Tag nicht einplanen.
        CONSTRAINT ck_capacity_slots_minutes CHECK (minutes BETWEEN 0 AND 1440),
        CONSTRAINT ux_capacity_slots_profile_weekday UNIQUE (profile_id, weekday)
      )
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS capacity_slots`)
    await queryRunner.query(`DROP TABLE IF EXISTS capacity_profiles`)
  }
}
