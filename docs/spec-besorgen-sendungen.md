# Spezifikation: Besorgen & Sendungen (Stufe A + B zusammen)

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, V1):** Eine offene
> Besorgung ohne Ort zählt bei «Vervollständigen» (Ort im Papierkorb zählt als Ort); «Kein
> bestimmter Ort · nicht mehr fragen» setzt `procurement_items.not_needed`, ein Ort löscht die
> Marke wieder. Im Ladenmodus zeigt «Aufgaben hier» in der Ortsangabe den aktuellen Ort zuerst
> («Ort B +2»).

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, O1–O3):** «Laden» heisst
> jetzt **«Ort»**; Tabelle und API-Pfade bleiben `shops`. Ein Ort ist **vor Ort** (Adresse mit «In
> Karten öffnen») oder **online** (Website); PrepMyMeal ist online. Online-Orte stehen auf der
> Einkaufsliste in der Gruppe **«Online bestellen»** (Website, «Bestellt bei …»), nie bei «Ich bin bei
> …» und nie als Abhol- oder Abgabeort. Aufgaben haben **mögliche Orte** (`task_places`); der
> **Gang-Ort** (`tasks.shop_id`) bleibt nur für Einkaufsgänge, an die sich Pakete hängen. «Ich bin
> bei …» zählt auch Aufgaben, der Ladenmodus hat den Abschnitt «Aufgaben hier». «Läden verwalten»
> heisst «Orte verwalten» und steht auch in den Einstellungen.

> **Hinweis (14.12.2026):** Die Kurzschrift («Milch 2l @coop bis fr») ist entfallen, im Erfassen wie
> auf der Besorgen-Seite (`docs/spec-diktat-aendern.md`, Paket K). Erfasst wird über das volle
> Formular oder per Diktat.

> **Hinweis (22.12.2026): Besorgen und Sendungen getrennt.** Wunsch: «Eine Sendung muss nicht
> zwingend mit einer Besorgung verknüpft sein. Oder eine Besorgung muss nicht zwingend mit einer
> Sendung verknüpft sein.» Seither gilt (wo Abschnitte unten anderes sagen, gilt dieser Hinweis):
>
> - **Eigener Bereich «Sendungen»** (`/sendungen`, `views/ShipmentsView.vue`, Reiter Abholbereit /
>   Erwartet / Verschicken / Erledigt in `?status=`). Am Computer ein Eintrag in der Seitenleiste
>   neben «Besorgen»; auf dem Handy bleibt die Bodenleiste Aktuell · Aufgaben · Termine · Besorgen ·
>   Mehr, «Sendungen» steht zuoberst im «Mehr» (und «Mehr» ist markiert, solange man dort ist).
>   `/besorgen/sendungen` und `/besorgen/liste` leiten weiter (Abfrage bleibt). **Besorgen** zeigt
>   nur noch die Einkaufsliste; die Reiterleiste Liste | Sendungen ist weg. Die Karte auf «Aktuell»
>   heisst «Besorgen und Sendungen» und führt «Zu den Sendungen», sobald ein Paket darauf steht.
>   Suche, Benachrichtigungen, Kalender und Diktat öffnen Sendungen wie bisher im gemeinsamen
>   Dialog-Wirt (keine Adresse); die Echtzeit-Auffrischung hängt an den Abfrageschlüsseln, nicht an
>   der Route.
> - **Verknüpfung freiwillig.** Bestehende Verknüpfungen (`shipment_items`) bleiben, ebenso «eine
>   angekommene Sendung hakt ihre Artikel ab» und «besorgt erst, wenn alle Pakete da sind» — beides
>   nur, wo Artikel verknüpft sind. Im **Sendungsformular** steht der Abschnitt «Artikel» zuunterst
>   (nach der Notiz) und ist zu, solange keiner verknüpft ist («Artikel verknüpfen» klappt die
>   Auswahl auf); eine Karte zeigt Artikel nur, wenn welche da sind. **«Bestellt bei …»**
>   (`OrderDialog`) setzt ohne Haken bei **«Paket als Sendung verfolgen»** die gewählten **offenen**
>   Artikel auf **«bestellt»** (eigener Zustand, siehe nächster Hinweis). Mit dem Haken erscheinen
>   Bestellnummer, Versanddienst, Sendungsnummer, «Erwartet am» und «Menge in diesem Paket», und es
>   entsteht wie bisher eine erwartete Sendung («Sendung erfassen»).
> - **Erfassen:** neue Sendungen und Besorgungen entstehen per Diktat oder unter «Manuell»
>   (`docs/spec-erfassen.md`, 20); «+ Neu» wählt keine Art mehr vor.

> **Hinweis (22.12.2026, später am Tag): Eigener Zustand «bestellt».** Entscheid: «Bestellt bei …»
> ohne Sendung hakt nicht mehr als besorgt ab, sondern markiert als bestellt. Seither gilt (wo
> Abschnitte unten oder der Hinweis davor anderes sagen, gilt dieser Hinweis):
>
> - **Modell:** `ITEM_STATES` = `OPEN`, `ORDERED`, `ON_THE_WAY`, `READY`, `ACQUIRED`,
>   `RETURNING`. Wie «besorgt» ist «bestellt» eine **Tatsache**, kein abgelegter Zustand:
>   Migration `1788690000000-OrderedItems` legt `procurement_items.ordered_at timestamptz` und
>   `ordered_shop_id uuid` an (CHECK `ck_procurement_items_ordered`: Ort nur mit «seit»;
>   Fremdschlüssel `(ordered_shop_id, workspace_id)` → `shops` mit
>   `ON DELETE SET NULL (ordered_shop_id)`, nur in der Migration). `itemState` rechnet `ORDERED`,
>   wenn nichts Stärkeres gilt (Vorrang: zurück, besorgt, bereit, unterwegs, **bestellt**, offen) und die
>   Bestellung seit dem letzten «auf die Liste» besteht (`ordered_at >= listed_at`,
>   `isOrderRelevant`; in SQL `orderedItemCondition`). Wieder auflisten (`relist`, gleicher Name
>   neu erfassen, Rücksendung mit Ersatz) erledigt eine alte Bestellung so von selbst. **Abhaken
>   lässt `ordered_at` stehen**: Haken zurück (auch Rückgängig im Diktat) zeigt wieder «bestellt».
>   Keine Datenübernahme: früher über «Bestellt bei …» Abgehaktes bleibt besorgt.
> - **API:** `POST /procurement/items/order` (`orderItemsSchema`: `itemIds` 1…100, `ordered`,
>   `shopId?` nur mit `ordered: true` und nie leer, `orderedAt?` für das Rückgängig von «Wieder
>   offen», `ifOrderedAt?` nur mit `ordered: false`) → `orderItemsResultSchema`
>   `{ items, changedItemIds }`. Idempotent über den Zielzustand: `ordered: true` trifft nur
>   `OPEN` (schon Bestelltes behält Ort und «seit»), `ordered: false` nur zählende, nicht besorgte
>   Bestellungen; mit `ifOrderedAt` (Rückgängig von «Bestellt bei …») nur die mit genau diesem
>   «seit», eine inzwischen anderswo neu gesetzte Bestellung bleibt. Der Papierkorb zählt beim Ort
>   auch Artikel, die dort bestellt sind («noch gebraucht»). Ganz oder gar nicht: ein fehlender oder fremder Artikel ergibt 404, doppelt 400,
>   VIEWER 403. Verlauf `ordered` / `unordered`. Abhaken aus «bestellt» geht wie immer über
>   `/acquire`. Das Artikel-DTO hat neu `orderedAt`, `orderedShopId`, `orderedShopName` (nur
>   gesetzt, solange die Bestellung zählt; Ort im Papierkorb → `null`). Alte Clients: alle
>   bisherigen Felder und Endpunkte bleiben; sie sehen bestellte Artikel als nicht besorgt.
> - **Was nicht mehr zählt:** Bestellte Artikel sind nicht «zu kaufen»: nicht im Ladenmodus, nicht
>   in den Zahlen von «Ich bin bei …» und der Orte (`openItemCount`), nicht in Ladenkarten und
>   Hinweisen auf «Aktuell», nicht bei «Vervollständigen» (V1 zählt nur `OPEN`), nicht im Zähler
>   des Einkaufsgangs (`shop_open_item_count`). Sie bleiben in der Liste (`GET /procurement/items`,
>   Filter `states: ['ORDERED']`), in der Suche («bestellt»), für Diktat-Duplikate und die
>   Ziel-Suche des Diktats («erledigt» hakt ab, Rückgängig stellt «bestellt» wieder her; kein
>   Schema-Umbau).
> - **Oberfläche:** «Bestellt bei …» ohne Haken: Händler bleibt wählbar (vorbelegt nur mit dem
>   gemeinsamen Hauptort der Auswahl, sonst «Kein Händler»; den ersten Online-Ort gibt es nur fürs
>   Paket), Knopf **«Als bestellt markieren»**, Meldung «Bestellt» mit Rückgängig (nur für
>   `changedItemIds`, mit `ifOrderedAt`). Die Einkaufsliste
>   zeigt Bestelltes grau im eigenen, offenen Abschnitt **«Bestellt»** nach den Ortsgruppen (Zeile
>   «bestellt bei Digitec · seit gestern», Haken → besorgt, Knopf «Wieder offen» mit Rückgängig, das
>   Ort und «seit» zurückbringt). Der Artikel-Dialog zeigt den Zustand und «Wieder offen».

Grundlage: `docs/entwurf-beschaffung-sendungen.md` samt «Entscheidungen (Luca, 01.12.2026)» und
der früher genehmigte Grundentwurf der Einkaufsliste. Dieses Dokument legt **jede Schnittstelle**
fest, damit mehrere Leute parallel bauen können, ohne sich abzusprechen. Wo der Entwurf offen oder
mit dem Code unvereinbar war, steht **«Entscheid:»** – diese Stellen prüft die Leitung.

Sprache der Oberfläche: de-CH, **nie ß** («gross», «schliessen», «heisst»). Zeitzone
`Europe/Zurich` (`APP_TIMEZONE`). Alle Datumsfelder ohne Uhrzeit sind `PlainDate` (`JJJJ-MM-TT`).

---

## 0. Leitplanken und Befunde aus dem Code

Diese Punkte gelten für alle Pakete.

- **Mandant:** jede Abfrage läuft über `AccessScopeService.forUser(ctx[, manager])`. Lesen fremder
  Objekte → `assertCanRead` → **404**. Schreiben → `assertCanWrite` → **404** (fremd) bzw.
  **403** (`VIEWER`). Referenzen im Rumpf (`shopId`, `itemId`, `taskId`, `eventId`, …), die im
  eigenen Mandanten fehlen oder gelöscht sind → **404** mit «Diesen Laden/Artikel/… gibt es nicht.»
  (wie `setTags`/`loadWritable` heute).
- **Schreiben** immer über `ChangeFeedService.inTransaction(wc => …)` und
  `changeFeed.record(ctx, wc, entry)` (Verlauf + Realtime-Zeiger in derselben Transaktion). Folgen,
  die eine Handlung an **anderen** Objekten auslöst, laufen mit `systemWriteContext(wc)` (Herkunft
  `SYSTEM`).
- **DATE-Spalten:** der Typparser 1082 ist bereits global überschrieben
  (`backend/src/database/data-source.ts`, `pgTypes.setTypeParser(1082, v => v)`); DATE kommt als
  Zeichenkette. Entitäten deklarieren `@Column({ type: 'date' }) x: string | null`. Keine
  `Date`-Objekte für reine Kalenderdaten.
- **TypeORM:** bedingte Massenänderungen nie mit `repo.update({ x: IsNull() })` – Query-Builder oder
  rohes SQL (Repo-Gedächtnis). `softDelete` ist ok.
- **`updated_at`:** Es gibt **keinen** Trigger; nur TypeORM (`save`/`update`) setzt die Spalte.
  Jedes rohe `UPDATE` auf `shops`, `procurement_items`, `procurement_item_shops`, `shipments`
  setzt deshalb ausdrücklich `updated_at = now()`. Rohe `UPDATE`s der Folgen auf `tasks`/`events`
  ebenso – **ausser** `syncGeneratedTaskDeadline`.
  **Entscheid:** Ein Nachziehen der Deadline durch das System ist **keine** Berührung.
  «Unberührt» heisst überall wie in `removeUntouchedSuccessor`: `updated_at − created_at ≤ 1 s`,
  keine Zeitblöcke (Ausnahme siehe 3.4, `planSlot`), keine Kommentare, keine offenen Schritte.
- **Sperr-Reihenfolge (gegen Verklemmungen), überall gleich:** Graph-Sperre des Mandanten →
  Elternaufgabe → Aufgabe → Termin → Sendung(en) nach Id → Artikel nach Id, jeweils `SELECT … FOR UPDATE`. (Die Elternaufgabe seit den
  Schritten vom 24.12.2026: Ist der Gang ein Schritt, schliesst oder öffnet seine Sendung sie
  vielleicht mit, `docs/entwurf-mehrteilige-aufgaben.md`, 17. Die Graph-Sperre seit der Wartezeit: Wer
  mehr als eine Aufgabe schreibt, nimmt sie zuerst, ebenda, 18.) `TasksService.complete` sperrt heute schon
  zuerst die Aufgabe; ein Pfad, der bei der Sendung beginnt (von Hand erledigt, PATCH, DELETE),
  liest `task_id`/`event_id` zuerst **ohne** Sperre, sperrt dann Aufgabe und Termin, danach die
  Sendung, und prüft, dass `task_id`/`event_id` noch dieselben sind (sonst einmal von vorn).
- **Luxon:** Wanduhrzeiten nur über `resolveWallClock` (`shared/src/time/wall-clock.ts`), Tagesgrenzen
  über `startOfLocalDay`/`endOfLocalDayExclusive` (`shared/src/time/timezone.ts`).
- **Befund 1 – Aufgaben haben keinen festen Rhythmus.** `ck_recurrence_series_task_mode` erlaubt für
  Aufgaben nur `AFTER_COMPLETION`, und Aufgaben-Instanzen sind **echte Zeilen** (nicht virtuell).
  Der Entwurf nahm virtuelle Aufgaben-Instanzen an.
  **Entscheid:** «jeden Do, 17:30» wird als `AFTER_COMPLETION`-Serie (Einheit `WEEK`) plus neuem
  Prototyp-Feld `planSlot` gebaut (Wochentag-Einrastung und Zeitblock für den Nachfolger, siehe 2.4
  und 3.6). Es kommt **kein** RRULE für Aufgaben. `TaskPrototype.shopId` bleibt Pflicht, weil der
  Nachfolger aus dem Prototyp entsteht. «Materialisieren» betrifft nur Termine; Lieferfenster sind
  immer Einzeltermine (siehe 3.5, Lieferfenster).
  **Achtung, Verhaltensunterschied (Leitung bestätigen):** Es gibt immer nur **eine** offene Instanz.
  Wird der Donnerstag verpasst, entsteht kein neuer Donnerstag, bis der alte Einkauf abgehakt ist
  (er steht bis dahin als überfällig in «Fällig»). Beim Abhaken rastet der Nachfolger wieder auf
  den Rhythmus ein (2.4). «Jeden Do» ist also ein Rhythmus nach Erledigung, kein starrer Kalender.
- **Befund 2 – Suche** ist kein eigener Dienst: `tasks`/`events` haben generierte
  `search_tsv`-Spalten, die Listen-Endpunkte filtern mit `query`, und `SearchView.vue` ruft beide
  Listen auf. Artikel und Sendungen bekommen dasselbe Muster.
- **Befund 3 – Papierkorb** kennt seine Typen nur im Backend (`TrashEntityType` in
  `trash.service.ts`, Zod-Schema in `trash.controller.ts`). Das Schema wandert nach `shared`.

---

## 1. Migration

**Eine Datei:** `backend/src/database/migrations/1788580000000-Procurement.ts`, Klasse
`Procurement1788580000000`, `name = 'Procurement1788580000000'`. Kopfkommentar im Stil der
bestehenden Migrationen. PostgreSQL ≥ 15 ist Voraussetzung (Dev und Tests laufen auf 18).

**Entscheid:** Fremdschlüssel mit `ON DELETE SET NULL` sind **zusammengesetzt und mandantensicher**
und nennen die zu leerende Spalte (`ON DELETE SET NULL (shop_id)`, ab PG 15). So bleibt
`workspace_id` stehen (das Problem, das im Kopf von `1788520000000-Recurrence.ts` beschrieben ist).
Das weicht bewusst von der bisherigen Repo-Regel ab (einspaltiger FK für `SET NULL`, siehe
`activity-log.entity.ts`). TypeORM kann `SET NULL (spalte)` nicht ausdrücken: diese Fremdschlüssel
stehen **nur** in der Migration, die Entitäten führen die Spalten als schlichte `@Column` ohne
`@ManyToOne` und mit einem Kommentar, der auf die Migration verweist. `pnpm db:generate` meldet
für diese FKs eine Abweichung; das ist bekannt und wird nicht «repariert». Fallback, falls es doch
stört: einspaltiger FK plus Prüfung im Dienst.

**Entscheid:** Verbindungstabellen (`procurement_item_shops`, `shipment_items`) haben **kein**
`deleted_at`; sie hängen per `CASCADE` an ihren Eltern und gehen beim endgültigen Löschen mit.

### 1.1 `shops`

```sql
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
);
CREATE UNIQUE INDEX ux_shops_name ON shops (workspace_id, lower(name)) WHERE deleted_at IS NULL;
```

### 1.2 `procurement_items`

```sql
CREATE TABLE procurement_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  name         text NOT NULL,
  quantity     text,
  note         text,
  needed_by    date,
  acquired_at  timestamptz,
  -- Wann der Artikel (wieder) auf die Liste kam. Erledigte Sendungen von davor zählen nicht mehr.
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
  CONSTRAINT ck_procurement_items_quantity_length CHECK (quantity IS NULL OR length(quantity) <= 50),
  CONSTRAINT ck_procurement_items_note_length CHECK (note IS NULL OR length(note) <= 2000),
  CONSTRAINT ux_procurement_items_workspace_id_id UNIQUE (workspace_id, id)
);
CREATE INDEX ix_procurement_items_open ON procurement_items (workspace_id, listed_at)
  WHERE deleted_at IS NULL AND acquired_at IS NULL;
CREATE INDEX ix_procurement_items_acquired ON procurement_items (workspace_id, acquired_at DESC)
  WHERE deleted_at IS NULL AND acquired_at IS NOT NULL;
CREATE INDEX ix_procurement_items_name ON procurement_items (workspace_id, lower(name))
  WHERE deleted_at IS NULL;
CREATE INDEX ix_procurement_items_search ON procurement_items USING GIN (search_tsv);
```

**Entscheid:** `listed_at` ist neu (nicht im Entwurf). Ohne sie würde «wieder auf die Liste» einen
Artikel sofort wieder als besorgt gelten lassen, weil seine alten Sendungen erledigt sind.

### 1.3 `procurement_item_shops`

```sql
CREATE TABLE procurement_item_shops (
  item_id      uuid NOT NULL,
  shop_id      uuid NOT NULL,
  workspace_id uuid NOT NULL,
  position     smallint NOT NULL,          -- 0 = Hauptladen (bestimmt die Gruppe)
  price_rappen integer,
  url          text,
  walk_rank    double precision,           -- gelernte Gangreihenfolge in diesem Laden
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_procurement_item_shops PRIMARY KEY (item_id, shop_id),
  CONSTRAINT fk_procurement_item_shops_item_id_workspace_id
    FOREIGN KEY (item_id, workspace_id) REFERENCES procurement_items (id, workspace_id) ON DELETE CASCADE,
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
);
CREATE INDEX ix_procurement_item_shops_shop ON procurement_item_shops (shop_id);
```

### 1.4 `shipments`

```sql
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
  task_generated boolean NOT NULL DEFAULT false,    -- Aufgabe wurde für diese Sendung erzeugt (Folge 6)
  done_at        timestamptz,                       -- IN: erhalten, OUT: abgegeben
  done_via       text,                              -- MANUAL | TASK | EVENT
  done_effects   jsonb,                             -- was «erledigt» ausgelöst hat (für Rückgängig)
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
    FOREIGN KEY (shop_id, workspace_id) REFERENCES shops (id, workspace_id) ON DELETE SET NULL (shop_id),
  CONSTRAINT fk_shipments_pickup_shop_id_workspace_id
    FOREIGN KEY (pickup_shop_id, workspace_id) REFERENCES shops (id, workspace_id)
    ON DELETE SET NULL (pickup_shop_id),
  CONSTRAINT fk_shipments_event_id_workspace_id
    FOREIGN KEY (event_id, workspace_id) REFERENCES events (id, workspace_id) ON DELETE SET NULL (event_id),
  CONSTRAINT fk_shipments_task_id_workspace_id
    FOREIGN KEY (task_id, workspace_id) REFERENCES tasks (id, workspace_id) ON DELETE SET NULL (task_id),
  CONSTRAINT ck_shipments_direction CHECK (direction IN ('IN', 'OUT')),
  CONSTRAINT ck_shipments_out_kind
    CHECK ((direction = 'OUT') = (out_kind IS NOT NULL) AND (out_kind IS NULL OR out_kind IN ('RETURN', 'SEND'))),
  CONSTRAINT ck_shipments_title_length CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  CONSTRAINT ck_shipments_order_ref_length CHECK (order_ref IS NULL OR length(order_ref) <= 200),
  CONSTRAINT ck_shipments_carrier_length CHECK (carrier IS NULL OR length(carrier) <= 100),
  CONSTRAINT ck_shipments_tracking_length CHECK (tracking IS NULL OR length(tracking) <= 2000),
  CONSTRAINT ck_shipments_note_length CHECK (note IS NULL OR length(note) <= 5000),
  CONSTRAINT ck_shipments_in_only
    CHECK (direction = 'IN' OR (expected_on IS NULL AND event_id IS NULL AND ready_at IS NULL AND pickup_until IS NULL)),
  CONSTRAINT ck_shipments_out_only CHECK (direction = 'OUT' OR send_by IS NULL),
  CONSTRAINT ck_shipments_replace CHECK (NOT replace_needed OR out_kind = 'RETURN'),
  CONSTRAINT ck_shipments_expected_xor_event CHECK (expected_on IS NULL OR event_id IS NULL),
  CONSTRAINT ck_shipments_done_via
    CHECK ((done_at IS NULL) = (done_via IS NULL) AND (done_via IS NULL OR done_via IN ('MANUAL', 'TASK', 'EVENT'))),
  CONSTRAINT ck_shipments_done_effects
    CHECK (done_effects IS NULL OR (done_at IS NOT NULL AND jsonb_typeof(done_effects) = 'object')),
  CONSTRAINT ux_shipments_workspace_id_id UNIQUE (workspace_id, id)
);
CREATE INDEX ix_shipments_open ON shipments (workspace_id, direction)
  WHERE deleted_at IS NULL AND done_at IS NULL;
CREATE INDEX ix_shipments_done ON shipments (workspace_id, done_at DESC, id DESC)
  WHERE deleted_at IS NULL AND done_at IS NOT NULL;
CREATE INDEX ix_shipments_task ON shipments (task_id) WHERE task_id IS NOT NULL;
CREATE UNIQUE INDEX ux_shipments_event ON shipments (event_id)
  WHERE event_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX ix_shipments_order_ref ON shipments (workspace_id, lower(order_ref))
  WHERE order_ref IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX ix_shipments_shop ON shipments (shop_id) WHERE shop_id IS NOT NULL;
CREATE INDEX ix_shipments_pickup_shop ON shipments (pickup_shop_id) WHERE pickup_shop_id IS NOT NULL;
CREATE INDEX ix_shipments_search ON shipments USING GIN (search_tsv);
```

**Entscheid:** `return_until` heisst gemäss Entscheidung `send_by`. Neu ist `out_kind`
(`RETURN` | `SEND`), damit «Ersatz nötig» nur bei Rücksendungen möglich ist. Neu sind ausserdem
`task_generated`, `done_via` und `done_effects` – sie machen die Folgen 3–7 rückgängig machbar,
ohne zu raten, was ein «erledigt» ausgelöst hat.

### 1.5 `shipment_items`

```sql
CREATE TABLE shipment_items (
  shipment_id   uuid NOT NULL,
  item_id       uuid NOT NULL,
  workspace_id  uuid NOT NULL,
  quantity_note text,
  created_at    timestamptz NOT NULL DEFAULT now(),   -- «verknüpft seit», für listed_at-Vergleich
  CONSTRAINT pk_shipment_items PRIMARY KEY (shipment_id, item_id),
  CONSTRAINT fk_shipment_items_shipment_id_workspace_id
    FOREIGN KEY (shipment_id, workspace_id) REFERENCES shipments (id, workspace_id) ON DELETE CASCADE,
  CONSTRAINT fk_shipment_items_item_id_workspace_id
    FOREIGN KEY (item_id, workspace_id) REFERENCES procurement_items (id, workspace_id) ON DELETE CASCADE,
  CONSTRAINT fk_shipment_items_workspace_id
    FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
  CONSTRAINT ck_shipment_items_quantity_note CHECK (quantity_note IS NULL OR length(quantity_note) <= 100)
);
CREATE INDEX ix_shipment_items_item ON shipment_items (item_id);
```

### 1.6 Änderungen am Bestand (gleiche Migration)

```sql
-- Aufgaben: der Laden eines Einkaufs
ALTER TABLE tasks ADD COLUMN shop_id uuid;
ALTER TABLE tasks ADD CONSTRAINT fk_tasks_shop_id_workspace_id
  FOREIGN KEY (shop_id, workspace_id) REFERENCES shops (id, workspace_id) ON DELETE SET NULL (shop_id);
CREATE INDEX ix_tasks_shop ON tasks (workspace_id, shop_id)
  WHERE shop_id IS NOT NULL AND deleted_at IS NULL AND completed_at IS NULL;

-- Termine: «belegt keine Zeit»
ALTER TABLE events ADD COLUMN busy boolean NOT NULL DEFAULT true;

-- Verlauf
ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_entity_type;
ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_entity_type
  CHECK (entity_type IN ('TASK', 'EVENT', 'COMMENT', 'EVENT_SERIES', 'AUTOMATION_RULE', 'TEMPLATE',
                         'SHOP', 'PROCUREMENT_ITEM', 'SHIPMENT'));

-- Benachrichtigungen dürfen auf eine Sendung zeigen
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_link_type;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_link_type
  CHECK (link_entity_type IS NULL OR link_entity_type IN ('TASK', 'EVENT', 'SHIPMENT'));

-- Prototypen nachziehen (alte jsonb-Zeilen kennen die Felder nicht)
UPDATE recurrence_series SET prototype = prototype || '{"busy": true}'::jsonb
 WHERE entity_type = 'EVENT' AND NOT prototype ? 'busy';
UPDATE recurrence_series SET prototype = prototype || '{"shopId": null, "planSlot": null}'::jsonb
 WHERE entity_type = 'TASK' AND NOT prototype ? 'shopId';
```

`typeorm_metadata`: je eine Zeile `('GENERATED_COLUMN', current_database(), 'public', <tabelle>,
'search_tsv', <ausdruck>)` für `procurement_items` und `shipments` – wie in
`1788490000000-Planning.ts`. Die Migration schreibt den Ausdruck **nicht von Hand**, sondern
übernimmt die von PostgreSQL normalisierte Form direkt:

```sql
INSERT INTO typeorm_metadata (type, database, schema, "table", name, value)
SELECT 'GENERATED_COLUMN', current_database(), 'public', c.relname, 'search_tsv',
       pg_get_expr(d.adbin, d.adrelid)
  FROM pg_attrdef d
  JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
  JOIN pg_class c ON c.oid = d.adrelid
 WHERE a.attname = 'search_tsv' AND c.relname IN ('procurement_items', 'shipments');
```

Das `asExpression` der Entität muss trotzdem wortgleich dieselbe Form tragen; P0 liest sie nach
dem ersten Lauf mit `SELECT value FROM typeorm_metadata WHERE name = 'search_tsv'` ab. Erwartete
Form für die Artikel: `to_tsvector('german_unaccent'::regconfig, ((COALESCE(name, ''::text) ||
' '::text) || COALESCE(note, ''::text)))`.

**down():** Werte `SHIPMENT`/`SHOP`/`PROCUREMENT_ITEM` in `activity_log` und `notifications`
löschen, CHECKs auf den alten Stand, `typeorm_metadata`-Zeilen löschen, `events.busy`,
`tasks.shop_id` (samt FK und Index) entfernen, Prototyp-Schlüssel `busy`, `shopId`, `planSlot`
mit `prototype - 'busy'` usw. entfernen, Tabellen in der Reihenfolge `shipment_items`,
`shipments`, `procurement_item_shops`, `procurement_items`, `shops` löschen.

### 1.7 Entitäten (Paket 0)

| Datei                                                | Klasse(n)                                                                                                                                       | Hinweise                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/procurement/shop.entity.ts`             | `Shop extends SoftDeletableEntity`                                                                                                              | `@Unique('ux_shops_workspace_id_id', ['workspaceId','id'])`, alle `@Check` wortgleich zur Migration, `@Index('ux_shops_name', { synchronize: false })`                                                                                                                           |
| `backend/src/procurement/procurement-item.entity.ts` | `ProcurementItem extends SoftDeletableEntity`, `ProcurementItemShop` (eigene Klasse mit zwei `@PrimaryColumn`, erbt **nicht** von `BaseEntity`) | `neededBy: string \| null` (`type: 'date'`), `searchTsv` mit `asExpression` wie bei `Task`                                                                                                                                                                                       |
| `backend/src/procurement/shipment.entity.ts`         | `Shipment extends SoftDeletableEntity`, `ShipmentItem` (zwei `@PrimaryColumn`, erbt **nicht** von `BaseEntity`: keine `id`, kein `updated_at`)  | `CASCADE`-FKs als zusammengesetzte `@ManyToOne` + `@JoinColumn([...])`; die `SET NULL (spalte)`-FKs (`shop_id`, `pickup_shop_id`, `event_id`, `task_id`) als schlichte `@Column` (siehe Abschnitt 1). **Nie** Relationsobjekte zuweisen (sonst nullt TypeORM `workspace_id` mit) |
| `backend/src/tasks/task.entity.ts`                   | `Task.shopId: string \| null`                                                                                                                   | schlichte `@Column` (FK nur in der Migration), `@Index('ix_tasks_shop', { synchronize: false })`                                                                                                                                                                                 |
| `backend/src/events/event.entity.ts`                 | `Event.busy: boolean`                                                                                                                           | `default: true`                                                                                                                                                                                                                                                                  |
| `backend/src/activity/activity-log.entity.ts`        | `ACTIVITY_ENTITY_TYPES` + `'SHOP','PROCUREMENT_ITEM','SHIPMENT'`                                                                                | `@Check` angleichen                                                                                                                                                                                                                                                              |
| `backend/src/notifications/notification.entity.ts`   | `@Check('ck_notifications_link_type', …)` angleichen; TS-Typ von `linkEntityType` auf `NotificationLinkType \| null`                            | `NotificationRow` in `notifications.service.ts` zieht B4 nach                                                                                                                                                                                                                    |
| `backend/src/database/data-source.ts`                | `ENTITIES` + `Shop, ProcurementItem, ProcurementItemShop, Shipment, ShipmentItem`                                                               |                                                                                                                                                                                                                                                                                  |

---

## 2. Shared (`@planner/shared`)

Paket 0 besitzt **alle** Dateien in `shared/`. Nach Paket 0 ist `shared` eingefroren; Änderungen
nur über die Leitung.

### 2.1 Dateiliste

| Datei                                                                                                                                                   | Inhalt                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `shared/src/constants.ts` (ändern)                                                                                                                      | neue Aufzählungen, siehe 2.2                                                                                    |
| `shared/src/procurement/state.ts` (neu)                                                                                                                 | `shipmentDate`, `shipmentState`, `isShipmentLate`, `shipmentEventDate`, `itemState`, `nextWalkRank`, Konstanten |
| `shared/src/procurement/plan.ts` (neu)                                                                                                                  | `PlanSlot`, `nextShopTripDate`, `describePlanSlot`, `tripDateOf`                                                |
| `shared/src/procurement/shorthand.ts` (neu)                                                                                                             | `parseDateWord`, `parseItemShorthand`, `parseShipmentShorthand`, `matchShop`                                    |
| `shared/src/procurement/titles.ts` (neu)                                                                                                                | `defaultShipmentTitle`, `errandTaskTitle`, `shopTripTitle`                                                      |
| `shared/src/procurement/hints.ts` (neu)                                                                                                                 | `computeProcurementHints`, `summarizeProcurement`                                                               |
| `shared/src/contracts/procurement.ts` (neu)                                                                                                             | alle Zod-Verträge, siehe 2.5                                                                                    |
| `shared/src/contracts/trash.ts` (neu)                                                                                                                   | `TRASH_ENTITY_TYPES`, `TRASH_PATHS`, `trashEntrySchema`                                                         |
| `shared/src/contracts/tasks.ts`, `events.ts`, `notifications.ts`, `realtime.ts` (ändern)                                                                | siehe 2.6                                                                                                       |
| `shared/src/recurrence/prototype.ts` (ändern)                                                                                                           | `EventPrototype.busy`, `TaskPrototype.shopId`, `TaskPrototype.planSlot`                                         |
| `shared/src/events/occupancy.ts`, `shared/src/capacity/day-load.ts` (ändern)                                                                            | `busy`, siehe 2.7                                                                                               |
| `shared/src/notifications/briefing.ts` (ändern)                                                                                                         | Besorgen-Zeile, siehe 2.7                                                                                       |
| `shared/src/index.ts` (ändern)                                                                                                                          | Exporte aller neuen Dateien                                                                                     |
| Tests: `shared/src/procurement/{state,plan,shorthand,titles,hints}.test.ts`, Anpassungen in `occupancy.test.ts`, `day-load.test.ts`, `briefing.test.ts` | siehe Abschnitt 5                                                                                               |

### 2.2 Konstanten (`constants.ts`)

```ts
export const SHOP_KINDS = ['STORE', 'ONLINE'] as const;                    export type ShopKind
export const SHIPMENT_DIRECTIONS = ['IN', 'OUT'] as const;                 export type ShipmentDirection
export const SHIPMENT_OUT_KINDS = ['RETURN', 'SEND'] as const;             export type ShipmentOutKind
export const SHIPMENT_STATES = ['EXPECTED', 'READY', 'OVERDUE', 'TO_SEND', 'DONE'] as const; export type ShipmentState
export const SHIPMENT_DONE_VIA = ['MANUAL', 'TASK', 'EVENT'] as const;     export type ShipmentDoneVia
export const ITEM_STATES = ['OPEN', 'ORDERED', 'ON_THE_WAY', 'READY', 'ACQUIRED', 'RETURNING'] as const; export type ItemState
export const SHIPMENT_TABS = ['READY', 'EXPECTED', 'TO_SEND', 'DONE'] as const; export type ShipmentTab
export const SHIPMENT_CHIP_KINDS = ['EXPECTED', 'PICKUP_UNTIL', 'SEND_BY'] as const; export type ShipmentChipKind
export const PROCUREMENT_HINT_KINDS =
  ['EXPECTED_TODAY', 'OVERDUE', 'PICKUP_DUE', 'SEND_DUE', 'NEEDED_UNPLANNED'] as const; export type ProcurementHintKind
export const NOTIFICATION_LINK_TYPES = ['TASK', 'EVENT', 'SHIPMENT'] as const; export type NotificationLinkType
```

**Entscheid:** Zustand `TO_RETURN` des Entwurfs heisst `TO_SEND`, Marke `RETURN_UNTIL` heisst
`SEND_BY`, Hinweis `RETURN_DUE` heisst `SEND_DUE` – weil OUT jetzt auch Geschenke umfasst.

### 2.3 Reine Logik: Zustände (`procurement/state.ts`)

```ts
export const SHIPMENT_OVERDUE_DAYS = 3
export const PROCUREMENT_LOOKAHEAD_DAYS = 2 // Abholen/Aufgeben: Hinweis ab 2 Tage vor der Frist
export const NEEDED_LOOKAHEAD_DAYS = 3 // needed_by: Hinweis ab 3 Tage vorher
export const ERRAND_TASK_MINUTES = 15
export const DEFAULT_SHOP_TRIP_MINUTES = 60

export interface ShipmentStateInput {
  direction: ShipmentDirection
  doneAt: string | Date | null
  readyAt: string | Date | null
  expectedOn: PlainDate | null
  pickupUntil: PlainDate | null
  sendBy: PlainDate | null
}
/** Der Tag eines Lieferfenster-Termins: ganztägig das startDate, sonst der lokale Tag von startsAt. */
export function shipmentEventDate(
  event: { isAllDay: boolean; startDate: PlainDate | null; startsAt: string | Date } | null,
  zone?: string,
): PlainDate | null
/** IN: Termin-Tag vor expected_on. OUT: send_by. */
export function shipmentDate(s: ShipmentStateInput, eventDate: PlainDate | null): PlainDate | null
export function shipmentState(
  s: ShipmentStateInput,
  eventDate: PlainDate | null,
  today: PlainDate,
): ShipmentState
export function isShipmentLate(
  s: ShipmentStateInput,
  eventDate: PlainDate | null,
  today: PlainDate,
): boolean
```

Wahrheitstafel `shipmentState` (heute = 2026-12-01; erste passende Zeile gilt):

| #   | direction | doneAt  | readyAt  | Datum (`shipmentDate`)         | Ergebnis   |
| --- | --------- | ------- | -------- | ------------------------------ | ---------- |
| 1   | beliebig  | gesetzt | beliebig | beliebig                       | `DONE`     |
| 2   | OUT       | null    | –        | beliebig                       | `TO_SEND`  |
| 3   | IN        | null    | gesetzt  | beliebig                       | `READY`    |
| 4   | IN        | null    | null     | 2026-11-28 (Datum + 3 ≤ heute) | `OVERDUE`  |
| 5   | IN        | null    | null     | 2026-11-29                     | `EXPECTED` |
| 6   | IN        | null    | null     | null                           | `EXPECTED` |

`isShipmentLate`: `OVERDUE` → true; `READY` und `pickupUntil < heute` → true; `TO_SEND` und
`sendBy < heute` → true; sonst false.

```ts
export interface ItemStateInput {
  acquiredAt: string | Date | null
  listedAt: string | Date
}
export interface ItemShipmentLink {
  direction: ShipmentDirection
  outKind: ShipmentOutKind | null
  doneAt: string | Date | null
  readyAt: string | Date | null
  linkedAt: string | Date // shipment_items.created_at
}
export function itemState(item: ItemStateInput, links: readonly ItemShipmentLink[]): ItemState
/** Die relevanten IN-Verknüpfungen eines offenen Artikels sind alle erledigt (und es gibt mind. eine). */
export function allInboundDone(item: ItemStateInput, links: readonly ItemShipmentLink[]): boolean
export function nextWalkRank(previous: number | null, position: number): number
```

Aufrufer übergeben **nur Verknüpfungen zu nicht gelöschten Sendungen** (Mapper, Folgen, Abgleich);
eine Sendung im Papierkorb zählt für keinen Artikel. `itemState` berücksichtigt davon nur
**relevante** Verknüpfungen: offene (`doneAt = null`) immer, erledigte nur, wenn `linkedAt >=
listedAt`. Verknüpfungen `OUT/SEND` (Geschenk, Verschicken) zählen für den Artikelzustand **nie**.
Reihenfolge (erste zutreffende Zeile gilt):

| #   | Bedingung                                                     | Ergebnis     |
| --- | ------------------------------------------------------------- | ------------ |
| 1   | eine `OUT/RETURN`-Verknüpfung mit `doneAt = null`             | `RETURNING`  |
| 2   | `acquiredAt` gesetzt                                          | `ACQUIRED`   |
| 3   | eine IN-Verknüpfung mit `doneAt = null` und `readyAt` gesetzt | `READY`      |
| 4   | eine IN-Verknüpfung mit `doneAt = null`                       | `ON_THE_WAY` |
| 4a  | `orderedAt >= listedAt` (seit 22.12.2026, `isOrderRelevant`)  | `ORDERED`    |
| 5   | sonst                                                         | `OPEN`       |

«ACQUIRED erst, wenn alle IN-Sendungen erledigt sind» setzt die Folge 3 durch `acquired_at` durch,
nicht diese Funktion. `nextWalkRank(null, p) = p`, sonst `0.5 * previous + 0.5 * p`.

### 2.4 Einkauf einplanen (`procurement/plan.ts`)

```ts
export interface PlanSlot {
  weekdays: IsoWeekday[] // 1 = Mo … 7 = So, aufsteigend, ohne Doppel, min. 1
  startTime: string | null // 'HH:MM' oder null = ohne Uhrzeit
  durationMinutes: number // 5 … 1440
}
export function nextShopTripDate(p: {
  completedOn: PlainDate
  occurrenceOn: PlainDate | null // Tag der abgehakten Instanz (lokaler Tag von earliestStartAt)
  weekdays: readonly IsoWeekday[]
  intervalWeeks: number // 1 … 8
}): PlainDate
export function describePlanSlot(slot: PlanSlot, intervalWeeks: number): string
export function tripDateOf(
  t: {
    firstBlockStartsAt: string | Date | null
    earliestStartAt: string | Date | null
    latestEndAt: string | Date | null
  },
  zone?: string,
): PlainDate | null
```

`nextShopTripDate`: `ref = occurrenceOn ?? completedOn`, `basis = max(completedOn, ref)`. Ergebnis
= der früheste Tag `d > basis`, dessen ISO-Wochentag in `weekdays` liegt **und** dessen ISO-Woche
ein Vielfaches von `intervalWeeks` Wochen von der Woche von `ref` entfernt ist
(`(montag(d) − montag(ref)) / 7 mod intervalWeeks = 0`). Das Intervall gilt also **je Woche**: in
einer «Einkaufswoche» kommen alle gewählten Wochentage dran. Beispiele (2026-12-03 ist ein
Donnerstag, 2026-12-07 ein Montag):

| weekdays | interval | occurrenceOn | completedOn          | Ergebnis                   |
| -------- | -------- | ------------ | -------------------- | -------------------------- |
| [4]      | 1        | 2026-12-03   | 2026-12-03           | 2026-12-10                 |
| [4]      | 1        | 2026-12-03   | 2026-12-02 (zu früh) | 2026-12-10                 |
| [4]      | 1        | 2026-12-03   | 2026-12-05 (zu spät) | 2026-12-10                 |
| [4]      | 1        | 2026-12-03   | 2026-12-11           | 2026-12-17                 |
| [4]      | 2        | 2026-12-03   | 2026-12-03           | 2026-12-17                 |
| [4]      | 2        | 2026-12-03   | 2026-12-11 (spät)    | 2026-12-17                 |
| [1,4]    | 1        | 2026-12-07   | 2026-12-07           | 2026-12-10                 |
| [1,4]    | 2        | 2026-12-07   | 2026-12-07           | 2026-12-10 (gleiche Woche) |
| [1,4]    | 2        | 2026-12-10   | 2026-12-10           | 2026-12-21                 |

```ts
/** Beginn eines Zeitblocks: `date` + `startTime` als Wanduhrzeit, über `resolveWallClock`
 *  ({ year, month, day, hour, minute, second: 0 }) – nie Luxon `fromObject`. */
export function slotStart(date: PlainDate, startTime: string, zone?: string): Date
```

`describePlanSlot`: «jeden Do, 17:30», «jeden Mo und Do», «alle 2 Wochen am Sa, 09:00». Kürzel aus
`WEEKDAY_SHORT_DE = ['Mo','Di','Mi','Do','Fr','Sa','So']` (ebenfalls exportiert).

`tripDateOf` (Tag eines geplanten Gangs): lokaler Tag des frühesten Zeitblocks, sonst lokaler Tag
von `earliestStartAt`, sonst Tag der Deadline (`latestEndAt − 1 ms`), sonst `null` (= ungeplant).

### 2.5 Kurzschrift (`procurement/shorthand.ts`)

```ts
export interface DateWordMatch {
  date: PlainDate
  consumed: number
}
export function parseDateWord(
  tokens: readonly string[],
  index: number,
  today: PlainDate,
): DateWordMatch | null

export interface ParsedItemShorthand {
  name: string // leer → errors enthält 'Der Name fehlt.'
  quantity: string | null
  shopQueries: string[] // aus @-Tokens, in Reihenfolge (erstes = Hauptladen)
  neededBy: PlainDate | null
  errors: string[]
}
export function parseItemShorthand(text: string, today: PlainDate): ParsedItemShorthand

export type ShipmentShorthandKind = 'EXPECTED' | 'READY' | 'RETURN' | 'SEND'
export interface ParsedShipmentShorthand {
  kind: ShipmentShorthandKind
  direction: ShipmentDirection
  outKind: ShipmentOutKind | null
  title: string // Resttext, darf leer sein (dann defaultShipmentTitle)
  merchantQuery: string | null // Händler (shop_id)
  placeQuery: string | null // Abhol-/Abgabeort (pickup_shop_id)
  date: PlainDate | null // EXPECTED → expectedOn, READY → pickupUntil, RETURN/SEND → sendBy
  tracking: string | null
  replaceNeeded: boolean
}
export function parseShipmentShorthand(text: string, today: PlainDate): ParsedShipmentShorthand
/** Exakt (ohne Gross/Klein, Umlaute ä=ae usw.) > eindeutiger Präfix > null. */
export function matchShop(
  query: string,
  shops: ReadonlyArray<{ id: string; name: string }>,
): string | null
```

**Datumswörter** (Gross/Klein egal, `ä/ö/ü` = `ae/oe/ue`, Satzzeichen am Ende `,;` abgestreift):
`heute`, `morgen`, `übermorgen`; Wochentage `mo|mon|montag`, `di|die|dienstag`, `mi|mit|mittwoch`,
`do|don|donnerstag`, `fr|fre|freitag`, `sa|sam|samstag`, `so|son|sonntag`; Daten `12.12.`, `12.12`,
`12.12.26`, `12.12.2026`.
**Entscheid:** Ein Wochentag meint den nächsten solchen Tag **ab heute** (am Dienstag ist «di» heute).
Ein Datum ohne Jahr meint das nächste Vorkommen ab heute (am 01.12.2026 ist «30.11.» der 30.11.2027).
Ungültige Daten («31.02.») sind kein Datum und bleiben Text.
**Entscheid:** Ein Datumswort ohne «bis» zählt nur **am Ende** der Eingabe (sonst würde «so» in
«Paket so gross» zum Sonntag). «bis <Datum>» gilt überall.

**Artikel:** `@wort` → `shopQueries` (mehrere erlaubt); `bis <Datum>` → `neededBy`; die erste
Mengenangabe → `quantity`: `^\d+([.,]\d+)?(x|stk|stück|st|l|dl|cl|ml|kg|g|pkg|pack|dose|dosen|fl|flasche|flaschen)?$`
oder Zahl gefolgt von einer Einheit als eigenes Token («2 l» → «2 l»). Der Rest ist der Name.
Beispiele (heute = Di, 2026-12-01):

| Eingabe                       | name           | quantity | shopQueries     | neededBy   |
| ----------------------------- | -------------- | -------- | --------------- | ---------- |
| `Milch 2l @coop bis fr`       | Milch          | 2l       | [coop]          | 2026-12-04 |
| `4 Stühle @pfister`           | Stühle         | 4        | [pfister]       | null       |
| `Batterien AA @digitec @coop` | Batterien AA   | null     | [digitec, coop] | null       |
| `Brot bis morgen`             | Brot           | null     | []              | 2026-12-02 |
| `bis fr`                      | (leer, Fehler) | null     | []              | 2026-12-04 |

**Sendungen:** Schlüsselwort am Anfang bestimmt die Art: `abholen` / `abholschein` / `liegt bereit`
→ `READY` (IN); `retour` / `retoure` / `rücksendung` / `zurück` → `RETURN` (OUT); `schicken` /
`verschicken` / `senden` / `versenden` → `SEND` (OUT); sonst `EXPECTED` (IN). `@wort`: bei
`EXPECTED` Händler, bei `READY` Abholort (ein zweites `@` = Händler), bei `RETURN`/`SEND` Abgabeort.
Bei `RETURN` wird das erste freie Wort nach dem Schlüsselwort zum Händler (`merchantQuery`), bleibt
aber auch im Titel – **ausser** der Resttitel besteht nur aus diesem Wort; dann ist er leer, und der
Dienst nimmt `defaultShipmentTitle` («Rücksendung Zalando»). `ersatz` (nur `RETURN`) →
`replaceNeeded = true` und fällt aus dem Titel. Das Wort `paket` allein ergibt ebenfalls einen
leeren Titel. Tracking: ein Token `https?://…` oder `^[A-Z0-9.\-]{10,}$` mit mindestens 6 Ziffern.

| Eingabe                                  | kind     | merchant | place | date       | title                          |
| ---------------------------------------- | -------- | -------- | ----- | ---------- | ------------------------------ |
| `Paket @digitec do`                      | EXPECTED | digitec  | –     | 2026-12-03 | (leer)                         |
| `abholen @post bis 12.12.`               | READY    | –        | post  | 2026-12-12 | (leer)                         |
| `retour zalando bis 15.12. ersatz`       | RETURN   | zalando  | –     | 2026-12-15 | (leer → «Rücksendung Zalando») |
| `retour zalando Schuhe bis 15.12.`       | RETURN   | zalando  | –     | 2026-12-15 | zalando Schuhe                 |
| `verschicken Geschenk Mami @post bis fr` | SEND     | –        | post  | 2026-12-04 | Geschenk Mami                  |

**Unbekannte Läden** (`matchShop` → `null`): **Entscheid:** Die Schnellerfassung legt sie beim
Absenden als neuen Laden an (`kind = STORE`, Name = das `@`-Wort mit grossem Anfangsbuchstaben),
statt das Absenden zu sperren. `ShorthandPreview` zeigt solche Marken als «neuer Laden». Bei
mehrdeutigem Präfix (zwei Treffer) gilt dasselbe nicht: die Marke ist durchgestrichen («Laden nicht
eindeutig»), das `@`-Wort fällt beim Absenden weg.

### 2.6 Titel (`procurement/titles.ts`)

```ts
export function defaultShipmentTitle(p: {
  direction: ShipmentDirection
  outKind: ShipmentOutKind | null
  shopName: string | null
  itemNames: readonly string[]
}): string
// IN mit Artikeln: «Digitec: Monitor +2»; IN ohne Artikel: «Paket von Digitec» bzw. «Paket»;
// RETURN: «Rücksendung Zalando» bzw. «Rücksendung»; SEND: «Paket verschicken». Höchstens 300 Zeichen.
export function errandTaskTitle(
  direction: ShipmentDirection,
  outKind: ShipmentOutKind | null,
  placeName: string | null,
): string
// IN: «Paket abholen (Post Bahnhof)» bzw. «Paket abholen»; RETURN: «Rücksendung aufgeben (…)»; SEND: «Paket aufgeben (…)»
export function shopTripTitle(shopName: string): string // «Einkauf Coop»
```

### 2.7 Hinweise für Heute und Briefing (`procurement/hints.ts`)

```ts
export interface HintShipment {
  id: string
  title: string
  direction: ShipmentDirection
  state: ShipmentState
  date: PlainDate | null
  pickupUntil: PlainDate | null
  sendBy: PlainDate | null
  placeName: string | null
  /** Hängt an einer offenen, nicht gelöschten Aufgabe bzw. einem nicht gelöschten Termin. */
  coveredByTask: boolean
  coveredByEvent: boolean
}
export interface HintItem {
  id: string
  name: string
  state: ItemState
  neededBy: PlainDate | null
  shopIds: string[]
  mainShopName: string | null
}
export interface HintTrip {
  shopId: string
  tripDate: PlainDate
} // offene Aufgaben mit shop_id und tripDate ≥ heute
export function computeProcurementHints(
  input: {
    shipments: readonly HintShipment[]
    items: readonly HintItem[]
    trips: readonly HintTrip[]
  },
  today: PlainDate,
): ProcurementHintDto[]
export function summarizeProcurement(
  input: { shipments: readonly HintShipment[]; items: readonly HintItem[] },
  today: PlainDate,
): ProcurementSummaryDto
```

**Entscheid (einheitliche Unterdrückung):** Eine Sendung mit `coveredByTask` oder `coveredByEvent`
erzeugt **keinen** Hinweis und **keine** Kalendermarke – sie erscheint schon über die Aufgabe bzw.
den Termin. Regeln je Hinweis (Reihenfolge der Ausgabe = Reihenfolge der Tabelle, darin nach Datum):

| kind               | Bedingung                                                                                                        |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `OVERDUE`          | Zustand `OVERDUE`                                                                                                |
| `EXPECTED_TODAY`   | IN, Zustand `EXPECTED`, `date = heute`                                                                           |
| `PICKUP_DUE`       | Zustand `READY`, `pickupUntil ≠ null`, `pickupUntil ≤ heute + 2` (auch verpasste)                                |
| `SEND_DUE`         | Zustand `TO_SEND`, `sendBy ≠ null`, `sendBy ≤ heute + 2`                                                         |
| `NEEDED_UNPLANNED` | Artikel `OPEN`, `neededBy ≤ heute + 3`, und **kein** `HintTrip` mit `shopId ∈ shopIds` und `tripDate ≤ neededBy` |

`summarizeProcurement` (Briefing; **ohne** Unterdrückung): `dueItems` = Artikel `OPEN` mit
`neededBy ≤ heute`; `arrivingToday` = IN, Zustand `EXPECTED`, `date = heute`; `pickups` = Zustand
`READY`; `sendsDue` = `TO_SEND` mit `sendBy ≤ heute + 2`; `overdue` = Anzahl `OVERDUE`.

### 2.8 Verträge (`contracts/procurement.ts`)

Lokale Helfer wie in `events.ts`: `plainDate`, `isoDateTime`, dazu
`timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Erwartet wird eine Uhrzeit HH:MM.')`.
Ids sind `z.string()` wie im übrigen Code. Jeder Export hat seinen Typ `XDto`/`XRequest` per
`z.infer`. **Diese Datei darf `tasks.ts` und `events.ts` nicht importieren** (Ringbezug);
`events.ts` und `tasks.ts` importieren aus ihr.

```ts
export const shopKindSchema,
  shipmentDirectionSchema,
  shipmentOutKindSchema,
  shipmentStateSchema,
  itemStateSchema,
  shipmentTabSchema,
  shipmentDoneViaSchema // z.enum(...)

// ── Läden ──
export const shopSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: shopKindSchema,
  defaultMinutes: z.number().nullable(),
  openItemCount: z.number(), // Artikel OPEN, die diesen Laden an irgendeiner Stelle führen
  pickupCount: z.number(), // IN READY + OUT offen mit pickup_shop_id = Laden
  createdAt: z.string(),
  updatedAt: z.string(),
}) // ShopDto
export const createShopSchema = z.object({
  name: nameSchema.max(100),
  kind: shopKindSchema.optional(), // Vorgabe STORE
  defaultMinutes: z.number().int().min(5).max(1440).nullable().optional(),
}) // CreateShopRequest
export const updateShopSchema = createShopSchema.partial() // UpdateShopRequest

export const planSlotSchema = z.object({
  weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  startTime: timeOfDay.nullable(),
  durationMinutes: z.number().int().min(5).max(1440),
}) // PlanSlotDto (= PlanSlot)
export const planShopTripSchema = z.object({
  date: plainDate,
  startTime: timeOfDay.nullable().optional(),
  durationMinutes: z.number().int().min(5).max(1440).optional(), // Vorgabe: shop.defaultMinutes ?? 60
  title: nameSchema.max(500).optional(), // Vorgabe: shopTripTitle
  repeat: z
    .object({
      weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
      intervalWeeks: z.number().int().min(1).max(8),
    })
    .nullable()
    .optional(),
}) // PlanShopTripRequest

// ── Artikel ──
export const itemShopSchema = z.object({
  shopId: z.string(),
  shopName: z.string(),
  shopKind: shopKindSchema,
  position: z.number(),
  priceRappen: z.number().nullable(),
  url: z.string().nullable(),
  walkRank: z.number().nullable(),
})
export const itemShopInputSchema = z.object({
  shopId: z.string(),
  priceRappen: z.number().int().min(0).max(100_000_000).nullable().optional(),
  url: z
    .string()
    .max(2000)
    .regex(/^https?:\/\//i, 'Der Link muss mit http:// oder https:// beginnen.')
    .nullable()
    .optional(),
}) // Stelle im Feld = position
export const itemShipmentRefSchema = z.object({
  shipmentId: z.string(),
  title: z.string(),
  direction: shipmentDirectionSchema,
  outKind: shipmentOutKindSchema.nullable(),
  state: shipmentStateSchema,
  quantityNote: z.string().nullable(),
})
export const procurementItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  quantity: z.string().nullable(),
  note: z.string().nullable(),
  neededBy: z.string().nullable(),
  acquiredAt: z.string().nullable(),
  listedAt: z.string(),
  state: itemStateSchema,
  mainShopId: z.string().nullable(), // shops[0] (ohne gelöschte Läden)
  shops: z.array(itemShopSchema), // nach position, ohne gelöschte Läden
  shipments: z.array(itemShipmentRefSchema), // nur relevante (siehe itemState)
  createdAt: z.string(),
  updatedAt: z.string(),
}) // ProcurementItemDto
export const createProcurementItemSchema = z.object({
  name: nameSchema,
  quantity: z.string().trim().max(50).nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
  neededBy: plainDate.nullable().optional(),
  shops: z.array(itemShopInputSchema).max(20).optional(), // Schnellerfassung ohne @: weglassen, nicht []
}) // CreateProcurementItemRequest
export const updateProcurementItemSchema = createProcurementItemSchema.partial() // shops ersetzt die Liste ganz
export const procurementItemWriteResultSchema = z.object({
  item: procurementItemSchema,
  relisted: z.boolean(),
})
export const procurementItemFilterSchema = z.object({
  query: z.string().trim().max(200).optional(),
  shopId: z.string().optional(), // Laden an beliebiger Stelle
  states: z.array(itemStateSchema).optional(), // Vorgabe: alle
  acquiredLimit: z.number().int().min(0).max(200).optional(), // Vorgabe 50, neueste zuerst; «Mehr anzeigen» erhöht in 50er-Schritten
})
export const procurementItemListSchema = z.object({
  items: z.array(procurementItemSchema),
  acquiredTotal: z.number(),
})
export const itemSuggestionSchema = z.object({
  itemId: z.string(),
  name: z.string(),
  quantity: z.string().nullable(),
  state: itemStateSchema,
  shopIds: z.array(z.string()),
})
export const acquireItemSchema = z.object({
  acquired: z.boolean(),
  shopId: z.string().nullable().optional(), // Ladenmodus: lernt walk_rank
  tickPosition: z.number().int().min(0).max(10_000).nullable().optional(),
  tickedAt: isoDateTime.optional(), // Offline: wann abgehakt wurde
}) // AcquireItemRequest

// ── Sendungen ──
export const shipmentItemSchema = z.object({
  itemId: z.string(),
  name: z.string(),
  quantity: z.string().nullable(),
  quantityNote: z.string().nullable(),
  state: itemStateSchema,
})
export const shipmentItemInputSchema = z.object({
  itemId: z.string(),
  quantityNote: z.string().trim().max(100).nullable().optional(),
})
export const shipmentEventRefSchema = z.object({
  id: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  isAllDay: z.boolean(),
  status: z.enum(EVENT_STATUSES),
})
export const shipmentTaskRefSchema = z.object({
  id: z.string(),
  title: z.string(),
  statusCategory: z.enum(STATUS_CATEGORIES),
  latestEndAt: z.string().nullable(),
})
export const shipmentSchema = z.object({
  id: z.string(),
  direction: shipmentDirectionSchema,
  outKind: shipmentOutKindSchema.nullable(),
  title: z.string(),
  shopId: z.string().nullable(),
  shopName: z.string().nullable(),
  orderRef: z.string().nullable(),
  carrier: z.string().nullable(),
  tracking: z.string().nullable(),
  expectedOn: z.string().nullable(),
  event: shipmentEventRefSchema.nullable(), // null auch, wenn der Termin gelöscht ist
  date: z.string().nullable(), // shipmentDate()
  pickupShopId: z.string().nullable(),
  pickupShopName: z.string().nullable(),
  readyAt: z.string().nullable(),
  pickupUntil: z.string().nullable(),
  sendBy: z.string().nullable(),
  replaceNeeded: z.boolean(),
  task: shipmentTaskRefSchema.nullable(), // null auch, wenn die Aufgabe gelöscht ist
  taskGenerated: z.boolean(),
  doneAt: z.string().nullable(),
  doneVia: shipmentDoneViaSchema.nullable(),
  state: shipmentStateSchema,
  isLate: z.boolean(),
  items: z.array(shipmentItemSchema), // ohne gelöschte Artikel
  siblingCount: z.number(), // andere Sendungen mit gleicher order_ref
  note: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
}) // ShipmentDto
const shipmentFields = {
  title: nameSchema.max(300).optional(), // fehlt → defaultShipmentTitle
  shopId: z.string().nullable().optional(),
  orderRef: z.string().trim().max(200).nullable().optional(),
  carrier: z.string().trim().max(100).nullable().optional(),
  tracking: z.string().trim().max(2000).nullable().optional(),
  expectedOn: plainDate.nullable().optional(), // nur IN
  pickupShopId: z.string().nullable().optional(),
  pickupUntil: plainDate.nullable().optional(), // nur IN
  sendBy: plainDate.nullable().optional(), // nur OUT
  replaceNeeded: z.boolean().optional(), // nur OUT/RETURN
  note: z.string().max(5000).nullable().optional(),
  items: z.array(shipmentItemInputSchema).max(100).optional(), // beim Ändern: ersetzt die Liste
}
export const createShipmentSchema = z
  .object({
    direction: shipmentDirectionSchema,
    outKind: shipmentOutKindSchema.nullable().optional(), // Pflicht bei OUT
    ...shipmentFields,
    readyAt: isoDateTime.nullable().optional(), // nur IN: «liegt bereit» gleich beim Anlegen
    planTask: z.boolean().optional(), // Folge 6 gleich beim Anlegen (Vorgabe false)
  })
  .superRefine(/* Richtungsregeln wie die CHECKs in 1.4, Pfad = Feldname */) // CreateShipmentRequest
export const updateShipmentSchema = z.object({
  ...shipmentFields,
  outKind: shipmentOutKindSchema.optional(), // nur OUT; RETURN ↔ SEND
  taskId: z.string().nullable().optional(), // von Hand an einen Gang hängen/lösen
}) // UpdateShipmentRequest
export const shipmentFilterSchema = z.object({
  tab: shipmentTabSchema.optional(), // READY | EXPECTED (= EXPECTED+OVERDUE) | TO_SEND | DONE; ohne: alle offenen
  query: z.string().trim().max(200).optional(),
  taskId: z.string().optional(),
  itemId: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional(), // Vorgabe 50
  cursor: z.string().optional(), // nur für DONE (done_at, id)
})
export const shipmentPageSchema = z.object({
  items: z.array(shipmentSchema),
  nextCursor: z.string().nullable(),
  counts: z.object({ READY: z.number(), EXPECTED: z.number(), TO_SEND: z.number() }),
})
export const splitShipmentSchema = z.object({
  moves: z
    .array(
      z.object({
        itemId: z.string(),
        mode: z.enum(['MOVE', 'SHARE']), // SHARE: in beiden Paketen («4 Stühle»)
        quantityNote: z.string().trim().max(100).nullable().optional(), // im neuen Paket
        remainingQuantityNote: z.string().trim().max(100).nullable().optional(), // im alten Paket (nur SHARE)
      }),
    )
    .max(100),
  title: nameSchema.max(300).optional(),
  // Bestellnummer für BEIDE Pakete. Pflicht, wenn die Quelle keine hat (sonst 400
  // ORDER_REF_REQUIRED); hat die Quelle eine, wird ein abweichender Wert auf beide geschrieben.
  orderRef: z.string().trim().min(1).max(200).optional(),
})
export const mergeShipmentSchema = z.object({ intoShipmentId: z.string() }) // nur für Rückgängig, kein Knopf
export const planErrandSchema = z.object({
  placeShopId: z.string(), // Abhol- bzw. Abgabeort; wird nach pickup_shop_id geschrieben
}) // PlanErrandRequest
export const markShipmentReadySchema = z.object({
  readyAt: isoDateTime.optional(), // Vorgabe: jetzt
  pickupShopId: z.string().nullable(),
  pickupUntil: plainDate.nullable(),
  planPickup: z.boolean().optional(), // Vorgabe true («vorangehakt»)
})
export const setShipmentDoneSchema = z.object({ done: z.boolean() })
export const createReturnSchema = z.object({
  items: z.array(shipmentItemInputSchema).max(100), // Teilmenge der Artikel der Sendung, darf leer sein
  sendBy: plainDate.nullable().optional(),
  replaceNeeded: z.boolean().optional(),
  dropoffShopId: z.string().nullable().optional(),
  planDropoff: z.boolean().optional(), // Vorgabe false
  title: nameSchema.max(300).optional(),
})
export const deliveryWindowSchema = z.object({
  startsAt: isoDateTime,
  endsAt: isoDateTime,
  confirmed: z.boolean(), // false → PROVISIONAL, true → PLANNED
})
export const procurementUndoSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('DELETE_SHIPMENT'), shipmentId: z.string() }),
  z.object({
    kind: z.literal('MERGE_SHIPMENT'),
    shipmentId: z.string(),
    intoShipmentId: z.string(),
  }),
  z.object({ kind: z.literal('SET_SHIPMENT_DONE'), shipmentId: z.string(), done: z.boolean() }),
  z.object({ kind: z.literal('UNREADY_SHIPMENT'), shipmentId: z.string() }),
  z.object({ kind: z.literal('UNPLAN_ERRAND'), shipmentId: z.string() }),
  z.object({ kind: z.literal('REMOVE_DELIVERY_WINDOW'), shipmentId: z.string() }),
  z.object({ kind: z.literal('SET_ITEM_ACQUIRED'), itemId: z.string(), acquired: z.boolean() }),
]) // ProcurementUndoDto
export const shipmentActionResultSchema = z.object({
  shipment: shipmentSchema,
  created: shipmentSchema.nullable(), // Aufteilen/Rücksendung: die neue Sendung
  undo: procurementUndoSchema.nullable(), // null = No-op (schon im Zielzustand)
  changedItemIds: z.array(z.string()), // Artikel, deren Zustand sich geändert hat
  taskId: z.string().nullable(), // angehängte oder erzeugte Aufgabe (Folge 6)
  taskCreated: z.boolean(),
}) // ShipmentActionResultDto
export const shopModeSchema = z.object({
  shop: shopSchema,
  items: z.array(procurementItemSchema), // OPEN mit diesem Laden an beliebiger Stelle, walk_rank ↑ NULLS LAST, Name
  pickups: z.array(shipmentSchema), // IN READY, pickup_shop_id = Laden
  dropoffs: z.array(shipmentSchema), // OUT offen, pickup_shop_id = Laden
  task: shipmentTaskRefSchema.nullable(), // offener Gang mit tripDate ≤ heute (frühester), sonst null
}) // ShopModeDto

// ── Kalender, Heute, Briefing ──
export const shipmentChipSchema = z.object({
  shipmentId: z.string(),
  title: z.string(),
  date: z.string(),
  kind: z.enum(SHIPMENT_CHIP_KINDS),
  direction: shipmentDirectionSchema,
  isOverdue: z.boolean(),
}) // ShipmentChipDto
export const shopCardSchema = z.object({
  shopId: z.string(),
  shopName: z.string(),
  shopKind: shopKindSchema,
  openItems: z.number(),
  pickups: z.number(),
  dropoffs: z.number(),
  taskId: z.string().nullable(),
  taskTitle: z.string().nullable(),
  tripDate: z.string().nullable(),
}) // ShopCardDto
export const procurementHintSchema = z.object({
  kind: z.enum(PROCUREMENT_HINT_KINDS),
  shipmentId: z.string().nullable(),
  itemId: z.string().nullable(),
  title: z.string(),
  date: z.string().nullable(),
  shopName: z.string().nullable(),
}) // ProcurementHintDto
export const procurementSummarySchema = z.object({
  dueItems: z.number(),
  arrivingToday: z.array(z.object({ id: z.string(), title: z.string() })),
  pickups: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      place: z.string().nullable(),
      until: z.string().nullable(),
    }),
  ),
  sendsDue: z.array(z.object({ id: z.string(), title: z.string(), date: z.string().nullable() })),
  overdue: z.number(),
}) // ProcurementSummaryDto
export const todayProcurementSchema = z.object({
  shopCards: z.array(shopCardSchema),
  hints: z.array(procurementHintSchema),
  summary: procurementSummarySchema,
}) // TodayProcurementDto
export const EMPTY_TODAY_PROCUREMENT: TodayProcurementDto // leere Listen, Nullen

// ── intern (Backend), hier für Typ und Prüfung ──
export const shipmentDoneEffectsSchema = z.object({
  acquiredItemIds: z.array(z.string()),
  relistedItems: z.array(
    z.object({
      itemId: z.string(),
      previousAcquiredAt: z.string().nullable(),
      previousListedAt: z.string(),
    }),
  ),
  completedEventId: z.string().nullable(),
  previousEventStatus: z.enum(EVENT_STATUSES).nullable(),
  completedTaskId: z.string().nullable(),
}) // ShipmentDoneEffects
```

`contracts/trash.ts`:

```ts
export const TRASH_ENTITY_TYPES = ['TASK', 'EVENT', 'PROCUREMENT_ITEM', 'SHIPMENT', 'SHOP'] as const
export type TrashEntityType = (typeof TRASH_ENTITY_TYPES)[number]
export const TRASH_PATHS: Record<TrashEntityType, string> =
  { TASK: 'tasks', EVENT: 'events', PROCUREMENT_ITEM: 'items', SHIPMENT: 'shipments', SHOP: 'shops' }
export function trashEntityTypeOfPath(path: string): TrashEntityType | null   // Pfad oder Typname, Gross/Klein egal
export const trashEntrySchema = /* bisheriges Schema aus trash.controller.ts mit entityType: z.enum(TRASH_ENTITY_TYPES) */
export type TrashEntryDto
```

### 2.9 Änderungen an bestehenden Verträgen

| Datei                        | Änderung                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contracts/tasks.ts`         | `taskSchema` + `shopId: z.string().nullable()` (null, wenn der Laden gelöscht ist), `shopName: z.string().nullable()`, `deadlineLocked: z.boolean()` (Deadline folgt einer Sendungsfrist), `deadlineLockLabel: z.string().nullable()` («aus Abholfrist» bzw. «aus Abgabefrist»), `shipmentCount: z.number()` (offene, nicht gelöschte Sendungen am Gang), `shopOpenItemCount: z.number().nullable()` (mit Laden: Anzahl Artikel `OPEN`, die den Laden an beliebiger Stelle führen; ohne Laden `null` – für den Hinweis «n Artikel noch offen»), `planSlot: planSlotSchema.nullable()` (aus dem Serienprototyp). `createTaskSchema` **und** `updateTaskSchema` + `shopId: z.string().nullable().optional()` – **nicht** in `taskWritableFields`. `taskFilterSchema` + `shopId: z.string().optional()`. |
| `contracts/events.ts`        | `eventSchema` + `busy: z.boolean()`, `shipmentId: z.string().nullable()`. `createEventSchema` und `updateEventSchema` + `busy: z.boolean().optional()` – **nicht** in `eventWritableFields`. `calendarWindowSchema` + `shipmentChips: z.array(shipmentChipSchema)`. `todaySchema` + `procurement: todayProcurementSchema`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `contracts/notifications.ts` | `notificationLinkSchema.entityType: z.enum(NOTIFICATION_LINK_TYPES)`; `briefingPayloadSchema` + `procurement: procurementSummarySchema.nullable().optional()` (alte gespeicherte Briefings haben es nicht).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `contracts/realtime.ts`      | `REALTIME_ENTITY_TYPES` + `'SHIPMENT', 'PROCUREMENT_ITEM', 'SHOP'`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `recurrence/prototype.ts`    | `EventPrototype.busy?: boolean`; `TaskPrototype.shopId?: string \| null`; `TaskPrototype.planSlot?: PlanSlot \| null` – **optional**, damit bestehende Prototyp-Literale (`events.service.ts` `toPrototype`, `event-series.service.ts` `applyToPrototype`, `task-series.service.ts` `attach`) ohne P0-Eingriff weiter kompilieren und alte jsonb-Zeilen ehrlich typisiert sind. Lesende Stellen behandeln fehlende Werte als `true` bzw. `null`. Die Migration zieht die Schlüssel trotzdem nach (1.6).                                                                                                                                                                                                                                                                                               |

**Entscheid:** `shopId` und `busy` stehen bewusst **nicht** in `taskWritableFields`/
`eventWritableFields`: sonst würden sie still in Regel-Aktionen (`shared/src/automation/actions.ts`)
und Vorlagen (`contracts/templates.ts`) auftauchen – der Entwurf schliesst Regeln und Vorlagen hier
aus.

**Entscheid:** Realtime-/Verlaufs-Typ heisst `PROCUREMENT_ITEM` (nicht `ITEM` wie im Entwurf), weil
`ITEM` mit Vorlagen-Einträgen verwechselbar ist. Läden bekommen zusätzlich `SHOP`.

### 2.10 Belegung und Briefing

`occupancy.ts`: `EventLike` + `busy?: boolean` (fehlend = `true`). `occupiesTime(status)` bleibt
**unverändert** (trägt weiter die Konflikterkennung `findOverlappingPairs`). Neu:
`export function countsTowardLoad(event: Pick<EventLike, 'status' | 'busy'>): boolean` =
`occupiesTime(event.status) && event.busy !== false`. `day-load.ts` filtert mit `countsTowardLoad`.
**Entscheid:** Überschneidungen mit `busy = false` werden weiterhin angezeigt (wie im Entwurf), nur
die Auslastung zählt sie nicht.

`briefing.ts`: `BriefingSource` + `procurement?: ProcurementSummaryDto | null`. Neu
`export function describeProcurementBriefing(s: ProcurementSummaryDto): string | null` – Teile in
dieser Reihenfolge, nur wenn > 0: «1 Paket kommt»/«n Pakete kommen», «n abholen», «n aufgeben»,
«n überfällig», «n Artikel fällig»; Ergebnis `Besorgen: ${teile.join(', ')}` oder `null`.
`composeBriefing` hängt das Ergebnis als **ein** weiteres Element an `teile` an und setzt
`payload.procurement = source.procurement ?? null`.

---

## 3. Backend

### 3.1 Modulaufbau

```
backend/src/procurement/
  shop.entity.ts, procurement-item.entity.ts, shipment.entity.ts      (P0)
  procurement-core.module.ts     (P0)  providers/exports: ShipmentEffectsService, ProcurementReadService
  procurement.module.ts          (P0)  imports: TypeOrmModule.forFeature([...]), TasksModule, EventsModule,
                                       ProcurementCoreModule; controllers: Shops/Items/Shipments;
                                       providers: ShopsService, ItemsService, ShopPlanService,
                                       ShipmentsService, ErrandTaskService
  shops.controller.ts, items.controller.ts, shipments.controller.ts  (P0, vollständig)
  shops.service.ts, items.service.ts, item-mapper.ts, shop-plan.service.ts          (B1)
  shipments.service.ts, shipment-mapper.ts, errand-task.service.ts,
  shipment-effects.service.ts                                                         (B2)
  procurement-read.service.ts                                                         (B4)
```

`ProcurementCoreModule` hängt **nur** an `TypeOrmModule`, `CommonModule` (AccessScope) und
`ActivityModule` (ChangeFeed). `TasksModule`, `EventsModule` und `CalendarModule` importieren
`ProcurementCoreModule` (P0 trägt das ein). So entsteht kein Ringbezug: `ProcurementModule` →
`TasksModule` → `ProcurementCoreModule`.
**Entscheid:** Die Folgen, die Aufgaben und Termine auslösen (4, 5), liegen deshalb im
`ShipmentEffectsService` des Kernmoduls und arbeiten mit rohem SQL statt über `TasksService`.

Registrierung in `backend/src/app.module.ts`: `ProcurementModule` nach `TemplatesModule` (P0).

### 3.2 Schnittstellen zwischen den Diensten (von P0 als Stubs angelegt)

Stubs werfen `NotImplementedException`, **ausser** den Haken in `ShipmentEffectsService`: diese
sind in P0 leere No-ops (`deadlineLockOf` → `null`, `reconcileAcquisition` → `[]`), damit die
bestehenden Tests grün bleiben.

```ts
// item-mapper.ts (B1)
export async function loadItemDtos(db: Pick<EntityManager, 'query'>, workspaceId: string,
  ids: readonly string[], today: PlainDate): Promise<ProcurementItemDto[]>      // Reihenfolge wie ids

// shipment-mapper.ts (B2)
export async function loadShipmentDtos(db: Pick<EntityManager, 'query'>, workspaceId: string,
  ids: readonly string[], today: PlainDate): Promise<ShipmentDto[]>             // Reihenfolge wie ids

// shipment-effects.service.ts (B2)
export class ShipmentEffectsService {
  onTaskCompleted(ctx: AuthContext, wc: WriteContext, taskId: string): Promise<void>
  onTaskReopened(ctx: AuthContext, wc: WriteContext, taskId: string): Promise<void>
  onEventStatusChanged(ctx: AuthContext, wc: WriteContext, eventId: string,
    from: EventStatus, to: EventStatus): Promise<void>
  /** Termin geht in den Papierkorb: hängt ein Lieferfenster daran, wird sein Tag nach
   *  expected_on zurückgeschrieben und event_id geleert (siehe 3.5, Lieferfenster). */
  onEventDeleted(ctx: AuthContext, wc: WriteContext, eventId: string): Promise<void>
  /** Abgleich nach Wegfall von Verknüpfungen (DELETE, PATCH items, merge, split): offene Artikel,
   *  deren relevante IN-Verknüpfungen nun alle erledigt sind → acquired_at = now(). Liefert die Ids. */
  reconcileAcquisition(wc: WriteContext, itemIds: readonly string[]): Promise<string[]>
  /** null = keine Sperre. Sonst die Deadline, die die Sendung vorgibt (exklusive Grenze oder null). */
  deadlineLockOf(db: Pick<EntityManager, 'query'>, taskId: string): Promise<{ latestEndAt: Date | null; label: string } | null>
  markDone(ctx: AuthContext, wc: WriteContext, shipmentId: string, via: ShipmentDoneVia,
    opts?: { skipTaskId?: string; skipEventId?: string }): Promise<ShipmentDoneEffects | null>  // null = war schon erledigt
  markUndone(ctx: AuthContext, wc: WriteContext, shipmentId: string): Promise<boolean>          // false = war nicht erledigt
  syncGeneratedTaskDeadline(ctx: AuthContext, wc: WriteContext, shipmentId: string): Promise<void>
}

// errand-task.service.ts (B2)
export class ErrandTaskService {
  attachOrCreate(ctx: AuthContext, wc: WriteContext, shipmentId: string, p: {
    placeShopId: string | null; deadline: PlainDate | null
  }): Promise<{ taskId: string; created: boolean }>
}

// procurement-read.service.ts (B4)
export class ProcurementReadService {
  shipmentChips(scope: Scope, from: PlainDate, to: PlainDate, today: PlainDate,
    filter: { tagIds?: string[] }): Promise<ShipmentChipDto[]>
  today(scope: Scope, today: PlainDate): Promise<TodayProcurementDto>
}

// ── Signaturen in Dateien anderer Pakete: P0 legt sie als Durchreiche an ──
// tasks.service.ts (danach B3): zusätzlicher Parameter, in P0 an attach durchgereicht bzw. ignoriert
createWithin(ctx, wc, request: CreateTaskRequest, options?: { planSlot?: PlanSlot | null }): Promise<Task>

// events.service.ts (danach B3): neue Methode, in P0 Stub mit NotImplementedException
createWithin(ctx: AuthContext, wc: WriteContext, request: CreateEventRequest): Promise<Event>  // nur ohne recurrence

// recurrence/task-series.service.ts (danach B1): optionale Parameter, in P0 ignoriert
attach(manager: EntityManager, task: Task, input: AfterCompletionInputDto, planSlot?: PlanSlot | null): Promise<RecurrenceSeries>
spawnNext(manager: EntityManager, series: RecurrenceSeries, completedAt: Date,
  previousOccurrenceStart?: Date | null): Promise<Task | null>
```

Damit kompilieren B1, B2 und B3 gegeneinander, ohne aufeinander zu warten: B1 braucht
`createWithin(…, options)` aus `tasks.service.ts`, B3 braucht `spawnNext(…, previous)` aus
`task-series.service.ts` – beide Signaturen stehen ab P0.

### 3.3 Endpunkte

Alle unter `/api/v1`. Listenfilter kommen wie bei Aufgaben als JSON im Query-Parameter `filter`.
Antworten mit `@ApiZodResponse`, Rümpfe mit `createZodDto` + `@ApiZodBody`. Lesen: jede Rolle.
Schreiben: `VIEWER` → 403. Fremder Mandant / gelöscht → 404. Ungültiger Rumpf → 400 (Pipe).
Fachkonflikte → 409 mit `{ message, code }`.

**Wichtig für die Reihenfolge der Routen:** `GET /procurement/items/suggest` vor
`GET /procurement/items/:id` deklarieren (sonst greift `ParseUUIDPipe` auf «suggest»).

#### Läden (`shops.controller.ts`, `@ApiTags('Besorgen')`, `@Controller('procurement/shops')`)

| Methode | Pfad                          | Rumpf                | Antwort                    | Status / Fehler             |
| ------- | ----------------------------- | -------------------- | -------------------------- | --------------------------- |
| GET     | `/procurement/shops`          | –                    | `shopSchema[]` (nach Name) | 200                         |
| POST    | `/procurement/shops`          | `createShopSchema`   | `shopSchema`               | 201; 409 `SHOP_NAME_TAKEN`  |
| PATCH   | `/procurement/shops/:id`      | `updateShopSchema`   | `shopSchema`               | 200; 409 `SHOP_NAME_TAKEN`  |
| DELETE  | `/procurement/shops/:id`      | –                    | –                          | 204 (Papierkorb)            |
| GET     | `/procurement/shops/:id/mode` | –                    | `shopModeSchema`           | 200                         |
| POST    | `/procurement/shops/:id/plan` | `planShopTripSchema` | `taskSchema`               | 201; 400 `WEEKDAY_MISMATCH` |

#### Artikel (`items.controller.ts`, `@Controller('procurement/items')`)

| Methode | Pfad                             | Rumpf                         | Antwort                            | Status / Fehler |
| ------- | -------------------------------- | ----------------------------- | ---------------------------------- | --------------- |
| GET     | `/procurement/items?filter=`     | `procurementItemFilterSchema` | `procurementItemListSchema`        | 200             |
| GET     | `/procurement/items/suggest?q=`  | – (`q` 1…100 Zeichen)         | `itemSuggestionSchema[]` (max. 10) | 200             |
| GET     | `/procurement/items/:id`         | –                             | `procurementItemSchema`            | 200             |
| POST    | `/procurement/items`             | `createProcurementItemSchema` | `procurementItemWriteResultSchema` | 201             |
| PATCH   | `/procurement/items/:id`         | `updateProcurementItemSchema` | `procurementItemSchema`            | 200             |
| DELETE  | `/procurement/items/:id`         | –                             | –                                  | 204             |
| POST    | `/procurement/items/:id/acquire` | `acquireItemSchema`           | `procurementItemSchema`            | 200, idempotent |
| POST    | `/procurement/items/:id/relist`  | –                             | `procurementItemSchema`            | 200, idempotent |

#### Sendungen (`shipments.controller.ts`, `@Controller('procurement/shipments')`)

| Methode | Pfad                                         | Rumpf                     | Antwort                      | Status / Fehler                                                                      |
| ------- | -------------------------------------------- | ------------------------- | ---------------------------- | ------------------------------------------------------------------------------------ |
| GET     | `/procurement/shipments?filter=`             | `shipmentFilterSchema`    | `shipmentPageSchema`         | 200                                                                                  |
| GET     | `/procurement/shipments/:id`                 | –                         | `shipmentSchema`             | 200                                                                                  |
| POST    | `/procurement/shipments`                     | `createShipmentSchema`    | `shipmentActionResultSchema` | 201; 409 `ITEM_ACQUIRED`                                                             |
| PATCH   | `/procurement/shipments/:id`                 | `updateShipmentSchema`    | `shipmentSchema`             | 200; 409 `WRONG_DIRECTION`, `ITEM_ACQUIRED` (IN)                                     |
| DELETE  | `/procurement/shipments/:id`                 | –                         | –                            | 204                                                                                  |
| POST    | `/procurement/shipments/:id/split`           | `splitShipmentSchema`     | `shipmentActionResultSchema` | 201; 409 `SHIPMENT_DONE`, 400 Artikel nicht in der Sendung, 400 `ORDER_REF_REQUIRED` |
| POST    | `/procurement/shipments/:id/merge`           | `mergeShipmentSchema`     | `shipmentActionResultSchema` | 200; 409 `SHIPMENT_DONE`, `WRONG_DIRECTION` (nur Rückgängig, kein Knopf)             |
| POST    | `/procurement/shipments/:id/plan-errand`     | `planErrandSchema`        | `shipmentActionResultSchema` | 200; 409 `SHIPMENT_DONE`, 409 `WRONG_DIRECTION` (IN nicht bereit)                    |
| DELETE  | `/procurement/shipments/:id/errand`          | –                         | `shipmentActionResultSchema` | 200, idempotent                                                                      |
| POST    | `/procurement/shipments/:id/ready`           | `markShipmentReadySchema` | `shipmentActionResultSchema` | 200; 409 `WRONG_DIRECTION`, `SHIPMENT_DONE`                                          |
| POST    | `/procurement/shipments/:id/unready`         | –                         | `shipmentActionResultSchema` | 200, idempotent                                                                      |
| POST    | `/procurement/shipments/:id/done`            | `setShipmentDoneSchema`   | `shipmentActionResultSchema` | 200, idempotent                                                                      |
| POST    | `/procurement/shipments/:id/return`          | `createReturnSchema`      | `shipmentActionResultSchema` | 201; 409 `WRONG_DIRECTION`                                                           |
| POST    | `/procurement/shipments/:id/delivery-window` | `deliveryWindowSchema`    | `shipmentActionResultSchema` | 200 (anlegen oder ändern); 409 `WRONG_DIRECTION`, `SHIPMENT_DONE`                    |
| DELETE  | `/procurement/shipments/:id/delivery-window` | –                         | `shipmentActionResultSchema` | 200, idempotent                                                                      |

**Entscheid:** Anlegen (`POST`) ist **nicht** idempotent (kein Idempotenzschlüssel); die Oberfläche
sperrt den Knopf während der Anfrage. Alle Zustandswechsel sind idempotent über den Zielzustand.

### 3.4 Besorgen-Kern (B1)

- **Läden:** `create`/`update` prüfen den Namen gegen `ux_shops_name` (Vorabprüfung, und
  Unique-Verletzung 23505 → 409 `SHOP_NAME_TAKEN`). `remove` = `softDelete` + Verlauf `SHOP deleted`.
  **Entscheid:** Ein gelöschter Laden verschwindet aus allen DTOs (Artikel rücken auf den nächsten
  Laden, `TaskDto.shopId`/`shopName` werden `null`), die Zeilen bleiben bis zum endgültigen Löschen.
- **Artikel anlegen:** **Entscheid:** Gibt es im Mandanten einen nicht gelöschten Artikel mit
  gleichem `lower(btrim(name))` im Zustand `ACQUIRED`, wird **dieser** wieder auf die Liste gesetzt
  (`acquired_at = null`, `listed_at = now()`) und mit den übergebenen Feldern aktualisiert;
  `relisted: true`, Status trotzdem 201. Dabei ersetzt `shops` die Läden **nur, wenn das Feld
  nicht leer ist** – fehlt es oder ist es `[]`, bleiben die bisherigen Läden samt Preis, Link und
  `walk_rank` («samt Laden wieder auf die Liste»). `quantity`, `note`, `neededBy` überschreiben nur,
  wenn sie im Rumpf stehen. Sonst neue Zeile. Läden: `position` = Index im Feld.
- **Läden eines Artikels ändern:** die Liste wird ganz ersetzt, `walk_rank` bleibt aber erhalten:
  bisherige `walk_rank` je `shop_id` lesen, alle Zeilen des Artikels löschen, neu einfügen mit
  `position` = Index und dem gemerkten `walk_rank` (so kollidiert `ux_procurement_item_shops_position`
  beim Umsortieren nie).
- **acquire:** Zeile `FOR UPDATE`. `acquired = true` und `acquired_at IS NULL` → `acquired_at =
min(now(), tickedAt)`, wenn `tickedAt` höchstens 7 Tage alt ist, sonst `now()`. Mit `shopId` und
  `tickPosition`: `walk_rank = nextWalkRank(alt, tickPosition)` für `(item, shop)`, falls der Laden
  am Artikel hängt. `acquired = false` und gesetzt → `acquired_at = null` (`listed_at` bleibt).
  Schon im Zielzustand → keine Änderung, kein Verlauf, 200. Verlauf `acquired` / `unacquired`.
  **Entscheid:** Abhaken ohne `shopId` (Liste auf dem Desktop) lernt nichts.
- **relist:** `ACQUIRED` → `acquired_at = null`, `listed_at = now()`, Verlauf `relisted`; sonst No-op.
- **Liste:** alle nicht gelöschten Artikel mit `acquired_at IS NULL` plus die neuesten
  `acquiredLimit` besorgten; Zustand über `itemState`; `query` = `search_tsv @@
websearch_to_tsquery('german_unaccent', q) OR lower(name) LIKE lower(q) || '%'`.
  **Entscheid:** keine Seitenweise Abfrage (eine Liste, privater Gebrauch).
- **suggest:** Präfix- und Enthält-Treffer auf `lower(name)`, besorgte zuerst nach jüngstem
  `acquired_at` (für «Grundbedarf»), max. 10.
- **Ladenmodus** (`/shops/:id/mode`): siehe `shopModeSchema`; Sendungen über `loadShipmentDtos`.
- **Einkauf einplanen** (`ShopPlanService.plan`), eine Transaktion. Seit 25.12.2026 datiert `stepId`
  stattdessen einen bestehenden Einkaufsschritt ohne Datum
  (`docs/entwurf-mehrteilige-aufgaben.md`, Abschnitt 20, «Einkauf als Schritt»):
  1. Laden laden (schreibbar). `repeat` gesetzt und ISO-Wochentag von `date` nicht in
     `repeat.weekdays` → 400 `WEEKDAY_MISMATCH` («Das Datum liegt nicht auf einem der Wochentage.»).
  2. `tasksService.createWithin(ctx, wc, { title, shopId, earliestStartAt: tag, latestEndAt: tag,
estimatedDurationMinutes: dauer, afterCompletion: repeat ? { offset: { count:
repeat.intervalWeeks, unit: 'WEEK' }, dueOffsetDays: 0 } : null }, { planSlot: repeat ? {
weekdays, startTime, durationMinutes: dauer } : null })` mit `tag =
startOfLocalDay(date).toISOString()`. **Wichtig:** `CreateTaskRequest` nimmt ISO-Zeichenketten,
     und `normalizeDates` macht aus `latestEndAt` selbst die exklusive Grenze (lokaler Tag + 1, 00:00).
     Wer hier schon `endOfLocalDayExclusive(date)` übergibt, landet einen Tag zu spät.
  3. Mit `startTime`: Zeitblock direkt über `wc.manager.getRepository(TimeBlock)` anlegen, Beginn
     `slotStart(date, startTime)` (2.4), Ende Beginn + Dauer.
  4. Antwort: `TaskDto` über `tasksService.get` – **nach** `inTransaction`, denn `get` liest über
     `this.dataSource` und sähe die noch nicht bestätigte Aufgabe nicht. Die Transaktion gibt die
     Aufgaben-Id zurück.
     **Entscheid:** Ein eingeplanter Einkauf hat immer eine Deadline am selben Tag
     (`dueOffsetDays = 0`); verpasst man ihn, wird er überfällig.
- **`TaskSeriesService`** (`backend/src/recurrence/task-series.service.ts`):
  `attach(…, planSlot)` schreibt `shopId: task.shopId` und `planSlot` in den Prototyp;
  `retune` behält `planSlot`. `spawnNext`: setzt `shopId: proto.shopId ?? null`; ist
  `proto.planSlot` gesetzt, ersetzt `nextShopTripDate({ completedOn: lokaler Tag von completedAt,
occurrenceOn: lokaler Tag von series_occurrence_start der abgehakten Aufgabe (neuer Parameter),
weekdays, intervalWeeks: series.afterCompletionCount })` die Rechnung von
  `nextAfterCompletion`; `earliestStartAt = startOfLocalDay(tag)`, `latestEndAt` nach
  `dueOffsetDays` (in Speicherform direkt gerechnet, nicht über `normalizeDates`); mit
  `startTime` entsteht in derselben Transaktion der Zeitblock (`slotStart`).
  Signatur: `spawnNext(manager, series, completedAt, previousOccurrenceStart?: Date | null)`;
  `TasksService.complete` (B3) übergibt `task.seriesOccurrenceStart`.
  `removeUntouchedSuccessor`: ist `proto.planSlot?.startTime` gesetzt, zählen Zeitblöcke des
  Kandidaten, deren `created_at ≤ kandidat.created_at + 1 s` ist, **nicht** als Spur (das System
  hat sie mit dem Nachfolger angelegt). Wird der Nachfolger beim Wieder-Öffnen entfernt, löscht B1
  diese Zeitblöcke mit (`DELETE FROM time_blocks WHERE task_id = …`), sonst hingen sie an einer
  Aufgabe im Papierkorb. Ohne diese Ausnahme gäbe jedes Wieder-Öffnen eines Wocheneinkaufs mit
  Uhrzeit 409 `SUCCESSOR_IN_USE`.

### 3.5 Sendungen und Folgen (B2)

Jede Folge: **eine** Transaktion (`changeFeed.inTransaction`), Sperren in der globalen
Reihenfolge aus Abschnitt 0 (Aufgabe → Termin → Sendung → Artikel nach Id).
Änderungen an anderen Objekten melden sich mit `systemWriteContext(wc)`. Jede Antwort trägt
`undo` (oder `null` bei No-op). Alle rohen `UPDATE`s setzen `updated_at = now()` (Abschnitt 0).

1. **«Bestellt»** – `POST /procurement/shipments` mit `direction: 'IN'` und `items`. Prüft:
   Artikel im Mandanten, nicht gelöscht; ein Artikel mit `acquired_at IS NOT NULL` (auch
   `RETURNING`) → 409 `ITEM_ACQUIRED` («… ist bereits besorgt. Setze ihn zuerst wieder auf die
   Liste.»). Diese Prüfung gilt **nur für IN**; OUT-Sendungen (Rücksendung, Geschenk) dürfen
   besorgte Artikel enthalten. Titel fehlt → `defaultShipmentTitle`.
   Mit `readyAt` und `planTask` läuft anschliessend Folge 6 in derselben Transaktion; bei OUT mit
   `pickupShopId` und `planTask` ebenso (Abgabe). Undo `DELETE_SHIPMENT`.
2. **«Aufteilen»** – neue Sendung, gleiche Richtung, `shop_id`, `order_ref`, `carrier`; `MOVE`
   verschiebt die Verknüpfung (alte Zeile löschen, neue mit `created_at = alte created_at`),
   `SHARE` behält sie und legt eine zweite an, mit den Mengenvermerken. Erledigte Sendung → 409
   `SHIPMENT_DONE`. Bestellnummer: `orderRef` aus dem Rumpf, sonst die der Quelle; fehlen beide →
   400 `ORDER_REF_REQUIRED` («Zum Aufteilen braucht es eine Bestellnummer.»). Der Wert wird in
   derselben Transaktion auf **beide** Sendungen geschrieben, damit «Paket n von m» sofort stimmt.
   Undo `MERGE_SHIPMENT` (`shipmentId` = neue, `intoShipmentId` = alte). **merge** (nur für
   Rückgängig, ohne Knopf in der Oberfläche): alle Verknüpfungen in die Zielsendung (bei Doppel
   gewinnt die Zielzeile), Quelle `softDelete`, danach `reconcileAcquisition`.
3. **Sendung erledigt (IN)** – `markDone(…, 'MANUAL')`:
   `done_at = now()`, `done_via`. Für jeden verknüpften, nicht gelöschten Artikel mit
   `acquired_at IS NULL`: `allInboundDone` über die relevanten Verknüpfungen zu **nicht gelöschten**
   Sendungen (siehe `itemState`) → `acquired_at = now()`, Id in `effects.acquiredItemIds`.
   **Abgleich:** Fällt eine Verknüpfung weg (DELETE der Sendung, PATCH `items`, merge, MOVE beim
   Aufteilen), ruft der Dienst danach `reconcileAcquisition` für die betroffenen Artikel – sonst
   bliebe ein Artikel, dessen restliche Pakete alle angekommen sind, für immer `OPEN`. Die so
   gesetzten Ids gehen in `changedItemIds`; Rückgängig für DELETE ist das Wiederherstellen aus dem
   Papierkorb (der Artikel bleibt dann `ACQUIRED`, das offene Paket sieht man trotzdem).
   Weiter in `markDone`: verknüpfter, nicht gelöschter Termin
   nicht `COMPLETED` → `event_status = 'COMPLETED'`, `status_set_at = now()`, Verlauf `EVENT
updated` (System), `effects.completedEventId/previousEventStatus`.
   **Entscheid:** Hängt die Sendung an einer **erzeugten** Aufgabe (`task_generated`) und sind
   damit alle Sendungen dieser Aufgabe erledigt, wird die Aufgabe per SQL abgeschlossen (erster
   DONE-Status, `completed_at`), Verlauf `TASK completed` (System), `effects.completedTaskId`.
   **Entscheid:** Diese System-Abschlüsse von Termin und Aufgabe erzeugen **keine**
   Automatisierungs-Signale (keine Outbox-Zeile).
   `done_effects` speichern. Undo `SET_SHIPMENT_DONE { done: false }`.
   **markUndone:** nur wenn erledigt. Rückwärts aus `done_effects`: `acquiredItemIds` mit
   `acquired_at IS NOT NULL` → `null`; `relistedItems` → alte Werte, wenn `acquired_at` noch
   `null`; Termin → `previousEventStatus`, wenn noch `COMPLETED`; Aufgabe → erster OPEN-Status,
   `completed_at = null`, wenn noch erledigt. Dann `done_at`, `done_via`, `done_effects = null`.
4. **Termin auf COMPLETED** – `EventsService.applyRowUpdate` ruft nach dem Statuswechsel
   `effects.onEventStatusChanged(ctx, wc, eventId, from, to)`. `to = COMPLETED`: Sendung mit
   `event_id` offen → `markDone(…, 'EVENT', { skipEventId })`; schon erledigt → No-op. `from =
COMPLETED` und Sendung `done_via = 'EVENT'` → `markUndone`.
5. **Aufgabe erledigt** – `TasksService.complete` (für die Aufgabe **und** jeden mit abgeschlossenen
   Schritt) und `updateWithin` (Statuswechsel in die Kategorie DONE) rufen
   `effects.onTaskCompleted`: alle offenen, nicht gelöschten Sendungen mit `task_id` →
   `markDone(…, 'TASK', { skipTaskId })`. Ein Einkauf hakt **nie** Artikel ab. `reopen` und
   `updateWithin` (DONE → anderes) rufen `onTaskReopened`: Sendungen `done_via = 'TASK'` →
   `markUndone`. **Entscheid:** Der Hinweis «n noch offen» und die Rückgängig-Meldung für Folge 4
   und 5 entstehen in der Oberfläche – **überall**, wo ein Einkauf oder Gang abgehakt bzw. ein
   Lieferfenster auf «Durchgeführt» gesetzt wird (4.5, `useCompletionNotices`). Das Backend liefert
   dafür `TaskDto.shopOpenItemCount` und `shipmentCount` (Stand **vor** dem Abhaken, aus dem Cache
   des Aufrufers).
6. **«Liegt bereit» mit «Abholen einplanen»** – `POST :id/ready`: nur IN, nicht erledigt.
   `ready_at = readyAt ?? (bestehendes ready_at ?? now())`, `pickup_shop_id`, `pickup_until`.
   `planPickup !== false` und keine offene, nicht gelöschte Aufgabe verknüpft →
   `ErrandTaskService.attachOrCreate(ctx, wc, id, { placeShopId: pickupShopId, deadline:
pickupUntil })`:
   - **Anhängen:** offene, nicht gelöschte Aufgabe mit `shop_id = placeShopId` und `tripDateOf`
     im Bereich `[heute, deadline]` (ohne Frist: `≥ heute`), die früheste. → `task_id`,
     `task_generated = false`. **Entscheid:** Gänge in der Vergangenheit zählen nicht.
   - **Sonst anlegen** über `TasksService.createWithin`: Titel `errandTaskTitle`, `shopId:
placeShopId`, `estimatedDurationMinutes: ERRAND_TASK_MINUTES` (15), `latestEndAt:
startOfLocalDay(deadline).toISOString()` bzw. `null` (`normalizeDates` macht daraus die
     exklusive Grenze, siehe 3.4). → `task_generated = true`.
     Schon verknüpft → nur `syncGeneratedTaskDeadline`. Undo `UNREADY_SHIPMENT`.
     **Später einplanen** (`POST :id/plan-errand { placeShopId }`): für IN im Zustand `READY` und
     für offene OUT-Sendungen; setzt `pickup_shop_id = placeShopId` und ruft `attachOrCreate` mit
     `deadline = pickup_until` bzw. `send_by`. Schon an einer offenen Aufgabe → No-op (`undo: null`).
     Undo `UNPLAN_ERRAND`. **`DELETE :id/errand`** löst die Aufgabe (`task_id = null`,
     `task_generated = false`); eine erzeugte, offene, unberührte Aufgabe ohne weitere Sendungen geht
     in den Papierkorb (System) – dieselbe Regel wie bei `unready`.
     **unready:** `ready_at = null`; ist die Aufgabe erzeugt, offen, unberührt (gleiche Regel wie
     `removeUntouchedSuccessor`: nicht geändert, keine Zeitblöcke, Kommentare, Schritte) und
     hängt keine andere Sendung daran → in den Papierkorb (System). `task_id = null`,
     `task_generated = false`. `pickup_*` bleiben stehen.
     **Deadline-Sperre:** `deadlineLockOf(taskId)` = Frist (`pickup_until` bzw. `send_by`) der
     offenen, nicht gelöschten Sendungen mit `task_id = taskId AND task_generated` (früheste; alle
     ohne Frist → `latestEndAt: null`); keine solche Sendung → `null` (keine Sperre). Der Wert ist
     die **Speicherform** (`endOfLocalDayExclusive(frist)`). Label «aus Abholfrist» (IN) bzw. «aus
     Abgabefrist» (OUT). `syncGeneratedTaskDeadline` setzt `tasks.latest_end_at` per SQL auf diesen
     Wert, wenn er abweicht (Verlauf `TASK updated`, System; **ohne** `updated_at` zu ändern, siehe
     Abschnitt 0). Aufgerufen bei jeder Änderung von `pickup_until`/`send_by`, bei Erledigt/Löschen
     der Sendung (dann ist die Sperre weg, die Deadline bleibt stehen).
     **Entscheid:** «Einseitig» heisst: die Sendungsfrist bestimmt die Aufgaben-Deadline, in beide
     Richtungen; umgekehrt nie. `TasksService.updateWithin` vergleicht **nach** `normalizeDates`
     (der Aufgabendialog schickt die Deadline als Mittag des Tages, `deadlineToIso`): weicht der
     normalisierte Wert von `deadlineLockOf` ab, dann bei `wc.origin = 'USER'` → 409
     `DEADLINE_FROM_SHIPMENT` («Die Deadline folgt der Abholfrist der Sendung.»); bei `RULE`/`SYSTEM`
     wird das Feld **still verworfen** (die übrigen Felder der Regel-Aktion gelten, der Lauf scheitert
     nicht). Gleicher Wert → kein Fehler.
7. **OUT erledigt mit `replace_needed`** – in `markDone`: für jeden verknüpften Artikel, dessen
   `listed_at` **nicht** nach dem `created_at` seiner Verknüpfung mit dieser Rücksendung liegt
   (sonst wurde er inzwischen von Hand wieder auf die Liste gesetzt und vielleicht schon neu
   besorgt – dann bleibt er unberührt): `relistedItems.push({ itemId, previousAcquiredAt,
previousListedAt })`, dann `acquired_at = null`, `listed_at = now()`. Ohne `replace_needed`
   passiert an den Artikeln nichts.

Weitere Regeln:

- **Rücksendung** (`POST :id/return`): Quelle muss IN sein. Neue Sendung OUT, `out_kind =
RETURN`, `shop_id` und `order_ref` der Quelle, Artikel verknüpft (`created_at = now()`; damit
  stehen sie auf `RETURNING`). `planDropoff` mit `dropoffShopId` → `attachOrCreate` mit `deadline =
sendBy`. Undo `DELETE_SHIPMENT` (der neuen).
- **Lieferfenster** (`POST :id/delivery-window`): nur IN, nicht erledigt. Ohne Termin:
  `eventsService.createWithin(ctx, wc, { title: 'Lieferung: ' + title, startsAt, endsAt, status:
confirmed ? 'PLANNED' : 'PROVISIONAL', busy: false })`, `event_id` setzen, `expected_on = null`.
  Mit Termin: dessen Zeiten und Status per `eventsService.updateWithin` ändern. Termin einer Serie
  (`series_id` gesetzt) wird nie verknüpft. **Entscheid:** Lieferfenster-Termine «belegen keine
  Zeit» (`busy = false`). Undo `REMOVE_DELIVERY_WINDOW` nur beim Anlegen.
  `DELETE :id/delivery-window`: `expected_on = shipmentEventDate(termin)`, `event_id = null`,
  Termin in den Papierkorb (Verlauf `EVENT deleted`). **Entscheid:** so geht das Datum nicht
  verloren.
  **Termin anderswo gelöscht** (Termindialog, Papierkorb-Ansicht, Regel – alles läuft über
  `EventsService.remove`): B3 ruft dort `effects.onEventDeleted(ctx, wc, eventId)` in derselben
  Transaktion; die Sendung bekommt `expected_on = shipmentEventDate(termin)` und `event_id = null`
  (Verlauf `SHIPMENT updated`, System). Das endgültige Löschen eines Termins aus dem Papierkorb
  braucht keinen Haken mehr (der Termin war schon gelöst; der FK `SET NULL (event_id)` ist nur das
  Netz).
- **PATCH:** Richtungsfremde Felder → 409 `WRONG_DIRECTION`. `items` ersetzt die Verknüpfungen
  (bestehende behalten `created_at`); neue Verknüpfungen auf besorgte Artikel bei IN → 409
  `ITEM_ACQUIRED` wie beim Anlegen; danach `reconcileAcquisition` für weggefallene Artikel.
  `taskId` von Hand setzen → `task_generated = false`. Änderung von `pickupUntil`/`sendBy` →
  `syncGeneratedTaskDeadline`.
- **DELETE (Papierkorb):** **Entscheid:** Eine erzeugte, offene, unberührte Aufgabe ohne weitere
  Sendungen wandert mit in den Papierkorb; ein verknüpfter Termin bleibt. Danach
  `reconcileAcquisition` für die Artikel der Sendung.
- **Liste:** offene Sendungen ganz lesen und in JS mit `shipmentState` einteilen (wenige Zeilen);
  `DONE` per SQL seitenweise nach `(done_at DESC, id DESC)`. `counts` immer über alle offenen.
  `query` wie bei Artikeln über `search_tsv` plus `tracking ILIKE q`.

**Verlaufsaktionen** (`changeFeed.record`, Typ in Klammern):
`created`, `updated`, `deleted`, `restored` (alle drei Typen); `acquired`, `unacquired`, `relisted`
(PROCUREMENT_ITEM); `split`, `merged`, `ready`, `unready`, `done`, `undone`,
`delivery_window_set`, `delivery_window_removed`, `errand_planned`, `errand_removed` (SHIPMENT). Änderungen an Verknüpfungen melden
die Sendung **und** jeden betroffenen Artikel mit `updated`, damit die Live-Zeiger stimmen.
**Entscheid:** Der Verlauf wird geschrieben, aber in diesem Umfang in keinem Dialog angezeigt.

### 3.6 Bestand: Aufgaben, Termine, Serien, Papierkorb (B3)

| Datei                                                | Änderung                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/tasks/tasks.service.ts`                 | `createWithin(…, options)`: `shopId` prüfen (Laden im Mandanten, nicht gelöscht, sonst 404 «Diesen Laden gibt es nicht.») und speichern; `options.planSlot` an `taskSeries.attach` geben. `updateWithin`: `shopId` ändern (gleiche Prüfung; hat die Aufgabe eine Serie, wird `prototype.shopId` mitgezogen, damit der Nachfolger den neuen Laden bekommt); `latestEndAt` **nach** `normalizeDates` gegen `effects.deadlineLockOf` prüfen (USER → 409 `DEADLINE_FROM_SHIPMENT`, RULE/SYSTEM → Feld verwerfen, siehe 3.5 Folge 6); Übergang in/aus DONE → `effects.onTaskCompleted`/`onTaskReopened`. `complete`: die Aufgabe ist schon zuerst gesperrt (passt zur Sperr-Reihenfolge); nach dem Abschluss jeder Aufgabe `onTaskCompleted`; `spawnNext(…, task.seriesOccurrenceStart)`. `reopen`: `onTaskReopened`. `list`: Filter `shopId`. `LOGGED_FIELDS` + `'shopId'`, **Entscheid:** der Verlaufseintrag trägt die Ladennamen (`from`/`to` = Name bzw. `null`), nicht die Ids – sonst stünde eine UUID im Verlauf. |
| `backend/src/tasks/task-mapper.ts`                   | `TASK_SELECT` + `sh.name AS shop_name`, `(sh.id IS NOT NULL) AS shop_alive`, `rs.prototype->'planSlot' AS series_plan_slot`, Zählung offener Sendungen, `shop_open_item_count` (Unterabfrage: Artikel ohne `acquired_at`, nicht gelöscht, mit `procurement_item_shops.shop_id = t.shop_id`, nur wenn `sh.id` nicht null), `deadline_locked` + `deadline_lock_direction` (Unterabfrage über `shipments` mit `task_generated`); `TASK_JOINS` + `LEFT JOIN shops sh ON sh.id = t.shop_id AND sh.deleted_at IS NULL`. `toTaskDto`: neue Felder (P0 hat Platzhalter gesetzt); `recurrenceText` = `describePlanSlot(planSlot, count)`, wenn `planSlot` gesetzt, sonst wie bisher.                                                                                                                                                                                                                                                                                                                                          |
| `backend/src/events/events.service.ts`               | `busy` in `create`, `createWithin` (P0-Stub ausfüllen: Kern von `create` ohne Serie), `applyRowUpdate`, `toPrototype`, `LOGGED_FIELDS`; `decorate`/DTO: `busy`, `shipmentId` (Unterabfrage `SELECT id FROM shipments WHERE event_id = e.id AND deleted_at IS NULL`). `applyRowUpdate`: bei Statuswechsel `effects.onEventStatusChanged`. `remove`: vor dem `softDelete` `effects.onEventDeleted`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `backend/src/recurrence/recurrence-write.service.ts` | `materialize`: `busy: proto.busy ?? true` auf die Ausweichzeile.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `backend/src/recurrence/event-series.service.ts`     | Prototyp-Änderung: `busy: request.busy ?? proto.busy ?? true`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `backend/src/trash/trash.service.ts`                 | `TrashEntityType` aus `shared`; `list` vereinigt zusätzlich `procurement_items` (Titel = name), `shipments` (title), `shops` (name), Farbe `NULL`. `restore`: Tabelle je Typ; Sendung mit inzwischen vergebenem `event_id` → `event_id = null`; Laden mit belegtem Namen → 409 `SHOP_NAME_TAKEN`. `purge`: `DELETE` (Kaskaden laut 1.x). Verlauf `restored` – für die drei neuen Typen über `changeFeed.record` (nicht `ActivityService.record`), damit der Live-Zeiger rausgeht; nach dem Wiederherstellen einer Sendung `reconcileAcquisition` ist **nicht** nötig (sie fügt nur Verknüpfungen hinzu).                                                                                                                                                                                                                                                                                                                                                                                                             |

`recurrence-read.service.ts` (`virtualEventDto`: `busy: proto.busy ?? true`, `shipmentId: null`)
und `trash.controller.ts` (ganz) erledigt P0, weil sonst die Übersetzung bzw. die erzeugten Typen
erst nach B3 stimmen würden.

### 3.7 Lesesichten (B4)

| Datei                                                   | Änderung                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/procurement/procurement-read.service.ts`   | `shipmentChips(scope, from, to, today, filter: { tagIds?: string[] })`: ist `filter.tagIds` gesetzt und nicht leer → `[]` (Sendungen haben keine Tags; ein nach Tags gefilterter Kalender zeigt sie nicht). Sonst offene, nicht gelöschte Sendungen ohne Abdeckung (keine offene Aufgabe, kein Termin); `EXPECTED` (IN, nicht bereit, `expected_on` im Fenster), `PICKUP_UNTIL` (IN bereit, `pickup_until` im Fenster), `SEND_BY` (OUT, `send_by` im Fenster); `isOverdue = isShipmentLate`. `today`: lädt offene Sendungen (mit Termin-Tag), Artikel `OPEN` mit `needed_by` oder Läden, Gänge (`tripDateOf` aus frühestem Zeitblock, `earliest_start_at`, `latest_end_at`) und baut `computeProcurementHints`, `summarizeProcurement` und `shopCards`. |
| `backend/src/calendar/calendar.service.ts`              | `window`: `shipmentChips` parallel laden, mit demselben `tagIds`-Filter wie `dueChipsInWindow`. `today`: `procurement: await read.today(scope, today)`. `toScheduledEvent`: `busy: event.busy`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `backend/src/calendar/calendar.module.ts`               | importiert `ProcurementCoreModule` (macht P0).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `backend/src/notifications/briefing.service.ts`         | `composeBriefing({ …, procurement: today.procurement.summary })`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `backend/src/notifications/reminder-scanner.service.ts` | vierte Quelle `overdueShipments(now, from, zones)`: IN, offen, `ready_at IS NULL`, nicht gelöscht; Tag = Termin-Tag (nicht gelöschter Termin) oder `expected_on`; `fireAt = resolveWallClock(Tag + 3 Tage, 09:00)` (`REMINDER_DAY_TIME`); fällig, wenn `from ≤ fireAt ≤ now`. Titel «Sendung überfällig: <Titel>», Text «Erwartet am <Wochentag, TT.MM.> – nachfragen?», Link `{ entityType: 'SHIPMENT', entityId }`, `dedupeKey = shipment-overdue:<id>:<Tag>`; Empfänger: alle Mitglieder. `Due.link.entityType` wird `NotificationLinkType`. **Entscheid:** einmal je erwartetem Tag; wird das Datum verschoben, kann es erneut kommen.                                                                                                              |
| `backend/src/notifications/notifications.service.ts`    | `insert({ link })` nimmt `NotificationLink` (inkl. `SHIPMENT`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

**Ladenkarten (`shopCards`)** – **Entscheid:** Eine Karte bekommt ein Laden, wenn (a) ein offener
Gang mit `shop_id` und `tripDate ≤ heute` existiert, oder (b) dort Pakete abzuholen oder
abzugeben sind. Felder: `openItems` (OPEN mit dem Laden an beliebiger Stelle), `pickups`,
`dropoffs`, `taskId`/`taskTitle`/`tripDate` des frühesten solchen Gangs. Reihenfolge: mit Gang
zuerst, dann nach `openItems` absteigend. Die Aufgabe erscheint zusätzlich wie bisher unter
«Fällig» (Doppelung bewusst).

### 3.8 Querschnitt (P0)

- `backend/src/activity/change-feed.service.ts` → `liveEventOf`: `PROCUREMENT_ITEM`, `SHIPMENT`,
  `SHOP` werden zu gleichnamigen Realtime-Typen. Outbox bleibt TASK/EVENT-only.
- Suche: keine eigene Route; `SearchView` ruft die Listen mit `query`.

---

## 4. Frontend

### 4.1 Routen (`frontend/src/router/table.ts`, F1)

> **Stand 22.12.2026 (Trennung):** Die Tabelle unten ist abgelöst. Es gilt:
>
> | Pfad                     | Name             | Komponente                                  | Titel      |
> | ------------------------ | ---------------- | ------------------------------------------- | ---------- |
> | `besorgen`               | `besorgen`       | `views/ProcurementView.vue` (nur Liste)     | Besorgen   |
> | `sendungen`              | `sendungen`      | `views/ShipmentsView.vue` (`?status=`)      | Sendungen  |
> | `besorgen/laden/:shopId` | `besorgen-laden` | `views/ShopModeView.vue` (`props: true`)    | Ladenmodus |
> | `besorgen/liste`         | —                | Weiterleitung auf `besorgen` (mit Abfrage)  | —          |
> | `besorgen/sendungen`     | —                | Weiterleitung auf `sendungen` (mit Abfrage) | —          |
>
> Verlinkt wird mit `{ name: 'sendungen', query: { status } }`. Der Absatz unter der alten Tabelle
> gilt nur noch historisch.

| Pfad                                  | Name             | Komponente                                                                           | Titel      |
| ------------------------------------- | ---------------- | ------------------------------------------------------------------------------------ | ---------- |
| `besorgen/:reiter(liste\|sendungen)?` | `besorgen`       | `views/ProcurementView.vue` (Prop `reiter: 'liste' \| 'sendungen'`, fehlt = `liste`) | Besorgen   |
| `besorgen/laden/:shopId`              | `besorgen-laden` | `views/ShopModeView.vue` (`props: true`)                                             | Ladenmodus |

**Eine** Route mit Parameter statt zwei (bis 22.12.2026): `AppShell` schlüsselt `<component>` mit
`route.meta.art ?? route.name`, und `meta.art` ist auf `Area` typisiert. Mit einem gemeinsamen
Namen `besorgen` wechselt man zwischen Liste und Sendungen, ohne die Ansicht neu einzuhängen (die
Eingabe im Erfassungsfeld bleibt stehen). Verlinkt wird mit `{ name: 'besorgen', params: { reiter:
'sendungen' } }`. Kein Bereich im Sinne von `AREAS` (keine Tags, keine Ansichtsumschaltung).
Sendungen-Reiter liest `?status=READY|EXPECTED|TO_SEND|DONE` (Vorgabe `EXPECTED`). `table.spec.ts`
ergänzen.

### 4.2 Hooks und Schlüssel (P0 schreibt sie; danach Hotspot nur über die Leitung)

`frontend/src/api/queryKeys.ts`:

```ts
procurement: {
  all: ['procurement'] as const,
  shops: () => [...qk.procurement.all, 'shops'] as const,
  items: (filter?: unknown) => [...qk.procurement.all, 'items', filter ?? null] as const,
  item: (id: string) => [...qk.procurement.all, 'item', id] as const,
  suggestions: (q: string) => [...qk.procurement.all, 'suggest', q] as const,
  shipments: (filter?: unknown) => [...qk.procurement.all, 'shipments', filter ?? null] as const,
  shipment: (id: string) => [...qk.procurement.all, 'shipment', id] as const,
  shopMode: (shopId: string) => [...qk.procurement.all, 'shop-mode', shopId] as const,
},
```

`keysForEntity`: `TASK` und `EVENT` zusätzlich `[...qk.procurement.all]`; neu
`SHIPMENT` → `[procurement.all, calendar.all, tasks.all, events.all, ['today']]`;
`PROCUREMENT_ITEM` → `[procurement.all, ['today']]`; `SHOP` → `[procurement.all, tasks.all, ['today']]`.

`frontend/src/api/queries.ts`, neuer Abschnitt `// ── Besorgen ──` (alle Mutationen entwerten
`qk.procurement.all`, dazu `['today']`; Sendungs-Mutationen auch `qk.tasks.all`, `qk.events.all`,
`qk.calendar.all`):

| Hook                                                                                                                                                                                                                                     | Aufruf                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `useShops()`                                                                                                                                                                                                                             | GET shops                                           |
| `useCreateShop()`, `useUpdateShop()` (`{ id, body }`), `useDeleteShop()`                                                                                                                                                                 |                                                     |
| `useShopMode(shopId: MaybeRefOrGetter<string \| null>)`                                                                                                                                                                                  | GET mode                                            |
| `usePlanShopTrip()` (`{ shopId, body: PlanShopTripRequest }` → `TaskDto`)                                                                                                                                                                | POST plan                                           |
| `useProcurementItems(filter: MaybeRefOrGetter<ProcurementItemFilter>, enabled?)`                                                                                                                                                         | GET items                                           |
| `useProcurementItem(id)`                                                                                                                                                                                                                 | GET item                                            |
| `useItemSuggestions(q: MaybeRefOrGetter<string>)`                                                                                                                                                                                        | GET suggest, `enabled` ab 1 Zeichen                 |
| `useCreateProcurementItem()`, `useUpdateProcurementItem()`, `useDeleteProcurementItem()`, `useRelistItem()`                                                                                                                              |                                                     |
| `postItemAcquire(itemId: string, body: AcquireItemRequest, signal?: AbortSignal): Promise<ProcurementItemDto>`                                                                                                                           | **kein Hook**, für die Offline-Warteschlange        |
| `useShipments(filter, enabled?)`, `useShipment(id)`                                                                                                                                                                                      |                                                     |
| `useCreateShipment()`, `useUpdateShipment()`, `useDeleteShipment()`                                                                                                                                                                      |                                                     |
| `useSplitShipment()`, `useMergeShipment()`, `useMarkShipmentReady()`, `useUnreadyShipment()`, `useSetShipmentDone()`, `useCreateReturn()`, `useSetDeliveryWindow()`, `useRemoveDeliveryWindow()`, `usePlanErrand()`, `useUnplanErrand()` | jeweils `{ id, body? }` → `ShipmentActionResultDto` |

Ausserdem in `queries.ts` (P0): `invalidateEverything` entwertet zusätzlich `qk.procurement.all`
(Abhaken/Wieder-Öffnen von Aufgaben, Terminstatus und Papierkorb ändern Sendungen und Artikel);
`TrashTarget` wird `(typeof TRASH_PATHS)[TrashEntityType]` (`'tasks' | 'events' | 'items' |
'shipments' | 'shops'`).

### 4.3 Gemeinsame Bausteine (P0)

- `frontend/src/composables/useNotices.ts`: `showNotice(title, body, action?: { label: string;
run: () => void | Promise<void> })`; `Notice` bekommt `action?`.
  `components/automation/NoticeToasts.vue` zeigt den Knopf und schliesst danach.
- `frontend/src/composables/useProcurementDialogs.ts`: modulweiter Zustand
  `{ shipmentId: Ref<string | null>, itemId: Ref<string | null>, shipmentDraft:
Ref<ShipmentDraft | null>, itemDraft: Ref<CreateProcurementItemRequest | null> }`,
  `openShipment(id)`, `openItem(id)`, `newShipment(draft?: ShipmentDraft)`,
  `newItem(draft?: CreateProcurementItemRequest)`, `closeProcurementDialogs()`.
  `ShipmentDraft = Partial<CreateShipmentRequest> & { kind?: ShipmentShorthandKind }` (Vorbelegung
  für den Anlegemodus, z. B. aus der Schnellerfassung «Details …»).
- `frontend/src/components/procurement/ShorthandPreview.vue`: Props `{ kind: 'item' | 'shipment';
text: string; shops: ShopDto[] }`, zeigt die erkannten Teile als Marken (Laden, bis, Menge, Art)
  mit `parseItemShorthand`/`parseShipmentShorthand` und `matchShop`; unbekannte Läden als Marke
  «neuer Laden», mehrdeutige durchgestrichen mit Titel «Laden nicht eindeutig» (2.5).
- **Stubs für F1-Dateien, die F2 einbindet** (damit F2 ohne F1 kompiliert):
  `components/procurement/ProcurementDialogHost.vue` (leeres `<template>`) und
  `lib/offline-ticks.ts` (Signaturen aus 4.4, Rumpf mit `Map` im Speicher). Danach gehören beide F1.
- `frontend/src/composables/useServerEvents.ts`: nach jedem `hello` nach einer Wiederverbindung
  `window.dispatchEvent(new Event('planner:live-reconnected'))`.

### 4.4 Besorgen-Bereich (F1)

Dateien: `views/ProcurementView.vue`, `views/ShopModeView.vue`,
`components/procurement/{ShoppingList,ItemRow,ItemDialog,ItemCaptureField,ShopPicker,ShopsDialog,PlanTripDialog,OrderDialog,ShipmentList,ShipmentCard,ShipmentDialog,SplitDialog,ReadyDialog,ReturnDialog,DeliveryWindowDialog,PlanErrandDialog,ProcurementDialogHost}.vue`,
`lib/offline-ticks.ts`, `composables/useItemTicks.ts`, `composables/useProcurementUndo.ts`.

- **Liste:** oben `ItemCaptureField` (Kurzschrift mit `ShorthandPreview`, Autovervollständigung
  über `useItemSuggestions`; Auswahl eines besorgten Vorschlags → `useRelistItem`; unbekannte
  `@`-Läden werden wie in der Schnellerfassung angelegt, 4.5). Gruppen nach `mainShopId` (Name als
  Kopf, «Ohne Laden» zuletzt); je Gruppe «Einkauf einplanen» (`PlanTripDialog`) und «Ich bin hier»
  (→ `besorgen-laden`). Zeile: Haken, Name, Menge, «bis», Zustandsmarke (unterwegs/bereit/zurück).
  Auswahlmodus → «Bestellt bei …» (`OrderDialog`). Kopf: «Läden» (`ShopsDialog`) und **«Ich bin
  bei …»** (`ShopPicker`): Auswahl aus **allen** Läden mit `openItemCount + pickupCount > 0`
  (aus `useShops()`), → `besorgen-laden`. So erreicht man auch einen Laden, der nirgends
  Hauptladen ist (Migros als zweiter Laden für Milch).
  Abschnitt «Besorgt» (zugeklappt) mit «Wieder auf die Liste»; zeigt `acquiredLimit` Einträge
  (Vorgabe 50) und, solange `acquiredTotal` grösser ist, **«Mehr anzeigen»** (+50, höchstens 200;
  ältere findet die Autovervollständigung).
- **ItemDialog** (anlegen und ändern; Anlegen über `newItem`): Name, Menge, Notiz, «bis» (Datum,
  leerbar). Darunter die **Ladenliste**: Zeilen mit Laden (Auswahl aus `useShops()`, «+ Neuer
  Laden …» legt ihn über `useCreateShop` an), Preis in CHF (Eingabe `12.90` bzw. `12,90` →
  `priceRappen = 1290`, leer = `null`, Anzeige `CHF 12.90`) und Link (`https://…`, öffnet mit
  `target="_blank" rel="noopener noreferrer"`); Zeilen per Ziehgriff bzw. ↑/↓ sortierbar, die erste
  ist der **Hauptladen** (Marke «Hauptladen»). Haben mindestens zwei Läden einen Preis, trägt der
  günstigste die Marke «günstigster». Speichern schickt `shops` in der angezeigten Reihenfolge.
  Unten: verknüpfte Sendungen (`item.shipments`, Tipp → `openShipment`), «Löschen».
- **ShopsDialog:** Liste aller Läden mit Name, Art (`Laden` / `Online`), übliche Dauer
  (`defaultMinutes`, Minuten, leer = 60) und «Löschen» (Bestätigung: «Artikel rücken auf ihren
  nächsten Laden.»); «Neuer Laden». 409 `SHOP_NAME_TAKEN` → Fehler am Namensfeld.
- **PlanTripDialog:** Wann (Vorgabe heute bzw. nächster gewählter Wochentag), Uhrzeit optional,
  Dauer (Vorgabe `shop.defaultMinutes ?? 60`), Wiederholen (Aus / jede Woche / alle n Wochen +
  Wochentag-Chips; der Tag von «Wann» ist immer angewählt). Nach Erfolg: Hinweis «Einkauf
  eingeplant».
- **OrderDialog** («Bestellt bei …»): Händler (Auswahl, vorbelegt mit dem Hauptladen der Auswahl,
  sonst dem ersten `ONLINE`-Laden), Bestellnummer (optional), Versanddienst, Sendungsnummer/Link,
  erwartet am (Datum, optional), je gewähltem Artikel ein Feld «Menge in diesem Paket»
  (`quantityNote`, optional). → `useCreateShipment({ direction: 'IN', items, … })` (seit
  22.12.2026 nur mit dem Haken «Paket als Sendung verfolgen», sonst `/acquire`; siehe Hinweis oben); 409
  `ITEM_ACQUIRED` zeigt den Artikel mit «Wieder auf die Liste?».
- **Sendungen-Reiter** (seit 22.12.2026 eigener Bereich `/sendungen`, «+ Neu» öffnet das Diktat;
  siehe Hinweis oben): Reiter Abholbereit / Erwartet / Verschicken / Erledigt mit Zählern aus
  `counts`; Karten mit Datum, Ort, Frist (rot bei `isLate`), «Paket n von m» bei `siblingCount`.
  Neue Sendungen über **«+ Neu»** in der Kopfzeile von Besorgen (Sendung vorgewählt, siehe
  `docs/spec-plus-neu.md`); der frühere Knopf «Neue Sendung» im Reiter ist entfallen.
- **ShipmentDialog** hat zwei Modi. **Anlegen** (`newShipment(draft)`): oben die Art als Segmente
  **Erwartet | Liegt bereit | Rücksendung | Verschicken** (→ `direction`/`outKind`/`readyAt`);
  Felder je Art (Titel, Händler, Bestellnummer, Versanddienst, Sendungsnummer, erwartet am bzw.
  Abholort + abholen bis bzw. Abgabeort + aufgeben bis, «Ersatz nötig» nur bei Rücksendung,
  Artikel optional über eine Auswahl offener bzw. – bei OUT – besorgter Artikel, Notiz). «Liegt
  bereit» und OUT mit Ort zeigen den Haken «Abholen einplanen» bzw. «Abgeben einplanen»
  (vorangehakt) → `planTask`. So entstehen auch «Paket von Mami» und Geschenke ohne Schnellerfassung.
  **Ändern** (`openShipment(id)`): Felder je Richtung; Aktionen je Zustand: `EXPECTED/OVERDUE` →
  «Liegt bereit …» (`ReadyDialog`, Haken «Abholen einplanen» vorangehakt), «Lieferfenster …»
  (`DeliveryWindowDialog`, Schalter «bestätigt»), «Aufteilen …» (`SplitDialog`), «Erhalten»;
  `READY` → «Abgeholt», «Doch nicht bereit», ohne offene Aufgabe zusätzlich «Abholen einplanen …»
  (`PlanErrandDialog`); `DONE` (IN) → «Zurückschicken …» (`ReturnDialog`, «Ersatz nötig»),
  «Nicht erhalten»; `TO_SEND` → «Abgegeben», ohne offene Aufgabe «Abgeben einplanen …»
  (`PlanErrandDialog`), mit erzeugter Aufgabe «Nicht mehr einplanen» (`useUnplanErrand`);
  `DONE` (OUT) → «Nicht abgegeben». Verknüpfte Aufgabe/Termin als Link (öffnet den jeweiligen
  Dialog). «Zusammenführen» gibt es **nicht** als Knopf (nur Rückgängig des Aufteilens).
- **SplitDialog:** je Artikel «verschieben» / «in beiden» / «bleibt» mit Mengenvermerken; Feld
  **Bestellnummer**, vorbelegt mit der der Quelle; hat die Quelle keine, ist es Pflicht (Hinweis
  «Damit die Pakete zusammengehören»).
- **PlanErrandDialog:** Ort (Auswahl aus `useShops()`, vorbelegt mit `pickupShopId`), Text «Frist:
  …» aus der Sendung → `usePlanErrand`; Hinweis «An den Gang am Sa angehängt» bzw. «Aufgabe
  angelegt» je nach `taskCreated`, mit Rückgängig.
- **useProcurementUndo:** `runUndo(undo: ProcurementUndoDto)` ruft die passende Mutation. Jede
  Aktion mit `undo ≠ null` zeigt `showNotice(titel, text, { label: 'Rückgängig', run })`.
- **ProcurementDialogHost.vue:** rendert `ShipmentDialog`/`ItemDialog` nach
  `useProcurementDialogs` (Anlegen und Ändern), ruft beim Einhängen und bei
  `online`/`planner:live-reconnected` `flushTicks()`. Wird von F2 in `AppShell.vue` eingehängt
  (P0 hat einen leeren Stub angelegt).
- **Ladenmodus:** grosse Zeilen (min. 56 px), oben «Abholen hier» (`pickups`) und «Abgeben hier»
  (`dropoffs`) mit Haken → `useSetShipmentDone` (nur online; offline deaktiviert mit Hinweis
  «braucht Empfang»), darunter Artikel nach `walk_rank`. Abgehakte wandern in «Im Korb» (nur lokal,
  sessionweise; **Entscheid**), mit Rückgängig. Unten «Einkauf abschliessen»: mit `task` →
  sind Pakete in «Abholen/Abgeben hier» **nicht** abgehakt, einmal fragen: «1 Paket nicht
  abgehakt – trotzdem als abgeholt markieren?» (Ja → weiter; Nein → zurück, nichts passiert),
  denn Folge 5 erledigt alle Pakete am Gang. Dann `useCompleteTask` und Hinweis «Einkauf
  abgeschlossen · n noch offen» (n = verbleibende Zeilen) mit «Rückgängig» (`useReopenTask`); ohne
  Gang → zurück. Offline ist «Einkauf abschliessen» deaktiviert mit «braucht Empfang». Zähler
  offener Offline-Haken im Kopf («2 Haken warten auf Empfang»).

**Offline-Warteschlange** (`lib/offline-ticks.ts`):

```ts
export interface QueuedTick {
  itemId: string
  workspaceId: string
  acquired: boolean
  shopId: string
  tickPosition: number | null
  tickedAt: string
  queuedAt: string
  attempts: number
}
export async function queueTick(tick: QueuedTick): Promise<void> // überschreibt je itemId (letzter Zielzustand gewinnt)
export async function pendingTicks(workspaceId: string): Promise<QueuedTick[]> // nach queuedAt
export async function removeTick(itemId: string, queuedAt: string): Promise<void> // nur, wenn unverändert
export async function clearTicks(): Promise<void> // beim Abmelden (F2 ruft es in AppShell)
```

IndexedDB `planner-offline`, Version 1, Store `ticks`, `keyPath: 'itemId'`. **Jeder** Zugriff in
`try/catch`; ohne IndexedDB (privates Fenster) fällt das Modul auf eine `Map` im Speicher zurück.
`composables/useItemTicks.ts`:
`useItemTicks(shopId?: MaybeRefOrGetter<string | null>) → { tick(item, acquired), pending:
Ref<QueuedTick[]>, flush, startTrip() }` und `flushTicks()` (modulweit).

- `tick`: optimistisch im Cache setzen (`setQueryData` auf `qk.procurement.items(...)`/`shopMode`),
  dann `postItemAcquire` mit 8 s Zeitlimit.
- **`tickPosition`** ist ein Zähler **je Einkauf**, nur im Speicher: `ShopModeView` ruft beim
  Einhängen `startTrip()`, das den Zähler für diesen Laden auf 0 setzt. Jeder Haken in diesem
  Durchgang bekommt die nächste Zahl. So liegen die Positionen zweier Einkäufe auf derselben
  Skala, und `nextWalkRank` mittelt Vergleichbares. Ausserhalb des Ladenmodus: `tickPosition =
null`, `shopId = null` (lernt nichts, Entscheid 27).
- **In die Warteschlange** geht ein Haken nur **im Ladenmodus** (`shopId ≠ null`), wie entschieden.
  Netzfehler (`TypeError`, `AbortError`, `navigator.onLine === false`) oder 5xx/408/429 →
  `queueTick`. In der Liste führt derselbe Fehler zu: Optimismus zurücknehmen, Hinweis «Kein
  Empfang – der Haken wurde nicht gespeichert.» 401 → wie Netzfehler (der Client erneuert die
  Anmeldung; Abmelden leert die Warteschlange ohnehin). Andere 4xx → Optimismus zurücknehmen,
  Hinweis.
- **Überlagerung:** `ShoppingList` und `ShopModeView` legen `pending` (die wartenden Haken dieses
  Mandanten) **über** die Serverdaten (`computed`: Zielzustand aus der Warteschlange gewinnt).
  Grund: `useServerEvents` entwertet beim Wiederverbinden alle Abfragen, bevor `flushTicks`
  läuft; ohne Überlagerung tauchten abgehakte Artikel kurz (oder bei Fehlschlag dauerhaft) wieder
  auf.
- **Nachsenden** (`flushTicks`): nacheinander, bei `online`, `planner:live-reconnected`, beim
  Einhängen des Hosts und alle 30 s solange etwas wartet; Erfolg oder 403/404 → `removeTick` (bei
  403/404 Hinweis «Ein Haken liess sich nicht nachtragen»); 401 und Netzfehler → Abbruch, später
  wieder. Danach `qk.procurement.all` entwerten.
- Idempotenz: der Server wertet nur den Zielzustand.

**Entscheid:** Nur Artikel-Haken im Ladenmodus gehen offline (genau die Entscheidung «Ohne
Empfang»); Pakete und «Einkauf abschliessen» brauchen Empfang.

### 4.5 Integration in den Bestand (F2)

| Datei                                                                                                                     | Änderung                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `components/layout/AppShell.vue`                                                                                          | Bodenleiste: **Heute, Aufgaben, Termine, Besorgen, Mehr** (Besorgen: `ShoppingBasket`, Ziel `{ name: 'besorgen' }`, aktiv bei `route.name` beginnt mit `besorgen`). Die Suche fällt aus der Bodenleiste und wird zur **Lupe in der Kopfzeile** (Telefon; `RouterLink` auf `suche`, `aria-label="Suche"`, links neben der Glocke). Seitenleiste (Desktop): Eintrag «Besorgen» nach «Termine». `<ProcurementDialogHost />` einhängen. `logout()`: vor `session.logout()` `await clearTicks()` (try/catch).                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `components/layout/QuickCapture.vue`                                                                                      | Umschalter **Aufgabe \| Besorgen \| Sendung** (Segmente, letzter Modus in `localStorage`, try/catch). Besorgen: `parseItemShorthand` + `ShorthandPreview` → `useCreateProcurementItem`. Läden über `matchShop`; **unbekannte** `@`-Wörter werden vorher nacheinander über `useCreateShop` angelegt (409 `SHOP_NAME_TAKEN` → `useShops` neu laden, erneut `matchShop`); ohne `@`-Wort wird `shops` **weggelassen** (nicht `[]`), damit ein wieder auf die Liste gesetzter Artikel seine Läden behält. Hinweis «Wieder auf die Liste gesetzt» bei `relisted`. Sendung: `parseShipmentShorthand` → `useCreateShipment` (`READY` → `readyAt: jetzt`, `planTask: true`; RETURN/SEND mit Ort → `planTask: true`; unbekannte Orte/Händler ebenso anlegen). Platzhalter je Modus: «Milch 2l @coop bis fr», «abholen @post bis 12.12.». «Details …» öffnet den Anlegemodus (`newItem(draft)` bzw. `newShipment(draft)`) mit dem Erkannten. |
| `components/task/TaskDialog.vue`                                                                                          | Feld «Laden» (`<select>` aus `useShops`, leer = kein Laden) → `shopId`. **`shopId` nur mitschicken, wenn der Benutzer das Feld geändert hat** (sonst würde ein gelöschter Laden, den das DTO als `null` zeigt, beim nächsten Speichern endgültig gelöst). Mit `task.shopId`: Knopf **«Einkaufsliste öffnen»** (→ `besorgen-laden`). Bei `task.deadlineLocked`: Deadline-Feld gesperrt mit Text `task.deadlineLockLabel` («aus Abholfrist») und Link «Sendung öffnen» (erste Sendung über `useShipments({ taskId })`); die Deadline wird dann nicht mitgeschickt. `task.shipmentCount > 0`: Zeile «n Pakete hängen an diesem Gang». Mit `task.planSlot`: statt `AfterCompletionEditor` der Text `recurrenceText` und «Rhythmus beenden» (`afterCompletion: null`).                                                                                                                                                                 |
| `components/task/TaskRow.vue`                                                                                             | Mit `task.shopId`: Korb-Symbol (`ShoppingBasket`, `aria-label="Einkaufsliste öffnen"`) → `besorgen-laden`. Nach erfolgreichem Abhaken `announceCompletion(task)` (Stand vor dem Abhaken).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `views/BoardView.vue`                                                                                                     | Nach Abhaken bzw. Ziehen in eine DONE-Spalte `announceCompletion(task)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| neu `composables/useCompletionNotices.ts`                                                                                 | `announceCompletion(before: Pick<TaskDto, 'id' \| 'shopId' \| 'shipmentCount' \| 'shopOpenItemCount'>)`: hat die Aufgabe einen Laden oder Pakete, **ein** Hinweis aus den Teilen «Einkauf erledigt» (mit Laden), «n Paket(e) als abgeholt/abgegeben markiert» (`shipmentCount > 0`), «n Artikel noch offen» (`shopOpenItemCount > 0`), mit «Rückgängig» (`useReopenTask`). Ohne Laden und Pakete: nichts (bisheriges Verhalten). `announceEventCompleted(event, previousStatus)`: bei `event.shipmentId` Hinweis «Sendung als erhalten markiert» mit «Rückgängig» (`useSetEventStatus` zurück auf `previousStatus`). Der Ladenmodus (F1) hat seinen eigenen Hinweis.                                                                                                                                                                                                                                                              |
| `components/event/EventDialog.vue`                                                                                        | Schalter «Belegt keine Zeit» (= `!busy`), ausgeblendet bei `blocksCapacity`. Mit `event.shipmentId`: Zeile «Lieferfenster für eine Sendung» + «Sendung öffnen» (`openShipment`) und Hinweis «Durchgeführt markiert die Sendung als erhalten». Statuswechsel auf `COMPLETED` → `announceEventCompleted`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `views/TodayView.vue` + `components/procurement/TodayProcurementCard.vue`                                                 | Karte «Besorgen» aus `today.procurement`: je `shopCards`-Eintrag «Coop · 7 Artikel · 1 Paket» (Tipp → `besorgen-laden`), darunter `hints` (Tipp → `openShipment`/`openItem`). Leer → nichts anzeigen. Die Nachfrage «Durchgeführt?» bei vergangenen Terminen ruft nach `COMPLETED` ebenfalls `announceEventCompleted`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `components/calendar/WeekGrid.vue`, `MonthGrid.vue`, `views/CalendarView.vue`, neu `components/calendar/ShipmentChip.vue` | `shipmentChips` in der Ganztageszeile (Paket-Symbol, Text je `kind`: «erwartet», «abholen bis», «aufgeben bis», rot bei `isOverdue`), Klick → `openShipment`. Termine mit `busy = false` gestrichelt umrandet. Leerzustand in `CalendarView` zählt `shipmentChips` mit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `views/SearchView.vue`                                                                                                    | zusätzlich Abschnitte «Besorgen» (`useProcurementItems({ query, acquiredLimit: 20 })`) und «Sendungen» (`useShipments({ query })` und `{ tab: 'DONE', query }`); Platzhalter «Aufgaben, Termine, Artikel und Sendungen durchsuchen …».                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `views/TrashView.vue`                                                                                                     | `TYPE_LABELS` + Artikel/Sendung/Laden; Pfad über `TRASH_PATHS`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `views/NotificationsView.vue`                                                                                             | Link `SHIPMENT` → `openShipment`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `composables/useFormat.ts`                                                                                                | `FIELD_LABELS` + `shopId: 'Laden'`, `busy: 'Belegt Zeit'`; `ACTIVITY_ACTION_LABELS` + die Aktionen aus 3.5.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

---

## 5. Testplan

### 5.1 Shared (Vitest, P0)

- `procurement/state.test.ts`: komplette Tafeln aus 2.3 (`shipmentState`, `itemState` inkl.
  `listedAt`-Filter: erledigte alte Verknüpfung zählt nicht, offene alte zählt; offene
  `OUT/SEND`-Verknüpfung ergibt **nicht** `RETURNING`, offene `OUT/RETURN` schon), `allInboundDone`,
  `isShipmentLate`, `shipmentEventDate` (ganztägig vs. 23:30 Ortszeit am Vortag in UTC),
  `nextWalkRank`.
- `procurement/plan.test.ts`: Tafel `nextShopTripDate` (inkl. «alle 2 Wochen Mo und Do»);
  `slotStart` über die Umstellung auf Winterzeit (17:30 bleibt 17:30); `describePlanSlot`;
  `tripDateOf` (Block vor `earliestStartAt`, Deadline-Tag bei exklusiver Grenze).
- `procurement/shorthand.test.ts`: Tafeln aus 2.5; «di» am Dienstag; «30.11.» am 01.12. → Folgejahr;
  «31.02.» bleibt Text; «so» mitten im Text bleibt Text; Umlaute («übermorgen», «uebermorgen»);
  `retour zalando` → leerer Titel; `matchShop` exakt/Präfix/mehrdeutig.
- `procurement/titles.test.ts`, `procurement/hints.test.ts` (jeder Hinweis, Unterdrückung durch
  Aufgabe/Termin, `NEEDED_UNPLANNED` mit Gang vor/nach `neededBy`, `summarizeProcurement`).
- `occupancy.test.ts`/`day-load.test.ts`: `busy: false` zählt nicht zur Auslastung, fehlendes
  `busy` zählt. `briefing.test.ts`: Besorgen-Zeile, keine Zeile bei lauter Nullen.

### 5.2 API (Testcontainers, Paket T)

Jede Datei mit dem Muster aus `time-blocks.api-spec.ts` (`startApiHarness`, `reset`,
`createFirstUser`); die Harness prüft die Datenbank-Isolation bereits.
`backend/test/fixtures.ts` + `createShop`, `createItem`, `createShipment`.

- `backend/test/procurement-items.api-spec.ts`: Läden anlegen/umbenennen/Name doppelt (409),
  löschen → Artikel rückt auf nächsten Laden; Artikel mit Läden/Preis/Link; `neededBy` kommt als
  exakt `'2026-12-12'` zurück; Anlegen mit Namen eines besorgten Artikels → `relisted: true`, und
  ohne `shops` im Rumpf (bzw. mit `[]`) behält er seine Läden samt Preis und `walk_rank`;
  `acquire` zweimal → einmal Verlauf; `untick`; `walk_rank` lernt (zwei Durchgänge, Reihenfolge im
  Ladenmodus); `tickedAt` älter als 7 Tage → jetzt; `suggest`; `query`; Papierkorb (Artikel und
  Laden: Liste, Wiederherstellen, Name belegt → 409, endgültig löschen entfernt Verknüpfungen);
  `plan` einmalig mit Uhrzeit (Zeitblock, `shopId`, `latestEndAt` = **Folgetag 00:00 Ortszeit**
  des gewählten Tages, nicht zwei Tage später), ohne Uhrzeit (`plannedMinutes = 0`, erscheint im
  Filter «ohne Zeitblock» = «Zu planen»), wiederholt (falscher Wochentag → 400; Abhaken →
  Nachfolger am nächsten Donnerstag mit Zeitblock 17:30 und gleichem `shopId`, `recurrenceText`
  «jeden Do, 17:30»; **Wieder-Öffnen** → 200, Nachfolger samt Zeitblock weg, kein
  `SUCCESSOR_IN_USE`); Laden einer Serien-Aufgabe ändern → Nachfolger hat den neuen Laden; Liste
  ohne `acquiredLimit` → höchstens 50 Besorgte, `acquiredTotal` stimmt; `VIEWER` 403 auf jedem
  Schreibweg; fremder Mandant 404 auf jedem Weg.
- `backend/test/shipments.api-spec.ts`: Folge 1 (Artikel `ON_THE_WAY`; besorgter Artikel → 409;
  OUT mit besorgtem Artikel → 201); Folge 2 (`MOVE`, `SHARE` mit Mengen; Artikel erst `ACQUIRED`,
  wenn beide Pakete erledigt; ohne Bestellnummer → 400 `ORDER_REF_REQUIRED`, mit `orderRef` im
  Rumpf → beide Pakete tragen sie, `siblingCount = 1`); Abgleich (Paket A erledigt, B offen: B
  löschen → Artikel `ACQUIRED`; ebenso Artikel per PATCH `items` aus B entfernen; PATCH `items` mit
  besorgtem Artikel → 409); Geschenk (`OUT/SEND` mit besorgtem Artikel → Artikel bleibt
  `ACQUIRED`, nicht `RETURNING`); Folge 3 idempotent, `undone` nimmt Besorgt zurück;
  Lieferfenster (Termin `PROVISIONAL`, `busy = false`, `expected_on` leer; Termin verschieben →
  `date` folgt; zweiter Aufruf ändert; Termin über `DELETE /events/:id` löschen → Sendung hat
  `expectedOn` = Tag des Termins, `event: null`, Kalendermarke wieder da);
  Folge 4 (Termin `COMPLETED` → erledigt; zurück auf `PLANNED` → wieder offen); Folge 5 (Gang
  abhaken → Paket erledigt, Artikel bleiben offen; `reopen` nimmt es zurück; Status-Ziehen im
  Board wirkt gleich); Folge 6 (erzeugte Aufgabe 15 min, Deadline = Folgetag 00:00 der Frist,
  `deadlineLocked`; Anhängen an Post-Gang vor der Frist, nicht an einen danach; `PATCH
pickupUntil` zieht die Deadline nach, **ohne** dass die Aufgabe danach als berührt gilt
  (`unready` legt sie trotzdem in den Papierkorb); `PATCH /tasks` mit anderer Deadline → 409,
  mit derselben Deadline als Mittag des Tages (wie der Dialog sie schickt) → 200; Regel, die die
  Deadline setzt → Lauf erfolgreich, Deadline unverändert; `unready` legt die unberührte Aufgabe in
  den Papierkorb; Paket von Hand erledigt → erzeugte Aufgabe erledigt, Rückgängig öffnet sie
  wieder); `plan-errand` für eine Rücksendung ohne Ort (Aufgabe «Rücksendung aufgeben (…)» mit
  Deadline aus `send_by`; `DELETE :id/errand` legt sie wieder weg); Folge 7 (mit Ersatz → Artikel
  `OPEN`, ohne → bleibt `ACQUIRED`; Rücksendung offen → `RETURNING`; Artikel zwischendurch von Hand
  wieder auf die Liste gesetzt und neu besorgt → bleibt `ACQUIRED`); Reiter und `counts`;
  Papierkorb mit vergebenem Termin; Wiederherstellen einer Sendung sendet Live-Zeiger; Verlauf mit
  Herkunft System; Live-Zeiger `SHIPMENT` (Helfer `sse.ts`); `VIEWER`/fremd.
- `backend/test/procurement-views.api-spec.ts`: Kalender `shipmentChips` (drei Arten,
  Unterdrückung durch Aufgabe/Termin, `isOverdue`, leer bei gesetztem `tagIds`-Filter);
  `TaskDto.shopOpenItemCount`; Heute `shopCards` und jeder Hinweis-Typ;
  `BriefingService.scan` → Payload `procurement` und Textzeile; `ReminderScanner.scan` zweimal →
  genau eine «Sendung überfällig» mit Link `SHIPMENT`; `busy = false` senkt `occupiedMinutes` im
  Kalenderfenster.
- Bestehende Specs anpassen: `events.api-spec.ts` (`busy` Vorgabe true, `shipmentId: null`),
  `tasks.api-spec.ts` (`shopId`, unbekannter Laden 404), `comments-trash.api-spec.ts` (neue Typen,
  unbekannter Pfad 400), `notifications.api-spec.ts` (Link-Typen).

### 5.3 Frontend (Vitest)

`lib/offline-ticks.spec.ts` (Speicher-Rückfall, letzter Zielzustand gewinnt, `removeTick` nur bei
unverändertem `queuedAt`), `composables/useItemTicks.spec.ts` (Netzfehler im Ladenmodus →
Warteschlange, in der Liste → zurückgenommen; 404 → verworfen; 401 → bleibt; Nachsenden in
Reihenfolge; **Überlagerung**: nach einer Entwertung mit alten Serverdaten bleibt ein wartender
Haken sichtbar abgehakt; **zwei Einkäufe** in einer Sitzung beginnen beide bei `tickPosition` 0),
`composables/useCompletionNotices.spec.ts` (Teile des Hinweises je Laden/Pakete/offene Artikel,
nichts ohne beides), `router/table.spec.ts` (seit 22.12.2026: `besorgen`, `sendungen`, Weiterleitungen `besorgen/liste`
und `besorgen/sendungen`, `besorgen/laden/:id`).

---

## 6. Arbeitsteilung

### 6.1 Reihenfolge

1. **P0 Fundament** (allein, zuerst; danach eingefroren). P0 endet mit grünem `pnpm typecheck`
   und `pnpm test` (bestehende Tests unverändert grün).
2. Parallel: **B1, B2, B3, B4, F1, F2** (keine gemeinsame Datei).
3. **T Tests** (API-Specs und Anpassungen bestehender Specs), danach Gesamtlauf
   `pnpm api:generate && pnpm typecheck && pnpm test && pnpm test:api && pnpm lint`.

**Erzeugte Typen:** `frontend/src/api/schema.d.ts` und `backend/openapi.json` stehen in
`.gitignore`. Sie reisen also **nicht** mit einem Commit in andere Arbeitsbäume. Jedes Paket führt
nach dem Übernehmen von P0 selbst `pnpm api:generate` aus. Der Befehl startet das `AppModule`, und
TypeORM verbindet sich dabei: der Dev-Postgres (Docker, Port **5433**) muss laufen. Da P0 alle
Controller fertig liefert, ändert sich der Vertrag in B1–B4 nicht mehr; T erzeugt vor dem
Gesamtlauf trotzdem noch einmal neu.

### 6.2 Pakete und Dateibesitz

| Paket                       | Besitzt (nur dieses Paket ändert)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0 Fundament**            | Migration `1788580000000-Procurement.ts`; alle Entitäten (`backend/src/procurement/*.entity.ts`, Änderungen an `task.entity.ts`, `event.entity.ts`, `activity-log.entity.ts`, `notification.entity.ts`); `backend/src/database/data-source.ts`; `backend/src/app.module.ts`; `backend/src/procurement/procurement.module.ts`, `procurement-core.module.ts`, `shops.controller.ts`, `items.controller.ts`, `shipments.controller.ts` (fertig) und **Stubs** aller Dienste aus 3.2; Import von `ProcurementCoreModule` in `tasks.module.ts`, `events.module.ts`, `calendar.module.ts`; `backend/src/activity/change-feed.service.ts`; `backend/src/trash/trash.controller.ts` **ganz** (Schema aus `shared`, `@ApiParam enum: Object.values(TRASH_PATHS)`, `toEntityType` über `trashEntityTypeOfPath`, unbekannt → 400), damit die erzeugten Typen den Pfadparameter schon richtig kennen; **ganz `shared/`** inkl. Tests; **Durchreiche-Signaturen** aus 3.2 in `tasks.service.ts` (`createWithin(…, options)`), `events.service.ts` (`createWithin`-Stub) und `recurrence/task-series.service.ts` (`attach(…, planSlot?)`, `spawnNext(…, previousOccurrenceStart?)`); `recurrence/recurrence-read.service.ts` `virtualEventDto` (`busy`, `shipmentId: null` – endgültig); Kompilier-Platzhalter in `task-mapper.ts` (`shopId: null`, `shopOpenItemCount: null` …), `events.service.ts` (`busy`, `shipmentId: null`), `calendar.service.ts` (`shipmentChips: []`, `procurement: EMPTY_TODAY_PROCUREMENT`), jeweils mit `// TODO(B3)` bzw. `// TODO(B4)`; `frontend/src/api/queryKeys.ts`, `frontend/src/api/queries.ts` (inkl. `invalidateEverything` + `qk.procurement.all`, `TrashTarget` erweitert); `useNotices.ts`, `NoticeToasts.vue`, `useProcurementDialogs.ts`, `ShorthandPreview.vue`, `useServerEvents.ts`; **Stubs** `components/procurement/ProcurementDialogHost.vue` und `lib/offline-ticks.ts` (gehen danach an F1); Kompilierkorrekturen im Frontend für die neuen Pflichtfelder, ausdrücklich `composables/useCompletion.spec.ts`, `composables/useTemplates.spec.ts` und jede weitere Spec, die volle DTOs baut. |
| **B1 Besorgen & Einplanen** | `backend/src/procurement/shops.service.ts`, `items.service.ts`, `item-mapper.ts`, `shop-plan.service.ts`; `backend/src/recurrence/task-series.service.ts` (ab P0; inkl. `removeUntouchedSuccessor`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **B2 Sendungen & Folgen**   | `backend/src/procurement/shipments.service.ts`, `shipment-mapper.ts`, `errand-task.service.ts`, `shipment-effects.service.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **B3 Bestand**              | `backend/src/tasks/tasks.service.ts` (ab P0), `task-mapper.ts`; `backend/src/events/events.service.ts` (ab P0); `backend/src/recurrence/recurrence-write.service.ts`, `event-series.service.ts`; `backend/src/trash/trash.service.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **B4 Lesesichten**          | `backend/src/procurement/procurement-read.service.ts`; `backend/src/calendar/calendar.service.ts`; `backend/src/notifications/reminder-scanner.service.ts`, `briefing.service.ts`, `notifications.service.ts` (inkl. `NotificationRow`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **F1 Besorgen-Bereich**     | `frontend/src/router/table.ts`, `table.spec.ts`; `views/ProcurementView.vue`, `views/ShopModeView.vue`; `components/procurement/*` **ausser** `ShorthandPreview.vue` und `TodayProcurementCard.vue` (inkl. `ProcurementDialogHost.vue` ab P0); `lib/offline-ticks.ts` (ab P0, +spec); `composables/useItemTicks.ts` (+spec), `composables/useProcurementUndo.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **F2 Integration**          | `components/layout/AppShell.vue` (inkl. Abmelden → `clearTicks`), `QuickCapture.vue`; `components/task/TaskDialog.vue`, `TaskRow.vue`; `views/BoardView.vue`; `components/event/EventDialog.vue`; `views/TodayView.vue`, `components/procurement/TodayProcurementCard.vue`; `components/calendar/WeekGrid.vue`, `MonthGrid.vue`, `ShipmentChip.vue`; `views/CalendarView.vue`, `SearchView.vue`, `TrashView.vue`, `NotificationsView.vue`; `composables/useFormat.ts`, `composables/useCompletionNotices.ts` (+spec).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **T Tests**                 | `backend/test/procurement-items.api-spec.ts`, `shipments.api-spec.ts`, `procurement-views.api-spec.ts`, `fixtures.ts`; Anpassungen in `events.api-spec.ts`, `tasks.api-spec.ts`, `comments-trash.api-spec.ts`, `notifications.api-spec.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

### 6.3 Hotspots

| Datei                                                                                                                     | Besitzer                           | Regel                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `shared/src/index.ts`, `shared/src/constants.ts`, `shared/src/contracts/*`                                                | P0                                 | nach P0 eingefroren; Änderungswunsch an die Leitung                                                     |
| `backend/src/app.module.ts`, `data-source.ts`, `procurement*.module.ts`                                                   | P0                                 | Provider stehen schon drin; parallele Pakete ändern sie nicht                                           |
| `frontend/src/api/queries.ts`, `queryKeys.ts`                                                                             | P0                                 | nach P0 eingefroren; ein neu nötiger Hook kommt in eine eigene Datei des Pakets                         |
| `frontend/src/api/schema.d.ts`, `backend/openapi.json`                                                                    | niemand (erzeugt, in `.gitignore`) | jedes Paket erzeugt sie nach P0 selbst mit `pnpm api:generate` (Dev-Postgres auf 5433 muss laufen, 6.1) |
| `tasks.service.ts`, `events.service.ts` → danach B3; `task-series.service.ts` → danach B1; `trash.controller.ts` → nur P0 | P0 zuerst                          | P0 setzt nur Signaturen bzw. den ganzen Controller; danach ändert nur der genannte Besitzer             |
| `backend/src/activity/change-feed.service.ts`                                                                             | P0                                 | –                                                                                                       |
| `backend/test/fixtures.ts`                                                                                                | T                                  | –                                                                                                       |

### 6.4 Abhängigkeiten zur Laufzeit (nicht zur Übersetzung)

B1 ruft `TasksService.createWithin(…, { planSlot })` und `loadShipmentDtos`; B2 ruft
`TasksService.createWithin` und `EventsService.createWithin/updateWithin`; B3 ruft die Haken von
`ShipmentEffectsService`; B4 liest nur. Alle Signaturen stehen in 3.2 und kompilieren ab P0;
fachlich grün wird es erst, wenn alle Pakete gelandet sind – deshalb kommen die API-Tests in T.
F2 öffnet Dialoge ausschliesslich über `useProcurementDialogs` und verlinkt die Routen nur über die
Namen aus 4.1 (`besorgen`, `besorgen-laden`). F2 bindet `ProcurementDialogHost.vue` und
`clearTicks` aus F1-Dateien ein, deren Stubs P0 angelegt hat; F1 ändert ihre Schnittstelle nicht.

---

## 7. Entscheide im Überblick

Markiert mit **(Zusatz)** sind Punkte, die über den genehmigten Entwurf hinausgehen und die die
Leitung ausdrücklich bestätigen soll.

1. Wocheneinkauf: `AFTER_COMPLETION` (Einheit WEEK) + `TaskPrototype.planSlot` statt RRULE für Aufgaben (0, 2.4, 3.4). **(Zusatz, Verhaltensunterschied):** nur eine offene Instanz; ein verpasster Do erzeugt keinen neuen, bis der alte abgehakt ist.
2. Aufgaben-Instanzen sind echte Zeilen; «materialisieren» betrifft nur Termine; Lieferfenster sind nie Serientermine (0, 3.5).
3. `send_by` statt `return_until`; `out_kind` RETURN|SEND; Namen `TO_SEND`, `SEND_BY`, `SEND_DUE` (1.4, 2.2).
4. Neue Spalten `listed_at`, `shipment_items.created_at/workspace_id`, `task_generated`, `done_via`, `done_effects` (1.2–1.5).
5. Zusammengesetzte FKs mit `ON DELETE SET NULL (spalte)`, PG ≥ 15; in den Entitäten schlichte Spalten, `db:generate`-Abweichung bekannt (1, 1.7).
6. Verbindungstabellen ohne `deleted_at` (1).
7. `shopId`/`busy` nicht in den `*WritableFields` (keine Regeln, keine Vorlagen) (2.9).
8. Typname `PROCUREMENT_ITEM` statt `ITEM`, zusätzlich `SHOP` (Papierkorb, Verlauf, Live-Zeiger) (2.9). **(Zusatz)** Läden im Papierkorb.
9. `occupiesTime` unverändert, neu `countsTowardLoad`; `busy` fehlend = belegt; Konflikte bleiben sichtbar; `busy = false` im Kalender gestrichelt (2.10, 4.5).
10. Wochentage ab heute; Datum ohne Jahr = nächstes Vorkommen; Datumswörter ohne «bis» nur am Ende (2.5).
11. Überfällig ab Datum + 3 Tage; Erinnerung um 09:00, **einmal je erwartetem Tag** (Entwurf: «einmal»; wird das Datum verschoben, kann sie erneut kommen) (2.3, 3.7).
12. Hinweise und Kalendermarken entfallen einheitlich bei offener Aufgabe oder Termin an der Sendung (2.7).
13. Vorlauf der Hinweise: 2 Tage (Abholen/Aufgeben), 3 Tage (`needed_by`) (2.3).
14. Ladenkarten nur bei Gang bis heute oder Paket am Ort; Doppelung mit «Fällig» bewusst (3.7).
15. Anhängen nur an Gänge mit Tag zwischen heute und Frist; erzeugte Aufgabe 15 min mit festen Titeln (3.5).
16. Deadline-Sperre: Sendungsfrist bestimmt die Aufgaben-Deadline in beide Richtungen; verglichen nach Normalisierung; Benutzer → 409 `DEADLINE_FROM_SHIPMENT`, Regel/System → Feld still verworfen (3.5). **(Zusatz)** Der Entwurf kannte nur das gesperrte Feld im Dialog.
17. **(Zusatz)** Paket von Hand erledigt schliesst die erzeugte Aufgabe mit ab (Entwurf: nur Aufgabe → Paket); Sendung löschen nimmt die unberührte erzeugte Aufgabe mit (3.5).
18. System-Abschlüsse von Termin/Aufgabe ohne Automatisierungs-Signale (3.5).
19. Anlegen mit Namen eines besorgten Artikels setzt diesen wieder auf die Liste (201, `relisted`); `shops` ersetzt dabei nur, wenn nicht leer (3.4).
20. Bestellen (IN) eines besorgten Artikels → 409 `ITEM_ACQUIRED`, auch per PATCH `items`; OUT darf besorgte Artikel enthalten (3.5).
21. Aufteilen braucht eine Bestellnummer (aus der Quelle oder im Dialog, sonst 400 `ORDER_REF_REQUIRED`); sie steht danach auf beiden Paketen (3.5, 4.4).
22. Anlegen nicht idempotent, Zustandswechsel idempotent über den Zielzustand (3.3).
23. Lieferfenster-Termine `busy = false`; Entfernen des Fensters **oder Löschen des Termins** schreibt das Datum nach `expected_on` zurück (3.5).
24. Eingeplanter Einkauf hat Deadline am selben Tag (3.4); Datum muss auf einem gewählten Wochentag liegen (400); «alle n Wochen» gilt je Woche, alle gewählten Tage einer Einkaufswoche kommen dran (2.4).
25. Gelöschter Laden verschwindet aus allen DTOs; Artikel rücken auf den nächsten Laden; der Aufgabendialog schickt `shopId` nur bei Änderung, damit Wiederherstellen den Gang wieder verbindet (3.4, 4.5).
26. Artikelliste ohne Seiten; Besorgtes 50 (Vorgabe), «Mehr anzeigen» bis 200 (3.4, 4.4).
27. Abhaken ohne Laden lernt keine Gangreihenfolge; `tickPosition` zählt je Einkauf ab 0 (3.4, 4.4).
28. Verlauf wird geschrieben, aber in den neuen Dialogen nicht angezeigt; `shopId` im Verlauf als Ladenname (3.5, 3.6).
29. Folgen von Aufgaben/Terminen im `ShipmentEffectsService` des Kernmoduls (gegen Ringbezug), mit rohem SQL (3.1).
30. Briefing-Payload `procurement` optional (alte Briefings) (2.9).
31. «n noch offen», «Im Korb» und die Rückgängig-Meldungen der Folgen 4/5 entstehen in der Oberfläche, überall wo abgehakt wird (`useCompletionNotices`, Ladenmodus) (3.5, 4.4, 4.5).
32. Offline gehen nur Artikel-Haken **im Ladenmodus** (wie entschieden); in der Liste, für Pakete und für «Einkauf abschliessen» braucht es Empfang. Wartende Haken überlagern die Serverdaten (4.4).
33. Rückgängig über typisierte `undo`-Beschreibung, die der Client mit dem Gegen-Endpunkt ausführt; Folgen 4/5 über das bestehende Wieder-Öffnen bzw. den Terminstatus (2.8, 4.4, 4.5). **(Zusatz)** `merge`, `unready` und `DELETE :id/errand` gibt es vor allem für Rückgängig; `merge` hat keinen Knopf.
34. P0 liefert Controller, Hooks, Durchreiche-Signaturen und Stubs mit, damit Frontend und Backend parallel bauen können; `schema.d.ts` erzeugt jedes Paket selbst (6).
35. «Unberührt» = `updated_at − created_at ≤ 1 s` ohne Spuren; das Nachziehen der Deadline durch das System zählt nicht als Berührung; vom System zum Nachfolger angelegte Zeitblöcke ebenfalls nicht (0, 3.4).
36. Eine Sperr-Reihenfolge für alle Pfade: Aufgabe → Termin → Sendung → Artikel (0).
37. Folge 7 setzt einen Artikel nicht erneut auf die Liste, wenn er seit der Rücksendung schon von Hand wieder auf die Liste kam (3.5).
38. `OUT/SEND` (Geschenk) beeinflusst den Artikelzustand nicht; nur `OUT/RETURN` ergibt «zurück» (2.3).
39. Abholen/Abgeben lässt sich nachträglich einplanen (`plan-errand`) und wieder lösen (3.3, 3.5). **(Zusatz)**
40. Unbekannte Läden in der Kurzschrift werden angelegt; `retour zalando` ergibt den Titel «Rücksendung Zalando» (2.5).
41. Kalendermarken für Sendungen entfallen, sobald der Kalender nach Tags gefiltert ist (3.7).
42. Laden einer Serien-Aufgabe ändern zieht den Prototyp mit (der nächste Einkauf geht zum neuen Laden) (3.6).
