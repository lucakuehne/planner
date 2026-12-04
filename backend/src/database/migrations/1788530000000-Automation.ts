import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Stufe 4: Automatisierung.
 *
 * Sieben Fachtabellen aus dem Plan — Vorlagen, Regeln, Aktionen, Läufe,
 * Laufänderungen, Aufträge „Zu bestätigen" — und zwei Infrastrukturtabellen
 * ohne Vertrag und ohne Oberfläche:
 *
 * - `automation_outbox`: der Outbox-Eintrag, den der Plan selbst verlangt
 *   („ein Outbox-Eintrag löst den Dispatcher aus"). Die auslösende Änderung
 *   committet allein; der Eintrag steht in derselben Transaktion und ist
 *   damit genau dann da, wenn die Änderung da ist.
 * - `automation_cascades`: die geteilten Zähler einer Kaskade. Sie können
 *   nicht als Kopie in jeder Outbox-Zeile mitfahren — verzweigt eine Kaskade,
 *   bekäme sonst jeder Zweig sein eigenes Budget, und aus „200 Aktionen je
 *   Auslösung" würde „200 je Zweig".
 *
 * **Fremdschlüssel mit `ON DELETE SET NULL` sind einspaltig.** Ein
 * zusammengesetzter Schlüssel `(x_id, workspace_id)` mit `SET NULL` nullte
 * beim Löschen auch `workspace_id` und scheiterte an dessen `NOT NULL` —
 * erst im Betrieb und dann unerklärlich (Muster: `Recurrence.ts`).
 */
export class Automation1788530000000 implements MigrationInterface {
  name = 'Automation1788530000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── Vorlagen ─────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE templates (
        id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id       uuid NOT NULL,
        -- NULL = im ganzen Arbeitsbereich verwendbar.
        project_id         uuid,
        entity_type        text NOT NULL,
        name               text NOT NULL,
        description        text,
        created_by_user_id uuid,
        sort_order         numeric(20,10) NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz,
        CONSTRAINT ux_templates_workspace_id_id UNIQUE (workspace_id, id),
        CONSTRAINT ck_templates_entity_type CHECK (entity_type IN ('TASK', 'EVENT')),
        CONSTRAINT ck_templates_name CHECK (length(btrim(name)) BETWEEN 1 AND 200),
        CONSTRAINT fk_templates_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_templates_project_id_workspace_id
          FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_templates_created_by_user_id
          FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE SET NULL
      )
    `)
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_templates_name
        ON templates (workspace_id, entity_type, lower(name)) WHERE deleted_at IS NULL
    `)
    await queryRunner.query(`
      CREATE INDEX ix_templates_lookup ON templates (workspace_id, entity_type, sort_order)
        WHERE deleted_at IS NULL
    `)

    await queryRunner.query(`
      CREATE TABLE template_items (
        id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id   uuid NOT NULL,
        template_id    uuid NOT NULL,
        position       integer NOT NULL,
        entity_type    text NOT NULL,
        -- jsonb, damit ein neues Feld keine Migration braucht.
        payload        jsonb NOT NULL,
        -- Heute immer NULL; der Platz für Ablaufvorlagen.
        parent_item_id uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ux_template_items_workspace_id_id UNIQUE (workspace_id, id),
        CONSTRAINT ux_template_items_template_id_position UNIQUE (template_id, position),
        CONSTRAINT ck_template_items_entity_type CHECK (entity_type IN ('TASK', 'EVENT')),
        CONSTRAINT ck_template_items_payload CHECK (jsonb_typeof(payload) = 'object'),
        CONSTRAINT ck_template_items_position CHECK (position >= 0),
        CONSTRAINT ck_template_items_no_self CHECK (parent_item_id IS DISTINCT FROM id),
        CONSTRAINT fk_template_items_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_template_items_template_id_workspace_id
          FOREIGN KEY (template_id, workspace_id) REFERENCES templates (id, workspace_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_template_items_parent_item_id_workspace_id
          FOREIGN KEY (parent_item_id, workspace_id) REFERENCES template_items (id, workspace_id)
          ON DELETE CASCADE
      )
    `)

    // ── Regeln ───────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE automation_rules (
        id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        -- Der Arbeitsbereich des Projekts, auf das die Regel zeigt.
        workspace_id         uuid NOT NULL,
        -- In wessen Namen die Regel läuft. Sein Sichtbarkeitsbereich gilt beim
        -- Ausführen — nicht der dessen, der gerade etwas geändert hat.
        owner_user_id        uuid,
        scope                text NOT NULL,
        project_id           uuid,
        entity_type          text NOT NULL,
        -- Zwei nullbare Zielspalten statt einer polymorphen: nur so gibt es
        -- einen echten Fremdschlüssel.
        target_task_id       uuid,
        target_event_id      uuid,
        name                 text NOT NULL,
        enabled              boolean NOT NULL DEFAULT true,
        trigger_type         text NOT NULL,
        trigger_config       jsonb NOT NULL,
        -- NULL = keine Bedingung.
        condition_tree       jsonb,
        react_to_automation  boolean NOT NULL DEFAULT false,
        sort_order           numeric(20,10) NOT NULL DEFAULT 0,
        consecutive_failures integer NOT NULL DEFAULT 0,
        last_error           text,
        last_run_at          timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz,

        CONSTRAINT ux_automation_rules_workspace_id_id UNIQUE (workspace_id, id),
        CONSTRAINT fk_automation_rules_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_automation_rules_owner_user_id
          FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT fk_automation_rules_project_id_workspace_id
          FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_automation_rules_target_task_id_workspace_id
          FOREIGN KEY (target_task_id, workspace_id) REFERENCES tasks (id, workspace_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_automation_rules_target_event_id_workspace_id
          FOREIGN KEY (target_event_id, workspace_id) REFERENCES events (id, workspace_id)
          ON DELETE CASCADE,

        CONSTRAINT ck_automation_rules_scope CHECK (scope IN ('GLOBAL', 'PROJECT', 'OBJECT')),
        CONSTRAINT ck_automation_rules_entity_type CHECK (entity_type IN ('TASK', 'EVENT')),
        CONSTRAINT ck_automation_rules_name CHECK (length(btrim(name)) BETWEEN 1 AND 200),
        CONSTRAINT ck_automation_rules_scope_project CHECK ((scope = 'GLOBAL') = (project_id IS NULL)),
        CONSTRAINT ck_automation_rules_scope_target
          CHECK ((scope = 'OBJECT') = (num_nonnulls(target_task_id, target_event_id) = 1)),
        CONSTRAINT ck_automation_rules_target_matches_type
          CHECK ((target_task_id IS NULL OR entity_type = 'TASK')
             AND (target_event_id IS NULL OR entity_type = 'EVENT')),
        CONSTRAINT ck_automation_rules_trigger_type CHECK (trigger_type IN (
          'STATUS_CHANGED', 'TASK_COMPLETED', 'EVENT_STATUS_CHANGED', 'ENTITY_CREATED',
          'FIELD_CHANGED', 'DATE_REACHED', 'BEFORE_DEADLINE', 'EVENT_ENDED')),
        -- Spalte und JSONB können nicht auseinanderlaufen.
        CONSTRAINT ck_automation_rules_trigger_config
          CHECK (jsonb_typeof(trigger_config) = 'object' AND trigger_config->>'type' = trigger_type),
        CONSTRAINT ck_automation_rules_condition_tree
          CHECK (condition_tree IS NULL OR jsonb_typeof(condition_tree) = 'object'),
        CONSTRAINT ck_automation_rules_failures CHECK (consecutive_failures >= 0)
      )
    `)
    // Die EINE Abfrage des Dispatchers.
    await queryRunner.query(`
      CREATE INDEX ix_automation_rules_dispatch
        ON automation_rules (workspace_id, entity_type, trigger_type, sort_order, created_at)
        WHERE enabled AND deleted_at IS NULL
    `)
    await queryRunner.query(`
      CREATE INDEX ix_automation_rules_project ON automation_rules (project_id) WHERE deleted_at IS NULL
    `)
    await queryRunner.query(`
      CREATE INDEX ix_automation_rules_target_task ON automation_rules (target_task_id)
        WHERE target_task_id IS NOT NULL AND deleted_at IS NULL
    `)
    await queryRunner.query(`
      CREATE INDEX ix_automation_rules_target_event ON automation_rules (target_event_id)
        WHERE target_event_id IS NOT NULL AND deleted_at IS NULL
    `)

    // ── Aktionen ─────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE automation_actions (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        rule_id      uuid NOT NULL,
        position     integer NOT NULL,
        action_type  text NOT NULL,
        config       jsonb NOT NULL,
        template_id  uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ux_automation_actions_workspace_id_id UNIQUE (workspace_id, id),
        CONSTRAINT ux_automation_actions_rule_id_position UNIQUE (rule_id, position),
        CONSTRAINT ck_automation_actions_type CHECK (action_type IN
          ('CREATE_TASK', 'UPDATE_FIELDS', 'ADD_COMMENT', 'NOTIFY', 'CREATE_EVENT')),
        CONSTRAINT ck_automation_actions_config
          CHECK (jsonb_typeof(config) = 'object' AND config->>'type' = action_type),
        CONSTRAINT ck_automation_actions_position CHECK (position >= 0),
        -- Eine Vorlage hängt nur dort, wo etwas entsteht.
        CONSTRAINT ck_automation_actions_template
          CHECK (template_id IS NULL OR action_type IN ('CREATE_TASK', 'CREATE_EVENT')),
        CONSTRAINT fk_automation_actions_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_automation_actions_rule_id_workspace_id
          FOREIGN KEY (rule_id, workspace_id) REFERENCES automation_rules (id, workspace_id)
          ON DELETE CASCADE,
        -- RESTRICT: eine Vorlage, die eine Regel benutzt, lässt sich nicht
        -- endgültig entfernen, ohne dass die Regel es merkt.
        CONSTRAINT fk_automation_actions_template_id_workspace_id
          FOREIGN KEY (template_id, workspace_id) REFERENCES templates (id, workspace_id)
          ON DELETE RESTRICT
      )
    `)
    await queryRunner.query(`
      CREATE INDEX ix_automation_actions_template ON automation_actions (template_id)
        WHERE template_id IS NOT NULL
    `)

    // ── Läufe ────────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE automation_runs (
        id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        -- Der Arbeitsbereich des OBJEKTS: der Eigentümer eines freigegebenen
        -- Projekts muss sehen, was an seinen Daten automatisch geschah.
        workspace_id      uuid NOT NULL,
        project_id        uuid NOT NULL,
        -- SET NULL: das Protokoll überlebt die Regel.
        rule_id           uuid,
        -- Kopiert, damit der Lauf lesbar bleibt, auch ohne Regel.
        rule_name         text NOT NULL,
        cascade_id        uuid NOT NULL,
        parent_run_id     uuid,
        -- Die Outbox-Zeile, aus der dieser Lauf stammt — der Wiederanlauf-Riegel.
        outbox_id         uuid,
        depth             integer NOT NULL DEFAULT 0,
        rule_chain        uuid[] NOT NULL DEFAULT '{}',
        trigger_type      text NOT NULL,
        entity_type       text NOT NULL,
        entity_id         uuid NOT NULL,
        -- Nur bei zeitbasierten Auslösern.
        fire_slot         timestamptz,
        status            text NOT NULL DEFAULT 'RUNNING',
        stop_reason       text,
        error_message     text,
        -- Wer ausgelöst hat; NULL bei Zeitauslösern.
        actor_user_id     uuid,
        -- In wessen Sichtbarkeitsbereich die Aktionen liefen.
        run_as_user_id    uuid,
        undone_at         timestamptz,
        undone_by_user_id uuid,
        started_at  timestamptz NOT NULL DEFAULT now(),
        finished_at timestamptz,
        created_at  timestamptz NOT NULL DEFAULT now(),
        updated_at  timestamptz NOT NULL DEFAULT now(),

        CONSTRAINT ux_automation_runs_workspace_id_id UNIQUE (workspace_id, id),
        -- Dieselbe Outbox-Zeile darf dieselbe Regel nur einmal ausführen.
        -- Ohne diesen Riegel wiederholte ein Neustart nach Regel 3 von 7 die
        -- ersten drei vollständig.
        CONSTRAINT ux_automation_runs_outbox_id_rule_id UNIQUE (outbox_id, rule_id),
        -- Doppelschuss-Sperre zeitbasierter Auslöser. NULLs kollidieren nicht.
        CONSTRAINT ux_automation_runs_rule_id_entity_id_fire_slot UNIQUE (rule_id, entity_id, fire_slot),

        CONSTRAINT fk_automation_runs_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_automation_runs_project_id_workspace_id
          FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_automation_runs_rule_id
          FOREIGN KEY (rule_id) REFERENCES automation_rules (id) ON DELETE SET NULL,
        CONSTRAINT fk_automation_runs_parent_run_id
          FOREIGN KEY (parent_run_id) REFERENCES automation_runs (id) ON DELETE SET NULL,
        CONSTRAINT fk_automation_runs_actor_user_id
          FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT fk_automation_runs_run_as_user_id
          FOREIGN KEY (run_as_user_id) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT fk_automation_runs_undone_by_user_id
          FOREIGN KEY (undone_by_user_id) REFERENCES users (id) ON DELETE SET NULL,

        CONSTRAINT ck_automation_runs_status
          CHECK (status IN ('RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED', 'BLOCKED')),
        CONSTRAINT ck_automation_runs_entity_type CHECK (entity_type IN ('TASK', 'EVENT')),
        CONSTRAINT ck_automation_runs_stop_reason CHECK (stop_reason IS NULL OR stop_reason IN (
          'REENTRY', 'DEPTH', 'ACTIONS', 'OBJECT_TOUCHES', 'WALLCLOCK', 'THROTTLE', 'SUPPRESSED',
          'CONDITIONS', 'ENTITY_GONE', 'NO_ACTOR', 'NO_ACCESS', 'TOO_LATE', 'RESTART')),
        CONSTRAINT ck_automation_runs_stopped
          CHECK ((status IN ('SKIPPED', 'BLOCKED')) = (stop_reason IS NOT NULL)),
        CONSTRAINT ck_automation_runs_error
          CHECK ((status = 'FAILED') = (error_message IS NOT NULL)),
        CONSTRAINT ck_automation_runs_finished
          CHECK ((status = 'RUNNING') = (finished_at IS NULL)),
        -- Einseitig: ein gelöschter Benutzer nullt undone_by_user_id, und
        -- undone_at muss trotzdem stehen bleiben dürfen.
        CONSTRAINT ck_automation_runs_undone
          CHECK (undone_by_user_id IS NULL OR undone_at IS NOT NULL),
        CONSTRAINT ck_automation_runs_depth CHECK (depth >= 0)
      )
    `)
    await queryRunner.query(
      `CREATE INDEX ix_automation_runs_list ON automation_runs (workspace_id, started_at DESC)`,
    )
    await queryRunner.query(
      `CREATE INDEX ix_automation_runs_cascade ON automation_runs (cascade_id, started_at)`,
    )
    await queryRunner.query(
      `CREATE INDEX ix_automation_runs_entity ON automation_runs (entity_type, entity_id, started_at DESC)`,
    )
    // Drosselung: NUR ausgeführte Läufe. Zählten Blockaden mit, verstärkte
    // sich die Drosselung selbst, und die Regel käme nie wieder unter die Grenze.
    await queryRunner.query(`
      CREATE INDEX ix_automation_runs_throttle ON automation_runs (rule_id, entity_id, started_at DESC)
        WHERE status IN ('RUNNING', 'SUCCEEDED', 'FAILED')
    `)
    // Für den Aufräumer, der abgestürzte Läufe abschliesst.
    await queryRunner.query(`
      CREATE INDEX ix_automation_runs_running ON automation_runs (started_at) WHERE status = 'RUNNING'
    `)

    await queryRunner.query(`
      CREATE TABLE automation_run_changes (
        id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id    uuid NOT NULL,
        run_id          uuid NOT NULL,
        -- Die Position und nicht die Id der Aktion: die Id kann verschwinden.
        action_position integer NOT NULL,
        position        integer NOT NULL,
        op              text NOT NULL,
        entity_type     text NOT NULL,
        entity_id       uuid NOT NULL,
        field           text,
        -- jsonb, nicht text: Zahl, Wahrheitswert und leerer Wert müssen beim
        -- Zurücksetzen unterscheidbar wiederkommen.
        before          jsonb,
        after           jsonb,
        undo_state      text NOT NULL DEFAULT 'UNDOABLE',
        undone_at       timestamptz,
        created_at      timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ux_automation_run_changes_workspace_id_id UNIQUE (workspace_id, id),
        CONSTRAINT ux_automation_run_changes_run_id_position UNIQUE (run_id, position),
        CONSTRAINT ck_automation_run_changes_op
          CHECK (op IN ('CREATE', 'UPDATE', 'COMMENT', 'NOTIFY', 'OFFER')),
        CONSTRAINT ck_automation_run_changes_entity_type CHECK (entity_type IN
          ('TASK', 'EVENT', 'COMMENT', 'NOTIFICATION', 'PENDING_CONFIRMATION')),
        CONSTRAINT ck_automation_run_changes_field CHECK ((op = 'UPDATE') = (field IS NOT NULL)),
        CONSTRAINT ck_automation_run_changes_undo_state
          CHECK (undo_state IN ('UNDOABLE', 'UNDONE', 'NOT_UNDOABLE')),
        -- Gesendete Hinweise sind nicht zurückholbar. Als Bedingung hier,
        -- damit es nicht von der Sorgfalt des Undo-Codes abhängt.
        CONSTRAINT ck_automation_run_changes_notify_final
          CHECK (op <> 'NOTIFY' OR undo_state = 'NOT_UNDOABLE'),
        CONSTRAINT ck_automation_run_changes_undone
          CHECK ((undo_state = 'UNDONE') = (undone_at IS NOT NULL)),
        CONSTRAINT fk_automation_run_changes_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_automation_run_changes_run_id_workspace_id
          FOREIGN KEY (run_id, workspace_id) REFERENCES automation_runs (id, workspace_id)
          ON DELETE CASCADE
      )
    `)
    // Kein Fremdschlüssel auf das veränderte Objekt: es kann im Papierkorb
    // liegen, und das Protokoll muss es trotzdem benennen können.
    await queryRunner.query(`
      CREATE INDEX ix_automation_run_changes_entity
        ON automation_run_changes (entity_type, entity_id, created_at DESC)
    `)

    // ── Zu bestätigen ────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE pending_confirmations (
        id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id        uuid NOT NULL,
        project_id          uuid NOT NULL,
        run_id              uuid NOT NULL,
        action_position     integer NOT NULL,
        rule_id             uuid,
        rule_name           text NOT NULL,
        -- Wem der Auftrag gilt: wer ausgelöst hat.
        user_id             uuid NOT NULL,
        kind                text NOT NULL DEFAULT 'CREATE_EVENT',
        payload             jsonb NOT NULL,
        -- Der Kaskadenzustand, unter dem der entstehende Termin gemeldet
        -- wird. Sonst wäre jeder Termin-Vorschlag ein Schlupfloch durch den
        -- Schleifenschutz.
        cascade_id          uuid NOT NULL,
        cascade_depth       integer NOT NULL,
        cascade_rule_chain  uuid[] NOT NULL DEFAULT '{}',
        source_entity_type  text NOT NULL,
        source_entity_id    uuid NOT NULL,
        status              text NOT NULL DEFAULT 'OPEN',
        offered_session_id  text,
        offered_at          timestamptz,
        completed_entity_id uuid,
        resolved_at         timestamptz,
        expires_at          timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),

        CONSTRAINT ux_pending_confirmations_workspace_id_id UNIQUE (workspace_id, id),
        -- DIE Idempotenz-Sperre: ein wiederholter Job erzeugt keinen zweiten Auftrag.
        CONSTRAINT ux_pending_confirmations_run_id_action_position UNIQUE (run_id, action_position),
        CONSTRAINT fk_pending_confirmations_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_pending_confirmations_project_id_workspace_id
          FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_pending_confirmations_run_id_workspace_id
          FOREIGN KEY (run_id, workspace_id) REFERENCES automation_runs (id, workspace_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_pending_confirmations_rule_id
          FOREIGN KEY (rule_id) REFERENCES automation_rules (id) ON DELETE SET NULL,
        CONSTRAINT fk_pending_confirmations_user_id
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        -- Einspaltig: der Papierkorb löscht Termine endgültig, und ein
        -- zusammengesetztes SET NULL nullte workspace_id mit.
        CONSTRAINT fk_pending_confirmations_completed_entity_id
          FOREIGN KEY (completed_entity_id) REFERENCES events (id) ON DELETE SET NULL,

        CONSTRAINT ck_pending_confirmations_kind CHECK (kind = 'CREATE_EVENT'),
        CONSTRAINT ck_pending_confirmations_status
          CHECK (status IN ('OPEN', 'OFFERED', 'COMPLETED', 'DISMISSED', 'EXPIRED')),
        CONSTRAINT ck_pending_confirmations_payload CHECK (jsonb_typeof(payload) = 'object'),
        CONSTRAINT ck_pending_confirmations_source_entity_type
          CHECK (source_entity_type IN ('TASK', 'EVENT')),
        CONSTRAINT ck_pending_confirmations_offered
          CHECK (status <> 'OFFERED' OR offered_session_id IS NOT NULL),
        CONSTRAINT ck_pending_confirmations_resolved
          CHECK ((status IN ('COMPLETED', 'DISMISSED', 'EXPIRED')) = (resolved_at IS NOT NULL)),
        -- Einseitig: der endgültig gelöschte Termin nullt completed_entity_id,
        -- der Auftrag bleibt trotzdem COMPLETED.
        CONSTRAINT ck_pending_confirmations_completed
          CHECK (completed_entity_id IS NULL OR status = 'COMPLETED')
      )
    `)
    // Nach user_id allein: bei einem freigegebenen Projekt ist der Empfänger
    // ein Gast, dessen eigener Arbeitsbereich nicht der der Zeile ist.
    await queryRunner.query(`
      CREATE INDEX ix_pending_confirmations_user ON pending_confirmations (user_id, created_at DESC)
        WHERE status IN ('OPEN', 'OFFERED')
    `)
    await queryRunner.query(`
      CREATE INDEX ix_pending_confirmations_reaper
        ON pending_confirmations (status, offered_at, expires_at)
        WHERE status IN ('OPEN', 'OFFERED')
    `)

    // ── Infrastruktur ────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE automation_outbox (
        id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        -- Arbeitsbereich des OBJEKTS, nicht des Handelnden.
        workspace_id       uuid NOT NULL,
        project_id         uuid NOT NULL,
        -- NULL nur bei Zeitauslösern.
        actor_user_id      uuid,
        entity_type        text NOT NULL,
        entity_id          uuid NOT NULL,
        -- EIN Schreibvorgang = EINE Zeile = mehrere Signale. So läuft jede
        -- Regel höchstens einmal je Benutzeraktion.
        signals            jsonb NOT NULL,
        origin             text NOT NULL DEFAULT 'USER',
        cascade_id         uuid NOT NULL,
        cascade_depth      integer NOT NULL DEFAULT 0,
        cascade_rule_chain uuid[] NOT NULL DEFAULT '{}',
        -- Die Live-Sitzung der auslösenden Anfrage — sonst findet ein
        -- Termin-Vorschlag den richtigen Browsertab nicht.
        session_id         text,
        -- Der Lauf, dessen Aktion diese Änderung erzeugt hat.
        parent_run_id      uuid,
        claimed_at         timestamptz,
        processed_at       timestamptz,
        attempts           integer NOT NULL DEFAULT 0,
        last_error         text,
        created_at         timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_automation_outbox_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_automation_outbox_actor_user_id
          FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_automation_outbox_origin CHECK (origin IN ('USER', 'RULE', 'SYSTEM')),
        CONSTRAINT ck_automation_outbox_entity_type CHECK (entity_type IN ('TASK', 'EVENT')),
        CONSTRAINT ck_automation_outbox_signals CHECK (jsonb_typeof(signals) = 'array')
      )
    `)
    await queryRunner.query(`
      CREATE INDEX ix_automation_outbox_pending ON automation_outbox (created_at)
        WHERE processed_at IS NULL
    `)

    await queryRunner.query(`
      CREATE TABLE automation_cascades (
        cascade_id     uuid PRIMARY KEY,
        workspace_id   uuid NOT NULL,
        actions_used   integer NOT NULL DEFAULT 0,
        -- "TASK:uuid" -> Anzahl
        object_touches jsonb NOT NULL DEFAULT '{}'::jsonb,
        started_at     timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fk_automation_cascades_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT ck_automation_cascades_touches CHECK (jsonb_typeof(object_touches) = 'object'),
        CONSTRAINT ck_automation_cascades_actions CHECK (actions_used >= 0)
      )
    `)

    // ── Der Verlauf kennt Regeln und Vorlagen, und woher eine Änderung kam ───
    await queryRunner.query(`ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_entity_type`)
    await queryRunner.query(`
      ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_entity_type
        CHECK (entity_type IN ('TASK', 'EVENT', 'PROJECT', 'COMMENT', 'EVENT_SERIES',
                               'AUTOMATION_RULE', 'TEMPLATE'))
    `)
    // Ohne diese Spalte sähe eine Regeländerung im Verlauf eines Objekts aus
    // wie eine Handänderung dessen, in dessen Namen die Regel lief.
    await queryRunner.query(`ALTER TABLE activity_log ADD COLUMN automation_run_id uuid`)
    await queryRunner.query(`
      ALTER TABLE activity_log ADD CONSTRAINT fk_activity_log_automation_run_id
        FOREIGN KEY (automation_run_id) REFERENCES automation_runs (id) ON DELETE SET NULL
    `)
    await queryRunner.query(`
      CREATE INDEX ix_activity_log_automation_run ON activity_log (automation_run_id)
        WHERE automation_run_id IS NOT NULL
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS ix_activity_log_automation_run`)
    await queryRunner.query(
      `ALTER TABLE activity_log DROP CONSTRAINT IF EXISTS fk_activity_log_automation_run_id`,
    )
    await queryRunner.query(`ALTER TABLE activity_log DROP COLUMN IF EXISTS automation_run_id`)
    await queryRunner.query(
      `DELETE FROM activity_log WHERE entity_type IN ('AUTOMATION_RULE', 'TEMPLATE')`,
    )
    await queryRunner.query(`ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_entity_type`)
    await queryRunner.query(`
      ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_entity_type
        CHECK (entity_type IN ('TASK', 'EVENT', 'PROJECT', 'COMMENT', 'EVENT_SERIES'))
    `)

    await queryRunner.query(`DROP TABLE IF EXISTS automation_cascades`)
    await queryRunner.query(`DROP TABLE IF EXISTS automation_outbox`)
    await queryRunner.query(`DROP TABLE IF EXISTS pending_confirmations`)
    await queryRunner.query(`DROP TABLE IF EXISTS automation_run_changes`)
    await queryRunner.query(`DROP TABLE IF EXISTS automation_runs`)
    await queryRunner.query(`DROP TABLE IF EXISTS automation_actions`)
    await queryRunner.query(`DROP TABLE IF EXISTS automation_rules`)
    await queryRunner.query(`DROP TABLE IF EXISTS template_items`)
    await queryRunner.query(`DROP TABLE IF EXISTS templates`)
  }
}
