# Besorgen & Sendungen — Entwurf

> **Hinweis (22.12.2026, `docs/spec-besorgen-sendungen.md`, Hinweis oben):** Sendungen sind ein
> eigener Bereich (`/sendungen`), Besorgen ist nur noch die Einkaufsliste. Die Verknüpfung Artikel ↔
> Sendung ist freiwillig: «Bestellt bei …» markiert ohne Sendung als **bestellt** (eigener Zustand,
> `docs/spec-besorgen-sendungen.md`, zweiter Hinweis vom 22.12.2026 oben) und bietet «Paket als
> Sendung verfolgen» nur an; das Folgende über «Bestellt bei Digitec» gilt nur mit diesem Haken.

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

## Besorgen & Sendungen: im Planer eingeplant, kein eigenes Modul

**Die Idee.** Die Einkaufsliste bleibt so, wie sie entworfen war. Neu ist nur ein Begriff, die **Sendung**. Eingeplant wird alles mit dem, was der Planer schon kann. Dafür gilt eine Regel:

- **Wenn du selbst etwas tun musst, ist es eine Aufgabe.** Beispiele: zum Coop gehen, Paket abholen, Retoure auf die Post bringen.
- **Wenn du zu einer festen Zeit zu Hause sein musst, ist es ein Termin.** Beispiel: das Lieferfenster für das Sofa.
- **Was du nur wissen musst, erscheint als Hinweis** in Heute, im Kalender und im Briefing. Beispiel: «Paket kommt heute».

**Die Begriffe**

- **Artikel:** etwas, das du brauchst («Milch 2l»), auf einen oder mehrere Läden verteilt.
- **Laden:** Coop, Digitec, Pfister, aber auch «Post Bahnhof» oder ein Paketautomat als Abholort.
- **Sendung:** etwas, das zu dir kommt oder von dir weggeht. Eine Sendung kann Artikel enthalten, muss aber nicht (zum Beispiel ein Paket von Mami).
- **Einkauf:** eine ganz normale Aufgabe, die zu einem Laden gehört.

**So sieht es aus.** Auf dem Desktop ist «Besorgen» ein eigener Bereich mit den Reitern _Liste_ (nach Laden geordnet) und _Sendungen_ (abholbereit, erwartet, zurückschicken, erledigt). Auf dem Handy zeigt Heute eine Karte «Coop · 7 Artikel · 1 Paket». Ein Tipp darauf öffnet den Ladenmodus mit grossen Zeilen. Oben stehen die Pakete, die du dort abholen musst, unten ist der Knopf «Einkauf abschliessen». Die Schnellerfassung schaltet zwischen Aufgabe, Besorgen und Sendung um.

**Beispiele**

- **Wocheneinkauf:** Du drückst einmal «Einkauf einplanen» bei Coop und wählst «jeden Do, 17:30». So entsteht eine wiederkehrende Aufgabe. Jede Woche führt sie direkt zur Coop-Liste.
- **Möbelhaus am Samstag:** «Einkauf einplanen → Sa, ohne Uhrzeit» ergibt eine Aufgabe für irgendwann am Samstag. Im Aufgaben-Kalender kannst du sie aus «Zu planen» auf eine Uhrzeit ziehen.
- **Online-Bestellung in zwei Paketen:** Du wählst die Artikel und drückst «Bestellt bei Digitec». Das legt eine Sendung an. Kommt die Bestellung in zwei Teilen, drückst du «Aufteilen» und hakst an, was im zweiten Paket ist. Ein Artikel gilt erst als besorgt, wenn alle seine Pakete angekommen sind. Bei «4 Stühle» kannst du pro Paket die Menge vermerken.
- **Abholschein der Post:** Du trägst «Liegt bereit: Post Bahnhof, bis 12.12.» ein. Die Aufgabe «Paket abholen» ist dabei schon angehakt. Ist für die Post schon ein Gang geplant, hängt sich das Paket an diesen Gang, statt eine zweite Aufgabe zu erzeugen. Hakst du die Aufgabe ab, gilt das Paket als abgeholt. Das lässt sich rückgängig machen.
- **Möbellieferung Di 8–12:** «Lieferfenster eintragen» legt einen Termin an. Ist das Fenster erst angekündigt, ist der Termin provisorisch, nach der Bestätigung fest. Verschiebst du den Termin, verschiebt sich das Fenster mit. Ist die Lieferung angekommen, ist der Termin erledigt.
- **Rücksendung:** «Zurückschicken» erfasst die Frist. Mit «Ersatz nötig» kommt der Artikel danach wieder auf die Liste.

**Weitere Folgen**

- Der Kalender zeigt in der Ganztageszeile kleine Marken für erwartete Pakete und für Fristen.
- Das Briefing bekommt eine einzige Zeile.
- Bleibt eine Lieferung 3 Tage länger aus als erwartet, kommt einmal «Nachfragen?».

**Bewusst weggelassen**

- Sendungsverfolgung bei der Post oder anderen Paketdiensten. Es gibt nur ein Feld für die Nummer bzw. einen Link.
- E-Mail-Auslesen.
- Bestellung als eigenes Objekt. Die Bestellnummer genügt.
- Gutschrift verfolgen, Budget.
- Eigene Erinnerungen pro Frist. Wer einen Wecker will, plant eine Aufgabe ein.
- Eigener Einkaufsrhythmus. Dafür gibt es die wiederkehrende Aufgabe.
- Tags und Regeln an Artikeln und Sendungen.
- Mehrere Listen.

**Aufwand:** Die Einkaufsliste braucht etwa 5 Tage, Sendungen und Einplanen etwa 10 Tage, zusammen rund 15 Tage. Das lässt sich in zwei Stufen ausliefern: zuerst die Liste, danach Sendungen und Einplanen.

## Datenmodell (technisch)

Grundsatz: keine neue Planungseinheit. Die Bögen von time_blocks (task_id XOR series_id+series_occurrence_start) und reminders sowie Kapazität und Zeitblöcke bleiben unverändert. Alle neuen Tabellen haben workspace_id mit zusammengesetzten FKs (id, workspace_id) wie bei reminders, dazu created_at, updated_at und deleted_at (Papierkorb).

TABELLEN AUS DER EINKAUFSLISTE (angepasst)

- shops (name, kind STORE|ONLINE, NEU default_minutes int null): die übliche Dauer eines Einkaufs. Post-Filialen und Paketautomaten sind normale STORE-Einträge.
- procurement_items (name, quantity, note, needed_by DATE null, acquired_at null): ordered_at und expected_on ENTFALLEN, «unterwegs» folgt nur aus Sendungen.
- procurement_item_shops: unverändert (position, price_rappen, url, walk_rank).

NEU shipments

- direction IN|OUT
- title (vorbelegt aus Laden + Artikeln)
- shop_id null (Händler)
- order_ref text null (gruppiert Pakete einer Bestellung)
- carrier text null, tracking text null (Nummer oder Link, keine Abfrage)
- expected_on DATE null. Bleibt leer, wenn event_id gesetzt ist; das Datum kommt dann aus dem Termin.
- event_id null UNIQUE → events (Lieferfenster; keine eigenen Fensterspalten)
- pickup_shop_id null → shops (Abhol- bzw. Abgabeort)
- ready_at timestamptz null (liegt zur Abholung bereit)
- pickup_until DATE null (nur IN, CHECK) und return_until DATE null (nur OUT, CHECK): zwei Felder statt eines überladenen deadline_on
- replace_needed bool default false (nur OUT)
- task_id null → tasks (n Sendungen je Aufgabe, ON DELETE SET NULL)
- done_at null (IN: erhalten, OUT: abgegeben)
- note

NEU shipment_items (shipment_id, item_id, quantity_note text null; PK aus beiden Spalten). Die Zuordnung ist n:m; eine Sendung ohne Artikel ist erlaubt.

ÄNDERUNGEN AM BESTAND

- tasks: NEU shop_id null → shops (ON DELETE SET NULL). Das ist die einzige neue Spalte an einer Kerntabelle.
- TaskPrototype (shared/src/recurrence/prototype.ts): NEU shopId: string|null. Pflicht, weil Instanzen von Serien virtuell sind. createTask- und updateTask-Schema sowie TaskDto bekommen shopId.
- Einen Zeitblock oder eine Sendung an eine virtuelle Serieninstanz zu hängen, materialisiert die Instanz zuerst (recurrence-write.service.materialize).
- events: NEU busy bool default true (nur falls Entscheidung «Lieferfenster» = belegt keine Zeit). occupiesTime() in shared/src/events/occupancy.ts prüft dann zusätzlich busy. Überschneidungen werden weiterhin angezeigt. EventPrototype bekommt busy.
- notificationLinkSchema.entityType: ['TASK','EVENT','SHIPMENT'].
- calendarWindowSchema: + shipmentChips[] {id, title, date, kind: EXPECTED|PICKUP_UNTIL|RETURN_UNTIL}, aufgebaut wie dueChipsInWindow.
- todaySchema: + procurement {shopCards[] (shopId, openItems, pickups, taskId|null), hints[] (EXPECTED_TODAY|OVERDUE|PICKUP_DUE|RETURN_DUE|NEEDED_UNPLANNED)}. Was schon über task_id oder event_id erscheint, wird nicht als Hinweis geführt.
- briefingPayloadSchema: + procurement {dueItems, arrivingToday[], pickups[], returnsDue[], overdue}.
- ReminderScanner: genau eine neue Quelle «Sendung überfällig» (IN, nicht erledigt, Datum + 3 Tage, einmalig, Link SHIPMENT).

REINE LOGIK IN /shared (procurement.ts, mit Tests)

- shipmentState(s, eventDate, today): EXPECTED | READY (ready_at) | OVERDUE (Datum + 3) | TO_RETURN | DONE. Abgeleitet, kein gespeichertes Enum.
- itemState(item, shipments): RETURNING > ACQUIRED > READY > ON_THE_WAY > OPEN. ACQUIRED gilt erst, wenn alle IN-Sendungen des Artikels erledigt sind.
- Parser für die Kurzschrift von Artikeln und Sendungen («Paket @digitec do», «abholen @post bis 12.12.», «retour zalando bis 15.12.»).

FOLGEN IM PROCUREMENTSERVICE
Alle Folgen laufen in einer Transaktion, idempotent und mit Herkunft 'system'. Jede zeigt eine Rückgängig-Meldung.

1. «Bestellt»: erzeugt eine IN-Sendung mit den gewählten Artikeln.
2. «Aufteilen»: neue Sendung mit gleicher order_ref, die gewählten Artikel werden verschoben.
3. Sendung erledigt (IN): setzt acquired_at bei allen Artikeln, deren IN-Sendungen nun vollständig sind, und setzt einen verknüpften Termin auf COMPLETED.
4. Termin auf COMPLETED nachgetragen: Sendung erledigt. Ist sie schon erledigt, passiert nichts (No-op).
5. Aufgabe erledigt: die daran hängenden Sendungen werden erledigt. Eine Einkaufsaufgabe hakt Artikel NIE ab, es erscheint nur der Hinweis «n noch offen».
6. «Liegt bereit» mit «Abholen einplanen» (vorangehakt): Die Sendung hängt an eine offene Aufgabe mit shop_id = pickup_shop_id, wenn diese vor der Frist liegt. Sonst entsteht die Aufgabe «Paket abholen (Ort)» mit 15 Min. Dauer. Bei einer so erzeugten Aufgabe zieht der Service latestEndAt einseitig aus pickup_until bzw. return_until nach. Der Aufgabendialog zeigt das Feld dann gesperrt mit «aus Abholfrist».
7. OUT erledigt mit replace_needed: Artikel geht zurück auf OPEN (acquired_at = null).
   Die Einkaufsaufgabe übernimmt needed_by nicht; zu spät geplante Artikel zeigt Heute als NEEDED_UNPLANNED an.

ENDPUNKTE

- /procurement/shipments: CRUD sowie POST :id/split, :id/ready, :id/done, :id/return, :id/delivery-window
- POST /procurement/shops/:id/plan (legt die Einkaufsaufgabe an, mit Wann/Uhrzeit/Wiederholung; mit Uhrzeit auch den Zeitblock)
- Suche, Papierkorb und Realtime bekommen die Typen SHIPMENT und ITEM.

ZUSATZ ZUR ENTSCHEIDUNG «OHNE EMPFANG»
Nur bei der empfohlenen Variante: Warteschlange im Frontend (IndexedDB, try/catch) nur für Haken im Ladenmodus, idempotent über item_id + Zielzustand, wird beim Wiederverbinden nachgesendet.

TESTS
Integrationstests mit bewiesener DB-Isolation. DATE-Spalten (needed_by, expected_on, pickup_until, return_until) über den Typparser 1082 als reine Kalenderdaten behandeln.

## Entscheidungen (Luca, 01.12.2026)

- **Bodenleiste:** „Besorgen" bekommt einen festen Platz in der Bodenleiste; die Suche wird zur Lupe in der Kopfzeile.
- **Ohne Empfang:** Haken im Ladenmodus werden auf dem Gerät gemerkt und nachgesendet.
- **Grundbedarf:** nur von Hand wieder auf die Liste, kein Rhythmus je Artikel.
- **Artikel und Aufgaben:** ein Einkauf ist eine Aufgabe mit Laden (`tasks.shop_id`); Sendungen hängen an Aufgaben bzw. Terminen.
- **Lieferfenster:** Termine bekommen den Schalter „belegt keine Zeit" (`events.busy`).
- **Abholen:** „Liegt bereit" legt die Abhol-Aufgabe vorangehakt an bzw. hängt sich an einen geplanten Gang zum selben Ort.
- **Ausgehende Sendungen:** Richtung OUT gilt für alles, was verschickt wird (Rücksendung, Geschenk). Die Frist heisst allgemein „aufgeben bis" (`send_by`, statt `return_until`); „Ersatz nötig" nur bei Rücksendungen.
- **Reihenfolge:** zuerst der Mandanten-Umbau samt „Aufgaben ohne Termin", dann Stufe A (Einkaufsliste), dann Stufe B (Sendungen und Einplanen).
