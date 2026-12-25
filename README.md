# Planner

Persönliche Planungsanwendung, in der **Aufgaben und Termine gleichwertige, miteinander verzahnte Objekte** sind. Selbstgehostet, deutschsprachig, feste Zeitzone `Europe/Zurich`.

Der vollständige Plan über alle sechs Ausbaustufen liegt unter
`~/.claude/plans/hilf-mir-dabei-einen-magical-wall.md`.

**Stand: Stufe 1 (Fundament) abgeschlossen.**

Nutzbar sind: Projekte (mit Archivierung und projektweiser Freigabe), Status-Sets mit Pflicht-Kategorien, Tags über Aufgaben und Termine (in der Oberfläche seit Dezember 2026 ausgeblendet, siehe unten), Aufgaben mit allen **vier** Datumsfeldern samt Schritten, Abhängigkeiten und Statussperre, Termine mit dem vierstufigen Lebenszyklus und Reisezeit-Puffer, Kommentare und Verlauf, Volltextsuche, Papierkorb — und die Ansichten Aktuell, Liste und Kalender (Tag/Woche/Monat). «Aktuell» (bis Dezember 2026 «Heute», Startseite `/`) zeigt zwei Abschnitte: **Heute** mit Terminen, Fälligem, Überfälligem, Nachtragen und Besorgen, **Morgen** mit Terminen und Fälligem; beide kommen aus einer Antwort von `GET /calendar/today` (Feld `tomorrow`, Folgetag nach Zürcher Kalender).

Als Nächstes kommt Stufe 2: Zeitblöcke per Drag&Drop, Split-Ansicht, Kapazitätsmodell mit Überlastungswarnung, Ist-Dauer.

## Wie die Anwendung gegliedert ist

**Aufgaben und Termine sind zwei Bereiche, nicht zwei Darstellungen.** Die Seitenleiste trennt sie: oben gelten sie über alle Projekte, unter jedem Projekt noch einmal für dieses eine. Welche Darstellung man darin sieht, entscheidet der Umschalter in der Kopfzeile des Inhalts.

Die beiden Bereiche sind gleichwertig, aber nicht gleichartig — deshalb haben sie **nicht dieselben Ansichten**:

| Bereich      | Ansichten                               |
| ------------ | --------------------------------------- |
| **Aufgaben** | Liste · Kanban (nur ab `md`) · Kalender |
| **Termine**  | Liste · Kalender (Tag / Woche / Monat)  |

Eine Aufgabe hat einen Status und wandert durch ihn hindurch; ein Termin hat einen Zeitpunkt. Ein Board für Termine hätte keine Spalten, die etwas bedeuten. Die **Terminliste** (seit Dezember 2026) zeigt die Termine ab heute nach Tagen gruppiert, in Abschnitten zu vier Wochen («Weitere 4 Wochen laden», Vergangenes über «Vergangene Termine zeigen»); sie liest dieselben Kalenderfenster wie der Kalender, Serien sind dort schon expandiert. **Vorgabe je Gerät:** auf dem Handy (unter `md`) die Liste, am Computer der Kalender; die Wahl merkt sich jedes Gerät selbst (`docs/spec-terminliste.md`). Welche Ansichten ein Bereich hat, steht an genau einer Stelle: `VIEWS_BY_AREA` in `frontend/src/router/routes.ts`. Daraus entstehen die Routen **und** der Umschalter; eine vierte Ansicht kostet dort einen Eintrag. **Kein Kanban auf dem Handy** (seit 24.12.2026): `NARROW_HIDDEN_VIEWS` blendet es unter `md` im Umschalter aus, und `/aufgaben/kanban` führt dort in die Liste; ein am Computer gemerktes Kanban bleibt gespeichert.

Neues entsteht an einem Ort, **«Erfassen»**. Hauptweg ist der Reiter **«Sprechen»** (sprechen oder schreiben, früher «Diktat»); er steht immer zuerst. Daneben liegt der unauffällige Reiter **«Manuell»** mit der Auswahl Termin · Aufgabe · Besorgung · Sendung und dann dem vollen Formular, «‹ Andere Art» führt zurück (seit 22.12.2026; eine zuletzt genutzte Art wird nicht mehr gemerkt). Am Computer und Tablet öffnet der Knopf **«+ Neu»** in den Kopfzeilen der Hauptansichten (Aktuell, Aufgaben, Termine, Besorgen, Sendungen) das Fenster «Erfassen», auf dem Handy führt der runde Knopf auf die Seite «Erfassen» (`/erfassen`, `?art=manuell` für die Auswahl). Der Kalendertag geht an einen Termin unter «Manuell» mit, der Tag-Filter nur, solange Tags sichtbar sind (`docs/spec-erfassen.md`, 20). Daneben bleibt der Klick in einen Zeitslot des Kalenders. Aus «Wäsche waschen: zuerst füllen, die läuft anderthalb Stunden, dann in den Trockner» wird eine Aufgabe mit Schritten, Reihenfolge und Wartezeit (`docs/entwurf-mehrteilige-aufgaben.md`, 20). Aus dem Gesagten lässt sich auch Bestehendes verschieben, ändern, erledigen und löschen; die Prüfliste zeigt vorher und nachher, «Rückgängig» nimmt Änderungen zurück (`docs/spec-diktat-aendern.md`).

**Rückfragen beim Erfassen** (25.12.2026, `docs/entwurf-rueckfragen.md`): Fehlt auf einer Karte der Prüfliste eine Pflichtangabe mit klaren Antworten, fragt die Karte direkt nach («Wie lange? 30 min · 1 h · 1½ h · 2 h · andere», «Was ist das?», «Welcher Ort ist mit ‹Coo› gemeint?»). Zeigt die App eine Annahme, die falsch sein kann, stehen beide Werte zum Umschalten da («Zeit 08:00 · 20:00», «Tag heute · Fr 01.01.»). Alles rechnet das Gerät ohne KI (`shared/src/dictation/questions.ts`), auch ohne Empfang. Neben «n übernehmen» steht «2 Fragen offen»; unbeantwortete Karten halten die anderen nicht auf und bleiben liegen. Nach Dauer, Frist oder Ort einer Aufgabe fragt die Prüfliste nie.

Das **Board** kennt zwei Betriebsarten. Ist ein Projekt gefiltert, sind die Spalten die Status seines Status-Sets. Ohne Projektfilter sind es die **Kategorien** — jedes Projekt darf ein eigenes Set haben, und „In Arbeit" und „Läuft" wären sonst zwei Spalten für dasselbe. Genau dafür ist die Kategorie Pflicht.

Das schlägt sich in den Adressen nieder. Was die Anwendung **strukturiert**, steht im Pfad; was sie **filtert**, steht in der Abfrage:

```
/aufgaben/liste?projekt=…&q=…&tag=…&sort=…&erledigt=1
/aufgaben/kanban?projekt=…&q=…&tag=…
/aufgaben/kalender?projekt=…&raster=monat&datum=2026-03-01
/termine/kalender?projekt=…&raster=woche&datum=2026-03-01
/termine/liste
```

Das **Projekt bleibt bewusst ein Filter** und wandert nicht in den Pfad. Es ist in dieser Anwendung kein Ort: „Alles" ist ein gleichwertiger Zustand, es gibt projektübergreifende Gruppierung, und auf dem Telefon — wo die Projektliste ausgeblendet ist — ist das Auswahlfeld in der Filterleiste der einzige Zugang zu Projekten.

Regeln, die sich daraus ergeben und die man kennen sollte:

- **Die Ansicht umschalten behält den Filter, den Bereich wechseln setzt ihn zurück.** Der Umschalter reicht die vollständige Abfrage durch.
- Der Kalender zeigt im Terminbereich **nur Termine**, im Aufgabenbereich **nur Fälligkeiten** — und dort nur Aufgaben, die eine Deadline haben. Stünde in der Seitenleiste „Aufgaben" und man sähe dieselben Termine wie nebenan, wäre der Eintrag eine Beschriftung ohne Deckung.
- Eine Adresse, die es nicht mehr gibt, läuft nicht ins Leere: `/liste?art=termine` und `/termine` führen in die Vorgabeansicht der Termine (Handy: Liste, Computer: Kalender), `/termine/kanban` ebenso. `/termine/liste` ist seit Dezember 2026 wieder die Terminliste und keine Umleitung mehr. Solche Pfade stecken in Lesezeichen — und im `?weiter=` jedes offenen Anmeldevorgangs.
- **Diktate zum Verbessern aufbewahren** (24.12.2026, `docs/entwurf-mehrteilige-aufgaben.md`, 9 und 15): Übernommene und verworfene Diktate liegen samt Vorschlag der KI und Korrekturen 90 Tage auf dem Server, standardmässig ein, je Person abschaltbar. Ansehen, behalten, löschen und als Messfälle herunterladen unter Einstellungen → Erfassen; in der Prüfliste «Schlecht erkannt – aufbewahren». Betrieb: `docs/betrieb.md`.
- **Vervollständigen** (Dezember 2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, V1): Die App fragt nie von sich aus; sie zeigt ruhig, **wie viele Einträge** noch etwas brauchen — am Computer grau in der Seitenleiste unter «Aktuell», auf dem Handy im «Mehr» und als dezente Zeile auf «Aktuell» (× blendet sie bis morgen aus). Als fehlend zählen: Aufgabe → Dauer, Frist, Ort; Besorgung → Ort; Termin → Ort (nicht ganztägig, künftig, belegt Zeit, kein Lieferfenster); Schritte und Erledigtes nie. Der Durchgang (Fenster bzw. Seite `/vervollstaendigen`) stellt eine Frage nach der anderen mit schnellen Antworten; **Überspringen** fragt später wieder (gemerkt auf dem Gerät), **Ignorieren** («Dauer egal», «Keine Frist», «Kein bestimmter Ort», «Kein Ort») merkt sich `not_needed` am Eintrag, rückgängig im Formular («Nicht nötig: Ort ×»). Antworten bei Serien gelten für die Serie. Zahl und Warteschlange rechnet der Server (`GET /completeness/summary`, `/queue`), dieselbe Regel steht in `shared/src/completeness/`. **Antwort sagen** (V2): In jeder Frage lässt sich die Antwort sprechen (Mikrofon von «Sprechen» oder Diktierfunktion der Tastatur) oder tippen; daraus wird eine Änderung per Diktat für genau diesen Eintrag mit «vorher → nachher», «Übernehmen» und «Rückgängig» (zählt zum Tageslimit; nicht bei Terminserien und nicht für die Frist einer Serienaufgabe).
- **Besorgen und Sendungen sind getrennt** (22.12.2026, `docs/spec-besorgen-sendungen.md`, Hinweis oben): **Besorgen** (`/besorgen`) ist nur noch die Einkaufsliste; **Sendungen** (`/sendungen`, Reiter in `?status=`) sind ein eigener Bereich, am Computer in der Seitenleiste neben «Besorgen», auf dem Handy unter «Mehr» (die Bodenleiste bleibt Aktuell · Aufgaben · Termine · Besorgen · Mehr). Die alte Adresse `/besorgen/sendungen` leitet weiter. Die Verknüpfung Artikel ↔ Sendung bleibt, ist aber **freiwillig**: Eine Sendung zeigt Artikel nur, wenn welche verknüpft sind (im Formular zuunterst hinter «Artikel verknüpfen»); «Bestellt bei …» markiert die offenen Artikel ohne Weiteres als **bestellt** und bietet «Paket als Sendung verfolgen» nur an. Bestehende Verknüpfungen bleiben, eine angekommene verknüpfte Sendung hakt ihre Artikel weiter ab.
- **Eigener Zustand «bestellt»** (22.12.2026, `docs/spec-besorgen-sendungen.md`, Hinweis oben): «Bestellt bei …» ohne Sendung setzt die offenen Artikel auf **bestellt** (`procurement_items.ordered_at`/`ordered_shop_id`, `POST /procurement/items/order`, mit Rückgängig). Bestelltes steht grau im Abschnitt «Bestellt» der Einkaufsliste («bestellt bei Digitec · seit gestern»), bis man es abhakt (→ besorgt) oder «Wieder offen» wählt; es zählt nicht als zu kaufen (Ladenmodus, «Ich bin bei …», Zahlen der Orte, «Aktuell», Vervollständigen). Haken zurück zeigt wieder «bestellt»; wieder auf die Liste erledigt eine alte Bestellung.
- **Orte statt Läden** (Dezember 2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, O1–O3): Ein Ort ist **vor Ort** (freiwillig mit Adresse und «In Karten öffnen») oder **online** (Website). Verwaltet werden Orte in den Einstellungen unter «Orte» und aus Besorgen («Orte verwalten»). Besorgungen bei Online-Orten stehen in der Gruppe **«Online bestellen»** mit «Website» und «Bestellt bei …»; «Ich bin bei …» zeigt nur Vor-Ort-Orte, Abhol- und Abgabeorte sind nie online. **Aufgaben** haben mögliche Orte (keinen, einen oder mehrere, «Auto waschen» bei zwei Waschstrassen); ein Ort macht weder Termin noch Einkaufsgang. Einkaufsgänge (aus «Einkauf einplanen», Wocheneinkauf, Abholung) behalten ihren Gang-Ort; «Kein Gang mehr» macht ihn zum möglichen Ort. Der Ladenmodus zeigt zuoberst «Aufgaben hier». Der **Ort eines Termins** ist ein Ort aus der Liste oder freier Text in einem Feld; mit Ort trägt `location` immer dessen Namen (auch nach dem Umbenennen). Liste und Board filtern nach Ort (`?ort=…`). Liegt ein Ort im Papierkorb, steht dort, wo er noch gebraucht wird («noch an 2 Aufgaben, 1 Serie»). Datenbank und API-Pfade heissen weiter `shops`/`shop_id` (neu: `shops.address`, `shops.website_url`, `task_places`, `events.place_id`).
- **Schritte** (Dezember 2026, `docs/entwurf-mehrteilige-aufgaben.md`, Abschnitt 17): Eine Aufgabe hat eine Ebene Schritte. Ohne Abhängigkeiten untereinander sind sie eine Checkliste («2/5 Schritte»). Mit «nach vorherigem» warten sie aufeinander: Liste und Board nennen den nächsten Schritt, «Zu planen» und «Aktuell» zeigen nur, was bereit ist, und mit dem letzten Schritt schliesst sich die Aufgabe selbst ab (mit «Rückgängig»). Ein Tipp auf einen Schritt öffnet seine Details. Neben «nach vorherigem» lässt sich eine **Wartezeit** setzen (1 Minute bis 7 Tage, auch unter «Blockiert von»; Abschnitt 18): Ist die Wäsche in der Maschine, steht der nächste Schritt überall gedämpft mit «ab 11:10», «Aktuell» zeigt «Wäsche waschen · läuft bis 11:10 · danach: In den Trockner», und um 11:10 steht der Schritt dort als normale Zeile, auch ohne Datum. Dazu kommt eine Meldung in der App, solange sie offen ist, sonst im Benachrichtigungszentrum (Einstellungen → «Schritt bereit»). Vorher abhaken geht nach einer Rückfrage. Löscht man einen mittleren Schritt, rückt der nächste nach und wartet auf dessen Vorgänger; Wiederherstellen macht das rückgängig. **Vorlagen mit Schritten** (Abschnitt 19): «Als Vorlage speichern» an einer Aufgabe nimmt ihre Schritte samt «nach vorherigem» und Wartezeit mit, unter Manuell → Aufgabe legt «Aus Vorlage …» alles wieder an («Wäsche waschen · 3 Schritte»), und Regeln können sie benutzen. Geändert wird eine Vorlage, indem man eine Aufgabe unter demselben Namen speichert und überschreibt. Wiederholt sich die Aufgabe nach Erledigung, kommen die Schritte jedes Mal frisch aus der Vorlage; ohne Vorlage kommt die Folgeaufgabe ohne Schritte, und die Aufgabe weist darauf hin. **Im Diktat** (Abschnitt 20): Reihenfolge und Wartezeiten kommen nur mit, wenn sie gesagt sind. Passt der Titel einer Aufgabe ohne Schritte zu einer Vorlage, schlägt die Prüfliste sie vor, und «Einkauf Baumarkt» wird ein Einkaufsgang, wenn das Diktat Besorgungen dort nennt. Die **Folgeaufgabe** entsteht auf jedem Weg des Abschliessens (Häkchen, Statusfeld, Board, letzter Schritt, Regel, Sendung, Diktat, Ladenmodus).
- **Aufgaben haben keine Priorität, sondern eine eigene Reihenfolge** (Dezember 2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, R0–R1b): Was oben steht, ist wichtiger. «Eigene Reihenfolge» ist der Standard in Liste und Board (`?sort=manual` steht nicht in der Adresse; alte Adressen mit `?sort=priority` zeigen sie ebenfalls). Seit dem Aufräumen A1 gibt es die Spalte `tasks.priority` nicht mehr (Migration `1788680000000-DropPriority`). Im Board ordnet auch das Feld «Verschieben …» der Karte (bzw. Alt + ↑/↓ auf ihrem Titel) innerhalb der Spalte; Schritte haben im Formular «eins hoch/runter» (auch Alt + ↑/↓). Am Computer zieht man am Griff (beim Darüberfahren) oder drückt Alt + ↑/↓, auf dem Handy hält man die Zeile kurz gedrückt oder wählt im Menü ⋯ «Ganz nach oben», «Eins hoch», «Eins runter», «Ganz nach unten». Neue Aufgaben kommen unten dazu, auch aus Diktat, Vorlagen und Regeln; die Folgeaufgabe einer Serie übernimmt den Platz der erledigten. Es gibt eine Reihenfolge je Mandant; eine gefilterte Ansicht zeigt einen Ausschnitt davon. Im Board ordnet Ziehen innerhalb einer Spalte um, in eine andere Spalte ändert es Status und Platz. Der Server ordnet immer nach `(sort_order, id)` und rechnet gegen die aktuellen Nachbarn (`placeTask` in `backend/src/common/sort-order.ts`, mit Sperre je Gruppe und Neuverteilung, wenn eine Lücke aufgebraucht ist).
- **Tags sind in der Oberfläche ausgeblendet** (Dezember 2026): keine Seitenleiste, kein Auswahlfeld, keine Punkte, keine Tag-Farbe an Terminen im Kalender, kein Filter, kein Abschnitt in den Einstellungen, keine Tag-Änderungen im Verlauf, keine Tag-Felder in neuen Regeln. Ein Schalter, `TAGS_ENABLED` in `frontend/src/lib/features.ts`, holt alles zurück. Daten, Server und Diktat (Tag-Namen als Stichwörter) bleiben unverändert; vorhandene Tags an Einträgen überstehen jedes Bearbeiten. Alte Adressen mit `?tag=…` oder `?gruppe=tag` verlieren diese Angabe beim Öffnen, statt unsichtbar zu filtern.

## Aufbau

```
shared/     @planner/shared — reine Funktionen, von Backend UND Frontend genutzt
backend/    NestJS + TypeORM + PostgreSQL
frontend/   Vue 3 + Vite + shadcn-vue (Tailwind 4)
ops/        Entwicklungsdatenbank (docker-compose.dev.yml, initdb/)
ops/deploy/ Stack-Vorlage und render.sh für den Betrieb (Portainer)
Dockerfile  ein Image: Backend liefert API und gebaute PWA aus
.github/    Release-Workflow: prüfen → Image nach ghcr.io → Branch «deploy»
```

`/shared` ist der Kern: **jede Zeit-, Kapazitäts- und Regelrechnung lebt genau einmal dort.** Ohne diese Disziplin driften Server- und Client-Rechnung auseinander, und genau das erzeugt die schwer auffindbaren Fehler in Kalenderanwendungen.

## Entwicklung starten

```bash
pnpm install
pnpm dev:db          # PostgreSQL im Container (Host-Port 5433)
cp .env.example .env # einmalig
pnpm db:migrate
pnpm dev             # shared (watch) + backend (:3000) + frontend (:5173)
```

Danach `http://localhost:5173` öffnen — beim ersten Aufruf erscheint der Einrichtungsassistent.

### Zwei Stolpersteine

- **`pnpm build` niemals parallel zu `pnpm dev` ausführen.** `nest build` löscht `backend/dist` (`deleteOutDir`), und der laufende Watcher stirbt, weil er `dist/main` nicht mehr findet. Erst `pnpm dev` beenden.
- **Der Container läuft auf Host-Port 5433, nicht 5432.** Auf dem Entwicklungsrechner belegt ein nativer PostgreSQL-Dienst die 5432; Verbindungen dorthin scheitern mit `28P01 invalid password` — ein Fehlerbild, das nach falschem Passwort aussieht und nicht nach falschem Server.

## Betrieb

Im Betrieb läuft **ein Container**: das Backend liefert neben der API auch die gebaute PWA aus (gleiche Herkunft, kein CORS) und führt beim Start die Migrationen aus. Daneben läuft PostgreSQL; TLS übernimmt der vorhandene Reverse Proxy.

Jeder Push auf `main` prüft den Stand (Typen, Lint, Unit- und API-Tests), baut das Image nach `ghcr.io` und schreibt danach den Stack mit festem Image-Tag in den Branch `deploy`. Portainer fragt diesen Branch regelmässig ab und rollt Änderungen selbst aus; ein Rollback ist ein `git revert` im Branch `deploy`. Die App ist nur über den Reverse Proxy erreichbar: entweder in dessen Docker-Netz oder über einen Port, der nur auf `127.0.0.1` lauscht.

Einrichtung von GitHub, Token, Portainer, Reverse Proxy und alle Umgebungsvariablen: **[docs/betrieb.md](docs/betrieb.md)**.

Die Ortssuche beim Anlegen eines Orts fragt vom Server aus OpenStreetMap (Photon; Nominatim nur auf «Genauer suchen»), ohne Schlüssel; nur der getippte Suchtext geht hinaus. Abschalten mit `PLACE_SEARCH_ENABLED=false` (Vorgabe `true`; Einzelheiten in [docs/betrieb.md](docs/betrieb.md), Abschnitt «Ortssuche»).

## Befehle

| Befehl                                          | Zweck                                                     |
| ----------------------------------------------- | --------------------------------------------------------- |
| `pnpm dev`                                      | Alle drei Pakete im Watch-Modus                           |
| `pnpm build`                                    | Produktionsbuild (shared → backend → frontend)            |
| `pnpm test`                                     | Unit-Tests (`shared`, `backend`, `frontend`)              |
| `pnpm test:api`                                 | API-Integrationstests gegen PostgreSQL im Container       |
| `pnpm lint` / `pnpm format`                     | ESLint / Prettier                                         |
| `pnpm typecheck`                                | Typprüfung aller Pakete                                   |
| `pnpm db:migrate` / `db:revert` / `db:generate` | Migrationen                                               |
| `pnpm api:generate`                             | OpenAPI-Beschreibung erzeugen und Frontend-Typen ableiten |

## Wo die Fachlogik liegt

Alles, was gerechnet wird, lebt in `/shared` und wird von Backend **und** Frontend importiert:

| Modul                | Inhalt                                                               |
| -------------------- | -------------------------------------------------------------------- |
| `time/timezone`      | Tagesgrenzen, Zeitumstellung, `PlainDate`                            |
| `time/interval`      | Vereinigungsmenge und Überschneidung von Zeiträumen                  |
| `time/layout`        | Position und Spaltenaufteilung im Kalenderraster                     |
| `tasks/dates`        | Die vier Datumsfelder, Ordnungsprüfung, Startvorschlag               |
| `tasks/status`       | Statuskategorien, Abhängigkeitssperre, Abbildung beim Projektwechsel |
| `tasks/dependencies` | Zyklenerkennung                                                      |
| `events/occupancy`   | Belegte Zeit inklusive Reisezeit, ganztägig/mehrtägig                |

Diese Module tragen den Grossteil der Unit-Tests (155 insgesamt; im Frontend wird nur geprüft, was ohne Browser prüfbar ist — allen voran die Routentabelle samt ihren Weiterleitungen). Die Regel dahinter: **eine Rechnung existiert genau einmal.** Sobald dieselbe Logik im Server und im Browser getrennt gepflegt wird, driften die beiden auseinander — und genau daraus entstehen die Fehler, die man in Kalenderanwendungen erst Wochen später bemerkt.

## Der API-Vertrag

Zod-Schemas in `shared/src/contracts/` sind die **einzige Wahrheit**: das Backend validiert damit, das Frontend prüft damit vor dem Absenden, und die OpenAPI-Beschreibung wird daraus erzeugt. Aus ihr entstehen wiederum die Frontend-Typen.

```
shared/src/contracts/*.ts  →  backend/openapi.json  →  frontend/src/api/schema.d.ts
```

`pnpm api:generate` erzeugt beides neu. **Eine Backend-Änderung ohne erneute Generierung bricht den Frontend-Build** — genau das ist der Zweck.

## Was bewusst nicht drin ist

Diese Entscheidungen sind abgestimmt und keine offenen Punkte:

- **Kein Kalender-Sync** (kein CalDAV, kein Google, kein ICS). Die Anwendung ist die einzige Quelle der Termine.
- **Kein Auto-Scheduling.** Zeitblöcke werden von Hand gezogen; das System warnt nur bei Überlastung und Überschneidung.
- **Keine „Deadline nicht schaffbar"-Ampel.** Die vier Datumsfelder dienen Planung und Auslastung, nicht einer Machbarkeitsbewertung.
- **Kein Backup und kein Datenexport.** Bewusst getragenes Restrisiko: ein Datenbankverlust bedeutet Totalverlust der Terminplanung.
- **Kein E-Mail-Versand.** Es steht kein SMTP-Zugang zur Verfügung; der Kanal ist als Schnittstelle vorbereitet, aber deaktiviert. Einladungen sind deshalb Links zum Weitergeben.
- **Kein Offline-Betrieb.** Der Service Worker cacht nur die App-Hülle.

## Sicherheit

Die Anwendung ist im Betrieb öffentlich erreichbar. Deshalb:

- Argon2id (64 MiB, 3 Durchläufe), Zugriffstoken 15 min im `httpOnly`-Cookie, Erneuerungstoken 30 Tage mit **Rotationsfamilie**.
- Wird ein bereits verbrauchtes Erneuerungstoken erneut vorgelegt, ist es abgeflossen — dann wird die **ganze Familie** entwertet, nicht nur dieses Glied.
- Registrierung geschlossen: nach der Ersteinrichtung entstehen Konten nur über eine Einladung.
- Keine Konto-Enumeration: unbekannte Adresse und falsches Passwort liefern dieselbe Meldung, und es wird immer gegen einen Hash verifiziert.
- Bremse gegen Durchprobieren: nach 10 Fehlversuchen pro Konto oder 20 pro IP antwortet die Anmeldung 15 Minuten lang mit 429, noch bevor argon2 rechnet.
- Herkunftsprüfung auf allen schreibenden Routen, zusätzlich zu `SameSite=Lax`.
