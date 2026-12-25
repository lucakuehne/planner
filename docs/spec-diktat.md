# Spezifikation: Diktat-Erfassung, Stufe 1

> **Hinweis (25.12.2026, Rückfragen, `docs/entwurf-rueckfragen.md`, 12):** Karten der Prüfliste fragen
> fehlende Pflichtangaben mit Antwortknöpfen nach und bieten bei Annahmen den zweiten Wert an. Eine Marke,
> die schon als Rückfrage dasteht, entfällt daneben. «n übernehmen» zählt nur, was wirklich gesendet wird;
> daneben steht «n Fragen offen» bzw. «n Karten unvollständig». Der Geräte-Entwurf trägt neu das
> freiwillige Feld `answers` je Karte (Unlesbares kostet nur die Antworten, nie die Karte), aufbewahrte
> Diktate je Karte `answered`. In der Oberfläche heisst der Bereich **«Erfassen»**, der Reiter
> **«Sprechen»**. Der Hinweis zur Wiederholung lautet neu «Wiederholung wird nicht eingerichtet» (früher
> «Wiederholung in den Details einstellen», so noch unten). Schema und Anleitung an die KI sind unverändert.

> **Hinweis (25.12.2026, Abläufe):** Das Schema an die KI hat neu 29 Eigenschaften und 2746 Zeichen
> (`stepsInOrder`, `stepWaits`). Schritte können aufeinander folgen und Wartezeiten tragen, eine Aufgabe
> ohne Schritte bekommt eine passende Vorlage vorgeschlagen, und «Einkauf ‹Ort›» wird ein Gang, wenn das
> Diktat Besorgungen dort nennt. Einzelheiten: `docs/entwurf-mehrteilige-aufgaben.md`, Abschnitt 20.

> **Hinweis (24.12.2026, Schritte):** Das Schema an die KI trägt neu die Textliste `steps`
> (in der Oberfläche «Schritte», in der Anleitung an die KI weiterhin «Unteraufgaben»; 27 Eigenschaften, 2629 Zeichen, vorher 26 und 2570). «Ferien vorbereiten: Pass prüfen, Koffer
> packen» ergibt **eine** Aufgabenkarte mit Schritten; das Übernehmen legt Aufgabe und
> Schritte in einer Transaktion an (mit den Tags der Aufgabe, in der gesagten Reihenfolge).
> Höchstens 30 je Karte (mehr: rot), je Titel 200 Zeichen, Doppeltes nur einmal mit Hinweis. Die
> Karte zeigt die Schritte, im Bearbeiten lassen sie sich ändern, weglassen und ergänzen; **«Als
> eigene Aufgaben»** macht aus jeder eine eigene Karte (mit «Rückgängig» im Hinweis; danach steht an der ersten dieser Karten «Wieder als Schritte von
> ‹…› zusammenfassen», auch nach einem Neuladen, solange nichts davon übernommen ist. Änderungen an der
> Hauptkarte und an den Titeln bleiben dabei, übrige Angaben der einzelnen Karten fallen nach
> Rückfrage weg). Nennt die KI
> Punkte zu einem Termin, einer Besorgung oder Sendung oder wechselt man die Art, stehen sie als
> Zeilen in Beschreibung bzw. Notiz. Punkte, die dasselbe Diktat zu einer eben erst genannten Aufgabe
> nachreicht, gehen direkt in deren Karte (`mergeStepsIntoNewTasks`). Regeln in
> `shared/src/dictation/steps.ts`; Bestehendes ergänzen: `docs/spec-diktat-aendern.md` (auch das
> **Auffangnetz**: Eine «neue» Aufgabe, die nur Punkte oder Orte nennt und die es offen schon genau so
> gibt, wird beim Aufteilen zur Änderungskarte). Ein Tipp auf die Liste der Schritte öffnet die
> Karte wie der Titel; der Hinweis «… eigene Aufgaben · Rückgängig» verschwindet, sobald es nichts mehr
> zurückzunehmen gibt (auch wenn ein früheres Trennen samt diesem zurückgenommen wurde). Karten,
> Ergebnisse und Geräte-Entwürfe ohne das Feld bleiben lesbar.
>
> Aufbewahrte Diktate vergleichen Schritte wie jedes andere Feld. Was als eigene Aufgabe
> übernommen wurde, steht bei seiner Karte in `separate` und wird beim Export ein eigener erwarteter
> Eintrag.

> **Hinweis (24.12.2026, `docs/entwurf-mehrteilige-aufgaben.md`, Abschnitte 9 und 15):** Der Grundsatz «nie Diktattext auf
> dem Server» gilt nicht mehr. Ist ein Diktat übernommen oder verworfen, bewahrt der Server Text,
> Vorschlag der KI und Korrekturen in `dictation_samples` auf, **standardmässig ein**, je Person
> abschaltbar, 90 Tage (30/90/365), nur für die Person selbst sichtbar. `dictation_runs`,
> `dictation_results`, `dictation_entries` und `dictation_changes` bleiben ohne Diktattext, ebenso
> das Protokoll.

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, V2):** `POST
/capture/dictation/parse` nimmt optional `target: { entityType, id }` («Antwort sagen» im Durchgang
> Vervollständigen). Dann sucht der Server keinen Kandidaten: Der Kontext an die KI bekommt eine
> Zeile «Fester Eintrag» (nur Art und Titel), aus der Antwort entsteht **höchstens eine**
> Änderungskarte (`UPDATE`) genau dieses Eintrags, alles andere fällt weg und wird in `discarded`
> gezählt («Der Rest bitte über Diktat»). Ein weggeräumter Eintrag ergibt 404 `TARGET_GONE`, eine
> Terminserie 400 `TARGET_SERIES`, beides vor dem Aufruf und ohne Zählung. Systemtext und Schema
> bleiben unverändert (2570 Zeichen). Zählt zum Tageslimit; übernommen und zurückgenommen wird wie
> jede Änderung per Diktat.

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, D1):** «Laden» heisst im
> Diktat jetzt **Ort**. Das Schema an die KI trägt statt `shop` die Textliste `places` (Aufgabe:
> mögliche Orte, auch mehrere; Besorgung: Orte, der erste ist der Hauptort), statt `targetShop`
> `targetPlace` und neu `removePlaces` (nur Änderungen); 26 Eigenschaften, 2570 Zeichen. Der
> Kontext nennt die **60 zuletzt benutzten Orte**, Online-Orte mit «(online)»; ein neuer Ort mit
> «(online)» wird als Online-Ort angelegt (nie als Abholort). Aufgaben-Karten haben **«Orte»**
> (bekannte als Marke, neue gelb «neuer Ort»), die Bearbeitung nutzt die Ortsauswahl der Aufgabe;
> diktierte Aufgaben werden nie Einkaufsgänge, ein Ort landet nicht mehr als «Ort: …» in der
> Beschreibung (nur ein unbekannter Text in `location` bleibt so). Termin-Karten verknüpfen einen
> **genau** so geschriebenen Ort der Liste (`placeId`, Schreibweise der Liste), sonst bleibt der Ort
> freier Text; Termine legen keine Orte an. Die Karte bearbeitet den Ort mit dem Kombi-Feld des
> Termins. Gespeicherte Ergebnisse und Geräte-Entwürfe mit `shop`/`targetShop` und Karten ohne
> `places`/`placeId` bleiben lesbar.

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, R1a):** Aufgaben haben
> keine Priorität mehr; die eigene Reihenfolge der Aufgabenliste sagt, was wichtiger ist.
> Das Diktat erkennt keine Priorität mehr (Feld aus Schema, Anleitung, Karten und Messreihe
> entfernt); «wichtig» und «dringend» fallen weg, ausser sie gehören zum Inhalt. Gespeicherte
> Ergebnisse und Geräte-Entwürfe mit `priority` bleiben lesbar, das Feld wird ignoriert.

> **Hinweis (14.12.2026):** Das Diktat kann jetzt auch Bestehendes verschieben, ändern, erledigen
> und löschen; die Prüfliste zeigt «vorher → nachher», «Rückgängig» nimmt Änderungen zurück
> (`docs/spec-diktat-aendern.md`, löst Entscheid 23 ab). Die Kurzschrift-Zeile im Erfassen gibt es
> nicht mehr.

> **Hinweis:** Blatt der Schnellerfassung (`QuickCapture`), Diktat-Dialog und Seitenleisten-Eintrag
> «Diktat» sind seit 09.12.2026 durch das gemeinsame Erfassen ersetzt (`docs/spec-erfassen.md`):
> Fenster ab `md`, Seite `/erfassen` darunter. Überholt: 5.4 (Stufe 1), A.1 und die Oberflächen in
> B.8 (Stufe 2); Prüfliste, Warteschlange und Meldungen gelten weiter.
>
> **Hinweis (10.12.2026):** Tag-Marken und Tag-Gründe auf den Karten sind ausgeblendet; Tags gehen
> weiter als Stichwörter an das Modell und werden gespeichert (`docs/spec-terminliste.md`).

Grundlage: `docs/entwurf-diktat.md` (dritte Fassung vom 02.12.2026) samt «Entscheidungen (Luca,
01./02.12.2026)», Punkte 1 bis 23, und dem technischen Teil. Freigegeben von Luca am 02.12.2026
(«1. Ja»; Änderungswünsche: «Aktuell so lassen …, es sollte aber nicht einfach ein neuer Eintrag
erstellt werden, sondern eine Rückmeldung kommen»). Dieses Dokument legt **jede Schnittstelle**
fest, damit mehrere Pakete parallel bauen können, ohne sich abzusprechen. Wo der Entwurf schweigt
oder mit dem Code unvereinbar ist, steht **«Entscheid:»**; alle Entscheide stehen gesammelt in
Abschnitt 9.

Nicht Teil dieser Stufe: Stufe 2 (Zustand `QUEUED`, automatisches Nachsenden nach einem Funkloch),
Android, Kurzbefehl, Ändern bestehender Einträge per Diktat, Wiederholungen anlegen. (Stufe 2 und
Android seit 02.12.2026 im Nachtrag.)

Nachtrag: Stufe 2 und alle Geräte in `docs/spec-diktat-geraete-stufe2.md`; dort überholt sind 5.4
(Abholen beim Öffnen), 5.5 (Fehler beim Aufteilen, `resume`) und 7.5 (`isSubmitKey`).

Sprache der Oberfläche: de-CH, **nie Eszett** («gross», «schliessen», «heisst»). Code, der das
Zeichen erwähnen muss, schreibt `String.fromCharCode(0xdf)` bzw. `'\u00df'`. Zeitzone
`Europe/Zurich` (`APP_TIMEZONE`). Kalenderdaten sind `PlainDate` (`JJJJ-MM-TT`), Uhrzeiten `HH:MM`.

---

## 0. Leitplanken und Befunde aus dem Code

Diese Punkte gelten für alle Pakete.

- **Nie die Anthropic-API aufrufen.** Kein Test, kein Paket und keine Prüfung ruft die echte API.
  `backend/scripts/dictation-eval` läuft nie mit `--live`, `DICTATION_EVAL_CONFIRM` wird nie
  gesetzt. Jeder Test benutzt einen falschen `fetch` (2.3, 4.4). `D:\Projects\Planner\.env` enthält
  den echten `ANTHROPIC_API_KEY`: nie ausgeben, nie kopieren, nie in eine Log-Zeile, eine
  Fixture oder eine Fehlermeldung bringen. Die `.env` wird von keinem Paket geändert.
- **Kein Commit, keine Dev-Server, kein Browser** in den Paketen (die Leitung prüft im Browser).
  Die Dev-Datenbank (Docker-Container `planner-dev-postgres-1`, Port **5433**, nie der native Dienst
  auf 5432) bekommt nur Migrationen über `pnpm --filter @planner/backend db:migrate`, keine
  Probedaten. API-Tests laufen mit Testcontainers.
- **Mandant:** jede Abfrage über `AccessScopeService.forUser(ctx[, manager])`. Schreiben ohne
  Schreibrecht (`VIEWER`) → **403** über `scope.assertCanWrite(scope.workspaceId)`.
- **Schreiben** in Fachtabellen nur über `ChangeFeedService.inTransaction(wc => …)` und die
  `createWithin`-Methoden der Fachdienste; die drei neuen Tabellen schreibt der Diktat-Dienst mit
  rohem SQL über `wc.manager` bzw. eigene kurze Transaktionen (`dataSource.transaction`).
- **DATE-Spalten** kommen dank Typparser 1082 als Zeichenkette (`backend/src/database/data-source.ts`).
  Keine `Date`-Objekte für reine Kalenderdaten.
- **Wanduhrzeit → Zeitpunkt** nur über `resolveWallClock(wall, APP_TIMEZONE)`
  (`shared/src/time/wall-clock.ts`), Tagesgrenzen nur über `startOfLocalDay`/`endOfLocalDayExclusive`.
  Nie Luxon `fromObject`. Luxon darf ausserhalb `shared/src/time/**` gar nicht importiert werden
  (ESLint); die Datumsrechnung des Diktats arbeitet mit `shared/src/procurement/plain-date.ts`.
- **TypeORM:** bedingte Massenänderungen nie über `repo.update({ x: IsNull() })`, sondern
  Query-Builder oder rohes SQL.
- **NestJS `forRoot` wird eifrig ausgewertet;** die Testisolation (Container statt Dev-DB) prüft
  `backend/test/harness.ts` bereits hart. Neue Module benutzen keine eifrigen `forRoot`-Aufrufe.
- **pg-boss bleibt 11.x** (12 ist ESM-only). **`@anthropic-ai/sdk` ist exakt 1.16.0** und wird aus
  CommonJS geladen (`backend` kompiliert mit `module: commonjs`).
- **Prompt und Wire-Schema** (`backend/src/dictation/dictation-prompt.ts`,
  `dictation-model-schema.ts`) sind gemessen (Messreihe 02.12.2026: 32 erfundene Diktate, alle
  richtig, Median rund 3 s, rund 2.5 US-Cent ohne Cache, `effort: low`, 0 Denk-Tokens). Der
  **Systemtext bleibt unverändert.** Das Wire-Schema wird **nicht vergrössert** (keine neuen
  wiederholten Objekte; der bestehende Test «Datumsobjekt nur einmal» bleibt). Kein Prompt-Caching
  in Produktion.

Befunde (ergänzend zu «BEFUNDE AUS DEM CODE» im Entwurf):

- **B-1:** `EventsService.list` liefert nur gespeicherte Zeilen, keine gerechneten Serieninstanzen.
  Die Serienexpansion steckt in `CalendarService.eventsInWindow` (privat). **Entscheid:** P0 macht
  sie über eine öffentliche Methode `eventsBetween` erreichbar (4.2).
- **B-2:** `ProcurementModule` exportiert `ShopsService`, `ItemsService`, `ShipmentsService` nicht.
  P0 ergänzt die Exporte.
- **B-3:** `eventPrefillToForm` setzt bei einem Beginn ohne Ende stillschweigend «Beginn + 60
  Minuten». Das widerspricht «Ende fehlt» (Entscheid 13). **Entscheid:** Der Termin-Dialog bekommt
  im Entwurfsmodus nicht `EventPrefill`, sondern den Termin-Entwurf selbst (5.7).
- **B-4:** Zod 4 wirft bei `.pick()` auf Objekten mit `superRefine` (`createShipmentSchema`). Die
  «schmalen Schemas» entstehen deshalb nicht per `.pick`, sondern dadurch, dass die Entwürfe gar
  keine Felder wie `afterCompletion`, `pendingConfirmationId`, `parentTaskId` oder Sendungs-`items`
  kennen; nach der Auflösung neuer Läden prüft der Server mit den **vollen** Create-Schemas (4.8).
- **B-5:** Die flache Modellform (`dictationModelEntrySchema`) lebt heute im Backend, wird aber in
  `/shared` gebraucht (`draftFromModelEntry`, Art-Wechsel einer Karte ohne Art im Browser, Ablage
  im Gerät). **Entscheid:** P0 verschiebt die Aufzählungen, die flache Form und ihre Typen nach
  `shared/src/dictation/model-entry.ts`; Wire-Form, JSON-Schema, `toFlatEntry` und Prompt bleiben im
  Backend. Das JSON-Schema an die KI muss danach **bytegleich** sein (Prüfung in 7.2, P0).
- **B-6:** Die Messreihe liegt als echte Antworten vor:
  `backend/scripts/dictation-eval/results/run-2026-12-02T155610Z.json` (32 Fälle, alle
  schemagültig, flache Form in `cases[].output`). Der Kontext dort ist Mi 02.12.2026 mit den Läden
  Coop, Migros, Coop City, Coop Bahnhof, Post Bahnhof, Galaxus, Zalando, Apotheke und den Tags
  Arbeit, Familie, Haus. `score.ts` enthält einen Referenz-Datumsrechner (`resolveDate`), gegen den
  die Messreihe bewertet wurde; S1 hält sich an dessen Regeln und ergänzt nur die Marken.
- **B-7:** Frontend-Tests laufen in Node ohne DOM und ohne IndexedDB (`frontend/vitest.config.ts`,
  nur `src/**/*.spec.ts`). Prüfbare Logik gehört deshalb in reine Module unter `frontend/src/lib/`.

---

## 1. Migration und Entitäten

### 1.1 Datei

`backend/src/database/migrations/1788590000000-Dictation.ts`, Klasse `Dictation1788590000000`,
`name = 'Dictation1788590000000'` (nach der jüngsten `1788580000000-Procurement.ts`). Kopfkommentar
im Stil der bestehenden Migrationen: was die Tabellen tragen und **was nie** (kein Diktattext).
`down()` löscht die drei Tabellen in umgekehrter Reihenfolge.

Alle drei Tabellen hängen per `ON DELETE CASCADE` an `workspaces` und `users`. Damit leert
`TRUNCATE users, workspaces CASCADE` in `harness.reset()` sie mit.

### 1.2 `dictation_runs` (Protokoll, Tageslimit, Kosten)

```sql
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
    CHECK (error_code IS NULL OR error_code LIKE 'DICTATION\_%'),
  CONSTRAINT ck_dictation_runs_tokens CHECK (
    (input_tokens IS NULL OR input_tokens >= 0) AND (output_tokens IS NULL OR output_tokens >= 0)),
  CONSTRAINT ck_dictation_runs_lengths CHECK (
    length(model) <= 100 AND length(coalesce(stop_reason, '')) <= 100
    AND length(coalesce(request_id, '')) <= 200)
);
CREATE INDEX ix_dictation_runs_created_at ON dictation_runs (created_at);
```

**Kein Diktattext, keine Entwürfe** (aufbewahrte Diktate liegen getrennt in `dictation_samples`; seit
24.12.2026 trägt die Tabelle dazu `prompt_hash`, `schema_hash` und `sampled_at`). `error_code` ist der `DICTATION_*`-Code, den der Lauf dem Gerät
gemeldet hat (nötig, um eine Wiederholung mit derselben `parseId` gleich zu beantworten, 4.6).
`model` hält fest, mit welchem Modell der Lauf gerechnet wurde (spätere Monatssumme). Beides steht
nicht im Entwurf (**Entscheid**, 9).

### 1.3 `dictation_results` (Ergebnis 24 Stunden abholbar)

```sql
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
);
CREATE INDEX ix_dictation_results_expires_at ON dictation_results (expires_at);
```

`payload` hat die Form `dictationResultPayloadSchema` (3.3): Karten mit Entwurf und ursprünglichem
Modelleintrag, `truncated`, `dictatedAt`, `today`. Eingefügt mit
`expires_at = now() + interval '24 hours'`. Gelesen wird **nur** mit `parse_id`, eigenem
`workspace_id` und `expires_at > now()`.

### 1.4 `dictation_entries` (Idempotenz beim Übernehmen)

```sql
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
);
CREATE INDEX ix_dictation_entries_workspace_id ON dictation_entries (workspace_id, created_at);
```

`entity_id` ist nullbar, weil die Zeile **als Erstes** in der Transaktion des Eintrags entsteht und
erst am Ende die angelegte Kennung bekommt (4.8). Invariante: Jede **festgeschriebene** Zeile hat
`entity_id IS NOT NULL`, weil eine gescheiterte Transaktion samt Zeile zurückrollt. Nur IDs, kein
Inhalt; die Tabelle wird nie aufgeräumt.

### 1.5 Entitäten (P0)

`backend/src/dictation/dictation-run.entity.ts` (`DictationRun`), `dictation-result.entity.ts`
(`DictationResult`), `dictation-entry.entity.ts` (`DictationEntry`). Nicht von `BaseEntity` ableiten
(andere Primärschlüssel bzw. kein `updated_at`): `@PrimaryGeneratedColumn('uuid') id` bei
`DictationRun`, `@PrimaryColumn('uuid') parseId` bzw. `entryId` bei den anderen. Spalten,
Checks (`@Check` mit exakt dem Text aus der Migration), Eindeutigkeit und Indizes wie oben;
`payload` als `@Column({ type: 'jsonb' }) payload: DictationResultPayload`;
`created_shop_ids` als `@Column({ type: 'uuid', array: true, default: () => "'{}'" })`.
Fremdschlüssel über `@ManyToOne(() => Workspace|User, { onDelete: 'CASCADE' })` mit
`@JoinColumn`, wie in `shop.entity.ts`; der FK von `dictation_results.parse_id` auf
`dictation_runs.parse_id` über `@ManyToOne(() => DictationRun, { onDelete: 'CASCADE' })` und
`@JoinColumn({ name: 'parse_id', referencedColumnName: 'parseId' })`.

Registrierung in `backend/src/database/data-source.ts` (`ENTITIES`). **Abnahme P0:**
`npx typeorm-ts-node-commonjs schema:log -d src/database/data-source.ts` (in `backend`) meldet für
die drei Tabellen nichts. Bestehende, bekannte Abweichungen anderer Tabellen (die
`SET NULL (spalte)`-Fremdschlüssel aus `Procurement`) bleiben, wie sie sind.

---

## 2. Konfiguration und Testschutz

### 2.1 `backend/src/config/env.ts` (P0)

Im `rawSchema`:

```ts
ANTHROPIC_API_KEY: z.string().trim().default(''),
DICTATION_MODEL: z.enum(DICTATION_MODELS).default('claude-sonnet-5-5'),
DICTATION_DAILY_LIMIT: z.coerce.number().int().min(0).max(1000).default(DICTATION_DEFAULT_DAILY_LIMIT),
```

`DICTATION_MODELS` und `DICTATION_DEFAULT_DAILY_LIMIT` kommen aus `@planner/shared` (3.2). Ein
nicht getestetes Modell scheitert beim Start mit der üblichen Meldung «Ungültige Konfiguration».

In `AppConfig`:

```ts
/** Diktat-Erfassung: nur mit Schlüssel aktiv. Der Schlüssel verlässt den Server nie. */
dictation: {
  enabled: boolean
  apiKey: string
  model: DictationModel
  dailyLimit: number
}
```

`loadConfig` setzt `enabled: e.ANTHROPIC_API_KEY !== ''`. **Kein anderer Code liest
`process.env.ANTHROPIC_*`.** `env.spec.ts` bekommt drei Fälle: ohne Schlüssel deaktiviert, mit
Schlüssel aktiv, unbekanntes Modell wirft (P0).

`backend/src/main.ts` (P0), neben den bestehenden Hinweisen:
`if (!config.dictation.enabled) logger.log('Diktat-Erfassung ist deaktiviert (kein ANTHROPIC_API_KEY).')`.
Der Schlüssel selbst wird nie geloggt, auch nicht gekürzt.

### 2.2 `.env.example` (P0)

Neuer Block nach «E-Mail», Umlaute in ASCII wie im Rest der Datei:

```
# ─── Diktat-Erfassung ─────────────────────────────────────────────────────────
# Schluessel fuer die Anthropic-API (Claude). Leer = Diktat ausgeschaltet.
# Empfehlung: in der Anthropic-Console einen eigenen Workspace "Planner" mit
# eigenem Schluessel anlegen und dort ein Monatslimit setzen, hoechstens so
# viel, wie du ausgeben willst (zum Beispiel 10 Dollar). Das Tageslimit unten
# bremst nur Ausreisser: 50 Diktate pro Tag koennen bis etwa 38 Dollar im
# Monat kosten.
ANTHROPIC_API_KEY=
# Nur getestete Modelle: claude-sonnet-5-5
DICTATION_MODEL=claude-sonnet-5-5
# Hoechstens so viele Diktate pro Tag, fuer die ganze Installation.
DICTATION_DAILY_LIMIT=50
```

### 2.3 Testschutz (P0 legt an, B1 beweist)

1. **vitest-Konfigurationen** `backend/vitest.config.mts` und `backend/vitest.api.config.mts`
   erzwingen in `test.env`:
   ```ts
   env: { ANTHROPIC_API_KEY: '', ANTHROPIC_AUTH_TOKEN: '', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' },
   ```
   Ein gesetzter (auch leerer) Wert wird von `loadDotEnv()` nicht überschrieben (dotenv ohne
   `override`); der echte Schlüssel aus der `.env` erreicht also keinen Test.
2. **Client-Factory** (4.4): Bei `config.isTest` liefert sie nie einen Client mit echtem Netz. Ohne
   gesetzten Test-`fetch` ist ihr `fetch` eine Falle, die mit `DictationNetworkBlockedError` wirft,
   ohne `globalThis.fetch` anzufassen.
3. **Beweis** in `backend/src/dictation/dictation-network-guard.spec.ts` (B1), siehe 7.3.
4. Die API-Tests, die `parse` brauchen, setzen in ihrer eigenen Datei **vor** `startApiHarness()`
   `process.env.ANTHROPIC_API_KEY = 'sk-ant-test-nicht-echt'` und den falschen `fetch` über
   `setDictationTestFetch` (4.4). Alle anderen API-Tests laufen mit deaktiviertem Diktat.

---

## 3. Shared (`@planner/shared`)

### 3.1 Dateiliste

| Datei                                                                      | Inhalt                                                               | Besitz           |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------- | ---------------- |
| `shared/src/text/fold.ts` (+ `fold.test.ts`)                               | `foldGerman`, `normalizeWord`, `replaceEszett`                       | P0, fertig       |
| `shared/src/procurement/shorthand.ts`                                      | `normalizeWord` aus `text/fold.ts` importieren statt lokal           | P0               |
| `shared/src/dictation/model-entry.ts`                                      | aus dem Backend verschoben: Aufzählungen, flache Form, Typen         | P0, fertig       |
| `shared/src/dictation/limits.ts` (+ `limits.test.ts`)                      | `isOverDailyLimit`, `effectiveDictatedAt`                            | P0, fertig       |
| `shared/src/contracts/dictation.ts`                                        | alle Verträge (3.3)                                                  | P0, fertig       |
| `shared/src/contracts/errors.ts`                                           | `code` in `apiErrorSchema`                                           | P0               |
| `shared/src/index.ts`                                                      | Exporte                                                              | P0               |
| `shared/src/dictation/format.ts`                                           | `formatDictationDay`                                                 | Stub P0, dann S1 |
| `shared/src/dictation/dates.ts`                                            | Datums- und Uhrzeitregeln                                            | Stub P0, dann S1 |
| `shared/src/dictation/duplicates.ts`                                       | Duplikate, Wiederholungen, Kurzbezeichnungen                         | Stub P0, dann S1 |
| `shared/src/dictation/draft-from-model.ts`                                 | `draftFromModelEntry`, `buildParsedCards`                            | Stub P0, dann S1 |
| `shared/src/dictation/convert.ts`                                          | `convertDraft`, `switchCardKind`, `setShipmentType`                  | Stub P0, dann S1 |
| `shared/src/dictation/recheck.ts`                                          | `recheckDraft`, `validateDraft`, `applyDraftEdit`, `reconcileReview` | Stub P0, dann S1 |
| `shared/src/dictation/requests.ts`                                         | `draftToCreateRequest`                                               | Stub P0, dann S1 |
| `shared/src/dictation/*.test.ts`, `shared/src/dictation/__fixtures__/*.ts` | Tests, Fixtures                                                      | S1               |

Stubs haben die **endgültigen Signaturen** aus 3.4 und werfen
`new Error('Diktat: noch nicht gebaut')`. Ausnahme: `initialChecked` und `clipFragment` sind so
klein, dass P0 sie fertig schreibt.

Neue Exporte in `shared/src/index.ts` (P0), nach `procurement/hints.js` bzw. vor
`contracts/errors.js`:

```ts
export * from './text/fold.js'
export * from './dictation/model-entry.js'
export * from './dictation/limits.js'
export * from './dictation/format.js'
export * from './dictation/dates.js'
export * from './dictation/duplicates.js'
export * from './dictation/draft-from-model.js'
export * from './dictation/convert.js'
export * from './dictation/recheck.js'
export * from './dictation/requests.js'
export * from './contracts/dictation.js'
```

Ringbezüge vermeiden: `contracts/dictation.ts` importiert nur `constants.js`, `procurement/plain-date.js`,
`tasks/dates.js` (für `MAX_ESTIMATED_DURATION_MINUTES`) und `dictation/model-entry.js`;
`dictation/*.ts` importieren Typen aus `contracts/*`, nie umgekehrt.

Nach jeder Änderung in `/shared` braucht das Backend `pnpm --filter @planner/shared build` (es
liest `dist`).

### 3.2 `text/fold.ts` und `dictation/model-entry.ts` (P0)

```ts
// text/fold.ts
/** Kleinschreibung, «ä»→«ae», «ö»→«oe», «ü»→«ue», Eszett→«ss». Sonst nichts. */
export function foldGerman(text: string): string
/** Wie bisher in shorthand.ts: foldGerman, dazu Komma/Semikolon am Ende weg. */
export function normalizeWord(word: string): string
/** U+00DF → «ss», U+1E9E → «SS». Für Titel, Beschreibung, Notiz, Ort, Menge, Satzteil, Ladennamen. */
export function replaceEszett(text: string): string
```

`shorthand.ts` importiert `normalizeWord` von dort; ihr Verhalten bleibt gleich (bestehende
`shorthand.test.ts` grün). Die Quelle enthält das Zeichen nur als Escape (`'\u00df'`, `'\u1e9e'`).

`dictation/model-entry.ts`: wörtlich aus `backend/src/dictation/dictation-model-schema.ts`
verschoben: `DICTATION_ENTRY_KINDS`, `DICTATION_DATE_BASES`, `DICTATION_TIME_BASES`,
`DICTATION_SHIPMENT_TYPES`, `DICTATION_DATE_FIELDS`, `DICTATION_TIME_FIELDS`,
`DICTATION_UNSURE_FIELDS` samt Typen, `dictationModelEntrySchema`, `dictationModelSchema`,
`DictationModelEntry`, `DictationModelOutput`. Die Backend-Datei importiert sie von dort, baut die
Wire-Form daraus wie bisher und **exportiert sie unverändert weiter** (die Messreihen-Skripte und
`dictation-model-schema.spec.ts` importieren weiter aus der Backend-Datei).

### 3.3 Verträge (`contracts/dictation.ts`, P0, vollständig)

```ts
import { z } from 'zod'
import { TASK_PRIORITIES } from '../constants.js'
import { plainDateOf } from '../procurement/plain-date.js'
import { MAX_ESTIMATED_DURATION_MINUTES } from '../tasks/dates.js'
import { dictationModelEntrySchema } from '../dictation/model-entry.js'

// ── Konstanten ───────────────────────────────────────────────────────────────

/** Getestete Modelle (Entscheid 20). Haiku 5.5 erst nach eigenem Test. */
export const DICTATION_MODELS = ['claude-sonnet-5-5'] as const
export type DictationModel = (typeof DICTATION_MODELS)[number]
export const DICTATION_MODEL_LABELS: Record<DictationModel, string> = {
  'claude-sonnet-5-5': 'Sonnet 5.5',
}
export const DICTATION_DEFAULT_DAILY_LIMIT = 50
export const DICTATION_MAX_TEXT_CHARS = 4000
/** Ab hier zeigt das Textfeld einen Zähler. */
export const DICTATION_TEXT_COUNTER_FROM = 3500
export const DICTATION_MAX_ENTRIES = 30
export const DICTATION_FRAGMENT_MAX_CHARS = 60
export const DICTATION_DUPLICATES_MAX_ENTRIES = 60
export const DICTATION_COMMIT_MAX_ENTRIES = 100
export const DICTATION_RESULT_TTL_HOURS = 24
/** Eine PENDING-Zeile, die älter ist, gilt als abgestürzt (zählt aber weiter). */
export const DICTATION_PENDING_STALE_MINUTES = 5
export const DICTATION_MAX_FUTURE_MINUTES = 5
export const DICTATION_MAX_AGE_DAYS = 7

export const DICTATION_ERROR_CODES = [
  'DICTATION_DISABLED', // 503 kein Schlüssel
  'DICTATION_BUDGET_EXHAUSTED', // 402 Guthaben leer / Monatslimit
  'DICTATION_UNAVAILABLE', // 503 überlastet, Störung, nicht gesendet
  'DICTATION_TIMEOUT', // 504 keine Antwort innert 2 Minuten
  'DICTATION_MISCONFIGURED', // 500 Schlüssel ungültig, Modell unbekannt
  'DICTATION_DAILY_LIMIT', // 429 eigenes Tageslimit
  'DICTATION_BUSY', // 409 anderer laufender Aufruf
  'DICTATION_RESULT_EXPIRED', // 410 Ergebnis älter als 24 h oder verloren
  'DICTATION_UNPARSABLE', // 422 Absage oder unbrauchbare Antwort
  'DICTATION_TOO_LONG', // 422 Antwort am Deckel (max_tokens)
] as const
export type DictationErrorCode = (typeof DICTATION_ERROR_CODES)[number]

export const DICTATION_DRAFT_KINDS = [
  'TASK',
  'EVENT',
  'ITEM',
  'SHIPMENT',
  'UNTYPED',
  'CHANGE_NOTICE',
] as const
export type DictationDraftKind = (typeof DICTATION_DRAFT_KINDS)[number]
/** Was sich übernehmen lässt (und was es im Planer gibt). */
export const DICTATION_ENTITY_KINDS = ['TASK', 'EVENT', 'ITEM', 'SHIPMENT'] as const
export type DictationEntityKind = (typeof DICTATION_ENTITY_KINDS)[number]
export const DICTATION_SHIPMENT_KINDS = ['EXPECTED', 'READY', 'RETURN', 'SEND'] as const
export type DictationShipmentKind = (typeof DICTATION_SHIPMENT_KINDS)[number]

export const DICTATION_FLAG_LEVELS = ['UNSURE', 'INVALID', 'PAST'] as const
export type DictationFlagLevel = (typeof DICTATION_FLAG_LEVELS)[number]

/** Felder, an denen eine Marke hängen kann; `card` = die ganze Karte. */
export const DICTATION_FLAG_FIELDS = [
  'card',
  'kind',
  'title',
  'description',
  'note',
  'fromDate',
  'dueDate',
  'estimatedMinutes',
  'priority',
  'tags',
  'allDay',
  'date',
  'endDate',
  'startTime',
  'endTime',
  'location',
  'busy',
  'quantity',
  'neededBy',
  'shops',
  'shipmentType',
  'merchant',
  'pickupPlace',
  'expectedOn',
  'pickupUntil',
  'sendBy',
  'tracking',
] as const
export type DictationFlagField = (typeof DICTATION_FLAG_FIELDS)[number]

/** Gründe als Codes; der Text steht in DICTATION_FLAG_TEXTS (eine Stelle für alle). */
export const DICTATION_FLAG_CODES = [
  'KIND_MISSING',
  'KIND_UNSURE',
  'TITLE_MISSING',
  'DATE_MISSING',
  'START_MISSING',
  'END_MISSING',
  'END_BEFORE_START',
  'NEXT_DAY',
  'INVALID_DATE',
  'PAST',
  'SAME_WEEKDAY',
  'THIS_OR_NEXT_WEEK',
  'MORNING_OR_EVENING',
  'DAYPART',
  'RECALCULATED',
  'MODEL_UNSURE',
  'RECOGNITION_FIX',
  'ALL_DAY_WITH_TIME',
  'FROM_AFTER_DUE',
  'SHOP_AMBIGUOUS',
  'SHOP_DELETED',
  'SHIPMENT_TYPE_MISSING',
  'SHIPMENT_TYPE_UNSURE',
  'WRONG_FOR_SHIPMENT_TYPE',
  'TOO_LONG',
] as const
export type DictationFlagCode = (typeof DICTATION_FLAG_CODES)[number]

export const DICTATION_FLAG_TEXTS: Record<DictationFlagCode, string> = {
  KIND_MISSING: 'Art wählen',
  KIND_UNSURE: 'Art unsicher',
  TITLE_MISSING: 'Titel fehlt',
  DATE_MISSING: 'Datum fehlt',
  START_MISSING: 'Beginn fehlt',
  END_MISSING: 'Ende fehlt',
  END_BEFORE_START: 'Ende liegt vor dem Beginn',
  NEXT_DAY: 'endet am Folgetag',
  INVALID_DATE: 'dieses Datum gibt es nicht',
  PAST: 'liegt in der Vergangenheit',
  SAME_WEEKDAY: 'heute oder in einer Woche?',
  THIS_OR_NEXT_WEEK: 'diese oder nächste Woche?',
  MORNING_OR_EVENING: 'morgens oder abends?',
  DAYPART: 'ungefähre Uhrzeit',
  RECALCULATED: 'nachgerechnet, bitte prüfen',
  MODEL_UNSURE: 'unsicher',
  RECOGNITION_FIX: 'Erkennungsfehler korrigiert?',
  ALL_DAY_WITH_TIME: 'ganztägig oder mit Uhrzeit?',
  FROM_AFTER_DUE: '«ab» liegt nach «bis»',
  SHOP_AMBIGUOUS: 'Laden wählen',
  SHOP_DELETED: 'Laden gelöscht',
  SHIPMENT_TYPE_MISSING: 'Sendungsart wählen',
  SHIPMENT_TYPE_UNSURE: 'Sendungsart prüfen',
  WRONG_FOR_SHIPMENT_TYPE: 'passt nicht zur Sendungsart',
  TOO_LONG: 'zu lang, gekürzt',
}

/** Graue Hinweise ohne Wertung. */
export const DICTATION_HINT_CODES = ['RECURRENCE', 'TASK_TIME'] as const
export type DictationHintCode = (typeof DICTATION_HINT_CODES)[number]
export const DICTATION_HINT_TEXTS: Record<DictationHintCode, string> = {
  RECURRENCE: 'Wiederholung in den Details einstellen',
  TASK_TIME: 'Uhrzeit im Kalender einplanen',
}

export const DICTATION_COMMIT_STATUSES = ['CREATED', 'RELISTED', 'FAILED'] as const
export type DictationCommitStatus = (typeof DICTATION_COMMIT_STATUSES)[number]

// ── Bausteine ────────────────────────────────────────────────────────────────

const isoDateTime = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Erwartet wird ein ISO-8601-Zeitstempel.')
const plainDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Erwartet wird ein Datum im Format JJJJ-MM-TT.')
  .refine(
    (v) =>
      plainDateOf(Number(v.slice(0, 4)), Number(v.slice(5, 7)), Number(v.slice(8, 10))) !== null,
    'Dieses Datum gibt es nicht.',
  )
const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Erwartet wird eine Uhrzeit HH:MM.')

export const dictationFlagSchema = z.object({
  field: z.enum(DICTATION_FLAG_FIELDS),
  level: z.enum(DICTATION_FLAG_LEVELS),
  code: z.enum(DICTATION_FLAG_CODES),
  /** Zusatz zum Text, etwa «gehört: Rüben Lee» oder «KI: Fr 11.12.». */
  detail: z.string().max(200).nullable(),
})
export type DictationFlag = z.infer<typeof dictationFlagSchema>

export const dictationHintSchema = z.object({
  code: z.enum(DICTATION_HINT_CODES),
  /** «jeden Montag» bzw. «07:00». */
  detail: z.string().max(100).nullable(),
})
export type DictationHint = z.infer<typeof dictationHintSchema>

/** Ein Laden aus dem Diktat: bekannt, neu (wird beim Übernehmen angelegt) oder mehrdeutig. */
export const dictationShopRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('MATCH'), shopId: z.string() }),
  z.object({ kind: z.literal('NEW'), newShop: z.string().trim().min(1).max(100) }),
  z.object({
    kind: z.literal('AMBIGUOUS'),
    query: z.string().max(100),
    shopIds: z.array(z.string()).min(2).max(20),
  }),
])
export type DictationShopRef = z.infer<typeof dictationShopRefSchema>

export const dictationExistingDuplicateSchema = z.object({
  source: z.literal('EXISTING'),
  entityKind: z.enum(DICTATION_ENTITY_KINDS),
  /** Bei Terminen `EventDto.id` (auch ein Instanzschlüssel einer Serie). */
  entityId: z.string(),
  /** Fertige Kurzbezeichnung: «Termin Zahnarzt, Do 03.12., 14:30». */
  label: z.string().max(300),
  match: z.enum(['TITLE', 'TRACKING']),
})
export type DictationExistingDuplicate = z.infer<typeof dictationExistingDuplicateSchema>

export const dictationDuplicateSchema = z.discriminatedUnion('source', [
  dictationExistingDuplicateSchema,
  z.object({ source: z.literal('IN_DICTATION'), firstEntryId: z.string() }),
])
export type DictationDuplicate = z.infer<typeof dictationDuplicateSchema>

const draftCommon = {
  title: z.string().max(500),
  fragment: z.string().max(DICTATION_FRAGMENT_MAX_CHARS),
  flags: z.array(dictationFlagSchema).max(60),
  hints: z.array(dictationHintSchema).max(4),
  duplicate: dictationDuplicateSchema.nullable(),
}
const tagIds = z.array(z.string()).max(50)

// ── Entwürfe (Inhalt einer Karte, als Wanduhrzeit) ───────────────────────────

export const dictationTaskDraftSchema = z.object({
  kind: z.literal('TASK'),
  ...draftCommon,
  description: z.string().max(50_000).nullable(),
  /** «ab»; bei «am» gleich `dueDate`. */
  fromDate: plainDate.nullable(),
  /** «bis», der Tag selbst (inklusiv). Exklusiv wird es erst auf dem Server. */
  dueDate: plainDate.nullable(),
  estimatedMinutes: z.number().int().positive().max(MAX_ESTIMATED_DURATION_MINUTES).nullable(),
  priority: z.enum(TASK_PRIORITIES),
  tagIds,
})

export const dictationEventDraftSchema = z.object({
  kind: z.literal('EVENT'),
  ...draftCommon,
  allDay: z.boolean(),
  /** Erster Tag. */
  date: plainDate.nullable(),
  /** Ganztägig: letzter Tag (inklusiv), `null` = wie `date`. Mit Uhrzeit: Tag des Endes, `null` = wie `date`. */
  endDate: plainDate.nullable(),
  startTime: timeOfDay.nullable(),
  endTime: timeOfDay.nullable(),
  location: z.string().max(500).nullable(),
  description: z.string().max(50_000).nullable(),
  /** `false` = «belegt keine Zeit» (Geburtstag). */
  busy: z.boolean(),
  tagIds,
})

export const dictationItemDraftSchema = z.object({
  kind: z.literal('ITEM'),
  ...draftCommon,
  quantity: z.string().max(50).nullable(),
  note: z.string().max(2000).nullable(),
  neededBy: plainDate.nullable(),
  /** In Reihenfolge, das erste ist der Hauptladen. Leer = ohne Laden (Feld fehlt im Request). */
  shops: z.array(dictationShopRefSchema).max(20),
  /** Ein besorgter Artikel gleichen Namens kommt wieder auf die Liste (kein Duplikat). */
  relist: z.boolean(),
})

export const dictationShipmentDraftSchema = z.object({
  kind: z.literal('SHIPMENT'),
  ...draftCommon,
  /** EXPECTED, READY → IN; RETURN, SEND → OUT mit `outKind`. `null` nur nach einem Art-Wechsel. */
  shipmentType: z.enum(DICTATION_SHIPMENT_KINDS).nullable(),
  merchant: dictationShopRefSchema.nullable(),
  pickupPlace: dictationShopRefSchema.nullable(),
  expectedOn: plainDate.nullable(),
  pickupUntil: plainDate.nullable(),
  sendBy: plainDate.nullable(),
  tracking: z.string().max(2000).nullable(),
  note: z.string().max(5000).nullable(),
  /** Abholen bzw. Abgeben gleich einplanen. */
  planTask: z.boolean(),
})

/** Art nicht erkannt: nur Titel und Satzteil, rot «Art wählen». */
export const dictationUntypedDraftSchema = z.object({ kind: z.literal('UNTYPED'), ...draftCommon })

/** Änderungswunsch an Bestehendem (Entscheid 23): kein Haken, kein Request. */
export const dictationChangeNoticeDraftSchema = z.object({
  kind: z.literal('CHANGE_NOTICE'),
  title: z.string().max(500),
  fragment: z.string().max(DICTATION_FRAGMENT_MAX_CHARS),
})

export const dictationDraftSchema = z.discriminatedUnion('kind', [
  dictationTaskDraftSchema,
  dictationEventDraftSchema,
  dictationItemDraftSchema,
  dictationShipmentDraftSchema,
  dictationUntypedDraftSchema,
  dictationChangeNoticeDraftSchema,
])
export const dictationCommittableDraftSchema = z.discriminatedUnion('kind', [
  dictationTaskDraftSchema,
  dictationEventDraftSchema,
  dictationItemDraftSchema,
  dictationShipmentDraftSchema,
])
export type DictationTaskDraft = z.infer<typeof dictationTaskDraftSchema>
export type DictationEventDraft = z.infer<typeof dictationEventDraftSchema>
export type DictationItemDraft = z.infer<typeof dictationItemDraftSchema>
export type DictationShipmentDraft = z.infer<typeof dictationShipmentDraftSchema>
export type DictationUntypedDraft = z.infer<typeof dictationUntypedDraftSchema>
export type DictationChangeNoticeDraft = z.infer<typeof dictationChangeNoticeDraftSchema>
export type DictationDraft = z.infer<typeof dictationDraftSchema>
export type DictationCommittableDraft = z.infer<typeof dictationCommittableDraftSchema>

/** Eine Karte, wie sie der Server liefert und speichert. */
export const dictationParsedCardSchema = z.object({
  /** Vom Server erzeugt (crypto.randomUUID), bleibt über Bearbeiten und Wiederholen gleich. */
  entryId: z.uuid(),
  draft: dictationDraftSchema,
  /** Der ursprüngliche Modelleintrag (flache Form), `fragment` auf 60 Zeichen gekürzt. */
  modelEntry: dictationModelEntrySchema,
})
export type DictationParsedCard = z.infer<typeof dictationParsedCardSchema>

// ── Status ───────────────────────────────────────────────────────────────────

export const dictationStatusSchema = z.object({
  enabled: z.boolean(),
  model: z.enum(DICTATION_MODELS),
  usedToday: z.number().int(),
  dailyLimit: z.number().int(),
})
export type DictationStatusDto = z.infer<typeof dictationStatusSchema>

// ── Aufteilen ────────────────────────────────────────────────────────────────

export const dictationParseRequestSchema = z.object({
  /** Erzeugt das Gerät pro Aufteilen-Vorgang; dieselbe parseId holt dasselbe Ergebnis. */
  parseId: z.uuid(),
  text: z
    .string()
    .trim()
    .min(1, 'Der Text ist leer.')
    .max(DICTATION_MAX_TEXT_CHARS, 'Bitte in zwei Diktate aufteilen.'),
  /** Gerätezeit beim Absenden. Mehr als 5 min in der Zukunft oder 7 Tage zurück → Serverzeit. */
  dictatedAt: isoDateTime,
})
export type DictationParseRequest = z.infer<typeof dictationParseRequestSchema>

export const dictationResultPayloadSchema = z.object({
  /** Der wirksame Zeitpunkt (nach `effectiveDictatedAt`). */
  dictatedAt: z.string(),
  /** Zürcher Tag von `dictatedAt`. */
  today: z.string(),
  cards: z.array(dictationParsedCardSchema).max(DICTATION_MAX_ENTRIES),
  /** Die KI lieferte mehr als 30 Einträge; der Rest fiel weg. */
  truncated: z.boolean(),
})
export type DictationResultPayload = z.infer<typeof dictationResultPayloadSchema>

export const dictationParseResponseSchema = dictationResultPayloadSchema.extend({
  parseId: z.string(),
  usedToday: z.number().int(),
  dailyLimit: z.number().int(),
})
export type DictationParseResponse = z.infer<typeof dictationParseResponseSchema>

// ── Duplikate prüfen (ohne KI, ohne Tageslimit) ──────────────────────────────

export const dictationDuplicatesRequestSchema = z.object({
  entries: z
    .array(
      z.object({
        entryId: z.uuid(),
        kind: z.enum(DICTATION_ENTITY_KINDS),
        title: z.string().max(500),
        /** Nur Termine: alle Tage, die die Karte berührt. */
        days: z.array(plainDate).max(62).optional(),
        /** Nur Sendungen. */
        tracking: z.string().max(2000).nullable().optional(),
      }),
    )
    .min(1)
    .max(DICTATION_DUPLICATES_MAX_ENTRIES),
})
export type DictationDuplicatesRequest = z.infer<typeof dictationDuplicatesRequestSchema>

export const dictationDuplicatesResponseSchema = z.object({
  results: z.array(
    z.object({
      entryId: z.string(),
      duplicate: dictationExistingDuplicateSchema.nullable(),
      relist: z.boolean(),
    }),
  ),
})
export type DictationDuplicatesResponse = z.infer<typeof dictationDuplicatesResponseSchema>

// ── Übernehmen ───────────────────────────────────────────────────────────────

/**
 * Der Rumpf prüft `draft` bewusst nur grob: ein kaputter Entwurf soll nur seinen Eintrag scheitern
 * lassen (FAILED mit Pfad), nicht die ganze Anfrage. Die volle Prüfung macht der Server pro
 * Eintrag mit `dictationCommittableDraftSchema.safeParse` (4.8). Typen im Frontend:
 * `DictationCommitRequest` unten.
 */
const commitEntryWireSchema = z.object({
  entryId: z.uuid(),
  /** Zeitpunkt des Diktats dieser Karte (Abschnitt); setzt `readyAt` bei «liegt bereit». */
  dictatedAt: isoDateTime,
  draft: z.object({ kind: z.string().max(20) }).loose(),
})
export const dictationCommitRequestSchema = z
  .object({
    /** Die Prüfliste (Gerät). Nur protokolliert, nicht geprüft. */
    dictationId: z.uuid(),
    entries: z.array(commitEntryWireSchema).min(1).max(DICTATION_COMMIT_MAX_ENTRIES),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>()
    value.entries.forEach((entry, index) => {
      if (seen.has(entry.entryId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index, 'entryId'],
          message: 'Doppelte Karte.',
        })
      }
      seen.add(entry.entryId)
    })
  })
/** Der Typ, den das Frontend baut (strenger als der Rumpf). */
export interface DictationCommitRequest {
  dictationId: string
  entries: Array<{ entryId: string; dictatedAt: string; draft: DictationCommittableDraft }>
}

export const dictationCommitResultSchema = z.object({
  entryId: z.string(),
  status: z.enum(DICTATION_COMMIT_STATUSES),
  /** Bei einer Wiederholung die damals gespeicherte Art, auch wenn die Karte inzwischen anders ist. */
  kind: z.enum(DICTATION_ENTITY_KINDS).nullable(),
  /** Angelegte bzw. wieder aufgelistete Kennung; bei Terminen die Zeilen-UUID. */
  id: z.string().nullable(),
  createdShopIds: z.array(z.string()),
  error: z
    .object({ code: z.string(), message: z.string(), path: z.string().nullable() })
    .nullable(),
})
export type DictationCommitResultDto = z.infer<typeof dictationCommitResultSchema>
export const dictationCommitResponseSchema = z.object({
  results: z.array(dictationCommitResultSchema),
})
export type DictationCommitResponse = z.infer<typeof dictationCommitResponseSchema>
```

`contracts/errors.ts` (P0): `apiErrorSchema` bekommt
`code: z.string().optional()` mit dem Kommentar «fachlicher Code, etwa `SHOP_NAME_TAKEN` oder
`DICTATION_DAILY_LIMIT`». Das Frontend liest ihn schon als `ApiError.code`.

### 3.4 Reine Funktionen (Signaturen von P0, Inhalt S1)

Alles ohne I/O, ohne Uhr (`today` kommt von aussen), ohne Luxon. Datumsrechnung über
`addPlainDays`, `plainWeekday`, `mondayOf`, `plainDateOf`, `plainDaysBetween` (intern aus
`procurement/plain-date.ts`), Zeitpunkte nur über `resolveWallClock` und `startOfLocalDay`.

#### 3.4.1 `limits.ts` (P0, fertig)

```ts
/** Nach dem Muster von isThrottled. Limit 0 sperrt jedes Aufteilen. */
export function isOverDailyLimit(countToday: number, limit: number): boolean // countToday >= limit
/** Gerätezeit, ausser sie liegt > 5 min in der Zukunft oder > 7 Tage zurück; dann `now`. */
export function effectiveDictatedAt(requested: Date, now: Date): Date
```

#### 3.4.2 `format.ts`

```ts
/** «Do 03.12.»; liegt der Tag nicht im Jahr von `today`: «Fr 15.01.2027». Wochentag aus WEEKDAY_SHORT_DE. */
export function formatDictationDay(date: PlainDate, today: PlainDate): string
```

#### 3.4.3 `dates.ts`: Datums- und Uhrzeitregeln

```ts
export type DictationDateRole = 'start' | 'end'
export interface DictationMark {
  level: DictationFlagLevel
  code: DictationFlagCode
  detail: string | null
}
export interface ResolvedDate {
  date: PlainDate | null
  marks: DictationMark[]
}
export function resolveModelDate(
  input: { value: string; basis: DictationDateBasis; weekday: number; offset: number },
  role: DictationDateRole,
  today: PlainDate,
): ResolvedDate

export interface ResolvedTime {
  time: string | null
  nextDay: boolean
  marks: DictationMark[]
}
/** Beginn (oder alleinstehende Uhrzeit). */
export function resolveModelTime(input: { value: string; basis: DictationTimeBasis }): ResolvedTime
/** Ende: bei BARE die erste passende Uhrzeit nach `start`. */
export function resolveEndTime(
  input: { value: string; basis: DictationTimeBasis },
  start: string | null,
): ResolvedTime
```

Rollen: `end` für `dueDate`, `endDate`, `neededBy`, `pickupUntil`, `sendBy`; sonst `start`.
`T` = `today`, `M` = `mondayOf(T)`, `w` = `weekday`, `o` = `offset`, `v` = Wert der KI.

| `basis`           | Ergebnis                                                                                                 | Marke                                                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `NONE`            | `null`                                                                                                   | –                                                                                                                                        |
| `TODAY_OFFSET`    | `T + o`                                                                                                  | `o < 0` → `PAST`                                                                                                                         |
| `WEEKDAY`         | nächstes Vorkommen nach `T`; `w` = Wochentag von `T` → `T + 7`                                           | gleicher Wochentag → `UNSURE SAME_WEEKDAY` (Entscheid 9)                                                                                 |
| `THIS_WEEKDAY`    | `M + w − 1`; liegt das vor `T` → `M + 7 + w − 1`                                                         | im zweiten Fall `UNSURE THIS_OR_NEXT_WEEK`                                                                                               |
| `NEXT_WEEKDAY`    | `M + 7 + w − 1`                                                                                          | `w` > Wochentag von `T` (Tag noch in dieser Woche) → `UNSURE THIS_OR_NEXT_WEEK` (Entscheid 10)                                           |
| `WEEKEND`         | Start: `M + 7o + 5` (Sa), Ende: `M + 7o + 6` (So); Start vor `T` → `T`                                   | –                                                                                                                                        |
| `WEEK_END`        | `M + 7o + 4` (Fr); vor `T` → eine Woche später                                                           | im zweiten Fall `UNSURE THIS_OR_NEXT_WEEK`                                                                                               |
| `NEXT_WEEK`       | Start: `M + 7·max(1,o)` (Mo), Ende: `+ 6` (So)                                                           | –                                                                                                                                        |
| `NEXT_WEEK_START` | `M + 7·max(1,o)`                                                                                         | –                                                                                                                                        |
| `WEEKS_OFFSET`    | `T + 7o`                                                                                                 | `o < 0` → `PAST`                                                                                                                         |
| `MONTH_END`       | letzter Tag des Monats von `T` plus `o` Monate                                                           | –                                                                                                                                        |
| `NO_YEAR`         | Monat und Tag aus `v`, nächstes Vorkommen ab `T` (heute eingeschlossen, bis 8 Jahre voraus wegen 29.02.) | **nie `PAST`** (Entscheid 12); `v` ungültig → `null` + `INVALID INVALID_DATE`                                                            |
| `DAY_ONLY`        | Tag aus `v`, nächstes Vorkommen ab `T` (bis 12 Monate)                                                   | **Befund (b):** hat `v` denselben Tag, aber einen anderen Monat als das Ergebnis, gilt `v` mit `NO_YEAR`-Regel und `UNSURE RECALCULATED` |
| `ABSOLUTE`        | `v`                                                                                                      | ungültig → `null` + `INVALID INVALID_DATE`; `< T` → `PAST`                                                                               |
| `OTHER`           | `v`                                                                                                      | immer `UNSURE MODEL_UNSURE`; ungültig/leer → `null` (+ `UNSURE`); `< T` → `PAST`                                                         |

Ungültiger `weekday` (nicht 1…7) bei Wochentagsgrundlagen: gilt `v`, falls gültig, sonst `null`;
beides mit `UNSURE RECALCULATED`. **Gegenprüfung:** Bei allen gerechneten Grundlagen (alles ausser
`ABSOLUTE`, `OTHER`, `NONE`) gilt bei gültigem, abweichendem `v` das gerechnete Datum mit
`UNSURE RECALCULATED`, `detail` = `formatDictationDay(v, T)` mit «KI: » davor. `PAST` entsteht nur
aus `TODAY_OFFSET`/`WEEKS_OFFSET` mit negativem Versatz, `ABSOLUTE` und `OTHER`.

Uhrzeiten (`resolveModelTime`):

| `basis`   | Ergebnis                                                                                | Marke                                                                                                                           |
| --------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `NONE`    | `null`                                                                                  | –                                                                                                                               |
| `EXACT`   | `v` (gültiges `HH:MM`), sonst `null`                                                    | ungültig → `UNSURE MODEL_UNSURE`                                                                                                |
| `DAYPART` | `v`                                                                                     | ausser bei `12:00` → `UNSURE DAYPART` («heute Abend» gelb, «über Mittag» nicht)                                                 |
| `BARE`    | Stunde `h = v.hour % 12` (0 → 12): 1–6 → `h + 12`, 7–11 → `h`, 12 → 12; Minuten aus `v` | `h ∈ {7, 8, 9}` → `UNSURE MORNING_OR_EVENING` (Entscheid 11); weicht die Rechnung von `v` ab → zusätzlich `UNSURE RECALCULATED` |

`resolveEndTime`: `EXACT`/`DAYPART` wie oben. `BARE` mit Beginn: Kandidaten `h12` und `h12 + 12`
(bei 12: `12:mm` und `00:mm`), gewählt wird die erste Uhrzeit **nach** dem Beginn auf dem 24-Stunden-
Kreis; liegt sie nicht nach dem Beginn am selben Tag → `nextDay = true` + `UNSURE NEXT_DAY`
(«von 22 bis 1 Uhr» = 01:00 Folgetag; «ab 20 Uhr bis elf» = 23:00). `BARE` ohne Beginn → Regel von
`resolveModelTime`.

#### 3.4.4 `duplicates.ts`

```ts
/** foldGerman, jedes Zeichen ausser Buchstabe/Ziffer → Leerzeichen, trim, Mehrfach-Leerzeichen → eines.
 *  «Zalando-Paket» und « zalando paket » ergeben «zalando paket», «Rüebli» = «Ruebli». */
export function duplicateKey(text: string): string
/** Nur Buchstaben und Ziffern, klein. Leer ergibt '' und trifft nie. */
export function trackingKey(text: string | null | undefined): string

export interface DuplicateCandidate {
  entityKind: DictationEntityKind
  entityId: string
  key: string // duplicateKey(Titel bzw. Name)
  trackingKey: string | null // nur Sendungen
  days: PlainDate[] | null // nur Termine: jeder berührte Zürcher Tag
  label: string // fertige Kurzbezeichnung ohne Zusatz
  createdAt: string
}
export interface DuplicateProbe {
  kind: DictationEntityKind
  key: string
  trackingKey: string | null
  days: PlainDate[]
}
/** null bei UNTYPED, CHANGE_NOTICE, leerem Schlüssel und bei Terminen ohne Tag. */
export function probeOf(draft: DictationDraft): DuplicateProbe | null
/** Alle Tage einer Termin-Karte: `date` bis `endDate ?? date` (höchstens 62). */
export function draftDays(draft: DictationEventDraft): PlainDate[]
/** Tage eines bestehenden Termins ohne Reisezeit: touchedLocalDates mit travel 0, mindestens der Starttag (auch bei Dauer 0). */
export function eventCandidateDays(
  event: Pick<EventDto, 'isAllDay' | 'startDate' | 'endDate' | 'startsAt' | 'endsAt' | 'status'>,
): PlainDate[]
/** Gleich, nie ähnlich. Aufgabe/Artikel: gleicher Schlüssel. Termin: gleicher Schlüssel und
 *  mindestens ein gemeinsamer Tag. Sendung: zuerst gleiche Nummer (match TRACKING, label mit
 *  « (gleiche Sendungsnummer)»), dann gleicher Schlüssel (TITLE). Mehrere Treffer: jüngstes createdAt. */
export function findDuplicate(
  probe: DuplicateProbe,
  candidates: readonly DuplicateCandidate[],
): DictationExistingDuplicate | null
/** Regel von ItemsService.findAcquiredNamesake: lower(btrim(name)). */
export function isRelist(title: string, acquiredItemNames: readonly string[]): boolean
/**
 * Über alle Karten in Reihenfolge: gleiche Art und gleicher Schlüssel wie eine frühere Karte
 * (Termine zusätzlich ein gemeinsamer Tag; Sendungen gleiche Nummer oder gleicher Titel) →
 * IN_DICTATION mit deren entryId. EXISTING bleibt stehen. Eine frühere IN_DICTATION-Marke, die
 * nicht mehr zutrifft, fällt weg. UNTYPED und CHANGE_NOTICE werden übergangen. Läden zählen nicht.
 */
export function markRepeats<T extends { entryId: string; draft: DictationDraft }>(
  cards: readonly T[],
): T[]

export type DuplicateLabelInput =
  | { entityKind: 'TASK'; title: string; dueDay: PlainDate | null }
  | {
      entityKind: 'EVENT'
      title: string
      isAllDay: boolean
      startDay: PlainDate
      endDay: PlainDate
      startTime: string | null
    }
  | { entityKind: 'ITEM'; title: string }
  | { entityKind: 'SHIPMENT'; title: string }
/** «Aufgabe Steuererklärung abschicken, bis Fr 04.12.», «Termin Zahnarzt, Do 03.12., 14:30»,
 *  «Termin Ferien, Mi 23.12. bis So 27.12.», «Besorgung Milch (auf der Liste)», «Sendung Galaxus Monitor». */
export function duplicateLabel(input: DuplicateLabelInput, today: PlainDate): string
```

#### 3.4.5 `draft-from-model.ts`

```ts
export interface DictationDraftContext {
  /** Zürcher Tag des wirksamen Diktat-Zeitpunkts. */
  today: PlainDate
  shops: ReadonlyArray<{ id: string; name: string }>
  tags: ReadonlyArray<{ id: string; name: string }>
  candidates: readonly DuplicateCandidate[]
  /** lower(btrim(name)) besorgter Artikel ausser solchen in offener Rücksendung. */
  acquiredItemNames: readonly string[]
}
export function draftFromModelEntry(
  entry: DictationModelEntry,
  ctx: DictationDraftContext,
): DictationDraft
/** Höchstens 30 Einträge (truncated, wenn mehr), je draftFromModelEntry, dann markRepeats.
 *  Kürzt auch modelEntry.fragment. newId liefert die entryIds (Server: randomUUID). */
export function buildParsedCards(
  entries: readonly DictationModelEntry[],
  ctx: DictationDraftContext,
  newId: () => string,
): { cards: DictationParsedCard[]; truncated: boolean }
/** Haken zu Beginn: gesetzt, ausser CHANGE_NOTICE und duplicate !== null. (P0 fertig) */
export function initialChecked(draft: DictationDraft): boolean
/** Auf 60 Codepunkte: länger → 59 + «…». trim. (P0 fertig) */
export function clipFragment(text: string): string
```

Regeln von `draftFromModelEntry` (jeweils mit Test, 7.1):

1. **Art:** `TASK`→`TASK`, `EVENT`→`EVENT`, `PURCHASE`→`ITEM`, `SHIPMENT`→`SHIPMENT`,
   `UNKNOWN`→`UNTYPED` mit `INVALID KIND_MISSING` an `kind` (Entscheid 8), `CHANGE`→`CHANGE_NOTICE`
   nur mit `title` und `fragment`; **alle übrigen Felder eines CHANGE-Eintrags werden übergangen**,
   auch wenn die KI sie füllt (Entscheid 23). `unsure` enthält `kind` → `UNSURE KIND_UNSURE` an `card`.
2. **Schreibung:** `replaceEszett` auf Titel, Beschreibung, Notiz, Ort, Menge, Satzteil und Namen
   neuer Läden. `title` und Texte `trim`; Titel länger als das Ziel der Art (Aufgabe/Termin 500,
   Artikel 200, Sendung 300) → gekürzt + `UNSURE TOO_LONG`.
3. **Satzteil:** `clipFragment(entry.fragment)`.
4. **Datumsfelder nach Art (Befund (a)):** Die KI legt ein Datum gelegentlich in ein Feld einer
   anderen Art. Zuerst gelten die eigenen Felder, danach werden fremde Felder **in dieser
   Reihenfolge** auf das Zielfeld abgebildet, sofern es noch leer ist; nichts wird still verworfen:
   - Aufgabe: eigene `dueDate`, `onDate`, `fromDate`. Fremd: `date`→`onDate`, `endDate`→`dueDate`,
     `neededBy`→`dueDate`, `expectedOn`→`onDate`, `pickupUntil`→`dueDate`, `sendBy`→`dueDate`.
     `onDate` setzt `fromDate = dueDate = Tag`. `WEEKEND` und `NEXT_WEEK` als «am» (`onDate`,
     `date`, `expectedOn`) ergeben den Bereich (`fromDate` = Start, `dueDate` = Ende); nur als
     `dueDate` («bis am Wochenende») bzw. nur als `fromDate` («ab nächster Woche») setzen sie nur
     dieses Feld mit seiner Rolle, ohne die andere Grenze zu erfinden (Review 02.12.2026; für den
     ganzen Bereich setzt die KI laut Prompt beide Felder). Ein Ende mit `NO_YEAR` oder
     `DAY_ONLY` zählt ab dem aufgelösten Beginn, nicht ab heute («vom 1. bis 5. Dezember» am
     02.12. → beide im nächsten Dezember; gilt auch für `endDate` eines Termins). `fromDate > dueDate`
     → `INVALID FROM_AFTER_DUE` an `fromDate`.
   - Termin: eigene `date`, `endDate`. Fremd: `onDate`, `fromDate`, `dueDate`, `expectedOn`,
     `neededBy`, `pickupUntil`, `sendBy` → `date`.
   - Besorgen: eigenes `neededBy`. Fremd: `dueDate`, `onDate`, `date`, `endDate`, `fromDate`,
     `expectedOn`, `pickupUntil`, `sendBy` → `neededBy`.
   - Sendung: Zielfeld je `shipmentType`: `EXPECTED`→`expectedOn`, `READY`→`pickupUntil`,
     `RETURN`/`SEND`→`sendBy`. IN behält `expectedOn` und `pickupUntil` (beide erlaubt), OUT nur
     `sendBy`. Fremde Daten (`date`, `onDate`, `dueDate`, `neededBy`, `fromDate`, `endDate` und die
     richtungsfremden Sendungsfelder) → Zielfeld, falls leer; bleibt ein richtungsfremdes Datum
     übrig, wird es verworfen und am (gültigen) Zielfeld `UNSURE RECALCULATED` mit Zusatz
     «verworfen: Fr 04.12. (passt nicht zur Sendungsart)» markiert. Gelb statt rot (Review
     02.12.2026): Der Wert im Zielfeld ist gültig; rot liesse er sich nicht bestätigen, ohne ihn
     zu ändern. Richtungsfremde Daten **im Entwurf** (etwa nach einem Wechsel der Sendungsart)
     bleiben `INVALID WRONG_FOR_SHIPMENT_TYPE` (`validateDraft`).
     Ein Feld ohne Datum («gestern fällig» ohne Wert, Befund (c)) bleibt leer, ohne Marke.
5. **Termin:** `startTime` aus `resolveModelTime`; Ende aus `endTime` (`resolveEndTime`), sonst aus
   `durationMinutes` (Beginn + Dauer, über Mitternacht → `endDate = date + 1`, ohne Marke), sonst
   leer. Beides gesagt und widersprüchlich → Endzeit gilt, `UNSURE RECALCULATED` an `endTime`.
   `allDay` mit Uhrzeit → mit Uhrzeit, `UNSURE ALL_DAY_WITH_TIME` an `allDay`. Ganztägig: Uhrzeiten
   `null`, `endDate` aus dem Modell (sonst `null`), Dauer wird ignoriert. Mit Uhrzeit:
   `nextDay` → `endDate = date + 1` + `UNSURE NEXT_DAY`. Ohne `date` → `INVALID DATE_MISSING`.
   Nicht ganztägig ohne Beginn → `INVALID START_MISSING`; ohne Ende → `INVALID END_MISSING`
   (Entscheid 13). `EXACT`-Ende vor dem Beginn ohne gesagtes `endDate` → Folgetag + `UNSURE NEXT_DAY`;
   mit gesagtem `endDate == date` → Ende leer + `INVALID END_BEFORE_START`. `showAsFree` → `busy = false`.
   `note` → `description`; `priority` wird übergangen.
6. **Aufgabe:** `durationMinutes` → `estimatedMinutes` (0 → `null`). Uhrzeit (`startTime`, ggf.
   `endTime`) → Beschreibung «um 07:00» bzw. «um 07:00 bis 08:00» und Hinweis
   `TASK_TIME` (`detail` «07:00»); die Marken der Uhrzeit (etwa `MORNING_OR_EVENING` bei
   «um acht», Entscheid 11) hängen an `description`. `location` → Zeile «Ort: …», `note` → erste Zeile(n). Zeilen
   mit `\n` getrennt, leer → `null`. `priority` wie geliefert.
7. **Besorgen:** `quantity` (trim, max 50, länger → gekürzt + `UNSURE TOO_LONG`), `note`,
   `shops` = `[shopRef(entry.shop)]` oder `[]`.
8. **Sendung:** `shipmentType` aus dem Modell, `NONE` → `null` + `INVALID SHIPMENT_TYPE_MISSING`.
   `merchant`, `pickupPlace` als Ladenbezug. `tracking` trim (leer → `null`). `title` darf leer
   sein (der Server wählt dann `defaultShipmentTitle`). `planTask` = `READY` oder (`RETURN`/`SEND`
   und `pickupPlace` gesetzt), wie in der Kurzschrift (`QuickCapture.shipmentDraft`).
9. **Läden** (`shopRef(name)`): leer → `null`. `resolveShopQuery(name, ctx.shops)`: `MATCH` →
   `{ kind: 'MATCH', shopId }`, `AMBIGUOUS` → `{ kind: 'AMBIGUOUS', query, shopIds }` mit
   `INVALID SHOP_AMBIGUOUS` am Feld, `NEW` → `{ kind: 'NEW', newShop: shopNameFromQuery(replaceEszett(name)) }`.
10. **Tags:** Namen aus `entry.tags` gegen `ctx.tags` über `foldGerman(trim)` exakt; Unbekanntes
    fällt still weg (Entscheid: kein neuer Tag). Nur Aufgabe und Termin haben Tags.
11. **Unsicher:** jeder Name in `entry.unsure` → `UNSURE MODEL_UNSURE` an dem Entwurfsfeld, in das
    der Wert gegangen ist (`onDate` → `fromDate` und `dueDate`, `shop` → `shops`,
    `durationMinutes` → `endTime` bzw. `estimatedMinutes`, `showAsFree` → `busy`); nicht abbildbar →
    `card`. Jeder `recognitionFixes`-Eintrag → `UNSURE RECOGNITION_FIX` an `title`,
    `detail` «gehört: ‹…›».
12. **Wiederholung:** `recurrence` nicht leer → Hinweis `RECURRENCE` mit `detail` = Wortlaut
    (gekürzt auf 100); angelegt wird nichts.
13. **Duplikate:** `probeOf(draft)` → `findDuplicate` gegen `ctx.candidates` → `EXISTING`.
    Besorgen ohne `EXISTING` und `isRelist` → `relist = true` (kein Hinweis, Haken bleibt).
    Ein offener Artikel geht vor (dann `EXISTING`, `relist = false`).
14. **Gegenprüfung:** zum Schluss `validateDraft` (3.4.7); jede `INVALID`-Marke wird nur einmal
    gesetzt (gleiches Feld und gleicher Code).

#### 3.4.6 `convert.ts`

```ts
type DraftContextLite = Pick<DictationDraftContext, 'today' | 'shops' | 'tags'>
/** Feste Abbildungen; was die Zielart nicht kennt, kommt als Zeile in Beschreibung bzw. Notiz.
 *  UNTYPED → X: draftFromModelEntry({ ...modelEntry, kind: modelKindOf(X) }, { ...ctx, candidates: [], acquiredItemNames: [] }).
 *  CHANGE_NOTICE und Ziel = eigene Art: unverändert zurück. duplicate wird null (Neuprüfung folgt). */
export function convertDraft(
  draft: DictationDraft,
  toKind: DictationEntityKind,
  original: { modelEntry: DictationModelEntry },
  ctx: DraftContextLite,
): DictationDraft

export interface DictationKindHistory {
  draft: DictationDraft
  modelEntry: DictationModelEntry
  /** Stand je Art vor dem letzten Wechsel weg von ihr. */
  previousDrafts: Partial<Record<DictationDraftKind, DictationDraft>>
}
/** Zurück zu einer schon besuchten Art stellt deren Stand wieder her («wieder wie vorher»). */
export function switchCardKind<T extends DictationKindHistory>(
  card: T,
  toKind: DictationEntityKind,
  ctx: DraftContextLite,
): T
/** Verschiebt das Datum ins passende Feld (expectedOn ↔ pickupUntil ↔ sendBy), setzt planTask neu. */
export function setShipmentType(
  draft: DictationShipmentDraft,
  type: DictationShipmentKind,
): DictationShipmentDraft
```

Abbildungen (`→ Zeile` heisst: Zeile in Beschreibung bzw. Notiz; Ladennamen über `ctx.shops`,
`NEW` über `newShop`, `AMBIGUOUS` über `query`):

| von → nach         | Abbildung                                                                                                                                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Termin → Aufgabe   | `fromDate = date`, `dueDate = endDate ?? date`; Uhrzeit → Zeile «um 14:30» bzw. «um 14:30 bis 15:30» + Hinweis `TASK_TIME`; Ort → Zeile; Tags bleiben                                                     |
| Termin → Besorgen  | `neededBy = date`; Uhrzeit, Ort, Beschreibung → Notiz                                                                                                                                                     |
| Termin → Sendung   | `shipmentType = 'EXPECTED'` + `UNSURE SHIPMENT_TYPE_UNSURE`, `expectedOn = date`; Uhrzeit, Ort, Beschreibung → Notiz                                                                                      |
| Aufgabe → Termin   | `date = fromDate ?? dueDate`, mehrtägig (`fromDate < dueDate`) → `endDate = dueDate`, `allDay = false`; Beginn und Ende leer → `INVALID START_MISSING`/`END_MISSING`; geschätzte Dauer, Priorität → Zeile |
| Aufgabe → Besorgen | Titel → Name, `neededBy = dueDate ?? fromDate`; Beschreibung, Dauer, Priorität → Notiz                                                                                                                    |
| Aufgabe → Sendung  | Titel bleibt; mit `dueDate`: `READY`, `pickupUntil = dueDate`, sonst `EXPECTED`; immer `UNSURE SHIPMENT_TYPE_UNSURE`; Beschreibung → Notiz                                                                |
| Besorgen → Aufgabe | Name → Titel, `dueDate = neededBy`; Menge, Läden, Notiz → Zeilen («Menge: 2 l», «Laden: Coop»)                                                                                                            |
| Besorgen → Termin  | `date = neededBy`, Zeiten leer und `INVALID`; Menge, Läden, Notiz → Zeilen                                                                                                                                |
| Besorgen → Sendung | `EXPECTED` + `UNSURE`, `expectedOn = neededBy`, `merchant = shops[0] ?? null`; Menge, Notiz → Notiz                                                                                                       |
| Sendung → Aufgabe  | `dueDate = pickupUntil ?? sendBy`, sonst `fromDate = dueDate = expectedOn`; Händler, Abholort, Sendungsnummer, Notiz → Zeilen                                                                             |
| Sendung → Besorgen | `neededBy = pickupUntil ?? sendBy ?? expectedOn`, `shops = [merchant]` (falls gesetzt); Abholort, Nummer, Notiz → Notiz                                                                                   |
| Sendung → Termin   | `date = expectedOn ?? pickupUntil ?? sendBy`, `location` = Name des Abholorts; Zeiten leer und `INVALID`; Händler, Nummer, Notiz → Beschreibung                                                           |
| UNTYPED → X        | aus dem ursprünglichen Modelleintrag die Felder dieser Art (siehe oben)                                                                                                                                   |

Tags gehen bei Besorgen und Sendung verloren (kein Feld), kommen aber über `previousDrafts` beim
Rückweg wieder. Jede Konversion endet mit `validateDraft`.

#### 3.4.7 `recheck.ts`

```ts
export interface DictationRecheckContext {
  /** Heute (Gerät, Zürich). */
  today: PlainDate
  shops: ReadonlyArray<{ id: string; name: string }>
  /** Existierende Tags; gelöschte fallen aus dem Entwurf. */
  tagIds: readonly string[]
  /** Antwort von POST /duplicates für diese Karte; null = nicht geprüft (dann bleibt die Marke). */
  duplicateCheck: { duplicate: DictationExistingDuplicate | null; relist: boolean } | null
}
/** Vergangenheit neu (jedes Datum < today → PAST, nicht mehr vergangen → PAST weg), gelöschte
 *  Läden → INVALID SHOP_DELETED, NEW mit inzwischen exaktem Treffer (resolveShopQuery MATCH) → MATCH,
 *  AMBIGUOUS mit nur noch einem Kandidaten → MATCH, EXISTING/relist aus duplicateCheck, dann validateDraft. */
export function recheckDraft(draft: DictationDraft, ctx: DictationRecheckContext): DictationDraft

/** INVALID-Marken aus dem aktuellen Stand: KIND_MISSING (UNTYPED), TITLE_MISSING (ausser Sendung),
 *  DATE/START/END_MISSING, END_BEFORE_START, FROM_AFTER_DUE, SHOP_AMBIGUOUS, SHOP_DELETED (mit shops),
 *  SHIPMENT_TYPE_MISSING, WRONG_FOR_SHIPMENT_TYPE. Ersetzt alle bisherigen INVALID-Marken. */
export function validateDraft(
  draft: DictationDraft,
  shops?: ReadonlyArray<{ id: string }>,
): DictationDraft

/** Feldänderung aus Karte oder Dialog: Felder setzen, UNSURE/PAST/INVALID an den geänderten
 *  Feldern entfernen, dann PAST für die geänderten Daten neu (gegen today), dann validateDraft.
 *  Termin: Ein Folgetag-Ende, das sich nur aus den Uhrzeiten ergab (endDate = date + 1, Ende auf
 *  der Uhr vor dem Beginn), rechnet bei einer Änderung von date, startTime, endTime oder allDay
 *  mit (Ende vor Beginn → date + 1 mit NEXT_DAY, sonst endDate null); ein ausdrücklich geändertes
 *  endDate gilt unverändert. validateDraft prüft END_BEFORE_START zusätzlich über die Zeitpunkte
 *  (resolveWallClock), damit die Frühlingslücke (02:30 → 03:30) schon auf der Karte rot ist. */
export function applyDraftEdit<D extends DictationCommittableDraft>(
  draft: D,
  patch: Partial<Omit<D, 'kind' | 'flags' | 'hints' | 'duplicate' | 'fragment'>>,
  ctx: { today: PlainDate; shops: ReadonlyArray<{ id: string; name: string }> },
): D

export type DictationDuplicateAck =
  { source: 'EXISTING'; entityId: string } | { source: 'IN_DICTATION'; firstEntryId: string }
export interface DictationReviewCard {
  entryId: string
  draft: DictationDraft
  checked: boolean
  /** Gesetzt, sobald eine Karte mit Duplikat-Marke angehakt wird. */
  duplicateAck: DictationDuplicateAck | null
  /** Hat bei der letzten Neuprüfung ihren Haken verloren (hält die Prüfliste offen). */
  lostCheck: boolean
}
/** Die Bestätigung, die das Anhaken dieser Karte bedeutet (null ohne Marke). */
export function ackOf(draft: DictationDraft): DictationDuplicateAck | null
/**
 * markRepeats über alle Karten, dann pro Karte: Marke vorhanden, Karte angehakt und die Marke
 * entspricht nicht duplicateAck → checked = false, lostCheck = true. Entspricht: EXISTING mit
 * gleicher entityId; IN_DICTATION mit gleicher firstEntryId; EXISTING, dessen entityId die aus
 * `committed` (entryId → angelegte Kennung) für die bestätigte firstEntryId ist. Fällt eine Marke
 * weg, bleibt der Haken. CHANGE_NOTICE: checked immer false.
 */
export function reconcileReview<T extends DictationReviewCard>(
  cards: readonly T[],
  committed: ReadonlyMap<string, string>,
): T[]
```

#### 3.4.8 `requests.ts`

```ts
export type DictationShopInput = { shopId: string } | { newShop: string }
export type DictationCreateRequest =
  | { kind: 'TASK'; request: CreateTaskRequest }
  | { kind: 'EVENT'; request: CreateEventRequest }
  | {
      kind: 'ITEM'
      request: Omit<CreateProcurementItemRequest, 'shops'> & { shops?: DictationShopInput[] }
    }
  | {
      kind: 'SHIPMENT'
      request: Omit<CreateShipmentRequest, 'shopId' | 'pickupShopId'> & {
        shopId?: DictationShopInput | null
        pickupShopId?: DictationShopInput | null
      }
    }
export type DictationRequestResult =
  | { ok: true; value: DictationCreateRequest }
  | { ok: false; issues: Array<{ path: string; message: string }> }
export function draftToCreateRequest(
  draft: DictationCommittableDraft,
  options: { dictatedAt: Date },
): DictationRequestResult
```

- Jede `INVALID`- oder `PAST`-Marke → `ok: false` mit `path` = Feld und `message` aus
  `DICTATION_FLAG_TEXTS`; ebenso `AMBIGUOUS`-Läden. `validateDraft` wird vorher neu gerechnet.
- **Aufgabe:** `title`, `descriptionMd`, `priority`, `earliestStartAt =
startOfLocalDay(fromDate).toISOString()`, `latestEndAt = startOfLocalDay(dueDate).toISOString()`
  (**nicht** schon exklusiv; `normalizeTaskDate` macht den Folgetag daraus), `estimatedDurationMinutes`,
  `tagIds`. `validateTaskDates` muss leer sein. Keine weiteren Felder.
- **Termin:** ganztägig `isAllDay: true, startDate: date, endDate: endDate ?? date, startsAt: null,
endsAt: null`; mit Uhrzeit `startsAt = resolveWallClock({…date, …startTime, second: 0})`,
  `endsAt` analog mit `endDate ?? date`, `startDate/endDate: null`, Reisezeiten 0. Dazu `title`,
  `descriptionMd`, `location`, `busy`, `tagIds`. `validateEventTiming` muss leer sein. Kein
  `recurrence`, kein `pendingConfirmationId`, keine Erinnerungen.
- **Besorgen:** `name`, `quantity`, `note`, `neededBy`; `shops` nur, wenn nicht leer:
  `MATCH` → `{ shopId }`, `NEW` → `{ newShop }`, doppelte (gleiche Id bzw. gleicher
  `foldGerman`-Name) fallen weg.
- **Sendung:** `direction`/`outKind` aus `shipmentType`; `title` nur wenn nicht leer; `shopId`
  (Händler), `pickupShopId`; IN: `expectedOn`, `pickupUntil`, bei `READY` `readyAt =
dictatedAt.toISOString()`; OUT: `sendBy`; `tracking`, `note`, `planTask`. Die Richtungsregeln
  von `createShipmentSchema` werden hier nachgeprüft (gleiche Meldungen).

---

## 4. Backend (Modul `dictation`)

### 4.1 Modulaufbau

```
backend/src/dictation/
  dictation-model-schema.ts (+spec)   (P0: Import aus shared, sonst unverändert)
  dictation-prompt.ts (+spec)         (unverändert)
  dictation-run.entity.ts, dictation-result.entity.ts, dictation-entry.entity.ts   (P0)
  dictation.module.ts                 (P0)
  dictation.controller.ts             (P0, vollständig)
  dictation-http-errors.ts            (P0, vollständig: Code → HttpException)
  dictation-clock.ts                  (P0, vollständig: Token + Systemuhr)
  dictation-model-client.ts           (Stub P0 → B1)
  dictation-model-errors.ts (+spec)   (B1)
  dictation-runs.service.ts (+spec)   (Stub P0 → B1)
  dictation-results.service.ts        (Stub P0 → B1)
  dictation-duplicates.service.ts     (Stub P0 → B1)
  dictation-parse.service.ts          (Stub P0 → B1)
  dictation-network-guard.spec.ts     (B1)
  dictation-model-client.spec.ts      (B1)
  dictation-commit.service.ts (+spec) (Stub P0 → B2)
```

`DictationModule` (P0):

```ts
@Module({
  imports: [
    TypeOrmModule.forFeature([DictationRun, DictationResult, DictationEntry]),
    TasksModule,
    EventsModule,
    ProcurementModule,
    CalendarModule,
  ],
  controllers: [DictationController],
  providers: [
    { provide: DICTATION_CLOCK, useValue: systemDictationClock },
    {
      provide: DICTATION_MODEL_CLIENT,
      inject: [CONFIG],
      useFactory: (c: AppConfig) => createDictationModelClient(c),
    },
    DictationRunsService,
    DictationResultsService,
    DictationDuplicatesService,
    DictationParseService,
    DictationCommitService,
  ],
  exports: [DictationResultsService],
})
export class DictationModule {}
```

Registrierung: `app.module.ts` nach `ProcurementModule`; `jobs.module.ts` importiert
`DictationModule` (Aufräumauftrag). `procurement.module.ts` exportiert `ShopsService`,
`ItemsService`, `ShipmentsService`. Kein Ringbezug: `JobsModule → DictationModule →
ProcurementModule → TasksModule/EventsModule → ProcurementCoreModule`.

### 4.2 Schnittstellen (von P0 als Stubs angelegt)

Stubs werfen `NotImplementedException`, **ausser** `DictationResultsService.purgeExpired` (P0:
liefert `0`), damit ein Dev-Start mit laufenden Hintergrundaufträgen nicht scheitert.

```ts
// dictation-clock.ts (P0, fertig)
export const DICTATION_CLOCK = Symbol('DICTATION_CLOCK')
export interface DictationClock { now(): Date; sleep(ms: number): Promise<void> }
export const systemDictationClock: DictationClock

// dictation-model-client.ts (Stub P0, Inhalt B1)
export const DICTATION_MODEL_CLIENT = Symbol('DICTATION_MODEL_CLIENT')
export interface DictationModelClient {
  createMessage(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>
}
export class DictationNetworkBlockedError extends Error {}
export function createDictationModelClient(
  config: AppConfig,
  options?: { fetch?: typeof fetch; timeoutMs?: number },
): DictationModelClient
/** Nur bei config.isTest wirksam; sonst wirft es. Für API-Tests. */
export function setDictationTestFetch(fetchImpl: typeof fetch | null): void

// dictation-runs.service.ts (Stub P0, Inhalt B1)
export class DictationRunsService {
  status(ctx: AuthContext): Promise<DictationStatusDto>
  /** Zeilen seit startOfLocalDay(localDateOf(now)) mit PENDING, OK, REFUSED, UNPARSABLE, MAX_TOKENS, TIMEOUT. */
  countToday(db: Pick<EntityManager, 'query'>, now: Date): Promise<number>
}

// dictation-results.service.ts (Stub P0, Inhalt B1)
export class DictationResultsService {
  save(manager: EntityManager, row: { parseId: string; workspaceId: string; userId: string; payload: DictationResultPayload }): Promise<void>
  /** null bei fremdem Mandanten, fehlend oder abgelaufen. */
  read(workspaceId: string, parseId: string): Promise<DictationResultPayload | null>
  /** DELETE … WHERE expires_at < now(); liefert die Anzahl. P0-Stub: 0. */
  purgeExpired(): Promise<number>
}

// dictation-duplicates.service.ts (Stub P0, Inhalt B1)
export class DictationDuplicatesService {
  /** Kandidaten für die gegebenen Proben, nur lesend, nur im Mandanten. */
  candidates(scope: Scope, probes: readonly DuplicateProbe[]): Promise<{
    candidates: DuplicateCandidate[]; acquiredItemNames: string[]
  }>
  check(ctx: AuthContext, request: DictationDuplicatesRequest): Promise<DictationDuplicatesResponse>
}

// dictation-parse.service.ts (Stub P0, Inhalt B1)
export class DictationParseService {
  parse(ctx: AuthContext, request: DictationParseRequest): Promise<DictationParseResponse>
}

// dictation-commit.service.ts (Stub P0, Inhalt B2)
export class DictationCommitService {
  commit(ctx: AuthContext, request: DictationCommitRequestBody): Promise<DictationCommitResponse>
}

// ── Signaturen in Dateien anderer Pakete (P0) ──
// calendar.service.ts (bleibt bei P0): öffentlich, delegiert an eventsInWindow(scope, from, to, {})
eventsBetween(scope: Scope, from: Date, to: Date): Promise<EventDto[]>
// jobs.service.ts (bleibt bei P0): neue Queue, ruft DictationResultsService.purgeExpired
```

`DictationCommitRequestBody` ist `z.infer<typeof dictationCommitRequestSchema>` (lockerer
Rumpf). Die `createWithin`-Methoden in `shops.service.ts`, `items.service.ts` und
`shipments.service.ts` legt **B2** an (4.9); B2 ist zugleich der einzige Aufrufer.

### 4.3 Endpunkte (`dictation.controller.ts`, P0, vollständig)

`@ApiTags('Diktat')`, `@Controller('capture/dictation')`. Antworten mit `@ApiZodResponse`, Rümpfe
mit `createZodDto` + `@ApiZodBody`. Fehler als `HttpException` mit `{ message, code }` aus
`dictation-http-errors.ts`.

| Methode | Pfad                            | Rumpf                              | Antwort                             | Status / Fehler                                                                                                                                |
| ------- | ------------------------------- | ---------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| GET     | `/capture/dictation/status`     | –                                  | `dictationStatusSchema`             | 200, jede Rolle, auch ohne Schlüssel                                                                                                           |
| POST    | `/capture/dictation/parse`      | `dictationParseRequestSchema`      | `dictationParseResponseSchema`      | **200** (`@HttpCode(200)`, auch beim Abholen); 400 Rumpf; 403 VIEWER; 503 `DICTATION_DISABLED`; Fehler aus 4.6                                 |
| POST    | `/capture/dictation/duplicates` | `dictationDuplicatesRequestSchema` | `dictationDuplicatesResponseSchema` | 200; 400; 403 VIEWER; ohne Schlüssel möglich; kein Tageslimit                                                                                  |
| POST    | `/capture/dictation/commit`     | `dictationCommitRequestSchema`     | `dictationCommitResponseSchema`     | **200** mit Ergebnis pro Eintrag, auch wenn einzelne scheitern; 400 nur bei kaputtem Rumpf; 403 VIEWER (ganze Anfrage); ohne Schlüssel möglich |

`dictation-http-errors.ts` (P0):

```ts
export function dictationError(code: DictationErrorCode, message?: string): HttpException
```

| Code                         | HTTP | Meldung (Vorgabe)                                                                                      |
| ---------------------------- | ---- | ------------------------------------------------------------------------------------------------------ |
| `DICTATION_DISABLED`         | 503  | Die Diktat-Erfassung ist nicht eingerichtet. Dein Text bleibt gespeichert.                             |
| `DICTATION_BUDGET_EXHAUSTED` | 402  | Das KI-Guthaben ist aufgebraucht. Dein Text bleibt gespeichert.                                        |
| `DICTATION_UNAVAILABLE`      | 503  | Der Dienst ist gerade nicht erreichbar. Dein Text bleibt gespeichert.                                  |
| `DICTATION_TIMEOUT`          | 504  | Die KI hat nicht rechtzeitig geantwortet. Dein Text bleibt gespeichert.                                |
| `DICTATION_MISCONFIGURED`    | 500  | Die Diktat-Erfassung ist falsch eingerichtet. Dein Text bleibt gespeichert.                            |
| `DICTATION_DAILY_LIMIT`      | 429  | Heute wurden schon {limit} Diktate aufgeteilt. Dein Text bleibt gespeichert; ab morgen geht es wieder. |
| `DICTATION_BUSY`             | 409  | Ein Diktat wird gerade aufgeteilt, bitte kurz warten.                                                  |
| `DICTATION_RESULT_EXPIRED`   | 410  | Ergebnis nicht mehr vorhanden.                                                                         |
| `DICTATION_UNPARSABLE`       | 422  | Konnte nicht automatisch aufgeteilt werden. Dein Text bleibt gespeichert.                              |
| `DICTATION_TOO_LONG`         | 422  | Bitte in zwei Diktate aufteilen.                                                                       |

### 4.4 Claude-Client (B1)

`createDictationModelClient(config, options)`:

- `const { default: Anthropic } = require('@anthropic-ai/sdk')` bzw. normaler Import (CommonJS).
  Client: `new Anthropic({ apiKey: config.dictation.apiKey || 'deaktiviert', baseURL:
'https://api.anthropic.com', authToken: null, timeout: options?.timeoutMs ?? 120_000,
maxRetries: 0, logLevel: 'warn', fetch })`. Damit wirken weder `ANTHROPIC_BASE_URL` noch
  `ANTHROPIC_AUTH_TOKEN` noch `ANTHROPIC_LOG` aus der Umgebung.
- `fetch`: ausserhalb von Tests `globalThis.fetch`. Bei `config.isTest`:
  `options.fetch ?? testFetch ?? trap`, wobei `testFetch` die modulweite Variable aus
  `setDictationTestFetch` ist (bei jedem Aufruf neu gelesen) und `trap` mit
  `DictationNetworkBlockedError('Im Test ist kein Netzaufruf erlaubt.')` wirft.
- Das SDK bekommt einen `fetch`, der den Antwortkörper schon selbst liest (`arrayBuffer`): Der
  Timer des SDK läuft nur bis zu den Kopfzeilen; so gilt der Timeout auch für den Körper, und ein
  abgebrochener Körper kommt als Verbindungsfehler an (`TIMEOUT`, gezählt, nicht wiederholt),
  nicht als Einrichtungsfehler (Review 02.12.2026).
- `createMessage(params)` = `client.messages.create(params)` (nicht `messages.parse()`), ohne
  `AbortSignal`: Ein Abbruch durch das Gerät bricht den Aufruf nicht ab.
- Ohne Schlüssel (`enabled: false`) wirft `createMessage` sofort (wird nie erreicht, weil `parse`
  vorher mit `DICTATION_DISABLED` antwortet).

Request-Body: `buildDictationRequest({ text, dictatedAt, shops, tags, model: config.dictation.model })`
aus `dictation-prompt.ts`, unverändert. Bestehende Einträge kommen **nie** hinein.

### 4.5 Fehlerabbildung (`dictation-model-errors.ts`, B1)

```ts
export type ModelCallOutcome =
  'REFUSED' | 'UNPARSABLE' | 'MAX_TOKENS' | 'TIMEOUT' | 'NOT_SENT' | 'ERROR'
export interface ModelErrorClass {
  outcome: ModelCallOutcome
  code: DictationErrorCode
  /** Einmal wiederholen (nach 2 s), nur wenn noch keine Ausgabe entstanden ist. */
  retry: boolean
  log: {
    name: string
    status: number | null
    type: string | null
    errorCode: string | null
    requestId: string | null
  }
}
export function classifyModelError(error: unknown): ModelErrorClass
```

Abbildung nach `err.status`, `err.type` (`err.error?.error?.type`) und
`err.errorCode ?? err.error?.error?.details?.error_code`, **nie nach Meldungstext**:

| Ursache                                                                                                          | `outcome`  | zählt  | Code (HTTP)                        | Wiederholung    |
| ---------------------------------------------------------------------------------------------------------------- | ---------- | ------ | ---------------------------------- | --------------- |
| 402 (`billing_error`)                                                                                            | `ERROR`    | nein   | `DICTATION_BUDGET_EXHAUSTED` (402) | nein            |
| 429 mit `error_code === 'enforced_spend_limit_reached'`                                                          | `ERROR`    | nein   | `DICTATION_BUDGET_EXHAUSTED` (402) | nein            |
| übrige 429, 500, 502, 503, 529                                                                                   | `NOT_SENT` | nein   | `DICTATION_UNAVAILABLE` (503)      | einmal nach 2 s |
| `APIConnectionError` mit `cause.code` in `ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`, `ENETUNREACH`, `EHOSTUNREACH` | `NOT_SENT` | nein   | `DICTATION_UNAVAILABLE` (503)      | einmal nach 2 s |
| `APIConnectionTimeoutError`, übrige `APIConnectionError`, 408, 499, 504                                          | `TIMEOUT`  | **ja** | `DICTATION_TIMEOUT` (504)          | nie             |
| 400, 401, 403, 404, 413, übrige 4xx                                                                              | `ERROR`    | nein   | `DICTATION_MISCONFIGURED` (500)    | nein            |
| `DictationNetworkBlockedError`, alles andere                                                                     | `ERROR`    | nein   | `DICTATION_MISCONFIGURED` (500)    | nein            |

Nach einer Wiederholung, die wieder scheitert, gilt die Klasse des zweiten Fehlers. Gewartet wird
mit `clock.sleep(2000)`.

Auswertung einer Antwort (`interpretModelMessage(message)` in derselben Datei), **immer zuerst
`stop_reason`:**

| `stop_reason`               | Ergebnis                                                                                                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `refusal`                   | `REFUSED`, Code `DICTATION_UNPARSABLE`; `stop_details.category` ins Protokoll                                                                                                             |
| `max_tokens`                | `MAX_TOKENS`, Code `DICTATION_TOO_LONG`; keine Wiederholung                                                                                                                               |
| `end_turn`, `stop_sequence` | ersten Block mit `type === 'text'` nehmen (nach Typ, ein `thinking`-Block kann vorangehen); `JSON.parse`, `dictationWireSchema.safeParse`, `toFlatOutput`; scheitert eines → `UNPARSABLE` |
| alles andere                | `UNPARSABLE`                                                                                                                                                                              |

### 4.6 `parse` (B1)

Ablauf `DictationParseService.parse(ctx, request)`:

1. `scope = forUser(ctx)`; `!scope.canWrite` → 403.
2. **Läuft dieselbe `parseId` im Prozess** (`inflight: Map<parseId, Promise<Response>>`) → auf
   dieses Versprechen warten und dessen Ergebnis bzw. Fehler liefern.
3. **Bestehender Lauf** (`SELECT … FROM dictation_runs WHERE parse_id = $1`):
   - fremder Mandant → 410 `DICTATION_RESULT_EXPIRED` (verrät nichts);
   - `OK` → `results.read(workspaceId, parseId)`; vorhanden → 200 mit dem gespeicherten
     Ergebnis und aktuellem `usedToday` (**keine neue Zählung, kein Claude-Aufruf**); fehlt →
     410;
   - `PENDING`, jünger als 5 min → 409 `DICTATION_BUSY`; älter → 410;
   - sonst → derselbe Fehler wie beim ersten Mal (`error_code` der Zeile), ohne neuen Aufruf.
     Das Gerät erzeugt für jedes «Aufteilen», «Nochmals versuchen» und «Neu aufteilen» eine **neue**
     `parseId`; dieselbe `parseId` sendet es nur beim automatischen Abholen (Zustand `PARSING`).
4. `!config.dictation.enabled` → 503 `DICTATION_DISABLED`.
5. **Kurze Transaktion:** `SELECT pg_advisory_xact_lock(hashtextextended('planner.dictation.parse', 0))`
   (für die ganze Installation); `PENDING`-Zeile einer anderen `parseId`, jünger als 5 min → 409
   `DICTATION_BUSY`; `isOverDailyLimit(countToday, dailyLimit)` → 429 `DICTATION_DAILY_LIMIT`
   (**keine Zeile**); `INSERT … outcome 'PENDING', model` (Konflikt auf `parse_id` → 409 BUSY);
   Commit.
6. `dictatedAt = effectiveDictatedAt(new Date(request.dictatedAt), clock.now())`,
   `today = localDateOf(dictatedAt)`. Laden- und Tagnamen des Mandanten lesen (nicht gelöscht).
   **Ohne offene DB-Verbindung** Claude aufrufen (4.4, 4.5), Dauer messen.
7. Bei Erfolg: `flat.entries` → `buildParsedCards` zweimal: erst mit leeren Kandidaten, daraus
   `probeOf` aller Karten → `duplicates.candidates(scope, probes)` → zweiter Lauf mit Kandidaten
   und `acquiredItemNames` (rein und billig). `newId = randomUUID`.
8. **Eine Transaktion:** `UPDATE dictation_runs SET outcome = 'OK', finished_at = now(), stop_reason,
input_tokens, output_tokens, request_id`; `results.save(…)` mit
   `payload = { dictatedAt, today, cards, truncated }`. Antwort mit `parseId`, `usedToday`
   (nach dem Lauf neu gezählt; scheitert diese Zählung, gilt die Zählung unter dem Riegel + 1:
   nach dem Festschreiben darf nichts mehr scheitern), `dailyLimit`. Leere `cards` sind ein gültiges Ergebnis (das Gerät
   meldet «Im Text wurde nichts zum Erfassen gefunden.»); es zählt.
9. Bei Misserfolg: `UPDATE … SET outcome, error_code, finished_at = now()` (Felder, soweit bekannt),
   dann `dictationError(code)`. Wirft die Verarbeitung **nach** einer Antwort von Claude
   unerwartet (z. B. DB-Fehler bei den Kandidaten), wird der Lauf `UNPARSABLE` (er hat gekostet)
   und mit `DICTATION_UNPARSABLE` beantwortet; die Ausnahme selbst wird nur mit Klasse geloggt.
10. `inflight` wird im `finally` geräumt.

Tageslimit: zählt für die ganze Installation die Zeilen seit `startOfLocalDay(localDateOf(now))`
mit `PENDING`, `OK`, `REFUSED`, `UNPARSABLE`, `MAX_TOKENS`, `TIMEOUT`. `NOT_SENT` und `ERROR`
zählen nicht; ein Limit-Treffer schreibt keine Zeile; abgestürzte `PENDING`-Zeilen zählen weiter.

### 4.7 Duplikat-Kandidaten und `duplicates` (B1)

`candidates(scope, probes)`, nur lesend, nur `scope.workspaceId`, nur was die Proben brauchen:

- Aufgaben (wenn eine `TASK`-Probe): `tasks t JOIN statuses s ON s.id = t.status_id WHERE
t.workspace_id = $1 AND t.deleted_at IS NULL AND s.category NOT IN ('DONE', 'CANCELLED')`;
  geladen `id, title, latest_end_at, created_at`; `dueDay` aus `deadlineDayStart(latest_end_at)`.
- Termine (wenn `EVENT`-Proben): Tage aller Proben sortieren, in Läufe von höchstens 31 Tagen
  teilen, je Lauf `calendar.eventsBetween(scope, startOfLocalDay(erster), endOfLocalDayExclusive(letzter))`
  (Serieninstanzen inklusive); nach `id` entdoppeln; Tage über `eventCandidateDays`. Gelöschte
  Termine liefert der Kalender nicht; der Status zählt nicht.
- Artikel (wenn `ITEM`-Proben): offen `acquired_at IS NULL AND deleted_at IS NULL`; dazu
  `SELECT DISTINCT lower(btrim(pi.name))` der besorgten Artikel mit exakt der
  `NOT EXISTS`-Bedingung (offene Rücksendung) aus `ItemsService.findAcquiredNamesake`, ohne
  `FOR UPDATE`.
- Sendungen (wenn `SHIPMENT`-Proben): `done_at IS NULL AND deleted_at IS NULL`; `id, title,
tracking, created_at`.

Verglichen wird **im Code** mit `duplicateKey`/`trackingKey`, nie in SQL nach Namen. Die
Kurzbezeichnung baut `duplicateLabel(…, today)`. **Nichts davon geht an Claude.**

`check(ctx, request)`: `scope` (VIEWER → 403); Proben aus dem Rumpf
(`key = duplicateKey(title)`, `trackingKey`, `days ?? []`); `candidates`; pro Eintrag
`findDuplicate` und (nur `ITEM`, ohne `EXISTING`) `isRelist`. Kein Tageslimit, keine Zeile in
`dictation_runs`, ohne Schlüssel möglich. `today = localDateOf(clock.now())`.

### 4.8 `commit` (B2)

`DictationCommitService.commit(ctx, body)`:

1. `scope = forUser(ctx)`; `!canWrite` → 403 für die ganze Anfrage.
2. Einträge **der Reihe nach**, jeder für sich:
   1. **Vorprüfung ohne DB:** `dictationCommittableDraftSchema.safeParse(entry.draft)` → sonst
      `FAILED` `INVALID` mit dem ersten Pfad ohne Präfix `draft.` (z. B. `endTime`); dann
      `draftToCreateRequest(draft, { dictatedAt: new Date(entry.dictatedAt) })` → `issues[0]`.
      Eine `CHANGE_NOTICE`- oder `UNTYPED`-Karte scheitert hier (Art nicht übernehmbar) und legt
      nichts an.
   2. **Transaktion** `changeFeed.inTransaction(async wc => …)`:
      - `INSERT INTO dictation_entries (entry_id, dictation_id, workspace_id, user_id, kind)
VALUES (…) ON CONFLICT (entry_id) DO NOTHING RETURNING entry_id`. Keine Zeile zurück →
        `SELECT … WHERE entry_id = $1`: eigener Mandant und `entity_id` gesetzt → das
        gespeicherte Ergebnis (`CREATED` bzw. `RELISTED`, gespeicherte `kind`, `entity_id`,
        `created_shop_ids`), **ohne neu anzulegen**, auch wenn die Karte inzwischen bearbeitet
        wurde; fremder Mandant → `FAILED` `ENTRY_TAKEN` «Diese Karte lässt sich nicht speichern.»
        ohne weitere Angaben. (Läuft dieselbe `entryId` gleichzeitig zweimal, wartet das zweite
        `INSERT` am Schlüssel und sieht danach die festgeschriebene Zeile.)
      - **Läden prüfen:** alle `shopId` aus `MATCH` im Mandanten und nicht gelöscht, sonst
        `FAILED` `SHOP_DELETED` mit Pfad `shops`, `merchant` bzw. `pickupPlace`.
      - **Neue Läden** (`{ newShop }`) der Reihe nach: `SELECT id FROM shops WHERE workspace_id =
$1 AND deleted_at IS NULL AND lower(name) = lower($2)` (die Regel des Eindeutigkeitsindex);
        vorhanden → nehmen, sonst `shopsService.createWithin(ctx, wc, { name: newShop, kind:
'STORE' })` und die Id in `createdShopIds`. Zwei Karten mit demselben neuen Laden ergeben
        so einen Laden.
      - Den Eintrag anlegen: Aufgabe `tasksService.createWithin`, Termin `eventsService.createWithin`,
        Besorgen `itemsService.createWithin`, Sendung `shipmentsService.createWithin`; vorher den
        aufgelösten Request mit dem **vollen** Create-Schema (`createTaskSchema`,
        `createEventSchema`, `createProcurementItemSchema`, `createShipmentSchema`) prüfen.
      - `UPDATE dictation_entries SET entity_id, relisted, created_shop_ids WHERE entry_id = $1`.
   3. **Fehler** rollen die Transaktion des Eintrags samt neuem Laden zurück; die übrigen Einträge
      laufen weiter. Eindeutigkeitsverletzung an `ux_shops_name` (Postgres `23505`) oder
      `ConflictException` mit `SHOP_NAME_TAKEN`, ebenso Deadlock (`40P01`) oder
      Serialisierungsfehler (`40001`) → **den ganzen Eintrag einmal wiederholen** (die zweite
      Runde findet den Laden). `entry.dictatedAt` wird wie beim Aufteilen über
      `effectiveDictatedAt(…, clock.now())` begrenzt (`readyAt` einer Sendung «liegt bereit»). Abbildung (`commitErrorOf(error)`, exportiert, mit Spec):

      | Fehler                         | `error.code`                                              | `path`                                       |
      | ------------------------------ | --------------------------------------------------------- | -------------------------------------------- |
      | `BadRequestException`          | `INVALID`                                                 | `errors[0].path` aus dem Rumpf, sonst `null` |
      | `NotFoundException`            | `NOT_FOUND`                                               | `null`                                       |
      | `ConflictException` mit `code` | dieser Code                                               | `null`                                       |
      | alles andere                   | `ERROR` («Speichern fehlgeschlagen.»), mit Klasse geloggt | `null`                                       |

3. Antwort 200 `{ results }` in der Reihenfolge der Anfrage. Ein `FAILED` hinterlässt keine Zeile;
   ein neuer Versuch legt also an.

**Duplikate blockieren `commit` nicht.** Der Server prüft beim Speichern nicht auf Duplikate:
Was angehakt gesendet wird, ist bestätigt. Ein bestätigtes Besorgen-Duplikat legt über
`ItemsService.createWithin` einen zweiten offenen Artikel an (heutiges Verhalten).
Aktivitätsprotokoll: Jeder angelegte Eintrag und Laden protokolliert wie gewohnt `created` mit
Herkunft USER (über `createWithin`); kein neuer `ACTIVITY_ENTITY_TYPES`-Wert.

### 4.9 `createWithin` herauslösen (B2)

Öffentliches Verhalten der bestehenden Endpunkte bleibt **gleich** (bestehende API-Tests
`procurement-items.api-spec.ts`, `shipments.api-spec.ts` laufen unverändert grün).

```ts
// shops.service.ts
/** Prüft Schreibrecht und Namen (409 SHOP_NAME_TAKEN), legt an, meldet `created`. */
async createWithin(ctx: AuthContext, wc: WriteContext, request: CreateShopRequest): Promise<Shop>
// create = inTransaction(wc => createWithin(...)).catch(unique → shopNameTaken) + getDto

// items.service.ts
async createWithin(ctx: AuthContext, wc: WriteContext, request: CreateProcurementItemRequest):
  Promise<{ itemId: string; relisted: boolean; workspaceId: string }>
// create = inTransaction(wc => createWithin(...)) + dto(...)

// shipments.service.ts
export type ShipmentCreateOutcome = Outcome   // bisher privates Interface, jetzt exportiert
async createWithin(ctx: AuthContext, wc: WriteContext, request: CreateShipmentRequest): Promise<ShipmentCreateOutcome>
// create = toResult(await inTransaction(wc => createWithin(...)))
```

Der Körper von `create` wandert jeweils unverändert in `createWithin`. Bei den Sendungen bleiben
`announceChangedItems`, `recordItems` mit `systemWriteContext(wc)` und die Gang-Aufgabe über
`ErrandTaskService.attachOrCreate` (bei `planTask`) im `createWithin`; `toResult` lädt die DTOs
erst nach dem Commit.

### 4.10 Protokoll (B1, B2)

`new Logger('Diktat')`. Pro Lauf **eine** Zeile, nur:
`outcome`, `request_id`, `stop_reason`, `stop_details.category`, `usage.input_tokens`,
`usage.output_tokens`, Dauer in ms, Anzahl Karten, bei Fehlern Fehlerklasse, Status, Typ,
`error_code`. **Nie** `content`, nie den Diktattext, nie Titel, nie Meldungen von `JSON.parse`
(enthalten Ausgabe), nie zod-Issues (höchstens deren Anzahl), nie den Schlüssel. `commit` loggt
bei `ERROR` nur `entryId`, Art und Fehlerklasse. `ANTHROPIC_LOG` wird nicht gesetzt; der Client hat
`logLevel: 'warn'`.

### 4.11 Aufräumen (P0 verdrahtet, B1 füllt)

`jobs.service.ts`: `QUEUES.dictationCleanup = 'dictation.cleanup'`;
`createQueue(QUEUES.dictationCleanup, { policy: 'singleton', expireInSeconds: 60 })`;
`work(…, { batchSize: 1 }, async () => { const n = await this.dictationResults.purgeExpired(); if (n > 0) this.logger.log(...) })`;
`schedule(QUEUES.dictationCleanup, '7 * * * *')` (stündlich). Die Rücklesekontrolle über alle
`QUEUES` deckt die neue Queue mit ab. `dictation_runs` und `dictation_entries` bleiben.

---

## 5. Frontend

### 5.1 Hooks und Schlüssel (P0)

`frontend/src/api/queryKeys.ts`:
`dictation: { all: ['dictation'] as const, status: () => [...qk.dictation.all, 'status'] as const }`.

`frontend/src/api/queries.ts`:

```ts
export function useDictationStatus(): UseQueryReturnType<DictationStatusDto, ApiError> // staleTime 30 s
export function useParseDictation() // useMutation<DictationParseResponse, Error, DictationParseRequest>
// onSettled: invalidate qk.dictation.all (usedToday)
export function useCheckDictationDuplicates() // useMutation<DictationDuplicatesResponse, Error, DictationDuplicatesRequest>
export function useCommitDictation() // useMutation<DictationCommitResponse, Error, DictationCommitRequest>
// onSuccess: invalidateEverything (auch neue Läden)
```

Rümpfe wie im Bestand mit `body as never` (der Commit-Rumpf ist im Vertrag locker). Fehler über
`unwrap`/`toApiError` (`ApiError.code` = `DICTATION_*`). Ein Netzfehler (kein `ApiError`) heisst
«Kein Empfang».

### 5.2 Gerätespeicher (`lib/dictation-drafts.ts`, F1)

Eigene IndexedDB **`planner-dictation`**, Version 1, Store `records`, `keyPath: 'key'`, genau ein
Datensatz mit `key: 'open'` (höchstens eine offene Prüfliste). `planner-offline` bleibt
unangetastet.

```ts
export type DictationSectionState = 'DRAFT' | 'PARSING' | 'REVIEW'
export interface DictationSection {
  sectionId: string
  text: string
  parseId: string | null // gesetzt ab PARSING
  dictatedAt: string | null // Gerätezeit beim Absenden, nach der Antwort der wirksame Wert
  state: DictationSectionState
  lastError: { code: string | null; message: string } | null
}
export interface DictationCard extends DictationReviewCard, DictationKindHistory {
  sectionId: string
  lastError: { message: string; path: string | null } | null
}
export interface DictationRecord {
  key: 'open'
  version: 1
  dictationId: string // für commit
  workspaceId: string // nur im selben Mandanten zeigen, sonst ignorieren (nicht löschen)
  sections: DictationSection[]
  cards: DictationCard[]
  committed: Record<string, { kind: DictationEntityKind; id: string }> // entryId → angelegt
  // an commit gesendet, Antwort noch nicht da (Review 02.12.2026); älterer Datensatz → []
  pendingCommit: string[]
  discardedAt: string | null // «Verwerfen» mit 10 s Rückgängig
  updatedAt: string
}
export interface DraftBackend {
  get(): Promise<unknown>
  put(record: DictationRecord): Promise<void>
  remove(): Promise<void>
}
export function indexedDbBackend(open?: () => Promise<IDBDatabase | null>): DraftBackend
// jeder Zugriff in try/catch; eine verlorene Verbindung (iOS nach langem Hintergrund, onclose,
// onversionchange) wird einmal neu geöffnet; scheitert auch das → Speicher für die Sitzung
export function memoryBackend(): DraftBackend
export function createDictationStore(backend?: DraftBackend): {
  load(workspaceId: string): Promise<DictationRecord | null> // ungültig/fremd → null
  save(record: DictationRecord): Promise<void>
  remove(): Promise<void>
}
export function requestPersistentStorage(): Promise<void> // navigator.storage.persist(), still
```

Gespeichert wird bei jeder Texteingabe (verzögert 500 ms), sofort bei jeder Kartenänderung, bei
`visibilitychange` (verborgen) und `pagehide`. Beim Laden prüft ein lokales zod-Schema die Form
(`dictationDraftSchema`, `dictationModelEntrySchema` aus shared); Kaputtes → `null`. Ein Datensatz
mit `discardedAt` älter als 10 s wird beim Laden gelöscht.

### 5.3 Reine Prüflisten-Logik (`lib/dictation-review.ts`, F1)

```ts
export function cardsFromParse(
  section: DictationSection,
  response: DictationParseResponse,
): DictationCard[]
// checked = initialChecked(draft), duplicateAck null, lostCheck false, previousDrafts {}
export function checkedCount(cards: readonly DictationCard[]): number // ohne CHANGE_NOTICE
export function isRed(draft: DictationDraft): boolean // INVALID oder PAST
export function sendableCards(cards: readonly DictationCard[]): DictationCard[] // angehakt, nicht rot
export function commitRequestOf(
  record: DictationRecord,
  cards: readonly DictationCard[],
): DictationCommitRequest
export function duplicatesRequestOf(
  cards: readonly DictationCard[],
): DictationDuplicatesRequest | null
export function applyDuplicatesResponse(
  record: DictationRecord,
  response: DictationDuplicatesResponse,
  ctx: Omit<DictationRecheckContext, 'duplicateCheck'>,
): DictationRecord // recheckDraft + reconcileReview
export function applyCommitResults(
  record: DictationRecord,
  results: DictationCommitResultDto[],
): { record: DictationRecord; created: number; relisted: number; failed: number }
// CREATED/RELISTED: Karte weg, committed[entryId] = { kind, id }; FAILED: lastError
export function shouldCloseRecord(record: DictationRecord): boolean
// keine angehakte Karte mehr und keine Karte mit lostCheck (Karten ohne Haken und Hinweise fallen weg)
export function firstAttentionCard(cards: readonly DictationCard[]): string | null
// erste Karte mit lastError, lostCheck oder (angehakt und rot), in Listenreihenfolge
export function commitNotice(created: number, relisted: number): string
// «4 angelegt, davon 1 wieder auf der Liste» bzw. «1 angelegt»
export function dictationErrorMessage(code: string | null, dailyLimit: number): string
export function showUsage(status: DictationStatusDto): boolean // usedToday >= 0.75 · dailyLimit
export function sectionHeading(section: DictationSection, now: Date): string | null
// älter als 24 h: «Diktat von Mo 30.11., ‹morgen› = Di 01.12.», sonst null
```

`frontend/src/lib/quick-capture.ts` (F1): `focusTarget(root: ParentNode): HTMLElement | null`
(findet `textarea` vor `input`) und `isSubmitKey(event: { key: string; shiftKey: boolean; isComposing: boolean }): boolean`
(Eingabetaste ohne Umschalt, nicht während einer Komposition).

### 5.4 `QuickCapture.vue` (F1)

- `type Mode = 'task' | 'item' | 'shipment' | 'dictation'`; `readMode` kennt `'dictation'`. Der
  Reiter **Diktat** ist sichtbar (`dictationTabVisible` in `lib/quick-capture.ts`), wenn
  `status.enabled` **oder** ein offener Datensatz Karten hat (eine offene Prüfliste lässt sich
  ohne Schlüssel noch übernehmen) **oder** ein gespeicherter, noch nicht aufgeteilter Text wartet
  (auch ohne Empfang oder Schlüssel erreichbar); lädt der Stand noch oder scheiterte er, bleibt ein
  zuletzt gewählter Diktat-Reiter stehen. Sonst fällt der Modus auf `task` zurück.
- **Tastatur sofort:** Das Blatt bleibt gerendert und liegt geschlossen ausserhalb des Bildschirms
  (`translate-y-full`, `aria-hidden`, `inert`). Der Tipp auf den runden Knopf setzt im
  Klick-Ereignis selbst `inert = false` und ruft `focusTarget(sheet)?.focus()` **synchron**, erst
  danach `open = true` (sonst öffnet iOS die Tastatur nicht; auf dem iPhone zu prüfen).
  `focusField` benutzt `focusTarget`.
- Im Modus `dictation` zeigt das Blatt `DictationCapture` (Textfeld) bzw. `DictationReview`
  (Prüfliste), je nach Datensatz. Beim Öffnen: `PARSING`-Abschnitte mit derselben `parseId` neu
  abholen, aber nur solche ohne Fehler (`refetchOnReopen`; nach einem Netzfehler fragt erst
  «Nochmals versuchen», Entscheid 5); `REVIEW` → `duplicates` + `recheckDraft`/`reconcileReview`
  für alle Karten (ausser Karten in `pendingCommit`).
- Am runden Knopf ein Punkt, solange ein Datensatz mit Karten besteht (`aria-label`
  «Schnell erfassen, Diktat bereit zur Prüfung»).
- Ein Wisch nach unten oder ein Tipp daneben schliesst nur das Blatt.

### 5.5 Diktat-Bausteine (F1)

`frontend/src/components/dictation/`:

- **`DictationCapture.vue`:** `<textarea enterkeyhint="send">`, mehrzeilig, gross; Zähler ab
  3'500 Zeichen; über 4'000 ist «Aufteilen» gesperrt mit «Bitte in zwei Diktate aufteilen».
  «Aufteilen» über `visualViewport` (Composable `useKeyboardInset` in derselben Datei oder in
  `composables/useKeyboardInset.ts`) oberhalb der Tastatur; Eingabetaste (`isSubmitKey`) löst es
  aus. Gesperrt, solange es läuft. «Heute N von M» klein darunter, wenn `showUsage`. Warten:
  «Wird aufgeteilt …» mit «Abbrechen» (beendet nur das Warten; Abschnitt bleibt `PARSING`).
  Fehler: Meldung aus `dictationErrorMessage`, darunter je nach Code «Nochmals versuchen»
  (Netzfehler, `UNAVAILABLE`, `TIMEOUT`, `UNPARSABLE`), «Nochmals aufteilen» (`RESULT_EXPIRED`),
  kein Knopf (`BUDGET_EXHAUSTED`, `DAILY_LIMIT`, `MISCONFIGURED`, `DISABLED`). Nach einem
  **Netzfehler** (kein `ApiError`) oder einem 5xx ohne `DICTATION_*`-Code (etwa ein Proxy) ist
  ungewiss, ob der Server rechnet bzw. schon gerechnet hat: Der Abschnitt bleibt `PARSING` mit
  derselben `parseId` und demselben `dictatedAt` und zeigt die Meldung; «Nochmals versuchen» fragt
  **dieselbe** `parseId` nach (ein schon bezahltes Ergebnis kommt ohne neue Kosten und Zählung;
  kam die Anfrage nie an, rechnet der Server jetzt). Nur ein vom Server gemeldeter `DICTATION_*`-
  Fehler gibt die `parseId` frei; dann erzeugt der Knopf eine neue (Review 02.12.2026). Jedes
  Aufteilen eines Abschnitts behält dessen ersten Zeitpunkt (`dictatedAt`), auch «Neu aufteilen».
  Die drei Mutationen laufen mit `networkMode: 'always'` (sonst hielte TanStack Query sie nach
  einem `offline`-Ereignis still an). Kein Ersatzweg von Hand.
- **`DictationReview.vue`:** Kopf mit «Verwerfen» (weit weg von «Übernehmen»; danach 10 s
  «Rückgängig» über `showNotice`). Karten nach Abschnitt gruppiert; `sectionHeading` über einem
  Abschnitt, der älter als 24 h ist; pro Abschnitt «Neu aufteilen» mit Rückfrage «Deine geprüften
  Karten aus diesem Diktat gehen verloren» (der Text wird bearbeitbar, neue `parseId`, nur dessen
  Karten werden ersetzt). Darunter «+ Noch etwas diktieren» (neuer Abschnitt `DRAFT`). Unten über
  die volle Breite, mit `safe-area-inset-bottom`, «N übernehmen» bzw. gesperrt «Nichts
  ausgewählt». Nur Hinweiskarten → gesperrt. Ablauf beim Übernehmen:
  1. Karten aus `pendingCommit` (gesendet, Antwort verloren), die noch angehakt sind, zuerst
     nochmals an `commit` (der Server liefert für gespeicherte dasselbe Ergebnis); abgehakte fallen
     aus `pendingCommit`. Die Neuprüfung übergeht Karten in `pendingCommit` (sonst wären sie
     Duplikat ihrer selbst). Vor jedem Paket kommen seine Karten in `pendingCommit`, die Antwort
     nimmt sie heraus, eine 4xx-Antwort ebenfalls (Review 02.12.2026). Dann
     `lostCheck` aller Karten zurücksetzen; `duplicates` für alle übernehmbaren Karten (in
     Paketen zu 60); Netzfehler → Abbruch mit «Kein Empfang. Deine Prüfliste bleibt gespeichert.»;
  2. `applyDuplicatesResponse`; Karten, die den Haken verlieren, werden nicht gesendet;
  3. `sendableCards` in Paketen zu höchstens 100 Karten und rund 90 kB (`commitBatches`, unter
     der JSON-Grenze des Servers) an `commit`; `applyCommitResults`; Datensatz speichern.
     «Verwerfen» ist während des Übernehmens gesperrt;
  4. `showNotice(commitNotice(…))` ohne Aktion;
  5. `shouldCloseRecord` → Datensatz löschen und Blatt schliessen; sonst zur
     `firstAttentionCard` scrollen und sie öffnen. Angehakte rote Karten zeigen den Grund rot.
- **`DictationDraftCard.vue`:** Zeile 1: Art als Symbol (Tipp → `DictationKindPicker`) bzw. rot
  «Art wählen», Titel; Zeile 2: Marken im Stil von `ShorthandPreview` (Datum über
  `formatDictationDay`, Uhrzeit, Ort, Menge, Laden mit «· neuer Laden», Tag); gelb mit «?» und
  Wort, rot mit «!» und Wort (nie nur Farbe), Tipp zeigt `DICTATION_FLAG_TEXTS` + `detail`. Haken
  rechts, Trefferfläche mindestens 44 px; Anhaken einer Karte mit Marke setzt `duplicateAck =
ackOf(draft)` und `lostCheck = false`. Graue Hinweiszeile «Mögliches Duplikat von: {label}» bzw.
  «zweimal genannt», Tipp → `DictationDuplicatePreview` bzw. Sprung zur ersten Karte. Hinweise
  (`DICTATION_HINT_TEXTS`), «kommt wieder auf die Liste» bei `relist`, «legt Abhol-Aufgabe an» bzw.
  «legt Abgabe-Aufgabe an» bei `planTask`. Satzteil und Gründe eingeklappt («‹… bis Freitag die
  Steuererklärung abschicken›»). Letzter Fehler rot.
- **Hinweiskarte** (`CHANGE_NOTICE`, in `DictationDraftCard.vue` als eigene Darstellung): kein
  Haken; Text «Bestehende Einträge lassen sich per Diktat nicht verschieben oder ändern», darunter
  Titel und Satzteil; nur «Ausblenden» (×, entfernt die Karte). Nie gesendet.
- **`DictationCardEditor.vue`:** Tipp auf die Karte: die Hauptfelder der Art inline (Titel, Daten,
  Uhrzeiten, Ort, Menge, Laden, Sendungsart), Satzteil sichtbar; jede Änderung über
  `applyDraftEdit`. «Details …» öffnet den Dialog der Art im Entwurfsmodus (5.7); bei `UNTYPED`
  erst nach Wahl der Art.
- **`DictationKindPicker.vue`:** Aufgabe, Termin, Besorgen, Sendung → `switchCardKind`.
- **`DictationDuplicatePreview.vue`:** kleine Ansicht des bestehenden Eintrags über `useTask`,
  `useEvent` (nimmt auch Instanzschlüssel), `useProcurementItem`, `useShipment`, ohne die
  Prüfliste zu verlassen.

Stapelung: Die Dialoge aus 5.7 rendert `DictationReview` selbst (lokale Instanzen, nicht über
`ProcurementDialogHost`), im DOM nach dem Blatt, damit sie darüber liegen.

### 5.6 Einstellungen (F1)

`views/SettingsView.vue`: neuer Abschnitt «Diktat» nach «Benachrichtigungen»:
«Aktiv · Sonnet 5.5 · heute 3 von 50» (`DICTATION_MODEL_LABELS`) bzw. «Nicht eingerichtet: kein
Schlüssel hinterlegt». Nur Anzeige.

### 5.7 Details-Dialoge im Entwurfsmodus (F2)

P0 legt in allen vier Dialogen nur die Schnittstelle an (Prop und Emit, ohne Wirkung); F2 baut
sie aus.

| Dialog                                      | Prop                                              | Emit                              |
| ------------------------------------------- | ------------------------------------------------- | --------------------------------- |
| `components/task/TaskDialog.vue`            | `dictationDraft?: DictationTaskDraft \| null`     | `adopt: [DictationTaskDraft]`     |
| `components/event/EventDialog.vue`          | `dictationDraft?: DictationEventDraft \| null`    | `adopt: [DictationEventDraft]`    |
| `components/procurement/ItemDialog.vue`     | `dictationDraft?: DictationItemDraft \| null`     | `adopt: [DictationItemDraft]`     |
| `components/procurement/ShipmentDialog.vue` | `dictationDraft?: DictationShipmentDraft \| null` | `adopt: [DictationShipmentDraft]` |

Im Entwurfsmodus (Prop gesetzt):

- Formular aus dem Entwurf, Knopf «In Prüfliste übernehmen» statt Speichern; er gibt den
  geänderten Entwurf mit `adopt` zurück und schliesst. **Keine API-Aufrufe.** Die Rückgabe läuft
  in der Karte über `applyDraftEdit` (Marken an geänderten Feldern fallen, Ungültiges wird neu
  markiert).
- Ausgeblendet, weil der Entwurf sie nicht trägt: Vorlagen, Wiederholung bzw. «X nach Erledigung»,
  Erinnerungen, Status, Löschen, Laden eines Gangs (Aufgabe); Reisezeiten, Abwesenheit (Termin);
  Preis und Link (Artikel); verknüpfte Artikel, Bestellnummer, Transportdienst (Sendung).
- **Termin:** leeres Ende bleibt leer (kein «+ 60 Minuten», Befund B-3); Ende ≤ Beginn ohne
  ganztägig heisst Folgetag (Hinweis «endet am Folgetag» im Dialog, `endDate = date + 1` in der
  Rückgabe). «Belegt keine Zeit» ↔ `busy`.
- **Tags** (`components/TagPicker.vue`): Prop `allowCreate` (Vorgabe `true`); im Entwurfsmodus
  `false`, also kein «+ Neuer Tag» (sonst entstünde ein Tag per API, auch wenn die Karte verworfen
  wird).
- **Läden** (`components/procurement/ShopSelect.vue`): neues Prop `draftMode?: boolean`; dort legt
  «+ Neuer Laden …» nichts an, sondern liefert den Wert `new:<Name>`, angezeigt als
  «<Name> · neuer Laden». Umwandlung über `shopRefToSelectValue` / `selectValueToShopRef`.
- Reine Abbildungen in `frontend/src/lib/dictation-forms.ts` (F2, + Spec):
  `taskDraftToForm`/`taskFormToDraft`, `eventDraftToForm`/`eventFormToDraft`,
  `itemDraftToForm`/`itemFormToDraft`, `shipmentDraftToForm`/`shipmentFormToDraft`,
  `shopRefToSelectValue`/`selectValueToShopRef`. Die `…ToDraft`-Funktionen bekommen den
  bisherigen Entwurf und übernehmen `fragment`, `flags`, `hints`, `duplicate` unverändert (die
  Karte rechnet sie über `applyDraftEdit` neu).

---

## 6. Ablauf im Überblick (wer ruft wen)

```
Gerät: Text → IndexedDB (DRAFT) → POST parse {parseId, text, dictatedAt} (PARSING)
Server: Lock + Limit + PENDING → Claude (ohne DB) → buildParsedCards (+ Kandidaten) → OK + Ergebnis
Gerät: Karten (REVIEW) → Bearbeiten, Art wechseln, Haken → [Wiederöffnen: duplicates + recheck]
Übernehmen: duplicates → recheck/reconcile → commit (pro Eintrag eigene Transaktion, idempotent)
         → gespeicherte Karten weg, gescheiterte rot, Datensatz weg, wenn nichts Angehaktes übrig
```

---

## 7. Testplan

Alle Fixtures sind **erfundene** Diktate. Kein Test ruft je die echte API. «heute» ist in allen
Tests fest Mi 2026-12-02 (bzw. ein fester Zeitpunkt über den Clock-Provider).

### 7.1 Shared (Vitest, S1; `fold`/`limits` P0)

- `text/fold.test.ts` (P0): `foldGerman`, `normalizeWord` wie bisher, `replaceEszett` (beide
  Formen), Quelle ohne das Zeichen.
- `dictation/limits.test.ts` (P0): `isOverDailyLimit` (49/50 nein, 50/50 ja, Limit 0);
  `effectiveDictatedAt` (6 min Zukunft → now, 8 Tage zurück → now, 1 h zurück → Gerätezeit).
- `dictation/dates.test.ts`: jede Zeile der Tabellen in 3.4.3, insbesondere: gleicher Wochentag
  (Mi → Mi 09.12. gelb), «nächsten Freitag» (Fr 11.12. gelb) / «diesen Freitag» (Fr 04.12.),
  «nächsten Dienstag» (Di 08.12. ohne Marke), «am Wochenende» (Sa 05.–So 06.12.), «übernächste
  Woche» (Mo 14.–So 20.12.), «Anfang nächster Woche» (Mo 07.12.), «Ende Woche» (Fr 04.12.),
  «Ende nächster Woche» (Fr 11.12.), «in zwei Wochen» (Mi 16.12.), «Ende Monat» (Do 31.12.),
  Datum ohne Jahr immer ohne Marke (28.11. → So 28.11.2027; 15.01. → Fr 15.01.2027; 01.10. → Fr
  01.10.2027; 02.12. → heute), 29.02., `DAY_ONLY` «am 12.» → Sa 12.12., **Befund (b)**
  (`DAY_ONLY` mit Wert 2027-01-15 → 2027-01-15 gelb), «gestern» → PAST, `ABSOLUTE` in der
  Vergangenheit → PAST, abweichendes KI-Datum → gerechnetes Datum gelb, 31.11. → leer und rot;
  Uhrzeiten «um 19 Uhr», «um 7 am Morgen» (EXACT 07:00, ohne Marke), «um halb drei» (14:30),
  «Viertel vor acht» (07:45 gelb), «um acht» (gelb), «über Mittag» (12:00 ohne Marke),
  «heute Abend» (18:00 gelb), Endzeit «von 22 bis 1 Uhr» (01:00 Folgetag gelb), «ab 20 Uhr bis elf»
  (23:00).
- `dictation/draft-from-model.test.ts` mit **von Hand geschriebenen Modelleinträgen zu allen
  Beispielen des Entwurfs** (`__fixtures__/entwurf.ts`) und **echten Antworten der Messreihe**
  (`__fixtures__/messreihe.ts`, kopiert aus `run-2026-12-02T155610Z.json`, Kontext aus B-6):
  Gemischt unterwegs; Dauer gesagt (10:00–11:00); Laden nur für einen Teil; Korrektur im Satz;
  «Termin» täuscht; Füllwörter; Aufgabe mit Uhrzeit (am 03.12., «um 07:00», `TASK_TIME`); gleicher
  Wochentag; Zeitraum und Geburtstag (ganztägig 23.–27.12., `busy: false`); relative Fristen
  (`URGENT`); unklar → `UNTYPED` «Art wählen»; Wiederholung (`RECURRENCE`); Erkennungsfehler
  (`RECOGNITION_FIX`); Termin ohne Ende → leer und `END_MISSING`; mit «eine Stunde» → Ende gesetzt;
  ganztägig ohne Ende gültig; Ende vor Beginn am selben Tag (mit gesagtem `endDate`) →
  `END_BEFORE_START`; Termin über Mitternacht; alle vier Sendungsarten samt Richtungsregeln und
  `planTask`; mehrdeutiger und neuer Laden (auch als Händler und Abholort); unbekannter Tag fällt
  weg; Eszett → «ss» in Titel, Beschreibung, Notiz, Ort, Menge, Satzteil, neuem Laden; Satzteil auf
  60 Zeichen; mehr als 30 Einträge → 30 Karten und `truncated`; **Befund (a)**: `date` auf einer
  Aufgabe → `fromDate`/`dueDate`, `dueDate` auf einem Termin → `date`, `dueDate` auf Besorgen →
  `neededBy`, `date` auf einer Sendung → Zielfeld; **Befund (c)**: Datum ohne Wert bleibt leer
  ohne Marke.
- **Hinweiskarten:** `CHANGE` → `CHANGE_NOTICE` nur mit Titel und Satzteil, auch wenn die KI Datum,
  Laden oder Tags füllt; `initialChecked` false; `markRepeats` übergeht sie; `probeOf` null;
  `convertDraft`/`switchCardKind` lassen sie unverändert; ein Diktat nur aus Änderungswünschen
  (Messreihe d31) → nur Hinweiskarten; gemischt (d32) → neue Einträge plus Hinweiskarte, kein
  zusätzlicher Eintrag aus dem Änderungswunsch.
- `dictation/duplicates.test.ts`: `duplicateKey` (Gross/Klein, Rand- und Mehrfach-Leerzeichen,
  Satzzeichen «Zalando-Paket» = «zalando paket», Umlaute «Rüebli» = «Ruebli»); `trackingKey`
  («99 00 1234 5678» = «99.00.1234.5678», leer trifft nie). Pro Art Treffer und Nicht-Treffer:
  Aufgabe gleicher Titel → `EXISTING`, nicht angehakt; Termin gleicher Titel, gleicher Tag, andere
  Uhrzeit → `EXISTING`; anderer Tag → nichts; mehrtägiger Termin trifft jeden seiner Tage; Besorgen
  offen → `EXISTING`; nur besorgt → `relist`, angehakt, ohne Marke; beides → `EXISTING`; Sendung
  gleiche Nummer, anderer Titel → `EXISTING` `TRACKING` mit «(gleiche Sendungsnummer)»; gleicher
  Titel ohne Nummer → `TITLE`; mehrere Treffer → jüngster. Ähnliches nicht («Steuern erledigen» /
  «Steuererklärung abschicken», «Zahnarztkontrolle» / «Zahnarzt»). Zweimal im selben Diktat
  («Milch … und Milch»): erste angehakt, zweite `IN_DICTATION` mit `firstEntryId`, nicht angehakt,
  auch über einen angehängten Abschnitt hinweg; Laden zählt nicht; zwei Termine gleichen Titels an
  verschiedenen Tagen sind keine Wiederholung. `duplicateLabel` für alle vier Arten, Jahr bei
  anderem Jahr, `eventCandidateDays` ohne Reisezeit (Termin 23:30 Zürich gehört zum Zürcher Tag).
- `dictation/recheck.test.ts`: Vergangenheit beim Wiederöffnen; PAST verschwindet nach Korrektur;
  gelöschter Laden → `SHOP_DELETED`; `newShop` → `MATCH`; neues Duplikat entfernt den Haken
  (`lostCheck`), bestätigtes (`duplicateAck`) bleibt angehakt, Duplikat zu einem **anderen**
  bestehenden Eintrag fragt neu; nach Titeländerung fällt die Marke weg (Haken bleibt); nach
  Art-Wechsel wird neu bewertet; bestätigtes `IN_DICTATION` bleibt angehakt, wenn die erste Karte
  gespeichert ist und die Neuprüfung deren Eintrag als `EXISTING` meldet; `applyDraftEdit` entfernt
  Marken nur am geänderten Feld; `validateDraft` für jeden `INVALID`-Code.
- `dictation/convert.test.ts`: alle Paare aus 3.4.6 samt Rückweg (`switchCardKind` stellt den
  vorherigen Stand her, auch mit Bearbeitungen), `UNTYPED` → jede Art aus dem Modelleintrag,
  `setShipmentType` verschiebt das Datum.
- `dictation/requests.test.ts`: Frist als `startOfLocalDay` (nicht exklusiv); `onDate` → beide
  Felder gleich; ohne Laden fehlt `shops`; `newShop`-Platzhalter in `shops`, `shopId`,
  `pickupShopId`; Zeitumstellung (So 28.03.2027, 02:30 → 03:30 über `resolveWallClock`); Herbst
  (So 31.10.2027, 02:30 → erstes Vorkommen); `READY` setzt `readyAt = dictatedAt`; rote Karten und
  `AMBIGUOUS` → `ok: false` mit Pfad; der Request enthält nie `afterCompletion`, `recurrence`,
  `pendingConfirmationId`, `parentTaskId`, `items`.

### 7.2 Abnahme P0 (einmalig, keine Datei)

- Vor dem Verschieben (B-5): `JSON.stringify(dictationJsonSchema())` als SHA-256 notieren; danach
  muss er gleich sein. P0 schreibt den Wert als Konstante in `dictation-model-schema.spec.ts`
  (neuer Test «Schema an die KI ist bytegleich zur Messreihe»).
- `pnpm api:generate` zweimal, die Ausgabe ist gleich; `pnpm typecheck`, `pnpm test`, `pnpm lint`
  grün; Migration auf der Dev-DB; `schema:log` für die neuen Tabellen leer; `node -e
"require('@anthropic-ai/sdk')"` im Ordner `backend` und `pnpm --filter @planner/backend build`
  gelingen.

### 7.3 Backend Unit (Vitest, B1/B2)

- `dictation-network-guard.spec.ts` (B1): `process.env.ANTHROPIC_API_KEY === ''` und
  `ANTHROPIC_BASE_URL === 'http://127.0.0.1:9'`; nach `loadDotEnv()` ist der Schlüssel immer noch
  leer (die `.env` überschreibt nichts); `loadConfig` mit diesem `process.env` → `enabled: false`;
  `createDictationModelClient` mit Testkonfiguration und Schlüssel, **ohne** Override:
  `createMessage` wirft `DictationNetworkBlockedError`, ein Spion auf `globalThis.fetch` wird nie
  gerufen; mit Override geht der Aufruf an `https://api.anthropic.com/v1/messages` (nicht an
  `ANTHROPIC_BASE_URL`) mit `x-api-key`, ohne `Authorization`. Der Test gibt nie Werte aus der
  Umgebung aus.
- `dictation-model-client.spec.ts` (B1): der **echte** SDK-Client mit falschem `fetch`
  (`backend/test/fake-anthropic.ts`) und HTTP-Fixtures: `thinking`-Block zuerst, `refusal` mit
  `stop_details`, `max_tokens` mit abgeschnittenem JSON, kein Textblock, ungültiges JSON,
  schemafremde Antwort, 402 `billing_error`, 429 mit `enforced_spend_limit_reached`, gewöhnliche
  429 (einmal wiederholt, dann `NOT_SENT`), 529 (wiederholt, zweiter Versuch gelingt), 500,
  Verbindungsfehler `ECONNREFUSED`, Timeout (`timeoutMs: 50`, nie wiederholt, `TIMEOUT`), 401,
  404, 400. Uhr über den Clock-Provider (`sleep` sofort). Request-Body für **jedes** Modell aus
  `DICTATION_MODELS`; er enthält keinen Titel bestehender Einträge (Kandidaten-Fixture, deren
  Titel im Body gesucht werden).
- `dictation-model-errors.spec.ts` (B1): jede Zeile der Tabelle in 4.5; nie Abbildung nach
  Meldungstext.
- `dictation-runs.service.spec.ts` (B1): Zählregel als reine Hilfsfunktion
  (`countsTowardLimit(outcome)`), Tagesgrenze Zürich (`startOfLocalDay`).
- `dictation-model-schema.spec.ts` (bestehend, P0 ergänzt den Bytegleich-Test): JSON-Schema ohne
  `anyOf`/`oneOf`, Datumsobjekt nur einmal.
- `dictation-commit.service.spec.ts` (B2): `commitErrorOf` für jede Zeile der Tabelle in 4.8.

### 7.4 API (Testcontainers, Paket T)

Dateien `backend/test/dictation.api-spec.ts` (parse, status, Aufräumen, Limit),
`backend/test/dictation-duplicates.api-spec.ts`, `backend/test/dictation-commit.api-spec.ts`. Vor
`startApiHarness()` Schlüssel und falscher `fetch` setzen (2.3). Die DB-Isolation beweist
`harness.ts`.

- **commit:** Eintrag für Eintrag (ein ungültiger und ein fachlich scheiternder Eintrag werden
  `FAILED`, die übrigen gespeichert; die Transaktion des gescheiterten rollt auch seinen neuen
  Laden zurück); `commit` zweimal mit denselben `entryId`s legt nichts doppelt an, auch nach
  Bearbeiten der Karte (gleiche Antwort); dieselbe `entryId` gleichzeitig zweimal
  (`Promise.all`) → ein Eintrag; fremder Mandant (`entryId` aus Mandant A in Mandant B) →
  `FAILED` ohne Angaben; besorgter Artikel → `RELISTED`; zwei Karten mit demselben neuen Laden →
  ein Laden; Namenskonflikt beim Anlegen eines Ladens (Laden gleichen Namens wird zwischen
  Vorprüfung und Anlegen angelegt, simuliert über einen zweiten parallelen `commit`) → einmal
  wiederholt, kein Fehler; Sendung `READY` mit `planTask` legt die Gang-Aufgabe an und setzt
  `readyAt` auf `dictatedAt`; gelöschter Laden → `FAILED SHOP_DELETED` mit Pfad; angehakte
  Duplikat-Karte legt den Eintrag ein zweites Mal an und lehnt nichts ab; `CHANGE_NOTICE`- und
  `UNTYPED`-Entwurf → `FAILED INVALID`, nichts angelegt; VIEWER → 403; ohne Schlüssel → 200;
  Termin mit Uhrzeit am Tag der Zeitumstellung; Aufgabenfrist kommt als exklusive Grenze des
  richtigen Tages zurück.
- **parse:** zweimal mit derselben `parseId` → Claude einmal, Zählung einmal; Ergebnis nach
  24 Stunden (`created_at`/`expires_at` per SQL zurückgesetzt) → 410; abgestürzte `PENDING`-Zeile
  (älter als 5 min) → 410, jüngere → 409; zweiter gleichzeitiger `parse` mit anderer `parseId` →
  409 `DICTATION_BUSY`; Wiederholung nach `TIMEOUT` mit derselben `parseId` → wieder 504 ohne
  Aufruf; Aufräumauftrag (`purgeExpired` direkt) löscht abgelaufene Zeilen, `dictation_runs`
  bleibt; fremder Mandant liest kein Ergebnis (410); der Diktattext (länger als 60 Zeichen, mit
  eindeutiger Wendung) steht in keiner Tabelle (`row_to_json(t)::text` dieser drei Tabellen), kein
  gespeichertes `fragment` ist länger als 60 Zeichen; Limitzählung (`NOT_SENT` und `ERROR` zählen
  nicht, `PENDING` und `TIMEOUT` zählen; bei 50 Zeilen → 429 ohne neue Zeile; Vorgabe 50);
  `DICTATION_DAILY_LIMIT` mit kleinem Limit über `DICTATION_DAILY_LIMIT=2` in einer eigenen
  Datei oder per direkt eingefügten Zeilen; VIEWER → 403; ohne Schlüssel → 503
  `DICTATION_DISABLED`; Hinweiskarten aus `CHANGE`-Einträgen kommen als `CHANGE_NOTICE` und
  werden gespeichert; der Request-Body an den falschen `fetch` enthält keinen Titel bestehender
  Einträge; Fehlercodes 402/503/504/500/422 aus den Fixtures kommen als `code` an.
- **Duplikat-Kandidaten:** offene Aufgabe trifft, erledigte, abgebrochene und im Papierkorb nicht;
  nicht gelöschter Termin am gleichen Zürcher Tag trifft (auch einer um 23:30 Ortszeit, der in UTC
  schon am Folgetag liegt), gelöschter nicht, Serieninstanz trifft; offener Artikel trifft,
  besorgter ergibt `relist`, einer in offener Rücksendung keines von beiden; offene Sendung trifft
  über Nummer und über Titel, erledigte und gelöschte nicht; fremder Mandant liefert keine
  Kandidaten. `parse` liefert die Marke samt `label` und speichert sie im Ergebnis.
  `duplicates` liefert dasselbe wie `parse`, zählt nicht zum Tageslimit, geht ohne Schlüssel,
  VIEWER → 403, mehr als 60 Einträge → 400, `kind: 'CHANGE_NOTICE'` → 400.
- **Status:** `enabled`, `model`, `usedToday`, `dailyLimit`; ohne Schlüssel `enabled: false`.

### 7.5 Frontend (Vitest, F1/F2)

- `lib/dictation-drafts.spec.ts` (F1): Sicherung im Zustand `DRAFT` (Text überlebt «Neuladen»
  über ein beständiges Test-Backend); Kartenänderungen, Haken und `duplicateAck` überleben ein
  Neuladen; fremder Mandant → `null`, nicht gelöscht; kaputter Datensatz → `null`; Fallback ohne
  IndexedDB (`indexedDB` undefiniert → Speicher); `discardedAt` älter als 10 s → gelöscht.
- `lib/dictation-review.spec.ts` (F1): gespeicherte Karten verschwinden, gescheiterte bleiben mit
  Grund; Datensatz erst weg, wenn nichts Angehaktes übrig ist; rote Karten werden nicht gesendet;
  0 angehakt (und nur Hinweiskarten) → `checkedCount` 0; Sprung zur ersten roten Karte bzw. zur
  ersten Karte mit verlorenem Haken; Duplikat-Karte startet ohne Haken; Anhaken setzt
  `duplicateAck`; ein neues Duplikat vor `commit` entfernt den Haken, die Karte wird nicht gesendet,
  die Prüfliste bleibt offen, auch wenn alle übrigen gespeichert sind; Hinweiskarten werden nie
  gesendet und fallen beim Schliessen weg; `commitNotice`; `dictationErrorMessage` für jeden Code;
  `showUsage` ab drei Vierteln; `sectionHeading` ab 24 h.
- `lib/quick-capture.spec.ts` (F1): `focusTarget` findet `textarea` (Fake-`ParentNode`);
  `isSubmitKey` (Enter ja, Shift+Enter nein, Komposition nein).
- `lib/dictation-forms.spec.ts` (F2): Hin- und Rückweg je Art ohne Verlust; leeres Ende bleibt
  leer; Ende vor Beginn → Folgetag; `new:`-Werte ↔ `NEW`-Bezug; `fragment`, `flags`, `hints`,
  `duplicate` bleiben.

Was auf dem iPhone zu prüfen ist (Tastatur, `enterkeyhint`, Sperren während des Wartens,
Bedienung mit einer Hand), prüft die Leitung bzw. Luca; es ist kein Teil der Pakete.

---

## 8. Arbeitsteilung

### 8.1 Reihenfolge

1. **P0 Fundament** (allein, zuerst; danach eingefroren). P0 endet mit den Abnahmen aus 7.2.
2. Parallel: **S1, B1, B2, F1, F2** (keine gemeinsame Datei).
3. **T** (API-Tests, Gesamtlauf, Verdrahtung nach dem Zusammenführen).

Erzeugte Typen (`frontend/src/api/schema.d.ts`, `backend/openapi.json`) stehen in `.gitignore`.
Jedes Paket führt nach dem Übernehmen von P0 selbst `pnpm api:generate` aus (Dev-Postgres auf
5433 muss laufen; der Emitter liest die `.env`, ruft aber nie Claude). Da P0 alle Controller
fertig liefert, ändert sich der Vertrag danach nicht mehr. Nach Änderungen in `/shared`:
`pnpm --filter @planner/shared build`.

**Fachlich grün** werden B1, B2 und F1 erst, wenn S1 gelandet ist (sie rufen dessen Funktionen).
Ihre eigenen Specs prüfen deshalb nur, was ohne S1 geht (Client, Fehler, Limit, Speicher,
Prüflisten-Logik mit von Hand gebauten Entwürfen); was S1 braucht, deckt T in den API-Tests ab.

### 8.2 Pakete und Dateibesitz

Jede Datei steht bei **genau einem** Besitzer. «Stub P0» heisst: P0 legt die Datei mit den
Signaturen an, danach ändert sie nur der genannte Besitzer.

| Paket                         | Besitzt (nur dieses Paket ändert)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **P0 Fundament**              | **shared:** `src/text/fold.ts` (+ `fold.test.ts`), `src/procurement/shorthand.ts`, `src/dictation/model-entry.ts`, `src/dictation/limits.ts` (+ `limits.test.ts`), `src/contracts/dictation.ts`, `src/contracts/errors.ts`, `src/index.ts`. **backend:** `src/database/migrations/1788590000000-Dictation.ts`, `src/dictation/dictation-run.entity.ts`, `dictation-result.entity.ts`, `dictation-entry.entity.ts`, `dictation.module.ts`, `dictation.controller.ts`, `dictation-http-errors.ts`, `dictation-clock.ts`, `dictation-model-schema.ts` (+ `.spec.ts`, Bytegleich-Test); `src/database/data-source.ts`; `src/app.module.ts`; `src/config/env.ts` (+ `env.spec.ts`), `src/main.ts`; `src/jobs/jobs.service.ts`, `src/jobs/jobs.module.ts`; `src/procurement/procurement.module.ts` (Exporte); `src/calendar/calendar.service.ts` (`eventsBetween`); `vitest.config.mts`, `vitest.api.config.mts`; `.env.example` (Wurzel). **frontend:** `src/api/queries.ts`, `src/api/queryKeys.ts`. |
| **S1 Shared-Logik**           | `shared/src/dictation/format.ts`, `dates.ts`, `duplicates.ts`, `draft-from-model.ts`, `convert.ts`, `recheck.ts`, `requests.ts` (alle Stub P0); `shared/src/dictation/*.test.ts` ausser `limits.test.ts`; `shared/src/dictation/__fixtures__/entwurf.ts`, `messreihe.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **B1 Aufteilen**              | `backend/src/dictation/dictation-model-client.ts` (Stub P0) + `.spec.ts`, `dictation-model-errors.ts` + `.spec.ts`, `dictation-runs.service.ts` (Stub P0) + `.spec.ts`, `dictation-results.service.ts` (Stub P0), `dictation-duplicates.service.ts` (Stub P0), `dictation-parse.service.ts` (Stub P0), `dictation-network-guard.spec.ts`; `backend/test/fake-anthropic.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **B2 Übernehmen**             | `backend/src/dictation/dictation-commit.service.ts` (Stub P0) + `.spec.ts`; `backend/src/procurement/shops.service.ts`, `items.service.ts`, `shipments.service.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **F1 Erfassen und Prüfliste** | `frontend/src/components/layout/QuickCapture.vue`; `frontend/src/components/dictation/DictationCapture.vue`, `DictationReview.vue`, `DictationDraftCard.vue`, `DictationCardEditor.vue`, `DictationKindPicker.vue`, `DictationDuplicatePreview.vue`; `frontend/src/composables/useDictation.ts`, `useKeyboardInset.ts`; `frontend/src/lib/dictation-drafts.ts` + `.spec.ts`, `dictation-review.ts` + `.spec.ts`, `quick-capture.ts` + `.spec.ts`; `frontend/src/views/SettingsView.vue`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **F2 Details-Dialoge**        | `frontend/src/components/task/TaskDialog.vue`, `components/event/EventDialog.vue`, `components/procurement/ItemDialog.vue`, `ShipmentDialog.vue` (je Prop und Emit ab P0), `components/procurement/ShopSelect.vue`; `frontend/src/lib/dictation-forms.ts` + `.spec.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **T Integration**             | `backend/test/dictation.api-spec.ts`, `dictation-duplicates.api-spec.ts`, `dictation-commit.api-spec.ts`; Ergänzungen in `backend/test/fixtures.ts` (falls nötig); nach dem Zusammenführen kleine Verdrahtungskorrekturen in jeder Datei, mit Hinweis an die Leitung.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

Ausnahme zur Regel «P0 legt nur Signaturen an»: In den vier Dialogen schreibt P0 **nur** die
Prop- und Emit-Deklaration aus 5.7 (damit F1 sie benutzen kann und `vue-tsc` grün bleibt); alles
Weitere macht F2.

### 8.3 Hotspots

| Datei                                                                                           | Besitzer          | Regel                                                                           |
| ----------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------- |
| `shared/src/index.ts`, `shared/src/contracts/*`                                                 | P0                | nach P0 eingefroren; Änderungswunsch an die Leitung                             |
| `backend/src/app.module.ts`, `data-source.ts`, `dictation.module.ts`, `dictation.controller.ts` | P0                | Provider und Routen stehen schon drin                                           |
| `frontend/src/api/queries.ts`, `queryKeys.ts`                                                   | P0                | nach P0 eingefroren; ein neu nötiger Hook kommt in eine eigene Datei des Pakets |
| `frontend/src/api/schema.d.ts`, `backend/openapi.json`                                          | niemand (erzeugt) | jedes Paket erzeugt sie selbst                                                  |
| `shops.service.ts`, `items.service.ts`, `shipments.service.ts`                                  | B2                | nur das Herauslösen von `createWithin`, sonst nichts                            |
| `backend/test/fake-anthropic.ts`                                                                | B1                | T importiert nur                                                                |
| `backend/test/harness.ts`                                                                       | niemand           | bleibt unverändert                                                              |
| `.env` (Wurzel)                                                                                 | niemand           | nie ändern, nie lesen, nie ausgeben                                             |

### 8.4 Abhängigkeiten zur Laufzeit

B1 ruft `buildParsedCards`, `probeOf`, `findDuplicate`, `isRelist`, `duplicateLabel`,
`eventCandidateDays`, `isOverDailyLimit`, `effectiveDictatedAt` (S1/P0) und
`CalendarService.eventsBetween` (P0). B2 ruft `draftToCreateRequest` (S1) und die eigenen
`createWithin`. F1 ruft `initialChecked`, `recheckDraft`, `reconcileReview`, `ackOf`,
`applyDraftEdit`, `switchCardKind`, `setShipmentType`, `formatDictationDay`, `probeOf`,
`draftDays` (S1) und die Dialoge aus F2 über die Props aus 5.7. F2 braucht aus /shared nur Typen.

### 8.5 Prüfbefehle (Wurzel `D:\Projects\Planner`)

```
pnpm --filter @planner/shared build
pnpm api:generate            (zweimal, Ausgabe gleich)
pnpm typecheck
pnpm test
pnpm --filter @planner/backend test:api
pnpm lint
npx prettier --check <geänderte Dateien>
cd backend && npx typeorm-ts-node-commonjs schema:log -d src/database/data-source.ts
pnpm --filter @planner/backend db:migrate   (nur P0 bzw. T, Dev-DB auf 5433)
```

Nicht erlaubt: `pnpm eval:dictation` mit `--live`, `DICTATION_EVAL_CONFIRM`, Dev-Server, Browser,
Commits, Probedaten in der Dev-DB, Zugriff auf Postgres 5432.

---

## 9. Entscheide

Wo der Entwurf schweigt, gilt die genannte Vorgabe. Keiner dieser Punkte öffnet einen von Luca
entschiedenen Punkt neu.

1. **Flache Modellform nach /shared** (B-5): Aufzählungen und `dictationModelEntrySchema` wandern
   nach `shared/src/dictation/model-entry.ts`; Wire-Form, JSON-Schema und Prompt bleiben im
   Backend. Das Schema an die KI bleibt bytegleich (Test mit Prüfsumme). Prompt unverändert.
2. **`entryId` erzeugt der Server** beim Aufteilen (`randomUUID`) und speichert sie im Ergebnis;
   das Gerät übernimmt sie unverändert. Grund: `markRepeats` braucht beim Aufteilen schon
   `firstEntryId`. Wiederholtes Abholen derselben `parseId` liefert dieselben IDs.
3. **Neue `parseId` pro Benutzerhandlung** («Aufteilen», «Nochmals versuchen», «Nochmals
   aufteilen», «Neu aufteilen»); dieselbe `parseId` nur beim automatischen Abholen. Ein
   abgeschlossener Lauf ohne Ergebnis antwortet bei derselben `parseId` mit demselben Fehler,
   ohne neuen Aufruf; dafür die Spalte `dictation_runs.error_code`.
4. **Zusätzliche Spalte `dictation_runs.model`** (spätere Kostensumme pro Modell).
5. **Fehlercodes für Absage und Deckel:** `DICTATION_UNPARSABLE` (422) für `refusal` und
   Unbrauchbares, `DICTATION_TOO_LONG` (422) für `max_tokens`; `DICTATION_DISABLED` mit 503.
6. **Verbindungsfehler:** nur eindeutige Fehler vor dem Senden (`ECONNREFUSED`, `ENOTFOUND`,
   `EAI_AGAIN`, `ENETUNREACH`, `EHOSTUNREACH`) gelten als `NOT_SENT`; jeder andere
   Verbindungsabbruch als `TIMEOUT` (zählt, keine Wiederholung). Lieber einmal zu viel gezählt
   als bezahlt und nicht gezählt. 500, 502, 503, 529 und übrige 429 werden einmal nach 2 s
   wiederholt.
7. **`DICTATION_BUSY` gilt für die ganze Installation** (wie Lock und Tageslimit); eine
   `PENDING`-Zeile derselben `parseId` ohne laufendes Versprechen im Prozess, jünger als 5 min →
   409, älter → 410.
8. **Fremder Mandant beim Abholen** → 410 statt 404 (verrät nichts, Gerät zeigt «Ergebnis nicht
   mehr vorhanden»).
9. **Unerwarteter Fehler nach der Antwort von Claude** → Lauf `UNPARSABLE` (hat gekostet, zählt).
10. **Marken als Codes** (`code` + `detail`) statt freiem `reason`; Texte an einer Stelle
    (`DICTATION_FLAG_TEXTS`). Graue Hinweise als `hints` (`RECURRENCE`, `TASK_TIME`).
11. **Draft-Felder:** Aufgabe mit `fromDate`/`dueDate` («am» = beide gleich); Termin mit
    `date`/`endDate`/`startTime`/`endTime`, Dauer wird beim Aufteilen ins Ende gerechnet; Sendung
    mit `shipmentType` statt `direction`+`outKind` (Abbildung beim Übernehmen); Ladenbezug als
    `MATCH`/`NEW`/`AMBIGUOUS`, `AMBIGUOUS` ist rot «Laden wählen».
12. **Datumsregeln, die der Entwurf offenlässt:** «diesen Montag» an einem Mittwoch → Montag
    nächster Woche, gelb; «Ende Woche» am Wochenende → Freitag der nächsten Woche, gelb; «am
    Wochenende» an einem Sonntag → nur Sonntag; `DAYPART` ist gelb ausser 12:00; ungültiger
    Wochentag → Wert der KI, gelb. `NEXT_WEEKDAY` für einen schon vergangenen oder heutigen
    Wochentag ohne Marke.
13. **Fremde Datumsfelder** (Befund (a)) werden nach fester Reihenfolge ohne Marke auf das Feld der
    Art abgebildet; ein übrig bleibendes richtungsfremdes Sendungsdatum wird verworfen und am
    gültigen Zielfeld gelb vermerkt (Review 02.12.2026, vorher rot).
14. **Ende vor Beginn** (EXACT, ohne gesagtes Enddatum) → Folgetag, gelb (technischer Teil); nur
    mit ausdrücklich gleichem Enddatum → leer und rot.
15. **Ganztägig mit Uhrzeit** → mit Uhrzeit, gelb «ganztägig oder mit Uhrzeit?».
16. **Leerer Sendungstitel** ist gültig (der Server wählt `defaultShipmentTitle`), sonst ist ein
    leerer Titel rot «Titel fehlt».
17. **`planTask`** wie die Kurzschrift: `READY` immer, `RETURN`/`SEND` nur mit Abholort.
18. **Neue Läden aus dem Diktat** werden mit `kind: 'STORE'` angelegt, auch als Händler (wie die
    Kurzschrift). Beim Übernehmen gilt ein bestehender Laden als «gleichen Namens», wenn
    `lower(name)` gleich ist (Regel des Eindeutigkeitsindex); beim Wiederöffnen
    `resolveShopQuery`.
19. **Eszett → «ss»** auch in Menge, Satzteil und Namen neuer Läden (nicht in Sendungsnummern).
20. **Satzteil kürzen:** über 60 Codepunkte → 59 + «…».
21. **Art-Wechsel** merkt sich pro Karte den Stand je Art (`previousDrafts`); zurück zu einer
    besuchten Art stellt deren Stand samt Bearbeitungen wieder her. Tags gehen bei Besorgen und
    Sendung verloren und kommen auf dem Rückweg wieder.
22. **Abbildungen beim Art-Wechsel**, die der Entwurf nicht nennt: Aufgabe → Sendung mit Frist
    ergibt «liegt bereit» (Frist = Abholfrist), ohne Frist «erwartet», immer gelb; Besorgen →
    Sendung nimmt den Laden als Händler; Sendung → Termin nimmt den Abholort als Ort.
23. **Commit-Rumpf locker**, Prüfung pro Eintrag im Dienst (B-4); die Art steht im Entwurf
    (`draft.kind`), nicht daneben. Ergebnisfelder sind nullbar statt optional
    (`kind`, `id`, `error`), `createdShopIds` immer eine Liste.
24. **Höchstens 100 Einträge pro `commit`, 60 pro `duplicates`**; das Gerät teilt grössere Listen.
25. **Neuprüfung vor dem Übernehmen scheitert am Netz** → nichts wird gesendet («Kein Empfang. Deine
    Prüfliste bleibt gespeichert.»).
26. **`lostCheck`** wird beim nächsten «Übernehmen» und beim Umschalten des Hakens zurückgesetzt;
    die Prüfliste bleibt offen, bis die Karte angehakt, ausgeblendet oder die Liste verworfen ist.
27. **Termin-Dialog im Entwurfsmodus** bekommt den Entwurf, nicht `EventPrefill` (B-3); ein leeres
    Ende bleibt leer. Die Dialoge laufen als lokale Instanzen in der Prüfliste, nicht über
    `ProcurementDialogHost`, und blenden aus, was der Entwurf nicht trägt (Wiederholung,
    Erinnerungen, Vorlagen, Preis, verknüpfte Artikel u. a.). Wiederholungen stellt man nach dem
    Übernehmen im Eintrag selbst ein (Hinweis «Wiederholung in den Details einstellen»).
28. **Neuer Laden im Entwurfsdialog** als Wert `new:<Name>` in `ShopSelect` (Prop `draftMode`).
29. **Gerätespeicher pro Mandant:** Der Datensatz trägt `workspaceId`; in einem anderen Mandanten
    wird er weder gezeigt noch gelöscht. Abmelden löscht ihn nicht.
30. **Verwerfen** setzt `discardedAt`; nach 10 s (auch über ein Neuladen hinweg) wird auf dem Gerät gelöscht (aufbewahrt wird das Diktat davon getrennt auf dem Server, siehe Hinweis am Anfang).
31. **Tastatur sofort:** Das Blatt der Schnellerfassung bleibt gerendert (ausserhalb des Bildschirms,
    `inert`), der Fokus wird im Tipp-Ereignis synchron gesetzt (auf dem iPhone zu prüfen).
32. **Duplikat-Kandidaten für Termine** über `CalendarService.eventsBetween` (inklusive
    Serieninstanzen, B-1), in Fenstern von höchstens 31 Tagen; der Status eines Termins zählt
    nicht (nur «nicht gelöscht», wie im Entwurf).
33. **Kandidaten werden zweistufig geladen:** erst Entwürfe ohne Kandidaten bauen, dann nur die
    nötigen Kandidaten laden, dann neu bauen (rein, billig).
34. **Aufräumauftrag** stündlich zur Minute 7 (`7 * * * *`), `policy: 'singleton'`.
35. **Tageslimit 0** ist erlaubt und sperrt das Aufteilen; Obergrenze der Einstellung 1000.
36. **Logger-Stufe des SDK** `warn` (wie in der Messreihe), `ANTHROPIC_LOG` wirkt nicht.
