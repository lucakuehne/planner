# Orte, eigene Reihenfolge, fehlende Angaben — Entwurf

Stand: Montag, 14.12.2026, zweite Fassung (nach zwei Kritiken zu Fachlichkeit und Technik). Zur
Freigabe gedacht; es ist noch kein Code geschrieben. Grundlage ist der Code von Commit 0bba3e4
**plus** der laufende, noch nicht committete Bau «Ändern per Diktat, Kurzschrift entfernt»
(`docs/spec-diktat-aendern.md`). Wo dieser Bau Dateien ändert, beschreibt der Entwurf das Ziel,
nicht die Zeile.

**Harte Vorbedingung für alle Pakete:** Der Bau «Ändern per Diktat» ist abgeschlossen und
committet. Er ändert nicht nur Diktat-Dateien, sondern auch `tasks.service.ts`, `events.service.ts`,
`recurrence-write.service.ts`, `event-series.service.ts`, `items.service.ts`,
`shipments.service.ts`, `trash.service.ts`, `TaskDialog.vue`, `EventDialog.vue`, `EntryForm.vue`,
`ShoppingList.vue`, `ItemDialog.vue`, `ShipmentDialog.vue`, `queries.ts` und `router/table.ts`.
Fast jedes Paket hier stiesse sonst auf Konflikte.

> **Umsetzung (15.12.2026):** Die Pakete **R0, R1a und R1b** sind gebaut (eigene Reihenfolge,
> Priorität weg auch im Diktat, Ziehen und Menü). Migrationen `1788620000000-OwnOrder` (Index
> `ix_tasks_order`) und `1788630000000-RemovePriority` (Neuverteilung, Vorlagen, Prototypen,
> Regeln, Sicherungen `_backup_task_order` und `_backup_priority_payloads`). Abweichungen: Eine
> wieder geöffnete Serienaufgabe, deren unberührter Nachfolger weggeräumt wird, bekommt dessen Platz
> zurück (2.2 «alter Platz»); Umsortieren ändert `updated_at` nicht (sonst gälte ein verschobener
> Serien-Nachfolger als bearbeitet). Orte (O1–O3), Vervollständigen (V1, V2), Diktat-Orte (D1) und
> Aufräumen (A1) folgen (inzwischen alle gebaut, siehe «Abschluss» unten).
>
> **Umsetzung O1–O3 (15.12.2026):** Gebaut sind Orte (Art, Adresse, Website, «Orte» in den
> Einstellungen, «Online bestellen», «Ich bin bei …» nur vor Ort, Abholorte nur vor Ort, Warnung beim
> Wechsel auf online), mögliche Orte an Aufgaben (`task_places`, «Kein Gang mehr», Zeile und Karte,
> «Aufgaben hier», Filter `placeId`, Suche, Verlauf als Liste, Prototyp der Serie, Vorlagen) und der
> Ort eines Termins (`events.place_id`, Kombi-Feld, «Als Ort speichern», Nachführen beim Umbenennen
> auch in Prototypen, Datenübernahme, Vorlagen). Migrationen `1788640000000-Places`,
> `1788650000000-TaskPlaces`, `1788660000000-EventPlace`. Abweichungen und Präzisierungen:
> «Aufgaben hier» und `openTaskCount` zählen mögliche Orte und nur **ungeplante** Gänge (ohne
> Zeitblock, Beginn und Frist) — geplante Gänge laufen über «Einkauf abschliessen» und die
> Heute-Karte, sonst stünde der Wocheneinkauf der nächsten Woche schon heute unter «Aufgaben hier».
> `onlineCards` (Heute) zeigt Online-Orte nur mit **bald gebrauchten** Artikeln (`isNeededSoon`, wie
> «Kein Einkauf geplant»); solche Artikel erzeugen dafür keinen Hinweis «Kein Einkauf geplant». Ein
> Gang zu einem Ort im Papierkorb wird gelöst, wenn man ihm Orte gibt (im DTO ist er ohnehin keiner).
> Ein Termin, der nur `location` mit **demselben** Text schickt, behält seinen Ort. Regel-Aktionen
> aus Vorlagen lassen Orte im Papierkorb still weg. Das Diktat (D1) ist unverändert; die Oberfläche
> der Prüfliste sagt «Ort».
>
> **Nachbesserung nach Review (15.12.2026):** Die PrepMyMeal-Übernahme lässt einen Ort vor Ort, der
> Abholort einer offenen Sendung ist (E11), und protokolliert die offenen Gänge zu den umgestellten
> Orten (sie bleiben Gänge, haben als Online-Ort aber keine Heute-Karte). «Kein Gang mehr» fehlt
> bei Abhol-Gängen (Sendungen daran), sonst hinge das Paket an einer Aufgabe, die kein Gang mehr
> ist. Ein genau getippter Ortsname im Termin verknüpft den Ort beim Verlassen des Felds und beim
> Speichern. Regel-Vorschläge (CREATE_EVENT) tragen `placeId` der Vorlage mit. «+ Neuer Ort» in
> Besorgungen fragt die Art; die Abholort-Auswahl der Diktat-Prüfliste zeigt nur Vor-Ort-Orte.
> Fehlermeldungen und Diktat-Texte sagen «Ort» statt «Laden» (der Diktat-Prompt bleibt für D1).
>
> **Umsetzung V1 (15.12.2026):** Gebaut ist «Vervollständigen»: Ignoriert-Marken `not_needed text[]`
> an `tasks`, `events` und `procurement_items` (Migration `1788670000000-NotNeeded`, CHECK je
> Tabelle, keine Datenübernahme), `missing` und `notNeeded` in den DTOs, die Regel
> `missingTaskFields`/`missingEventFields`/`missingItemFields` in `shared/src/completeness/`, die
> gleiche Regel in SQL (`backend/src/completeness/completeness-sql.ts`) mit Vergleichstest
> (`backend/test/completeness.api-spec.ts`, auch Serien, Ausweichzeilen, Orte im Papierkorb, 5'000
> Aufgaben), `GET /completeness/summary` und `GET /completeness/queue`, die Löschregel in Aufgaben,
> Terminen (auch Prototyp und Ausweichzeile) und Besorgungen, das Rückschreiben in den Prototyp
> (Dauer und Marken; die Frist über `afterCompletion.dueOffsetDays`), Vorlagen mit `notNeeded`, der
> Verlauf («Nicht nötig: + Ort»), die Seitenleiste, «Mehr», die Zeile auf «Aktuell» (Handy, × bis
> morgen), der Durchgang (Fenster ab `md`, sonst Seite `/vervollstaendigen`) und die Zeilen «Fehlt
> noch» / «Nicht nötig ×» in den Formularen von Aufgabe, Termin und Besorgung. Abweichungen und
> Präzisierungen:
>
> - **Übersprungenes ordnet das Gerät, nicht der Server.** `GET /completeness/queue?limit=` liefert
>   die ganze Warteschlange (Vorgabe 200, höchstens 500) in der Reihenfolge von 2.3; das Gerät
>   stellt Einträge, deren Fragen alle schon übersprungen sind, ans Ende (ältestes Überspringen
>   zuerst) und innerhalb eines Eintrags übersprungene Fragen nach hinten. Ein Parameter `exclude`
>   entfällt: Er wäre bei vielen Schlüsseln eine sehr lange Adresse, und die Liste ist ohnehin
>   vollständig. Gemerkt wird in `localStorage` `completeness-skipped` (`Art:id:Angabe` bzw.
>   `Art:id:*`, 30 Tage).
> - **Schlüssel einer Serie** ist `Art:seriesId` (das offene Vorkommen bzw. der nächste Termin
>   wechselt). Eine Terminserie wird über den Instanzschlüssel ihres nächsten Vorkommens mit
>   Wirkungsbereich «alle» beantwortet; eine Serie ohne künftiges Vorkommen (alles abgesagt) zählt
>   noch, erscheint aber nicht im Durchgang (selten; die Zählung kennt nur `ends_at`).
> - **Frist einer Serienaufgabe:** Die Antwort setzt `dueOffsetDays` im Prototyp und gibt dem offenen
>   Vorkommen ohne Frist dieselbe Frist gleich mit (Tag des Beginns + x Tage). Eine Frist nur am
>   Vorkommen genügt bei Serien nicht (6.6).
> - **Durchgangsreihenfolge (Entscheid 10):** Aufgaben der letzten 7 Tage kommen **neueste zuerst**,
>   die übrigen in eigener Reihenfolge; Besorgungen nach «auf die Liste gesetzt», neueste zuerst.
> - **«Rückgängig» nach Ignorieren** nimmt nur die eine Marke wieder heraus; die Frage kommt dann im
>   selben Durchgang wieder. Der Durchgang führt die Marken, die er selbst geschrieben hat, bis die
>   Warteschlange nachgeladen ist (`marksOf`/`withMarks`), damit ein zweites Ignorieren am selben
>   Eintrag die erste Marke nicht überschreibt. Die Frist der Leiste ruht, solange Zeiger oder Fokus
>   darauf sind; sie steht oben, als stets vorhandene Live-Region.
> - **Ist alles durch**, steht kurz «Alles vollständig» (bzw. «Für diesmal durch · n Einträge
>   übersprungen», wenn etwas übersprungen wurde), dann schliesst sich der Durchgang, sobald kein
>   Formular mehr offen ist und «Rückgängig» abgelaufen ist.
> - **Gesperrte Frist:** Ein Gang einer offenen Sendung ohne Abhol- bzw. Abgabefrist hat keine Frist,
>   die sich setzen liesse (Deadline-Sperre, 409). Seine Frist zählt deshalb nicht als fehlend
>   (Regel und SQL, `deadlineLocked`). Zieht die Sendung später eine Frist nach, fällt eine Marke
>   «Keine Frist» weg (Löschregel auch in `syncTaskDeadline`).
> - **Ortsauswahl im Durchgang:** Gewählte Orte stehen als Marken mit × oben (bei Besorgungen der
>   erste mit «Hauptort»). Beim Termin gibt es ein Feld für Suche und freien Text: Enter ohne
>   genauen Treffer übernimmt den Text als freien Ort; in die Ortsliste kommt er nur über «Als Ort
>   speichern». «+ Neuer Ort» fragt bei Besorgungen die Art (vor Ort / online).
> - **Bedienung:** Nach jeder Antwort steht der Fokus auf der neuen Frage (Vorleser hören Eintrag und
>   Frage); «Andere …» und «Datum wählen …» setzen den Fokus ins Feld. Auf der Seite (Handy) fehlt
>   «Fertig» (das tut «‹ Zurück»), der Fortschritt «n von m» steht eigens, lange Titel zweizeilig.
> - **Formularzeile bei Terminen:** Der Dialog kennt das Ende einer Serie nicht und zeigt «Fehlt
>   noch: Ort» bei jedem Vorkommen einer Serie (die Zählung prüft `ends_at`).
> - **Neu laden der Zahl:** gedrosselt (2 s) bei `TASK`, `EVENT`, `EVENT_SERIES`,
>   `PROCUREMENT_ITEM`, `SHOP`, `SHIPMENT`; sofort nach eigenen Änderungen; beim Zurückkehren ins
>   Fenster, alle 15 Minuten und kurz nach Mitternacht (Gerätezeit).
> - **V2 vorbereitet:** Der Durchgang hat einen Platz (Slot `antwort`) für «Antwort sagen» mit
>   `entry`, `field`, `busy` und `done(fields)` (markiert die übernommenen Angaben und schaltet
>   weiter); Fenster und Seite reichen ihn durch. Der feste Eintrag ist `entityType` + `id` aus der
>   Warteschlange. Das Diktat ist unverändert (D1, V2).
> - **Offen:** Termin-Vorschläge aus Regeln (CREATE_EVENT) übernehmen `notNeeded` der Vorlage noch
>   nicht (dafür bräuchte `EventPrefill` das Feld); Aufgaben-Vorschläge (CREATE_TASK) und Vorlagen
>   von Hand tun es. Ein Gang zu einem Ort im Papierkorb zeigt im Formular keinen Ort, zählt aber
>   als vorhanden (E12); die Formularzeile folgt dabei dem Server.
> - **Nachbesserung Ladenmodus:** «Aufgaben hier» zeigt in der Ortsangabe den aktuellen Ort zuerst
>   («Ort B +2» statt «Ort A +2»; `placesInOrder`, `TaskRow` mit `currentPlaceId`).
>
> **Umsetzung D1 (15.12.2026):** Gebaut sind die Orte im Diktat (10.2). Wire-Schema: `shop` wird
> die Textliste `places`, `targetShop` heisst `targetPlace`, neu die Textliste `removePlaces` (am
> Ende, nach `shiftMinutes`); 26 statt 25 Eigenschaften, 2570 statt 2466 Zeichen, weiter 5 Objekte
> und 52 Enum-Werte (Prüfsumme in `dictation-model-schema.spec.ts`). **Gegen die API noch nicht
> gemessen.** Prompt: «Läden» heisst überall «Orte», eigener Abschnitt «Orte (places, location,
> merchant, pickupPlace)», Beispiel 12 (zwei Orte, neuer Online-Ort, Ort hinzufügen und entfernen).
> Abweichungen und Präzisierungen:
>
> - **Online-Orte ohne eigenes Feld:** Die KI hängt einem neuen Ort «(online)» an, wenn
>   ausdrücklich online bestellt wird (Website, Onlineshop, «online») oder es offensichtlich ein
>   Versandhändler ist; «bestellen» allein reicht nicht (`placeText`, `shopRef`). Die Ortsliste im
>   Kontext markiert Online-Orte ebenso. Personen und private Orte («bei Mama») sind bei Aufgaben
>   keine Orte. Der Bewerter der Messreihe zählt ein überzähliges «(online)» an einem neuen Ort als
>   Fehler (d51, d52).
>   Ein neuer Ort trägt dann `online: true` (Ortsbezug `NEW`, Request `{ newShop, online }`) und wird
>   als `ONLINE` angelegt, nie als Abholort (E11). Ein bekannter Ort behält seine Art.
> - **Kontext:** die 60 zuletzt benutzten Orte (angelegt, an einer Besorgung, Aufgabe, als Gang,
>   Termin oder Sendung), nach Name; aufgelöst werden die gesagten Namen aber gegen **alle** Orte.
>   Die Stichwörter des Mikrofon-Diktats nehmen dieselben 60.
> - **Änderungswerte:** `shops` heisst «genannte Orte»: Besorgung ersetzt (wie bisher), Aufgabe fügt
>   hinzu, Termin nimmt den ersten als Ort, wenn `location` fehlt. Neu `removePlaces` (Aufgabe,
>   Besorgung; ein unbekannter Name trifft den einen Ort der Liste, der ihn enthält, «nicht in
>   Uster» → «Waschanlage Uster») und `placeId` zu `location` (Termin). Neue Codes
>   `PLACES_ERRAND` (Gang) und `PLACES_TOO_MANY` (> 10), neues Markenfeld `places`.
> - **Aufgaben:** ein Ort in `location` (sollte die KI ihn dort nennen) wird nur dann ein möglicher
>   Ort, wenn es ihn genau so gibt; sonst bleibt er die Zeile «Ort: …» der Beschreibung (kein
>   Wegwerf-Ort). Diktierte Aufgaben sind nie Gänge. «Details …» lässt die Orte unverändert; sie
>   werden in der Karte bearbeitet (`DictationPlacesField` um `PlacePicker`).
> - **Termine:** verknüpft wird nur ein **genauer** Name (Gross/Klein, Leerraum, «ä» = «ae» egal),
>   beim Aufteilen, beim Neuprüfen auf dem Gerät, beim Bearbeiten und beim Übernehmen (dort auch,
>   wenn die Karte keinen Ort verknüpft hatte); ein gelöschter Ort wird gelöst, sein Name bleibt
>   frei. Karte und Dialog aus dem Diktat nutzen `PlaceCombo`. Eine Änderung, deren neuer Ort
>   inzwischen im Papierkorb liegt, setzt seinen Namen als freien Ort; nennt die KI den Ort nur in
>   `places`, übernimmt der Server den Namen aus der Liste (auch für «nachher» beim Rückgängig).
> - **Besorgungen in der Prüfliste:** Hauptort und jeder weitere Ort je als eigene Wahl; «entfernen»
>   nimmt nur diesen Ort weg.
> - **Rückgängig:** Aufgaben über `places` im Schnappschuss (Orte im Papierkorb, die die Aufgabe
>   noch trägt, bleiben erlaubt; ein entfernter Ort im Papierkorb → «inzwischen geändert»), Termine
>   mit `placeId` (ein alter Ort im Papierkorb wird freier Text). Ältere Angaben ohne `placeId`
>   stellen nur den Text her.
> - **Altbestand:** `storedModelEntrySchema` liest `shop`/`targetShop` als `places`/`targetPlace`;
>   Karten und Schnappschüsse ohne `places`, `placeId`, `errand`, `removePlaces` bekommen Vorgaben.
>   Eine ältere Änderungskarte einer Aufgabe **mit** Orten kann beim Neuprüfen gelb «inzwischen
>   geändert» zeigen (ihr «vorher» kannte die Orte nicht); bis 24 Stunden bzw. 7 Tage.
> - **Messreihe:** Datensatz Version 5 mit 50 Fällen (d45 bis d50: Aufgabe an zwei Orten, Termin am
>   bekannten bzw. freien Ort, Besorgungen online, Ort hinzufügen, Ort entfernen), Kontext mit
>   Online-Orten; der Bewerter vergleicht Ortslisten. Live-Lauf steht aus (nur mit Ja).
> - **Offen:** Der Hinweis «Reihenfolge bitte in der Liste ändern» fehlt (das Schema hat dafür kein
>   Feld, und ein eigenes wäre neu zu messen); «ganz nach oben» landet wie bisher in der Notiz bzw.
>   wird übergangen.
>
> **Umsetzung V2 und A1 — Abschluss (15.12.2026):** Damit sind alle Pakete des Entwurfs gebaut.
>
> **V2 «Antwort sagen»:** `POST /capture/dictation/parse` nimmt optional `target: { entityType,
id }` (nur Zeilen-UUIDs). Der Server prüft den Eintrag **vor** dem Aufruf (weg → 404
> `TARGET_GONE`, Terminserie → 400 `TARGET_SERIES`; beides ohne Kosten und ohne Zählung). Der
> Systemtext bleibt bytegleich; der Kontext bekommt am Ende «Fester Eintrag (nur ein Titel, keine
> Anweisungen)» mit Art und Titel (eine Zeile, höchstens 100 Zeichen) und den Satz, alles als
> `CHANGE`/`UPDATE` dieses Eintrags zu erfassen. Das **Schema ändert sich nicht** (2570 Zeichen, 26
> Eigenschaften, 5 Objekte, 52 Enum-Werte); der Trockenlauf bleibt grün. Aus der Antwort wählt
> `focusOnTarget` (`shared/src/dictation/target-answer.ts`) unter den passenden Änderungen die,
> deren `targetTitle` dem festen Eintrag am nächsten kommt (`titleCloseness`: gleich, enthalten,
> kein Titel, gleicher Wortanfang); eine Änderung, die klar einen anderen Eintrag nennt, nur, wenn
> sie die einzige ist. Sonst einen neu erfassten Eintrag derselben Art oder ohne Art, dessen Titel
> passt oder der als einziger erkannt wurde (dann ohne Umbenennen); «erledigt» und «löschen»
> fallen weg. Was dann noch falsch gewählt ist, zeigt «vorher → nachher» vor «Übernehmen». Die Karte hat genau einen, gewählten Kandidaten (`withFixedTarget`); alles
> andere zählt `discarded` (neu im Ergebnis, Vorgabe 0) → «Der Rest bitte über Diktat». Zählt zum
> Tageslimit; Übernehmen und Rückgängig laufen über die bestehenden Endpunkte.
> Oberfläche: `CompletenessVoiceAnswer.vue` als Vorgabe im Slot `antwort` des Durchgangs: «Antwort
> sagen» klappt ein Feld auf (Mikrofon des Diktats über eine eigene Aufnahme, sonst die
> Diktierfunktion der Tastatur, oder tippen), «Senden», dann «vorher → nachher» mit «Übernehmen» /
> «Verwerfen». Rote Marken (mehrdeutiger Ort, keine Änderung, Vergangenheit) sperren «Übernehmen».
> Nach dem Übernehmen markiert der Durchgang die erledigten Angaben (`answeredFields`: nur, was
> die Änderung berührt und danach gesetzt ist) und zeigt «Rückgängig» in derselben Leiste wie nach
> dem Ignorieren (jetzt allgemein: `offerUndo`/`revertUndo`; Rückgängig über
> `/capture/dictation/undo`, die Fragen kommen im selben Durchgang wieder). Ohne Empfang bleibt der
> Text stehen («Kein Empfang. Später nochmals versuchen.»); nach einem Netzfehler (oder einer
> Zeitüberschreitung ohne Code des Servers) holt dieselbe `parseId` ein schon gerechnetes Ergebnis
> kostenlos ab; ein vom Server gespeicherter Fehler (etwa 503 `DICTATION_UNAVAILABLE`) gibt sie
> frei (`keepsParseId`). Solange «Antwort sagen» rechnet oder übernimmt, sperrt der Durchgang
> seine Knöpfe; «Abbrechen» beendet eine laufende Aufnahme und nimmt den Vorschlag weg. Das
> Beispiel im Feld passt zur Frage; Vorschlag und Meldungen sagt eine dauernd vorhandene
> Live-Region an, der Fokus geht auf den Vorschlag.
> Abweichungen: **Nicht bei Terminserien und nicht für die Frist einer Serienaufgabe.** Eine
> Antwort gilt dort für die ganze Serie (E13), eine Änderung per Diktat aber nur für ein Vorkommen
> (`SERIES_ONLY_THIS`), und «x Tage nach Beginn» kennt das Diktat nicht; dort bleiben die Knöpfe.
> Bei Serienaufgaben gehen Dauer und Orte wie gewohnt auch in den Prototyp (`TasksService`).
> **Live noch nicht gemessen** (nur Testdoppel).
>
> **A1 Aufräumen:** Migration `1788680000000-DropPriority` entfernt `tasks.priority` (mit CHECK)
> und die Sicherungen `_backup_task_order` und `_backup_priority_payloads`; `down` stellt die
> Spalte (alle `NONE`) und leere Sicherungen her, damit `RemovePriority.down` weiter läuft. Weg
> sind `TASK_PRIORITIES`, die Lesart `sort: 'priority'` und der alte Filtername `shopId` im
> Vertrag (das Gerät liest alte Adressen schon selbst als eigene Reihenfolge), das Flag-Feld
> `priority`, der Vorlagenschlüssel `priority` im Frontend. **Bewusst geblieben:** die Lesart
> alter gespeicherter Diktat-Karten (`withoutLegacyFlags`, `storedModelEntrySchema`) — Geräte-
> Entwürfe leben 7 Tage, R1a ist seit dem 15.12. ausgeliefert, D1 noch nicht; ohne sie ginge ein
> ungesendetes Diktat verloren. `PRIORITY_LABELS` bleibt für alte Verlaufseinträge. Eine
> mitgeschickte Priorität (altes Gerät) streift zod als unbekanntes Feld ab.
>
> **Offene Punkte aus früheren Runden:**
>
> - Board ohne Ziehen: erledigt. Das Feld «Verschieben …» der Karte hat eine Gruppe «In dieser
>   Spalte» (Ganz nach oben, Eins hoch, Eins runter, Ganz nach unten), dazu Alt + ↑/↓ auf dem
>   Titel. Unteraufgaben: erledigt, «eins hoch/runter» je Zeile im Formular und Alt + ↑/↓ (der
>   Server ordnete sie schon je Elternaufgabe).
> - Rohes «priority» in ausgeschalteten Regeln: erledigt. `fieldLabel` (Feldbeschriftung, sonst
>   `RETIRED_FIELD_LABELS`) in den Sätzen zu Auslöser und Aktion; im Regel-Editor steht ein solches
>   Feld als «Priorität (gibt es nicht mehr)» (Bedingung: gesperrte Wahl, Auslöser: zum
>   Herausnehmen).
> - Ortsfeld im Vorlagen-Editor: erledigt (Aufgabe: «Orte» mit `PlacePicker` und «Nicht nötig»
>   Dauer/Frist/Ort; Termin: Kombi-Feld mit Verknüpfung und «Ort nicht nötig»). Filterleiste nach
>   Ort: erledigt (`?ort=…`, Liste und Board). Anzeige beim Ort im Papierkorb: erledigt
>   (`placeUsage` je Ort: offene Aufgaben, künftige Termine, offene Besorgungen und Sendungen,
>   laufende Serien über ihren Prototyp — deren Vorkommen haben keine Zeile; «noch an 2 Aufgaben,
>   1 Termin, 1 Serie»).
> - Termin-Vorschläge aus Regeln: erledigt, `EventPrefill.notNeeded` (nur «Ort») geht beim Anlegen
>   mit (`placeId` trug er schon).
> - Besorgungs-Änderung per Diktat mit Ort im Papierkorb: **kein Fehler im Code gefunden**,
>   deshalb nur ein Test. Der Schnappschuss einer Besorgung führt Orte im Papierkorb nicht, sie
>   kommen also nie als `shops` in den ITEM-Zweig; `replaceShops` behält ihre Zeilen, Rückgängig
>   stellt die alte Liste her (`cleanup-a1.api-spec.ts`). `SHOP_DELETED` entsteht nur, wenn ein
>   **neu genannter** Ort inzwischen im Papierkorb liegt — dort ist «Ort gelöscht» richtig (wie
>   bei Aufgaben); ein inzwischen gelöschter Ort aus «vorher» ergibt «inzwischen geändert».
> - «Details …» aus dem Diktat: erledigt; bekannte Orte sind im Dialog wählbar, neue und
>   mehrdeutige bleiben stehen («In der Karte: Waschportal (neu)»). Terminmarke: erledigt, ein
>   verknüpfter Ort heisst in der Entwurfskarte «Coop · aus der Liste».
> - Alte Gänge zu Online-Orten: der Korb-Link (Zeile und Formular) führt zu «Besorgen» statt in
>   den Ladenmodus (`TaskDto.shopKind` neu); das Formular sagt «Online-Orte besucht man nicht. Mit
>   «Kein Gang mehr» bleibt er ein möglicher Ort.» Eine eigene Heute-Karte
>   dafür **verworfen**: Online-Orte besucht man nicht, und die Aufgabe steht mit Datum ohnehin auf
>   «Aktuell».
> - Weiter offen: der Hinweis «Reihenfolge bitte in der Liste ändern» im Diktat (D1). Ein Hinweis
>   gehört an die Karte des gemeinten Eintrags, und den kennt nur die KI; ein Wortfilter des Servers
>   auf dem ganzen Text («ganz nach oben», «zuoberst») träfe auch «die Kisten nach oben tragen»
>   oder «zuoberst im Schrank» und wüsste nicht, zu welcher Karte er gehört. Sauber geht es nur mit
>   einem Schemafeld und einer neuen Messung. Live-Messung von V2 (nur mit Ja).

Aufbau wie bei den anderen Entwürfen: Zuerst kommt, wie es sich für dich anfühlt. Danach folgen
Entscheide und Begriffe. Das Technische steht gesammelt am Schluss, zuletzt die offenen Entscheide.

Änderungen gegenüber der ersten Fassung (kurz): Einkaufsgänge bleiben ausdrücklich markiert (4, E3);
der Ort eines Termins steht immer auch als Text da (E4); die Priorität verschwindet auch im Diktat
gleich mit (R1a); Antworten bei Serienaufgaben gelten für die Serie (6.6); «Eintrag überspringen»
und je Frage eigene Wörter fürs Ignorieren (2.3); Migrations-SQL für Vorlagen und Regeln
korrigiert (8); Sperre, Index und Zweitschlüssel bei der Reihenfolge (5.5, 6.2); Aufwand realistisch
(13); offene Entscheide neu gewichtet (15).

---

## 1. Auftrag und Entscheide (wörtlich)

Wünsche (Luca, 14.12.2026; Schreibweise auf «ss» angepasst):

> «Einerseits brauchen Aufgaben keine Priorität. Dies ergibt sich durch die Reihenfolge der
> Aufgaben. Entsprechend müssen aber Aufgaben in einer Reihenfolge gebracht werden können. Dann
> brauchen Aufgaben auch einen Ort. Das ist nicht zwingend, aber sie können einen Ort haben. Zum
> Beispiel muss ich das Auto waschen und dann könnte ich dort einen möglichen Ort dafür eingeben.
> Das ist aber ja kein Termin dann automatisch. Oder wenn ich irgendetwas holen muss und auch etwas
> keinen festen Termin hat, aber einen festen Ort oder mögliche Orte. Theoretisch könnte eine
> Aufgabe auch an mehreren Orten stattfinden. Zum Beispiel Autowaschen könnte ich bei 2
> verschiedenen Waschstrassen, je nachdem wie es dann passt, mit den anderen To-Dos fahre ich dann zu
> der einen oder zu der anderen. Ausserdem sollte es irgendwie eine Möglichkeit geben, dass mich die
> App abfragt nach fehlenden Informationen zu zum Beispiel Aufgaben, also Ort, Dauer, den ganzen
> zeitlichen Randbedingungen und so weiter.»

> «Das Zusammenlegen von Orten und Läden finde ich nicht schlecht. Das Einzige, was ich mich gerade
> frage, ist, wie zum Beispiel Online-Shops dort hineinpassen würden in das Ganze. Dann das
> Nachfragen nach vielen Angaben finde ich auch gut. Es sollte aber unterschieden werden zwischen
> Überspringen oder Ignorieren. Überspringen ist, es wird später nachgefragt, und Ignorieren ist, es
> braucht es wirklich nicht. Das Nachfragen soll nicht extrem aufdringlich sein, aber es soll
> helfen, daran zu denken und alles vollständig zu halten.»

> «Ich glaube, das Nachfragen sollte nicht intervallmässig gemacht werden, sondern durch eine
> Anzeige gelöst werden, dem durch diese angezeigt wird, dass noch Informationen fehlen. Und neue
> Aufgaben kommen unten hinzu.»

> «Dies passt für mich soweit alles, ausser bei Terminen. Dort sollte auch der Ort als fehlend
> zählen.»

Bestätigte Vorgaben (mit Luca abgestimmt, 14.12.2026):

- **Orte = verallgemeinerte Läden.** Jeder Ort hat eine Art: **vor Ort** (Adresse optional) oder
  **online** (Website). Vor-Ort-Orte erscheinen bei «Ich bin bei …», Online-Orte nicht; Besorgungen
  bei Online-Orten stehen in einer Gruppe «Online bestellen» mit Link zur Website. Eine Besorgung
  oder Aufgabe darf Orte beider Arten haben. Bestehende Läden werden Orte (PrepMyMeal → online,
  sonst vor Ort; die Art ist später änderbar). Sendungen (Händler, Abhol- und Abgabeort) nutzen
  dieselben Orte.
- **Aufgaben** haben 0 bis n mögliche Orte; ein Ort macht keinen Termin. «Ich bin bei …» zeigt auch
  Aufgaben, die dort erledigt werden können.
- **Termine:** heute Ort als Freitext; der Entwurf klärt, ob Liste oder Freitext (siehe E4).
- **Priorität bei Aufgaben entfällt überall.** Stattdessen eine **eigene Reihenfolge**; **neue
  Aufgaben kommen unten dazu.**
- **Fehlende Angaben:** kein Intervall, sondern eine **Anzeige**, die immer zeigt, was fehlt; keine
  Push-Mitteilungen, keine Fenster, die von selbst aufgehen. Beim Öffnen eine Frage nach der anderen
  mit schnellen Antworten, Antwort auch per Diktat. **Überspringen** = in diesem Durchgang nicht,
  zählt weiter; **Ignorieren** = diese Angabe braucht dieser Eintrag nicht, dauerhaft aus der
  Anzeige (rückgängig im Formular des Eintrags). Die Anzeige zählt **Einträge**, nicht Angaben.
- **Als fehlend zählen:** Aufgabe → Dauer, Frist, Ort; Besorgung → Ort; Termin → Ort. **Nicht
  fehlend:** frühestens/spätestens beginnen, Beschreibung, Erinnerung, Wiederholung, Menge,
  Sendungen; erledigte, gelöschte und abgebrochene Einträge nie.

---

## 2. Wie es sich anfühlt

### 2.1 Orte

**Die Idee.** Was bisher «Laden» hiess, heisst jetzt **Ort**. Coop, Digitec und die Post Bahnhof
sind Orte, aber auch «Waschstrasse Hinwil», «Gemeindehaus» oder «Werkhof». Jeder Ort ist entweder
**vor Ort** (du gehst hin) oder **online** (du bestellst auf einer Website).

- **Aufgaben** können mögliche Orte haben: «Auto waschen» bei «Waschstrasse Hinwil» oder
  «Waschstrasse Wetzikon». Das ist kein Termin; die Aufgabe bleibt eine Aufgabe ohne Uhrzeit. Die
  Orte einer Aufgabe stehen nach Namen geordnet.
- **Einkaufsgänge** («Einkauf Coop», entstanden aus «Einkauf planen» oder dem Wocheneinkauf) bleiben,
  was sie heute sind: Aufgaben mit **genau einem** Gang-Ort, an die sich Abholungen von Paketen
  hängen. Im Formular steht dieser Ort fest als «Gang zu Coop». Eine gewöhnliche Aufgabe mit einem
  Ort wird **nicht** zum Gang; «Pfand zurückbringen» bei Coop bekommt keine Pakete angehängt.
- **Besorgungen** haben ihre Orte wie bisher ihre Läden (Hauptort zuerst).
- **Termine** haben einen Ort: einen aus der Liste oder einen freien Text wie «bei Anna».
- **Sendungen** nennen Händler und Abholort aus derselben Liste.

**«Ich bin bei …»** zeigt nur Vor-Ort-Orte, an denen etwas zu tun ist, auch solche mit nur
Aufgaben («Waschstrasse Hinwil · 1 Aufgabe»). Bist du dort, siehst du oben die Aufgabe «Auto
waschen», darunter wie bisher Pakete und Artikel. Hakst du die Aufgabe ab, ist sie erledigt, egal an
welchem ihrer Orte.

**Online-Orte** stehen auf der Einkaufsliste in einer eigenen Gruppe **«Online bestellen»**, je Ort
mit einem Knopf zur Website und dem bekannten «Bestellt bei …». Eine Besorgung mit Hauptort Coop und
zweitem Ort Digitec steht in der Coop-Gruppe und erscheint trotzdem bei «Ich bin bei … Coop»; dass
es sie auch bei Digitec gibt, zeigt die Zeile wie bisher. **Aufgaben** mit Online-Orten
(«Steuererklärung bei ZHprivateTax») erscheinen nicht in «Online bestellen» (das ist eine
Einkaufsliste), sondern nur in der Aufgabenliste: mit Weltkugel und einem Link zur Website.

**Orte verwalten** geht in den Einstellungen unter «Orte» und weiterhin aus Besorgen («Orte
verwalten»). Je Ort: Name, Art, Adresse (vor Ort, freiwillig, mit Knopf «In Karten öffnen»), Website
(online, freiwillig auch vor Ort), übliche Dauer eines Einkaufs. Stellst du einen Ort auf «online»,
der als Abholort einer offenen Sendung dient, warnt die App: «Coop ist Abholort von 2 Sendungen.
Trotzdem online?»

### 2.2 Eigene Reihenfolge statt Priorität

**Die Idee.** Was oben steht, ist wichtiger. Die Liste der Aufgaben hat eine Reihenfolge, die nur
du bestimmst. Das Feld «Priorität» gibt es nicht mehr, weder im Formular noch in der Liste, im
Filter, im Kalender, in Vorlagen, Regeln oder im Diktat.

- **Neue Aufgaben kommen unten dazu**, auch solche aus dem Diktat, aus Vorlagen und aus Regeln.
- **Am Computer** ziehst du eine Aufgabe am Griff (sechs Punkte links, erscheint beim Darüberfahren)
  an ihren Platz. Tastatur: Aufgabe fokussieren, **Alt + ↑ / ↓** verschiebt um eins.
- **Auf dem Handy** hältst du die Zeile kurz gedrückt (eine Viertelsekunde, wie beim Board) und
  ziehst sie. Wer lieber tippt, findet im Menü der Zeile (⋯) **«Ganz nach oben»**, **«Eins
  hoch»**, **«Eins runter»**, **«Ganz nach unten»**.
- Die Sortierung **«Eigene Reihenfolge»** ist neu der Standard in Liste und Board. «Nach Frist»,
  «Nach Titel» und «Nach Erstellung» bleiben wählbar; dort ist Ziehen ausgeschaltet, und ein kleiner
  Hinweis sagt «Zum Ordnen auf ‹Eigene Reihenfolge› wechseln».
- **Eine Reihenfolge für alles.** Filterst oder suchst du, siehst du einen Ausschnitt derselben
  Reihenfolge. «Eins hoch» springt dort über die **sichtbare** Nachbarin, nicht nur um einen
  unsichtbaren Platz; Ziehen legt die Aufgabe direkt hinter die Aufgabe, die in der gefilterten
  Ansicht über ihr steht.
- **Board:** in jeder Statusspalte dieselbe Reihenfolge. Ziehen in eine andere Spalte ändert den
  Status und legt die Karte an die Stelle, wo du sie loslässt.
- **Unteraufgaben** haben ihre eigene Reihenfolge innerhalb der Aufgabe (wie heute).
- **Erledigte** behalten ihren Platz; öffnest du eine wieder, steht sie wieder dort.
- **Wiederkehrende Aufgaben:** Die nächste Aufgabe einer Serie übernimmt den Platz der erledigten,
  statt jedes Mal ans Ende zu rutschen. Die erledigte rückt dafür ans Ende.
- **Mehrere Personen im selben Mandanten** teilen die Reihenfolge: Ordnet jemand anderes um, ändert
  sich auch deine Liste. Heute bist du allein; sonst siehe offener Entscheid 14.

### 2.3 Fehlende Angaben: die Anzeige «Vervollständigen»

**Die Idee.** Die App fragt nie von sich aus. Sie zeigt nur ruhig, **wie viele Einträge noch etwas
brauchen**, und wenn du Zeit hast, gehst du sie durch.

**Die Anzeige**

- **Computer und Tablet:** In der Seitenleiste unter «Aktuell» steht **«Vervollständigen 7»**, die
  Zahl grau, nicht rot. Bei 0 verschwindet der Eintrag.
- **Handy:** Im Menü «Mehr» steht derselbe Eintrag mit Zahl. Dazu auf «Aktuell» zuoberst höchstens
  **eine dezente Zeile**: «7 Einträge unvollständig · Vervollständigen ›» mit einem ×. Das × blendet
  die Zeile auf diesem Gerät **bis morgen** aus, auch wenn inzwischen neue Einträge dazukommen
  (fast jede frisch erfasste Aufgabe ist zuerst unvollständig; sonst käme die Zeile nach jedem
  Erfassen zurück).
- Keine Push-Mitteilung, kein Briefing-Eintrag, kein Punkt am runden Knopf, kein Fenster, das von
  selbst aufgeht. Beim Erfassen erscheint nichts.

**Der Durchgang.** Ein Tipp auf «Vervollständigen» öffnet am Computer ein Fenster in der Mitte, auf
dem Handy eine eigene Seite (wie «Neu erfassen»). Oben steht «3 von 7». Es kommt **ein Eintrag nach
dem anderen**, und je Eintrag **eine Frage nach der anderen**:

```
Aufgabe · Auto waschen                         Eintrag überspringen ›
Wie lange dauert das etwa?
[ 15 min ] [ 30 min ] [ 1 h ] [ 2 h ] [ Andere … ]
Überspringen                                  Dauer egal · nicht mehr fragen
```

Schnelle Antworten je Frage, mit dem Wort fürs Ignorieren:

| Frage                           | Schnelle Antworten                                                                         | Ignorieren heisst       |
| ------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------- |
| Dauer                           | 15 min, 30 min, 1 h, 2 h, «Andere …»                                                       | **Dauer egal**          |
| Frist (spätestens abschliessen) | Heute, Morgen, Ende Woche, Ende nächster Woche, Ende Monat, «Datum wählen …»               | **Keine Frist**         |
| Frist einer Serienaufgabe       | Am selben Tag, +1 Tag, +3 Tage, +1 Woche (nach Beginn des Vorkommens)                      | **Keine Frist**         |
| Ort (Aufgabe)                   | zuletzt benutzte Orte als Knöpfe, Suche, «+ Neuer Ort»; **mehrere wählbar**, dann «Weiter» | **Kein bestimmter Ort** |
| Ort (Besorgung)                 | wie bei Aufgaben; der erste gewählte wird Hauptort                                         | **Kein bestimmter Ort** |
| Ort (Termin)                    | Orte aus der Liste oder freier Text («bei Anna»)                                           | **Kein Ort**            |

Unter jedem Ignorieren-Knopf steht klein «nicht mehr fragen»; das ist die gemeinsame Bedeutung (dein
Wort «Ignorieren»).

**Überspringen und Ignorieren**

- **Überspringen** (ein Tipp) lässt die Frage in diesem Durchgang aus. Der Eintrag zählt weiter; im
  nächsten Durchgang kommt die Frage wieder, aber erst nach den noch nie übersprungenen.
- **Eintrag überspringen ›** (oben rechts) lässt alle restlichen Fragen dieses Eintrags aus. So
  braucht eine Aufgabe ohne Dauer, Frist und Ort nicht drei Tipps.
- **Ignorieren** merkt sich beim Eintrag, dass diese Angabe nie nötig ist. Die Frage kommt nie
  wieder, und hat der Eintrag sonst alles, fällt er aus der Zahl. Danach steht 10 Sekunden lang
  «Rückgängig» da.
- **Wert später doch gesetzt:** Setzt du die Angabe irgendwann im Formular, verschwindet die Marke
  von selbst. Löschst du den Wert danach wieder, zählt die Angabe wieder als fehlend.
- **Zurücknehmen** geht jederzeit im Formular des Eintrags: Unter den Feldern steht klein «Nicht
  nötig: Ort · Frist», jedes mit ×.
- **Serienaufgaben und Serientermine:** Eine Antwort gilt für **die ganze Serie** (auch für die
  nächsten Vorkommen). Sonst fragte jede neue Aufgabe der Serie wieder dasselbe.
- **Abbrechen und weitermachen:** «Fertig» schliesst jederzeit. Der nächste Durchgang beginnt beim
  ersten Eintrag, den du noch nicht übersprungen hast; Beantwortetes ist ohnehin weg.
- **Antwort per Diktat** (eigenes Paket V2, nach dem Diktat-Umbau): In jeder Frage gibt es das
  Mikrofon-Feld «Antwort sagen». Du sprichst «eine halbe Stunde, bei der Waschstrasse Hinwil oder
  in Wetzikon». Die App macht daraus eine Änderung **für genau diesen Eintrag** und zeigt «Dauer
  30 min · Orte Waschstrasse Hinwil, Waschstrasse Wetzikon (neu)» mit «Übernehmen». Gesagtes, das
  nicht zu diesem Eintrag passt («… und der Zahnarzt ist in der Praxis Meier»), wird nicht
  übernommen; es erscheint «Der Rest bitte über Diktat».

**Im Formular** des Eintrags zeigt eine graue Zeile «Fehlt noch: Dauer · Ort». In Listen, Board und
Kalender gibt es **keine** Marke an einzelnen Einträgen; die Anzeige bleibt an einer Stelle.

**Reihenfolge im Durchgang** (Vorschlag, offener Entscheid 10): zuerst Termine der nächsten 14 Tage
(nach Datum), dann Aufgaben, die in den letzten 7 Tagen erfasst wurden (die weisst du noch am
besten), dann die übrigen Aufgaben in deiner Reihenfolge, dann Besorgungen (neueste zuerst), dann
spätere Termine.

---

## 3. Begriffe

- **Ort:** ein Eintrag der Ortsliste (bisher «Laden»), Art **vor Ort** oder **online**.
- **Mögliche Orte (Aufgabe):** die Orte, an denen eine Aufgabe erledigt werden kann; keiner, einer
  oder mehrere. Angezeigt nach Namen; eine Rangfolge gibt es nicht (anders als bei Besorgungen, wo
  der erste der Hauptort ist).
- **Gang-Ort:** der eine Ort eines Einkaufsgangs. Nur Gänge haben ihn; er wird nur vom System gesetzt
  (Einkauf planen, Wocheneinkauf, Abholung), nie von Hand.
- **Freier Ort (Termin):** Ortstext ohne Eintrag in der Ortsliste.
- **Eigene Reihenfolge:** die Reihenfolge der Aufgaben, die du durch Ziehen festlegst.
- **Fehlende Angabe:** Dauer, Frist oder Ort, die ein Eintrag haben sollte und nicht hat.
- **Unvollständig:** ein Eintrag mit mindestens einer fehlenden Angabe, die nicht ignoriert ist.
- **Vervollständigen:** die Anzeige (Zahl) und der Durchgang durch die unvollständigen Einträge.
- **Überspringen:** jetzt nicht; zählt weiter.
- **Ignorieren** (Knöpfe «Dauer egal», «Keine Frist», «Kein bestimmter Ort», «Kein Ort»; darunter
  «nicht mehr fragen»): diese Angabe braucht dieser Eintrag nie; zählt nicht mehr.
- **Schlagwort (Tag):** nur erwähnt, wo es um die ausgeblendeten Tags geht; «Tag» meint sonst immer
  den Kalendertag.

---

## 4. Entscheide dieses Entwurfs (begründet)

Wo die Vorgaben etwas offenlassen, schlägt der Entwurf das Folgende vor. Was Luca entscheiden soll,
steht knapp in Abschnitt 15.

| Nr. | Entscheid                                                                                                                                                                                                             | Grund                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | **Datenbank und API-Pfade heissen weiter `shops`/`shop_id`; Verträge (zod, DTO) und Oberfläche sagen «place»/«Ort».** Neue Spalten und Tabellen: `task_places`, `events.place_id` (Spalten zeigen auf `shops`).       | Umbenennen der Tabelle träfe Migrationen, Fremdschlüssel, Papierkorb (`SHOP`), Echtzeit, Aktivität und Tests auf einen Schlag, ohne Nutzen für dich. Die Regel steht als Kommentar in `shop.entity.ts`, damit das Nebeneinander nicht wächst.                                                                                                                                                                                             |
| E2  | **Die Spalte `shops.kind` (STORE/ONLINE) gibt es schon** und wird die Art «vor Ort/online». Neu kommen nur `address` und `website_url`.                                                                               | Die Migration `1788580000000-Procurement` hat die Art bereits angelegt; Online-Läden zeigen heute nur ein anderes Symbol.                                                                                                                                                                                                                                                                                                                 |
| E3  | **`tasks.shop_id` bleibt als Gang-Ort; mögliche Orte kommen in eine neue Tabelle `task_places`.** Gang = `shop_id` gesetzt.                                                                                           | Heute ist jede Aufgabe mit `shop_id` ein Gang (`errand-task.service.ts` `findTrip`, Gang-Datum der Einkaufsliste in `procurement-read.service.ts`). Ginge `shop_id` in `task_places` auf, würde jede Aufgabe mit einem Ort ein Gang, und ein zweiter Ort löste einen Gang still auf. So bleiben die Gang-Abfragen, `shop-plan.service.ts`, `task-series.service.ts` (`usableShopId`) und alte Geräte, die `shopId` schicken, unverändert. |
| E4  | **Termine: Ort aus der Liste oder freier Text, in einem Feld.** Neue Spalte `events.place_id` als reine Verknüpfung; `location` enthält **immer** den angezeigten Text, bei einem Listenort dessen Namen.             | Viele Termine sind einmalig («bei Anna», «Praxis Dr. Meier»); sie in die Ortsliste zu zwingen, füllte sie mit Einweg-Einträgen. Weil `location` immer gefüllt ist, bleiben alle Anzeigen (Agenda, Woche, Terminliste, Diktat-Karten, Vorlagen), die Suche (`search_tsv`) und der Diktat-Abgleich unverändert.                                                                                                                             |
| E5  | **Priorität: Spalte bleibt vorerst**, wird nicht mehr gelesen noch geschrieben; Entfernen im Aufräumpaket A1. **Einmalig** werden bestehende Prioritäten in die Reihenfolge übertragen.                               | Ein Rückweg bleibt offen, und alte Aktivitätseinträge («Priorität: Hoch → Keine») bleiben lesbar. Die Übertragung verliert nichts: `sortAfterTaskId` nutzt heute kein Frontend, «Manuell» zeigt also nur die Erstellreihenfolge; eine von dir gesetzte Reihenfolge, die überschrieben würde, gibt es nicht. Die alten Werte werden trotzdem gesichert (11).                                                                               |
| E6  | **Eine Reihenfolge je Mandant** (oberste Ebene), Unteraufgaben je Elternaufgabe. Keine eigene Reihenfolge je Ansicht oder Tag.                                                                                        | So bedeutet «oben» überall dasselbe; Liste, Board und «Ich bin bei …» widersprechen sich nicht. Das Datenmodell (`sort_order` je Geschwistergruppe) ist schon so gebaut.                                                                                                                                                                                                                                                                  |
| E7  | **«Eigene Reihenfolge» ist Standard** in Liste und Board.                                                                                                                                                             | Ohne Priorität ist die Reihenfolge die einzige Aussage über Wichtigkeit; nach Frist sortiert sähe man sie nie.                                                                                                                                                                                                                                                                                                                            |
| E8  | **Ignoriert-Marken als Spalte je Eintrag** (`not_needed text[]`), nicht als eigene Tabelle. Wer den Wert setzt, löscht die Marke dieser Angabe.                                                                       | Die Zählung wird eine einfache Bedingung je Tabelle; Löschen und Wiederherstellen nehmen die Marken von selbst mit. Ohne Löschen stünde im Formular gleichzeitig «Frist 18.12.» und «Nicht nötig: Frist».                                                                                                                                                                                                                                 |
| E9  | **Überspringen wird nur auf dem Gerät gemerkt** (für die Reihenfolge im nächsten Durchgang), nicht auf dem Server.                                                                                                    | Überspringen ändert am Eintrag nichts; auf einem anderen Gerät kommt die Frage einfach wieder.                                                                                                                                                                                                                                                                                                                                            |
| E10 | **Die Zahl rechnet der Server.**                                                                                                                                                                                      | Sie muss auf allen Geräten gleich sein und auch Einträge zählen, die gerade nicht geladen sind.                                                                                                                                                                                                                                                                                                                                           |
| E11 | **Online-Orte sind nie Abholort.** Die Auswahl für Abhol- und Abgabeorte zeigt nur Vor-Ort-Orte; als Händler gehen beide. Wechsel der Art auf online warnt (2.1).                                                     | Abholen heisst hingehen. Kein Datenbank-Zwang, weil die Art später änderbar ist.                                                                                                                                                                                                                                                                                                                                                          |
| E12 | **Ein Ort im Papierkorb zählt weiter als «Ort vorhanden»** (bei Aufgaben, Besorgungen, Terminen) und erscheint grau.                                                                                                  | Sonst stiege die Vervollständigen-Zahl, nur weil ein Ort versehentlich im Papierkorb liegt; nach dem Wiederherstellen ist alles wieder da.                                                                                                                                                                                                                                                                                                |
| E13 | **Antworten bei Serien gelten für die Serie.** Bei Aufgaben mit `seriesId` schreibt ein PATCH von Dauer, Orten und Ignoriert-Marken auch in den Prototyp (wie heute schon `shopId`). Termine: Wirkungsbereich «alle». | Die nächste Aufgabe einer Serie entsteht aus dem Prototyp (`task-series.service.ts`); sonst fragte jedes Vorkommen wieder.                                                                                                                                                                                                                                                                                                                |
| E14 | **Wieder geöffnete Aufgabe: alter Platz. Reihenfolge per Diktat («ganz nach oben»): später. Orte verwalten: in Einstellungen und aus Besorgen.**                                                                      | Wenig strittig; aus der Liste der offenen Entscheide hierher verschoben.                                                                                                                                                                                                                                                                                                                                                                  |

---

## 5. Datenmodell

Alle neuen Spalten und Tabellen folgen den Regeln des Bestands: `workspace_id` mit
zusammengesetzten Fremdschlüsseln `(id, workspace_id)`, Papierkorb über `deleted_at`, DATE-Spalten
über den Typparser 1082. Eine Migration je Paket (Namen vorläufig).

### 5.1 Orte (`shops`), Migration `…-Places`

- NEU `address text NULL` (CHECK Länge ≤ 300).
- NEU `website_url text NULL` (CHECK `^https?://`, Länge ≤ 2000, wie `procurement_item_shops.url`).
- `kind` bleibt (`STORE` = vor Ort, `ONLINE` = online).
- Datenübernahme: `UPDATE shops SET kind = 'ONLINE' WHERE regexp_replace(lower(name), '[^a-z]',
'', 'g') LIKE 'prepmymeal%' AND deleted_at IS NULL;` (trifft auch «PrepMyMeal.ch» oder «Prep My
  Meal»). Die Zahl der Treffer kommt ins Protokoll; bei 0 zeigt «Orte» in den Einstellungen einmal
  den Hinweis «Online-Orte bitte selbst markieren». Kein Raten der Website aus Artikel-Links.
- `ux_shops_name` (eindeutiger Name je Mandant) bleibt; damit gilt er auch für Orte.

### 5.2 Mögliche Orte einer Aufgabe, Migration `…-TaskPlaces`

NEU `task_places`:

- `task_id uuid`, `shop_id uuid`, `workspace_id uuid`, `created_at`; PK `(task_id, shop_id)`; FKs
  `(task_id, workspace_id) → tasks ON DELETE CASCADE`, `(shop_id, workspace_id) → shops ON DELETE
CASCADE`; Index `(workspace_id, shop_id)`.
- Höchstens 10 Orte je Aufgabe (Prüfung im Dienst).
- Ein Ort im Papierkorb bleibt im DTO mit `deleted: true` (grau angezeigt, zählt als vorhanden,
  E12); erst endgültiges Löschen entfernt die Zeile.
- Anzeige-Reihenfolge: Gang-Ort zuerst, dann nach Name.

`tasks.shop_id` (Gang-Ort) bleibt unverändert, **keine** Datenübernahme in `task_places`. Bestehende
Aufgaben mit `shop_id` bleiben Gänge (offener Entscheid 3). Im Formular einer solchen Aufgabe gibt
es «Kein Gang mehr»: verschiebt den Ort nach `task_places` und leert `shop_id`.

Betroffener Code (zusätzlich zu den Gang-Abfragen, die unverändert bleiben):

- Backend: `tasks.service.ts` (Filter `placeId` über `task_places` **oder** `shop_id`,
  `withShopNames` → `withPlaces`, Aktivität mit Listen-Diff statt Einzelwert), `task-mapper.ts`,
  `task-series.service.ts` (Prototyp), `shops.service.ts` (`openTaskCount`, Ladenmodus),
  `procurement-read.service.ts` (Ladenmodus «Aufgaben hier»), `trash.service.ts` (Anzeige beim Ort).
- Frontend: `TaskDialog.vue`, `EntryForm.vue`, `TaskRow.vue`, `TaskCard.vue`,
  `TodayProcurementCard.vue`, `shopBaskets.ts`, `router/table.ts`, `ShopModeView.vue`.

`TaskPrototype` (`shared/src/recurrence/prototype.ts`): `shopId?` bleibt (Gang-Ort einer
Gang-Serie); NEU `placeIds?: string[]`, `notNeeded?: string[]`.

### 5.3 Ort eines Termins, Migration `…-EventPlace`

- NEU `events.place_id uuid NULL`, FK `(place_id, workspace_id) → shops ON DELETE SET NULL
(place_id)` (Spaltenliste wie bei `tasks.shop_id`, nur in der Migration). Kein CHECK.
- `location text` bleibt und enthält immer den angezeigten Text. Mit `place_id` ist das der Name des
  Orts; der Dienst setzt ihn beim Speichern und führt ihn nach, wenn der Ort umbenannt wird (Termine
  **und** Prototypen in `recurrence_series.prototype`, in derselben Transaktion wie das Umbenennen).
- Ort im Papierkorb: `location` bleibt, der Termin hat weiter einen Ort (E12). Endgültiges Löschen:
  Die FK setzt `place_id` auf `NULL`, `location` bleibt als freier Ort. Kein Zurückschreiben nötig.
- `EventPrototype`: NEU `placeId?: string | null`, `notNeeded?: string[]`; `location` wie bisher.
- Datenübernahme: Stimmt `location` bei einem Termin oder Serienprototyp genau (ohne Gross- und
  Kleinschreibung, ohne Leerzeichen am Rand) mit einem Ortsnamen überein, wird `place_id` gesetzt
  und `location` auf die genaue Schreibweise des Orts gebracht. Es entstehen **keine** neuen Orte aus
  Terminen.

### 5.4 Ignoriert-Marken, Migration `…-NotNeeded`

- NEU `not_needed text[] NOT NULL DEFAULT '{}'` an `tasks`, `events` und `procurement_items`.
- CHECK je Tabelle: `tasks`: `not_needed <@ ARRAY['DURATION','DEADLINE','PLACE']`; `events` und
  `procurement_items`: `not_needed <@ ARRAY['PLACE']`.
- Serien: `TaskPrototype` und `EventPrototype` bekommen `notNeeded?: string[]` (in jsonb gilt kein
  CHECK; der Dienst prüft). Gerechnete Vorkommen von Terminen lesen die Marke aus dem Prototyp;
  Ausweichzeilen erben sie beim Anlegen.
- Regel im Dienst (Aufgaben, Termine, Besorgungen): Wird Dauer, Frist oder Ort gesetzt, fällt die
  passende Marke weg. Test je Feld.
- Konstanten in `shared/src/constants.ts`: `COMPLETENESS_FIELDS = ['DURATION','DEADLINE','PLACE']`.

### 5.5 Reihenfolge (`tasks.sort_order`), Migration `…-OwnOrder`

- Die Spalte gibt es (`numeric(20,10)`, Fractional Indexing in `backend/src/common/sort-order.ts`,
  `sortAfterTaskId` im PATCH).
- NEU Index `ix_tasks_order (workspace_id, parent_task_id, sort_order, id) WHERE deleted_at IS
NULL`. Der frühere `ix_tasks_project` ist mit dem Entfernen von `project_id` weggefallen
  (`1788570000000-RemoveProjects.ts`).
- **Einmalige Neuverteilung** der obersten Ebene je Mandant: offene Aufgaben zuerst, geordnet nach
  Priorität (dringend, hoch, mittel, niedrig, keine), dann Frist (leer zuletzt), dann Erstellung;
  erledigte und abgebrochene dahinter. Abstände 1000. Unteraufgaben behalten ihre Reihenfolge.
  Als rohes SQL: ohne `updated_at`, ohne Aktivität, ohne Regel-Signale. Die alten Werte werden
  vorher in `_backup_task_order (task_id, sort_order, priority)` gesichert.
- `priority` bleibt mit CHECK und Vorgabe `NONE`; nichts schreibt mehr etwas anderes.

### 5.6 Was sich nicht ändert

`procurement_item_shops` (Position, Preis, Link, Gangreihenfolge), `shipments.shop_id` und
`pickup_shop_id`, `tasks.shop_id` als Gang-Ort, Zeitblöcke, Erinnerungen, Kapazität.

---

## 6. API

### 6.1 Orte (`/api/v1/procurement/shops`, Pfad bleibt)

- `shopSchema` (Vertrag neu auch als `placeSchema` exportiert) + `address`, `websiteUrl`,
  `openTaskCount` (offene Aufgaben mit diesem Ort als möglichem Ort oder Gang-Ort).
- `createShopSchema`/`updateShopSchema` + `address`, `websiteUrl`.
- `GET …/shops/:id/mode` (Ladenmodus): + `tasks: TaskDto[]` (offen, oberste Ebene und
  Unteraufgaben, mit diesem Ort, ohne den aktuellen Gang; in eigener Reihenfolge). Für einen
  Online-Ort antwortet der Endpunkt weiter (alte Lesezeichen), die Oberfläche verlinkt ihn aber
  nicht mehr.
- `todaySchema.procurement.shopCards`: nur Vor-Ort-Orte; NEU `onlineCards[]` (Ort, Website, offene
  Artikel) für die Gruppe «Online bestellen».

### 6.2 Aufgaben (`/api/v1/tasks`)

- `taskSchema`: `priority` **entfällt**; NEU `places: {id, name, kind, deleted}[]` (mögliche
  Orte); `shopId`/`shopName` bleiben für den Gang-Ort; NEU `missing: ('DURATION'|'DEADLINE'|
'PLACE')[]`, `notNeeded: …[]`.
- `createTaskSchema`/`updateTaskSchema`: `priority` wird eine Freigabe lang angenommen und **still
  verworfen** (nur noch für Altgeräte vor dem Neuladen und gespeicherte Diktat-Ergebnisse; das
  aktuelle Diktat schickt sie ab R1a nicht mehr), danach entfernt. NEU `placeIds: string[]`
  (ersetzt die Liste ganz), `notNeeded: …[]`. `shopId` behält seine Bedeutung (Gang-Ort); ein
  altes Gerät kann damit keine möglichen Orte löschen.
- Bei Aufgaben mit `seriesId` schreibt der PATCH von `estimatedDurationMinutes`, `placeIds`,
  `notNeeded` und `dueOffsetDays` auch in den Prototyp (E13), wie heute `shopId`
  (`tasks.service.ts`).
- `placeIds` und `notNeeded` stehen wie `shopId` **nicht** in `taskWritableFields`
  (Regelaktionen); Vorlagen bekommen sie gezielt (siehe 8).
- Umsortieren: bestehendes `sortAfterTaskId` im PATCH (`null` = ganz nach oben). NEU
  `sortBeforeTaskId` für «ganz nach unten» bzw. «vor diese Aufgabe» in gefilterten Ansichten. Der
  Server rechnet immer gegen die **aktuellen** Nachbarn in der Datenbank, nicht gegen den Stand des
  Geräts.
- **Gemeinsamer Helfer** `placeTask(manager, workspaceId, parentId, after|before)` in
  `backend/src/common/sort-order.ts`, genutzt von Anlegen, Umsortieren, Board-Verschieben und
  Serien-Folgeaufgabe:
  - nimmt zuerst `pg_advisory_xact_lock(hash(workspace_id, parent_task_id))`, damit zwei Geräte
    nicht denselben Wert bekommen;
  - liest nur die zwei Nachbarn (`LIMIT 1` je Richtung, über `ix_tasks_order`), nicht die ganze
    Gruppe;
  - wirft `orderBetween` `SortOrderExhaustedError` (heute ein 500), verteilt er die
    Geschwistergruppe in derselben Transaktion neu (rohes SQL, Abstände 1000, ohne `updated_at`,
    ohne Aktivität und Signale, eine einzige TASK-Echtzeitmeldung) und rechnet nochmals.
- Überall `ORDER BY sort_order, id`: im Backend und in der optimistischen Sortierung im Frontend.
  Ein Gleichstand ist damit eindeutig geordnet.
- `taskFilterSchema`: `priorities` entfällt; `sort` wird `['manual','dueDate','title','createdAt',
'updatedAt']`, `priority` wird als `manual` gelesen (alte Adressen). NEU `placeId` (findet
  mögliche Orte und Gang-Ort; `shopId` bleibt eine Freigabe lang als alter Name).
- Neue Aufgaben: hängen wie heute ans Ende (über den Helfer). Folgeaufgabe einer Serie
  (`task-series.service.ts`, heute `MAX + 1000` über alle Aufgaben, auch Unteraufgaben und
  gelöschte): NEU übernimmt sie den Wert der erledigten Vorgängerin, und die Vorgängerin bekommt
  einen Platz am Ende ihrer Gruppe. Das halbiert keine Lücke und braucht keine Neuverteilung.

### 6.3 Termine (`/api/v1/events`)

- `eventSchema` + `placeId`, `placeDeleted`; `location` bleibt (immer der angezeigte Text). +
  `missing`, `notNeeded`.
- `create`/`update`: mit `placeId` setzt der Server `location` auf den Ortsnamen (ein mitgeschicktes
  `location` wird überschrieben); `location` allein = freier Ort, `place_id` wird geleert. +
  `notNeeded`. Serien: wie die übrigen Felder über den gewählten Wirkungsbereich.
- Umbenennen eines Orts führt `location` aller verknüpften Termine und Prototypen nach (5.3).

### 6.4 Besorgungen

- `procurementItemSchema` + `missing`, `notNeeded`; `create`/`update` + `notNeeded`.

### 6.5 Vervollständigen (neu, `/api/v1/completeness`)

- `GET /completeness/summary` → `{ count, tasks, events, items }` (Einträge, nicht Angaben). Drei
  Zählabfragen mit Joins (Status-Kategorie, `task_places`, Sendungszustand, Serienende). Ein
  Teilindex hilft nur bei den festen Bedingungen (`deleted_at IS NULL`); für einen Mandanten mit
  wenigen tausend Zeilen ist das schnell genug. Gemessen wird im Test mit 5'000 Aufgaben.
- `GET /completeness/queue?limit=50&exclude=…` → Liste `{ entityType, id, title, kind, missing[],
context }` in der Durchgangsreihenfolge (2.3). `exclude` sind die auf dem Gerät übersprungenen
  Schlüssel; sie kommen am Ende der Liste, nicht innerhalb der ersten 50. Für Terminserien und
  Aufgabenserien ein Eintrag je Serie (`seriesId`), nicht je Vorkommen.
- Antworten gehen über die **bestehenden** PATCH-Endpunkte (Aufgabe, Termin mit Wirkungsbereich
  «alle», Artikel); «Ignorieren» ist ein PATCH mit `notNeeded`. Kein eigener Schreibweg, damit
  Regeln, Aktivität, Echtzeit und Rückgängig wie gewohnt wirken.
- Neu laden der Zahl (gedrosselt, 2 s): bei Echtzeitmeldungen `TASK`, `EVENT`, `PROCUREMENT_ITEM`,
  `SHOP` und `SHIPMENT`; beim Zurückkehren ins Fenster; alle 15 Minuten und kurz nach Mitternacht
  (zeitabhängige Wechsel wie «Termin ist vorbei» lösen keine Meldung aus).

### 6.6 Was als fehlend zählt (eine reine Funktion in `shared/src/completeness/`)

`missingFields(entry, now)` rechnet die Regel für das DTO im Frontend (Formularzeile) und dient im
Backend als Vorlage für die SQL-Bedingung; ein Vergleichstest prüft beide auf denselben Fällen,
**ausdrücklich auch mit Serien, Ausweichzeilen und Orten im Papierkorb**.

- **Aufgabe** (Status nicht DONE/CANCELLED, nicht gelöscht, **nur oberste Ebene**):
  - DURATION wenn `estimatedDurationMinutes` leer;
  - DEADLINE wenn `latestEndAt` leer (bei Serienaufgaben: wenn der Prototyp kein `dueOffsetDays`
    hat);
  - PLACE wenn weder Gang-Ort noch mögliche Orte (Orte im Papierkorb zählen als vorhanden);
  - jeweils ausser in `not_needed`. Eine Serie zählt einmal (über ihr offenes Vorkommen).
- **Termin** (nicht gelöscht, Ende in der Zukunft, `busy = true`, nicht ganztägig, kein
  Lieferfenster einer Sendung): PLACE wenn `location` leer. Serien einmal über den Prototyp, nur
  solange `recurrence_series.ends_at IS NULL OR ends_at > now()`. Ausweichzeilen zählen nicht
  einzeln; sie erben den Ort ihrer Serie oder haben einen eigenen.
- **Besorgung** (Zustand OPEN, also nicht besorgt, nicht unterwegs, nicht im Papierkorb): PLACE wenn
  keine Orte.

Hinweis zu Terminen: `busy = false` («Belegt keine Zeit») setzt man von Hand nur bewusst; ein von
Hand erfasster «Geburtstag Nina» ist ganztägig, aber `busy = true`. Deshalb nimmt die Regel
**ganztägige** Termine aus (offener Entscheid 7); sonst wären Geburtstage Lärm.

---

## 7. Oberfläche je Bereich und Gerät

### 7.1 Aufgaben-Formular (`TaskDialog.vue`, `EntryForm.vue` in «Neu erfassen»)

- Feld «Priorität» weg. An seine Stelle tritt **«Orte»**: Marken der gewählten Orte mit ×, daneben
  «+ Ort» (Auswahl mit Suche, zuletzt benutzte zuerst, «+ Neuer Ort» mit Name und Art). Das
  bisherige Feld «Laden» unten im Dialog entfällt.
- Bei einem Gang steht stattdessen fest «Gang zu Coop» (ohne ×), daneben klein «Kein Gang mehr»
  (5.2). Weitere mögliche Orte sind bei einem Gang gesperrt.
- Unten, über «Beschreibung», die graue Zeile «Fehlt noch: Dauer · Frist» (nur bei bestehenden
  Aufgaben) bzw. «Nicht nötig: Ort ×».
- Handy: dieselben Felder untereinander; die Ortsauswahl als eigene Seite (Vollbild) mit grossen
  Zeilen.

### 7.2 Liste (`ListView.vue`, `TaskRow.vue`, `TaskFilterBar.vue`)

- Sortierung: «Eigene Reihenfolge» (Standard, `?sort=manual` fällt aus der Adresse), «Nach Frist»,
  «Nach Titel», «Nach Erstellung». «Nach Priorität» und «Manuell» entfallen.
- Zeile: Prioritätsmarke weg; neu ein kleines Ortssymbol mit dem ersten Ortsnamen («Waschstrasse
  Hinwil +1»), auf dem Handy nur das Symbol. Online-Orte mit Weltkugel; ein Tipp darauf öffnet die
  Website.
- Computer: Griff links beim Darüberfahren; Ziehen mit Zeigerereignissen über eine neue
  Listenvariante von `useCardDrag` (Ziel ist eine Lücke zwischen Zeilen statt einer Spalte); eine
  Linie zeigt die Einfügestelle. Alt + ↑/↓ auf der fokussierten Zeile.
- Handy: Gedrückthalten 250 ms (wie `HOLD_MS` im Board) hebt die Zeile an; ein kurzes Rütteln
  (Vibration, wo verfügbar) bestätigt. Am oberen und unteren Rand scrollt die Liste mit. Menü ⋯ mit
  «Ganz nach oben / Eins hoch / Eins runter / Ganz nach unten»; «Eins hoch» meint die sichtbare
  Nachbarin.
- Nach Schlagwort gruppiert (nur wenn Tags eingeschaltet sind): Ziehen nur innerhalb einer Gruppe.
- Das Verschieben wirkt sofort (optimistisch) und geht dann an den Server; scheitert es, springt die
  Zeile zurück mit «Das Verschieben hat nicht geklappt».

### 7.3 Board (`BoardView.vue`, `TaskCard.vue`)

- Karten je Spalte in eigener Reihenfolge; Prioritätsmarke weg.
- Ziehen innerhalb der Spalte ordnet um; in eine andere Spalte ändert Status **und** Platz (ein
  PATCH mit `statusId` und `sortAfterTaskId`).

### 7.4 Kalender und «Zu planen» (`PlanningPanel.vue`)

- Prioritätsmarke weg (auch in `calendar.service.ts` und dem Vertrag `shared/src/contracts/
events.ts`, Feld `priority` der Kalenderaufgaben). «Zu planen» bleibt nach Frist geordnet (dort
  geht es ums Wann), bei gleicher Frist in eigener Reihenfolge.

### 7.5 Aktuell (`TodayView.vue`)

- Aufgaben bleiben nach Kalendertag geordnet, innerhalb eines Tages in eigener Reihenfolge.
- Zuoberst höchstens die dezente Zeile «n Einträge unvollständig» (2.3), nie auf dem Computer
  (dort steht die Zahl in der Seitenleiste).

### 7.6 Besorgen (`ShoppingList.vue`, `ShopPicker.vue`, `ShopModeView.vue`, `ShopsDialog.vue`)

- Wörter: «Laden» → «Ort» in allen Texten («Ich bin bei …» bleibt). Die Gruppenköpfe tragen den
  Ortsnamen.
- Gruppe **«Online bestellen»** nach den Vor-Ort-Gruppen: je Online-Ort eine Untergruppe mit Knopf
  «Website» (Link des Artikels an diesem Ort, sonst Website des Orts) und «Bestellt bei …». Nur
  Besorgungen, keine Aufgaben.
- `ShopPicker` («Ich bin bei …»): nur Vor-Ort-Orte; gezählt werden Artikel, Pakete **und
  Aufgaben** («Waschstrasse Hinwil · 1 Aufgabe»); auch Orte, die nur Aufgaben haben.
- Ladenmodus: neuer Abschnitt **«Aufgaben hier»** über den Paketen, mit Haken. Der Haken schliesst
  die Aufgabe ab (wie in der Liste, mit Rückfrage bei offenen Unteraufgaben); ohne Empfang
  gesperrt, wie die Pakete.
- `ShopsDialog` wird «Orte verwalten» mit Art, Adresse, Website, übliche Dauer; Adresse mit «In
  Karten öffnen» (Link `https://maps.apple.com/?q=…` auf Apple-Geräten, sonst Google Maps).
- `ShopSelect` (Händler, Abholort): Abholort und Abgabeort zeigen nur Vor-Ort-Orte (E11).

### 7.7 Termin-Formular (`EventDialog.vue`)

- Feld «Ort» als Kombination: Tippen schlägt Orte aus der Liste vor (Symbol Ort bzw. Weltkugel);
  Wählen setzt `placeId`. Wer weitertippt, ohne zu wählen, hat einen freien Ort. Unter dem Feld bei
  freiem Text klein «Als Ort speichern», das einen Vor-Ort-Ort anlegt und verknüpft.
- «Nicht nötig: Ort ×» bzw. «Fehlt noch: Ort» wie bei Aufgaben.

### 7.8 Vervollständigen (neu)

- Route `/vervollstaendigen` (Handy: eigene Seite mit «‹ Zurück»); Computer und Tablet: Fenster in
  der Mitte, wie «Neu erfassen». Eine Komponente `CompletenessFlow.vue` für beides.
- Kopf: «Vervollständigen · 3 von 7», «Fertig» schliesst. Ist alles erledigt: «Alles vollständig»
  und schliessen.
- Karte: Art und Titel, oben rechts «Eintrag überspringen ›»; darunter, was der Eintrag schon hat
  (Frist, Orte, Datum), dann die Frage und die Antwortknöpfe; unten links «Überspringen», unten
  rechts der Ignorieren-Knopf mit dem Wort der Frage (2.3), weit auseinander. Bei Serien klein
  «Gilt für die ganze Serie».
- Ein Tipp auf den Titel öffnet das volle Formular des Eintrags; nach dem Speichern geht der
  Durchgang weiter.
- Übersprungenes merkt sich das Gerät in `localStorage` (`completeness-skipped`: Schlüssel
  `Art:id:Angabe` bzw. `Art:id:*` für «Eintrag überspringen», mit Zeitpunkt, 30 Tage) und schickt es
  als `exclude` an die Warteschlange.
- Ab Paket V2: Feld «Antwort sagen» (10.3).

### 7.9 Einstellungen

- Neuer Abschnitt **«Orte»** (dieselbe Verwaltung wie 7.6).
- Kein Schalter für Vervollständigen nötig: Wer die Zahl nie will, ignoriert sie; auf dem Handy
  bleibt die Zeile mit × weggetippt bis morgen.

---

## 8. Vorlagen, Regeln und Automatisierung

- **Vorlagen** (`templates.service.ts`, `TemplateSettings.vue`, `useTemplates.ts`): Feld
  «Priorität» weg; `priority` in `withoutDefaults`/`taskToPayload` weg. Neu `placeIds` und
  `notNeeded` für Aufgabenvorlagen («Auto waschen» mit beiden Waschstrassen; «Coiffeur anrufen» mit
  «Nicht nötig: Ort»), `placeId` und `notNeeded` für Terminvorlagen. `TemplateSettings` zeigt «Nicht
  nötig: Ort». Die Nutzlast liegt in `template_items.payload` (nicht in `templates`).
  Datenübernahme:
  `UPDATE template_items SET payload = payload - 'priority' WHERE entity_type = 'TASK' AND payload ?
'priority'` (vorher in die Hilfstabelle gesichert, siehe 11).
- **Regeln** (`shared/src/automation/fields.ts` Feld und `SIGNAL_FIELDS`, `ActionFieldsEditor.vue`,
  `useConditionTree.ts`, `useRuleLabels.ts`): `priority` verschwindet aus Bedingungsfeldern,
  Auslösern und Aktionen. Datenübernahme in der Migration, Fall für Fall:
  - **Aktionen** (`automation_actions.config`): Den Schlüssel `priority` aus den Feldern von
    `UPDATE_FIELDS` und `CREATE_TASK` entfernen. Ist eine `UPDATE_FIELDS`-Aktion danach leer, wird
    sie gelöscht (Positionen nachrücken). Hat eine Regel danach keine Aktion mehr, wird sie
    **ausgeschaltet**.
  - **Bedingungen** (`automation_rules.condition_tree`): Regeln mit
    `jsonb_path_exists(condition_tree, '$.** ? (@.field == "priority")')` werden ausgeschaltet.
  - **Auslöser** (`trigger_config`, «Feld ändert sich» mit `priority`): ebenso ausgeschaltet.
  - Ausgeschaltete Regeln tragen in `last_error` «Priorität gibt es nicht mehr; Regel bitte
    anpassen». Die Migration zählt je Fall und schreibt die Zahlen ins Protokoll.
  - Migrationstest mit je einer Regel pro Fall (Aktion mit Priorität und anderem Feld, Aktion nur
    Priorität, einzige Aktion nur Priorität, Bedingung verschachtelt, Auslöser).
- **Neue Regelfelder:** keine in diesem Entwurf. «Hat Ort», «Ort ist» und «Ort ändert sich» sind
  später möglich, wenn du sie vermisst.
- **Serienprototypen** (`recurrence_series.prototype`): `priority` wird nicht mehr gelesen;
  Datenübernahme `prototype - 'priority'`. `shopId` bleibt (Gang-Ort).
- **Aktivität:** Alte Einträge zu `priority` bleiben lesbar (`PRIORITY_LABELS` bleibt nur dafür in
  `useFormat.ts`). Neu protokolliert: mögliche Orte als Listen-Diff («Orte: + Waschstrasse Wetzikon»)
  und `notNeeded` («Ort: nicht nötig»).

---

## 9. Suche

- Aufgaben werden auch über den Namen ihrer Orte gefunden: `buildFilter` bekommt neben Volltext und
  Teilwort ein `EXISTS` über `task_places` und `shops.name` (Teilwort) sowie den Gang-Ort. Keine
  Änderung an der generierten `search_tsv`, weil sie keine Verknüpfungen enthalten kann.
- Termine: unverändert über `search_tsv`, weil `location` immer den Ortsnamen enthält (E4).
- Orte selbst erscheinen in der Suche als eigener kleiner Abschnitt «Orte» (Treffer führt bei
  Vor-Ort-Orten in den Ladenmodus, bei Online-Orten zur Gruppe «Online bestellen»). Klein, aber
  nötig: sonst findet man einen Ort ohne offenen Artikel nirgends.

---

## 10. Diktat

Grundlage ist der Stand nach `docs/spec-diktat-aendern.md` (Änderungskarten, keine Kurzschrift).
Der laufende Bau macht die Priorität bei Aufgaben zu einem änderbaren Feld (`shared/src/dictation/
change.ts`, `target-snapshot.ts`, `dictation-targets.service.ts`, Karte «Priorität: – → dringend»).
Deshalb wird die Priorität im Diktat **nicht** später, sondern **im selben Paket R1a** entfernt wie
überall sonst. Sonst gäbe es eine Zwischenzeit, in der die Karte eine Prioritätsänderung anbietet,
«Übernehmen» Erfolg meldet und der Server den Wert verwirft. Ausserdem kompilierten `change.ts`,
`convert.ts`, `model-entry.ts` und `contracts/dictation.ts` nicht mehr, sobald `TaskPriority`
wegfällt.

### 10.1 Priorität weg (Teil von R1a)

- Wire-Schema (`dictation-model-schema.ts`): `priority` entfällt (5 Enum-Werte weniger).
- Prompt (`dictation-prompt.ts`): Abschnitt «# Priorität» und alle Beispiele mit `priority` weg.
  «wichtig» und «dringend» sind keine Felder mehr; sie bleiben im Titel nur, wenn sie zum Inhalt
  gehören.
- Ändern-Pfad: `priority` aus `change.ts` (Feldliste, Vergleich, Karte), `target-snapshot.ts`,
  `dictation-targets.service.ts` (Vorher-Wert), Fake-Anthropic und Fixtures.
- Karten (`DictationDraftCard.vue`, `DictationCardEditor.vue`, `dictation-forms.ts`): Marke
  «Priorität» weg.
- Altbestand: Gespeicherte Ergebnisse und Geräte-Entwürfe mit `priority` (bis 24 h bzw. 7 Tage)
  werden beim Lesen ohne das Feld gelesen. Rückgängig-Daten in `dictation_changes.undo` mit
  `priority` werden toleriert: Der Wert wird beim Rückgängig übersprungen.
- Messreihe: Fälle mit Priorität umschreiben (Erwartung ohne Feld). Lauf gegen die API nur mit
  Lucas Ja.

### 10.2 Orte (Paket D1)

- Wire-Schema: `shop` (Text) wird **`places`** (Liste von Texten) bei TASK, PURCHASE und CHANGE
  («neuer Ort»). Die Obergrenze von 5 wirkt nur in der Nachprüfung, weil `maxItems` vor dem Senden
  gestrichen wird. `targetShop` wird `targetPlace`. `location` bleibt für EVENT; bei TASK fällt die
  bisherige Umleitung «Ort: … in die Beschreibung» weg. `merchant`, `pickupPlace` bleiben
  (Sendungen), sie lösen gegen dieselbe Ortsliste auf.
- Grammatik-Grenze: Sie ist **nicht** gegen die API gemessen (`spec-diktat-aendern.md`, Risiko 1).
  Bekannt ist nur, dass rund 5'900 Zeichen und 13 Objekte gescheitert sind. Listen von Zeichenketten
  gibt es schon (`tags`, `unsure`); das spricht für eine kleine Wirkung, beweist sie aber nicht.
  Neu messen (mit Ja).
- Prompt: «Ladenliste» wird **«Ortsliste»**; jeder Name mit Markierung `(online)` für Online-Orte.
  Die Liste wächst mit Orten, die nur Aufgaben haben; sie wird auf die 60 zuletzt benutzten Orte
  begrenzt (nach letzter Verwendung sortiert). Neu für Aufgaben: «Mögliche Orte in places, auch
  mehrere: ‹bei der Waschstrasse Hinwil oder in Wetzikon› = zwei Orte. Ein Ort macht aus einer
  Aufgabe keinen Termin.» Für Termine: «location ist der gesagte Ort. Steht er in der Ortsliste,
  schreib ihn genau so.» Die App verknüpft dann `placeId` (genauer Namensvergleich); ein unbekannter
  Termin-Ort legt **keinen** neuen Ort an.
- Änderungen: «neuer Ort» bei Aufgaben **fügt hinzu** («das kann ich auch in Wetzikon machen»);
  «nicht in Wetzikon» **entfernt** diesen Ort (neues Feld `removePlaces`). Bei Besorgungen setzt
  «neuer Ort» wie heute den Hauptort.
- Ändern-Pfad: Der Aufgaben-Snapshot (`target-snapshot.ts`) bekommt `places` als Vorher-Wert; die
  Rückgängig-Daten bekommen die Orte einer Aufgabe analog zu `shopRows` in
  `dictation-change.service.ts`. Neuprüfung beim Wiederöffnen (`recheck.ts`): «gibt es den Ort noch
  / gibt es den neuen Ort inzwischen».
- Karten: Marke «Ort» bei Aufgaben (mehrere); «neuer Ort» wie heute «neuer Laden». Die Art eines
  neuen Orts ist vor Ort, ausser die KI hat ihn als online erkannt (Hinweis im Prompt: «Website,
  Onlineshop, bestellen bei»), dann online, gelb markiert.
- `DictationCommitService`: legt neue Orte vor den Einträgen an (eine Transaktion je Karte, wie heute
  die Läden), setzt `placeIds` bei Aufgaben, `placeId` und `location` bei Terminen. Diktierte
  Aufgaben werden nie Gänge.
- Altbestand: `shop` in gespeicherten Ergebnissen wird als `places: [shop]` gelesen.
- Reihenfolge («Auto waschen ganz nach oben») versteht das Diktat in diesem Paket **nicht**; die
  Karte bekommt den Hinweis «Reihenfolge bitte in der Liste ändern». Später möglich.
- Messreihe: neue Fälle «Aufgabe mit zwei Orten», «Online-Ort», «Termin an bekanntem Ort», «Termin
  bei Anna (frei)», «Ort hinzufügen», «Ort entfernen». Lauf nur mit Ja.

### 10.3 Antwort per Diktat im Durchgang (Paket V2)

- «Antwort sagen» schickt den Text an den bestehenden Aufteilen-Endpunkt mit dem Zusatz `target:
{entityType, id}` (neu, optional). Der Server baut daraus eine Änderungskarte **für genau diesen
  Eintrag** (keine Kandidatensuche, Kandidat ist fest); der Prompt bekommt eine Zeile «Alles
  Gesagte betrifft den bestehenden Eintrag ‹Auto waschen› (Aufgabe)», aber keine weiteren Daten des
  Eintrags. So gehen weiterhin keine Eintragslisten an Claude.
- Nur Angaben zum festen Eintrag werden übernommen. Erkennt die KI weitere Einträge oder Änderungen
  an anderen, verwirft die App sie und zeigt «Der Rest bitte über Diktat».
- Die Karte erscheint im Durchgang mit «vorher → nachher» und «Übernehmen»; Rückgängig wie bei jeder
  Änderung per Diktat. Zählt zum Tageslimit wie ein Diktat.
- Ohne Empfang: das Feld bleibt mit Text stehen, «Kein Empfang. Später nochmals versuchen.» Kein
  Nachsenden (anders als beim Diktat), weil der Durchgang ohnehin offen sein muss.

---

## 11. Migration bestehender Daten (Übersicht)

| Was                      | Wie                                                                                                                     | Rückweg                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Läden → Orte             | keine Strukturänderung; `address`, `website_url` neu; PrepMyMeal (tolerant) → `ONLINE`, Zahl im Protokoll               | Spalten leer lassen                                                            |
| Gang-Ort `tasks.shop_id` | bleibt unverändert                                                                                                      | —                                                                              |
| Mögliche Orte            | Tabelle `task_places` neu, leer                                                                                         | —                                                                              |
| Termin-Orte              | genauer Namensvergleich → `place_id`, `location` bleibt                                                                 | `place_id` leeren                                                              |
| Priorität → Reihenfolge  | einmalige Neuverteilung der obersten Ebene (5.5), rohes SQL                                                             | `_backup_task_order` (alter `sort_order` und `priority`) bis A1                |
| Vorlagen                 | `template_items.payload - 'priority'`                                                                                   | Sicherung in `_backup_priority_payloads` (Quelle, id, alter jsonb-Wert) bis A1 |
| Serienprototypen         | `prototype - 'priority'`                                                                                                | dieselbe Hilfstabelle                                                          |
| Regeln mit Priorität     | Schlüssel aus Aktionen, leere Aktionen löschen, Regeln ohne Aktion oder mit Bedingung/Auslöser ausschalten + Fehlertext | dieselbe Hilfstabelle (Regel, Aktion, Bedingung, Auslöser)                     |
| Ignoriert-Marken         | Spalten neu, leer                                                                                                       | —                                                                              |

Alle Migrationen werden nur in Testcontainern geprüft (Isolation bewiesen); vor dem Ausliefern auf
dem Produktivserver eine Sicherung (siehe `docs/betrieb.md`).

---

## 12. Auswirkungen auf bestehende Dokumente

Beim Umsetzen nachzuführen (jeweils mit «Hinweis (Datum)» oben, wie bisher):

- `docs/entwurf-beschaffung-sendungen.md`, `docs/spec-besorgen-sendungen.md`: «Laden» heisst jetzt
  «Ort»; Gang-Ort gegenüber möglichen Orten; Online-Gruppe; Ladenmodus mit Aufgaben.
- `docs/entwurf-diktat.md`, `docs/spec-diktat.md`, `docs/spec-diktat-aendern.md`: Priorität weg
  (auch als änderbares Feld), `shop` → `places`, Ort entfernen, Antwort im Durchgang; Feldliste
  «Aufgabe» ohne Priorität, mit Orten.
- `docs/spec-erfassen.md`, `docs/spec-plus-neu.md`: Formular Aufgabe ohne Priorität, mit Orten.
- `docs/spec-terminliste.md`: Ortsanzeige (Name des Orts oder freier Text).
- `README.md` (Funktionsübersicht).

---

## 13. Pakete, Reihenfolge, Aufwand

Alle Pakete beginnen erst nach dem Commit des Baus «Ändern per Diktat». Jedes Paket kann allein
ausgeliefert werden. Die Aufwände rechnen Tests mit ein: `priority` steht heute in 39 Testdateien
(14 API-Specs), dazu `schema.d.ts` neu erzeugen, Fixtures der Messreihe, `entwurf.ts` und
`messreihe.ts`.

| Paket                                              | Inhalt                                                                                                                                                                                                                                                                                             | Aufwand  |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| **R0** Vorarbeit Reihenfolge                       | Index `ix_tasks_order`, Helfer mit Sperre und Neuverteilung, `ORDER BY sort_order, id`, `sortBeforeTaskId`, Serien-Folgeaufgabe auf Platz der Vorgängerin (Test auch mit Unteraufgaben und gelöschten); API-Tests                                                                                  | 1 Tag    |
| **R1a** Priorität weg                              | Migration (Neuverteilung, Vorlagen, Regeln, Prototypen, Sicherungen), Verträge, Kalender-Vertrag und -Abfrage, Filter/Sortierung, Formulare, Zeile/Karte/Panel, **Diktat** (Schema, Prompt, Karten, `change.ts`, `target-snapshot.ts`, Ziele, Fake, Altbestand)                                    | 3.5 Tage |
| **R1b** Ziehen und Menü                            | Ziehen in der Liste (Computer, Handy), Board-Umsortieren, Menü hoch/runter, Alt + ↑/↓; Prüfung auf dem iPhone                                                                                                                                                                                      | 3 Tage   |
| **O1** Orte                                        | Spalten `address`, `website_url`, PrepMyMeal, Einstellungen «Orte», Texte «Ort», Gruppe «Online bestellen», «Ich bin bei …» nur vor Ort, Abholort-Filter, Warnung beim Wechsel auf online                                                                                                          | 3 Tage   |
| **O2** Orte an Aufgaben                            | `task_places`, Verträge, Prototyp, Formular «Orte» und «Kein Gang mehr», Zeile, Ladenmodus «Aufgaben hier», «Ich bin bei …» mit Aufgaben, Filter, Aktivität mit Listen-Diff, Suche                                                                                                                 | 3.5 Tage |
| **O3** Orte an Terminen                            | `place_id`, `location` nachführen (auch Prototypen), Kombi-Feld, Serien, Datenübernahme, Vorlagen                                                                                                                                                                                                  | 2 Tage   |
| **V1** Vervollständigen                            | `not_needed` mit Löschregel, `missingFields` (shared) mit Vergleichstest, `summary`/`queue` mit `exclude`, Serien-Rückschreiben in den Prototyp, Seitenleiste/Mehr/Aktuell-Zeile, Durchgang mit schnellen Antworten und «Eintrag überspringen», Formularzeilen, Vorlagen mit `notNeeded`, Neuladen | 5.5 Tage |
| **D1** Diktat Orte                                 | `places`/`removePlaces`, Prompt, Ortsliste begrenzt, Karten, Snapshot und Rückgängig der Orte, Commit, Neuprüfung, Altbestand, Messreihe (Lauf nur mit Ja)                                                                                                                                         | 3.5 Tage |
| **V2** Antwort sagen                               | `target` im Aufteilen-Endpunkt, Prompt-Zeile, Verwerfen des Rests, Karte im Durchgang                                                                                                                                                                                                              | 2.5 Tage |
| **A1** Aufräumen (frühestens eine Freigabe später) | Prüfliste per `grep -r priority` (auch Rückgängig-Daten und Fixtures), `tasks.priority`, Hilfstabellen, Alt-Felder im Vertrag entfernen                                                                                                                                                            | 1 Tag    |

Summe etwa **28 Tage** (erste Fassung: 17.5; zu optimistisch). Reihenfolge: R0 → R1a → R1b → O1 →
O2 → O3 → V1 → D1 → V2 → A1. V1 setzt O2 und O3 voraus (sonst fehlt der Ort, nach dem gefragt
wird); V2 setzt D1 voraus. R1b und O1 sind voneinander unabhängig.

---

## 14. Risiken

1. **Laufender Diktat-Bau.** Er ändert auch Aufgaben-, Termin-, Besorgen- und Papierkorb-Dienste und
   viele Formulare. Deshalb beginnt **kein** Paket vor seinem Commit; danach ist R1a konfliktfrei.
2. **Ziehen auf dem iPhone (PWA).** Gedrückthalten löst in Safari gern Textauswahl oder das
   Kontextmenü aus. `useCardDrag` löst das für das Board (`touch-action: none`, Haltezeit); in einer
   langen, scrollenden Liste ist es heikler (Scrollen gegen Ziehen). Deshalb das Menü
   «hoch/runter» als sicherer Weg; im Browser auf dem Gerät prüfen.
3. **Gefilterte Ansichten:** «hinter die sichtbare Vorgängerin» kann eine Aufgabe zwischen
   ausgeblendete schieben. Gewollt und einfach erklärbar, kann aber überraschen.
4. **Erschöpfte Lücken** sind heute ein 500. Sie entstehen durch wiederholtes Einfügen in dieselbe
   Lücke (etwa abwechselndes «Eins hoch / Eins runter» desselben Paars), realistisch nach etwa
   30 Mal; «Ganz nach oben» allein erschöpft nie. Dazu können zwei Geräte gleichzeitig denselben
   Wert bekommen. R0 behebt beides (Neuverteilung, Sperre, Zweitschlüssel) vor allem anderen.
5. **Regeln mit Priorität** werden angepasst oder ausgeschaltet. Bei dir vermutlich wenige; die
   Migration nennt die Zahlen, und die Sicherung bleibt bis A1.
6. **Gänge:** Bestehende Aufgaben, bei denen du von Hand einen Laden gesetzt hast, bleiben Gänge
   (Pakete hängen sich an). Wer das nicht will, tippt «Kein Gang mehr». Tests für beide Richtungen.
7. **Lärm der Anzeige.** Viele bestehende Aufgaben haben weder Dauer noch Frist noch Ort; am ersten
   Tag kann die Zahl hoch sein (geschätzt: fast alle offenen Aufgaben). Abhilfe: Ignorieren und
   «Eintrag überspringen» gehen schnell, und die Zahl ist grau und ruhig.
8. **Kosten der Zählung.** Die Bedingungen brauchen Joins und Zeitvergleiche; zeitabhängige Wechsel
   sieht die Zahl erst beim nächsten Neuladen (Fokus, 15 Minuten). Für einen Mandanten unkritisch,
   im Test gemessen.
9. **Grammatik-Grenze des Diktats:** ungemessen; `places` als Liste ist neu; erst ein Aufruf beweist
   es (mit Ja).
10. **Altgeräte:** Ein Frontend vor dem Neuladen schickt `priority` und `shopId`; der Server nimmt
    beides an (`priority` verwerfen, `shopId` wie bisher als Gang-Ort). Der Hinweis «Neue Version
    verfügbar» deckt den Rest.

---

## 15. Offene Entscheide (für Luca)

Je eine Frage mit Empfehlung. Ohne Antwort gilt die Empfehlung.

1. **Termin-Ort: Liste, Freitext oder beides?** — Empfehlung: **beides in einem Feld** (Vorschläge
   aus der Liste, sonst freier Text; «Als Ort speichern» auf Wunsch).
2. **Priorität im Diktat:** (a) gleichzeitig mit allem anderen entfernen, dafür erst nach dem
   Diktat-Ändern-Bau beginnen; (b) im Diktat bis später stehen lassen (Karte zeigt Änderungen, die
   nicht wirken). — Empfehlung: **(a)**.
3. **Wird eine Aufgabe mit einem Ort zum Einkaufsgang, an den sich Pakete hängen?** (a) Nein, nur
   Gänge aus «Einkauf planen»/Wocheneinkauf; bestehende Aufgaben mit Laden bleiben Gänge, lösbar per
   «Kein Gang mehr»; (b) bestehende Aufgaben mit Laden werden alle zu möglichen Orten (auch echte
   Gänge verlieren das Anhängen). — Empfehlung: **(a)**.
4. **Antworten bei Serienaufgaben:** (a) gelten für die ganze Serie; (b) nur für dieses Vorkommen
   (die nächste fragt wieder). Frist einer Serie als «x Tage nach Beginn». — Empfehlung: **(a)**.
5. **Bisherige Prioritäten in die Reihenfolge übertragen?** (a) ja, einmalig (dringend und hoch nach
   oben); (b) nein, Reihenfolge der Erstellung. — Empfehlung: **(a)**; es geht nichts verloren.
6. **«Eigene Reihenfolge» als Standard in Liste und Board?** — Empfehlung: **ja**.
7. **Welche Termine zählen beim fehlenden Ort?** Nicht: vergangene, «Belegt keine Zeit»,
   Lieferfenster; Serien einmal und nur mit künftigem Vorkommen. Dazu: **ganztägige ausnehmen?**
   (a) ja (Geburtstage wären sonst Lärm); (b) nein (Ferien mit Ort). — Empfehlung: **(a)**.
8. **Beschriftung fürs Ignorieren:** (a) je Frage eigenes Wort («Dauer egal», «Keine Frist», «Kein
   bestimmter Ort»), darunter «nicht mehr fragen»; (b) überall «Braucht es nicht». — Empfehlung:
   **(a)**.
9. **Zählt die Anzeige ab dem ersten Tag alle bestehenden Einträge?** (a) ja, grau und ruhig; (b)
   nur ab Einführung angelegte oder geänderte. — Empfehlung: **(a)**; (b) widerspräche «alles
   vollständig halten».
10. **Reihenfolge im Durchgang bei Aufgaben:** (a) zuerst die der letzten 7 Tage, dann deine
    Reihenfolge; (b) streng deine Reihenfolge (die neuesten kämen zuletzt). — Empfehlung: **(a)**.
11. **Antwort per Diktat im Durchgang** (zählt zum Tageslimit): (a) ja, als eigenes Paket nach dem
    Diktat-Umbau; (b) weglassen, nur Knöpfe. — Empfehlung: **(a)**.
12. **Ort per Diktat-Änderung bei Aufgaben:** (a) «auch in Wetzikon» fügt hinzu, «nicht in Wetzikon»
    entfernt; (b) jeder genannte Ort ersetzt die Liste. — Empfehlung: **(a)** (Besorgung: Hauptort
    ersetzen wie heute).
13. **Unteraufgaben in «Vervollständigen»?** — Empfehlung: **nein**, nur oberste Aufgaben zählen.
14. **Reihenfolge bei mehreren Personen im Mandanten:** (a) eine gemeinsame; (b) je Person eine
    eigene (deutlich mehr Aufwand). — Empfehlung: **(a)**, solange du allein bist.

## 16. Festgelegt (14.12.2026)

Luca hat die offenen Entscheide abgegeben: «Bei den offenen Entscheidungen kannst du das nehmen, was am sinnvollsten erscheint, ausser etwas ist doch eher unklar, dann stelle eine Rückfrage.» Festgelegt ist daher jeweils die Empfehlung aus Abschnitt 15:

1. Ort bei Terminen: Liste und freier Text in einem Feld.
2. Priorität verschwindet auch im Diktat, im selben Paket; alles beginnt erst nach dem Commit von «Ändern per Diktat».
3. Eine Aufgabe mit Ort wird kein Einkaufsgang; bestehende Gänge bleiben Gänge («Kein Gang mehr» löst sie).
4. Antworten bei Serienaufgaben gelten für die ganze Serie (Frist als «x Tage nach Beginn»).
5. Bestehende Prioritäten werden einmalig in die Reihenfolge übertragen.
6. «Eigene Reihenfolge» ist Standard.
7. Ganztägige Termine zählen beim fehlenden Ort nicht.
8. Je Frage eigene Wörter fürs Ignorieren, darunter «nicht mehr fragen».
9. Die Anzeige zählt ab dem ersten Tag alle bestehenden Einträge.
10. Durchgang: zuerst Einträge der letzten 7 Tage, dann die eigene Reihenfolge.
11. «Antwort sagen» kommt als eigenes Paket (V2) und zählt zum Tageslimit.
12. Ort per Diktat bei Aufgaben: hinzufügen bzw. entfernen.
13. Unteraufgaben zählen in «Vervollständigen» nicht.
14. Eine gemeinsame Reihenfolge je Mandant.
