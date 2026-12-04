import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Stufe 3: Wiederholungen.
 *
 * **Instanzen werden nicht materialisiert.** Eine Serie ist eine Regel plus
 * ein Prototyp; die einzelnen Vorkommen entstehen erst beim Lesen eines
 * Zeitfensters. Eine Zeile in `events` gibt es nur dort, wo ein Vorkommen
 * **abweicht** — verschoben, geändert oder gestrichen. Eine wöchentliche Serie
 * ohne Ende hätte sonst unendlich viele Zeilen.
 *
 * Das **Ende** einer Serie steht ausschliesslich in `ends_at`, nie als `COUNT`
 * oder `UNTIL` im Regeltext. Zwei Wahrheiten über dasselbe wären die Quelle
 * der klassischen Serienfehler: ein „ab hier"-Schnitt müsste `COUNT`
 * zurückrechnen und `UNTIL` neu schreiben, und der gespeicherte Regeltext sähe
 * nach jeder Bearbeitung anders aus als das, was der Benutzer eingegeben hat.
 * Ein CHECK erzwingt es.
 */
export class Recurrence1788520000000 implements MigrationInterface {
  name = 'Recurrence1788520000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE recurrence_series (
        id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id           uuid NOT NULL,
        -- Echte Spalte und nicht nur ein Feld im Prototyp: Mandantenklausel,
        -- Projektfilter und Freigabepruefung brauchen sie in der
        -- WHERE-Klausel, ohne jsonb auszupacken.
        project_id             uuid NOT NULL,
        entity_type            text NOT NULL,
        mode                   text NOT NULL,
        -- Ohne COUNT und ohne UNTIL, siehe Kopf.
        rrule                  text,
        after_completion_count integer,
        after_completion_unit  text,
        -- Die PHASE der Regel: Uhrzeit und Bezugspunkt, von dem INTERVAL zaehlt.
        anchor_start_at        timestamptz NOT NULL,
        anchor_end_at          timestamptz NOT NULL,
        anchor_timezone        text NOT NULL,
        -- EXKLUSIVE Obergrenze. Einzige Wahrheit ueber das Serienende.
        ends_at                timestamptz,
        prototype              jsonb NOT NULL,
        split_from_series_id   uuid,
        created_at             timestamptz NOT NULL DEFAULT now(),
        updated_at             timestamptz NOT NULL DEFAULT now(),

        CONSTRAINT ux_recurrence_series_workspace_id_id UNIQUE (workspace_id, id),
        CONSTRAINT fk_recurrence_series_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_recurrence_series_project_id_workspace_id
          FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id)
          ON DELETE RESTRICT,
        -- Einspaltig: ein zusammengesetztes ON DELETE SET NULL wuerde
        -- workspace_id mitnullen und an dessen NOT NULL scheitern - erst im
        -- Betrieb und dann unerklaerlich.
        CONSTRAINT fk_recurrence_series_split_from_series_id
          FOREIGN KEY (split_from_series_id) REFERENCES recurrence_series (id)
          ON DELETE SET NULL,

        CONSTRAINT ck_recurrence_series_entity_type
          CHECK (entity_type IN ('TASK', 'EVENT')),
        CONSTRAINT ck_recurrence_series_mode
          CHECK (mode IN ('RRULE', 'AFTER_COMPLETION')),
        -- In Stufe 3 wiederholen sich Aufgaben ausschliesslich nach Erledigung.
        -- Ein fester Rhythmus fuer Aufgaben braeuchte einen eigenen Lesepfad
        -- fuer virtuelle Aufgaben-Instanzen (Liste, Board, Gantt,
        -- Faelligkeits-Chips) und ist ausdruecklich vertagt. Der CHECK haelt
        -- fest, dass es sie noch nicht gibt, statt Zeilen zuzulassen, die
        -- niemand lesen kann.
        CONSTRAINT ck_recurrence_series_task_mode
          CHECK (entity_type <> 'TASK' OR mode = 'AFTER_COMPLETION'),
        CONSTRAINT ck_recurrence_series_mode_fields CHECK (
          (mode = 'RRULE' AND rrule IS NOT NULL
             AND after_completion_count IS NULL AND after_completion_unit IS NULL)
          OR
          (mode = 'AFTER_COMPLETION' AND rrule IS NULL
             AND after_completion_count IS NOT NULL AND after_completion_unit IS NOT NULL)
        ),
        CONSTRAINT ck_recurrence_series_after_completion_unit
          CHECK (after_completion_unit IS NULL
                 OR after_completion_unit IN ('DAY', 'WEEK', 'MONTH', 'YEAR')),
        CONSTRAINT ck_recurrence_series_after_completion_count
          CHECK (after_completion_count IS NULL
                 OR after_completion_count BETWEEN 1 AND 365),
        CONSTRAINT ck_recurrence_series_rrule_no_end
          CHECK (rrule IS NULL OR rrule !~* '(COUNT|UNTIL)='),
        CONSTRAINT ck_recurrence_series_anchor_order
          CHECK (anchor_end_at >= anchor_start_at),
        CONSTRAINT ck_recurrence_series_ends_after_anchor
          CHECK (ends_at IS NULL OR ends_at > anchor_start_at),
        CONSTRAINT ck_recurrence_series_no_self_split
          CHECK (split_from_series_id IS NULL OR split_from_series_id <> id)
      )
    `)
    await queryRunner.query(
      `CREATE INDEX ix_recurrence_series_window ON recurrence_series (workspace_id, anchor_start_at)`,
    )
    await queryRunner.query(
      `CREATE INDEX ix_recurrence_series_project ON recurrence_series (project_id)`,
    )

    await queryRunner.query(`
      CREATE TABLE recurrence_exceptions (
        id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id       uuid NOT NULL,
        series_id          uuid NOT NULL,
        -- Die URSPRUENGLICHE Startzeit aus der Regel - der Schluessel der
        -- Instanz, nicht ihre neue Zeit. Sonst waere nach dem Verschieben
        -- nicht mehr feststellbar, welches Vorkommen ersetzt wurde, und die
        -- Regel braechte es ein zweites Mal hervor.
        occurrence_start   timestamptz NOT NULL,
        kind               text NOT NULL,
        override_entity_id uuid,
        created_at         timestamptz NOT NULL DEFAULT now(),
        updated_at         timestamptz NOT NULL DEFAULT now(),

        CONSTRAINT fk_recurrence_exceptions_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_recurrence_exceptions_series_id_workspace_id
          FOREIGN KEY (series_id, workspace_id)
          REFERENCES recurrence_series (id, workspace_id) ON DELETE CASCADE,
        CONSTRAINT ck_recurrence_exceptions_kind
          CHECK (kind IN ('SKIPPED', 'OVERRIDDEN')),
        -- Eine Ueberschreibung ohne Zeile waere unsichtbar, eine Streichung
        -- mit Zeile widerspruechlich.
        CONSTRAINT ck_recurrence_exceptions_override
          CHECK ((kind = 'OVERRIDDEN') = (override_entity_id IS NOT NULL))
      )
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_recurrence_exceptions_series_occurrence
        ON recurrence_exceptions (series_id, occurrence_start)
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_recurrence_exceptions_override_entity_id
        ON recurrence_exceptions (override_entity_id) WHERE override_entity_id IS NOT NULL
    `)

    // ── Die Ausweichzeilen ───────────────────────────────────────────────────
    await queryRunner.query(`ALTER TABLE events ADD COLUMN series_id uuid`)
    await queryRunner.query(`ALTER TABLE events ADD COLUMN series_occurrence_start timestamptz`)
    await queryRunner.query(`
      ALTER TABLE events ADD CONSTRAINT fk_events_series_id_workspace_id
        FOREIGN KEY (series_id, workspace_id)
        REFERENCES recurrence_series (id, workspace_id) ON DELETE RESTRICT
    `)
    await queryRunner.query(`
      ALTER TABLE events ADD CONSTRAINT ck_events_series_pair
        CHECK ((series_id IS NULL) = (series_occurrence_start IS NULL))
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_events_series_occurrence
        ON events (series_id, series_occurrence_start)
        WHERE series_id IS NOT NULL AND deleted_at IS NULL
    `)

    await queryRunner.query(`ALTER TABLE tasks ADD COLUMN series_id uuid`)
    await queryRunner.query(`ALTER TABLE tasks ADD COLUMN series_occurrence_start timestamptz`)
    await queryRunner.query(`
      ALTER TABLE tasks ADD CONSTRAINT fk_tasks_series_id_workspace_id
        FOREIGN KEY (series_id, workspace_id)
        REFERENCES recurrence_series (id, workspace_id) ON DELETE RESTRICT
    `)
    await queryRunner.query(`
      ALTER TABLE tasks ADD CONSTRAINT ck_tasks_series_pair
        CHECK ((series_id IS NULL) = (series_occurrence_start IS NULL))
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_tasks_series_occurrence
        ON tasks (series_id, series_occurrence_start)
        WHERE series_id IS NOT NULL AND deleted_at IS NULL
    `)
    // Der Doppelschuss-Schutz fuer „X nach Erledigung": je Serie hoechstens
    // EINE offene Instanz. Ein Index auf (series_id, occurrence_start) genuegt
    // dafuer NICHT - zweimaliges Abhaken erzeugt zwei verschiedene Schluessel
    // und damit zwei Nachfolger.
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_tasks_open_series_instance ON tasks (series_id)
        WHERE series_id IS NOT NULL AND completed_at IS NULL AND deleted_at IS NULL
    `)

    // ── Der exklusive Bogen an den Zeitbloecken ──────────────────────────────
    // Aus Stufe 2 hierher verschoben: ein Zeitblock haengt entweder an einer
    // Aufgabe oder an einer Serieninstanz. Das Ziehen einer noch nicht
    // materialisierten Instanz in den Kalender darf KEINE Materialisierung
    // ausloesen - sonst erzeugt jedes Drag&Drop eine Ausnahmezeile, und ein
    // spaeterer „ab hier"-Schnitt reisst die Instanz aus der Serie.
    await queryRunner.query(`ALTER TABLE time_blocks ALTER COLUMN task_id DROP NOT NULL`)
    await queryRunner.query(`ALTER TABLE time_blocks ADD COLUMN series_id uuid`)
    await queryRunner.query(
      `ALTER TABLE time_blocks ADD COLUMN series_occurrence_start timestamptz`,
    )
    await queryRunner.query(`
      ALTER TABLE time_blocks ADD CONSTRAINT fk_time_blocks_series_id_workspace_id
        FOREIGN KEY (series_id, workspace_id)
        REFERENCES recurrence_series (id, workspace_id) ON DELETE CASCADE
    `)
    await queryRunner.query(`
      ALTER TABLE time_blocks ADD CONSTRAINT ck_time_blocks_arc CHECK (
        (task_id IS NOT NULL AND series_id IS NULL AND series_occurrence_start IS NULL)
        OR (task_id IS NULL AND series_id IS NOT NULL AND series_occurrence_start IS NOT NULL)
      )
    `)
    await queryRunner.query(
      `CREATE INDEX ix_time_blocks_series ON time_blocks (series_id, series_occurrence_start)`,
    )

    // ── Der Verlauf kennt jetzt auch Serien ──────────────────────────────────
    await queryRunner.query(`ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_entity_type`)
    await queryRunner.query(`
      ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_entity_type
        CHECK (entity_type IN ('TASK', 'EVENT', 'PROJECT', 'COMMENT', 'EVENT_SERIES'))
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_entity_type`)
    await queryRunner.query(`
      ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_entity_type
        CHECK (entity_type IN ('TASK', 'EVENT', 'PROJECT', 'COMMENT'))
    `)

    await queryRunner.query(`DROP INDEX IF EXISTS ix_time_blocks_series`)
    await queryRunner.query(`ALTER TABLE time_blocks DROP CONSTRAINT ck_time_blocks_arc`)
    await queryRunner.query(
      `ALTER TABLE time_blocks DROP CONSTRAINT fk_time_blocks_series_id_workspace_id`,
    )
    await queryRunner.query(`DELETE FROM time_blocks WHERE task_id IS NULL`)
    await queryRunner.query(`ALTER TABLE time_blocks DROP COLUMN series_occurrence_start`)
    await queryRunner.query(`ALTER TABLE time_blocks DROP COLUMN series_id`)
    await queryRunner.query(`ALTER TABLE time_blocks ALTER COLUMN task_id SET NOT NULL`)

    await queryRunner.query(`DROP INDEX IF EXISTS ux_tasks_open_series_instance`)
    await queryRunner.query(`DROP INDEX IF EXISTS ux_tasks_series_occurrence`)
    await queryRunner.query(`ALTER TABLE tasks DROP CONSTRAINT ck_tasks_series_pair`)
    await queryRunner.query(`ALTER TABLE tasks DROP CONSTRAINT fk_tasks_series_id_workspace_id`)
    await queryRunner.query(`ALTER TABLE tasks DROP COLUMN series_occurrence_start`)
    await queryRunner.query(`ALTER TABLE tasks DROP COLUMN series_id`)

    await queryRunner.query(`DROP INDEX IF EXISTS ux_events_series_occurrence`)
    await queryRunner.query(`ALTER TABLE events DROP CONSTRAINT ck_events_series_pair`)
    await queryRunner.query(`ALTER TABLE events DROP CONSTRAINT fk_events_series_id_workspace_id`)
    await queryRunner.query(`ALTER TABLE events DROP COLUMN series_occurrence_start`)
    await queryRunner.query(`ALTER TABLE events DROP COLUMN series_id`)

    await queryRunner.query(`DROP TABLE IF EXISTS recurrence_exceptions`)
    await queryRunner.query(`DROP TABLE IF EXISTS recurrence_series`)
  }
}
