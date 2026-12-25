# Spezifikation: Bestehendes per Diktat ändern; Erfassen ohne Kurzschrift

> **Hinweis (25.12.2026, Abläufe):** Eine Änderung hängt Schritte weiterhin lose an. Nennt die KI trotzdem
> eine Reihenfolge oder Wartezeiten, steht auf der Karte «Kommt nicht mit: Reihenfolge und Wartezeiten»
> (`LEFT_OUT`). Vorlagenvorschlag und Gang gibt es nur bei neuen Aufgaben. Schema (29 Eigenschaften,
> 2746 Zeichen) und Rest: `docs/entwurf-mehrteilige-aufgaben.md`, Abschnitt 20.

> **Hinweis (24.12.2026, Schritte):** «Bei Ferien vorbereiten noch Reiseapotheke und Ladekabel
> dazu» ist eine Änderungskarte mit `changes.steps`: Das Übernehmen hängt Schritte an, unten und
> in der gesagten Reihenfolge.
>
> - **Eine Ebene:** Ist der gemeinte Eintrag selbst ein Schritt, kommen die neuen zu seiner
>   Elternaufgabe; die Karte sagt es. Ist diese schon erledigt oder gelöscht, scheitert die Karte mit
>   `PARENT_CLOSED` und klarer Meldung.
> - **Nichts doppelt:** Was offen schon so heisst (Schreibweise egal), entsteht nicht nochmals, mit
>   Hinweis; gibt es alle schon, ist die Karte rot. Massgebend ist der Stand beim Übernehmen: Kam der
>   Punkt inzwischen dazu, gilt die Änderung als erfüllt (`noop`). Ein **erledigter** gleichnamiger Schritt
>   zählt nicht.
> - **Erledigte Zielaufgabe:** wie bei jeder Änderung. Sie ist kein Kandidat; wird sie zwischen
>   Aufteilen und Übernehmen erledigt, heisst es «inzwischen geändert».
> - **Kein Ziel oder mehrere:** auswählen wie sonst; dazu (unter den Kandidaten) ein Knopf «Neue
>   Aufgabe ‹…› mit diesen Schritten». Die neue Karte bietet «Zurück zur Änderung»; ein schon
>   gezeigter Kandidat gilt bei ihr nicht als neues Duplikat und nimmt den Haken nicht. Steht dieser
>   Knopf da, entfällt das fast gleiche «Stattdessen neu anlegen».
> - **Auffangnetz (24.12.2026):** Nennt die KI die Ergänzung als **neue** Aufgabe (Messreihe, d54 und
>   d49), macht der Server beim Aufteilen daraus die Änderungskarte, ohne KI
>   (`shared/src/dictation/supplement.ts`). Bedingungen: Punkte oder Orte, sonst nichts gesagt oder
>   unsicher, und eine offene Aufgabe mit gleichem Titel (`duplicateKey` wie beim Duplikat, nie bloss
>   ähnlich). Mehrere gleichnamige: die gewohnte Auswahl; lauten Kandidaten gleich, nennt eine zweite
>   Zeile Aufgabe darüber, Orte, offene Schritte. Hinweis `TASK_EXISTS` («Diese Aufgabe gibt es
>   schon: wird ergänzt statt neu angelegt»), solange es sie gibt. **Nicht** von selbst: nur Orte, die sie schon hat; ein Ort zu einem
>   Gang; Punkte, wenn die gleichnamige selbst ein Schritt ist (sie landeten bei der Aufgabe
>   darüber). `modelEntry` bleibt die Antwort der KI; der Export für die Messreihe erwartet die
>   Änderung.
> - **«Zu ‹Titel› hinzufügen»:** Knopf an jeder Aufgabenkarte mit Punkten oder Orten, die ein
>   Duplikat einer bestehenden Aufgabe ist (etwa weil eine Frist dabei ist). Nimmt Punkte und Orte
>   mit; was wegbleibt, nennt der Hinweis `LEFT_OUT` mit Werten («Kommt nicht mit (Frist bis Fr 08.01.,
>   Dauer 30 Min.)»), bis Frist bzw. Notiz auf der Karte eingetragen ist. Das Gerät holt den Stand der
>   Aufgabe vorher frisch über `/targets`; hat sie schon alles (oder ginge es nur um einen Ort an einem
>   Gang), bleibt die Aufgabenkarte und eine Meldung sagt es.
> - **Zurück:** «Stattdessen neu anlegen» bzw. «Neue Aufgabe ‹…›» ergibt wieder eine neue Aufgabe, mit
>   allem, was vorher auf der Karte stand; Schritte und Orte gelten wie zuletzt auf der
>   Änderungskarte. «Zurück zur Änderung» nimmt sie ebenso mit, das Übrige bleibt an der neuen Aufgabe
>   gemerkt (`LEFT_OUT` nennt es). Bliebe nichts zu ändern (etwa nach «Als eigene Aufgaben»), gibt es
>   den Rückweg nicht. Umgewandelt wird nur beim Aufteilen, nie bei der
>   Neuprüfung, nach einem Neuladen oder bei «Antwort sagen».
> - **Einzelner Punkt weg oder erledigt:** Gemeint ist der Schritt selbst (`targetTitle`). Nennt
>   die KI trotzdem die Aufgabe und den Punkt in `steps`, ist die Karte gelb markiert (`STEPS_MEANT`)
>   und nicht angehakt, damit nicht unbemerkt die ganze Aufgabe gelöscht oder erledigt wird.
> - **«Erledigt» am letzten Schritt** schliesst bei einem Ablauf (Schritte, die aufeinander warten) die
>   Aufgabe darüber mit ab; Rückgängig öffnet beide
>   (`docs/entwurf-mehrteilige-aufgaben.md`, Abschnitt 17).
> - **«Erledigt» vor der Zeit:** Läuft vor dem Schritt noch eine Wartezeit, scheitert die Karte mit
>   `WAITING_UNTIL` und nennt die Uhrzeit, wie bei einem offenen Vorgänger. Übergehen lässt sich das nur
>   in der Aufgabe. Rückgängig eines gelöschten Schritts nimmt auch das Nachrücken zurück (ebenda,
>   Abschnitt 18).
> - **Schnappschuss:** Aufgaben tragen neu `openSteps` (offene Titel, höchstens 50, nur für den Hinweis)
>   und `parent`. `openSteps` zählt nie als «inzwischen geändert», `parent` nur, wenn die Karte
>   Schritte anhängt.
> - **Zwei Karten zur selben Aufgabe** sind erlaubt, wenn eine davon nur Schritte anhängt.
> - **Rückgängig** legt die angehängten Schritte in den Papierkorb, aber nur, wenn seither niemand
>   an einem davon gearbeitet hat (geändert, abgehakt, eingeplant, kommentiert, verknüpft, mit Ort versehen); sonst
>   «inzwischen geändert», und alles bleibt. Umsortieren und weitere Schritte daneben stören
>   nicht, ein schon gelöschter gilt als erledigt. War das Ziel ein Schritt und
>   ist er inzwischen gelöscht, wird das bei der Elternaufgabe Angehängte trotzdem zurückgenommen.
> - **«Antwort sagen»** im Vervollständigen kann Schritte ebenso anhängen; bei einem Termin, einer
>   Besorgung oder Sendung werden sie eine Notiz.

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, V2):** `POST
/capture/dictation/parse` nimmt optional `target: { entityType, id }` («Antwort sagen» im Durchgang
> Vervollständigen). Dann sucht der Server keinen Kandidaten: Der Kontext an die KI bekommt eine
> Zeile «Fester Eintrag» (nur Art und Titel), aus der Antwort entsteht **höchstens eine**
> Änderungskarte (`UPDATE`) genau dieses Eintrags, alles andere fällt weg und wird in `discarded`
> gezählt («Der Rest bitte über Diktat»). Ein weggeräumter Eintrag ergibt 404 `TARGET_GONE`, eine
> Terminserie 400 `TARGET_SERIES`, beides vor dem Aufruf und ohne Zählung. Systemtext und Schema
> bleiben unverändert (2570 Zeichen). Zählt zum Tageslimit; übernommen und zurückgenommen wird wie
> jede Änderung per Diktat.

> **Hinweis (15.12.2026, A1):** Die Flag-Feld-Liste kennt `priority` nicht mehr; gespeicherte
> Karten mit einer solchen Marke bleiben über `storedDictationDraftSchema` lesbar (die Marke fällt
> weg).

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, D1):** Orte lassen sich
> per Diktat ändern. Bei **Aufgaben** kommen genannte Orte dazu («geht auch bei …»), `removePlaces`
> nimmt Orte weg («nicht mehr bei …»; auch über einen Teil des Namens, wenn genau ein Ort passt);
> die Karte zeigt «Orte: vorher → nachher» und bearbeitet sie mit der Ortsauswahl. Ein Gang
> (Gang-Ort) bekommt keine Orte (rot «Ein Einkaufsgang hat genau einen Ort»), mehr als 10 Orte
> sind rot. Bei **Besorgungen** ersetzen genannte Orte die Liste wie bisher, `removePlaces` nimmt
> einen Ort weg. Bei **Terminen** setzt `location` den Ort; ein genau so geschriebener Ort der
> Liste wird verknüpft (`placeId`), sonst ist er frei. Der Schnappschuss «vorher» trägt bei
> Aufgaben `places` und `errand`, bei Terminen `placeId`; **Rückgängig** stellt die Orte einer
> Aufgabe und Ort samt Verknüpfung eines Termins wieder her (liegt der alte Ort inzwischen im
> Papierkorb, bleibt sein Name als freier Ort; ein entfernter Ort im Papierkorb ergibt
> «inzwischen geändert»). Ältere Karten und Rückgängig-Angaben ohne diese Felder bleiben lesbar
> (dann nur der Text). Die Suche zieht die Orte einer Aufgabe und den Ort eines Termins mit heran.

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, R1a):** Aufgaben haben
> keine Priorität mehr; die eigene Reihenfolge der Aufgabenliste sagt, was wichtiger ist.
> «Priorität» ist kein änderbares Feld mehr (`change.ts`, `target-snapshot.ts`, Ziele, Karte
> «Priorität: – → dringend»). Ältere Rückgängig-Angaben mit `priority` werden toleriert: der Wert
> wird beim Rückgängig übersprungen.

Stand: Montag, 14.12.2026. Nachtrag zu `docs/entwurf-diktat.md` (löst Entscheid 23 ab),
`docs/spec-diktat.md`, `docs/spec-diktat-geraete-stufe2.md`, `docs/spec-diktat-stimme.md` und
`docs/spec-erfassen.md` (löst Abschnitt 6 «Kurzschrift und Mehr Felder» ab). Umgesetzt am
14.12.2026 (Paket K und A, nicht committet); Abweichungen und offene Punkte in Abschnitt 22. Alle
Datumsbeispiele gehen, wie in der Messreihe, von **Mittwoch, 02.12.2026,
09:15** (Zürich) aus.

Zwei unabhängige Pakete:

- **Paket K** (nur Frontend und `shared/`): Die Kurzschrift-Zeile verschwindet aus «Neu erfassen»
  und von der Besorgen-Seite; Aufgabe, Besorgung und Sendung zeigen immer das volle Formular.
- **Paket A** (shared, Backend, Frontend, Messreihe): Das Diktat kann bestehende Aufgaben, Termine,
  Besorgungen und Sendungen verschieben, ändern, erledigen und löschen. Claude beschreibt nur, was
  gemeint ist; der Server sucht die passenden Einträge; die Prüfliste zeigt «vorher → nachher»;
  erst «N übernehmen» ändert; danach gibt es «Rückgängig».

Sprache der Oberfläche und dieser Datei: de-CH, **nie Eszett**.

**Leitplanken für alle Pakete:** kein `git commit`/`push` (Push geht automatisch produktiv); kein
Dev-Server und kein Browser (prüft die Hauptsitzung); **keine Aufrufe an Anthropic oder Deepgram**,
auch kein `eval:dictation --live`; `.env` nicht lesen; keine Daten in die Dev-Datenbank
(Migrationen nur in Testcontainern); Postgres 5432 (nativ) und 5433 (Dev-Container) nicht
anfassen; keine neuen npm-Abhängigkeiten; nie Claude oder Anthropic als Autor nennen.

---

## 1. Auftrag und Entscheide (wörtlich)

Auftrag (Luca, 14.12.2026):

> «Zwei Dinge sollte man anpassen. Einerseits sollte man mit dem Diktat oder mit der Spracheingabe
> auch bestehende Einträge ändern oder anpassen können. Andererseits neben der Diktateingabe gibt
> es ja auch noch die manuelle Eingabe. Dort gibt es eine Kurzeingabe oder das komplette Formular.
> Die Kurzeingabe je Eintragstyp kann man sich sparen. Dies könnte man mit dem Diktat machen,
> ansonsten zeigt es immer das komplette Formular an zum Erfassen.»

Entscheide auf die Rückfrage (14.12.2026), wie sie der Auftrag an diese Spezifikation festhält:

- **Umfang:** Das Diktat soll ändern können: **VERSCHIEBEN** (Datum, Uhrzeit, Dauer, Fälligkeit),
  **INHALT ÄNDERN** (Titel, Ort, Menge, Laden, Notiz, Priorität usw.), **ERLEDIGT/GEKAUFT**
  (Aufgabe abhaken, Besorgung gekauft, Sendung abgeholt/erledigt – im Rahmen dessen, was die
  bestehenden Endpunkte/Zustände anbieten), **LÖSCHEN/ABSAGEN** (in den Papierkorb, 30 Tage
  wiederherstellbar).
- **Zuordnung: «Server sucht, Claude beschreibt»** – Claude beschreibt nur, was gemeint ist (Art,
  Titel-Stichworte, ggf. bisheriges Datum/Wochentag/Uhrzeit, Laden); der Server sucht passende
  Einträge (wie die Duplikat-Erkennung, aber für Änderungen: ähnliche statt gleiche Titel,
  Datumshinweise einbeziehen). Gibt es mehrere Kandidaten, wählt der Nutzer in der Karte; keiner →
  Karte mit Hinweis «Kein passender Eintrag gefunden» (nicht übernehmbar, Text bleibt). Es gehen
  **KEINE Eintragslisten an Claude**.
- **Bestätigung:** in der Prüfliste wie neue Einträge – eine Änderungskarte zeigt «vorher →
  nachher» (z. B. «Zahnarzt: Do 15:00 → Mo 10:00») mit Haken; erst «N übernehmen» ändert.
  Änderungen lassen sich danach mit «Rückgängig» zurücknehmen (Meldung nach dem Übernehmen; Löschen
  → Wiederherstellen aus dem Papierkorb; Erledigt → wieder offen; Verschieben/Inhalt → alte Werte
  zurück, nur wenn seither nicht anders geändert – Konflikt sauber melden).
- **Kurzschrift:** Im Erfassen (EntrySurface/ShorthandLine, Fenster und Seite `/erfassen`) fällt
  die Kurzschrift-Zeile je Art **WEG** – es wird immer das volle Formular gezeigt. **AUCH** die
  Kurzschrift-Zeile oben auf der Besorgen-Seite (ItemCaptureField, «Milch 2l @coop bis fr») fällt
  **WEG**. Nicht mehr genutzte Kurzschrift-Logik entfernen, sofern nichts anderes sie braucht.
  «Mehr Felder»/«Weniger Felder» entfällt damit.

Abgelöst: Entscheid 23 in `docs/entwurf-diktat.md` («Änderungswünsche: nur Hinweiskarte») und der
Entscheid «Aufgabe, Besorgung, Sendung: Kurzschrift + mehr» in `docs/spec-erfassen.md` (Abschnitt
1). Weiter gilt Entscheid 15 für **neu angelegte** Einträge: Ein angelegter Eintrag wird nicht über
«Rückgängig» zurückgenommen, sondern einzeln gelöscht (siehe 12.1).

### 1.1 Entscheide dieser Spezifikation (wo der Nutzer nichts festgelegt hat)

Jeder Punkt ist begründet; keiner öffnet einen Entscheid des Nutzers neu.

| Nr. | Entscheid                                                                                                                                                                                                                                                | Grund                                                                                                                                                                                                                                                                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | **Serien: immer nur dieses eine Vorkommen.** Ein Diktat verschiebt, ändert, erledigt oder löscht bei einem Serientermin nur das gemeinte Vorkommen (Wirkungsbereich `this`), nie die ganze Serie und nie «ab hier». Keine Rückfrage «nur dieser / alle». | Gesprochen wird fast immer über einen konkreten Tag («das Training am Donnerstag fällt aus»). «Alle» ist selten, folgenreich und im Kalender mit der bestehenden Rückfrage besser aufgehoben. Eine Rückfrage in der Karte wäre ein zweiter, ungetesteter Serienweg.       |
| E2  | **Absagen = in den Papierkorb.** Einen Status «abgesagt» gibt es bei Terminen nicht (`EVENT_STATUSES`: PROVISIONAL, PLANNED, COMPLETED, NOT_COMPLETED). «Fällt aus», «absagen», «streichen» löschen.                                                     | Entscheid des Nutzers («LÖSCHEN/ABSAGEN in den Papierkorb»).                                                                                                                                                                                                              |
| E3  | **Erledigt bei Terminen = «Durchgeführt»** (Status COMPLETED), wie «Nachtragen» auf Aktuell.                                                                                                                                                             | «im Rahmen dessen, was die Zustände anbieten»; selten, aber billig.                                                                                                                                                                                                       |
| E4  | **«Liegt bereit» bei einer erwarteten Sendung** ist eine Inhaltsänderung (`ready`) und läuft über `markReady`; Rückgängig über `unready`. Letzter Schritt von Paket A, darf ohne Folgen gestrichen werden.                                               | Häufiger Satz («das Zalando-Paket liegt auf der Post»); Endpunkt und Gegen-Endpunkt gibt es.                                                                                                                                                                              |
| E5  | **Ähnlichkeit im Code, nicht in SQL.** Kein `pg_trgm` (nicht installiert; nur `unaccent`, `pgcrypto`, `citext`, `btree_gist`). SQL schränkt nur nach Mandant, Zustand und Zeitraum ein.                                                                  | Wie bei den Duplikaten: Backend und Frontend rechnen mit derselben reinen Funktion; keine neue Extension, die auf dem Produktivserver Rechte braucht.                                                                                                                     |
| E6  | **Konfliktprüfung über Feldwerte, nicht über `updated_at`/`version`.** Verglichen werden nur die Felder, die die Karte ändert (plus Existenz und Zustand).                                                                                               | `version` gibt es nur bei Aufgaben und Terminen, gerechnete Serienvorkommen haben gar keine Zeile, und das Wiederherstellen aus dem Papierkorb setzt `updated_at` bei Aufgaben und Terminen nicht. Eine Änderung an einem anderen Feld (Kommentar) soll nicht blockieren. |
| E7  | **Rückgängig gilt nur für Änderungen**, nicht für neu Angelegtes derselben Prüfliste.                                                                                                                                                                    | Entscheid 15 (kein Rückgängig für Angelegtes) bleibt; der Nutzer hat Rückgängig nur für Änderungen verlangt.                                                                                                                                                              |
| E8  | **Rückgängig-Daten liegen auf dem Server, 24 Stunden.** Das Gerät schickt nur die `entryId`s.                                                                                                                                                            | Kein Vertrauen in alte Werte vom Gerät; dieselbe Frist wie die Ergebnisse des Aufteilens; der stündliche Aufräumauftrag gibt es schon.                                                                                                                                    |
| E9  | **Notiz/Beschreibung wird ergänzt, nicht ersetzt** (neue Zeile am Ende).                                                                                                                                                                                 | «Notiz: Schlüssel beim Nachbarn» soll nichts Bestehendes löschen; Rückgängig entfernt genau das Angehängte.                                                                                                                                                               |
| E10 | **Nicht per Diktat:** ein Feld leeren («ohne Datum»), Priorität senken auf «keine», Tags, Wiederholungen, Erinnerungen, Zuständige, «wieder öffnen», Wiederherstellen aus dem Papierkorb, Serie als Ganzes.                                              | Platzhalter heissen «nicht gesagt» und können «leeren» nicht ausdrücken; das Schema bleibt klein (Abschnitt 5). Alles geht weiter direkt im Planer.                                                                                                                       |
| E11 | **Lieferfenster** (Termin, an dem eine Sendung hängt) lassen sich per Diktat verschieben und ändern, aber nicht löschen: Karte rot «Lieferfenster bei der Sendung entfernen».                                                                            | Löschen gibt das Datum an die Sendung zurück (`onEventDeleted`); Wiederherstellen kehrt das nicht um. Ein halbes Rückgängig wäre schlimmer als keines.                                                                                                                    |

---

## 2. Befund aus dem Code (Stand Commit 0bba3e4)

**Diktat heute**

- Modell-`kind` `CHANGE` existiert (`shared/src/dictation/model-entry.ts`); `draftFromModelEntry`
  macht daraus `CHANGE_NOTICE` (nur Titel und Satzteil, kein Haken, kein Request). `commit` lehnt
  sie ab (`CHANGE_NOTICE_MESSAGE`), `markRepeats`, `probeOf`, `convertDraft`, `recheckDraft`,
  `initialChecked` übergehen sie. Frontend: `DictationDraftCard`, `DictationCardEditor`,
  `DictationReview`, `useDictation.ts`, `lib/dictation-review.ts` kennen `CHANGE_NOTICE`.
- **Wire-Schema** (`backend/src/dictation/dictation-model-schema.ts`): `dictationWireSchema`,
  JSON-Schema über `dictationJsonSchema()` (strikt, ohne `anyOf`, alle Felder `required`).
  Gemessen am 14.12.2026: **2'210 Zeichen, 21 Eigenschaften je Eintrag, 5 Objekte (Wurzel,
  Eintrag, Datum, Uhrzeit, Erkennungskorrektur), 46 Enum-Werte.** Ein Test hält Länge und
  SHA-256 der Messreihe fest (`MESSREIHE_SCHEMA_LENGTH = 2210`). Die erste Fassung (rund 5'900
  Zeichen, neun Datumsobjekte) scheiterte mit «The compiled grammar is too large».
- **Flache Form** (`dictationModelEntrySchema`, `strictObject`) liegt in `dictation_results`
  (24 h) und auf dem Gerät (`modelEntry` jeder Karte, `lib/dictation-drafts.ts`, einzeln mit
  `safeParse` gelesen: eine Karte, die nicht passt, **fällt still weg**). Neue Pflichtfelder
  würden gespeicherte Karten löschen → neue Felder nur mit Vorgabewert (Abschnitt 5.3).
- **Prompt** (`dictation-prompt.ts`): fester Systemtext (rund 9'000 Tokens), Diktat in
  `<diktat>`, danach `role: 'system'` mit Kalender, Läden, Tags. Bestehende Einträge gehen nie an
  Anthropic; ein Unit-Test prüft den Body.
- **Parse** (`dictation-parse.service.ts`): Lock, Limit, `PENDING`, Claude ohne offene
  Verbindung, Karten zweistufig (`buildParsedCards` → Proben → `DictationDuplicatesService` →
  nochmals bauen), Ergebnis in `dictation_results`, Idempotenz je `parseId`.
- **Duplikate** (`dictation-duplicates.service.ts`, `shared/src/dictation/duplicates.ts`): SQL nur
  nach Mandant/Zustand/Tagen, Vergleich im Code (`duplicateKey` = `foldGerman`, Satzzeichen weg);
  Termine über `CalendarService.eventsBetween` (Serienvorkommen inklusive, Fenster ≤ 31 Tage,
  Zürcher Tagesgrenzen); Kurzbezeichnungen über `duplicateLabel`.
- **Commit** (`dictation-commit.service.ts`): Eintrag für Eintrag, je eigene
  `changeFeed.inTransaction`, zuerst `INSERT … dictation_entries ON CONFLICT DO NOTHING`
  (Idempotenz), dann `createWithin` der Fachdienste. `dictation_entries`: `kind` CHECK auf die vier
  Arten, `entity_id uuid`, «jede festgeschriebene Zeile hat eine `entityId`» (`storedResult`).
- **Gerät:** `useDictation.commit()` → `showNotice('Diktat übernommen', …)` ohne Aktion.
  `useNotices`: höchstens ein Knopf, 10 s sichtbar, `runNoticeAction` meldet Fehler von
  «Rückgängig» selbst.

**Fachdienste (was es für Änderungen gibt)**

| Art     | Ändern                                                                                                               | Erledigen                                                                         | Löschen                                                                      | Zurück                                                                                                 |
| ------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Aufgabe | `TasksService.updateWithin` ✓                                                                                        | `complete` (eigene Transaktion; 409 `OPEN_SUBTASKS`; Nachfolger bei Wiederholung) | `remove` (eigene Transaktion, Schritte mit)                                  | `reopen` (räumt unberührten Nachfolger weg, 409 `SUCCESSOR_IN_USE`); Papierkorb `TrashService.restore` |
| Termin  | `EventsService.updateWithin` ✓ (nur Zeilen); Vorkommen über `update(…, 'this')` (eigene Transaktion, materialisiert) | Status über `update` (`status`)                                                   | `remove` (Zeile: Papierkorb + `onEventDeleted`; Vorkommen: `skipOccurrence`) | Papierkorb `restore` (nur Zeilen); für übersprungene Vorkommen gibt es nichts                          |
| Artikel | `ItemsService.update` (eigene Transaktion)                                                                           | `acquire({ acquired: true })`                                                     | `remove`                                                                     | `acquire({ acquired: false })`; Papierkorb                                                             |
| Sendung | `ShipmentsService.update` (eigene Transaktion, Outcome-Muster)                                                       | `setDone({ done: true })`; `markReady`                                            | `remove`                                                                     | `setDone(false)`, `unready`; Papierkorb (`releaseTakenEvent`)                                          |

Zeitstempel: Alle vier Tabellen haben `updated_at`, Aufgaben und Termine zusätzlich `version`.
`TrashService.restore` setzt bei Aufgaben und Terminen `updated_at` nicht (rohes UPDATE). Daraus
E6.

**Kurzschrift heute** (grep, 14.12.2026)

| Baustein                                                                                                                                                                  | Benutzt von                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `frontend/src/components/entry/ShorthandLine.vue`                                                                                                                         | nur `EntrySurface.vue`                                                                                           |
| `frontend/src/components/procurement/ShorthandPreview.vue`                                                                                                                | `ShorthandLine.vue`, `ItemCaptureField.vue`                                                                      |
| `frontend/src/components/procurement/ItemCaptureField.vue`                                                                                                                | nur `ShoppingList.vue`                                                                                           |
| `frontend/src/components/procurement/resolveShops.ts`                                                                                                                     | nur `ItemCaptureField.vue`                                                                                       |
| `frontend/src/composables/useShorthandCapture.ts`                                                                                                                         | nur `EntrySurface.vue`                                                                                           |
| `lib/quick-capture.ts`: `itemExpansion`, `shipmentExpansion`, `itemRequestFrom`, `shipmentDraftFrom`, `Expansion`, `knownShop`                                            | `EntrySurface.vue`, `useShorthandCapture.ts`, `quick-capture.spec.ts`                                            |
| `lib/quick-capture.ts`: `focusTarget`, `isSubmitKey`, `dictationTabVisible`                                                                                               | **bleiben**: `EntrySurface`, `NewEntryDialog`, `CaptureView`, `DictationCapture`                                 |
| `lib/new-entry.ts`: `SHORTHAND_KINDS`, `ShorthandKind`, `isShorthandKind`, `textOnLeave` (Zeile/aufgeklappt)                                                              | `EntrySurface`, `ShorthandLine`, `useShorthandCapture`                                                           |
| `shared/src/procurement/shorthand.ts`: `parseItemShorthand`, `parseShipmentShorthand`, `parseDateWord`, `DateWordMatch`, `ParsedItemShorthand`, `ParsedShipmentShorthand` | nur Frontend-Kurzschrift und `shorthand.test.ts`                                                                 |
| `shorthand.ts`: `matchShop`                                                                                                                                               | nur `useShorthandCapture` und Test                                                                               |
| `shorthand.ts`: `resolveShopQuery`, `ShopQueryResolution`, `shopNameFromQuery`                                                                                            | **bleiben**: `draft-from-model.ts`, `recheck.ts`, `scripts/dictation-eval/score.ts`                              |
| `shorthand.ts`: Typ `ShipmentShorthandKind`                                                                                                                               | **bleibt** (umbenannt): `procurementFormat.ts`, `new-entry.ts`, `useProcurementDialogs.ts`, `ShipmentDialog.vue` |
| `isDirty()` der vier Dialoge und von `EntryForm`                                                                                                                          | nur «Weniger Felder» (`EntrySurface.collapse`)                                                                   |

---

## 3. Paket K: Kurzschrift entfernen

Nur Frontend und `shared/`. Backend und API-Vertrag bleiben unverändert. Kann vor, nach oder
parallel zu Paket A laufen (keine gemeinsamen Dateien ausser Doku).

### 3.1 Zielbild

| Art       | Inhalt in «Neu erfassen» (Fenster und Seite)                                                           |
| --------- | ------------------------------------------------------------------------------------------------------ |
| Diktat    | unverändert (`DictationPanel`)                                                                         |
| Termin    | unverändert: volles Formular                                                                           |
| Aufgabe   | **volles Formular** (`TaskDialog` eingebettet) mit «Abbrechen» und «Anlegen», Titel mit Fokus          |
| Besorgung | **volles Formular** (`ItemDialog` eingebettet)                                                         |
| Sendung   | **volles Formular** (`ShipmentDialog` eingebettet; ohne Vorbelegung Art «Erwartet» wie im Anlegemodus) |

- Kein «Mehr Felder», kein «Weniger Felder», keine Zeile «Kurzschrift: ‹…›», keine Hinweise
  («Laden ‹…› gibt es noch nicht …»).
- Besorgen-Seite: Das Erfassungsfeld oben (`ItemCaptureField`) entfällt ersatzlos. Erfasst wird
  über «+ Neu» (ab `md`, Vorauswahl Besorgung, wie heute) bzw. den runden Knopf (Handy, Seite
  `/erfassen`, Vorauswahl Besorgung) – oder per Diktat. Ein besorgter Artikel gleichen Namens kommt
  beim Anlegen über das Formular weiterhin von selbst wieder auf die Liste
  (`ItemsService.create`, `relisted`), und «Wieder auf die Liste» in der Liste «Besorgt» bleibt.
- Beim Wechsel der Art wandert der Titel weiter mit (Formular → Formular), Diktat-Text und Titel
  vermischen sich weiter nie (`docs/spec-erfassen.md`, 6.6, Entscheid bleibt).

### 3.2 Änderungen im Einzelnen

`frontend/src/components/entry/EntrySurface.vue`

- Entfällt: `useShorthandCapture`, `shorthand`, `expanded`, `lineText`, `notes`, `lineRef`,
  `collapseBox`, `shorthandKind`, `expansionFor`, `expand`, `collapse`, `submitLine`, der Block
  `<template v-else-if="shorthandKind">` samt `ShorthandLine`, «Weniger Felder» und Hinweisliste.
- Alle vier Formular-Arten laufen wie heute «Termin»: `EntryForm` mit
  `dialogInputsFor(kind, props.context, entryText)`, `:key="formKey"`. Der Zweig
  `v-else-if="activeKind === 'event' && formInputs"` wird zu `v-else-if="formInputs"`.
- `setForm(dialogInputsFor(…))` beim Start für jede Formular-Art (nicht nur `event`), im
  `watch(activeKind)` und in `switchTo` für jede Art ausser Diktat.
- `busy` = `formRef.isSaving() || dictation.committing`.
- `tall` = immer `true` (Diktat und Formulare haben feste Höhe im Fenster). `NewEntryDialog`:
  Kommentar zur «natürlichen Höhe» der Kurzschrift-Zeile entfernen; die Höhe ist jetzt immer fest.
- `focusTarget()`: Diktat wie heute; sonst `finePointer() || keyboardPrimed() ? formField() :
null`.
- `shape()` = `${activeKind}:${formKey}`.
- Kopfkommentar der Datei anpassen («volles Formular» statt «Kurzschrift + mehr»).

`frontend/src/lib/new-entry.ts` (+ `new-entry.spec.ts`)

- Entfällt: `SHORTHAND_KINDS`, `ShorthandKind`, `isShorthandKind`.
- `textOnLeave(kind, state: { formTitle: string }): string | null` – Diktat `null`, sonst
  `formTitle`.
- `wantsKeyboard` bleibt (Aufgabe, Besorgung, Sendung `true`: der Stellvertreter hält die
  Tastatur, `focusTarget` gibt sie an das Titelfeld weiter; Termin `false`; Diktat ohne Karten
  `true`). Kommentar anpassen («Titelfeld» statt «Zeile»).
- Kommentare zur Kurzschrift (Zeilen 43, 70, 204) anpassen.

`frontend/src/lib/quick-capture.ts` (+ `quick-capture.spec.ts`)

- Entfällt: `Expansion`, `itemRequestFrom`, `shipmentDraftFrom`, `knownShop`, `itemExpansion`,
  `shipmentExpansion` samt Importen und Tests.
- Bleibt: `focusTarget`, `isSubmitKey`, `dictationTabVisible` samt Tests. Der Dateiname bleibt
  (weniger Umbau); Kopfkommentar anpassen.

Gelöscht

- `frontend/src/components/entry/ShorthandLine.vue`
- `frontend/src/components/procurement/ShorthandPreview.vue`
- `frontend/src/components/procurement/ItemCaptureField.vue`
- `frontend/src/components/procurement/resolveShops.ts`
- `frontend/src/composables/useShorthandCapture.ts`

`frontend/src/components/procurement/ShoppingList.vue`: `<ItemCaptureField />` und Import weg.

`isDirty()`: aus `EntryForm.vue` (Typ und Expose), `TaskDialog`, `EventDialog`, `ItemDialog`,
`ShipmentDialog` entfernen samt `cleanSnapshot`/`snapshot()`, sofern `grep isDirty` danach keinen
anderen Benutzer zeigt (`ShopsDialog.isDirty` ist eine eigene Funktion und bleibt).

Nur Kommentare: `DictationDraftCard.vue` (Zeile 29, «wie in `ShorthandPreview`» → «als Marken»),
`DictationCardEditor.vue` (Zeile 140), `ShipmentDialog.vue` (Zeile 72),
`useProcurementDialogs.ts` (Zeile 19: «etwa aus dem Diktat»), `lib/dictation-forms.ts` (Zeile 448)
und `dictation-forms.spec.ts` (Testname Zeile 621: «wie beim Anlegen von Hand»),
`router/table.ts` (Zeile 176) und `table.spec.ts` (Zeile 205) und `views/ProcurementView.vue`
(Zeile 11): Begründung «Erfassungsfeld» streichen, das Verhalten (Ansicht bleibt eingehängt)
bleibt.

`shared/`

- `shared/src/procurement/shorthand.ts` wird **`shared/src/procurement/shop-query.ts`** mit nur
  noch `normalizeShopName` (intern), `ShopQueryResolution`, `resolveShopQuery`,
  `shopNameFromQuery` und dem Typ, umbenannt von `ShipmentShorthandKind` in
  **`ShipmentEntryKind`** (`'EXPECTED' | 'READY' | 'RETURN' | 'SEND'`). Entfällt:
  `WEEKDAY_WORDS`, `parseDateWord`, `DateWordMatch`, `ParsedItemShorthand`, `parseItemShorthand`,
  `ParsedShipmentShorthand`, `parseShipmentShorthand`, `matchShop` und alle Hilfsfunktionen, die nur
  diese brauchen. Kommentare «Kurzschrift»/«Schnellerfassung» umschreiben («Ladenname aus dem
  Diktat»).
- `shared/src/index.ts`: Export auf `./procurement/shop-query.js`.
- `shorthand.test.ts` → `shop-query.test.ts`: nur die Fälle von `resolveShopQuery` und
  `shopNameFromQuery` (die heutigen `matchShop`-Fälle auf `resolveShopQuery` umschreiben).
- Importe nachführen: `shared/src/dictation/draft-from-model.ts`, `recheck.ts`;
  `frontend/src/components/procurement/procurementFormat.ts`, `lib/new-entry.ts`,
  `composables/useProcurementDialogs.ts`, `ShipmentDialog.vue` (Typname);
  `backend/scripts/dictation-eval/score.ts` (falls es den Pfad statt `@planner/shared` nutzt).
- `foldGerman`/`normalizeWord` (`text/fold.ts`) bleiben (Diktat, Läden).

### 3.3 Prüfung Paket K

- `grep -rn "parseItemShorthand\|parseShipmentShorthand\|parseDateWord\|matchShop\|ShorthandLine\|ShorthandPreview\|ItemCaptureField\|useShorthandCapture\|itemExpansion\|shipmentExpansion\|isShorthandKind\|ShipmentShorthandKind\|resolveShopQueries" frontend/src shared/src backend/src backend/scripts`
  → keine Treffer (ausser `api/schema.d.ts`, das generiert ist und nichts davon kennt).
- Tests: `new-entry.spec.ts` (`textOnLeave` neu: Diktat `null`, sonst Formulartitel;
  `wantsKeyboard` unverändert), `quick-capture.spec.ts` (nur noch `focusTarget`, `isSubmitKey`,
  `dictationTabVisible`), `shop-query.test.ts`. Alle übrigen Tests laufen unverändert.
- Browser-Checkliste für die Hauptsitzung: Fenster und Seite je Art (Aufgabe, Besorgung, Sendung
  zeigen sofort das Formular, Titel hat den Fokus mit Maus bzw. mit gehaltener Tastatur auf dem
  iPhone), Wechsel der Art nimmt den Titel mit, «Anlegen» legt an und schliesst, Besorgen-Seite ohne
  Feld oben, «+ Neu» auf Besorgen wählt Besorgung vor.

---

## 4. Paket A: Ändern per Diktat – Überblick

### 4.1 Wie es sich anfühlt

> «Die Physio am Donnerstag bitte auf Montag um 10 verschieben, das Olivenöl habe ich schon, und
> das Nachtessen mit Marco am Samstag fällt aus.»

Die Prüfliste zeigt drei Änderungskarten, alle angehakt:

- **Verschieben · Termin** – «Physio» – `Do 03.12., 14:00–15:00 → Mo 07.12., 10:00–11:00`
- **Gekauft · Besorgung** – «Olivenöl (Coop)» – `offen → gekauft`
- **Absagen · Termin** – «Nachtessen mit Marco, Sa 05.12., 19:00» – `→ in den Papierkorb (30 Tage
wiederherstellbar)`, rot umrandet

«3 übernehmen» ändert. Danach: Meldung «Diktat übernommen · 1 verschoben, 1 erledigt, 1 gelöscht»
mit **«Rückgängig»**.

### 4.2 Ablauf (wer ruft wen)

```
Gerät ── parse ─────────▶ Server ── Claude (nur Diktat, Kalender, Laden-/Tagnamen)
                           │  Modell: kind CHANGE + changeOp + targetKind/Title/Date/Time/Shop
                           │          + neue Werte in den gewohnten Feldern
                           ├─ draftFromModelEntry → Karte CHANGE (ohne Kandidaten)
                           ├─ DictationTargetsService.candidates (SQL: Mandant, Zustand, Zeitraum)
                           ├─ rankTargets (shared, im Code): Ähnlichkeit + Datumshinweis
                           └─ Karte mit ≤ 5 Kandidaten samt «vorher» → dictation_results (24 h)
Gerät: Karte zeigt vorher → nachher (applyChange, shared); Wahl, Bearbeiten, Haken
Gerät ── targets (Wiederöffnen, vor commit) ─▶ frische «vorher»-Werte, gewählter bleibt gewählt
Gerät ── commit ─▶ je Karte eigene Transaktion: dictation_entries (op), Eintrag sperren,
                   «vorher» vergleichen (E6), Fachdienst …Within, dictation_changes (Rückgängig)
Gerät ◀─ CHANGED | DONE | DELETED | FAILED(Grund) ── Meldung mit «Rückgängig»
Gerät ── undo { entryIds } ─▶ je Eintrag: «nachher» noch da? → alte Werte / reopen / restore
```

---

## 5. Wire-Schema und flache Form

### 5.1 Erweiterung (klein gehalten)

Keine neuen Objekte, keine neue Liste; nur **5 skalare Eigenschaften** und **2 Enum-Werte** in den
bestehenden Listen `dates`/`times`:

| Eigenschaft (Wire und flach)   | Typ                                                  | Bedeutung                                                                                                           |
| ------------------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `changeOp`                     | Enum `UPDATE \| DONE \| DELETE \| NONE`              | Nur bei `kind` CHANGE: verschieben/ändern, erledigt/gekauft/abgeholt, löschen/absagen. Sonst `NONE`.                |
| `targetKind`                   | Enum `TASK \| EVENT \| PURCHASE \| SHIPMENT \| NONE` | Art des **bestehenden** Eintrags, wenn erkennbar; `NONE` = offen (Suche über alle Arten).                           |
| `targetTitle`                  | string                                               | Stichworte zum bestehenden Eintrag, in den Worten des Diktats («Physio», «Nachtessen mit Marco», «Olivenöl»).       |
| `targetShop`                   | string                                               | Laden bzw. Händler, mit dem der bestehende Eintrag beschrieben wird («das Olivenöl vom Coop», «das Galaxus-Paket»). |
| `shiftMinutes`                 | integer                                              | Relative Verschiebung: «eine Stunde später» 60, «einen Tag früher» −1440, «um eine Woche» 10080. Sonst 0.           |
| `dates[].field` + `targetDate` | neuer Wert in `DICTATION_DATE_FIELDS`                | **Bisheriges** Datum bzw. Wochentag des Eintrags («die Physio am Donnerstag»), mit denselben `basis`-Regeln.        |
| `times[].field` + `targetTime` | neuer Wert in `DICTATION_TIME_FIELDS`                | **Bisherige** Uhrzeit («den Zahnarzt um drei»).                                                                     |

Die **neuen Werte** stehen in den gewohnten Feldern (nur Gesagtes, Platzhalter = unverändert):
`title` (nur bei Umbenennen), `date`, `endDate`, `onDate`, `dueDate`, `fromDate`, `neededBy`,
`expectedOn`, `pickupUntil`, `sendBy` (in `dates`), `startTime`, `endTime` (in `times`),
`durationMinutes`, `allDay` (nur `true` wirkt), `location`, `quantity`, `shop`, `merchant`,
`pickupPlace`, `tracking`, `priority` (nur ≠ `NONE` wirkt), `note` (wird angehängt, E9),
`shipmentType` (nur `READY` wirkt, E4). `kind` bleibt `CHANGE`.

**Gemessen** (Skript im Scratchpad über `dictationJsonSchema()`, gleiche Serialisierung, ohne
Netz):

|                            | Zeichen                   | Eigenschaften je Eintrag | Objekte | Enum-Werte |
| -------------------------- | ------------------------- | ------------------------ | ------- | ---------- |
| heute (Messreihe)          | 2'210                     | 21                       | 5       | 46         |
| mit Erweiterung            | **2'553** (+343, +15.5 %) | **26**                   | **5**   | **57**     |
| zum Vergleich: gescheitert | rund 5'900                | –                        | 13      | –          |

Die Grammatik wächst mit wiederholten Objekten; hier kommt keines dazu (das Datumsobjekt bleibt
einmal im Schema, der bestehende Test dazu bleibt grün). Die Erweiterung liegt weit unter der
gescheiterten Fassung. **Bewiesen ist das erst mit einem echten Aufruf** (siehe Risiken 21.1).

### 5.2 Wire-Form (`backend/src/dictation/dictation-model-schema.ts`)

- `dictationWireEntrySchema` bekommt `changeOp`, `targetKind`, `targetTitle`, `targetShop`,
  `shiftMinutes` (alle Pflicht, wie jedes Feld an die KI), Reihenfolge **am Ende** nach
  `tracking` (das Schema ändert sich ohnehin; die Reihenfolge hält die Diff lesbar).
- `toFlatEntry` übernimmt die fünf Skalare; `targetDate`/`targetTime` kommen über die bestehenden
  Schleifen (alle `DICTATION_DATE_FIELDS`/`DICTATION_TIME_FIELDS`).
- Neue Aufzählungen in `shared/src/dictation/model-entry.ts`:
  `DICTATION_CHANGE_OPS_MODEL = ['UPDATE', 'DONE', 'DELETE', 'NONE']`,
  `DICTATION_TARGET_KINDS_MODEL = ['TASK', 'EVENT', 'PURCHASE', 'SHIPMENT', 'NONE']`;
  `DICTATION_DATE_FIELDS` + `'targetDate'`, `DICTATION_TIME_FIELDS` + `'targetTime'`
  (`DICTATION_UNSURE_FIELDS` erweitert sich dadurch selbst; dazu `'targetTitle'`, `'changeOp'`).
- **Achtung bei `DICTATION_DATE_FIELDS`:** Wer heute über alle Datumsfelder läuft
  (`draftFromModelEntry`/`Collector`, `convertDraft` für `UNTYPED`, Messreihen-Bewerter), muss
  `targetDate`/`targetTime` bei Nicht-CHANGE-Einträgen übergehen. Ein Test pro Stelle.

### 5.3 Flache Form (`shared/src/dictation/model-entry.ts`)

```ts
changeOp: z.enum(DICTATION_CHANGE_OPS_MODEL).default('NONE'),
targetKind: z.enum(DICTATION_TARGET_KINDS_MODEL).default('NONE'),
targetTitle: z.string().default(''),
targetShop: z.string().default(''),
shiftMinutes: z.number().int().default(0),
targetDate: dateField.default(EMPTY_DATE),
targetTime: timeField.default(EMPTY_TIME),
```

Mit Vorgabewerten, damit gespeicherte Ergebnisse (24 h), Karten auf dem Gerät und das Fixture
`backend/test/fixtures/messreihe-2026-12-02.json` weiter gelesen werden. `strictObject` bleibt
(fremde Felder weiter abgelehnt). Test: ein Eintrag ohne die neuen Felder parst und bekommt die
Platzhalter.

### 5.4 Test der Prüfsumme

`dictation-model-schema.spec.ts`: Die Konstanten der Messreihe bleiben als Beleg stehen (umbenannt
in `MESSREIHE_2026_12_02_*`, Kommentar: «so lief die Messreihe»). Neu
`SCHEMA_2026_12_14_LENGTH`/`_SHA256` für die erweiterte Form mit dem Kommentar **«noch nicht gegen
die API gemessen; vor dem Produktivbetrieb Messreihe nach Ja des Nutzers»**. Weitere Tests:
weiterhin 5 Objekte; 26 Eigenschaften im Eintrag; `"TODAY_OFFSET"` genau einmal; `toFlatEntry` mit
`targetDate`/`targetTime` und den Skalaren; Wire-Beispiel `sampleWire` um die fünf Felder ergänzt.

---

## 6. Prompt (`backend/src/dictation/dictation-prompt.ts`)

Der Systemtext bleibt fest und bytegleich (ohne Datum, ohne Namen). Änderungen:

1. **Einleitung** («Du teilst Diktate … auf»): ergänzen um «Die Person kann auch bestehende
   Einträge ändern; du beschreibst dann nur, welcher Eintrag gemeint ist und was sich ändert. Du
   kennst die bestehenden Einträge nicht und erfindest keine.»
2. **Ausgabe:** die fünf neuen Felder in die Platzhalterregel aufnehmen (`changeOp` und
   `targetKind` `"NONE"`, `targetTitle`/`targetShop` `""`, `shiftMinutes` 0); `targetDate` in die
   Liste der Datumsfelder, `targetTime` in die Uhrzeiten.
3. **Abschnitt `CHANGE` ersetzen** durch einen eigenen Abschnitt:

```
# Änderungen an Bestehendem (kind CHANGE)
- CHANGE, wenn die Person etwas schon Erfasstes ändern will: verschieben («verschieb die
  Vorstandssitzung auf Mittwoch», «das Abendessen eine Stunde später»), etwas daran ändern («beim
  Reis lieber ein Kilo», «der Kurs ist im Raum 4»), als erledigt melden («das Formular habe ich
  unterschrieben», «den Joghurt habe ich schon», «das Paket habe ich abgeholt») oder löschen bzw.
  absagen («das Abendessen mit Lea fällt aus», «streich den Reis»).
- changeOp: UPDATE (verschieben oder ändern), DONE (erledigt, gekauft, abgeholt, abgegeben,
  durchgeführt), DELETE (löschen, streichen, absagen, fällt aus).
- Den bestehenden Eintrag beschreibst du nur: targetKind (seine Art, NONE wenn unklar),
  targetTitle (Stichworte in den Worten der Person, ohne Datum und Laden), targetShop (Laden oder
  Händler, wenn er zur Beschreibung genannt wird), targetDate und targetTime (das bisherige Datum
  bzw. die bisherige Uhrzeit, wenn genannt: «die Vorstandssitzung am Dienstag»).
- Die neuen Werte stehen in den gewohnten Feldern der Art des bestehenden Eintrags, nur was gesagt
  wurde: neuer Tag eines Termins in date, einer Aufgabe in onDate, dueDate oder fromDate, neue
  Uhrzeit in startTime bzw. endTime, neue Dauer in durationMinutes, neuer Ort in location, neue
  Menge in quantity, neuer Laden in shop, neue Frist einer Sendung in expectedOn, pickupUntil oder
  sendBy, Sendungsnummer in tracking, Priorität in priority, Ergänzung in note. title nur, wenn der
  Eintrag einen neuen Namen bekommt, sonst "".
- Relative Verschiebungen («eine Stunde später», «zwei Tage früher») schreibst du nur in
  shiftMinutes, in Minuten, früher negativ. Rechne keine neue Uhrzeit aus, die nicht gesagt wurde.
- Eine Paket-Sendung, die jetzt abholbereit liegt, ist UPDATE mit shipmentType READY (dazu
  pickupPlace und pickupUntil, wenn gesagt).
- Ein CHANGE pro gemeintem Eintrag. Erfasse daraus nie zusätzlich einen neuen Eintrag. title,
  fragment wie immer; alle übrigen Felder bleiben Platzhalter.
- Korrekturen im Sprechen gelten auch hier: «auf Dienstag, nein, Mittwoch» ergibt Mittwoch.
- Kein CHANGE: ein neu genannter Eintrag mit Datum («Vorstandssitzung am Mittwoch um zehn»), auch
  wenn es ihn schon geben könnte; das Erkennen von Doppeltem macht die App. Im Zweifel neu
  erfassen.
- Bezieht sich die Änderung auf etwas, das im selben Diktat neu genannt wurde («Coiffeur am Montag,
  nein, lieber Dienstag»), ist es eine Korrektur, kein CHANGE.
```

4. **Beispiele** (neue, erfundene Sätze; der Trockenlauf meldet Überschneidungen ≥ 4 Wörter mit dem
   Datensatz, Abschnitt 17):

```
9. «Die Vorstandssitzung am Dienstag bitte auf Donnerstag um elf schieben, und das Abendessen
   heute eine halbe Stunde später.»
- CHANGE «»: changeOp UPDATE; targetKind EVENT; targetTitle «Vorstandssitzung»; targetDate
  WEEKDAY weekday 2; date WEEKDAY weekday 4; startTime 11:00 BARE.
- CHANGE «»: changeOp UPDATE; targetKind EVENT; targetTitle «Abendessen»; targetDate
  TODAY_OFFSET offset 0; shiftMinutes 30.

10. «Den Joghurt von der Migros habe ich schon, beim Reis lieber ein Kilo, und das Formular für
    die Gemeinde ist erledigt. Die Velopumpe kannst du streichen.»
- CHANGE: DONE; PURCHASE; targetTitle «Joghurt»; targetShop «Migros».
- CHANGE: UPDATE; PURCHASE; targetTitle «Reis»; quantity «1 Kilo».
- CHANGE: DONE; TASK; targetTitle «Formular für die Gemeinde».
- CHANGE: DELETE; NONE; targetTitle «Velopumpe».

11. «Der eingeschriebene Brief liegt auf der Post Oerlikon, abholen bis Samstag. Neu: am Freitag
    um acht Uhr abends Konzert in der Tonhalle.»
- CHANGE: UPDATE; SHIPMENT; targetTitle «eingeschriebener Brief»; shipmentType READY;
  pickupPlace «Post Oerlikon»; pickupUntil WEEKDAY weekday 6.
- EVENT «Konzert»: date WEEKDAY weekday 5; startTime 20:00 EXACT; location «Tonhalle».
```

Das bisherige Beispiel 3 (Korrektur «Montag, nein, Donnerstag») bleibt und zeigt die
Abgrenzung neu/Korrektur.

5. **Unsicher:** «Setze targetTitle in unsure, wenn nicht klar ist, welcher Eintrag gemeint ist;
   changeOp, wenn unklar ist, ob löschen oder erledigt gemeint ist.»

Kosten: Der Systemtext wächst um schätzungsweise 700 bis 900 Tokens (+8 bis 10 %), also etwa
**+0.15 bis 0.2 US-Cent pro Diktat** bei Sonnet 5.5. Die Antwort einer Änderung ist kürzer als die
eines neuen Termins (weniger Felder). Messung nach Ja des Nutzers.

---

## 7. Karten-Vertrag (`shared/src/contracts/dictation.ts`)

### 7.1 Neue Konstanten

```ts
export const DICTATION_DRAFT_KINDS = [
  'TASK',
  'EVENT',
  'ITEM',
  'SHIPMENT',
  'UNTYPED',
  'CHANGE',
  'CHANGE_NOTICE',
]
export const DICTATION_CHANGE_OPS = ['UPDATE', 'DONE', 'DELETE'] as const
export const DICTATION_TARGET_STATES = ['FOUND', 'AMBIGUOUS', 'NONE'] as const
export const DICTATION_TARGET_MAX_CANDIDATES = 5
export const DICTATION_TARGETS_MAX_ENTRIES = 60
export const DICTATION_UNDO_MAX_ENTRIES = 100
export const DICTATION_UNDO_TTL_HOURS = 24
export const DICTATION_COMMIT_STATUSES = [
  'CREATED',
  'RELISTED',
  'CHANGED',
  'DONE',
  'DELETED',
  'FAILED',
]
export const DICTATION_UNDO_STATUSES = [
  'UNDONE',
  'ALREADY',
  'CONFLICT',
  'GONE',
  'EXPIRED',
  'FAILED',
]
```

`CHANGE_NOTICE` bleibt **nur lesend** im Vertrag (Ergebnisse bis 24 h, Karten auf Geräten); der
Server erzeugt sie nicht mehr. Ein späterer Aufräum-Schritt (nach dem 15.01.2027) darf sie
entfernen; bis dahin bleibt die Darstellung als Hinweiskarte unverändert.

Neue Marken (`DICTATION_FLAG_FIELDS` + `'target'`, `'op'`; `DICTATION_FLAG_CODES` mit Text):

| Code               | Feld                 | Stufe   | Text                                            |
| ------------------ | -------------------- | ------- | ----------------------------------------------- |
| `TARGET_CHOOSE`    | `target`             | INVALID | Eintrag wählen                                  |
| `TARGET_NOT_FOUND` | `target`             | INVALID | Kein passender Eintrag gefunden                 |
| `TARGET_GONE`      | `target`             | INVALID | Eintrag nicht mehr vorhanden                    |
| `TARGET_CHANGED`   | `target`             | UNSURE  | Eintrag inzwischen geändert, bitte prüfen       |
| `TARGET_SAME`      | `target`             | INVALID | Derselbe Eintrag wie in einer Karte weiter oben |
| `OP_MISSING`       | `op`                 | INVALID | Was soll geschehen?                             |
| `CHANGE_EMPTY`     | `card`               | INVALID | Keine Änderung erkannt                          |
| `NOT_FOR_KIND`     | `op`                 | INVALID | Geht bei dieser Art nicht                       |
| `DELIVERY_WINDOW`  | `op`                 | INVALID | Lieferfenster bei der Sendung entfernen         |
| `SHIFT_ROUNDED`    | `fromDate`/`dueDate` | UNSURE  | auf ganze Tage gerundet                         |

Bestehende Codes werden für die neuen Werte wiederverwendet (`PAST`, `SAME_WEEKDAY`,
`THIS_OR_NEXT_WEEK`, `MORNING_OR_EVENING`, `END_BEFORE_START`, `FROM_AFTER_DUE`,
`WRONG_FOR_SHIPMENT_TYPE`, `SHOP_AMBIGUOUS`, `MODEL_UNSURE`, `RECOGNITION_FIX`).

### 7.2 Schnappschuss «vorher» (Wanduhrzeit Zürich, wie die Entwürfe)

```ts
export const dictationTargetSnapshotSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('TASK'), title, fromDate: plainDate.nullable(),
    dueDate: plainDate.nullable(), estimatedMinutes: int.nullable(), priority: enum,
    statusCategory: z.enum(STATUS_CATEGORIES) }),
  z.object({ kind: z.literal('EVENT'), title, allDay: boolean, date: plainDate,
    endDate: plainDate.nullable(), startTime: timeOfDay.nullable(), endTime: timeOfDay.nullable(),
    location: string.nullable(), status: z.enum(EVENT_STATUSES),
    seriesId: string.nullable(), deliveryWindow: boolean }),
  z.object({ kind: z.literal('ITEM'), title, quantity: string.nullable(),
    neededBy: plainDate.nullable(), shops: z.array({ shopId, name }).max(20),
    acquired: boolean }),
  z.object({ kind: z.literal('SHIPMENT'), title, shipmentType: z.enum(DICTATION_SHIPMENT_KINDS),
    done: boolean, expectedOn, pickupUntil, sendBy: plainDate.nullable(),
    tracking: string.nullable(), merchant: { shopId, name }.nullable(),
    pickupPlace: { shopId, name }.nullable() }),
])
```

Nicht im Schnappschuss: Beschreibung/Notiz (bis 50'000 Zeichen; das Anhängen braucht sie nicht,
E9), Tags, Erinnerungen. Gebaut wird er von **reinen Funktionen in `shared/`**
(`dictation/target-snapshot.ts`: `taskSnapshot`, `eventSnapshot`, `itemSnapshot`,
`shipmentSnapshot` aus schmalen Eingaben mit `Date`), damit Suche, `targets` und Commit genau
dieselben Werte vergleichen. Aufgabenfristen über `deadlineDayStart` → `localDateOf` (wie
`duplicateLabel`); Termine über `localDateOf`/`wallClockOf`, ganztägig über `startDate`/`endDate`.

### 7.3 Kandidat und Änderungswerte

```ts
export const dictationTargetCandidateSchema = z.object({
  entityKind: z.enum(DICTATION_ENTITY_KINDS),
  /** UUID; bei gerechneten Serienvorkommen der Instanzschlüssel `<seriesId>@<ISO>`. */
  entityId: z.string().max(120),
  /** «Termin Physio, Do 03.12., 14:00» (duplicateLabel; Besorgung mit Laden: «Besorgung Olivenöl (Coop)»). */
  label: z.string().max(300),
  score: z.number().min(0).max(2),
  before: dictationTargetSnapshotSchema,
})

/** Neue Werte, nur Gesagtes bzw. Bearbeitetes; `null` = unverändert. */
export const dictationChangeValuesSchema = z.object({
  title: z.string().max(500).nullable(),
  // Termin
  date: plainDate.nullable(), endDate: plainDate.nullable(),
  startTime: timeOfDay.nullable(), endTime: timeOfDay.nullable(),
  durationMinutes: z.number().int().positive().max(MAX_ESTIMATED_DURATION_MINUTES).nullable(),
  allDay: z.literal(true).nullable(),
  location: z.string().max(500).nullable(),
  // Aufgabe
  fromDate: plainDate.nullable(), dueDate: plainDate.nullable(),
  estimatedMinutes: …nullable(), priority: z.enum(TASK_PRIORITIES).exclude(['NONE']).nullable(),
  // Besorgung
  quantity: z.string().max(50).nullable(), neededBy: plainDate.nullable(),
  shops: z.array(dictationShopRefSchema).min(1).max(20).nullable(),
  // Sendung
  expectedOn, pickupUntil, sendBy: plainDate.nullable(),
  tracking: z.string().max(2000).nullable(),
  merchant: dictationShopRefSchema.nullable(), pickupPlace: dictationShopRefSchema.nullable(),
  ready: z.literal(true).nullable(),
  // alle
  noteAppend: z.string().max(2000).nullable(),
  shiftMinutes: z.number().int().min(-525_600).max(525_600).nullable(),
})
```

### 7.4 Änderungskarte

```ts
export const dictationChangeDraftSchema = z.object({
  kind: z.literal('CHANGE'),
  ...draftCommon, // title = Anzeige (Stichworte), fragment, flags, hints, duplicate: null
  op: z.enum(DICTATION_CHANGE_OPS).nullable(), // null → rot OP_MISSING
  targetKind: z.enum(DICTATION_ENTITY_KINDS).nullable(), // null = über alle Arten gesucht
  query: z.object({
    title: z.string().max(200),
    day: plainDate.nullable(),
    /** Wochentag gesagt: auch der Tag eine Woche früher zählt (8.3). */
    dayFlexible: z.boolean(),
    time: timeOfDay.nullable(),
    shop: z.string().max(100).nullable(),
  }),
  candidates: z.array(dictationTargetCandidateSchema).max(DICTATION_TARGET_MAX_CANDIDATES),
  targetState: z.enum(DICTATION_TARGET_STATES),
  /** Gewählt: `entityId` eines Kandidaten oder null. */
  targetId: z.string().max(120).nullable(),
  changes: dictationChangeValuesSchema,
})
```

`dictationDraftSchema` und `dictationCommittableDraftSchema` bekommen `dictationChangeDraftSchema`.
Die Prüfung, dass `targetId` unter `candidates` steht, macht `validateChangeDraft` (rein), nicht
zod. «Nachher» wird **nicht gespeichert**, sondern immer aus `before` und `changes` gerechnet
(7.5); so bleibt es nach einer Neuprüfung richtig.

### 7.5 Reine Funktionen (`shared/src/dictation/change.ts`)

```ts
/** Aus dem Modelleintrag (kind CHANGE): op, targetKind, query, changes, Marken. Ohne Kandidaten. */
export function changeDraftFromModel(
  entry: DictationModelEntry,
  c: Collector,
  ctx,
): DictationChangeDraft

/** «Nachher» für einen Kandidaten. */
export function applyChange(
  before: DictationTargetSnapshot,
  op: DictationChangeOp,
  changes: DictationChangeValues,
): { after: DictationTargetSnapshot; touched: TouchedField[]; flags: DictationFlag[] }

/** Felder, die verglichen und zurückgesetzt werden. */
export type TouchedField =
  | 'title'
  | 'timing'
  | 'location'
  | 'dates'
  | 'estimatedMinutes'
  | 'priority'
  | 'quantity'
  | 'neededBy'
  | 'shops'
  | 'expectedOn'
  | 'pickupUntil'
  | 'sendBy'
  | 'tracking'
  | 'merchant'
  | 'pickupPlace'
  | 'ready'
  | 'status'
  | 'note'

/** Stimmen die berührten Felder überein? (E6) */
export function sameTouched(a: Snapshot, b: Snapshot, touched: readonly TouchedField[]): boolean

/** Request(s) an die Fachdienste: Update-Request bzw. Aktion. */
export function changeToRequest(
  card: DictationChangeDraft,
  ctx: { dictatedAt: Date },
): ChangeRequestResult
/** Update-Request, der die berührten Felder auf `before` zurücksetzt. */
export function revertRequest(
  before: Snapshot,
  touched: readonly TouchedField[],
): ChangeRequestResult

/** Anzeige: «Do 03.12., 14:00–15:00 → Mo 07.12., 10:00–11:00» bzw. je Feld «Menge: 2 Liter → 1 Kilo». */
export function changeSummary(before, after, touched, today: PlainDate): ChangeSummaryLine[]
/** «Verschieben», «Ändern», «Erledigt», «Gekauft», «Abgeholt», «Abgegeben», «Durchgeführt», «Löschen», «Absagen». */
export function changeOpLabel(op, before: Snapshot | null, touched): string
export function validateChangeDraft(draft: DictationChangeDraft): DictationChangeDraft // Marken neu
```

**Regeln von `applyChange`** (jede Regel ein Test):

| Art       | Regel                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Termin    | Nur neuer Tag → Uhrzeit und Dauer bleiben; mehrtägig/ganztägig: `endDate` rückt um gleich viele Tage. Nur neue Beginnzeit → Dauer bleibt (Ende rückt mit). Neue Endzeit → Ende neu; ohne Zusatz vor dem Beginn → Folgetag, `NEXT_DAY` gelb. Dauer → Ende = Beginn + Dauer. `shiftMinutes` → Beginn und Ende (bzw. ganztägig: ganze Tage, sonst `SHIFT_ROUNDED`) über `resolveWallClock` (Zeitumstellung!). `allDay: true` → Uhrzeiten weg, Ende = Tag. Ein gesagtes Datum **und** `shiftMinutes`: das Datum gilt, die Verschiebung fällt weg (`MODEL_UNSURE` an `date`). Prüfung mit `validateEventTiming`. `touched`: `timing` bei jeder Zeitänderung, sonst je Feld. |
| Aufgabe   | Modell `onDate` → `fromDate = dueDate = Tag`; `dueDate`/`fromDate` einzeln. Hatte die Aufgabe «am» (`fromDate == dueDate`) und es kommt nur `dueDate` → beide. `shiftMinutes` → beide Tage um `round(min/1440)` Tage, nicht ganze Tage → `SHIFT_ROUNDED`. `FROM_AFTER_DUE` wie beim Anlegen. Uhrzeit bei Aufgaben → `noteAppend` «um HH:MM» mit Hinweis `TASK_TIME` (wie beim Anlegen). `priority`, `estimatedMinutes` (aus `durationMinutes`). DONE: Status → erledigt; nur bei offenen (`statusCategory` nicht DONE/CANCELLED).                                                                                                                                      |
| Besorgung | `quantity`, `neededBy` (aus `neededBy`, sonst aus `date`/`dueDate`/`onDate` mit `MODEL_UNSURE`), `shops` ersetzt die Liste (neuer Laden als `NEW`, mehrdeutig `AMBIGUOUS` → rot wie beim Anlegen). DONE: gekauft.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Sendung   | Fristen nach Richtung: IN → `expectedOn`, `pickupUntil`; OUT → `sendBy`. Ein Datum im falschen Feld (`date`, `dueDate`) wird nach `shipmentType` zugeordnet (`MODEL_UNSURE`); passt es nicht → `WRONG_FOR_SHIPMENT_TYPE` rot. `tracking`, `merchant`, `pickupPlace`. `ready` nur bei `EXPECTED` (IN, nicht erledigt), sonst `NOT_FOR_KIND`. DONE: erledigt (erhalten/abgeholt bzw. abgegeben).                                                                                                                                                                                                                                                                         |
| alle      | `title` → Titel/Name. `noteAppend` → Beschreibung (Aufgabe, Termin) bzw. Notiz (Besorgung, Sendung) bekommt eine neue Zeile. UPDATE ohne ein einziges wirksames Feld → `CHANGE_EMPTY`. DELETE: `after = null`, keine `touched` ausser Existenz. Eszett → «ss» in allen Texten. Neue Daten in der Vergangenheit → `PAST` rot (wie beim Anlegen).                                                                                                                                                                                                                                                                                                                        |

**Herleitung aus dem Modell** (`changeDraftFromModel`):

- `changeOp` `NONE` → `op: null` + `OP_MISSING`; `targetKind` `NONE` → `null`; `PURCHASE` → `ITEM`.
- `query.title` = `targetTitle` (Eszett → «ss», getrimmt), ersatzweise `title`; leer → keine
  Suche, `TARGET_NOT_FOUND`.
- `query.day` aus `targetDate` nach denselben Datumsregeln wie neue Daten (`dates.ts`);
  `dayFlexible = true` bei `WEEKDAY`, `THIS_WEEKDAY`, `NEXT_WEEKDAY` (gleicher Wochentag und
  «nächsten Freitag» sind beim **Suchen** keine Frage: beide Wochen zählen, 8.3). Marken am
  bisherigen Datum entstehen nicht (es ist nur ein Hinweis). `PAST` ist hier erlaubt (ein Termin
  gestern als durchgeführt).
- `query.time` aus `targetTime` (Faustregel BARE wie sonst), `query.shop` aus `targetShop`.
- Neue Werte über den bestehenden `Collector` (Datums- und Uhrzeitregeln, Marken an den Feldern),
  die Felder je nach `targetKind` bzw. allgemein (Tabelle oben).
- Karte: `title` = `query.title` (Anzeige), `candidates: []`, `targetState: 'NONE'`,
  `targetId: null` – die Suche füllt das (Abschnitt 9).

**Haken zu Beginn** (`initialChecked`): `CHANGE` angehakt, ausser `targetState === 'NONE'` (dann
`false` und nicht anhakbar, wie die frühere Hinweiskarte). `AMBIGUOUS` ist angehakt, aber rot
(`TARGET_CHOOSE`) und wird nicht gesendet, bis gewählt ist – wie «Art wählen».

**Gleicher Eintrag in zwei Karten** (`markSameTarget(cards)`, rein, neben `markRepeats`): Zeigt
eine spätere Änderungskarte auf dieselbe `targetId` wie eine frühere, bekommt sie
`TARGET_SAME` (rot). Grund: Die zweite würde beim Übernehmen am geänderten «vorher» scheitern;
lieber vorher sagen. Wählt man einen anderen Kandidaten oder entfernt die erste, fällt die Marke.

**«Stattdessen neu anlegen»** (`convertDraft(card, toKind)` für `CHANGE`): wie heute `UNTYPED` →
Art: aus dem ursprünglichen Modelleintrag die Felder der Zielart, Titel aus `targetTitle`
(Modell hat sich geirrt, es war Neues). Rückweg zur Änderungskarte über `previousDrafts` wie beim
Art-Wechsel.

---

## 8. Kandidatensuche

### 8.1 Laden (Backend, `DictationTargetsService`, nur lesend, nur im Mandanten)

| Art       | SQL bzw. Quelle                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Aufgabe   | `tasks t JOIN statuses s` mit `t.workspace_id = $1 AND t.deleted_at IS NULL AND s.category NOT IN ('DONE','CANCELLED')`; Spalten `id, title, earliest_start_at, latest_end_at, estimated_duration_minutes, priority, s.category, created_at`.                                                                                                                                                                                       |
| Termin    | `CalendarService.eventsBetween` (Serienvorkommen inklusive, gelöschte nicht) in Fenstern ≤ 31 Tage (`eventDayWindows`): **mit Tageshinweis** von `day − 7` bis `day + 7` (bei `dayFlexible` ab `day − 7`), untere Grenze nie vor `today − 30`; **ohne** von `today` bis `today + 60`. Lieferfenster: `EXISTS (SELECT 1 FROM shipments WHERE event_id = e.id AND deleted_at IS NULL)` für die geladenen Zeilen-IDs in einer Abfrage. |
| Besorgung | `procurement_items` offen (`acquired_at IS NULL AND deleted_at IS NULL`) samt Läden (`procurement_item_shops` → `shops`, nicht gelöscht, nach Position).                                                                                                                                                                                                                                                                            |
| Sendung   | `shipments` offen (`done_at IS NULL AND deleted_at IS NULL`) mit Händler- und Abholort-Namen.                                                                                                                                                                                                                                                                                                                                       |

Geladen wird nur, was die Karten brauchen (Arten der Abfragen; `targetKind null` → alle vier).
Die Mengen sind klein (eine Installation, offene Einträge, Termine ≤ 75 Tage). **Nichts davon geht
an Claude** (Unit-Test über den Request-Body wie bei den Duplikaten; die Suche läuft ohnehin erst
nach dem Aufruf).

### 8.2 Titel-Ähnlichkeit (`shared/src/dictation/targets.ts`, rein)

- `targetTokens(text)`: `duplicateKey(text)` (Gross/Klein, Umlaute, Satzzeichen), in Wörter
  geteilt, **Füllwörter weg**: `der die das den dem des ein eine einen einem einer mit beim bei
im in am an vom von zum zur für fuer und mein meine meinen bitte noch`. Bleibt nichts, gelten
  alle Wörter.
- `titleScore(query, title)` → 0 bis 1:
  1. gleicher Schlüssel (`duplicateKey`) → **1.0**;
  2. jedes Anfragewort steckt in einem Titelwort oder umgekehrt, jeweils als Wortanfang mit
     mindestens 4 Zeichen («physio» ↔ «physiotherapie», «zahnarzt» ↔ «zahnarzttermin») oder
     gleich → **0.85**;
  3. die Anfrage ohne Leerzeichen steckt im Titel ohne Leerzeichen oder umgekehrt, mindestens
     5 Zeichen («velopumpe» in «velo pumpe zurueckbringen») → **0.75**;
  4. sonst Dice-Koeffizient der Zeichen-Trigramme beider Schlüssel ohne Leerzeichen (mit Rand
     `  `), Wert × 0.8; unter **0.45** → 0.
- Ein Teil der Anfragewörter trifft (z. B. 2 von 3) → 0.6 × Anteil + 0.2, wenn mindestens ein Wort
  nach Regel 2 trifft (Teiltreffer «Offerte Maler» ↔ «Offerte für Küche»: kleiner als ein voller).

### 8.3 Gewichtung (`scoreCandidate`)

| Hinweis                                                          | Wirkung                                                                                                                                                                              |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `targetKind` gesetzt                                             | nur Kandidaten dieser Art                                                                                                                                                            |
| Tageshinweis, Kandidat trifft den Tag                            | **+0.25** (Termin: berührt den Tag, `eventCandidateDays`; Aufgabe: «ab» oder «bis»; Besorgung: «benötigt bis»; Sendung: eine ihrer Fristen). Bei `dayFlexible` zählt auch `day − 7`. |
| Tageshinweis, Kandidat hat ein anderes Datum                     | **−0.3** (ein Kandidat ganz ohne Datum: −0.1)                                                                                                                                        |
| Uhrzeithinweis, Beginn gleich                                    | **+0.15**; abweichend **−0.15**                                                                                                                                                      |
| Ladenhinweis (`resolveShopQuery` gegen die Läden des Kandidaten) | trifft **+0.15**; Kandidat hat Läden, keiner trifft **−0.2**                                                                                                                         |
| Operation passt nicht zum Zustand                                | DONE bei schon erledigtem: wird gar nicht geladen; READY nur bei erwarteten Sendungen (sonst ×0.5)                                                                                   |

Gesamt = `titleScore` + Summe der Hinweise; **Kandidat ab 0.5**. Ein Titel unter 0.45 wird nie
durch Hinweise gerettet (sonst fände «Physio am Donnerstag» jeden Donnerstagstermin).

### 8.4 Auswahl (`rankTargets`)

1. Serien zusammenfassen: mehrere Vorkommen derselben Serie → nur das beste (bei Gleichstand das
   nächste ab heute). Der Kandidat zeigt im Label «(Serie, nur dieser Termin)».
2. Sortieren nach Punkten, dann (Termine) nächster Beginn ab heute, dann `createdAt` neuer zuerst;
   höchstens **5**.
3. Zustand:
   - keiner → `NONE`, `TARGET_NOT_FOUND`;
   - **genau einer**, oder der beste hat **≥ 0.8** und liegt **≥ 0.2** vor dem zweiten → `FOUND`,
     `targetId` = bester;
   - sonst `AMBIGUOUS`, `targetId: null`, `TARGET_CHOOSE`.
4. Ist der gewählte Kandidat ein Lieferfenster und `op` DELETE → `DELIVERY_WINDOW` (E11). Ist
   `op` DONE bei einem Termin, der schon COMPLETED ist → bleibt wählbar; das Übernehmen meldet
   `noop` (12.3).

Konstanten in `targets.ts`: `TARGET_MIN_SCORE = 0.5`, `TARGET_AUTO_SCORE = 0.8`,
`TARGET_AUTO_MARGIN = 0.2`, `TARGET_EVENT_DAYS_AHEAD = 60`, `TARGET_EVENT_HINT_RADIUS = 7`,
`TARGET_EVENT_PAST_LIMIT = 30`.

Grenzen (bewusst): kein Wortstamm («Physiotherapeutin» ↔ «Physio» geht über Regel 2, «Zahnärztin» ↔
«Zahnarzt» über Trigramme nur knapp), keine Synonyme («Coiffeur» ↔ «Friseur»), keine Suche in
Beschreibungen, keine erledigten oder gelöschten Einträge, keine Termine weiter als 60 Tage ohne
Datumshinweis. Dann gibt es «Kein passender Eintrag gefunden», der Satzteil bleibt sichtbar, und
man ändert im Planer.

---

## 9. Aufteilen und Neuprüfung

### 9.1 `parse` (`dictation-parse.service.ts`)

`buildPayload` bekommt einen dritten Schritt, im selben Muster wie die Duplikate:

1. `buildParsedCards` ohne Kandidaten (wie heute).
2. Proben: Duplikate (`probeOf`) **und** Änderungen (`targetQueryOf(draft)` für `CHANGE`).
3. Nur wenn nötig laden: `duplicates.candidates(…)` und `targets.candidates(scope, queries,
today)`.
4. `buildParsedCards` mit `ctx.targets`; `draftFromModelEntry` ruft für `CHANGE`
   `rankTargets` und `validateChangeDraft`; danach `markRepeats` und `markSameTarget`.
5. `dictationResultPayloadSchema.safeParse`, speichern (24 h), Idempotenz je `parseId` unverändert.

`DictationDraftContext` bekommt `targets: TargetCandidateInput[]` (Kandidaten mit Snapshot,
Label, Schlüssel, Tagen, Läden, `createdAt`). Der Fake-Client (`dictation-fake-anthropic.ts`)
bekommt `changeEntry(partial)` mit Platzhaltern für alle neuen Felder; `wireEntry()` füllt die
neuen Felder mit Platzhaltern.

### 9.2 `POST /api/v1/capture/dictation/targets` (neu)

Wie `duplicates`: ohne Claude, ohne Tageslimit, ohne Schlüssel möglich, VIEWER → 403.

```ts
request: {
  entries: Array<{
    entryId: uuid
    op: ChangeOp | null
    targetKind: EntityKind | null
    query: { title; day; dayFlexible; time; shop }
    targetId: string | null
  }>
} // 1..60
response: {
  results: Array<{
    entryId
    candidates: Candidate[]
    targetState
    targetId
    /** Der gewählte Eintrag ist weg (gelöscht, erledigt, anderer Mandant). */ targetGone: boolean
  }>
}
```

Regel: Ist `targetId` gesetzt und der Eintrag noch offen, nicht gelöscht und im Mandanten, wird
er **direkt** (per ID bzw. Instanzschlüssel) geladen und steht als erster Kandidat in der Antwort,
**gewählt bleibt gewählt** – auch wenn sein Titel inzwischen anders ist. Sonst die Suche wie beim
Aufteilen.

### 9.3 Gerät (`lib/dictation-review.ts`, `shared/src/dictation/recheck.ts`)

- `targetsRequestOf(cards)` für alle `CHANGE`-Karten mit Suche; aufgerufen **beim Wiederöffnen**
  und **unmittelbar vor `commit`** (streng, wie `duplicates`: Fehler → «Kein Empfang …», nichts
  gesendet).
- `recheckChange(card, result)`:
  - gleicher gewählter Kandidat, `before` gleich in den berührten Feldern → nichts;
  - `before` anders → Kandidat ersetzen (`after` rechnet sich neu), Marke `TARGET_CHANGED`
    (gelb), **Haken weg** (`lostCheck`, wie ein neues Duplikat), Liste springt hin;
  - gewählter weg → `targetId: null`, `TARGET_GONE` rot, neue Kandidaten zur Wahl;
  - kein gewählter: Kandidaten und Zustand ersetzen.
- `recheckDraft` prüft bei `CHANGE` die neuen Daten erneut auf Vergangenheit (`PAST`).

---

## 10. Oberfläche der Änderungskarten

### 10.1 Karte (`DictationDraftCard.vue`, neuer Zweig `CHANGE`)

```
┌──────────────────────────────────────────────────────────┐
│ [⟳] Verschieben · Termin                          [✓]    │  Zeile 1: Symbol + Operation · Art
│ Physio                                                   │  Zeile 2: Stichworte bzw. Titel des Gewählten
│ Do 03.12., 14:00–15:00  →  Mo 07.12., 10:00–11:00        │  Zeile 3: vorher (grau) → nachher (fett)
│ ▸ ‹Die Physio am Donnerstag bitte auf Montag um 10 …›    │  eingeklappt: Satzteil und Gründe
└──────────────────────────────────────────────────────────┘
```

- **Symbole** (lucide): Verschieben `CalendarClock`, Ändern `PencilLine`, Erledigt/Gekauft/
  Abgeholt/Durchgeführt `CircleCheck`, Löschen/Absagen `Trash2`. Wort immer dabei (nie nur
  Symbol).
- **Operation · Art** über `changeOpLabel`: «Verschieben · Termin», «Ändern · Besorgung»,
  «Gekauft · Besorgung», «Abgeholt · Sendung» (IN und bereit), «Erhalten · Sendung» (IN),
  «Abgegeben · Sendung» (OUT), «Erledigt · Aufgabe», «Durchgeführt · Termin», «Löschen · Aufgabe»,
  «Absagen · Termin».
- **Vorher → nachher** (`changeSummary`, `formatDictationDay` für Tage):
  - Termin verschoben: eine Zeile `Do 03.12., 14:00–15:00 → Mo 07.12., 10:00–11:00`; gleicher Tag
    nur die Zeit: `Do 03.12., 14:00 → 15:00`; ganztägig `Sa 05.12. → So 06.12.`.
  - Inhalt je Feld eine Zeile: `Ort: Praxis → Praxis am Bahnhof`, `Menge: 6 Stück → 12 Stück`,
    `Laden: Coop → Migros (neuer Laden)`, `bis: Fr 04.12. → Fr 11.12.`, `Priorität: – → dringend`,
    `Notiz: + «Schlüssel beim Nachbarn»`, `Sendungsnummer: – → RR 1234 5678 9 CH`.
  - Erledigt: `offen → erledigt` (bzw. `gekauft`, `abgeholt`, `durchgeführt`).
  - Löschen: `→ in den Papierkorb (30 Tage wiederherstellbar)`; bei einem Serienvorkommen (wird
    übersprungen, kein Papierkorb) `→ fällt aus (nur dieser Termin der Serie; 24 Stunden über
«Rückgängig» zurückholbar)` (Nachtrag nach Review, siehe 22).
  - «vorher» in `text-muted-foreground`, Pfeil `aria-hidden`, für Bildschirmleser «von … zu …».
- **Löschkarten:** linke Kante `border-l-4 border-destructive`, Symbol und Wort in
  `text-destructive`; sonst gleich (Haken wie bisher).
- **Kandidaten:**
  - `FOUND`: der gewählte Eintrag als Zeile 2 (`label`), darunter klein «Anderer Eintrag?»
    (klappt die Liste auf), nur wenn es weitere Kandidaten gibt.
  - `AMBIGUOUS`: rote Marke «! Eintrag wählen», darunter die Liste (Radio-Gruppe, je
    `label`, Trefferfläche ≥ 44 px, `role="radiogroup"`, `aria-label` «Welcher Eintrag?»). Wahl →
    `chooseTarget(entryId, entityId)`; Marke fällt, «nachher» erscheint.
  - `NONE`: graue Zeile mit Info-Symbol «Kein passender Eintrag gefunden», Satzteil **offen**
    sichtbar, Haken deaktiviert (nicht anhakbar), «Entfernen» und «Stattdessen neu anlegen» (mit
    Schritten stattdessen «Neue Aufgabe ‹…›», siehe Hinweis oben).
- **Haken, rote/gelbe Marken, Sprung zur ersten roten Karte, `lostCheck`**: wie bisher.
  `isRed(draft)` gilt für `CHANGE` bei einer INVALID-Marke **oder** `targetId === null` **oder**
  `op === null`.

### 10.2 Bearbeiten (`DictationCardEditor.vue`, neuer Zweig `CHANGE`)

- Oben: Satzteil (wie heute).
- **Operation** als Segment «Ändern · Erledigt · Löschen» (alle drei gibt es bei allen vier
  Arten; die Wörter folgen `changeOpLabel`, etwa «Gekauft» bei Besorgungen). «Liegt bereit»
  erscheint als eigener Schalter unter «Ändern», nur bei erwarteten Sendungen.
- **Eintrag**: die Kandidatenliste (wie oben).
- **Neue Werte** der Art des gewählten Eintrags, vorbelegt mit «nachher» (bei `UPDATE`):
  - Termin: Tag, Von, Bis, ganztägig, Ort, Titel;
  - Aufgabe: ab, bis, Priorität, Titel;
  - Besorgung: Menge, benötigt bis, Laden (`ShopSelect` im Entwurfsmodus, `newShop`), Name;
  - Sendung: Frist(en) nach Richtung, Sendungsnummer, Händler, Abholort, Titel;
  - alle: «Notiz ergänzen» (einzeilig).
- Jede Bearbeitung schreibt **explizite Werte** in `changes` und löscht `shiftMinutes`
  (`editChange(entryId, patch)` → `materializeShift` vorher, damit «eine Stunde später» als
  konkrete Zeit stehen bleibt). Ein Feld auf den «vorher»-Wert zurückgestellt → aus `changes`
  entfernt.
- **Kein «Details …»** bei Änderungskarten (die grossen Dialoge sind Anlegemasken; Entscheid:
  Bearbeiten in der Karte reicht). Stattdessen der Link «Im Planer öffnen» (öffnet den Eintrag in
  seinem Dialog über die bestehenden Wege, z. B. `openItem`, Termin-/Aufgabendialog; ohne die
  Prüfliste zu verlassen, wie die Duplikat-Vorschau `DictationDuplicatePreview`).
- «Stattdessen neu anlegen» (7.5) mit kleiner Art-Auswahl.

### 10.3 Prüfliste, Zählung, Meldung

- «N übernehmen» zählt angehakte Änderungskarten mit (`checkedCount`).
- `sendableCards`: angehakt, nicht rot (für `CHANGE` siehe `isRed`).
- `duplicatesRequestOf` übergeht `CHANGE`; `targetsRequestOf` übergeht alle anderen.
- `applyCommitResults`: `CHANGED`, `DONE`, `DELETED` wie `CREATED` (Karte verschwindet, in
  `committed` vermerkt mit `op`), dazu `undoable` in einer Liste `undoEntryIds`.
- **Meldung** (`commitNotice(tally)` neu mit `{ created, relisted, changed, done, deleted,
failed }`): Titel «Diktat übernommen», Text zum Beispiel «2 angelegt, 1 verschoben, 1 erledigt,
  1 gelöscht» (Reihenfolge fest; «verschoben» bzw. «geändert» nach `changeOpLabel`, beides
  zusammen «geändert»), bei Fehlern «, 1 nicht gespeichert». Gibt es mindestens eine
  Änderung mit `undoable`, Knopf **«Rückgängig»**; gibt es daneben Angelegtes, endet der Text auf
  « · Rückgängig betrifft nur die Änderungen».
- «Rückgängig» → `useUndoDictation(entryIds)` → Meldung «Diktat» mit
  - alles zurück: «3 Änderungen zurückgenommen»;
  - teilweise: «2 zurückgenommen; nicht zurückgenommen: Physio (inzwischen geändert)» (höchstens
    zwei Namen, dann «und 1 weitere»);
  - danach `invalidateEverything`.
- Die Prüfliste ist nach dem Übernehmen schon weg; Rückgängig braucht sie nicht (nur `entryIds`
  in der Meldung).

---

## 11. Übernehmen (`commit`) je Art und Operation

### 11.1 Ablauf je Karte (`DictationCommitService`, neuer Zweig `CHANGE`)

Vorprüfung ohne DB (`prepare`): `dictationCommittableDraftSchema.safeParse`;
`validateChangeDraft`; `op`, `targetId` gesetzt und unter `candidates`; keine INVALID-Marke; sonst
`FAILED INVALID` mit Pfad (`target`, `op`, Feld).

In **einer** Transaktion (`changeFeed.inTransaction`), wie beim Anlegen:

1. `INSERT INTO dictation_entries (…, kind, op) … ON CONFLICT DO NOTHING RETURNING` – schon da →
   gespeichertes Ergebnis (`storedResult` liest bei `op ≠ CREATE` `dictation_changes`).
2. Ziel **sperren und lesen**: Zeile `FOR UPDATE` (Aufgabe, Termin-Zeile, Artikel, Sendung) im
   Mandanten (`scope.workspaceId`), nicht gelöscht; gerechnetes Serienvorkommen über
   `seriesEdits.resolve(key, manager)` (Serie im Mandanten, Vorkommen nicht übersprungen). Fehlt
   es → `FAILED TARGET_GONE`. Ein Eintrag eines **anderen Mandanten** ergibt dasselbe
   `TARGET_GONE` (verrät nichts).
3. Schnappschuss «jetzt» (`…Snapshot` aus `shared`) gegen das `before` der Karte über
   `sameTouched(now, before, touched)` plus Zustand (Aufgabe offen, Artikel nicht gekauft,
   Sendung nicht erledigt, Termin nicht gelöscht) → sonst `FAILED CHANGED_MEANWHILE`.
   **Ausnahme Ziel schon im Zielzustand** (DONE und schon erledigt/gekauft; DELETE und schon im
   Papierkorb): kein Fehler, Status wie gewünscht mit `noop: true`, `undoable: false`.
4. Request aus `changeToRequest` (rechnet `after` auf dem **aktuellen** Schnappschuss, der nach 3.
   gleich `before` ist) und über den Fachdienst ausführen (Tabelle 11.2). Neue Läden wie beim
   Anlegen (`resolveShop`, Platzhalter `newShop`, Wiederholung bei Namenskonflikt).
5. `dictation_changes` schreiben: `entity_kind`, `entity_key`, `op`, `status`, `noop`,
   `undo` (jsonb: `touched`, `before`, `after`, Zusatz je Operation), `undo_expires_at = now() +
24 h`. `dictation_entries.entity_id` = Zeilen-UUID, wenn es eine gibt (Serienvorkommen nach
   Materialisierung: die neue Zeile; nach Überspringen: `NULL`).
6. Ergebnis `{ entryId, status: CHANGED | DONE | DELETED, kind, id: entityKey, noop, undoable,
createdShopIds, error: null }`.

Fachfehler aus dem Dienst (z. B. 409 `OPEN_SUBTASKS`, Fristsperre eines Gangs, `assertShopUsable`)
rollen die Transaktion des Eintrags zurück → `FAILED` mit Code und Meldung des Dienstes
(`commitErrorOf`). Die übrigen Karten laufen weiter. Reihenfolge wie die Karten (neue Läden
entstehen so nur einmal).

**Gleiche Dienste wie von Hand:** Rechte (`loadWritable`/`assertCanWrite` in den Diensten),
Mandant, Aktivitätsprotokoll (`updated`, `completed`, `deleted`, `acquired`, `restored` … mit
Herkunft USER), Signale an die Automatisierung (`buildSignals` in den Diensten, dieselben
Auslöser wie bei einer Änderung von Hand), Echtzeit über den Änderungs-Strom, Folgen (Sendungen
an Gängen, Lieferfenster, Nachfolger wiederkehrender Aufgaben).

### 11.2 Je Art und Operation

`…Within` = in der Transaktion des Eintrags; wo es das noch nicht gibt, wird es **herausgelöst**
(öffentliche Methode = `inTransaction` + `…Within` + DTO laden, Verhalten unverändert; die
bestehenden API-Tests sind der Beweis).

| Art       | Op     | Ausführung                                                                                                                                                                                                                                                                                                                                                                            | Rückgängig (12)                                                                                                                                                                                                                                                                                                                  |
| --------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Aufgabe   | UPDATE | `TasksService.updateWithin` mit `title`, `earliestStartAt`/`latestEndAt` (**`startOfLocalDay(D)`**, nicht exklusiv – `normalizeTaskDate` rückt selbst), `estimatedDurationMinutes`, `priority`, `descriptionMd` (alt + `\n\n` + Ergänzung).                                                                                                                                           | `updateWithin` mit den alten Werten der berührten Felder; Beschreibung: angehängten Teil entfernen.                                                                                                                                                                                                                              |
| Aufgabe   | DONE   | **neu** `TasksService.completeWithin(ctx, wc, id, {})` (aus `complete`). 409 `OPEN_SUBTASKS` → `FAILED` «Die Aufgabe hat noch offene Schritte. Bitte in der Aufgabe abschliessen.» Abhängigkeitssperre → `FAILED` mit Meldung des Dienstes.                                                                                                                                           | **neu** `reopenWithin` (räumt einen unberührten Nachfolger weg; `SUCCESSOR_IN_USE` → `CONFLICT`).                                                                                                                                                                                                                                |
| Aufgabe   | DELETE | **neu** `TasksService.removeWithin` (Schritte mit).                                                                                                                                                                                                                                                                                                                                   | **neu** `TrashService.restoreWithin(ctx, wc, 'TASK', id)` (Eltern und Schritte wie heute).                                                                                                                                                                                                                                       |
| Termin    | UPDATE | Zeile ohne Serie: `EventsService.updateWithin` (`startsAt`/`endsAt` über `resolveWallClock`, ganztägig `startDate`/`endDate`, `location`, `title`, `descriptionMd`). Serienvorkommen (Instanzschlüssel **oder** Zeile mit `seriesId`): **neu** `updateOccurrenceWithin(ctx, wc, key, request)` = der Weg `updateInstance(…, 'this')` in der übergebenen Transaktion (materialisiert). | Derselbe Weg mit den alten Werten (Zeile bzw. Instanzschlüssel; die Ausweichzeile bleibt bestehen).                                                                                                                                                                                                                              |
| Termin    | DONE   | wie UPDATE mit `status: 'COMPLETED'` (Folgen für Lieferfenster wie von Hand).                                                                                                                                                                                                                                                                                                         | Status zurück auf den alten Wert.                                                                                                                                                                                                                                                                                                |
| Termin    | DELETE | Lieferfenster → `FAILED DELIVERY_WINDOW` (E11). Zeile ohne Serie: **neu** `EventsService.removeWithin(ctx, wc, id)` (Sperre, `onEventDeleted`, `softDelete`, Protokoll – heutiger Rumpf). Serienvorkommen: `removeWithin` mit Instanzschlüssel → `skipOccurrence` (Wirkungsbereich `this`, E1); `undo` merkt `seriesId`, `occurrenceStart`, `overrideEntityId`.                       | Zeile: `restoreWithin('EVENT')`. Vorkommen: **neu** `RecurrenceWriteService.unskipOccurrence(manager, series, occurrenceStart, overrideEntityId)`: SKIPPED-Ausnahme entfernen; gab es eine Ausweichzeile, diese wiederherstellen und die OVERRIDE-Ausnahme wieder setzen; Protokoll `instance_restored` (neue Aktion, nur Text). |
| Besorgung | UPDATE | **neu** `ItemsService.updateWithin` (aus `update`): `name`, `quantity`, `neededBy`, `note` (angehängt), `shops` (ersetzt die Liste; neue Läden vorher angelegt).                                                                                                                                                                                                                      | `updateWithin` mit alten Werten; `shops` = alte Liste (ein inzwischen gelöschter Laden → `CONFLICT`). Neu angelegte Läden bleiben.                                                                                                                                                                                               |
| Besorgung | DONE   | **neu** `ItemsService.acquireWithin(ctx, wc, id, { acquired: true })`.                                                                                                                                                                                                                                                                                                                | `acquireWithin(…, { acquired: false })`.                                                                                                                                                                                                                                                                                         |
| Besorgung | DELETE | **neu** `ItemsService.removeWithin`.                                                                                                                                                                                                                                                                                                                                                  | `restoreWithin('PROCUREMENT_ITEM')` (samt `reconcileAcquisition`, wie heute).                                                                                                                                                                                                                                                    |
| Sendung   | UPDATE | **neu** `ShipmentsService.updateWithin` (aus `update`; Outcome-Muster bleibt, `toResult` erst ausserhalb): `title`, `tracking`, `expectedOn`/`pickupUntil` (IN), `sendBy` (OUT), `shopId`, `pickupShopId`, `note` (angehängt). `ready` (E4): **neu** `markReadyWithin` mit `pickupShopId`, `pickupUntil`, `planPickup: true` (wie von Hand vorangehakt).                              | `updateWithin` mit alten Werten; `ready`: **neu** `unreadyWithin` (nur wenn noch bereit und nicht erledigt, sonst `CONFLICT`).                                                                                                                                                                                                   |
| Sendung   | DONE   | **neu** `ShipmentsService.setDoneWithin(ctx, wc, id, { done: true })` (Folgen an Artikeln und Gang wie von Hand).                                                                                                                                                                                                                                                                     | `setDoneWithin(…, { done: false })`.                                                                                                                                                                                                                                                                                             |
| Sendung   | DELETE | **neu** `ShipmentsService.removeWithin`.                                                                                                                                                                                                                                                                                                                                              | `restoreWithin('SHIPMENT')` (`releaseTakenEvent` wie heute).                                                                                                                                                                                                                                                                     |

`TrashService.restoreWithin(ctx, wc, type, id)`: Rumpf von `restore` ohne eigene Transaktion;
Aufgaben und Termine protokollieren wie heute über `activity.record(…, wc.manager)`, die übrigen
über `changeFeed.record`. `restore` = `inTransaction` + `restoreWithin` (bei Aufgaben/Terminen
bisher `dataSource.transaction`; der Wechsel auf `changeFeed.inTransaction` ist gewollt, damit die
Echtzeit-Meldung auch dort geht – im API-Test prüfen, dass sich sonst nichts ändert).

### 11.3 Serien-Regel (E1) im Detail

- Kandidaten sind Vorkommen (`EventDto.id` = Instanzschlüssel, oder Ausweichzeile mit
  `seriesId`); die Karte zeigt «(Serie, nur dieser Termin)».
- Jede Operation wirkt auf **dieses** Vorkommen: Verschieben/Ändern materialisiert eine
  Ausweichzeile (wie «nur dieser» im Kalender), Erledigt setzt deren Status, Löschen überspringt
  das Vorkommen.
- Sagt jemand ausdrücklich «alle Trainings» oder «das Training fällt ab jetzt aus», kann die
  Karte das nicht: Sie zeigt nach dem Wählen den grauen Hinweis «Nur dieser Termin; die ganze Serie
  im Kalender ändern» (Hinweis-Code `SERIES_ONLY_THIS`, erscheint bei jedem Serienkandidaten).
  Der Nutzer entscheidet per Haken.
- Wiederkehrende **Aufgaben** sind Zeilen je Vorkommen; es gilt die gewählte Zeile, das Erledigen
  erzeugt den Nachfolger wie von Hand.

### 11.4 Ergebnis und Fehler im Vertrag

```ts
dictationCommitResultSchema = z.object({
  entryId,
  status: z.enum(DICTATION_COMMIT_STATUSES),
  kind,
  id,
  createdShopIds,
  /** Nur Änderungen: schon im Zielzustand, nichts geändert. */
  noop: z.boolean().default(false),
  /** Nur Änderungen: lässt sich mit `undo` zurücknehmen. */
  undoable: z.boolean().default(false),
  error,
})
```

`DRAFT_FIELD_OF` bekommt die Abbildung der Update-Felder auf die Kartenfelder (z. B.
`latestEndAt` → `dueDate`, `startsAt` → `startTime`, `quantity` → `quantity`), damit ein Fehlerpfad
an der richtigen Stelle der Karte rot wird.

---

## 12. Rückgängig

### 12.1 Umfang

Nur Änderungskarten (`undoable: true`). Angelegtes bleibt (Entscheid 15). `noop`-Ergebnisse
sind nicht zurücknehmbar. Frist **24 Stunden** auf dem Server (E8); in der Oberfläche nur über die
Meldung nach dem Übernehmen (10 s sichtbar, `useNotices`).

### 12.2 `POST /api/v1/capture/dictation/undo` (neu)

```ts
request:  { entryIds: uuid[] }  // 1..100, ohne Doppelte
response: { results: Array<{ entryId, status: 'UNDONE'|'ALREADY'|'CONFLICT'|'GONE'|'EXPIRED'|'FAILED',
            title: string | null, message: string | null }> }
```

- VIEWER → 403 (ganze Anfrage). Ohne `ANTHROPIC_API_KEY` möglich.
- Je `entryId` eigene Transaktion: `SELECT … FROM dictation_changes WHERE entry_id = $1 FOR
UPDATE`; fremder Mandant oder unbekannt → `GONE` ohne Angaben; `undone_at` gesetzt → das
  gespeicherte Ergebnis noch einmal (idempotent); `undo_expires_at < now()` oder `undo IS NULL` →
  `EXPIRED`.
- Dann Ziel sperren, Schnappschuss «jetzt», Vergleich mit `after` (Tabelle 12.3), Gegen-Aktion
  über denselben Fachdienst (Tabelle 11.2), `undone_at = now()`, `undo_status`.
- `title` = Titel des Eintrags (für die Meldung), aus dem Schnappschuss; nie Diktattext.

### 12.3 Regeln

| Op     | Bedingung «noch so, wie das Diktat es hinterliess»                              | Sonst                                                        |
| ------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| UPDATE | `sameTouched(jetzt, after, touched)`; Notiz endet noch mit dem angehängten Teil | `CONFLICT` «inzwischen geändert»                             |
| DONE   | Aufgabe Kategorie DONE; Artikel gekauft; Sendung erledigt; Termin COMPLETED     | schon wieder offen → `ALREADY`; anderer Zustand → `CONFLICT` |
| DELETE | Zeile im Papierkorb (`deleted_at IS NOT NULL`); Vorkommen noch SKIPPED          | schon zurück → `ALREADY`; endgültig gelöscht → `GONE`        |
| READY  | Sendung bereit und nicht erledigt                                               | `CONFLICT`                                                   |

Rückgängig löst dieselben Automatisierungs-Auslöser aus wie dieselbe Handlung von Hand (etwa
«wieder geöffnet»). Das ist gewollt und steht in der Doku.

### 12.4 Aufräumen

Der stündliche Auftrag `dictation.cleanup` setzt zusätzlich `undo = NULL` bei
`undo_expires_at < now()`. Die Zeilen bleiben (Idempotenz des Übernehmens, nur Kennungen und
Status), wie `dictation_entries`.

---

## 13. Datenbank (eine Migration)

```sql
ALTER TABLE dictation_entries
  ADD COLUMN op text NOT NULL DEFAULT 'CREATE',
  ADD CONSTRAINT ck_dictation_entries_op CHECK (op IN ('CREATE','UPDATE','DONE','DELETE'));
-- relisted nur bei CREATE ITEM:
ALTER TABLE dictation_entries DROP CONSTRAINT ck_dictation_entries_relisted,
  ADD CONSTRAINT ck_dictation_entries_relisted CHECK (NOT relisted OR (kind = 'ITEM' AND op = 'CREATE'));

CREATE TABLE dictation_changes (
  entry_id        uuid PRIMARY KEY REFERENCES dictation_entries(entry_id) ON DELETE CASCADE,
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  entity_kind     text NOT NULL CHECK (entity_kind IN ('TASK','EVENT','ITEM','SHIPMENT')),
  entity_key      text NOT NULL,           -- UUID oder Instanzschlüssel
  op              text NOT NULL CHECK (op IN ('UPDATE','DONE','DELETE')),
  status          text NOT NULL CHECK (status IN ('CHANGED','DONE','DELETED')),
  noop            boolean NOT NULL DEFAULT false,
  undo            jsonb,                   -- touched, before, after, Zusatz; nach 24 h NULL
  undo_expires_at timestamptz NOT NULL,
  undone_at       timestamptz,
  undo_status     text CHECK (undo_status IN ('UNDONE','ALREADY','CONFLICT','GONE','EXPIRED','FAILED'))
);
CREATE INDEX ix_dictation_changes_expires ON dictation_changes (undo_expires_at) WHERE undo IS NOT NULL;
```

Entität `DictationChange` (`backend/src/dictation/dictation-change.entity.ts`) und Anpassung von
`DictationEntry` (`op`, CHECKs). Die «jede festgeschriebene Zeile hat eine `entityId`»-Regel gilt
nur noch für `op = 'CREATE'` (Kommentar und `storedResult`). Migration nur in Testcontainern
ausführen; die Hauptsitzung lässt sie im Dev laufen.

---

## 14. Fehlertexte (Oberfläche)

| Fall                               | Wo         | Text                                                                                |
| ---------------------------------- | ---------- | ----------------------------------------------------------------------------------- |
| Kein Kandidat                      | Karte grau | Kein passender Eintrag gefunden                                                     |
| Mehrere Kandidaten                 | Karte rot  | Eintrag wählen                                                                      |
| Gewählter Eintrag weg (Neuprüfung) | Karte rot  | Eintrag nicht mehr vorhanden                                                        |
| Eintrag geändert (Neuprüfung)      | Karte gelb | Eintrag inzwischen geändert, bitte prüfen                                           |
| Zweimal derselbe Eintrag           | Karte rot  | Derselbe Eintrag wie in einer Karte weiter oben                                     |
| Operation unklar                   | Karte rot  | Was soll geschehen?                                                                 |
| Nichts zu ändern                   | Karte rot  | Keine Änderung erkannt                                                              |
| Lieferfenster löschen              | Karte rot  | Lieferfenster bei der Sendung entfernen                                             |
| Commit: `TARGET_GONE`              | Karte rot  | Der Eintrag ist nicht mehr da (gelöscht oder erledigt).                             |
| Commit: `CHANGED_MEANWHILE`        | Karte rot  | Der Eintrag wurde inzwischen geändert. Bitte die Karte prüfen.                      |
| Commit: `OPEN_SUBTASKS`            | Karte rot  | Die Aufgabe hat noch offene Schritte. Bitte in der Aufgabe abschliessen.            |
| Commit: `WAITING_UNTIL`            | Karte rot  | Erst ab 11:10 bereit. Bitte in der Aufgabe abschliessen.                            |
| Commit: `DELIVERY_WINDOW`          | Karte rot  | Lieferfenster bei der Sendung entfernen.                                            |
| Commit: übrige Fachfehler          | Karte rot  | Meldung des Dienstes (wie beim Anlegen)                                             |
| Meldung nach Übernehmen            | Meldung    | Diktat übernommen · 2 angelegt, 1 verschoben, 1 erledigt, 1 gelöscht [Rückgängig]   |
| Rückgängig: alles                  | Meldung    | 3 Änderungen zurückgenommen                                                         |
| Rückgängig: Konflikt               | Meldung    | 2 zurückgenommen; nicht zurückgenommen: Physio (inzwischen geändert)                |
| Rückgängig: zu spät                | Meldung    | Zu spät: Änderungen lassen sich 24 Stunden lang zurücknehmen.                       |
| Rückgängig: kein Netz              | Meldung    | Das liess sich nicht rückgängig machen. (bestehender Rückfall in `runNoticeAction`) |

Die Texte der Marken stehen in `DICTATION_FLAG_TEXTS`, die des Servers in
`dictation-commit.service.ts`/`dictation-change.service.ts` als Konstanten (eine Stelle).

---

## 15. Datenschutz und Kosten

- **An Anthropic** geht unverändert nur: Diktattext, Zeitpunkt und Kalender, Laden- und Tagnamen.
  **Keine Titel, Daten oder Kennungen bestehender Einträge.** Die Kandidatensuche läuft nach dem
  Aufruf auf dem eigenen Server. Unit-Test: Request-Body enthält keinen Titel der Kandidaten.
- **24 Stunden in der Datenbank** zusätzlich: im Ergebnis des Aufteilens die Kandidaten (Titel,
  Daten, Ort, Läden bestehender Einträge, höchstens 5 je Karte); in `dictation_changes` die
  vorher/nachher-Werte der geänderten Felder (nie Notiz- oder Beschreibungstext ausser dem
  angehängten Teil). Danach gelöscht bzw. auf `NULL` gesetzt. Der Diktattext steht in
  diesen Tabellen weiterhin nicht. (Nachtrag 24.12.2026: Aufbewahrte Diktate samt Änderungs- und
  Löschkarten liegen in `dictation_samples`, abschaltbar, 90 Tage;
  `docs/entwurf-mehrteilige-aufgaben.md`, 9.)
- **Kosten:** +0.15 bis 0.2 US-Cent pro Diktat durch den längeren Systemtext (Schätzung, Messung
  nach Ja). Suche, Neuprüfung und Rückgängig kosten nichts und zählen nicht zum Tageslimit.

---

## 16. Tests

Kein Test ruft Anthropic oder Deepgram. Fake-Client: `backend/src/dictation/dictation-fake-anthropic.ts`
(`wireEntry`, neu `changeEntry`). Alle Texte erfunden.

### 16.1 shared (Vitest)

- `model-entry`: flache Form ohne die neuen Felder parst mit Platzhaltern; mit Feldern; fremdes
  Feld abgelehnt.
- `targets.test.ts`: `targetTokens` (Füllwörter, alles Füllwort → alle Wörter); `titleScore`
  (gleich 1.0; «Physio» ↔ «Physiotherapie» 0.85; «Velopumpe» ↔ «Velo Pumpe zurückbringen» 0.75;
  «Rüebli» ↔ «Ruebli» 1.0; «Zahnärztin» ↔ «Zahnarzt» über Trigramme; «Steuern» ↔ «Velopumpe» 0;
  Teiltreffer); Hinweise (Tag trifft/anders/ohne Datum, `dayFlexible` Woche früher, Uhrzeit,
  Laden trifft/anders, Art-Filter); Schwelle 0.5 und «Titel unter 0.45 nie gerettet»; Auswahl
  (einer → FOUND; zwei nah → AMBIGUOUS; klar vorne → FOUND; keiner → NONE); Serien zusammengefasst;
  höchstens 5; Sortierung bei Gleichstand.
- `change.test.ts`: `changeDraftFromModel` (alle Ops, `NONE` → `OP_MISSING`, `targetKind NONE`,
  `PURCHASE` → `ITEM`, `targetDate` mit WEEKDAY/TODAY_OFFSET/NO_YEAR, `targetTime` BARE,
  Eszett); `applyChange` je Zeile der Regeltabelle 7.5, darunter: nur Tag (Zeit und Dauer
  bleiben), nur Beginn (Dauer bleibt), Ende über Mitternacht, Dauer, `shiftMinutes` 60 und −1440,
  `shiftMinutes` über die Zeitumstellung (So 28.03.2027, 02:30 → 03:30 über `resolveWallClock`),
  Datum und Verschiebung zugleich, ganztägig mehrtägig verschoben, Aufgabe «am» → beide Tage,
  `FROM_AFTER_DUE`, Aufgabe mit Uhrzeit → Notiz, Besorgung Laden neu/mehrdeutig, Sendung Frist
  im falschen Feld, `ready` nur bei EXPECTED, `CHANGE_EMPTY`, `PAST`; `sameTouched`;
  `changeToRequest` (Aufgabenfrist `startOfLocalDay`, nicht exklusiv; Termin über
  `resolveWallClock`; `shops` mit `newShop`); `revertRequest`; `changeSummary` und
  `changeOpLabel` (alle Labels aus 10.1); `markSameTarget`; `convertDraft` CHANGE → Aufgabe und
  zurück; `initialChecked` für FOUND/AMBIGUOUS/NONE.
- `target-snapshot.test.ts`: Aufgabe mit exklusiver Frist → Tag; Termin 23:30 Zürich (UTC schon
  Folgetag); ganztägig mehrtägig; Serienvorkommen.
- `recheck`: `recheckChange` (gleich → nichts; `before` anders → `TARGET_CHANGED` und Haken weg;
  weg → `TARGET_GONE`; ohne Wahl → Kandidaten ersetzt); `PAST` bei alten Karten.
- Verträge: `dictationChangeDraftSchema`, Commit-Ergebnis mit `noop`/`undoable` (Vorgabe `false`
  für alte Antworten), `targets`- und `undo`-Schemas (Grenzen 60 bzw. 100, Doppelte abgelehnt).
- Regression: `draftFromModelEntry` ignoriert `targetDate`/`targetTime` bei neuen Einträgen;
  `convertDraft` UNTYPED übernimmt sie nicht; `CHANGE_NOTICE` wird noch gelesen.

### 16.2 Backend Unit (Vitest)

- `dictation-model-schema.spec.ts`: wie 5.4.
- `dictation-prompt.spec.ts`: Abschnitt «Änderungen an Bestehendem» vorhanden; Beispiele 9–11;
  Systemtext ohne Datum; Body mit Kandidaten im Kontext der Suche enthält keinen Kandidatentitel.
- `dictation-parse.service.spec.ts`: Fake liefert `changeEntry`; Karten `CHANGE` mit Kandidaten
  aus einem gefälschten `DictationTargetsService`; Suche nur bei Bedarf geladen; FOUND/AMBIGUOUS/
  NONE im Ergebnis; Idempotenz je `parseId` mit Kandidaten.
- `dictation-commit.service.spec.ts`: `commitErrorOf` für die neuen Codes; `prepare` für CHANGE
  (ohne Ziel, ohne Op, rote Marke → INVALID mit Pfad); `draftFieldOf` für Update-Felder.
- `dictation-change.service.spec.ts` (neu): Undo-Entscheidung je Op aus Schnappschüssen (rein
  testbar herausgezogen: `undoDecision(op, now, after, extra)`).

### 16.3 API (Testcontainers, DB-Isolation bewiesen; neue Datei `test/dictation-change.api-spec.ts`)

- **Suche:** offene Aufgabe trifft, erledigte/abgebrochene/gelöschte nicht; Termin im Fenster mit
  Tageshinweis (auch 23:30 Ortszeit), ohne Hinweis bis +60 Tage, gelöschter nicht; Serienvorkommen
  mit Instanzschlüssel, mehrere Vorkommen zusammengefasst; offener Artikel mit Laden trifft,
  gekaufter nicht; Sendung offen trifft, erledigte nicht; **fremder Mandant liefert nichts**.
- **`targets`:** gewählter bleibt gewählt nach Umbenennen; gelöschter → `targetGone`; VIEWER 403;
  zählt nicht zum Tageslimit; ohne Schlüssel möglich.
- **Commit je Art und Op** (Tabelle 11.2): Aufgabe verschieben (Frist landet am richtigen Tag,
  keine Verschiebung um einen Tag durch `normalizeTaskDate`), erledigen (Nachfolger bei
  wiederkehrender Aufgabe), `OPEN_SUBTASKS` → FAILED, löschen (Schritte im Papierkorb);
  Termin-Zeile verschieben, Serienvorkommen verschieben (**andere Vorkommen unverändert**),
  Serienvorkommen löschen (übersprungen), Lieferfenster löschen → FAILED, durchgeführt; Artikel
  Menge, neuer Laden (einmal angelegt), gekauft, löschen; Sendung Frist, `sendBy` bei IN →
  FAILED INVALID, erledigt, löschen, liegt bereit (E4).
- **Konflikt:** Ziel zwischen Aufteilen und Übernehmen von Hand verschoben → `CHANGED_MEANWHILE`;
  nur ein anderes Feld (Beschreibung) geändert → Änderung geht durch; Ziel gelöscht →
  `TARGET_GONE`; schon erledigt → `DONE` mit `noop`.
- **Idempotenz:** dieselbe `entryId` zweimal → ein Mal geändert, gleiches Ergebnis; gleichzeitig
  zweimal; nach Bearbeiten der Karte das gespeicherte Ergebnis.
- **Gleich wie von Hand:** Aktivitätsprotokoll (`updated` mit `changes`, `completed`, `deleted`,
  Herkunft USER); eine Regel «Feld ändert sich» bzw. «Status ändert sich» löst genau einmal aus;
  Echtzeit-Meldung über den Änderungs-Strom.
- **Rechte/Mandant:** VIEWER → 403 für `commit`; `targetId` eines anderen Mandanten → `TARGET_GONE`
  ohne Angaben, nichts geändert.
- **Rückgängig:** je Op zurück (Werte, Status, Papierkorb, Vorkommen wieder da, Ausweichzeile
  wieder da); zweimal → gleiches Ergebnis; nach Änderung von Hand → `CONFLICT`, nichts geändert;
  nach 24 h (Uhr) → `EXPIRED`; Aufräumauftrag setzt `undo` auf `NULL`; fremder Mandant → `GONE`;
  VIEWER 403; Nachfolger in Gebrauch → `CONFLICT`; `noop` nicht zurücknehmbar.
- **Datenschutz:** `dictation_changes` und `dictation_results` enthalten den Diktattext nicht;
  Request an den Fake ohne Titel bestehender Einträge.
- Regression: alle bestehenden Diktat-, Aufgaben-, Termin-, Besorgen-, Sendungs- und
  Papierkorb-API-Tests grün (Herauslösen der `…Within`).

### 16.4 Frontend (Vitest, reine Logik)

- `lib/dictation-review.spec.ts`: `isRed`/`sendableCards`/`checkedCount` mit CHANGE (FOUND,
  AMBIGUOUS, NONE, ohne Op); `targetsRequestOf`; `applyTargetsResponse`; `applyCommitResults` mit
  CHANGED/DONE/DELETED und `undoEntryIds`; `commitNotice` (alle Kombinationen, Zusatz «Rückgängig
  betrifft nur die Änderungen»); `undoNotice` (alles, teilweise, zu spät).
- `lib/dictation-drafts.spec.ts`: Datensatz mit CHANGE-Karte übersteht Neuladen; alter Datensatz
  mit `CHANGE_NOTICE` und `modelEntry` ohne neue Felder wird gelesen.
- `lib/dictation-forms.spec.ts` bzw. neu `lib/dictation-change-edit.spec.ts`: `materializeShift`,
  Feld zurück auf «vorher» entfernt es aus `changes`.

---

## 17. Messreihe (`backend/scripts/dictation-eval`)

**Nicht live laufen lassen** (kostet; braucht ein Ja des Nutzers). Nur Datensatz, Bewerter,
Trockenlauf und ein von Hand gebautes Fixture.

### 17.1 Datensatz (`dataset.json`)

- `d31` und `d32` umschreiben: statt `mustNotHave: [date, startTime]` die neuen Erwartungen
  (d31: CHANGE UPDATE EVENT «Zahnarzt», `date` NEXT_WEEKDAY MO → 2026-12-07; CHANGE DELETE EVENT
  «Coiffeur», `targetDate` WEEKDAY FR → 2026-12-04. d32: CHANGE DONE PURCHASE «Bananen»).
- Neu **d33 bis d44** (erfunden, Kontext wie bisher: Mi 02.12.2026, 09:15):

| Id  | Text                                                                                                                                      | Erwartung (Kurzform)                                                                                                                               |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| d33 | «Die Physio am Donnerstag bitte auf Montag um 10 verschieben.»                                                                            | CHANGE UPDATE EVENT «Physio»; targetDate WEEKDAY TH (12-03); date WEEKDAY MO (12-07); startTime 10:00 BARE                                         |
| d34 | «Das Teammeeting morgen eine Stunde später.»                                                                                              | CHANGE UPDATE EVENT «Teammeeting»; targetDate TODAY_OFFSET 1; shiftMinutes 60; mustNotHave startTime                                               |
| d35 | «Schieb die Frist für die Offerte vom Maler auf Ende nächster Woche.»                                                                     | CHANGE UPDATE TASK «Offerte»; dueDate WEEK_END offset 1 (12-11)                                                                                    |
| d36 | «Den Mietvertrag habe ich unterschrieben, das kannst du abhaken.»                                                                         | CHANGE DONE TASK «Mietvertrag»; count 1 (kein neuer Eintrag)                                                                                       |
| d37 | «Das Olivenöl vom Coop habe ich schon.»                                                                                                   | CHANGE DONE PURCHASE «Olivenöl»; targetShop Coop                                                                                                   |
| d38 | «Bei den Eiern bitte zwölf statt sechs Stück.»                                                                                            | CHANGE UPDATE PURCHASE «Eier»; quantity contains 12                                                                                                |
| d39 | «Das Nachtessen mit Marco am Samstag fällt aus.»                                                                                          | CHANGE DELETE EVENT «Nachtessen»; targetDate WEEKDAY SA (12-05)                                                                                    |
| d40 | «Das Paket von Galaxus habe ich auf der Post abgeholt.»                                                                                   | CHANGE DONE SHIPMENT «Paket\|Galaxus»; targetShop Galaxus (oder titleAny Galaxus)                                                                  |
| d41 | «Die Zalando-Rücksendung muss erst bis zum 18. zurück.»                                                                                   | CHANGE UPDATE SHIPMENT «Zalando\|Rücksendung»; sendBy DAY_ONLY (12-18)                                                                             |
| d42 | «Verschieb den Coiffeur auf Dienstag, nein, nicht Dienstag, Mittwoch um halb fünf. Und neu: Freitag um 19 Uhr Abendessen bei Tante Ruth.» | CHANGE UPDATE EVENT «Coiffeur»; date WEEKDAY WE (12-09, gleicher Wochentag); startTime 16:30 BARE. EVENT «Abendessen» date WEEKDAY FR, 19:00 EXACT |
| d43 | «Am Freitag um drei ist der Zahnarzt, und den Physio-Termin am Montag streich bitte.»                                                     | EVENT «Zahnarzt» (neu, kein CHANGE) date WEEKDAY FR, 15:00 BARE; CHANGE DELETE EVENT «Physio» targetDate WEEKDAY MO                                |
| d44 | «Das Elterngespräch am Dienstag ist im Schulhaus Halde, nicht im Lehrerzimmer.»                                                           | CHANGE UPDATE EVENT «Elterngespräch»; targetDate WEEKDAY TU (12-08); location «Schulhaus Halde»                                                    |

Schwerpunkte (`focus`): `aenderung verschieben`, `aenderung relativ`, `aenderung erledigt`,
`aenderung loeschen`, `aenderung inhalt`, `abgrenzung neu/aenderung`, `korrektur in aenderung`.

### 17.2 Bewerter (`score.ts`, `eval-common.ts`, README)

- Bei erwarteter `kind` CHANGE vergleicht `titleAny` mit **`targetTitle`** (Rückfall `title`).
- Neue Feldarten: `changeOp`, `targetKind` (Enum gleich), `targetShop` (wie Läden über
  `resolveShopQuery`), `targetDate`/`targetTime` (wie Datums-/Uhrzeitfelder), `shiftMinutes`
  (Zahl gleich, `{ any: [...] }` erlaubt).
- Zuordnung: zuerst Reihenfolge, sonst bester Titeltreffer über `targetTitle` bei CHANGE.
- Auswertung «Änderungen» als eigene Zeile (Fälle mit Schwerpunkt `aenderung …`).
- README: Abschnitt «Änderungsfälle» und die neuen Feldnamen.

### 17.3 Trockenlauf und Fixture

- Trockenlauf (`pnpm --filter @planner/backend run eval:dictation`, ohne `--live`): muss laufen,
  die 44 Fälle zählen, keine Überschneidungen ≥ 4 Wörter zwischen Datensatz und Anleitung melden
  (Beispiele 9–11 sind so geschrieben) und **neu die Grösse des Schemas ausgeben** (Zeichen,
  Eigenschaften je Eintrag, Objekte, Enum-Werte).
- Fixture von Hand: `backend/test/fixtures/aenderungen-von-hand.json` (flache Form, Kontext wie
  die Messreihe, `quelle`: «von Hand geschrieben, nicht gemessen») für d33, d37, d39, d42; benutzt
  von den API-Tests zum Aufteilen (über den Fake). Das gemessene Fixture
  `messreihe-2026-12-02.json` bleibt unverändert (Beleg); `flatToWire` füllt die neuen Felder mit
  Platzhaltern.

---

## 18. Doku

- **Neu:** diese Datei.
- `docs/entwurf-diktat.md`: Hinweis oben («14.12.2026: Bestehendes per Diktat ändern, siehe
  `docs/spec-diktat-aendern.md`; Entscheid 23 abgelöst; die Kurzschrift gibt es nicht mehr»);
  Abschnitte «Abgrenzung» (letzter Punkt), «Was die KI erkennt» (Änderungswünsche), «Bewusst
  weggelassen», «Später» und Zeile 21 («Kurzschrift schneller») je mit einem Satz nachführen;
  Entscheid 23 durchgestrichen mit Verweis; neu **Entscheid 27** (Wortlaut aus Abschnitt 1, kurz).
- `docs/spec-erfassen.md`: Hinweis oben («14.12.2026: Kurzschrift-Zeile und ‹Mehr/Weniger Felder›
  entfallen; Aufgabe, Besorgung, Sendung zeigen das volle Formular; das Erfassungsfeld der
  Einkaufsliste entfällt; Abschnitt 6 und die Zeilen dazu in 3.3, 14, 16 sind überholt»).
- `docs/spec-diktat.md`, `docs/spec-diktat-geraete-stufe2.md`, `docs/spec-diktat-stimme.md`: je
  ein Hinweis oben mit Verweis.
- `docs/spec-plus-neu.md`, `docs/spec-besorgen-sendungen.md`, `docs/entwurf-beschaffung-sendungen.md`:
  Hinweis, dass die Kurzschrift entfallen ist.
- `README.md`, Zeile 27: «Aufgabe, Besorgung und Sendung zeigen das volle Formular»; Satz «Daneben
  bleiben das Erfassungsfeld der Einkaufsliste …» → «Daneben bleibt der Klick in einen Zeitslot des
  Kalenders.»; neuer Satz zum Diktat: «Das Diktat kann auch Bestehendes verschieben, ändern,
  erledigen und löschen; die Prüfliste zeigt vorher und nachher, ‹Rückgängig› nimmt Änderungen
  zurück (`docs/spec-diktat-aendern.md`).»
- Einstellungen › Diktat (Text): keiner nötig.

---

## 19. Dateiliste

**Paket K**

- Geändert: `frontend/src/components/entry/EntrySurface.vue`, `EntryForm.vue`;
  `frontend/src/components/layout/NewEntryDialog.vue` (Kommentar); `frontend/src/lib/new-entry.ts`,
  `new-entry.spec.ts`, `quick-capture.ts`, `quick-capture.spec.ts`;
  `frontend/src/components/procurement/ShoppingList.vue`, `procurementFormat.ts`,
  `ShipmentDialog.vue`, `ItemDialog.vue`; `frontend/src/components/task/TaskDialog.vue`,
  `frontend/src/components/event/EventDialog.vue` (`isDirty` weg);
  `frontend/src/composables/useProcurementDialogs.ts`; Kommentare in `DictationDraftCard.vue`,
  `DictationCardEditor.vue`, `lib/dictation-forms.ts`, `dictation-forms.spec.ts`,
  `router/table.ts`, `table.spec.ts`, `views/ProcurementView.vue`;
  `shared/src/index.ts`, `shared/src/dictation/draft-from-model.ts`, `recheck.ts`.
- Neu: `shared/src/procurement/shop-query.ts`, `shop-query.test.ts`.
- Gelöscht: `ShorthandLine.vue`, `ShorthandPreview.vue`, `ItemCaptureField.vue`,
  `resolveShops.ts`, `useShorthandCapture.ts`, `shared/src/procurement/shorthand.ts`,
  `shorthand.test.ts`.

**Paket A**

- shared: `contracts/dictation.ts`; `dictation/model-entry.ts`; neu `dictation/targets.ts`,
  `targets.test.ts`, `dictation/change.ts`, `change.test.ts`, `dictation/target-snapshot.ts`,
  `target-snapshot.test.ts`; `dictation/draft-from-model.ts`, `recheck.ts`, `convert.ts`,
  `duplicates.ts` (`markSameTarget` daneben oder in `targets.ts`), `index.ts`; Tests dazu.
- Backend: `dictation/dictation-model-schema.ts` (+ spec), `dictation-prompt.ts` (+ spec),
  `dictation-parse.service.ts` (+ spec), `dictation-commit.service.ts` (+ spec),
  `dictation-entry.entity.ts`, neu `dictation-change.entity.ts`, `dictation-targets.service.ts`,
  `dictation-change.service.ts` (+ spec), `dictation.controller.ts` (`targets`, `undo`),
  `dictation.module.ts`, `dictation-results.service.ts` bzw. Aufräumen,
  `dictation-fake-anthropic.ts`; `tasks/tasks.service.ts` (`completeWithin`, `reopenWithin`,
  `removeWithin`); `events/events.service.ts` (`updateOccurrenceWithin`, `removeWithin`,
  `restoreOccurrenceWithin`); `recurrence/recurrence-write.service.ts` (`unskipOccurrence`);
  `procurement/items.service.ts` (`updateWithin`, `removeWithin`, `acquireWithin`);
  `procurement/shipments.service.ts` (`updateWithin`, `removeWithin`, `setDoneWithin`,
  `markReadyWithin`, `unreadyWithin`); `trash/trash.service.ts` (`restoreWithin`); neue Migration
  `backend/src/database/migrations/<ts>-DictationChanges.ts`; `test/dictation-helpers.ts`,
  neu `test/dictation-change.api-spec.ts`, neu `test/fixtures/aenderungen-von-hand.json`.
- Messreihe: `scripts/dictation-eval/dataset.json`, `score.ts`, `run.ts` (Grösse im Trockenlauf),
  `eval-common.ts`, `README.md`.
- Frontend: `api/schema.d.ts` (`pnpm api:generate`), `api/queries.ts` (`useCheckDictationTargets`,
  `useUndoDictation`), `composables/useDictation.ts` (Neuprüfung, `chooseTarget`, `editChange`,
  `setChangeOp`, Commit-Zählung, Meldung mit Rückgängig), `lib/dictation-review.ts` (+ spec),
  `lib/dictation-drafts.ts` (+ spec), neu `lib/dictation-change-edit.ts` (+ spec),
  `components/dictation/DictationDraftCard.vue`, `DictationCardEditor.vue`, `DictationReview.vue`,
  neu `DictationTargetPicker.vue`.
- Doku: Abschnitt 18.

---

## 20. Pakete und Prüfbefehle

Reihenfolge (jeder Schritt für sich grün):

1. **K** – Kurzschrift entfernen (unabhängig).
2. **A1 shared** – Modellform, Verträge, `targets.ts`, `change.ts`, `target-snapshot.ts`,
   Neuprüfung, Tests.
3. **A2 Backend-Grundlagen** – `…Within` herauslösen (Aufgaben, Termine, Serien, Artikel,
   Sendungen, Papierkorb); bestehende API-Tests als Beweis, dass sich nichts ändert.
4. **A3 Backend Diktat** – Schema, Prompt, Suche, `parse`, `targets`, Migration, `commit`,
   `undo`, Aufräumen, Tests (Unit + API).
5. **A4 Frontend** – `api:generate`, Karte, Editor, Prüfliste, Meldung, Tests.
6. **A5 Messreihe und Doku** – Datensatz, Bewerter, Trockenlauf, Fixture, Doku.

Prüfbefehle (Wurzel `D:\Projects\Planner`, nach jedem Paket):

```
pnpm typecheck
pnpm lint
pnpm test
pnpm --filter @planner/backend test:api
pnpm api:generate            # danach git diff auf frontend/src/api/schema.d.ts ansehen
npx prettier --check <geänderte Dateien>
# scharfes s in geänderten Dateien: muss 0 sein
(cd frontend && npx vite build)
pnpm --filter @planner/backend run eval:dictation   # Trockenlauf, ohne --live
```

Zusätzlich messen und berichten: `JSON.stringify(dictationJsonSchema()).length`, Eigenschaften je
Eintrag, Zahl der Objekte, Enum-Werte (vorher 2'210/21/5/46, erwartet 2'553/26/5/57).

---

## 21. Risiken und offene Punkte

1. **Grammatik-Grenze und Qualität sind nicht gemessen.** Die Erweiterung (+343 Zeichen, keine
   neuen Objekte) liegt weit unter der gescheiterten Fassung, aber erst ein Aufruf beweist es. Ein
   Scheitern käme als 400 (kostenlos) beim ersten echten Diktat. Empfehlung an die Hauptsitzung:
   vor dem Ausliefern beim Nutzer ein Ja für eine kleine Messreihe (nur d31–d44 plus 5 alte Fälle,
   unter 0.30 Dollar) einholen. Bis dahin gilt die neue Prüfsumme als «ungemessen».
2. **Abgrenzung neu/Änderung durch das Modell.** «Zahnarzt am Freitag» kann neu oder ein
   Verschieben sein. Regel im Prompt: im Zweifel neu; die Duplikat-Erkennung fängt Gleiches ab, und
   eine falsche Änderungskarte lässt sich «stattdessen neu anlegen».
3. **Falscher Treffer bei der Suche.** Ähnliche Titel (zwei «Physio»-Termine) → AMBIGUOUS und
   Wahl; ein einzelner falscher, aber starker Treffer wird angehakt gezeigt. Schutz: «vorher» steht
   sichtbar auf der Karte, und Rückgängig. Synonyme werden nicht gefunden.
4. **Herauslösen der `…Within`-Methoden** berührt zentrale Dienste (Aufgaben abschliessen, Termine
   löschen, Sendungen). Rein mechanisch halten; die bestehenden API-Tests müssen unverändert grün
   bleiben. `TrashService.restore` für Aufgaben/Termine wechselt auf `changeFeed.inTransaction`
   (zusätzliche Echtzeit-Meldung) – im Test prüfen.
5. **Serienvorkommen wiederherstellen** braucht neuen Code (`unskipOccurrence`); Fehler dort
   könnten ein Vorkommen doppelt oder gar nicht zeigen. Eigene API-Tests mit und ohne Ausweichzeile.
   Rückfall, falls es Ärger macht: Löschen von Serienvorkommen per Diktat sperren
   (`NOT_FOR_KIND`), Rest unverändert.
6. **Rückgängig nur 10 s in der Meldung.** Der Server erlaubt 24 h, die Oberfläche bietet es nur in
   der Meldung an. Wer sie verpasst, ändert von Hand bzw. holt aus dem Papierkorb. Offen für später:
   ein «Zuletzt per Diktat geändert» in den Einstellungen.
7. **Rückgängig löst Regeln aus** wie dieselbe Handlung von Hand (z. B. «wieder geöffnet»). Gewollt,
   aber für den Nutzer evtl. überraschend; steht in der Doku.
8. **Altbestand:** Karten `CHANGE_NOTICE` auf Geräten und in Ergebnissen (24 h) bleiben lesbar. Ein
   altes Frontend (vor dem Neuladen der PWA) verwirft neue `CHANGE`-Karten still
   (`parseRecord`); der Hinweis «Neue Version verfügbar» deckt das ab.
9. **Besorgen-Seite ohne Schnellfeld:** Die Autovervollständigung «Milch von letzter Woche» fällt
   mit dem Feld weg. Gleichnamiges kommt über das Formular dennoch wieder auf die Liste, und «Wieder
   auf die Liste» in «Besorgt» bleibt. Falls vermisst: Vorschläge später im Namensfeld von
   `ItemDialog`.
10. **Datenschutz:** Ergebnisse des Aufteilens enthalten jetzt bis 24 h Titel und Daten bestehender
    Einträge (Kandidaten). Geht nicht an Anthropic; im Entwurf unter «Datenschutz» ergänzen.
11. **Tags** werden per Diktat nicht geändert (ausgeblendet, E10); Leeren von Feldern geht nicht.
    Bewusst; der Nutzer ändert das im Planer.

---

## 22. Umsetzung (14.12.2026)

Umgesetzt: Paket K und Paket A (A1 bis A5). Gemessen: Schema 2'553 Zeichen, 26 Eigenschaften je
Eintrag, 5 Objekte, 57 Enum-Werte (wie in 5.1 erwartet); **nicht gegen die API gemessen**.

Abweichungen von dieser Spezifikation (jeweils mit Grund):

- **Vertrag:** `dictationCommittableDraftSchema` bleibt die Form der neuen Einträge; neu ist
  `dictationCommitDraftSchema` (neue Einträge und `CHANGE`), das `commit` annimmt. Sonst hätte jede
  Stelle, die einen Create-Request baut, `CHANGE` ausschliessen müssen.
- **Bearbeiten der Änderungskarte** (`editChangeValues`, `materializeShift`) liegt in
  `shared/src/dictation/change.ts` statt in `frontend/src/lib/dictation-change-edit.ts`; die Tests
  stehen in `change.test.ts`. Die Karte selbst ist eine eigene Komponente
  (`DictationChangeCard.vue`, dazu `DictationTargetPicker.vue`); `DictationCardEditor.vue` bleibt
  für neue Einträge.
- **Titel-Ähnlichkeit** (8.2): gerechnet wird mit gefalteten Umlauten («ü» = «ue») **und** ohne
  diakritische Zeichen («ü» = «u»), es gilt der bessere Wert; nur so ist «Rüebli» = «Ruebli».
  «Velopumpe» ↔ «Velo Pumpe zurückbringen» ergibt nach Regel 2 0.85 (nicht 0.75: «velo» ist
  Wortanfang von «velopumpe»).
- **Serienvorkommen nach dem Verschieben:** Ergebnis und `dictation_changes.entity_key` nennen
  nach einer Änderung die UUID der Ausweichzeile; Rückgängig spricht diese Zeile an. (Der Grund,
  ein Fehler in `EventSeriesService.resolve`, ist inzwischen behoben, siehe Nachträge.)
- **`TrashService.restore`** läuft jetzt für alle Arten über `changeFeed.inTransaction` (11.2);
  Aufgaben und Termine protokollieren weiter über `activity.record`.
- **Rückgängig-Frist** rechnet mit der Uhr des Diktat-Moduls (`DICTATION_CLOCK`), damit die
  API-Tests sie stellen können; der Aufräumauftrag (`purgeExpired`) mit der Datenbankuhr.
- **Prompt:** Der Systemtext wuchs von 15'757 auf 19'390 Zeichen (+3'633, etwa +1'000 Tokens),
  etwas mehr als in 6 geschätzt.

Nachträge nach den Reviews (14.12.2026):

- **`EventSeriesService.resolve`** fand ein verschobenes Serienvorkommen über seinen
  Instanzschlüssel nicht mehr (das enge Fenster lag am ursprünglichen Beginn, die Expansion
  liefert Ausweichzeilen an ihrer neuen Zeit). Jetzt wird bei einer OVERRIDDEN-Ausnahme am Ort der
  Ausweichzeile nochmals gesucht. Das behebt Diktat (Neuprüfung, zweite Änderung, Löschen) und die
  Wege von Hand (`GET`/`PATCH`/`DELETE /events/<Instanzschlüssel>`).
- **Neuprüfung wählt nie selbst:** `recheckChange` übernimmt bei einer Karte ohne Wahl nur die
  Kandidaten, nie das `targetId` des Servers (sonst sprang eine rote Karte direkt vor dem
  Übernehmen still auf einen Eintrag).
- **Löschen und Erledigen:** Ein einzelner Kandidat gilt nur ab `TARGET_AUTO_SCORE` (0.8) als
  FOUND; darunter AMBIGUOUS mit Pflichtwahl.
- **Serienvorkommen löschen** ist kein Papierkorb (wie von Hand: das Vorkommen wird
  übersprungen). Die Karte sagt deshalb «→ fällt aus (nur dieser Termin der Serie; 24 Stunden über
  «Rückgängig» zurückholbar)» statt «in den Papierkorb». Ein schon übersprungenes Vorkommen
  nochmals löschen → `DELETED` mit `noop` (wie eine Zeile im Papierkorb).
- **`targets`** nimmt `ready` mit (Vorgabe `false`), damit die Neuprüfung wie das Aufteilen
  reiht.
- **Rückgängig von «erledigt»** bei verplantem Nachfolger (`SUCCESSOR_IN_USE`) → `CONFLICT` mit
  der Meldung des Dienstes.
- **Sperren** (`tasks`, `dictation_changes`) filtern auf den Mandanten.
- **Meldung mit Knopf** («Rückgängig») bleibt 30 statt 10 Sekunden und hält an, solange Maus oder
  Fokus darauf liegen.
- **Karte:** «Ansehen» statt «Im Planer öffnen» (Vorschau mit «Gewählter Eintrag»); ein
  verschwundener Eintrag zeigt «nicht mehr vorhanden» statt «nichts gefunden»; keine doppelten
  Meldungen; Terminfelder in zwei Spalten (Tag über die volle Breite); Textfelder «leer = bleibt»
  (Leeren eines Feldes per Diktat ist nicht vorgesehen).

Offen (nicht umgesetzt oder nur teilweise geprüft):

- API-Tests für «Regel löst genau einmal aus» und die Echtzeit-Meldung bei Änderungen per Diktat
  fehlen; das Aktivitätsprotokoll (`updated`) ist geprüft.
- Der Lieferfenster-Fall ist nur fürs Löschen geprüft; Verschieben eines Lieferfensters per Diktat
  läuft über `EventsService.updateWithin` wie von Hand, ohne eigenen Test.
- Eine kleine Messreihe (d31 bis d44 plus einige alte Fälle) gegen die API steht aus und braucht ein
  Ja des Nutzers.
