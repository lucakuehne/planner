import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Besorgen & Sendungen: Läden, Einkaufsliste, Pakete.
 *
 * - **Läden** (`shops`) sind Orte vor Ort und Online-Händler zugleich: ein
 *   Artikel kann bei Coop und bei Digitec zu haben sein, ein Paket kommt von
 *   Digitec und liegt bei der Post Bahnhof zur Abholung.
 * - **Artikel** (`procurement_items`) mit ihren Läden in Reihenfolge
 *   (`procurement_item_shops`, Position 0 = Hauptladen) samt gelernter
 *   Gangreihenfolge.
 * - **Sendungen** (`shipments`) ein- und ausgehend, mit ihren Artikeln
 *   (`shipment_items`). Ihr Zustand wird gerechnet, nie gespeichert;
 *   gespeichert sind nur die Tatsachen und das, was ein «erledigt» ausgelöst
 *   hat (`done_via`, `done_effects`), damit es sich ohne Raten zurücknehmen
 *   lässt.
 * - Aufgaben bekommen einen Laden (`tasks.shop_id`), Termine die Angabe
 *   «belegt keine Zeit» (`events.busy`).
 *
 * ── Zusammengesetzte Fremdschlüssel mit SET NULL (spalte) ────────────────────
 * Die Verweise auf Laden, Termin und Aufgabe sind mandantensicher
 * zusammengesetzt (`(shop_id, workspace_id)`), und ihr `ON DELETE SET NULL`
 * nennt die zu leerende Spalte (ab PostgreSQL 15). Ohne die Spaltenliste
 * nullte PostgreSQL auch `workspace_id` und scheiterte an dessen NOT NULL —
 * das Problem, das im Kopf von `1788520000000-Recurrence.ts` steht. Bisher
 * galt deshalb «einspaltig plus Prüfung im Dienst»; hier wird bewusst davon
 * abgewichen, weil die Datenbank den Mandanten so selbst schützt.
 *
 * TypeORM kann `SET NULL (spalte)` nicht ausdrücken. Diese Fremdschlüssel
 * stehen deshalb **nur hier**; die Entitäten führen die Spalten als schlichte
 * Spalten. `schema:log` meldet für sie ein DROP — das ist bekannt und wird
 * nicht «repariert».
 *
 * Verbindungstabellen haben kein `deleted_at`: sie hängen per CASCADE an
 * ihren Eltern und gehen beim endgültigen Löschen mit.
 */
export class Procurement1788580000000 implements MigrationInterface {
  name = 'Procurement1788580000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── shops ───────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE shops (
        id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id    uuid NOT NULL,
        name            text NOT NULL,
        kind            text NOT NULL DEFAULT 'STORE',
        default_minutes integer,
        created_at      timestamptz NOT NULL DEFAULT now(),
        updated_at      timestamptz NOT NULL DEFAULT now(),
        deleted_at      timestamptz,
        CONSTRAINT fk_shops_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT ck_shops_name_length CHECK (length(btrim(name)) BETWEEN 1 AND 100),
        CONSTRAINT ck_shops_kind CHECK (kind IN ('STORE', 'ONLINE')),
        CONSTRAINT ck_shops_default_minutes
          CHECK (default_minutes IS NULL OR default_minutes BETWEEN 5 AND 1440),
        CONSTRAINT ux_shops_workspace_id_id UNIQUE (workspace_id, id)
      )
    `)
    // Partiell: ein Laden im Papierkorb blockiert seinen Namen nicht.
    await queryRunner.query(
      `CREATE UNIQUE INDEX ux_shops_name ON shops (workspace_id, lower(name)) WHERE deleted_at IS NULL`,
    )

    // ── procurement_items ───────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE procurement_items (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        name         text NOT NULL,
        quantity     text,
        note         text,
        needed_by    date,
        acquired_at  timestamptz,
        -- Wann der Artikel (wieder) auf die Liste kam. Erledigte Sendungen von
        -- davor zählen nicht mehr — sonst gälte er sofort wieder als besorgt.
        listed_at    timestamptz NOT NULL DEFAULT now(),
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now(),
        deleted_at   timestamptz,
        search_tsv tsvector NOT NULL GENERATED ALWAYS AS (
          to_tsvector('german_unaccent', coalesce(name, '') || ' ' || coalesce(note, ''))
        ) STORED,
        CONSTRAINT fk_procurement_items_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT ck_procurement_items_name_length CHECK (length(btrim(name)) BETWEEN 1 AND 200),
        CONSTRAINT ck_procurement_items_quantity_length
          CHECK (quantity IS NULL OR length(quantity) <= 50),
        CONSTRAINT ck_procurement_items_note_length CHECK (note IS NULL OR length(note) <= 2000),
        CONSTRAINT ux_procurement_items_workspace_id_id UNIQUE (workspace_id, id)
      )
    `)
    await queryRunner.query(`
      CREATE INDEX ix_procurement_items_open ON procurement_items (workspace_id, listed_at)
        WHERE deleted_at IS NULL AND acquired_at IS NULL
    `)
    await queryRunner.query(`
      CREATE INDEX ix_procurement_items_acquired ON procurement_items (workspace_id, acquired_at DESC)
        WHERE deleted_at IS NULL AND acquired_at IS NOT NULL
    `)
    await queryRunner.query(`
      CREATE INDEX ix_procurement_items_name ON procurement_items (workspace_id, lower(name))
        WHERE deleted_at IS NULL
    `)
    await queryRunner.query(
      `CREATE INDEX ix_procurement_items_search ON procurement_items USING GIN (search_tsv)`,
    )

    // ── procurement_item_shops ──────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE procurement_item_shops (
        item_id      uuid NOT NULL,
        shop_id      uuid NOT NULL,
        workspace_id uuid NOT NULL,
        -- 0 = Hauptladen (bestimmt die Gruppe in der Liste).
        position     smallint NOT NULL,
        price_rappen integer,
        url          text,
        -- Gelernte Gangreihenfolge in diesem Laden.
        walk_rank    double precision,
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT pk_procurement_item_shops PRIMARY KEY (item_id, shop_id),
        CONSTRAINT fk_procurement_item_shops_item_id_workspace_id
          FOREIGN KEY (item_id, workspace_id) REFERENCES procurement_items (id, workspace_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_procurement_item_shops_shop_id_workspace_id
          FOREIGN KEY (shop_id, workspace_id) REFERENCES shops (id, workspace_id) ON DELETE CASCADE,
        CONSTRAINT fk_procurement_item_shops_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT ck_procurement_item_shops_position CHECK (position BETWEEN 0 AND 19),
        CONSTRAINT ck_procurement_item_shops_price
          CHECK (price_rappen IS NULL OR price_rappen BETWEEN 0 AND 100000000),
        CONSTRAINT ck_procurement_item_shops_url
          CHECK (url IS NULL OR (length(url) <= 2000 AND url ~* '^https?://')),
        CONSTRAINT ux_procurement_item_shops_position UNIQUE (item_id, position)
      )
    `)
    await queryRunner.query(
      `CREATE INDEX ix_procurement_item_shops_shop ON procurement_item_shops (shop_id)`,
    )

    // ── shipments ───────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE shipments (
        id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id   uuid NOT NULL,
        direction      text NOT NULL,                     -- IN | OUT
        out_kind       text,                              -- RETURN | SEND, nur OUT
        title          text NOT NULL,
        shop_id        uuid,                              -- Händler
        order_ref      text,                              -- gruppiert Pakete einer Bestellung
        carrier        text,
        tracking       text,                              -- Nummer oder Link, keine Abfrage
        expected_on    date,                              -- nur IN, leer wenn event_id gesetzt
        event_id       uuid,                              -- Lieferfenster (nur IN)
        pickup_shop_id uuid,                              -- Abhol- bzw. Abgabeort
        ready_at       timestamptz,                       -- nur IN: liegt zur Abholung bereit
        pickup_until   date,                              -- nur IN
        send_by        date,                              -- nur OUT («aufgeben bis»)
        replace_needed boolean NOT NULL DEFAULT false,    -- nur OUT/RETURN
        task_id        uuid,                              -- n Sendungen je Aufgabe
        task_generated boolean NOT NULL DEFAULT false,    -- Aufgabe wurde für diese Sendung erzeugt
        done_at        timestamptz,                       -- IN: erhalten, OUT: abgegeben
        done_via       text,                              -- MANUAL | TASK | EVENT
        done_effects   jsonb,                             -- was «erledigt» ausgelöst hat
        note           text,
        created_at     timestamptz NOT NULL DEFAULT now(),
        updated_at     timestamptz NOT NULL DEFAULT now(),
        deleted_at     timestamptz,
        search_tsv tsvector NOT NULL GENERATED ALWAYS AS (
          to_tsvector('german_unaccent',
            coalesce(title, '') || ' ' || coalesce(order_ref, '') || ' ' || coalesce(carrier, '')
            || ' ' || coalesce(tracking, '') || ' ' || coalesce(note, ''))
        ) STORED,
        CONSTRAINT fk_shipments_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT fk_shipments_shop_id_workspace_id
          FOREIGN KEY (shop_id, workspace_id) REFERENCES shops (id, workspace_id)
          ON DELETE SET NULL (shop_id),
        CONSTRAINT fk_shipments_pickup_shop_id_workspace_id
          FOREIGN KEY (pickup_shop_id, workspace_id) REFERENCES shops (id, workspace_id)
          ON DELETE SET NULL (pickup_shop_id),
        CONSTRAINT fk_shipments_event_id_workspace_id
          FOREIGN KEY (event_id, workspace_id) REFERENCES events (id, workspace_id)
          ON DELETE SET NULL (event_id),
        CONSTRAINT fk_shipments_task_id_workspace_id
          FOREIGN KEY (task_id, workspace_id) REFERENCES tasks (id, workspace_id)
          ON DELETE SET NULL (task_id),
        CONSTRAINT ck_shipments_direction CHECK (direction IN ('IN', 'OUT')),
        CONSTRAINT ck_shipments_out_kind
          CHECK ((direction = 'OUT') = (out_kind IS NOT NULL)
                 AND (out_kind IS NULL OR out_kind IN ('RETURN', 'SEND'))),
        CONSTRAINT ck_shipments_title_length CHECK (length(btrim(title)) BETWEEN 1 AND 300),
        CONSTRAINT ck_shipments_order_ref_length
          CHECK (order_ref IS NULL OR length(order_ref) <= 200),
        CONSTRAINT ck_shipments_carrier_length CHECK (carrier IS NULL OR length(carrier) <= 100),
        CONSTRAINT ck_shipments_tracking_length
          CHECK (tracking IS NULL OR length(tracking) <= 2000),
        CONSTRAINT ck_shipments_note_length CHECK (note IS NULL OR length(note) <= 5000),
        CONSTRAINT ck_shipments_in_only
          CHECK (direction = 'IN' OR (expected_on IS NULL AND event_id IS NULL
                                      AND ready_at IS NULL AND pickup_until IS NULL)),
        CONSTRAINT ck_shipments_out_only CHECK (direction = 'OUT' OR send_by IS NULL),
        CONSTRAINT ck_shipments_replace CHECK (NOT replace_needed OR out_kind = 'RETURN'),
        CONSTRAINT ck_shipments_expected_xor_event CHECK (expected_on IS NULL OR event_id IS NULL),
        CONSTRAINT ck_shipments_done_via
          CHECK ((done_at IS NULL) = (done_via IS NULL)
                 AND (done_via IS NULL OR done_via IN ('MANUAL', 'TASK', 'EVENT'))),
        CONSTRAINT ck_shipments_done_effects
          CHECK (done_effects IS NULL
                 OR (done_at IS NOT NULL AND jsonb_typeof(done_effects) = 'object')),
        CONSTRAINT ux_shipments_workspace_id_id UNIQUE (workspace_id, id)
      )
    `)
    await queryRunner.query(`
      CREATE INDEX ix_shipments_open ON shipments (workspace_id, direction)
        WHERE deleted_at IS NULL AND done_at IS NULL
    `)
    await queryRunner.query(`
      CREATE INDEX ix_shipments_done ON shipments (workspace_id, done_at DESC, id DESC)
        WHERE deleted_at IS NULL AND done_at IS NOT NULL
    `)
    await queryRunner.query(
      `CREATE INDEX ix_shipments_task ON shipments (task_id) WHERE task_id IS NOT NULL`,
    )
    // Ein Termin ist das Lieferfenster höchstens einer Sendung.
    await queryRunner.query(`
      CREATE UNIQUE INDEX ux_shipments_event ON shipments (event_id)
        WHERE event_id IS NOT NULL AND deleted_at IS NULL
    `)
    await queryRunner.query(`
      CREATE INDEX ix_shipments_order_ref ON shipments (workspace_id, lower(order_ref))
        WHERE order_ref IS NOT NULL AND deleted_at IS NULL
    `)
    await queryRunner.query(
      `CREATE INDEX ix_shipments_shop ON shipments (shop_id) WHERE shop_id IS NOT NULL`,
    )
    await queryRunner.query(`
      CREATE INDEX ix_shipments_pickup_shop ON shipments (pickup_shop_id)
        WHERE pickup_shop_id IS NOT NULL
    `)
    await queryRunner.query(`CREATE INDEX ix_shipments_search ON shipments USING GIN (search_tsv)`)

    // ── shipment_items ──────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE shipment_items (
        shipment_id   uuid NOT NULL,
        item_id       uuid NOT NULL,
        workspace_id  uuid NOT NULL,
        quantity_note text,
        -- «verknüpft seit»: der Vergleich mit listed_at entscheidet, ob ein
        -- erledigtes Paket für den Artikel noch zählt.
        created_at    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT pk_shipment_items PRIMARY KEY (shipment_id, item_id),
        CONSTRAINT fk_shipment_items_shipment_id_workspace_id
          FOREIGN KEY (shipment_id, workspace_id) REFERENCES shipments (id, workspace_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_shipment_items_item_id_workspace_id
          FOREIGN KEY (item_id, workspace_id) REFERENCES procurement_items (id, workspace_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_shipment_items_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT ck_shipment_items_quantity_note
          CHECK (quantity_note IS NULL OR length(quantity_note) <= 100)
      )
    `)
    await queryRunner.query(`CREATE INDEX ix_shipment_items_item ON shipment_items (item_id)`)

    // ── Bestand: Aufgaben bekommen einen Laden ──────────────────────────────
    await queryRunner.query(`ALTER TABLE tasks ADD COLUMN shop_id uuid`)
    await queryRunner.query(`
      ALTER TABLE tasks ADD CONSTRAINT fk_tasks_shop_id_workspace_id
        FOREIGN KEY (shop_id, workspace_id) REFERENCES shops (id, workspace_id)
        ON DELETE SET NULL (shop_id)
    `)
    await queryRunner.query(`
      CREATE INDEX ix_tasks_shop ON tasks (workspace_id, shop_id)
        WHERE shop_id IS NOT NULL AND deleted_at IS NULL AND completed_at IS NULL
    `)

    // ── Bestand: Termine «belegen keine Zeit» ───────────────────────────────
    await queryRunner.query(`ALTER TABLE events ADD COLUMN busy boolean NOT NULL DEFAULT true`)

    // ── Bestand: Verlauf und Benachrichtigungen kennen die neuen Typen ──────
    await queryRunner.query(`ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_entity_type`)
    await queryRunner.query(`
      ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_entity_type
        CHECK (entity_type IN ('TASK', 'EVENT', 'COMMENT', 'EVENT_SERIES', 'AUTOMATION_RULE',
                               'TEMPLATE', 'SHOP', 'PROCUREMENT_ITEM', 'SHIPMENT'))
    `)
    await queryRunner.query(`ALTER TABLE notifications DROP CONSTRAINT ck_notifications_link_type`)
    await queryRunner.query(`
      ALTER TABLE notifications ADD CONSTRAINT ck_notifications_link_type
        CHECK (link_entity_type IS NULL OR link_entity_type IN ('TASK', 'EVENT', 'SHIPMENT'))
    `)

    // ── Bestand: Prototypen nachziehen (alte jsonb-Zeilen kennen die Felder nicht)
    await queryRunner.query(`
      UPDATE recurrence_series SET prototype = prototype || '{"busy": true}'::jsonb
       WHERE entity_type = 'EVENT' AND NOT prototype ? 'busy'
    `)
    await queryRunner.query(`
      UPDATE recurrence_series SET prototype = prototype || '{"shopId": null, "planSlot": null}'::jsonb
       WHERE entity_type = 'TASK' AND NOT prototype ? 'shopId'
    `)

    // ── typeorm_metadata ────────────────────────────────────────────────────
    // Der Ausdruck der generierten Spalten in PostgreSQLs normalisierter Form,
    // direkt aus dem Katalog übernommen statt von Hand geschrieben: TypeORM
    // vergleicht ihn textuell, und eine Abweichung um ein `::text` meldete
    // bei jedem Abgleich eine Scheinänderung.
    await queryRunner.query(`
      INSERT INTO typeorm_metadata ("type", "database", "schema", "table", "name", "value")
      SELECT 'GENERATED_COLUMN', current_database(), 'public', c.relname, 'search_tsv',
             pg_get_expr(d.adbin, d.adrelid)
        FROM pg_attrdef d
        JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
        JOIN pg_class c ON c.oid = d.adrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE a.attname = 'search_tsv'
         AND n.nspname = 'public'
         AND c.relname IN ('procurement_items', 'shipments')
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM typeorm_metadata WHERE "type" = 'GENERATED_COLUMN'
         AND "table" IN ('procurement_items', 'shipments')`,
    )

    await queryRunner.query(`
      UPDATE recurrence_series SET prototype = prototype - 'busy' WHERE entity_type = 'EVENT'
    `)
    await queryRunner.query(`
      UPDATE recurrence_series SET prototype = prototype - 'shopId' - 'planSlot'
       WHERE entity_type = 'TASK'
    `)

    await queryRunner.query(`DELETE FROM notifications WHERE link_entity_type = 'SHIPMENT'`)
    await queryRunner.query(`ALTER TABLE notifications DROP CONSTRAINT ck_notifications_link_type`)
    await queryRunner.query(`
      ALTER TABLE notifications ADD CONSTRAINT ck_notifications_link_type
        CHECK (link_entity_type IS NULL OR link_entity_type IN ('TASK', 'EVENT'))
    `)
    await queryRunner.query(
      `DELETE FROM activity_log WHERE entity_type IN ('SHOP', 'PROCUREMENT_ITEM', 'SHIPMENT')`,
    )
    await queryRunner.query(`ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_entity_type`)
    await queryRunner.query(`
      ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_entity_type
        CHECK (entity_type IN ('TASK', 'EVENT', 'COMMENT', 'EVENT_SERIES', 'AUTOMATION_RULE',
                               'TEMPLATE'))
    `)

    await queryRunner.query(`ALTER TABLE events DROP COLUMN busy`)
    await queryRunner.query(`DROP INDEX IF EXISTS ix_tasks_shop`)
    await queryRunner.query(`ALTER TABLE tasks DROP CONSTRAINT fk_tasks_shop_id_workspace_id`)
    await queryRunner.query(`ALTER TABLE tasks DROP COLUMN shop_id`)

    await queryRunner.query(`DROP TABLE IF EXISTS shipment_items`)
    await queryRunner.query(`DROP TABLE IF EXISTS shipments`)
    await queryRunner.query(`DROP TABLE IF EXISTS procurement_item_shops`)
    await queryRunner.query(`DROP TABLE IF EXISTS procurement_items`)
    await queryRunner.query(`DROP TABLE IF EXISTS shops`)
  }
}
