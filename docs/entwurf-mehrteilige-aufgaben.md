# Mehrteilige Aufgaben (Abläufe und Vorhaben), Diktate aufbewahren — Entwurf

Stand: Donnerstag, 24.12.2026, erste Fassung. **P0 (Diktate aufbewahren) ist gebaut**, Abweichungen
in Abschnitt 15, ebenso **P1 (Schritte-Grundlage)**, Abschnitt 17, **P2 (Wartezeit)**, Abschnitt 18, und **P3 (Ablaufvorlagen und Wiederholung)**, Abschnitt 19. **P4 (Abläufe im Diktat)** ist gebaut und gemessen, Abschnitt 20.
**Vorgezogen und gebaut** waren Unteraufgaben im Diktat ohne Reihenfolge und Wartezeit (Feld `steps`,
Abschnitt 16). Grundlage ist der Code von Commit d7bea00 («Erfassen per Diktat zuerst; Sendungen als
eigener Bereich; Zustand ‹bestellt›»). Der parallel laufende, noch nicht committete Bau
«Handy-Feinschliff, Ortssuche» berührt dieses Thema nicht; wo er Dateien ändert (Einstellungen,
`app.module.ts`, `env.ts`), beschreibt der Entwurf das Ziel, nicht die Zeile.

**Vorbedingung:** Der Bau «Handy-Feinschliff, Ortssuche» ist committet, bevor ein Paket hier
beginnt (gemeinsame Dateien: `SettingsView.vue`, `app.module.ts`, Verträge in `shared/`).

---

## 1. Auftrag (wörtlich)

Wunsch (Luca, 24.12.2026; Schreibweise auf «ss» angepasst):

> «Was auch noch ein Punkt ist, sind zum Beispiel mehrteilige oder verschachtelte Aufgaben. Als
> Beispiel könnte ich zum Beispiel die Wäschewaschen nehmen. Ich muss dann zum Beispiel einfach mal
> die Wäsche in die Waschmaschine tun, alles reinmachen und vorbereiten und dann eigentlich laufen
> lassen. Dann muss ich wieder warten, wo ich eigentlich nicht ausgelastet bin während dieser Zeit,
> während die Waschmaschine läuft. Aber dann muss ich irgendwann dann wieder hingehen und die Wäsche
> von der Waschmaschine in den Trockner tun und dann wieder alles vorbereiten und laufen lassen. Und
> dann bis zum Ende des Trockners bin ich auch wieder nicht ausgelastet. Also ich bin eigentlich am
> Anfang, in der Mitte und am Schluss ausgelastet. Und am Schluss muss ich dann die ganze Wäsche
> zusammenlegen. Ich bin mir nicht ganz sicher, wie ich dies schlau abbilden könnte in der Anwendung
> und vor allem, wie dies mit einem Diktat schlau erkannt werden könnte. Ein Beispiel sind zum
> Beispiel auch Umbauarbeiten. Nehmen wir an, ich muss ein Kabel vom Wohn in das Esszimmer verlegen.
> Dann muss ich zuerst […] die Planung machen, muss dann in den Baumarkt fahren und Kabelkanäle und
> sonstiges Zubehör kaufen gehen. Dann muss ich irgendwann diesen Kabelkanal zum Beispiel montieren.
> Dann muss ich noch das Kabel verlegen. Auch das ist ein mehrstufiges Ding, wo ich auch nicht alles
> nacheinander machen muss. Und auch hier bin ich nicht sicher, wie ich es genau abbilden könnte.
> Allenfalls habe ich mir überlegt, wäre es generell schlau, solche Diktate irgendwo zu loggen, dass
> wir in der Entwicklung daraus lernen könnten.»

Daraus drei Teile:

1. **Muster A — Ablauf mit Wartezeiten** (Wäsche).
2. **Muster B — Vorhaben mit Schritten** (Kabel verlegen).
3. **Diktate aufbewahren**, um daraus zu lernen.

---

## 2. Die zwei Muster

### 2.1 Muster A: Ablauf mit Wartezeiten

- Kurze **aktive Schritte** (Maschine füllen 10 Min., umfüllen 5 Min., zusammenlegen 20 Min.).
- Dazwischen **passive Wartezeiten fester Länge** (Waschgang 90 Min., Trockner 120 Min.), in denen
  die Person frei ist.
- Ein Folgeschritt ist **frühestens nach Ende der Wartezeit** dran, gemessen ab dem tatsächlichen
  Erledigen des vorherigen Schritts (nicht ab einem geplanten Zeitpunkt).
- Die Wartezeit soll als **frei** zählen; hilfreich ist ein Hinweis «Waschmaschine fertig».
- Kommt **häufig wieder** (jede Woche) → Vorlage, damit man es nicht jedes Mal neu sagt.
- Dauer: Stunden, alles am selben Tag.

### 2.2 Muster B: Vorhaben mit Schritten

- Schritte mit **teils fester Reihenfolge** (Planen → Einkauf → Montieren), teils **frei**
  («Kabel verlegen» braucht den montierten Kanal, anderes nicht).
- Schritte **unterschiedlicher Art**: Aufgabe, Einkauf (Besorgungen an einem Ort wie «Baumarkt»),
  allenfalls ein Termin.
- Über **Tage bis Wochen** verteilt, keine Wartezeiten in Minuten.
- Selten wiederkehrend, also keine Vorlage nötig.

Beide Muster unterscheiden sich im Kern nur in einem Punkt: ob zwischen zwei Schritten eine
Wartezeit liegt. Das ist die Grundlage des gewählten Ansatzes.

---

## 3. Ausgangslage im Code (Kurzfassung der Bestandsaufnahme)

Stand vor P0. Die Zeile «Diktattext» ist seit dem 24.12.2026 überholt: siehe Abschnitte 9 und 15.

| Bereich                   | Heute                                                                                                                                                                                                                                        | Folge für die Muster                                                                    |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Unteraufgaben             | Genau **eine Ebene** (Trigger `trg_tasks_one_level` in `migrations/1788490000000-Planning.ts`, dazu `tasks.service.ts`). Vollwertige Aufgaben mit eigenen Daten, Dauer, Orten, Abhängigkeiten. Fortschritt nur als «2/5 Unteraufgaben».      | Trägt beide Muster. Eine Ebene reicht für die Beispiele.                                |
| `SubtaskPanel.vue`        | Titel anlegen, abhaken, verschieben, löschen. Titel **nicht anklickbar**, keine Dauer, kein Ort.                                                                                                                                             | Schritte lassen sich heute nicht richtig bearbeiten.                                    |
| Abschliessen              | Eltern fragt `OPEN_SUBTASKS`; die letzte Unteraufgabe schliesst die Eltern **nicht**.                                                                                                                                                        | Abläufe bleiben offen hängen.                                                           |
| Planen, Vervollständigen  | Unteraufgaben fallen heraus (`topLevelOnly` in `PlanningPanel.vue`; `parent_task_id IS NULL` in `completeness-sql.ts`).                                                                                                                      | Schritte erscheinen nicht in «Zu planen».                                               |
| Abhängigkeiten            | `task_dependencies`, Sperre `BLOCKED_BY_DEPENDENCY`, Zyklusprüfung, mehrere Vorgänger möglich. **Keine** Verzögerung, keine Datumsfolgen. Nur Aufgabe → Aufgabe.                                                                             | Reihenfolge für B vorhanden; Wartezeit für A fehlt.                                     |
| Zeitliche Randbedingungen | `earliestStartAt` u. a. auf **lokale Mitternacht** normalisiert (tagesgenau). Minutengenau sind nur Zeitblöcke und Termine.                                                                                                                  | «Frühestens 11:10» ist an einer Aufgabe nicht ausdrückbar.                              |
| «Danach» / Regeln         | Objektregel erzeugt beim Abhaken die nächste Aufgabe. Ausdrücke kennen nur d/w/m/y und «@HH:MM», **keine Minuten**.                                                                                                                          | «90 Minuten nach Erledigung» ist nicht ausdrückbar; keine Gesamtsicht.                  |
| Vorlagen                  | Ein Objekt (TASK oder EVENT). `template_items` mit `position` und `parentItemId` **vorbereitet, aber unbenutzt** («der Platz für Ablaufvorlagen»).                                                                                           | Ablaufvorlage ist eine Vertragsänderung, keine Datenwanderung.                          |
| Wiederholung              | `task-series.service.ts` legt den Nachfolger als **einzelne Zeile** an; Unteraufgaben werden **nicht kopiert** (zählen nur als «Berührung», Zeilen 300–312).                                                                                 | Wiederkehrende Abläufe brauchen den Neuaufbau aus einer Vorlage.                        |
| Auslastung                | `day-load.ts` zählt Termine und Zeitblöcke; geschätzte Dauer offener Aufgaben zählt nicht. `busy=false` nimmt Termine aus.                                                                                                                   | Eine Wartezeit ohne Block ist ohnehin frei.                                             |
| Erinnerungen              | Termine minutengenau; Aufgaben nur tagesgenau vor `latestEndAt`. **Nur in der App** (Tabelle `notifications`), kein Web-Push.                                                                                                                | «Waschmaschine fertig» weckt das iPhone heute nicht.                                    |
| Besorgungen, Gänge        | Gang = Aufgabe mit `shopId`. Artikel hängen nur am Ort, nicht an einer Aufgabe.                                                                                                                                                              | Ein Einkaufsschritt geht als Gang; Artikel nicht mit dem Vorhaben verknüpft.            |
| Projekte                  | Bewusst und nicht umkehrbar entfernt (`migrations/1788570000000-RemoveProjects.ts`).                                                                                                                                                         | Kein neues «Projekt» ohne ausdrücklichen Entscheid.                                     |
| Diktat-Schema             | Flache `entries[]`, Arten TASK/EVENT/PURCHASE/SHIPMENT/UNKNOWN/CHANGE, 26 Eigenschaften, höchstens 30 Einträge, Hash im Test festgenagelt. Grammatik hatte schon einmal «compiled grammar is too large». Kein Gruppen- oder Reihenfolgefeld. | Nur skalare Zusatzfelder sind schemaverträglich, keine verschachtelten Schritt-Objekte. |
| Diktat-Prompt             | «Erfasse nur, was gesagt wurde», «Erfinde nie … eine Dauer», «Leg nie etwas zusammen».                                                                                                                                                       | Das Modell darf keine Schritte erfinden; «Wäsche waschen» allein bleibt ein Eintrag.    |
| Diktattext                | Wird **nie** auf dem Server gespeichert (Grundsatz in `entwurf-diktat.md`, `spec-diktat.md`). `dictation_runs` nur Metadaten; `dictation_results` nach 24 h weg; Korrekturen und verworfene Karten nirgends.                                 | Lernen aus echten Diktaten ist heute unmöglich.                                         |

---

## 4. Gewählter Ansatz und Begründung

### 4.1 Kurz

**Elternaufgabe mit einer Ebene Schritten** (= die bestehenden Unteraufgaben, in der Oberfläche
«Schritte»). Die Reihenfolge entsteht aus «Blockiert von» zwischen Geschwistern, bedienbar über einen
Schalter «nach vorherigem». Neu ist eine **Wartezeit an der Abhängigkeitskante** («frühestens
X Minuten nach Erledigung des Vorgängers») mit einem abgeleiteten, minutengenauen
**«bereit ab»** (`ready_at`). Dazu **Ablaufvorlagen** über die vorbereiteten `template_items`, ein
**Selbstabschluss** der Elternaufgabe bei Abläufen und im Diktat **zwei Felder** neben den schon
gebauten `steps` (`stepsInOrder`, `stepWaits`; Abschnitt 8).

- Muster A = Schritte mit Wartezeiten an den Kanten.
- Muster B = Schritte mit Kanten ohne Wartezeit, teils ganz ohne Kante.
- Keine neue Objektart, kein neues «Projekt», keine tieferen Ebenen.
- Die Wartezeit wird **nicht** als Kalenderobjekt angelegt. Sie erscheint in «Aktuell» als Zeile
  «läuft bis 11:10», und eine Benachrichtigung kommt zu `ready_at`.

### 4.2 Warum so

- **Passt zum Bestand.** Unteraufgaben, `task_dependencies` (schon ein DAG mit mehreren
  Vorgängern, Zyklusprüfung) und `template_items` sind da. Neu sind zwei Spalten und ein abgeleiteter
  Zustand.
- **Die Kante ist allgemeiner als die Wartezeit am Schritt:** Parallele Zweige mit eigener
  Wartezeit sind möglich, ohne Sonderfall.
- **Tagesgenaue Daten bleiben unberührt.** `ready_at` ist ein eigener, abgeleiteter Zeitpunkt;
  `earliestStartAt` und die Normalisierung auf Mitternacht ändern sich nicht.
- **Wenig Aufdringlichkeit.** Keine automatisch erzeugten Termine oder Zeitblöcke, die der Nutzer
  nie angelegt hat und die beim Wiederöffnen oder beim Rückgängig im Diktat aufgeräumt werden
  müssten. Die Auslastung stimmt trotzdem: Eine Wartezeit ohne Zeitblock zählt ohnehin als frei.
- **Kleinstes Wachstum der Diktat-Grammatik:** ein Schalter und eine Zahlenliste, kein neues Objekt,
  kein Enum.
- **Verständlich:** «Schritte», «nach vorherigem», «Wartezeit» — drei Begriffe.

### 4.3 Verworfene Alternativen (kurz)

- **«Ablauf zuerst» mit Uhr:** Beim Start rechnet der Server alle Schrittzeiten aus, legt
  automatische Zeitblöcke (`source = 'FLOW'`) an und schiebt sie beim Abhaken nach. Maximaler
  Komfort für die Wäsche, aber ständig ersetzte Blöcke widersprechen «wenig Aufdringlichkeit»,
  Ziehen bekäme eine Sonderbedeutung («Startzeit verschieben»), zwei Zeitbegriffe am selben
  Schritt, grösster Kern-Aufwand und Fehlerrisiko (Neuberechnung, Zeitumstellung, Rückgängig).
  **Übernommen** daraus: die Aktuell-Zeile «läuft bis …», die Benachrichtigung über einen
  pg-boss-Auftrag, der Selbstabschluss, die Wiederholung über die Vorlage, der Knopf «zum Lernen
  aufbewahren».
- **«Vorhaben» als neue Klammer** (`plans`, polymorphe `plan_steps` mit Aufgabe/Termin/Artikel,
  eigene Kanten, eigener Bereich unter «Mehr»): fachlich am vollständigsten (gemischte
  Schrittarten, Artikel am Gang, Schritte bleiben oberste Ebene und fallen nicht aus Planen und
  Vervollständigen). Aber: nimmt die bewusste Entfernung der Projekte teilweise zurück, zwei
  konkurrierende Strukturen (Vorhaben und Unteraufgaben), doppelte Buchführung
  `plan_step_edges`/`task_dependencies`, polymorphe Fremdschlüssel, grösster Aufwand. **Übernommen**
  daraus: der Server bündelt Einkäufe einer Gruppe und eines Orts zu einem Gang-Schritt; Aktuell
  zeigt nur bereite Schritte und laufende Wartezeiten; Export der Diktate in eine gitignorierte
  `dataset.local.json`; Negativfälle in der Messreihe.
- **Automatischer Warte-Termin mit `busy=false`** (Zwischenvariante): sichtbar im Kalender, aber
  ein Seiteneffekt, den Wiederöffnen und Diktat-Rückgängig sauber zurücknehmen müssen, ohne Nutzen
  für die Auslastung. Bleibt als Alternative in Entscheid 2.
- **Kette von «Danach»-Regeln:** heute schon möglich, aber ohne Gesamtsicht, ohne Minuten in den
  Ausdrücken, und die nächste Aufgabe entsteht erst beim Abhaken. Nicht weiterverfolgt.

---

## 5. Begriffe

- **Schritt:** eine Unteraufgabe. Im Datenmodell unverändert `tasks.parent_task_id`.
- **Ablauf / Vorhaben:** eine Elternaufgabe, bei der **mindestens eine Kante** zwischen ihren
  Schritten besteht. Ein «Ablauf» hat mindestens eine Wartezeit, ein «Vorhaben» keine. Der
  Unterschied ist nur sprachlich (Anzeige), nicht im Datenmodell.
- **Checkliste:** eine Elternaufgabe mit Schritten **ohne** Kanten. Verhält sich genau wie heute
  (kein Selbstabschluss, keine «nächster Schritt»-Anzeige).
- **Wartezeit:** `task_dependencies.wait_minutes` an der Kante Vorgänger → Nachfolger.
- **Bereit ab (`ready_at`):** frühester Zeitpunkt, zu dem ein Schritt dran ist, minutengenau,
  vom Server abgeleitet. Nicht zu verwechseln mit `earliestStartAt` (tagesgenau, von Hand).
- **Ablaufvorlage:** eine Vorlage TASK mit Kind-Items in `template_items`.

---

## 6. Datenmodell

### 6.1 Wartezeit an der Kante, Migration `…-DependencyWait`

- `task_dependencies.wait_minutes int NULL`, CHECK `wait_minutes BETWEEN 1 AND 10080` (eine Woche;
  ein Waschgang braucht 1440 nicht, ein Anstrich, der trocknen muss, schon). NULL = keine Wartezeit.
- Keine Datenübernahme; bestehende Kanten haben NULL.
- Wartezeit nur an Kanten Aufgabe → Aufgabe (es gibt keine anderen).

### 6.2 Abgeleitetes «bereit ab»

- `tasks.ready_at timestamptz NULL`. Der Server pflegt das Feld; es ist im Vertrag lesbar
  (`readyAt`), aber nicht schreibbar.
- **Regel** (reine Funktion in `shared/src/tasks/readiness.ts`, mit Tests):
  - Hat die Aufgabe keine Kante mit Wartezeit → `ready_at = NULL`.
  - Sonst: erst wenn **alle** Vorgänger erledigt sind, `ready_at = max(completed_at_v + wait_v)`
    über alle Vorgänger mit Wartezeit; Vorgänger ohne Wartezeit tragen `completed_at_v` bei.
  - Ist ein Vorgänger wieder offen → `ready_at = NULL` (die Sperre `BLOCKED_BY_DEPENDENCY` greift
    ohnehin).
- **Neu berechnet** wird bei: Abschliessen und Wiederöffnen eines Vorgängers (auch über
  «Alle mit abschliessen», über Regeln und über das Diktat samt Rückgängig), Anlegen, Ändern und
  Löschen einer Kante, Löschen und Wiederherstellen eines Vorgängers aus dem Papierkorb.
  Ein Helfer `recomputeReadiness(successorIds)` im `TasksService`, in derselben Transaktion.
- Reine Rechnung in UTC (Dauer in Minuten), daher keine Probleme mit der Zeitumstellung. Angezeigt
  wird in Europe/Zurich.

### 6.3 Zustand «wartet»

- Neuer Grund `WAITING_UNTIL` neben `BLOCKED_BY_DEPENDENCY`: Ein Schritt mit `ready_at > now` ist
  gesperrt wie heute ein blockierter (kein Statuswechsel auf «in Arbeit», Abschliessen mit
  Rückfrage «Erst ab 11:10 bereit. Trotzdem erledigen?»). Die Meldung nennt die Uhrzeit.
- Abhaken trotzdem ist erlaubt (die Maschine war früher fertig). Es gibt keine harte Sperre beim
  Abschliessen, nur beim Wechsel auf «in Arbeit» genügt ein Hinweis.
- Weiterhin **keine** Datumsfolgen, keine Aktivierungsautomatik.

### 6.4 Benachrichtigung «bereit»

- Wird `ready_at` gesetzt und liegt es in der Zukunft, legt der Server einen pg-boss-Auftrag
  `task-ready` mit `startAfter = ready_at` an (Schlüssel `task-ready:<taskId>`, ersetzt einen
  vorhandenen). Wird `ready_at` NULL oder ändert es sich, wird der Auftrag ersetzt bzw. gestrichen;
  der Auftrag prüft beim Lauf zusätzlich, ob `ready_at` noch stimmt (sonst nichts tun).
- Der Auftrag schreibt eine Benachrichtigung (bestehende Tabelle `notifications`), Text:
  «Wäsche waschen: ‹In den Trockner› ist bereit». Einstellbar unter Einstellungen →
  Benachrichtigungen («Schritt bereit», Standard an).
- **Grenze:** nur in der App. Das iPhone weckt erst Web-Push (Paket P5, eigener Entscheid).

### 6.5 Ablaufvorlagen (Vertragsänderung, keine Datenwanderung)

> Gebaut am 25.12.2026, massgebend ist Abschnitt 19.

- Vorlage TASK nutzt `template_items`: das Wurzel-Item (wie heute) und Kind-Items mit
  `parentItemId = Wurzel` und `position`.
- Payload eines Kind-Items: die bestehenden schreibbaren Aufgabenfelder (Titel, Notiz,
  `estimatedDurationMinutes`, Orte) plus neu `afterPrevious: boolean` und
  `waitMinutesAfterPrevious: int | null`.
- Mehrere Vorgänger bildet die Vorlage bewusst nicht ab (nur «nach vorherigem»). Wer Zweige
  braucht, setzt sie nach dem Anwenden.
- `tasks.template_id uuid NULL` (FK `templates`, `ON DELETE SET NULL`), Migration `…-TaskTemplate`:
  die Elternaufgabe merkt sich ihre Herkunft, für Wiederholung und den Diktat-Vorschlag.
- **Anwenden** erzeugt in einer Transaktion: Elternaufgabe, Schritte nach `position`, Kanten mit
  `wait_minutes`. Dauer je Schritt aus der Vorlage.

### 6.6 Wiederholung eines Ablaufs

> Gebaut am 25.12.2026, massgebend ist Abschnitt 19. Anders als unten kommen nur die Schritte aus der
> Vorlage; die Felder der Aufgabe selbst kommen wie bisher aus der Serie.

- Hat eine Elternaufgabe `template_id` und eine Wiederholung nach Erledigung, baut
  `task-series.service.ts` den Nachfolger **aus der Vorlage** neu auf (Eltern + Schritte + Kanten),
  statt nur die Elternzeile zu kopieren. Ohne `template_id` bleibt es wie heute (Schritte werden
  nicht kopiert; die Oberfläche weist darauf hin: «Schritte werden bei der Wiederholung nicht
  übernommen. Als Vorlage speichern?»).
- Ändert sich die Vorlage, werden laufende Instanzen nicht angepasst; der nächste Nachfolger nimmt
  den neuen Stand.

### 6.7 Selbstabschluss

- Wird der **letzte offene Schritt** einer Elternaufgabe mit mindestens einer Kante zwischen ihren
  Schritten erledigt, schliesst der Server die Elternaufgabe mit (gleiche Transaktion, eigener
  Verlaufseintrag «automatisch abgeschlossen»). Wiederöffnen eines Schritts öffnet die Eltern
  wieder, wenn sie automatisch geschlossen wurde (Marke `auto_completed boolean` in der
  Aktivität, keine eigene Spalte nötig; sonst `tasks.completed_by_steps boolean`).
- Checklisten (ohne Kanten) bleiben wie heute.

### 6.8 Was sich nicht ändert

- Eine Ebene Unteraufgaben (Trigger bleibt).
- `earliestStartAt`, `latestStartAt`, `latestEndAt` tagesgenau.
- Keine Verknüpfung Artikel ↔ Aufgabe im ersten Wurf (siehe Entscheid 9).
- Keine Projekte, kein neuer Bereich in der Navigation.
- Regeln und «Danach» bleiben, wie sie sind.

---

## 7. Bedienung je Gerät

### 7.1 Schritte bearbeiten (`SubtaskPanel.vue`)

Handy und Computer gleich:

- Ein Tipp auf den Schritttitel öffnet die **normale Aufgaben-Detailansicht** (Dauer, Datum, Orte,
  Notiz wiederverwendet; das Panel bekommt kein eigenes Formular). Zurück führt zur Elternaufgabe.
- Je Schritt ab dem zweiten ein kleiner Schalter **«nach vorherigem»**: setzt bzw. entfernt die
  Kante zum vorherigen Geschwister (nach Sortierung). Ist sie gesetzt, erscheint daneben
  **«Wartezeit»** mit Schnellwahl `–` / 30 / 60 / 90 / 120 Min. / frei.
- Umsortieren per Ziehen gibt es schon. Kanten folgen der Sortierung **nicht** automatisch; nach
  dem Ziehen zeigt das Panel einen Hinweis, wenn eine Kante nun «rückwärts» zeigt.
- Mehrere Vorgänger und Kanten zu nicht benachbarten Schritten gehen über das bestehende
  «Blockiert von» in der Detailansicht des Schritts.
- Kopf des Panels: «4 Schritte · noch 35 Min. aktiv» (Summe der geschätzten Dauer der offenen
  Schritte; Wartezeiten nicht mitgezählt).
- Menü der Elternaufgabe: **«Als Vorlage speichern»** (nur mit Schritten).

### 7.2 Liste (`ListView.vue`, `TaskRow.vue`)

- Elternzeile eines Ablaufs/Vorhabens zeigt statt «2/5 Unteraufgaben» den **nächsten Schritt**:
  «Schritt 2/3: In den Trockner · ab 11:10» bzw. «· jetzt» bzw. «läuft bis 11:10». Bei mehreren
  bereiten Schritten: «2 Schritte bereit».
- Checklisten: unverändert «2/5».
- Schritte bleiben eingerückt wie heute; wartende Schritte gedämpft mit «ab 11:10» bzw.
  «nach: Planen».

### 7.3 Aktuell (`TodayView.vue`)

- Je laufender Wartezeit eine ruhige Zeile: **«Wäsche waschen · läuft bis 11:10 · danach: In den
  Trockner»** (auf dem Handy zweizeilig; ab `md` einzeilig). Unter 60 Minuten zusätzlich «noch
  47 Min.», ohne sekündliches Ticken (Aktualisierung jede Minute).
- Ab `ready_at` steht der Schritt selbst oben als normale Zeile, mit dem Elterntitel als Untertitel.
- Bereite Schritte eines Vorhabens ohne Wartezeit erscheinen nur, wenn sie ein Datum heute oder
  morgen haben (wie andere Aufgaben); wartende Schritte nie.

### 7.4 Kalender und «Zu planen» (`PlanningPanel.vue`)

- Für Eltern mit Schritten zeigt «Zu planen» die **bereiten, offenen Schritte** statt der
  Elternaufgabe (Ausnahme in `topLevelOnly`). Checklisten bleiben wie heute (Eltern wird geplant).
- Keine Kalenderobjekte für Wartezeiten. Später optional eine rein abgeleitete, gestreifte
  Einblendung (Paket P6).

### 7.5 Board (`BoardView.vue`)

- Nur Computer und Tablet (auf dem Handy gibt es kein Kanban mehr). Karte der Elternaufgabe mit
  derselben Zeile «nächster Schritt»; keine Schrittkarten.

### 7.6 Vervollständigen

- Unverändert: nur Elternaufgaben. Bei Schritten keine Nachfragen (sonst zu laut).

### 7.7 Erfassen von Hand («+ Neu» → Manuell → Aufgabe)

- Die bestehende Vorlagenwahl bietet Ablaufvorlagen mit an, erkennbar an «3 Schritte».
- Ausgewählt → Formular zeigt die Schritte als kurze, schreibgeschützte Liste; Speichern legt alles
  an.

---

## 8. Diktat

**Gebaut am 25.12.2026 (P4).** Es gilt Abschnitt 20; wo er abweicht, ist dieser Abschnitt überholt.

**Stand 24.12.2026:** Die Textliste `steps` ist gebaut (Abschnitt 16): eine Aufgabe trägt ihre
Schritte selbst, statt dass jeder Schritt ein eigener Eintrag mit gemeinsamem Gruppennamen ist. Der
frühere Entwurf mit `group` und `afterPrevious` je Eintrag ist damit **abgelöst**; es soll keine
zwei Wege für dasselbe geben. P4 ergänzt nur, was `steps` nicht sagt: Reihenfolge und Wartezeit.

### 8.1 Schema-Änderung (27 → 29 Eigenschaften, kein neues Objekt, kein Enum)

Am Wire-Eintrag in `backend/src/dictation/dictation-model-schema.ts`, beide **nicht nullbar**:

| Feld           | Typ       | Bedeutung                                                                                                                      |
| -------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `stepsInOrder` | boolean   | Die Schritte in `steps` kommen ausdrücklich nacheinander («zuerst … dann …»). Gilt für die ganze Liste.                        |
| `stepWaits`    | integer[] | Gesagte Wartezeit in Minuten **nach** dem Schritt an derselben Stelle von `steps`, sonst 0; ohne Wartezeiten eine leere Liste. |

- Die Wartezeit steht am Schritt, bei dem sie gesagt wird. Der Server legt sie auf die Kante i → i+1;
  nach dem letzten Schritt verfällt sie mit Hinweis auf der Karte.
- Ist `stepWaits` kürzer als `steps`, gilt für den Rest 0; Überzähliges verfällt mit Hinweis.
- Einzelne freie Schritte in einer sonst geordneten Liste kennt das Diktat nicht; die Kante löst man in
  der Prüfliste.
- **Gate vor dem Bau:** die erweiterte Grammatik einmal gegen die API kompilieren lassen (ein
  Aufruf, kleine Kosten, nur mit Ja) und den Hash-Test in `dictation-model-schema.spec.ts`
  nachziehen.
- **Rückfall**, falls die Grammatik zu gross wird: nur `stepWaits`. Die Reihenfolge ist dann implizit,
  sobald eine Wartezeit grösser 0 vorkommt; sonst setzt man sie in der Prüfliste.
- CHANGE-Einträge setzen die zwei Felder nie (Prompt-Regel; der Server ignoriert sie dort). An
  Bestehendes hängt das Diktat weiter nur Schritte ohne Kanten an.

### 8.2 Prompt-Regeln (zusätzlich; der Abschnitt «Unteraufgaben (steps)» bleibt unverändert)

- «Setze `stepsInOrder` nur bei ausdrücklicher Reihenfolge der Schritte (zuerst, dann, danach,
  anschliessend, sobald, wenn … fertig). Bei ‹und›, ‹irgendwann›, ‹auch noch› bleibt es false.»
- «‹Läuft 90 Minuten›, ‹warten›, ‹trocknen lassen› ist kein eigener Schritt, sondern steht in
  `stepWaits` beim Schritt davor. Erfinde keine Wartezeiten.»
- Eine Frist für das Ganze gehört wie schon gebaut zur Aufgabe selbst.
- «Muss die Person für ein Vorhaben etwas einkaufen, ist der Gang ein Schritt (‹Einkauf Baumarkt›),
  und die genannten Dinge sind zusätzlich einzelne PURCHASE mit diesem Ort.»

### 8.3 Server (Commit)

- Aufgabe und Schritte legt das Übernehmen schon heute in einer Transaktion an
  (`dictation-commit.service.ts`). P4 ergänzt dort die Kanten zwischen aufeinanderfolgenden Schritten
  samt `wait_minutes`. Neu im Entwurf der Aufgabenkarte: `stepsInOrder` und `stepWaits`, neben `steps`.
- Ein Schritt «Einkauf ‹Ort›», zu dem dasselbe Diktat Besorgungen mit genau diesem Ort nennt, wird als
  Gang-Aufgabe mit `shopId` angelegt. Die Besorgungen bleiben eigene Karten. Ohne Treffer bleibt er
  ein gewöhnlicher Schritt.
- Ein EVENT bleibt ein Termin (kein Schritt, keine Kante).
- **Vorlagenabgleich:** Ein TASK ohne `steps`, dessen Titel normalisiert (Kleinschreibung, ohne
  Artikel, «ss») dem Namen einer Ablaufvorlage entspricht, bekommt auf der Karte den Schalter
  **«Vorlage ‹Wäsche waschen› verwenden (3 Schritte)»**. Bei exaktem Treffer standardmässig an,
  bei Teiltreffer aus (Entscheid 5). Den Vorschlag macht der Server, nicht das Modell;
  «nur was gesagt wurde» bleibt gewahrt.
- Eine Uhrzeit bei TASK bleibt der Hinweis `TASK_TIME`; im ersten Wurf kein automatischer Zeitblock
  für Schritt 1.

### 8.4 Prüfliste

- **Eine Karte** je Vorhaben, wie gebaut: Titel, darunter die Schritte, bearbeitbar in
  `DictationStepsField.vue`, und «Als eigene Aufgaben» zum Auflösen. P4 ergänzt den Schalter «nach
  vorherigem» und «danach 90 Min. warten» je Zeile, beides antippbar zum Ändern.
- Vorlagen-Schalter auf einer einzelnen TASK-Karte, darunter aufklappbar die Schritte der Vorlage.

### 8.5 Beispiele: Diktat → Karten

**Wäsche, erstes Mal.** Diktat: «Wäsche waschen: zuerst Maschine füllen und starten, die läuft
anderthalb Stunden, dann in den Trockner, der braucht zwei Stunden, danach zusammenlegen.»

Ein TASK «Wäsche waschen»: `steps` [Maschine füllen und starten, In den Trockner, Zusammenlegen],
`stepsInOrder` true, `stepWaits` [90, 120, 0]. Ergebnis: Elternaufgabe, drei Schritte, Kanten
0→1 (90) und 1→2 (120).

Ablauf: Schritt 0 um 09:40 abgehakt → «In den Trockner» bereit ab 11:10, Aktuell zeigt «Wäsche
waschen · läuft bis 11:10 · danach: In den Trockner». Um 11:10 Benachrichtigung, der Schritt steht
oben. Um 11:20 abgehakt → «Zusammenlegen» ab 13:20. Um 13:45 abgehakt → Elternaufgabe schliesst
sich selbst, Toast mit Rückgängig, darunter «Als Vorlage speichern».

**Wäsche, später.** Diktat: «Morgen Wäsche waschen.» → ein TASK «Wäsche waschen», morgen. Der
Server findet die Vorlage, der Schalter «Vorlage ‹Wäsche waschen› verwenden (3 Schritte)» ist an.
Übernommen wird Eltern + drei Schritte + zwei Kanten, Datum an der Elternaufgabe.

**Kabel.** Diktat: «Kabel vom Wohnzimmer ins Esszimmer verlegen: zuerst plane ich das, dann fahre
ich in den Baumarkt und kaufe Kabelkanäle und Zubehör, dann montiere ich den Kanal und verlege das
Kabel, bis Ende Januar.»

- TASK «Kabel ins Esszimmer verlegen», bis 31.01.: `steps` [Planen, Einkauf Baumarkt, Kabelkanal
  montieren, Kabel verlegen], `stepsInOrder` true.
- PURCHASE «Kabelkanäle» und PURCHASE «Zubehör», je Ort Baumarkt.

Server: Elternaufgabe mit den Schritten Planen → «Einkauf Baumarkt» (Gang, `shopId` Baumarkt) →
Kabelkanal montieren → Kabel verlegen. Die zwei Besorgungen stehen beim Baumarkt. «Montieren» ist
blockiert bis zum Gang. «Zubehör» ist vage; die Karte ist bearbeitbar.

**Negativfall.** Diktat: «Wäsche waschen und dann Milch kaufen.» → zwei lose Einträge, `steps` leer
(zwei unabhängige Dinge).

### 8.6 Messreihe

- Version 6 des Datensatzes enthält schon elf Fälle zu `steps` (d53 bis d63, fünf davon negativ). P4
  ergänzt in Version 7: Wäsche mit und ohne Wartezeiten, Kabel mit Einkauf, geordnete gegen lose
  Aufzählung.
- Fixtures und Fake des Diktats um die zwei Felder ergänzen.
- Ein Messlauf nach P4, nur mit Ja (Kosten).

---

## 9. Diktate aufbewahren

Bis zum 24.12.2026 galt bewusst **«nie Diktattext auf dem Server»** (`entwurf-diktat.md`, `spec-diktat.md`).
Der Nutzer hat das am 24.12.2026 ausdrücklich aufgehoben (Entscheid 6, Abschnitt 14).

### 9.1 Schalter (standardmässig ein)

- Einstellungen → Erfassen: Schalter **«Diktate zum Verbessern aufbewahren»**, Standard **ein**
  (Entscheid vom 24.12.2026), je Person abschaltbar, mit Hinweistext, was gespeichert wird und wie
  lange. Aufbewahrt wird ab dem Ausrollen von P0; frühere Diktate gibt es nicht.
- Zusätzlich in der Prüfliste (Menü «…») der Knopf **«Schlecht erkannt – aufbewahren»** für genau
  dieses eine Diktat, auch bei ausgeschaltetem Schalter, mit optionaler kurzer Notiz.

### 9.2 Umfang (neue Tabelle `dictation_samples`, Migration `…-DictationSamples`)

| Spalte                                               | Inhalt                                                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `id`, `tenant_id`, `created_at`                      | wie üblich                                                                                                    |
| `dictation_id`                                       | Bezug auf den Durchgang (`dictation_runs` bleibt inhaltsfrei)                                                 |
| `text`                                               | Volltext, vom Gerät beim Übernehmen bzw. Verwerfen mitgeschickt                                               |
| `reference_at`, `time_zone`                          | Bezugszeit und Zeitzone (für Datumsangaben wie «morgen»)                                                      |
| `model`, `prompt_hash`, `schema_hash`, `app_version` | zur Zuordnung zu einer Prompt-Fassung                                                                         |
| `model_output jsonb`                                 | rohe `entries` des Modells                                                                                    |
| `outcome jsonb`                                      | je Karte: `kept` (unverändert), `edited` (Felder vorher/nachher), `discarded`; dazu Gruppen- und Vorlagenwahl |
| `note text NULL`                                     | Notiz der Person                                                                                              |
| `keep boolean`                                       | «Behalten»: nicht automatisch löschen                                                                         |
| `source`                                             | `setting` (Schalter) oder `manual` (Knopf)                                                                    |

- Geschrieben wird **einmal am Ende des Durchgangs** (Übernehmen oder alles Verwerfen), nicht beim
  Aufteilen. Text, der nie übernommen oder verworfen wird, landet nicht dort.
- Inhalt nie ins Protokoll und nicht in `dictation_runs`.
- Neuer Endpunkt `POST /api/v1/dictation/samples` (bzw. ein Feld `sample` im bestehenden
  Commit-Request), nur wenn der Schalter an ist oder der Knopf gedrückt wurde.

### 9.3 Aufbewahrungsdauer

- Standard **90 Tage**, wählbar 30 / 90 / 365. Der bestehende stündliche Aufräumauftrag löscht
  ältere Proben; mit «Behalten» markierte bleiben, bis sie gelöscht werden.
- Beim Ausschalten fragt die App: «Vorhandene 23 Diktate löschen?» (Ja / Behalten).

### 9.4 Ansicht

- Einstellungen → Erfassen → **«Aufbewahrte Diktate»**:
  - Liste mit Datum, Textanfang (60 Zeichen) und Kennzeichen («2 bearbeitet, 1 verworfen»).
  - Detail: Volltext, daneben bzw. darunter (Handy) Modell gegen Übernommen je Karte.
  - Aktionen: «Löschen», «Behalten», «Als Messfall markieren», oben «Alle löschen».

### 9.5 Export ins Eval-Dataset

- Skript `backend/scripts/dictation-eval/export-samples.ts` liest die als Messfall markierten
  Proben und schreibt sie im Format `{id, title, text, focus: [], expected}` in die
  **gitignorierte** `backend/scripts/dictation-eval/dataset.local.json`. `expected` entsteht aus
  dem übernommenen Endstand; verworfene Karten fallen weg.
- Der Eval-Läufer liest `dataset.json` und, falls vorhanden, `dataset.local.json`.
- Ins eingecheckte `dataset.json` kommt nichts automatisch, nur von Hand und **anonymisiert**
  (Namen, Adressen, Orte ersetzen), weil das Repo echte Daten sonst dauerhaft enthielte.
- Alternativ ein Download «Als Messfälle exportieren» in der Ansicht (gleiches Format), falls das
  Skript den Server-Zugang nicht hat (Betrieb in Portainer).

### 9.6 Datenschutz

- Selbst gehostet, eine Person; die Daten verlassen den eigenen Server nicht (der Text ging beim
  Aufteilen ohnehin schon an Anthropic; das bleibt wie heute).
- Die Proben landen in den **Datenbank-Sicherungen** bis zu deren Rotation. Das steht im
  Hinweistext und in `docs/betrieb.md`.
- Löschen in der Ansicht ist endgültig (kein Papierkorb).
- Andere Personen im Mandanten sehen nur ihre eigenen Proben (Spalte `user_id`), falls es je mehrere
  gibt.

---

## 10. Pakete, Reihenfolge, Aufwand

Jedes Paket kann allein ausgeliefert werden. Aufwand inkl. Tests.

| Paket                                  | Inhalt                                                                                                                                                                                                                                                                                     | Aufwand     |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| **P0** Diktate aufbewahren             | `dictation_samples`, Schalter und Knopf, Senden am Ende des Durchgangs, Aufräumen, Ansicht in den Einstellungen, Export-Skript und `dataset.local.json`, Eval-Läufer liest beide, Hinweis in `betrieb.md`                                                                                  | 2–3 Tage    |
| **P1** Schritte-Grundlage              | Tipp auf Schritt → Detailansicht, Schalter «nach vorherigem», Dauer-Summe, «nächster Schritt» in Liste und Board, Planen-Ausnahme, Selbstabschluss mit Rückgängig. Danach ist Muster B ohne Diktat brauchbar                                                                               | 3 Tage      |
| **P2** Wartezeit                       | `wait_minutes`, `ready_at` mit `recomputeReadiness`, `WAITING_UNTIL`, pg-boss-Auftrag «bereit», Aktuell-Zeile «läuft bis …», Schnellwahl, Wiederöffnen, Papierkorb, Diktat-Rückgängig, API-Tests                                                                                           | 3–4 Tage    |
| **P3** Ablaufvorlagen und Wiederholung | `template_items`-Vertrag, Anwenden in einer Transaktion, «Als Vorlage speichern», Auswahl unter Manuell, `tasks.template_id`, Neuaufbau des Nachfolgers in `task-series.service.ts`                                                                                                        | 2–3 Tage    |
| **P4** Diktat                          | Baut auf `steps` auf (gebaut, Abschnitt 16). Gate: Grammatik messen (mit Ja), dann `stepsInOrder` und `stepWaits`, Prompt, Kanten und Gang-Schritt beim Übernehmen, Schalter je Schritt in der Prüfliste, Vorlagenabgleich, Fixtures und Fake, `dataset.json` Version 7, Messlauf (mit Ja) | 3–4 Tage    |
| **P5** Web-Push (eigener Entscheid)    | VAPID-Schlüssel, Service Worker, Abo je Gerät, Einstellungen; nutzt auch Termin-Erinnerungen. iPhone nur als installierte PWA ab iOS 16.4                                                                                                                                                  | 3–4 Tage    |
| **P6** später, optional                | `procurement_items.task_id` (freiwillig) und «Gang abschliessen?», abgeleitete Einblendung der Wartezeit im Kalender, Kanten per Ziehen auf dem Computer                                                                                                                                   | je 1–2 Tage |

Summe P0–P4 etwa **14–18 Tage**, mit P5 etwa 18–22.

Reihenfolge: **P0 → P1 → P2 → P3 → P4**, P5 kann direkt nach P2 kommen. P0 zuerst, weil es klein
ist, nichts voraussetzt und ein bis zwei Wochen echte mehrteilige Diktate liefert, bevor das
Diktat-Schema (P4) gebaut wird. P4 setzt P1–P3 voraus (sonst gibt es nichts, worauf die Reihenfolge
abgebildet wird); der Vorlagenabgleich in P4 setzt P3 voraus.

---

## 11. Risiken

1. **Grammatik-Grenze des Diktats:** Schalter und Zahlenliste gelten als billig, gemessen ist es
   nicht. Erst ein Aufruf beweist es (mit Ja). Rückfall auf ein Feld ist definiert.
2. **Übergruppierung durch das Modell:** lose Aufzählungen mit «dann» werden zu Schritten einer Aufgabe.
   Abhilfe: Prompt-Regel mit Negativbeispiel, Negativfälle in der Messreihe (d58 bis d61), «Als
   eigene Aufgaben» in der Prüfliste (alles gebaut).
3. **Zwei Zeitbegriffe:** `ready_at` (minutengenau, abgeleitet) neben `earliestStartAt`
   (tagesgenau, von Hand). Klar benennen, nie mischen, in der Oberfläche unterschiedlich beschriften
   («ab 11:10» gegen «frühestens Mo 28.12.»).
4. **Neuberechnung von `ready_at` an vielen Stellen** (Abschliessen, Wiederöffnen, Regeln, Diktat
   samt Rückgängig, Papierkorb, Kantenänderung). Ein vergessener Pfad lässt einen Schritt falsch
   warten. Abhilfe: ein einziger Helfer, API-Tests je Pfad.
5. **Erinnerung nur in der App:** «Waschmaschine fertig» weckt das iPhone nicht, solange P5 fehlt.
   Das muss vor P2 klar sein.
6. **Selbstabschluss** darf normale Checklisten nicht verändern; er gilt nur bei Kanten zwischen
   Schritten. Tests für beide Fälle.
7. **Vorlagen und laufende Instanzen:** Ändert sich eine Vorlage, bleiben laufende Abläufe wie sie
   sind. Gewollt, kann aber überraschen.
8. **Eine Ebene:** Tiefere Vorhaben gehen nicht. Bewusst, im Einklang mit der Entfernung der
   Projekte.
9. **Datenschutz beim Aufbewahren:** echte Diktate in Sicherungen und, falls von Hand übernommen,
   im Repo. Abhilfe: Schalter, Ablauf nach 90 Tagen, Löschen, gitignorierte lokale Datei, Anonymisieren vor dem Einchecken.
10. **Gemischte Schrittarten** nur über Gänge: ein Termin als Schritt ist im ersten Wurf kein
    Schritt (nur Hinweis «gehört zu»). Reicht für die Beispiele.

---

## 12. Auswirkungen auf bestehende Dokumente

- `docs/entwurf-diktat.md` und `docs/spec-diktat.md`: Grundsatz «nie Diktattext» um die Ausnahme
  Aufbewahrung (standardmässig ein) und Knopf ergänzen (nach Entscheid 6).
- `docs/betrieb.md`: Proben in Sicherungen, Export-Skript, `dataset.local.json`.
- `backend/scripts/dictation-eval/README.md`: zweite Datei, Version 6.
- `contracts/templates.ts`: Kommentar «Platz für Ablaufvorlagen» wird eingelöst.

---

## 13. Offene Entscheide (für Luca)

Je eine Frage mit Empfehlung. Ohne Antwort gilt die Empfehlung.

1. **Grundstruktur:** (a) Elternaufgabe mit einer Ebene Schritten; (b) eigene Klammer «Vorhaben»
   mit gemischten Schrittarten (nimmt die Entfernung der Projekte teilweise zurück, deutlich mehr
   Aufwand). — Empfehlung: **(a)**.
2. **Wartezeit sichtbar machen:** (a) nur Aktuell-Zeile «läuft bis …» plus Benachrichtigung, kein
   Kalenderobjekt; (b) automatischer Termin «belegt keine Zeit» im Kalender; (c) automatische
   Zeitplanung aller Schritte mit Nachrücken. — Empfehlung: **(a)**.
3. **Letzter Schritt erledigt:** (a) Ablauf/Vorhaben schliesst sich selbst, mit Rückgängig, nur bei
   Eltern mit Kanten; (b) Rückfrage; (c) wie heute nichts. — Empfehlung: **(a)**.
4. **Wiederholung von Abläufen:** (a) über die Vorlage (Nachfolger samt Schritten neu aufgebaut);
   (b) Abläufe zunächst nicht wiederholbar. — Empfehlung: **(a)**, in P3.
5. **Vorlagenvorschlag im Diktat:** (a) bei exaktem Titeltreffer standardmässig an, sonst aus;
   (b) immer aus. — Empfehlung: **(a)**.
6. **Diktate aufbewahren:** Opt-in standardmässig aus, plus Einzelknopf «Schlecht erkannt –
   aufbewahren»; Aufbewahrung 90 Tage (wählbar 30/90/365); Export nur in eine lokale,
   gitignorierte Datei. Hebt «nie Diktattext auf dem Server» auf. — Empfehlung: **ja, so**.
7. **Web-Push:** (a) eigenes Paket direkt nach P2; (b) später. Das iPhone braucht dafür die
   installierte PWA. — Empfehlung: **(a)**.
8. **Reihenfolge:** (a) P0 zuerst, um ein bis zwei Wochen echte Diktate zu sammeln; (b) direkt mit
   P1 beginnen. — Empfehlung: **(a)**.
9. **Artikel mit Gang oder Schritt verknüpfen:** (a) später und freiwillig (P6); (b) schon im ersten
   Wurf. — Empfehlung: **(a)**.
10. **Grammatik-Messung gegen die API vor P4** (einmalig, kleine Kosten): — Empfehlung: **ja, als
    Gate**.
11. **Höchste Wartezeit:** (a) eine Woche (10080 Min., auch Trocknen/Aushärten); (b) ein Tag.
    — Empfehlung: **(a)**.
12. **Wartender Schritt trotzdem abhaken:** (a) erlaubt mit Rückfrage «Erst ab 11:10 bereit»;
    (b) gesperrt bis `ready_at`. — Empfehlung: **(a)**.

---

## 14. Festgelegt (24.12.2026)

Geht den Empfehlungen in Abschnitt 13 vor, wo sie abweichen.

- **Entscheid 6, Diktate aufbewahren:** ja, und **standardmässig ein** (Empfehlung war aus).
  90 Tage, Ansicht, Löschen, Knopf und Export wie in Abschnitt 9.
- **Entscheid 7, Web-Push:** **aktuell nicht**. P5 entfällt vorerst; «bereit» erscheint nur in der
  App.
- **Entscheid 8, Reihenfolge:** P0 → P1 → P2 → P3 → P4.
- Alle übrigen Entscheide: nach Empfehlung.
- Die Grammatik-Messung vor P4 (Entscheid 10) kostet Geld und braucht vorher ein eigenes Ja.

---

## 15. P0 wie gebaut (24.12.2026)

Migration `1788700000000-DictationSamples`. Abweichungen von Abschnitt 9 und Präzisierungen:

- **Eine Probe je Text** (`parse_id`), nicht je Prüfliste: Eine Prüfliste kann mehrere Diktate
  enthalten, ein Messfall braucht genau einen Text mit seinen Einträgen. `dictation_id` steht dabei.
- **Eigener Endpunkt** `POST /capture/dictation/samples`, kein Feld im Übernehmen. Das Gerät legt die
  Meldung in einen Postausgang (IndexedDB) und sendet im Hintergrund; ohne Empfang später, höchstens
  7 Tage lang. Nach «Verwerfen» erst, wenn «Rückgängig» vorbei ist.
- **Idempotenz** über `dictation_runs.sampled_at`: höchstens eine Probe je Lauf, auch dann nicht
  nochmals, wenn sie inzwischen gelöscht wurde.
- **`prompt_hash` und `schema_hash`** hält der Lauf beim Aufteilen fest (die Probe entsteht oft später,
  vielleicht nach einem Update). **`app_version` entfällt:** Die App kennt keine Version.
- Zusätzliche Spalten `eval_case` (Messfall; läuft wie «Behalten» nicht ab, unabhängig davon: Wer die
  Markierung zurücknimmt, für den gilt die Frist wieder) und `answer`. `tenant_id` heisst wie überall `workspace_id`.
- **Was als Korrektur zählt:** nur, was die Person ändert. Orte werden nach Name verglichen (ein neuer
  Ort, den eine andere Karte gerade angelegt hat, ist keine Korrektur); Marken, «wieder auf die
  Liste» und Tags bleiben aussen vor. Bearbeitet man eine Karte mit «eine Stunde später», rechnet die
  App die Verschiebung in feste Werte um; auch das zählt nicht (`toAdoptedSampleDraft`). Eine als Duplikat weggelassene Karte ist `discarded` mit Vermerk.
- **«Schlecht erkannt – aufbewahren»** steht je Text neben «Neu aufteilen» (ein Menü «…» gibt es in der
  Prüfliste nicht). Gespeichert wird am Ende, samt Korrekturen. «Neu aufteilen» selbst speichert nur
  so gemeldete Texte, weil der Durchgang dort weitergeht. Ein Tipp genügt; die Notiz ist freiwillig.
- **Verlorene Antwort:** Ist bei einer Karte ungewiss, ob sie angelegt wurde (`pendingCommit`), wird
  der Text nur aufbewahrt, wenn er ausdrücklich gemeldet ist; «verworfen» wäre vielleicht falsch.
- **Löschen:** «Alle löschen» und das Löschen nach dem Ausschalten leeren zuerst den Postausgang.
  Beides nimmt auch «Behalten» und Messfälle mit und sagt es. Eine kürzere Frist fragt nach, weil sie
  auch für schon Aufbewahrtes gilt.
- **Personenwechsel im selben Tab:** Der Zwischenspeicher der Abfragen wird beim Ab- und Anmelden
  geleert (`frontend/src/lib/person-cache.ts`).
- **«Antwort sagen»** wird mit aufbewahrt, bei «Übernehmen» und bei «Verwerfen» (`answer = true`), nach
  demselben Schalter. Nicht als Messfall (die KI kennt den Eintrag dort schon) und ohne eigenen Knopf
  «Schlecht erkannt». Weitertippen oder Abbrechen ohne «Verwerfen» speichert nichts.
- **Export:** Jeder Fall trägt einen eigenen `context` (Bezugszeit, Orte, Tags); ohne ihn rechneten
  Läufer und Bewerter «morgen» ab dem festen Tag der Messreihe. Ein Terminende, das die KI leer liess
  und die Person ergänzte, wird nicht erwartet (die KI darf keines erfinden); andere ergänzte Felder
  nennt `checkByHand`.
- **Protokoll:** TypeORM schreibt gescheiterte Abfragen samt Parametern; für die Diktat-Tabellen
  fallen die Parameter jetzt weg (`quiet-dictation-logger.ts`).
- **Nicht erfasst:** Texte, in denen die KI gar nichts fand (es gibt keine Prüfliste), und ein späteres
  «Rückgängig» übernommener Änderungen.

---

## 16. Unteraufgaben im Diktat, vorgezogen (24.12.2026)

Anlass (Luca): «Ich wollte mittels Diktat Unteraufgaben oder Punkte zu einer Aufgabe hinzufügen. Das
hat aber nicht geklappt. Er hat dies alles als eigene Aufgaben erkannt.» Bewilligt samt Messreihe.

- **Umfang:** neue Aufgabe mit Punkten und Punkte zu einer bestehenden Aufgabe. **Ohne** Reihenfolge
  zwischen den Punkten, Wartezeiten und Vorlagen (P1 bis P4).
- **Feld:** eine Textliste `steps` am Eintrag statt eines Gruppennamens je Schritt. Kleinste Änderung
  der Grammatik (59 Zeichen), keine Zuordnung über Namen, und Aufgabe und Punkte stehen auf einer Karte.
  Ein Punkt hat dafür nur einen Titel: Eigene Fristen, Orte und Dauern bleiben im Text.
- **Verhalten:** `docs/spec-diktat.md` (neue Aufgabe) und `docs/spec-diktat-aendern.md` (ergänzen,
  Rückgängig), je oberster Hinweis.
- **Messreihe vom 24.12.2026:** 57 von 63 Fällen ganz richtig, 917 von 929 Prüfungen, 0.56 $;
  Unteraufgaben (d53 bis d63) 10 von 11. Der eine Fehler ist der Hauptwunsch: d54 «Bei Ferien
  vorbereiten noch Reiseapotheke und Ladekabel dazu» kam als neue Aufgabe (ebenso d49 mit einem Ort).
- **Auffangnetz statt neuer Anleitung:** Der Server kennt die offenen Aufgaben, die KI nicht. Stimmt der
  Titel genau und ist sonst nichts gesagt, wird daraus die Änderungskarte; sonst hilft der Knopf «Zu
  ‹Titel› hinzufügen». Weicht der Titel ab, bleibt es eine neue Aufgabe: Raten wäre schlimmer.
- In der Oberfläche heissen die Punkte seit P1 überall **«Schritte»**, auch in der Prüfliste, in
  Meldungen und in aufbewahrten Diktaten. Die Anleitung an die KI und die Messfälle sagen weiterhin
  «Unteraufgaben»: Im Diktat gilt beides.

---

## 17. P1 wie gebaut (24.12.2026)

Migration `1788710000000-CompletedBySteps`. **Ablauf** heisst eine Aufgabe mit mindestens einer
Abhängigkeit («Blockiert von») zwischen zwei ihrer Schritte, **Checkliste** eine ohne. **Bereit** ist ein
offener Schritt ohne offenen Blocker, auch wenn dieser kein Geschwister ist. Reine Logik in
`shared/src/tasks/steps.ts`, Texte der Oberfläche in `frontend/src/lib/steps.ts`.

**Selbstabschluss (6.7)**

- **Eigene Spalte** `tasks.completed_by_steps` statt einer Marke in der Aktivität: Sie entscheidet, ob
  das Wiederöffnen eines Schritts die Elternaufgabe mit öffnet. Von Hand Geschlossenes bleibt zu;
  Abschlüsse von vor der Migration gelten als von Hand gemacht.
- **Nur «erledigt» schliesst.** Wird der letzte offene Schritt gelöscht oder abgebrochen, bleibt die
  Elternaufgabe offen. Ebenso, wenn sie selbst noch auf etwas Offenes wartet.
- **Offenes darunter öffnet sie wieder**, wenn sie sich selbst geschlossen hat: Schritt wieder
  geöffnet, neu angelegt, umgehängt oder aus dem Papierkorb geholt.
- Ein Helfer für alle Wege (`settleParentWithin`), in der Transaktion des Schritts. Gesperrt wird
  immer zuerst die Elternaufgabe, dann der Schritt (`task-lock.ts`), auch im Diktat.
- **Gang als Schritt:** Erledigt seine Sendung ihn oder nimmt «doch nicht erledigt» das zurück, zieht
  die Elternaufgabe nach wie beim Häkchen. Ein eigener Hinweis dazu fehlt; «Rückgängig» an der
  Sendung nimmt beides zurück. Umbauten am Status-Set schliessen keine Elternaufgabe ab.
- **Umsortieren** sperrt jetzt ebenfalls zuerst die Aufgabe, dann die Reihenfolge ihrer Gruppe. Sonst
  verklemmte es sich mit einem gleichzeitigen Statuswechsel. Offen bleibt der seltene Fall, dass eine
  Gruppe eben neu verteilt wird.
- **Mittleren Schritt löschen:** Entschieden am 24.12.2026 und mit P2 gebaut: Bei A → B → C wartet C
  danach auf A (Abschnitt 18). Bleibt keine Abhängigkeit übrig, ist die Aufgabe wieder eine
  Checkliste und schliesst sich nicht selbst.
- **Nach «Rückgängig»** steht die Elternaufgabe auf dem ersten offenen Status, auch wenn sie vorher
  «In Arbeit» war, wie bei jedem Wiederöffnen.
- **Wiederholung:** Beim Selbstabschluss entsteht genau eine Folgeaufgabe, damals ohne Schritte (seit
  P3 mit denen der Vorlage, Abschnitt 19). Das Wiederöffnen legt sie in den Papierkorb, solange sie unberührt ist; sonst bleibt alles, wie
  es ist, und eine Meldung nennt den Grund (`SUCCESSOR_IN_USE`).
- **Behoben nebenbei:** Eine wiederkehrende Aufgabe über Statusfeld oder Board wieder zu öffnen
  scheiterte an der offenen Folgeaufgabe (500); jetzt wird diese wie beim Häkchen weggeräumt.
- **Erledigte Instanz nachträglich «abgebrochen»:** Die Folgeaufgabe bleibt, und die Serie läuft mit ihr
  weiter. Die abgebrochene Aufgabe tritt dafür aus der Serie aus.
- **Überholt durch P3** (Abschnitt 19, jeder Weg erzeugt sie): Wer eine wiederkehrende Aufgabe über Statusfeld oder Board auf «erledigt» stellt,
  bekommt keine Folgeaufgabe; das macht nur das Häkchen (und der Selbstabschluss).

**Oberfläche (7.1 bis 7.5)**

- **Schritt-Dialog:** Der Aufgabendialog öffnet sich ein zweites Mal über dem ersten, oben «Zurück zu
  ‹…›». Ungespeichertes an der Elternaufgabe bleibt stehen, Ungespeichertes am Schritt verfällt wie bei
  jedem Schliessen. Direkt geöffnet (Aktuell, Zu planen, Suche) steht «Schritt von ‹…›», ohne Link.
- **Felder folgen dem Server**, solange man sie nicht anfasst, und «Speichern» schickt nur Geändertes
  (`frontend/src/lib/task-form.ts`). Sonst überschriebe ein Dialog, der mit einem älteren Stand aufging,
  neuere Werte oder öffnete eine Aufgabe wieder, die sich inzwischen selbst geschlossen hat.
- **Kein Ziehen** im Panel (7.1 irrt), nur hoch/runter und Alt + ↑/↓.
- **Rückwärts zeigende Abhängigkeit:** Der Hinweis bleibt, bis sie behoben ist, und hat einen Knopf
  «Abhängigkeit lösen». Ohne ihn käme man nicht weiter, weil die umgekehrte einen Kreis ergäbe.
- **Kopf ohne «aktiv»:** «4 Schritte · noch 35 min»; fehlen Dauern, «noch mindestens 35 min, 1 ohne
  Dauer»; ohne jede Dauer nur die Anzahl.
- **Liste und Board** zeigen wie bisher nur die oberste Ebene (7.2 nennt eingerückte Schritte «wie
  heute», es gab sie aber nie). Der Titel der Elternaufgabe steht bei einem Schritt in «Aktuell», «Zu
  planen», Suche, Kalender, Briefing, Ladenmodus und bei den Vorschlägen von «Blockiert von»; «nach: ‹…›»
  im Aufgabendialog und im Ladenmodus. Sind alle offenen Schritte blockiert, heisst
  es «Kein Schritt bereit»; sind alle erledigt, wieder «3/3 Schritte».
- **«Zu planen»** (`forPlanning`): Sind alle offenen Schritte eines Ablaufs blockiert, erscheint weder
  er noch ein Schritt; sind alle erledigt und er selbst noch offen, erscheint er wieder. Ein Schritt ohne
  eigene Frist zeigt die der Elternaufgabe («Aufgabe bis ‹…›») und steht an deren Stelle in der Liste.
- **«Aktuell»** lässt blockierte Schritte weg (heute, morgen, überfällig), ebenso das Morgen-Briefing, das
  daraus entsteht. Das Kalenderfenster zeigt sie.
- **Meldung** «Alle Schritte erledigt», «‹Umzug› ist abgeschlossen.», mit «Rückgängig» (öffnet den Schritt und
  damit die Aufgabe). Im Diktat gilt dessen eigenes «Rückgängig».
- Ein abgebrochener Blocker blockiert auch in der Anzeige nicht mehr, wie schon auf dem Server.

---

## 18. P2 wie gebaut (24.12.2026)

Migration `1788720000000-DependencyWait`. **Blockiert** ist ein offener Schritt mit offenem Vorgänger,
**wartend** einer ohne offenen Vorgänger, dessen `ready_at` noch in der Zukunft liegt, sonst **bereit**.
Reine Logik in `shared/src/tasks/readiness.ts`, `steps.ts` und `bridges.ts`.

**Wartezeit und «bereit ab»**

- **Die Wartezeit gehört zur Abhängigkeit** (`task_dependencies.wait_minutes`, 1 Minute bis 7 Tage) und
  beginnt, wenn der Vorgänger erledigt wird.
- **`tasks.ready_at`** pflegt der Server (`recomputeReadiness`), in der Transaktion der Änderung und auf
  jedem Weg: das spätere Ende über alle erledigten Vorgänger mit Wartezeit. Anders als in 6.2 trägt ein
  Vorgänger ohne Wartezeit nichts bei. Solange einer offen ist, gibt es keine Uhrzeit.
- **Volle Minute, abgerundet:** «ab 11:10» stimmt um 11:10:00. Gerechnet wird in UTC, angezeigt in
  Europe/Zurich; 60 Minuten sind auch bei der Zeitumstellung 60 Minuten.
- **Abgebrochener Vorgänger:** sperrt nicht und trägt keine Wartezeit bei. Was nicht stattfand, läuft
  nicht. Es wird auch nichts überbrückt.
- **`ready_at` ist nie `earliestStartAt`.** Hat ein bereiter Schritt einen eigenen späteren Tag, gewinnt
  dieser: Er erscheint erst dann auf «Aktuell».
- **Selbstabschluss:** Eine Elternaufgabe, die selbst noch wartet, schliesst sich nicht von selbst ab.

**Abhaken vor der Zeit**

- 409 `WAITING_UNTIL` mit `readyAt`; `overrideDependencyLock` übergeht wie bisher offene Vorgänger und
  neu auch die Wartezeit. Reihenfolge der Rückfragen: offene Vorgänger, Wartezeit, offene Schritte. Was
  bestätigt ist, bleibt für die nächste Rückfrage bestätigt.
- Überall derselbe Satz «Erst ab 11:10 bereit. Trotzdem erledigen?» mit dem Knopf «Trotzdem
  erledigen»: Liste, «Aktuell», Schritte, Board und neu auch im Ladenmodus bei «Einkauf abschliessen»
  und beim Speichern im Aufgabendialog. Um 11:10 verschwindet er von selbst.
- **Offene Vorgänger:** Der Ladenmodus und der Aufgabendialog fragen neu auch hier, statt nur den Fehler
  zu zeigen, also auch bei Aufgaben ohne Wartezeit. Die Knöpfe heissen dort wie bisher («Trotzdem
  abschliessen», «verschieben», «speichern»), weil es auch um «in Arbeit» gehen kann.
- **«In Arbeit» ist nicht gesperrt** (anders als 6.3); eine Einblendung nennt die Uhrzeit.
- Eine Regel scheitert mit derselben Meldung im Protokoll, ein Diktat ebenso.
- **Das Zurücknehmen einer Regel** scheitert weder an der Uhr noch an einem offenen Vorgänger, denn der
  alte Stand galt schon einmal. Hatte die Regel eine erledigte Aufgabe geöffnet, gilt danach wieder
  der Zeitpunkt von damals (`automation_run_changes.completed_before`): Eine Wartezeit beginnt nicht von
  vorn. Das wirkt auch bei Aufgaben ohne Wartezeit. Läufe von vor der Migration kennen ihn nicht.

**Mittleren Schritt löschen (Entscheid vom 24.12.2026)**

- Bei A → B → C wartet C nach dem Löschen von B auf A: jeder Vorgänger mal jeder Nachfolger, nur unter
  Geschwistern. Die Wartezeit nach A geht mit über, die nach B entfällt; eine bestehende Abhängigkeit
  A → C wird nie kürzer. Es gilt für alle Löschwege.
- **Gedächtnis:** `task_dependency_bridges` hält fest, über welchen gelöschten Schritt eine Abhängigkeit
  führt, `is_own`, was der Nutzer selbst gesetzt hat. Wiederherstellen und jedes «Rückgängig» nehmen
  nur das Überbrückte zurück. Wer eine überbrückte Abhängigkeit ändert, macht sie zur eigenen; wer sie
  entfernt, bekommt sie nicht wieder.
- **Ganze Aufgabe löschen** überbrückt nichts. Zurück kommt nur, was mit ihr gelöscht wurde; ein früher
  einzeln gelöschter Schritt bleibt neu im Papierkorb, sonst wäre der Ablauf ein anderer. **Endgültig löschen** macht die Überbrückung dauerhaft;
  bei ungewöhnlicher Reihenfolge kann eine überzählige Abhängigkeit bleiben, die am Ablauf nichts ändert.
- Der Hinweis unter den Schritten kommt aus dem neuen Stand: «‹C› wartet jetzt auf ‹A›.», «‹C› ist ab
  11:10 bereit.», «‹C› ist jetzt bereit.» oder wie bisher «‹C› wartet nicht mehr auf ‹B›.».

**Graph-Sperre:** Wer mehr als eine Aufgabe schreibt, nimmt zuerst eine Sperre je Mandant
(`lockTaskGraph`). Reihenfolge: Graph → Aufgaben → Reihenfolge → Termin → Sendung → Artikel. Folge:
Zwei Diktate desselben Mandanten werden nacheinander übernommen.

**Meldung «Schritt bereit»**

- Ein Auftrag `task-ready` auf die Minute, dazu als Netz der Durchlauf der Erinnerungen jede Minute.
  Einmalig macht sie `tasks.ready_notice`. Aufträge werden nicht zurückgezogen (anders als 6.4): Stimmt
  `ready_at` nicht mehr, tut ein alter nichts.
- Art `REMINDER`, Text «Wäsche waschen: «In den Trockner» ist bereit». Nach mehr als 24 Stunden, bei
  schon abgelaufener Wartezeit und ohne Wartezeit kommt keine. Nur in der App; das iPhone wird nicht
  geweckt.
- Ausgeschaltet laden offene Ansichten trotzdem neu.

**Oberfläche**

- **Eine Formulierung am Schritt:** «ab 11:10», an einem anderen Tag «ab Fr. 25.12., 08:10». «läuft bis
  11:10» steht nur in der Zeile auf «Aktuell»: Dort ist die Wartezeit selbst gemeint.
- **Auswahl «Wartezeit nach ‹Waschen›»** (`WaitPicker.vue`): keine, 30 min, 1 h, 1 h 30 min, 2 h,
  «andere …» mit Zahl und Minuten/Stunden/Tagen («1,5» Stunden geht). Dasselbe Feld neben «nach vorherigem»
  (dort kurz «Wartezeit», und ohne die Zeile «nach: …», wenn nur der Schritt darüber gemeint ist) und unter
  «Blockiert von»; nur dort sind Wartezeiten nach nicht direkt vorherigen Schritten änderbar. Darunter
  steht im Dialog der wartenden Aufgabe «Bereit ab 11:10.».
- **Liste und Board:** «Schritt 2/3: In den Trockner · ab 11:10», wenn kein Schritt bereit ist. Wird es
  eng, kürzt sich der Titel, nie die Uhrzeit. Wartende zählen nicht zu «2 Schritte bereit». Aufgaben ohne
  Elternaufgabe bleiben in der Liste sichtbar, gedämpft mit «ab 11:10».
- **«Aktuell»:** je laufender Wartezeit eine ruhige Zeile, unter 60 Minuten mit «noch 47 min». Endet sie
  erst nach morgen, steht sie dort nicht, weil «Aktuell» nur heute und morgen zeigt; Liste, Board und
  Aufgabe nennen sie. Ist die Zeit um, steht der Schritt unter «Heute fällig und bereit».
- **«Zu planen»** und das Briefing lassen wartende Schritte weg, der Ladenmodus zeigt sie gedämpft, der
  Kalender ist unverändert. Das Briefing hält einen Zeitpunkt fest: Was morgens schon bereit ist, nennt
  es auch ohne Datum («1 Aufgabe bereit»); was erst später am Tag bereit wird, auch dann nicht, wenn es
  heute fällig ist. Das meldet sich selbst.
- **Eine Uhr für die App** (`useNow.ts`): springt auf die volle Minute und stellt sich nach, sobald die App
  wieder sichtbar ist. Alles rechnet aus `readyAt` und dieser Uhr; so wechselt «läuft» zu «bereit» ohne
  Neuladen.
- Nach dem Abhaken nennt der Hinweis unter den Schritten, ab wann der nächste bereit ist. In Liste und
  «Aktuell» steht es ohnehin in der Zeile.

---

## 19. P3 wie gebaut (25.12.2026)

Migration `1788730000000-TaskTemplate` (`tasks.template_id`). Reine Logik in
`shared/src/tasks/template-steps.ts` und `shared/src/contracts/templates.ts`, das Anlegen der Schritte in
`backend/src/tasks/template-steps.ts`, Texte der Oberfläche in `frontend/src/lib/template-steps.ts`.

**Vorlage mit Schritten**

- **Ein Schritt trägt** Titel, Notiz, Dauer, Orte, «nach vorherigem» und die Wartezeit danach, höchstens
  30 Schritte. Daten, Erinnerung, Status, Zuständigkeit und Zweige gibt es nicht.
  Ist ein Schritt ein Gang, wird dessen Ort ein möglicher Ort.
- **Anwenden** legt Aufgabe, Schritte, Orte, Abhängigkeiten und Wartezeiten in einer Transaktion an, mit
  einem Helfer für alle Wege (Manuell, Regel, Wiederholung). Die Felder der Aufgabe schickt das
  Formular, die Schritte nimmt der Server aus dem jetzigen Stand der Vorlage. Ein Ort im Papierkorb
  fällt still weg, die Tags der Aufgabe gehen auf die Schritte über.
- **Nur die Aufgabe selbst löst Regeln aus**, nicht jeder Schritt: Anwenden ist eine Handlung, und 30
  Regelprüfungen liefen gegen die Drossel. Jeder Schritt hat seinen Verlaufseintrag «angelegt».
- **Herkunft:** Nur die Aufgabe oberster Ebene merkt sich die Vorlage. Hängt man sie unter eine andere,
  verliert sie die Herkunft.
- **Vorlage löschen** bleibt weich und gesperrt, solange eine Regel sie benutzt. Aufgaben behalten ihre
  Schritte und vergessen die Herkunft; ihre nächste Wiederholung kommt ohne Schritte.
- **Regeln:** «als Schritt der auslösenden Aufgabe» geht mit einer Vorlage mit Schritten nicht, weil es
  nur eine Ebene gibt; das Formular sperrt es und nennt den Grund. Das Zurücknehmen eines Laufs nimmt
  die Schritte mit. «Danach» hat für Aufgaben weiterhin keine Vorlagenwahl; dafür gibt es die Regeln.

**Als Vorlage speichern**

- **Erledigte Schritte gehen mit**, denn ein Ablauf wird oft erst nach dem ersten Durchlauf gespeichert.
  Abgebrochene nicht; sie werden wie beim Löschen überbrückt.
- **Was die Vorlage nicht abbildet**, steht vor dem Speichern da: «Nicht übernommen: ‹Packen› wartet auch
  auf ‹Planen›.», höchstens zwei mit Namen. Eine Überbrückung zum direkt vorherigen Schritt bleibt.
- **Vergebener Name:** «Die Vorlage ‹X› gibt es schon.» mit «Überschreiben» und «Anderer Name», auch bei
  Terminen. Überschreiben behält Id und Beschreibung, damit Regeln und Aufgaben weiter auf sie zeigen.
  Hat die Aufgabe keine Schritte, die Vorlage aber schon, sagt die Frage, dass sie wegfallen.
- **Es gilt der gespeicherte Stand.** Steht im Formular Ungespeichertes, das in die Vorlage gehörte, steht
  vor dem Speichern: «Ungespeicherte Änderungen im Formular kommen nicht in die Vorlage.»
- Vorgeschlagen wird der Name der Vorlage, aus der die Aufgabe stammt. So führt man eine Vorlage nach:
  anwenden, ändern, speichern, überschreiben. **Darum gibt es keinen Editor für Schritte** in den
  Einstellungen, nur die Anzeige; er verdoppelte Reihenfolge, Orte und Wartezeit.
- **Die Aufgabe merkt sich die Vorlage**, eine schon offene Folgeaufgabe ebenso, wenn sie keine Herkunft
  oder noch dieselbe wie die Aufgabe hat; sonst liefe die Serie still mit der alten weiter. Eine an der
  Folgeaufgabe selbst gespeicherte Vorlage bleibt. Schritte werden ihr nicht nachgereicht. War die
  Aufgabe schon erledigt, sagt die Meldung: «Diese Schritte gelten ab der übernächsten Wiederholung.»

**Wiederholung**

- **Jeder Übergang auf «erledigt» erzeugt die Folgeaufgabe:** Häkchen, Selbstabschluss, Diktat und
  Ladenmodus wie bisher, neu auch Statusfeld, Board, Regel und Sendung. **Das gilt auch für Aufgaben ohne
  Schritte** und ist die einzige bewusste Änderung an ihnen; ein Verhalten je nach Vorlage wäre nicht
  erklärbar. Ein Umbau am Status-Set erzeugt weiterhin keine.
- **«Alle mit abschliessen»:** Auch ein Schritt mit eigener Wiederholung bekommt dabei neu seine
  Folgeaufgabe, wie wenn man ihn einzeln abhakt.
- **Schritte aus dem jetzigen Stand der Vorlage**, alles Übrige aus der Serie. Eine geänderte Vorlage
  wirkt auf die nächste Aufgabe, nicht auf die laufende.
- **Board:** Die Folgeaufgabe übernimmt den Platz der erledigten, diese geht ans Ende ihrer Spalte; die
  gezogene Stelle gilt nur ohne Folgeaufgabe.
- **Kaskade:** Schliesst eine Regel die Aufgabe ab, zählt die Folgeaufgabe zu deren Kaskade. Sonst
  erzeugte «Aufgabe angelegt → erledigt» endlos neue.
- **Wieder öffnen** legt die unberührte Folgeaufgabe samt ihren Schritten in den Papierkorb. Die
  mitgelieferten Schritte zählen nicht als Berührung. Jede Änderung an ihnen zählt (auch Orte,
  Abhängigkeiten, Zeitblock, Kommentar, ein zusätzlicher oder gelöschter Schritt), Umsortieren nicht.
  Sonst kommt die Meldung «Die Folgeaufgabe ist schon bearbeitet, verplant oder kommentiert. …», neu auch bei «doch nicht erledigt»
  an einer Sendung und beim Zurücknehmen einer Regel. **Grenzen:** Eine reine Tag-Änderung an einem
  mitgelieferten Schritt zählt nicht (sie steht nicht im Verlauf), ebenso wenig ein Schritt, der
  herausgelöst oder endgültig gelöscht wurde, denn er hängt nicht mehr an der Folgeaufgabe.
- **Wiederholung nach Kalender** gibt es für Aufgaben nicht, nur «nach Erledigung».
- **Hinweis im Aufgabendialog:** «Schritte werden bei der Wiederholung nicht übernommen. Als Vorlage
  speichern?» öffnet das Speichern gleich. Mit Vorlage steht dort «Die Schritte kommen bei der
  Wiederholung aus der Vorlage ‹X›.».

**Erfassen von Hand**

- Die Vorlagenwahl zeigt «Wäsche waschen · 3 Schritte». Gewählt stehen die Schritte schreibgeschützt im
  Formular («10 min · nach vorherigem · Wartezeit 1 h 30 min»). «Vorlage entfernen» oder «Aus Vorlage …» hebt
  die Wahl auf; was schon im Formular steht, bleibt.
- Gibt es eine Vorlage mit Schritten beim Speichern nicht mehr, sagt es das Formular, und die Eingaben
  bleiben. Eine Vorlage ohne Schritte füllt wie bisher nur das Formular; die Aufgabe merkt sie sich nicht.

**Technik**

- Vorlagenzeilen werden erst nach der Graph-Sperre geschrieben (`task-lock.ts`).
- TypeORM kennt `ON DELETE SET NULL` mit Spaltenangabe nicht: `db:generate` schlägt deshalb das Entfernen
  von `fk_tasks_template_id_workspace_id` vor. Nicht übernehmen.
- Ein Rückbau der Migration löscht die Schritte der Vorlagen, weil der alte Code sie falsch läse.

## 20. P4 wie gebaut (25.12.2026)

Ohne Migration. Reine Logik in `shared/src/dictation/` (`steps.ts`, neu `template-match.ts` und
`errand-steps.ts`), Anlegen in `backend/src/tasks/template-steps.ts`, Übernehmen in
`backend/src/dictation/dictation-commit.service.ts`.

**Reihenfolge und Wartezeiten**

- **Zwei Felder nur an der KI** (`stepsInOrder`, `stepWaits`; Schema 29 Eigenschaften, 2746 Zeichen). Die
  Karte trägt eine einzige Liste `stepAfter`: je Schritt lose, «nach vorherigem» oder die Minuten
  Wartezeit davor. Umgerechnet wird an einer Stelle (`orderFromModel`).
- Eine Wartezeit ohne gesagte Reihenfolge ordnet nur den Schritt nach ihr.
- «Dauert 90 Minuten» ist eigene Arbeit, keine Wartezeit: Es bleibt im Text des Schritts und geht nicht
  in die Dauer der Aufgabe. «Über Nacht» sind 720 Minuten.
- Die Wörter bleiben «nach vorherigem» und «Wartezeit».
- Über 7 Tage wird gekürzt (gelb); eine Wartezeit ohne nächsten Schritt oder vor einem doppelt
  genannten entfällt mit Hinweis.
- **Bearbeiten:** Weglassen überbrückt wie an der Aufgabe (P2). In einer durchgehenden Kette bleibt es
  beim Verschieben eine, und die Wartezeit bleibt bei dem Schritt, nach dem sie läuft; sonst entsteht nie
  eine neue Abhängigkeit. Umsortiert wird auf der Karte mit Pfeilen.
- **Bestehendes:** Eine Änderung hängt Schritte weiter lose an und sagt, dass Reihenfolge und Wartezeiten
  nicht mitkommen. Eine gesagte Abfolge zum Titel einer offenen Aufgabe bleibt eine neue Aufgabe mit
  Duplikat-Hinweis. Später im Diktat nachgereichte Punkte sind lose, auch an einer Kette. Wird aus einer
  Änderung ohne Ziel eine neue Aufgabe, gilt eine gesagte Reihenfolge wieder.

**Vorlagenvorschlag**

- Nur für eine Aufgabe ohne eigene Schritte, nie bei «Antwort sagen». Der Server vergleicht Titel und
  Namen; die KI kennt die Vorlagen nicht. Gleich (ohne Artikel) → ein, Teiltreffer → aus, bei
  Gleichstand kein Vorschlag.
- Beim Übernehmen gilt der heutige Stand der Vorlage. Sie füllt nur, was auf der Karte leer ist, nie
  gemischt; der Titel ist immer der gesagte. Orte im Papierkorb fallen weg.
- Fehlt die Vorlage oder hat sie keine Schritte mehr, scheitert die Karte (`TEMPLATE_GONE`), statt still
  eine Aufgabe ohne die gezeigten Schritte anzulegen. Die nächste Prüfung nimmt Schalter und Haken weg
  und sagt es. Eine andere passende Vorlage erscheint dann ausgeschaltet.
- **Eine eingeschaltete Vorlage bleibt**, solange es sie gibt, auch umbenannt oder wenn eine andere
  besser passt. Dafür schickt das Gerät ihre Kennung mit (`templateId`), und `duplicates` meldet ihren
  heutigen Stand (`chosen`).
- Hatte das Diktat eigene Schritte und sind sie weg (entfernt, «Als eigene Aufgaben»), erscheint die
  Vorlage ausgeschaltet.
- **Grenze:** Ein gelöschtes Tag oder eine nicht mehr berechtigte Zuständigkeit in der Vorlage lässt die
  Karte scheitern; ohne Vorlage geht sie.

**Einkauf als Schritt**

- «Einkauf Baumarkt» wird ein Gang, wenn derselbe Abschnitt angehakte oder schon übernommene
  Besorgungen mit diesem Ort hat. Gerechnet wird auf dem Gerät über alle Karten (`errandSteps`), denn der
  Server übernimmt Karte für Karte.
- Ein Gang je Ort und Abschnitt; nie bei Online-Orten, gelöschten oder mehrdeutigen. Ein neuer Ort
  entsteht einmal. Die Besorgungen bleiben eigene Karten und werden nicht verknüpft.
- Ein Zusatz nach dem Ort stört nicht («Einkauf Baumarkt: Kabelkanäle», «… (Kabelkanäle)»).
- **«Kein Einkauf geplant»:** Der Gang hat kein eigenes Datum. Für diesen Hinweis gilt deshalb die Frist
  der Aufgabe darüber; reicht sie für den Tag, an dem man die Besorgung braucht, fällt er weg.
  Ohne Frist oder mit späterer bleibt er stehen.
- **«Einkauf einplanen» datiert den Schritt** (Entscheid 25.12.2026): Gibt es für den Ort offene Schritte
  ohne jedes Datum, steht im Dialog «Wofür», vorgewählt der Schritt der dringendsten Aufgabe, dazu
  «Eigener Einkauf». Der Schritt bekommt Tag, Uhrzeit und Dauer (`stepId`), behält aber Titel und Platz.
  Ist er inzwischen anderswo geplant oder erledigt, kommt 409 `STEP_NOT_PLANNABLE`. Ein wiederholter
  Einkauf ist immer ein eigener Gang.

**Prüfliste**

- Zugeklappt steht hinter jedem Schritt klein, wie er am vorherigen hängt, und «Einkaufsgang». Lose
  Zettel sehen aus wie bisher.
- Aufgeklappt, ab zwei Schritten: dieselben Bedienelemente wie an der Aufgabe (`StepFollows.vue`,
  `WaitField.vue`; `WaitPicker.vue` speichert nur noch) und Pfeile, auch Alt + ↑/↓. Änderungskarten
  haben sie nicht. Was in einem Schritt oder als freie Wartezeit getippt ist, geht mit «Übernehmen» und
  bei einer Prüfung im Hintergrund nicht verloren. Der kleine Knopf der Wartezeit heisst überall «Setzen».
- **Vorlage:** Schalter «Vorlage «…» verwenden (3 Schritte)», auch zugeklappt; «Schritte ansehen» zeigt,
  was entsteht und was die Vorlage sonst ergänzt (ausser den Angaben «nicht nötig»). Es steht nur ein
  Vorschlag aufs Mal: Duplikat ohne Haken → nur «Zu «…» hinzufügen», mit Haken → nur die Vorlage.
- Ein neuer Titel einer Aufgabe fragt im Hintergrund nur nach der Vorlage. Vor dem Senden schaltet sich
  keine mehr selbst ein.
- Damit eine später übernommene Karte den Gang noch bekommt und keine zweite denselben, merkt sich das
  Gerät zu übernommenen Karten Orte und Schritte (`committed[…].errand`, freiwillig, gleiche Version).
- «Rückgängig» nach «Als eigene Aufgaben» legt die heutigen Titel auf die alten Zeilen. Hat eine
  getrennte Karte eigene Schritte bekommen, folgen diese ihr, und die nächste alte Zeile wird lose.
- Die aufbewahrten Diktate zeigen «Reihenfolge» als eigene Zeile, ab dem zweiten Schritt.

**Übernehmen**

- Aufgabe, Orte, Schritte, Abhängigkeiten und Gang entstehen in einer Transaktion je Karte, idempotent
  wie bisher.
- Diktierte Schritte lösen «Aufgabe angelegt» weiterhin je Schritt aus, Schritte einer Vorlage nicht. Der
  Weg zum Anlegen ist derselbe, nur das Melden unterscheidet sich.
- Kein neues Rückgängig: Zurück geht es über das Löschen der Aufgabe, das Schritte mitnimmt und beim
  Wiederherstellen samt Abhängigkeiten zurückbringt. «Als eigene Aufgaben → Rückgängig» stellt die
  Reihenfolge wieder her.
- Kein «Als Vorlage speichern» nach dem Selbstabschluss: Der Hinweis trägt schon «Rückgängig». Die
  Erfolgsmeldung zählt weiterhin Karten.

**Messergebnis Version 7 (25.12.2026):** 67 von 72 Fällen ganz richtig, 1031 von 1043 Prüfungen, 0.66 $.
Die neuen Fälle d64 bis d72 (Abläufe) stimmen alle, ebenso die leeren Felder in d53 bis d56. Falsch sind
d07, d23, d34, d41 und d54; keiner davon betrifft Reihenfolge oder Wartezeiten. Einzelheiten in
`backend/scripts/dictation-eval/README.md`.
