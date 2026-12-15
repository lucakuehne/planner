# Tags ausgeblendet, Terminliste, Datumsfelder (Dezember 2026)

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, O3):** Die Ortsanzeige
> eines Termins ist immer `location`: bei einem Ort aus der Ortsliste dessen Name (wird beim
> Umbenennen des Orts nachgeführt), sonst der freie Text.

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, V1):** Ein künftiger,
> nicht ganztägiger Termin ohne Ort (der Zeit belegt und kein Lieferfenster ist) zählt bei
> «Vervollständigen»; die Liste selbst zeigt keine Marke.

Drei Änderungen aus einem Auftrag vom 10.12.2026. Frontend, keine Änderung an Server oder Daten.

## 1. Auftrag (wörtlich)

> Also etwas, was mich aktuell stört, ist die Tags. Diese nehmen sehr viel Platz ein, auch wenn zum Beispiel kein expliziter Tag gesetzt wird. Da hat es einfach einen grauen Punkt bei den Aufgaben für alle Tags. Aktuell würde ich vorschlagen, dass wir Tags generell im Frontend überall ausblenden, da diese nicht benötigt werden. Allenfalls bauen wir es später ein, aber aktuell nicht.
>
> Man sollte am Handy für die Termine neben der Kalenderansicht auch noch eine Listenansicht haben. Diese sollte auch der Standard sein.
>
> Wenn man mittels Diktat ein paar Dinge diktiert hat und diese dann aufgeteilt werden und dann einen Eintrag bearbeiten möchte, zum Beispiel bei Terminen habe ich das gemerkt, so passen die Datumsfelder nicht nebeneinander und ragen einander hinein, also Start- und Enddatum und so weiter. Auch sind die Datumsfelder dort viel höher als nötig (etwa 3x so hoch wie die Schrift).

## 2. Tags ausgeblendet

**Ein Schalter:** `TAGS_ENABLED` in `frontend/src/lib/features.ts` (zurzeit `false`). Mit `true` ist alles wieder da.

Ausgeblendet:

- Seitenleiste «Tags» (`AppShell.vue`), Abschnitt «Tags» in den Einstellungen (`SettingsView.vue`).
- Auswahlfeld «Tags» in Aufgabe, Termin (auch im Diktat-Entwurfsmodus und eingebettet im Erfassen) und Vorlagen (`TaskDialog.vue`, `EventDialog.vue`, `TemplateSettings.vue`); «1 Tag» in der Vorlagen-Zusammenfassung (`useTemplates.ts`).
- Farbpunkt und Tag-Namen an Aufgaben in Liste, Board, Suche und Aktuell (`TaskTags` in `TaskRow.vue`, `TaskCard.vue`, `SearchView.vue`) — **das war der graue Punkt**: `TaskTags.vue` zeichnete den Punkt immer, ohne Tag in `NEUTRAL_COLOR`.
- Dieselben Punkte an Fälligkeits-Chips im Kalender (`MonthGrid.vue`, `WeekGrid.vue`), in «Zu planen» (`PlanningPanel.vue`) und der Farbstrich in den Terminen von «Aktuell» (`AgendaEvents.vue`).
- Tag-Filter und «nach Tag gruppieren» in der Filterleiste (`TaskFilterBar.vue`).
- Tag-Marken und Tag-Gründe auf den Diktat-Karten (`DictationDraftCard.vue`).
- Der Punkt vor Vorschlägen unter «Blockiert von» (`DependencyPanel.vue`) und vor Einträgen im Papierkorb (`TrashView.vue`) — beide zeigten die Farbe des ersten Tags.
- Tag-Änderungen im Verlauf eines Eintrags (`CommentsPanel.vue`, `withoutTagChanges`); ein Verlaufseintrag, der nur Tags änderte, fällt ganz weg. Das Regelprotokoll (`RunCard.vue`) zeigt weiter alles, was eine Regel getan hat.
- «Tags» als neues Feld in Regeln: Bedingung, «Feld ändert sich», «Felder setzen» (`offeredFields` in `features.ts`). Eine bestehende Regel, die Tags schon nutzt, zeigt das Feld weiter — sonst stünde im Auswahlfeld still ein anderes.
- **Farbe der Termine im Kalender:** Sie war die Farbe des ersten Tags. Ohne sichtbare Tags zeichnen Wochen- und Monatsraster alle Termine und Zeitblöcke neutral (`entryColor` in `features.ts`) — sonst wäre ein diktierter Termin mit Tag farbig und ein von Hand angelegter grau, ohne dass man den Grund sieht oder ändern kann.

Bleibt unverändert:

- **Daten und Server.** Die Formulare schicken `tagIds` mit dem Wert zurück, mit dem sie geöffnet wurden (`TaskDialog`/`EventDialog`: `[...task.tagIds]` bzw. `[...event.tagIds]`). Vorhandene Tags überstehen also jedes Bearbeiten.
- **Diktat:** Tag-Namen gehen weiter als Stichwörter an das Modell, erkannte Tags werden gespeichert, nur nicht gezeigt. Die Neuprüfung braucht die Tag-Liste weiterhin (sonst fielen erkannte Tags weg).

**Alte Adressen:** `?tag=…` und `?gruppe=tag` stecken in Lesezeichen und im `?weiter=` offener Anmeldevorgänge. Ein Navigations-Guard (`router/index.ts`, `withoutTagQuery`) nimmt sie heraus (`tagQueryGuard`); sonst filterten sie unsichtbar. Die Umleitung gehört zur selben Navigation, die Adresse mit Tag landet nie im Verlauf; bewusst ohne `replace`, das aus einem `push` ein Ersetzen machte und «Zurück» eine Seite zu weit springen liess.

## 3. Terminliste

- **Route** `/termine/liste` (`termine-liste`, Komponente `EventListView.vue`). Bis 12.2026 eine Umleitung in den Kalender, jetzt eine echte Ansicht. `VIEWS_BY_AREA.termine = ['liste', 'kalender']`; der Umschalter in der Kopfzeile ist derselbe wie bei den Aufgaben (`ViewSwitch.vue`).
- **Vorgabe je Gerät:** `defaultViewOf(area, narrow)` — schmal (unter `md`, 768 px) die Liste, breit `WIDE_DEFAULT_VIEW.termine = 'kalender'`. Gilt für `/termine`, `/liste?art=termine`, `/termine/kanban` und die Seitenleiste.
- **Gemerkt je Gerät** (`useViewPreference.ts`, `localStorage`). Fassung 2 des gespeicherten Werts: in Fassung 1 stand bei fast allen `termine: "kalender"`, weil der Eintrag bei jedem Besuch geschrieben wurde — ohne Wahl. Dieser Wert wird übergangen, damit am Handy die Liste gilt; alles andere (Aufgaben) bleibt.
- **Inhalt:** ab heute nach Tagen gruppiert (`lib/event-list.ts`, `groupEventsByDay`), Kopfzeile je Tag («Heute · …», «Morgen · …», sonst Wochentag und Datum), Ganztägiges oben, dann was vom Vortag her endet, dann nach Beginn. Zeitspalte: Beginn und darunter «bis Ende»; mehrtägig «ab 18:00» / «ganztags» / «bis 10:00» mit «Tag 2 von 3». Darunter provisorisch und Ort. Nicht durchgeführte Termine blass und durchgestrichen.
- **Tage** nach Zürcher Ortszeit über `touchedLocalDates` aus `/shared`, **ohne** Reisezeit (die verschiebt im Kalender die Belegung, nicht den Termin); ein Termin, der um Mitternacht endet, reicht nicht in den Folgetag und zeigt «bis 24:00». Ein Termin ohne Dauer um 00:00 steht an seinem Tag (`touchedLocalDates` allein lieferte keinen Tag).
- **Zeitraum:** Abschnitte zu 28 Tagen ab heute (`eventListWindows`), anfangs zwei (acht Wochen). «Weitere 4 Wochen laden» hängt einen an, «Vergangene Termine zeigen» einen davor. Je Abschnitt ein Kalenderfenster (`useCalendarWindows` → `GET /calendar/window`, höchstens 100 Tage je Anfrage); gleicher Cache-Schlüssel wie im Kalender, Serien vom Server expandiert. Ein Termin, den zwei Fenster liefern, zählt einmal.
- **Klick** öffnet den Termin im `EventDialog` wie im Kalender (Serien mit Abfrage des Umfangs). **«+ Neu»** wählt «Termin» vor, auch der runde Knopf am Handy.
- **Live:** Server-Events machen `['calendar']` ungültig — alle Fenster der Liste laden nach.
- **«Heute»** wandert mit: beim Zurückkehren in die App und minütlich wird das Datum neu bestimmt (eine PWA bleibt über Nacht offen).
- **Leerhinweise** getrennt: «In den letzten … Wochen gab es keinen Termin» (nach «Vergangene Termine zeigen»), «In den nächsten … Wochen steht kein Termin an» für ab heute, mit Trenner «Ab heute», sobald Vergangenes geladen ist. Bei einem Ladefehler kein Leerhinweis, dafür «Erneut versuchen».
- **Tag-Filter** (nur mit `TAGS_ENABLED`): `?tag=` filtert wie im Kalender und wird «+ Neu» mitgegeben.

## 4. Datums- und Zeitfelder

**Breite (Überlappung).** WebKit gibt `input[type=date|time]` eine Mindestbreite aus dem Inhalt (Datumstext, Polster, auf iOS rechts Platz für den Pfeil). In einer Spalte von `grid-cols-2` auf 375 px (Diktat-Karte: «Tag | Ende am», «Beginn | Ende») ist die breiter als die Spalte; das Feld ragte über seine Spalte ins Nachbarfeld. Behebung zentral in `main.css`: `min-width: 0; max-width: 100%` für alle Datums- und Zeitfelder, dazu `min-w-0` an den Rasterzellen (`FormField.vue`, Zellen in `DictationCardEditor.vue`). Im Termin-Formular stehen auf dem Handy jetzt Datum über die ganze Breite und darunter «Von | Bis» in zwei Spalten (ganztägig: «Von | Bis» als Daten), ab `sm` alles in einer Zeile.

**Höhe.** Safari auf iPhone und iPad zeichnet diese Felder als eigenes Bedienelement mit eigener Zeilenhöhe und eigenem Rand um den Wert (`::-webkit-date-and-time-value`). Nur dort (`@supports (-webkit-touch-callout: none)`) wird das Systemaussehen abgeschaltet (`appearance: none`), der Rand des Werts entfernt, die Zeilenhöhe des Werts (`::-webkit-date-and-time-value`) auf 1.25 gesetzt und der Wert links ausgerichtet. Am Feld selbst bestimmt `text-sm`/`text-base` die Zeilenhöhe (Utility-Schicht vor `@layer base`). Die Höhe kommt dann aus der Klasse wie bei jedem Textfeld (`h-10`, am Handy `h-11` = 44 px). Ein leeres Feld fällt dank `min-height: 1.25em` nicht zusammen.

Am Computer ändert sich an der Höhe nichts; das Kalendersymbol von Chrome bleibt.

## 5. Tests

- `lib/features.spec.ts` — Schalter, `withoutTagQuery`, Guard an einem echten Router (Bereinigung, «Zurück»), `offeredFields`, `entryColor`, `withoutTagChanges`.
- `lib/event-list.spec.ts` — Ortszeit, Reisezeit, Mitternacht, Ganztägiges, Reihenfolge, mehrtägig, Doppelte aus zwei Fenstern, Serieninstanzen, Fenster über die Zeitumstellung.
- `router/table.spec.ts` — Terminliste als Route, Vorgabe je Gerät, `/termine/liste` keine Umleitung mehr.
- `composables/useViewPreference.spec.ts` — Vorgabe je Gerät, Fassung 1 → 2.

## 6. Nur am echten iPhone prüfbar

Höhe und Breite der Datums-/Zeitfelder unter iOS Safari (die Geräteemulation der Entwicklerwerkzeuge rendert diese Felder wie Chrome am Computer), insbesondere: leeres Datumsfeld, Wert links, Auswahlrad öffnet sich weiterhin.
