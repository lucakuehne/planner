import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Stufe 5: Benachrichtigungszentrum, Erinnerungen, Morgen-Briefing.
 *
 * - `notifications` — was eine Person in der Anwendung zu sehen bekommt.
 *   `dedupe_key` macht jede Benachrichtigung **einmalig**: dieselbe
 *   Erinnerung zum selben Zeitpunkt, dasselbe Briefing am selben Tag, derselbe
 *   Regel-Hinweis entsteht höchstens einmal, auch wenn der Sucher jede Minute
 *   nachsieht oder ein Auftrag wiederholt wird.
 * - `reminders` — Vorlaufzeiten eines Termins **oder** einer Serie. Echte
 *   Fremdschlüssel mit `CASCADE`: wird der Termin endgültig gelöscht oder eine
 *   Ausweichzeile am Serienschnitt entfernt, gehen seine Erinnerungen mit.
 *   Die Erinnerung einer Aufgabe ist ein Feld an der Aufgabe (seit Stufe 1).
 * - `user_settings.briefing_enabled` — das Briefing ist standardmässig aus.
 */
export class Notifications1788560000000 implements MigrationInterface {
  name = 'Notifications1788560000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE notifications (
        id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id          uuid NOT NULL,
        -- Der Arbeitsbereich, aus dem die Benachrichtigung stammt.
        workspace_id     uuid NOT NULL,
        kind             text NOT NULL,
        title            text NOT NULL,
        body             text,
        link_entity_type text,
        -- Text, nicht uuid: bei einer Serieninstanz der Instanzschlüssel.
        link_entity_id   text,
        briefing         jsonb,
        dedupe_key       text NOT NULL,
        read_at          timestamptz,
        created_at       timestamptz NOT NULL DEFAULT now(),

        CONSTRAINT ux_notifications_user_id_dedupe_key UNIQUE (user_id, dedupe_key),
        CONSTRAINT fk_notifications_user_id
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT fk_notifications_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT ck_notifications_kind CHECK (kind IN ('REMINDER', 'BRIEFING', 'RULE_NOTICE')),
        CONSTRAINT ck_notifications_title CHECK (length(btrim(title)) BETWEEN 1 AND 300),
        CONSTRAINT ck_notifications_link
          CHECK ((link_entity_type IS NULL) = (link_entity_id IS NULL)),
        CONSTRAINT ck_notifications_link_type
          CHECK (link_entity_type IS NULL OR link_entity_type IN ('TASK', 'EVENT')),
        CONSTRAINT ck_notifications_briefing
          CHECK (briefing IS NULL OR (kind = 'BRIEFING' AND jsonb_typeof(briefing) = 'object'))
      )
    `)
    await queryRunner.query(`
      CREATE INDEX ix_notifications_list ON notifications (user_id, created_at DESC, id DESC)
    `)
    await queryRunner.query(`
      CREATE INDEX ix_notifications_unread ON notifications (user_id) WHERE read_at IS NULL
    `)

    await queryRunner.query(`
      CREATE TABLE reminders (
        id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id   uuid NOT NULL,
        event_id       uuid,
        series_id      uuid,
        offset_minutes integer NOT NULL,
        created_at     timestamptz NOT NULL DEFAULT now(),

        CONSTRAINT fk_reminders_event_id_workspace_id
          FOREIGN KEY (event_id, workspace_id) REFERENCES events (id, workspace_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_reminders_series_id_workspace_id
          FOREIGN KEY (series_id, workspace_id) REFERENCES recurrence_series (id, workspace_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_reminders_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT ck_reminders_target CHECK (num_nonnulls(event_id, series_id) = 1),
        CONSTRAINT ck_reminders_offset CHECK (offset_minutes BETWEEN 0 AND 43200)
      )
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_reminders_event ON reminders (event_id, offset_minutes)
        WHERE event_id IS NOT NULL
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_reminders_series ON reminders (series_id, offset_minutes)
        WHERE series_id IS NOT NULL
    `)

    await queryRunner.query(
      `ALTER TABLE user_settings ADD COLUMN briefing_enabled boolean NOT NULL DEFAULT false`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE user_settings DROP COLUMN IF EXISTS briefing_enabled`)
    await queryRunner.query(`DROP TABLE IF EXISTS reminders`)
    await queryRunner.query(`DROP TABLE IF EXISTS notifications`)
  }
}
