# Spezifikation: «+ Neu» – ein Fenster für alles Neue

> **Hinweis (22.12.2026, `docs/spec-erfassen.md`, 20):** «+ Neu» öffnet immer das Diktat; die
> Formulare liegen unter «Manuell» (Auswahl, dann Formular). Keine Vorauswahl je Ansicht, kein
> «zuletzt genutzt» mehr. Sendungen haben einen eigenen Bereich `/sendungen`
> (`docs/spec-besorgen-sendungen.md`, Hinweis oben).

> **Hinweis (25.12.2026, `docs/entwurf-mehrteilige-aufgaben.md`, 19):** Vorlagen für Aufgaben können
> Schritte mitbringen; das Formular zeigt sie und bietet «Vorlage entfernen» (siehe
> `docs/spec-erfassen.md`).

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, V1):** «+ Neu» zeigt nichts
> zu fehlenden Angaben; die Anzeige «Vervollständigen» steht in der Seitenleiste bzw. im «Mehr»
> (siehe `docs/spec-erfassen.md`).

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, O2/O3):** Aufgabe mit
> «Orte» statt «Laden», Termin mit Ort aus der Liste oder frei (siehe `docs/spec-erfassen.md`).

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, R1a):** Aufgaben haben
> keine Priorität mehr; die eigene Reihenfolge der Aufgabenliste sagt, was wichtiger ist.
> Das Formular «Aufgabe» hat kein Feld «Priorität» mehr; neue Aufgaben kommen unten in die Liste.

> **Hinweis (14.12.2026):** Die Kurzschrift («Milch 2l @coop bis fr») ist entfallen, im Erfassen wie
> auf der Besorgen-Seite (`docs/spec-diktat-aendern.md`, Paket K). Erfasst wird über das volle
> Formular oder per Diktat.

> **Hinweis:** Abgelöst in Teilen durch `docs/spec-erfassen.md` (09.12.2026): Das Fenster hat einen
> eigenen Rahmen und die Art Diktat, Aufgabe/Besorgung/Sendung beginnen mit der Kurzschrift-Zeile,
> auf dem Handy gibt es kein «+ Neu» mehr (runder Knopf → Seite `/erfassen`); 3.1 (Dialoge im Slot
> `kopf`), 3.5 (Escape-Griff) und 3.6 sind überholt.
>
> **Hinweis (10.12.2026):** Tags sind in der Oberfläche ausgeblendet; der Tag-Kontext ist damit
> immer leer (`docs/spec-terminliste.md`). In der Terminliste wählt «+ Neu» «Termin» vor.

Stand 08.12.2026. Nur Frontend; Backend, `shared/` und API-Vertrag bleiben unverändert.

## 1. Auftrag und Entscheide (wörtlich)

Auftrag (08.12.2026):

> «Und zwar würde ich gerne unter "Heute" die Buttons Termin und Aufgaben, welche zum Erstellen
> einer Aufgabe oder eines Termins sind, zusammenführen, und zwar einfach unter einem Plus. Und in
> diesem Plus oder Model soll dann nachher Termine, Aufgaben sowie Besorgungen erfasst werden
> können, indem sich das Formular nachher anpasst, je nach Auswahl, was erstellt werden soll. Dazu
> kommt, dass heute diese Buttons sowieso ein wenig missverständlich sind, denn es steht nur einfach
> Termin oder Aufgabe, aber nicht Plus oder Erstellen oder irgendetwas. Das ist von der UI
> respektive UX nicht toll gelöst.»

Entscheide auf die Rückfrage (08.12.2026):

- **Arten:** «Termin, Aufgabe, Besorgung UND Sendung (wie die Schnellerfassung auf dem Handy).»
- **Ort:** «Überall gleich – ein Plus oben in jeder Hauptansicht (Heute, Aufgaben/Board/Liste/
  Kalender der Aufgaben, Termine, Besorgen, ggf. weitere mit Anlegeknöpfen), das die passende Art
  vorwählt (in Termine → Termin, in Besorgen → Besorgung, in Aufgaben → Aufgabe; auf Heute die
  zuletzt genutzte Art, Vorgabe Aufgabe). Die bisherigen einzelnen Anlegeknöpfe in diesen
  Kopfzeilen entfallen zugunsten des Plus.»
- **Beschriftung:** «+ Neu» (Plus-Icon plus Wort «Neu»); auf schmalen Bildschirmen darf es nur das
  Plus sein, dann mit aria-label «Neu erfassen».

Unverändert bleiben: die Schnellerfassung auf dem Handy (runder Knopf, `QuickCapture`), das Diktat,
der Klick in einen Zeitslot des Kalenders, das Erfassungsfeld der Einkaufsliste
(`ItemCaptureField`).

## 2. Was wegfiel

| Ansicht                     | Bisheriger Knopf                                | Was er mitgab                                  |
| --------------------------- | ----------------------------------------------- | ---------------------------------------------- |
| Heute                       | «Termin», «Aufgabe»                             | nichts                                         |
| Aufgaben · Liste und Kanban | «Aufgabe» (`TaskViewHeader`, Ereignis `create`) | `defaultTagId` aus dem Tag-Filter; kein Status |
| Aufgaben · Kalender         | «Aufgabe» (`newTask()`)                         | `defaultTagId`; **kein** Datum                 |
| Termine · Kalender          | «Termin» (`newEventAt(anker)`)                  | `prefill = { day: Anker, tagIds: [tagId] }`    |
| Besorgen · Sendungen        | «Neue Sendung» (`ShipmentList`)                 | nichts                                         |

Nicht betroffen (keine der vier Arten oder kein Anlegeknopf im Kopf): Regeln, Bestätigen,
Einstellungen, Regel-Editor, Suche, Benachrichtigungen, Papierkorb, Ladenmodus. Ein «+» je
Board-Spalte gibt es nicht.

## 3. Entwurf

### 3.1 Gewählter Weg: die Dialoge bleiben ganz, das Fenster tauscht sie aus

Das Fenster «Neu erfassen» ist **kein neuer Rahmen** um herausgelöste Formulare. Es zeigt genau
einen der vier bestehenden Dialoge (`TaskDialog`, `EventDialog`, `ItemDialog`, `ShipmentDialog`)
im Anlegemodus und setzt den Art-Umschalter in einen neuen, optionalen **Slot** `kopf`. Beim
Wechsel der Art wird der eine Dialog aus- und der andere eingehängt; Titel und Kontext gehen mit.

Begründung: Die Dialoge tragen Entwurfsmodus fürs Diktat, Vorlagen, Folge-Dialoge, Escape-Stapel
und Fokusfalle. Ein Slot und ein paar optionale Angaben greifen in nichts davon ein; ohne diese
Angaben verhalten sich die Dialoge wie bisher.

### 3.2 Bausteine

- **`frontend/src/lib/new-entry.ts`** (reine Logik, in Node getestet): `NEW_ENTRY_KINDS`
  (Termin, Aufgabe, Besorgung, Sendung), `NEW_ENTRY_LABELS`, `LAST_KIND_KEY =
'planner.neuErfassen.art'`, `readLastKind`/`writeLastKind` (werfen nie, Vorgabe `task`),
  `kindForKey` (Pfeiltasten umlaufend, `Home`/`End`) und `dialogInputsFor(kind, context, title)`:

  | Art        | Eingaben                                                                                          |
  | ---------- | ------------------------------------------------------------------------------------------------- |
  | `task`     | `{ defaultTagId: tagId ?? null, defaultTitle: title \|\| null }`                                  |
  | `event`    | `{ prefill: null }` ohne Titel, Tag und Tag-Datum; sonst `{ prefill: { title?, tagIds?, day? } }` |
  | `item`     | `{ draft: { name: title } }`                                                                      |
  | `shipment` | `{ draft: { title } }`, bei leerem Titel `{ draft: {} }` (ohne `kind`: Vorgabe des Dialogs)       |

  Der Titel wird getrimmt; leer heisst «nichts mitgeben».

- **`frontend/src/composables/useNewEntry.ts`**: modulweiter Zustand `request` (`{ id, kind,
context }` oder `null`), `openNewEntry(kind | 'zuletzt', context)`, `closeNewEntry()`,
  `rememberKind(kind)`. `'zuletzt'` wird beim Öffnen aufgelöst; der Zugriff auf
  `window.localStorage` steht im try/catch.

- **`NewEntryButton.vue`**: `Button size="sm"` mit Plus und `<span class="max-sm:hidden">Neu</span>`;
  immer `aria-label` und `title` «Neu erfassen», `aria-haspopup="dialog"`; unter `sm` 44 × 44 px.
  Der Kontext wird beim Klick gelesen.

- **`NewEntryKindPicker.vue`**: `role="tablist"` (`aria-label` «Was erfassen?»), vier `role="tab"`
  mit `aria-selected`. **Manuelle Aktivierung**: Pfeiltasten (umlaufend), `Home`/`End` bewegen nur
  den Fokus, gewechselt wird mit Enter, Leertaste oder Klick. Grund: Ein Wechsel tauscht das
  Formular aus, und alles ausser dem Titel geht verloren; eine versehentliche Pfeiltaste soll das
  nicht auslösen. Wandernder `tabindex`; verlässt der Fokus den Umschalter, ist wieder der gewählte
  Reiter das Tab-Ziel. Prop `disabled` (während des Speicherns, `aria-disabled`). Reiter mit
  Unterstrich, bewusst anders als die Segmente «Art der Sendung»; unter 360 px zwei mal zwei.
  Emit `select(kind, keyboard)`.

- **`NewEntryDialog.vue`**: hält `inputs` (`shallowRef<DialogInputs>`, die Art steht in
  `inputs.kind`) und baut es nur beim Öffnen und beim Wechsel neu – nie im Template, sonst setzte
  `EventDialog` mitten im Tippen zurück. Rendert genau einen Dialog mit `heading="Neu erfassen"`
  und dem Umschalter im Slot `kopf`; `@saved` merkt die Art (`rememberKind`).
  - Wechsel: nicht während des Speicherns (`isSaving()` des Dialogs); sonst `entryTitle()` lesen,
    `inputs` neu bauen, nach `nextTick` den Fokus auf den gewählten Reiter, aber nur bei Wechsel
    per Tastatur. Nach einem Klick bleibt der Fokus, wo der neue Dialog ihn hinsetzt (Titel mit
    Maus/Trackpad), damit man weitertippen kann.
  - Escape für Aufgabe und Termin (siehe 3.5).

- **Die vier Dialoge**, alles optional: Prop `heading` (ersetzt nur im Anlegemodus «Neue Aufgabe» usw.),
  Slot `kopf`, `defineExpose({ entryTitle, isSaving })`; Artikel und Sendung zusätzlich `saved`
  im Anlegezweig vor `close`. Mit `heading`: Aufgabe so breit wie die übrigen (`max-w-xl`),
  Schliessen-X bei Aufgabe und Termin auch auf dem Desktop, Fokus beim Öffnen in Name bzw. Titel
  auch bei Besorgung und Sendung (`autofocus`, nur mit Maus oder Trackpad).

- **`AppShell.vue`**: `<NewEntryDialog v-if="request" :key="request.id" …>` vor dem
  `ProcurementDialogHost` (was man daraus öffnet, liegt darüber). Ein Seitenwechsel (`route.fullPath`)
  und das Aushängen der Shell schliessen das Fenster: Früher hingen Aufgaben- und Termindialog in
  der Ansicht und gingen mit ihr zu; sonst legte das Fenster nach «Zurück» weiter mit dem Kontext
  der verlassenen Seite an, und nach Abmelden und Anmelden stünde es wieder da.

### 3.3 Vorauswahl und Kontext je Ansicht

| Ansicht                                        | `kind`                       | `context`                                                         |
| ---------------------------------------------- | ---------------------------- | ----------------------------------------------------------------- |
| Heute                                          | `'zuletzt'` (Vorgabe `task`) | `{}`                                                              |
| Aufgaben · Liste und Kanban (`TaskViewHeader`) | `task`                       | `{ tagId }`                                                       |
| Aufgaben · Kalender                            | `task`                       | `{ tagId, day: Anker }` (Datum wirkt nur nach Wechsel auf Termin) |
| Termine · Kalender                             | `event`                      | `{ tagId, day: Anker }` (wie bisher `newEventAt(anker)`)          |
| Besorgen · Liste / Sendungen                   | `item` / `shipment`          | `{}`                                                              |

Der Tag geht beim Wechsel auch an die andere Art mit Tags (Aufgabe ↔ Termin).

### 3.4 Zuletzt genutzte Art

Gemerkt beim **erfolgreichen Speichern** im Fenster, aus jeder Ansicht; ein blosser Wechsel zählt
nicht. Gelesen nur auf Heute. Eigener Schlüssel, getrennt von `planner.quickCapture.mode`.

### 3.5 Tastatur, Fokus, Escape

- Fokusfalle aus dem jeweiligen Dialog (`useModalFocus`); der Umschalter gehört zum Tab-Kreis.
- Öffnen: Fokus in Titel bzw. Name (mit Maus/Trackpad), sonst aufs Fenster. Schliessen: zurück auf
  «+ Neu», auch nach mehreren Wechseln (der alte Dialog gibt den Fokus beim Aushängen an «+ Neu»
  zurück, der neue merkt sich diesen als Rückkehrziel).
- Escape schliesst in **allen vier** Arten: Besorgung und Sendung über ihren Rahmen, Aufgabe und
  Termin über einen Griff im Fenster (Muster wie in der Diktat-Prüfliste): nur wenn das Fenster
  das oberste modale ist, nie während einer Komposition, nicht wenn die Taste schon verbraucht ist.
  Ausserhalb von «Neu erfassen» haben Aufgabe und Termin weiterhin kein Escape.

### 3.6 Handy

«+ Neu» nur als Plus (44 × 44 px). Das Fenster ist Vollbild, weil es die Dialoge sind. In
Besorgen steht das Plus neben dem Titel, die Reiter Liste/Sendungen darunter über die ganze Breite.
Der runde Knopf bleibt unverändert und zusätzlich da.

## 4. Tests

Unit (Vitest, Node): `frontend/src/lib/new-entry.spec.ts` (Speicher, Pfeiltasten, Eingaben je Art)
und `frontend/src/composables/useNewEntry.spec.ts` (Kopie des Kontexts, hochzählende Nummer,
Schliessen, «zuletzt» mit und ohne Speicher, werfender Speicher).

Prüfbefehle (Wurzel): `pnpm typecheck`, `pnpm lint`, `pnpm test`, `npx prettier --check` auf die
geänderten Dateien, Suche nach dem scharfen s (muss leer sein). Im Browser nur mit «Abbrechen»,
X oder Escape schliessen, nie speichern.

## 5. Offene Punkte

1. **Felder beim Wechsel:** Nur Titel und Kontext wandern mit; Datum, Notiz, Vorlage usw. gehen
   verloren. Gemildert durch die manuelle Aktivierung; ein Merken je Art wäre eine eigene Änderung.
2. **Zwei Auswahlen bei Sendung:** «Was erfassen?» und «Art der Sendung» übereinander; im Browser
   prüfen, ob sie genug verschieden aussehen.
3. **«Neue Sendung» entfällt** im Sendungen-Reiter; Auslegung von «die bisherigen einzelnen
   Anlegeknöpfe in diesen Kopfzeilen entfallen». Falls er bleiben soll: ein Knopf in
   `ShipmentList.vue`.
4. **Kein Plus** in Ladenmodus, Suche, Regeln, Bestätigen, Benachrichtigungen, Einstellungen.
5. **Aufgaben-Kalender:** Die neue Aufgabe bekommt wie bisher kein Datum.
6. **Vorlage vor dem Umschalter:** In Aufgabe und Termin steht «Aus Vorlage …» in der Kopfzeile und
   kommt in der Tab-Reihenfolge vor dem Umschalter (DOM- gleich Sichtreihenfolge).
