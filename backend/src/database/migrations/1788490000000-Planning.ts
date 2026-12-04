import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Stufe 1: Projekte, Status-Sets, Tags, Aufgaben, Termine, Kommentare,
 * Aktivitätslog, Volltextsuche und Papierkorb.
 *
 * ── Abweichung vom Plan: Volltextsuche ──────────────────────────────────────
 * Der Plan sah eine Tabelle `search_documents` vor, die Titel, Text und die
 * aggregierten Kommentare eines Objekts zusammenführt, gepflegt über eine
 * `search_dirty`-Warteschlange und einen Hintergrundjob.
 *
 * Hier stehen stattdessen **generierte tsvector-Spalten direkt an den
 * Tabellen** (`tasks`, `events`, `comments`), jede mit eigenem GIN-Index. Die
 * Suche vereinigt die Treffer.
 *
 * Grund: der Aggregationsansatz erzeugt genau den Schreib-Hotspot, den die
 * Planprüfung selbst bemängelt hat — jeder Kommentar hätte ein `string_agg`
 * über alle Kommentare des Elternobjekts samt Neuberechnung des tsvector
 * ausgelöst und dabei gesperrt. Die vorgeschlagene Gegenmassnahme (Queue plus
 * Job) mildert das Problem, kostet aber ein weiteres bewegliches Teil und
 * lässt die Suche der Realität hinterherlaufen. Generierte Spalten haben das
 * Problem gar nicht erst: PostgreSQL pflegt sie in derselben Zeile mit, ohne
 * Fremdzeilen anzufassen, und die Suche ist sofort aktuell.
 */
/**
 * Die Ausdrücke der generierten Volltextspalten.
 *
 * Müssen wortgleich zu `asExpression` in den Entitäten sein — TypeORM
 * vergleicht sie textuell gegen diese Tabelle und würde sonst bei jedem
 * Abgleich eine Scheinänderung melden. Deshalb steht hier PostgreSQLs
 * normalisierte Form mit `::regconfig`- und `::text`-Casts, nicht die
 * lesbarere Schreibweise aus dem CREATE TABLE weiter unten.
 */
const GENERATED_COLUMNS: ReadonlyArray<[table: string, expression: string]> = [
  [
    'tasks',
    `to_tsvector('german_unaccent'::regconfig, ((COALESCE(title, ''::text) || ' '::text) || COALESCE(description_md, ''::text)))`,
  ],
  [
    'events',
    `to_tsvector('german_unaccent'::regconfig, ((((COALESCE(title, ''::text) || ' '::text) || COALESCE(location, ''::text)) || ' '::text) || COALESCE(description_md, ''::text)))`,
  ],
  ['comments', `to_tsvector('german_unaccent'::regconfig, COALESCE(body_md, ''::text))`],
]

export class Planning1788490000000 implements MigrationInterface {
  name = 'Planning1788490000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Redundant und Quelle eines Ringbezugs: das Sammelprojekt ist bereits
    // ueber projects.is_default markiert, mit partiellem Unique-Index.
    await queryRunner.query(`ALTER TABLE workspaces DROP COLUMN default_project_id`)

    // ── status_sets ─────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE status_sets (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        name         text NOT NULL,
        is_default   boolean NOT NULL DEFAULT false,
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now(),
        deleted_at   timestamptz,
        CONSTRAINT fk_status_sets_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT ck_status_sets_name_length
          CHECK (length(btrim(name)) BETWEEN 1 AND 200),
        CONSTRAINT ux_status_sets_workspace_id_id UNIQUE (workspace_id, id)
      )
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_status_sets_name ON status_sets (workspace_id, lower(name))
        WHERE deleted_at IS NULL
    `)
    // Genau ein Standard-Set je Arbeitsbereich.
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_status_sets_default ON status_sets (workspace_id)
        WHERE is_default AND deleted_at IS NULL
    `)

    // ── statuses ────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE statuses (
        id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id  uuid NOT NULL,
        status_set_id uuid NOT NULL,
        name          text NOT NULL,
        color         char(7) NOT NULL DEFAULT '#6B7280',
        category      text NOT NULL,
        sort_order    numeric(20,10) NOT NULL,
        created_at    timestamptz NOT NULL DEFAULT now(),
        updated_at    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_statuses_status_set_id
          FOREIGN KEY (status_set_id) REFERENCES status_sets (id) ON DELETE CASCADE,
        CONSTRAINT fk_statuses_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        -- Die Kategorie ist Pflicht: nur sie erlaubt projektuebergreifende
        -- Ansichten und Regeln bei frei benannten Status.
        CONSTRAINT ck_statuses_category
          CHECK (category IN ('OPEN', 'ACTIVE', 'BLOCKED', 'DONE', 'CANCELLED')),
        CONSTRAINT ck_statuses_color CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
        CONSTRAINT ck_statuses_name_length CHECK (length(btrim(name)) BETWEEN 1 AND 200),
        CONSTRAINT ux_statuses_workspace_id_id UNIQUE (workspace_id, id)
      )
    `)
    await queryRunner.query(`CREATE INDEX ix_statuses_status_set_id ON statuses (status_set_id)`)
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_statuses_name ON statuses (status_set_id, lower(name))
    `)

    // ── projects ────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE projects (
        id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id  uuid NOT NULL,
        owner_user_id uuid NOT NULL,
        name          text NOT NULL,
        color         char(7) NOT NULL DEFAULT '#6B7280',
        description   text,
        sort_order    numeric(20,10) NOT NULL,
        is_archived   boolean NOT NULL DEFAULT false,
        is_default    boolean NOT NULL DEFAULT false,
        status_set_id uuid NOT NULL,
        created_at    timestamptz NOT NULL DEFAULT now(),
        updated_at    timestamptz NOT NULL DEFAULT now(),
        deleted_at    timestamptz,
        CONSTRAINT fk_projects_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_projects_owner_user_id
          FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        -- RESTRICT: ein benutztes Status-Set darf nicht verschwinden.
        CONSTRAINT fk_projects_status_set_id_workspace_id
          FOREIGN KEY (status_set_id, workspace_id)
          REFERENCES status_sets (id, workspace_id) ON DELETE RESTRICT,
        CONSTRAINT ck_projects_name_length CHECK (length(btrim(name)) BETWEEN 1 AND 200),
        CONSTRAINT ck_projects_color CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
        -- Das Sammelprojekt darf nie im Archiv verschwinden.
        CONSTRAINT ck_projects_default_not_archived CHECK (NOT (is_default AND is_archived)),
        CONSTRAINT ux_projects_workspace_id_id UNIQUE (workspace_id, id)
      )
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_projects_name ON projects (workspace_id, lower(name))
        WHERE deleted_at IS NULL
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_projects_default ON projects (workspace_id)
        WHERE is_default AND deleted_at IS NULL
    `)
    await queryRunner.query(`CREATE INDEX ix_projects_owner_user_id ON projects (owner_user_id)`)
    await queryRunner.query(`
      CREATE INDEX ix_projects_sidebar ON projects (workspace_id, sort_order)
        WHERE deleted_at IS NULL AND NOT is_archived
    `)

    // Schützt das Sammelprojekt: nicht löschbar, und `is_default` darf nie
    // zurückgenommen werden.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION trg_projects_protect_default() RETURNS trigger AS $fn$
      BEGIN
        IF TG_OP = 'DELETE' AND OLD.is_default THEN
          RAISE EXCEPTION 'Das Sammelprojekt kann nicht geloescht werden.'
            USING ERRCODE = 'restrict_violation';
        END IF;
        IF TG_OP = 'UPDATE' AND OLD.is_default AND NOT NEW.is_default THEN
          RAISE EXCEPTION 'Das Sammelprojekt kann diese Rolle nicht verlieren.'
            USING ERRCODE = 'restrict_violation';
        END IF;
        IF TG_OP = 'UPDATE' AND OLD.is_default AND NEW.deleted_at IS NOT NULL THEN
          RAISE EXCEPTION 'Das Sammelprojekt kann nicht in den Papierkorb.'
            USING ERRCODE = 'restrict_violation';
        END IF;
        RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
      END;
      $fn$ LANGUAGE plpgsql
    `)
    await queryRunner.query(`
      CREATE TRIGGER trg_projects_protect_default
        BEFORE UPDATE OR DELETE ON projects
        FOR EACH ROW EXECUTE FUNCTION trg_projects_protect_default()
    `)

    // ── project_shares ──────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE project_shares (
        id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id         uuid NOT NULL,
        user_id            uuid NOT NULL,
        permission         text NOT NULL DEFAULT 'WRITE',
        created_by_user_id uuid NOT NULL,
        created_at         timestamptz NOT NULL DEFAULT now(),
        updated_at         timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_project_shares_project_id
          FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE,
        CONSTRAINT fk_project_shares_user_id
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT fk_project_shares_created_by_user_id
          FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_project_shares_permission CHECK (permission IN ('READ', 'WRITE')),
        CONSTRAINT ux_project_shares_project_id_user_id UNIQUE (project_id, user_id)
      )
    `)
    await queryRunner.query(`CREATE INDEX ix_project_shares_user_id ON project_shares (user_id)`)

    // ── tags ────────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE tags (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        name         text NOT NULL,
        color        char(7) NOT NULL DEFAULT '#6B7280',
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_tags_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT ck_tags_name_length CHECK (length(btrim(name)) BETWEEN 1 AND 50),
        CONSTRAINT ck_tags_color CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
        CONSTRAINT ux_tags_workspace_id_id UNIQUE (workspace_id, id)
      )
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_tags_name ON tags (workspace_id, lower(name))
    `)

    // ── tasks ───────────────────────────────────────────────────────────────
    // Die vier Datumsfelder sind Randbedingungen der Planung, keine
    // Zeitpunkte. `latest_end_at` ist eine EXKLUSIVE Grenze (Folgetag 00:00
    // Ortszeit) und bewusst nicht 23:59:59 — sonst laufen Vergleiche an
    // Zeitumstellungstagen um eine Sekunde daneben.
    await queryRunner.query(`
      CREATE TABLE tasks (
        id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id               uuid NOT NULL,
        project_id                 uuid NOT NULL,
        parent_task_id             uuid,
        title                      text NOT NULL,
        description_md             text,
        status_id                  uuid NOT NULL,
        priority                   text NOT NULL DEFAULT 'NONE',
        assignee_user_id           uuid,
        earliest_start_at          timestamptz,
        latest_start_at            timestamptz,
        latest_end_at              timestamptz,
        estimated_duration_minutes integer,
        actual_duration_minutes    integer,
        reminder_offset_minutes    integer,
        completed_at               timestamptz,
        sort_order                 numeric(20,10) NOT NULL,
        version                    integer NOT NULL DEFAULT 1,
        created_at                 timestamptz NOT NULL DEFAULT now(),
        updated_at                 timestamptz NOT NULL DEFAULT now(),
        deleted_at                 timestamptz,
        search_tsv tsvector NOT NULL GENERATED ALWAYS AS (
          to_tsvector('german_unaccent', coalesce(title, '') || ' ' || coalesce(description_md, ''))
        ) STORED,
        CONSTRAINT fk_tasks_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_tasks_project_id_workspace_id
          FOREIGN KEY (project_id, workspace_id)
          REFERENCES projects (id, workspace_id) ON DELETE RESTRICT,
        CONSTRAINT fk_tasks_status_id_workspace_id
          FOREIGN KEY (status_id, workspace_id)
          REFERENCES statuses (id, workspace_id) ON DELETE RESTRICT,
        CONSTRAINT fk_tasks_parent_task_id
          FOREIGN KEY (parent_task_id) REFERENCES tasks (id) ON DELETE CASCADE,
        CONSTRAINT fk_tasks_assignee_user_id
          FOREIGN KEY (assignee_user_id) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_tasks_priority
          CHECK (priority IN ('NONE', 'LOW', 'MEDIUM', 'HIGH', 'URGENT')),
        CONSTRAINT ck_tasks_title_length CHECK (length(btrim(title)) BETWEEN 1 AND 500),
        CONSTRAINT ck_tasks_estimated_duration
          CHECK (estimated_duration_minutes IS NULL
                 OR (estimated_duration_minutes > 0 AND estimated_duration_minutes <= 144000)),
        CONSTRAINT ck_tasks_actual_duration
          CHECK (actual_duration_minutes IS NULL
                 OR (actual_duration_minutes > 0 AND actual_duration_minutes <= 144000)),
        -- Ordnungsrelationen der vier Datumsfelder. Bewusst KEINE Pruefung,
        -- ob die Deadline mit der geschaetzten Dauer erreichbar ist.
        CONSTRAINT ck_tasks_date_order_start
          CHECK (earliest_start_at IS NULL OR latest_start_at IS NULL
                 OR earliest_start_at <= latest_start_at),
        CONSTRAINT ck_tasks_date_order_end
          CHECK (latest_start_at IS NULL OR latest_end_at IS NULL
                 OR latest_start_at <= latest_end_at),
        CONSTRAINT ck_tasks_date_order_span
          CHECK (earliest_start_at IS NULL OR latest_end_at IS NULL
                 OR earliest_start_at <= latest_end_at),
        CONSTRAINT ck_tasks_no_self_parent CHECK (parent_task_id IS DISTINCT FROM id),
        CONSTRAINT ux_tasks_workspace_id_id UNIQUE (workspace_id, id)
      )
    `)

    // Genau eine Ebene Unteraufgaben: eine Aufgabe mit Elternteil darf selbst
    // keine Kinder haben. Als Trigger, weil ein CHECK keine andere Zeile lesen darf.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION trg_tasks_one_level() RETURNS trigger AS $fn$
      BEGIN
        IF NEW.parent_task_id IS NOT NULL THEN
          IF EXISTS (SELECT 1 FROM tasks WHERE id = NEW.parent_task_id
                       AND parent_task_id IS NOT NULL) THEN
            RAISE EXCEPTION 'Unteraufgaben sind nur eine Ebene tief moeglich.'
              USING ERRCODE = 'check_violation';
          END IF;
        END IF;
        IF EXISTS (SELECT 1 FROM tasks WHERE parent_task_id = NEW.id)
           AND NEW.parent_task_id IS NOT NULL THEN
          RAISE EXCEPTION 'Diese Aufgabe hat bereits Unteraufgaben und kann keine werden.'
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $fn$ LANGUAGE plpgsql
    `)
    await queryRunner.query(`
      CREATE TRIGGER trg_tasks_one_level
        BEFORE INSERT OR UPDATE OF parent_task_id ON tasks
        FOR EACH ROW EXECUTE FUNCTION trg_tasks_one_level()
    `)

    await queryRunner.query(`
      CREATE INDEX ix_tasks_project ON tasks (workspace_id, project_id, sort_order)
        WHERE deleted_at IS NULL
    `)
    await queryRunner.query(`
      CREATE INDEX ix_tasks_status ON tasks (workspace_id, status_id) WHERE deleted_at IS NULL
    `)
    // Traegt die Heute-Ansicht und die Faelligkeits-Chips im Kalender.
    await queryRunner.query(`
      CREATE INDEX ix_tasks_due ON tasks (workspace_id, latest_end_at)
        WHERE deleted_at IS NULL AND completed_at IS NULL AND latest_end_at IS NOT NULL
    `)
    await queryRunner.query(`
      CREATE INDEX ix_tasks_parent ON tasks (parent_task_id) WHERE parent_task_id IS NOT NULL
    `)
    await queryRunner.query(`
      CREATE INDEX ix_tasks_assignee ON tasks (workspace_id, assignee_user_id)
        WHERE assignee_user_id IS NOT NULL AND deleted_at IS NULL
    `)
    await queryRunner.query(`CREATE INDEX ix_tasks_search ON tasks USING GIN (search_tsv)`)

    // ── task_dependencies ───────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE task_dependencies (
        id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id        uuid NOT NULL,
        task_id             uuid NOT NULL,
        blocked_by_task_id  uuid NOT NULL,
        created_at          timestamptz NOT NULL DEFAULT now(),
        updated_at          timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_task_dependencies_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_task_dependencies_task_id
          FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE CASCADE,
        CONSTRAINT fk_task_dependencies_blocked_by_task_id
          FOREIGN KEY (blocked_by_task_id) REFERENCES tasks (id) ON DELETE CASCADE,
        CONSTRAINT ck_task_dependencies_no_self CHECK (task_id <> blocked_by_task_id),
        CONSTRAINT ux_task_dependencies UNIQUE (task_id, blocked_by_task_id)
      )
    `)
    await queryRunner.query(`
      CREATE INDEX ix_task_dependencies_blocked_by ON task_dependencies (blocked_by_task_id)
    `)

    // ── events ──────────────────────────────────────────────────────────────
    // Ganztaegig ueber echte date-Spalten (beide inklusiv), nicht ueber
    // timestamptz um Mitternacht: nur so ist "3.-5. April" ueber einen
    // spaeteren Zeitzonenwechsel hinweg off-by-one-frei.
    await queryRunner.query(`
      CREATE TABLE events (
        id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id          uuid NOT NULL,
        project_id            uuid NOT NULL,
        title                 text NOT NULL,
        description_md        text,
        location              text,
        starts_at             timestamptz NOT NULL,
        ends_at               timestamptz NOT NULL,
        is_all_day            boolean NOT NULL DEFAULT false,
        start_date            date,
        end_date              date,
        travel_before_minutes integer NOT NULL DEFAULT 0,
        travel_after_minutes  integer NOT NULL DEFAULT 0,
        event_status          text NOT NULL DEFAULT 'PLANNED',
        status_set_at         timestamptz,
        blocks_capacity       boolean NOT NULL DEFAULT false,
        assignee_user_id      uuid,
        version               integer NOT NULL DEFAULT 1,
        created_at            timestamptz NOT NULL DEFAULT now(),
        updated_at            timestamptz NOT NULL DEFAULT now(),
        deleted_at            timestamptz,
        search_tsv tsvector NOT NULL GENERATED ALWAYS AS (
          to_tsvector('german_unaccent', coalesce(title, '') || ' ' || coalesce(location, '') || ' ' || coalesce(description_md, ''))
        ) STORED,
        CONSTRAINT fk_events_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        -- Projekt ist Pflicht: es ist die einzige Ordnungsachse, und Termine
        -- erben davon Farbe und Sichtbarkeit.
        CONSTRAINT fk_events_project_id_workspace_id
          FOREIGN KEY (project_id, workspace_id)
          REFERENCES projects (id, workspace_id) ON DELETE RESTRICT,
        CONSTRAINT fk_events_assignee_user_id
          FOREIGN KEY (assignee_user_id) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_events_status
          CHECK (event_status IN ('PROVISIONAL', 'PLANNED', 'COMPLETED', 'NOT_COMPLETED')),
        CONSTRAINT ck_events_title_length CHECK (length(btrim(title)) BETWEEN 1 AND 500),
        CONSTRAINT ck_events_time_order CHECK (ends_at >= starts_at),
        CONSTRAINT ck_events_travel
          CHECK (travel_before_minutes BETWEEN 0 AND 1440
                 AND travel_after_minutes BETWEEN 0 AND 1440),
        -- Ganztaegig und Kalenderdaten gehoeren untrennbar zusammen.
        CONSTRAINT ck_events_all_day_dates CHECK (is_all_day = (start_date IS NOT NULL)),
        CONSTRAINT ck_events_all_day_range
          CHECK (start_date IS NULL OR end_date IS NULL OR end_date >= start_date),
        CONSTRAINT ux_events_workspace_id_id UNIQUE (workspace_id, id)
      )
    `)

    // Leitet starts_at/ends_at aus den Kalenderdaten ab, damit
    // Fensterabfragen einheitlich ueber Zeitstempel laufen koennen.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION trg_events_derive_all_day() RETURNS trigger AS $fn$
      BEGIN
        IF NEW.is_all_day THEN
          NEW.end_date := coalesce(NEW.end_date, NEW.start_date);
          NEW.starts_at := (NEW.start_date::timestamp AT TIME ZONE 'Europe/Zurich');
          NEW.ends_at := ((NEW.end_date + 1)::timestamp AT TIME ZONE 'Europe/Zurich');
          NEW.travel_before_minutes := 0;
          NEW.travel_after_minutes := 0;
        ELSE
          NEW.start_date := NULL;
          NEW.end_date := NULL;
        END IF;
        RETURN NEW;
      END;
      $fn$ LANGUAGE plpgsql
    `)
    await queryRunner.query(`
      CREATE TRIGGER trg_events_derive_all_day
        BEFORE INSERT OR UPDATE ON events
        FOR EACH ROW EXECUTE FUNCTION trg_events_derive_all_day()
    `)

    // Traegt die Kalender-Fensterabfrage. Der Reisezeit-Puffer wird beim
    // Filtern grosszuegig mit einbezogen und danach genau nachgerechnet.
    await queryRunner.query(`
      CREATE INDEX ix_events_window ON events (workspace_id, starts_at, ends_at)
        WHERE deleted_at IS NULL
    `)
    await queryRunner.query(`CREATE INDEX ix_events_project ON events (workspace_id, project_id)`)
    // Traegt den Abschnitt "Nachtragen" der Heute-Ansicht.
    await queryRunner.query(`
      CREATE INDEX ix_events_pending_follow_up ON events (workspace_id, ends_at)
        WHERE event_status IN ('PROVISIONAL', 'PLANNED') AND deleted_at IS NULL
    `)
    await queryRunner.query(`CREATE INDEX ix_events_search ON events USING GIN (search_tsv)`)

    // ── taggables ───────────────────────────────────────────────────────────
    // Polymorph statt zwei Join-Tabellen: der einzige Zweck der Tags ist die
    // typuebergreifende Abfrage ("alles mit @Telefon"). Zwei Tabellen wuerden
    // dafuer jedes Mal eine UNION erzwingen.
    await queryRunner.query(`
      CREATE TABLE taggables (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        tag_id       uuid NOT NULL,
        entity_type  text NOT NULL,
        entity_id    uuid NOT NULL,
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_taggables_tag_id_workspace_id
          FOREIGN KEY (tag_id, workspace_id) REFERENCES tags (id, workspace_id) ON DELETE CASCADE,
        CONSTRAINT fk_taggables_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT ck_taggables_entity_type CHECK (entity_type IN ('TASK', 'EVENT')),
        CONSTRAINT ux_taggables UNIQUE (tag_id, entity_type, entity_id)
      )
    `)
    await queryRunner.query(`
      CREATE INDEX ix_taggables_entity ON taggables (entity_type, entity_id)
    `)
    await queryRunner.query(`
      CREATE INDEX ix_taggables_tag ON taggables (workspace_id, tag_id, entity_type)
    `)

    // ── comments ────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE comments (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        entity_type  text NOT NULL,
        entity_id    uuid NOT NULL,
        author_user_id uuid,
        body_md      text NOT NULL,
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now(),
        deleted_at   timestamptz,
        search_tsv tsvector NOT NULL GENERATED ALWAYS AS (
          to_tsvector('german_unaccent', coalesce(body_md, ''))
        ) STORED,
        CONSTRAINT fk_comments_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_comments_author_user_id
          FOREIGN KEY (author_user_id) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_comments_entity_type CHECK (entity_type IN ('TASK', 'EVENT')),
        CONSTRAINT ck_comments_body_length CHECK (length(btrim(body_md)) BETWEEN 1 AND 20000)
      )
    `)
    await queryRunner.query(`
      CREATE INDEX ix_comments_entity ON comments (entity_type, entity_id, created_at)
        WHERE deleted_at IS NULL
    `)
    await queryRunner.query(`CREATE INDEX ix_comments_search ON comments USING GIN (search_tsv)`)

    // ── activity_log ────────────────────────────────────────────────────────
    // Bei einer Automatisierungs-Engine praktisch Pflicht: ohne Protokoll
    // sucht man Aenderungen blind.
    await queryRunner.query(`
      CREATE TABLE activity_log (
        id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id  uuid NOT NULL,
        entity_type   text NOT NULL,
        entity_id     uuid NOT NULL,
        action        text NOT NULL,
        actor_user_id uuid,
        -- Feldaenderungen als [{field, from, to}].
        changes       jsonb NOT NULL,
        created_at    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_activity_log_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_activity_log_actor_user_id
          FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_activity_log_entity_type
          CHECK (entity_type IN ('TASK', 'EVENT', 'PROJECT', 'COMMENT'))
      )
    `)
    await queryRunner.query(`
      CREATE INDEX ix_activity_log_entity ON activity_log (entity_type, entity_id, created_at DESC)
    `)

    // ── user_settings ───────────────────────────────────────────────────────
    // ── typeorm_metadata ────────────────────────────────────────────────────
    // TypeORM legt den Ausdruck generierter Spalten in dieser Tabelle ab und
    // vergleicht ihn beim Schema-Abgleich. Bei handgeschriebenen Migrationen
    // entsteht sie nicht von selbst — ohne sie scheitert `schema:log` und
    // damit die Prüfung, ob Entitäten und Datenbank noch deckungsgleich sind.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS typeorm_metadata (
        "type"     varchar NOT NULL,
        "database" varchar,
        "schema"   varchar,
        "table"    varchar,
        "name"     varchar,
        "value"    text
      )
    `)
    for (const [table, expression] of GENERATED_COLUMNS) {
      await queryRunner.query(
        // "database" MUSS gefuellt sein: TypeORM sucht mit
        // `WHERE "database" = current_database()`, und NULL = 'planner' trifft
        // nie zu - der Ausdruck gaelte dann bei jedem Abgleich als geaendert.
        `INSERT INTO typeorm_metadata ("type", "database", "schema", "table", "name", "value")
         VALUES ('GENERATED_COLUMN', current_database(), 'public', $1, 'search_tsv', $2)`,
        [table, expression],
      )
    }

    await queryRunner.query(`
      CREATE TABLE user_settings (
        user_id          uuid PRIMARY KEY,
        start_view       text NOT NULL DEFAULT 'today',
        briefing_hour    integer NOT NULL DEFAULT 7,
        show_completed   boolean NOT NULL DEFAULT false,
        calendar_snap_minutes integer NOT NULL DEFAULT 15,
        created_at       timestamptz NOT NULL DEFAULT now(),
        updated_at       timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_user_settings_user_id
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_user_settings_start_view
          CHECK (start_view IN ('today', 'list', 'calendar')),
        CONSTRAINT ck_user_settings_briefing_hour CHECK (briefing_hour BETWEEN 0 AND 23),
        CONSTRAINT ck_user_settings_snap CHECK (calendar_snap_minutes IN (5, 10, 15, 30))
      )
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM typeorm_metadata WHERE "type" = 'GENERATED_COLUMN'
         AND "table" IN ('tasks', 'events', 'comments')`,
    )
    await queryRunner.query(`DROP TABLE IF EXISTS user_settings`)
    await queryRunner.query(`DROP TABLE IF EXISTS activity_log`)
    await queryRunner.query(`DROP TABLE IF EXISTS comments`)
    await queryRunner.query(`DROP TABLE IF EXISTS taggables`)
    await queryRunner.query(`DROP TABLE IF EXISTS task_dependencies`)
    await queryRunner.query(`DROP TABLE IF EXISTS events`)
    await queryRunner.query(`DROP TABLE IF EXISTS tasks`)
    await queryRunner.query(`DROP TABLE IF EXISTS tags`)
    await queryRunner.query(`DROP TABLE IF EXISTS project_shares`)
    await queryRunner.query(`DROP TABLE IF EXISTS projects`)
    await queryRunner.query(`DROP TABLE IF EXISTS statuses`)
    await queryRunner.query(`DROP TABLE IF EXISTS status_sets`)
    await queryRunner.query(`DROP FUNCTION IF EXISTS trg_events_derive_all_day`)
    await queryRunner.query(`DROP FUNCTION IF EXISTS trg_tasks_one_level`)
    await queryRunner.query(`DROP FUNCTION IF EXISTS trg_projects_protect_default`)
    await queryRunner.query(`ALTER TABLE workspaces ADD COLUMN default_project_id uuid`)
  }
}
