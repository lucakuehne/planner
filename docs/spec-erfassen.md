# Spezifikation: Erfassen – ein Ort für Diktat und «+ Neu»

> **Hinweis (25.12.2026, `docs/entwurf-rueckfragen.md`, 12):** Fenster und Seite heissen **«Erfassen»**
> (vorher «Neu erfassen»), der erste Reiter **«Sprechen»** (vorher «Diktat»), der zweite weiterhin
> **«Manuell»**. Auch der Abschnitt in den Einstellungen heisst «Erfassen». Adressen bleiben:
> `/erfassen`, `?art=diktat`, `#diktat`. Wo die Abschnitte unten die alten Namen nennen, gelten die neuen.

> **Hinweis (22.12.2026, Abschnitt 20):** «Neu erfassen» beginnt **immer mit dem Diktat**. Die
> Formulare stehen unter dem zweiten, unauffälligen Reiter **«Manuell»** (Auswahl Termin · Aufgabe ·
> Besorgung · Sendung, dann das Formular, «‹ Andere Art» zurück). Die zuletzt genutzte Art wird nicht
> mehr gemerkt; «+ Neu» wählt keine Art der Ansicht mehr vor. Wo die Abschnitte 3 bis 19 anderes
> sagen, gilt Abschnitt 20.

> **Hinweis (25.12.2026, `docs/entwurf-mehrteilige-aufgaben.md`, 19):** «Aus Vorlage …» im Formular
> «Aufgabe» bietet auch Vorlagen mit Schritten an («Wäsche waschen · 3 Schritte»). Gewählt zeigt das
> Formular die Schritte schreibgeschützt; «Anlegen» legt alles an. «Vorlage entfernen» oder die leere
> Auswahl hebt die Wahl auf, die Eingaben bleiben. Im Entwurf aus dem Diktat gibt es keine
> Vorlagenwahl.

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, D1):** In der
> Diktat-Prüfliste haben Aufgaben-Karten das Feld **«Orte»** (dieselbe Ortsauswahl wie das
> Formular, dazu gelbe Marken für Orte, die erst das Übernehmen anlegt, und eine Auswahl bei
> mehrdeutigen); Termin-Karten und der Termin-Dialog aus dem Diktat haben das **Kombi-Feld «Ort»**
> (Liste oder freier Text). «Details …» einer Aufgabe lässt die Orte unverändert.

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, V1):** Beim Erfassen
> erscheint nichts zu fehlenden Angaben. Erst das Formular eines **bestehenden** Eintrags (Aufgabe,
> Termin, Besorgung) zeigt über «Beschreibung» bzw. unter den Orten die graue Zeile «Fehlt noch:
> Dauer · Ort» und «Nicht nötig: Ort ×» (das × nimmt das Ignorieren beim Speichern zurück).
> «Vervollständigen» ist eine eigene Seite (`/vervollstaendigen`, Handy) bzw. ein Fenster wie «Neu
> erfassen» (ab `md`).

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, O2/O3):** Das Formular
> «Aufgabe» hat an Stelle des Felds «Laden» das Feld **«Orte»** (mögliche Orte, mehrere, mit «+ Ort»
> und «+ Neuer Ort»); ein Einkaufsgang zeigt «Gang zu …» mit «Kein Gang mehr». Das Formular «Termin»
> hat beim Ort Vorschläge aus der Ortsliste; freier Text bleibt möglich, darunter «Als Ort speichern».

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, R1a):** Aufgaben haben
> keine Priorität mehr; die eigene Reihenfolge der Aufgabenliste sagt, was wichtiger ist.
> Das Formular «Aufgabe» hat kein Feld «Priorität» mehr; neue Aufgaben kommen unten in die Liste.

> **Hinweis (14.12.2026, `docs/spec-diktat-aendern.md`, Paket K):** Kurzschrift-Zeile und «Mehr
> Felder»/«Weniger Felder» entfallen; Aufgabe, Besorgung und Sendung zeigen immer das volle
> Formular. Das Erfassungsfeld der Einkaufsliste (`ItemCaptureField`) entfällt ebenfalls. Abschnitt
> 6 und die Zeilen dazu in 3.3, 14 und 16 sind überholt; der Entscheid «Aufgabe, Besorgung, Sendung:
> Kurzschrift + mehr» in Abschnitt 1 ist abgelöst.
>
> **Hinweis (10.12.2026, `docs/spec-terminliste.md`):** Tags sind in der Oberfläche ausgeblendet
> (`TAGS_ENABLED`); ein Tag-Filter geht nicht mehr mit, das Feld «Tags» fehlt in den Formularen.
> Datums- und Zeitfelder sind auf 375 px neu gesetzt (Termin: Datum, darunter «Von | Bis»).

Stand 09.12.2026. Nur Frontend; Backend, `shared/` und API-Vertrag bleiben unverändert. Löst
`QuickCapture.vue` (Blatt) und `DictationDialog.vue` ab und baut `NewEntryDialog.vue` um.
Grundlagen: `docs/spec-plus-neu.md`, `docs/spec-diktat.md`, `docs/spec-diktat-geraete-stufe2.md`,
`docs/spec-diktat-stimme.md`.

Sprache der Oberfläche: de-CH, **nie Eszett**. Wo nichts anderes steht, gilt das Verhalten der
genannten Specs weiter.

---

## 1. Auftrag und Entscheide (wörtlich)

Auftrag (09.12.2026):

> «Ich habe es nun ein wenig getestet und ich finde, man sollte das hinzufügen. Mittels eines
> Diktats oder eines Plus sollte man im selben Model haben am Desktop oder auf derselben Seite. Ich
> denke auf dem Desktop einfach ein Pop-up oder auf einem Tablet auch. Auf einem Smartphone sollte
> es auch zusammen sein. Es hat aktuell oder heute zum Beispiel 2+ oder überall das 2+. Im einen
> kann man mit einem Diktat oder auch manuell alles erfassen. Andererseits kann man mit dem Plus
> aber auch direkt einen Termin, Aufgabe besorgen und so weiter erfassen. Einerseits sollte das
> zusammengefasst werden in einem Model, beziehungsweise auf dem Smartphone sollte das nicht in
> einem Model sein, sondern auf einer eigenen Seite, weil Models sind einfach dort so unpraktisch,
> vor allem wenn nachher die ganze Seite hoch und runter rutscht. Oder man müsste das Model
> irgendwie statischer machen, weil wenn ich jetzt auf das Plus klicke, rutscht der ganze
> Hintergrund auf dem Handy nach oben, und wenn ich dann mit einem Diktat anlege und das
> Aufgeteilte bearbeiten oder verfeinern möchte, korrigieren möchte, funktioniert dies überhaupt
> nicht.»

Entscheide auf die Rückfrage (09.12.2026):

- Ein gemeinsames Erfassen mit den Arten: **Diktat · Termin · Aufgabe · Besorgung · Sendung**.
- **Computer und Tablet (ab `md`):** ein zentriertes Fenster (Modal). **Handy (unter `md`):** eine
  **eigene Seite** (Route `/erfassen`), kein Modal und kein Blatt.
- **Handy-Einstieg:** der **runde Knopf** unten öffnet die Erfassungsseite; das «+» in der
  Kopfzeile entfällt auf dem Handy.
- **Aufgabe, Besorgung, Sendung: «Kurzschrift + mehr»** – oben die eine Zeile mit Kurzschrift und
  Vorschau wie in der heutigen Schnellerfassung (`QuickCapture`, `ShorthandPreview`); **«Mehr
  Felder»** klappt darunter das volle Formular auf (das Erkannte wird ins Formular übernommen).
  Schnell bleibt schnell, ausführlich geht auch. **Termin:** volles Formular (eine
  Termin-Kurzschrift gibt es heute nicht, sie wird nicht erfunden).
- **Vorauswahl:** zuletzt genutzte Art auf Heute; in Termine, Aufgaben und Besorgen die passende
  Art (wie heute bei «+ Neu»).
- **Computer:** Der Seitenleisten-Eintrag «Diktat» **entfällt**; der Punkt «Diktat bereit zur
  Prüfung» erscheint am «+ Neu»-Knopf (und auf dem Handy am runden Knopf, wie heute).

---

## 2. Befund: was heute steht (Stand Commit 82dc9a0)

| Baustein                                         | Heute                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `components/layout/QuickCapture.vue` (647 Z.)    | Runder Knopf (`md:hidden`, nicht im Ladenmodus) und Blatt von unten (`fixed`, bleibt geschlossen gerendert, `inert`, Fokus synchron im Tipp). Reiter Aufgabe · Besorgen · Sendung · Diktat (eigener Speicher `planner.quickCapture.mode`, gemerkt beim Wechsel). Kurzschrift, Läden auflösen und anlegen, Meldungen mit «Rückgängig», «Details …». |
| `components/dictation/DictationDialog.vue`       | Diktat ab `md`: zentriert, feste Höhe `h-[min(44rem,85dvh)]`, bleibt geschlossen gerendert (iPad-Tastatur), Escape am Dokument, `useKeyboardInset` fürs iPad. Geöffnet über den Seitenleisten-Eintrag «Diktat» oder eine Meldung.                                                                                                                  |
| `components/layout/NewEntryDialog.vue`           | Kein eigener Rahmen: zeigt einen der vier Dialoge im Anlegemodus mit dem Umschalter im Slot `kopf`; Titel wandert beim Wechsel mit; Escape-Griff für Aufgabe und Termin.                                                                                                                                                                           |
| `NewEntryButton.vue`, `NewEntryKindPicker.vue`   | «+ Neu» in Heute, Aufgaben (Liste, Kanban, Kalender), Termine, Besorgen; Reiter mit manueller Aktivierung.                                                                                                                                                                                                                                         |
| `composables/useNewEntry.ts`, `lib/new-entry.ts` | Modulweiter `request`; zuletzt gespeicherte Art (`planner.neuErfassen.art`), `dialogInputsFor`.                                                                                                                                                                                                                                                    |
| `composables/useDictationSurface.ts`             | Register `sheet` / `dialog`; `openDictation()` öffnet je nach Layout; `dictationSurfaceOpen` unterdrückt Meldungen der Warteschlange.                                                                                                                                                                                                              |
| `AppShell.vue`                                   | `provideDictation()`, Seitenleisten-Eintrag «Diktat», `<QuickCapture />`, `<DictationDialog />`, `<NewEntryDialog v-if>`; ein Seitenwechsel schliesst «Neu erfassen».                                                                                                                                                                              |
| Vier Dialoge                                     | `TaskDialog`, `EventDialog` (eigener Rahmen, `z-50`), `ItemDialog`, `ShipmentDialog` (über `ProcurementDialogFrame`). Unter `sm` Vollbild (`max-sm:h-dvh`). Alle mit `useModalFocus`.                                                                                                                                                              |
| `useModalFocus.ts`                               | Fokusfalle aller Fenster; **keine** Scroll-Sperre irgendwo in der App.                                                                                                                                                                                                                                                                             |

Ursachen der gemeldeten Fehler auf dem Handy:

1. **«Hintergrund rutscht hoch»:** Kein Fenster sperrt das Scrollen der Seite. iOS schiebt beim
   Fokussieren eines Felds in einem `fixed`-Element den Ausschnitt (`visualViewport`) und die
   Seite darunter, damit das Feld über der Tastatur steht; beim Schliessen bleibt die Seite
   verschoben. Das Blatt setzt den Fokus zudem synchron, während es noch hereinfährt.
2. **Bearbeiten der Diktat-Karten:** Die Details-Dialoge (`Teleport` nach `body`) liegen
   als Vollbild über dem Blatt, das selbst `fixed` und mit Tastatur-Versatz (`bottom: inset`)
   steht. Ohne Scroll-Sperre und ohne Anpassung an den sichtbaren Ausschnitt rutscht beim Tippen
   alles, und die Knöpfe unten (`ProcurementDialogFrame`-Fuss) liegen hinter der Tastatur.

---

## 3. Zielbild

### 3.1 Computer und Tablet (ab `md`, 768 px)

- In den Kopfzeilen der Hauptansichten steht wie heute **«+ Neu»**. Liegt eine Prüfliste mit
  Karten bereit, trägt der Knopf rechts oben einen **Punkt** (`size-2.5 rounded-full
bg-destructive ring-2 ring-background`), `aria-label` «Neu erfassen, Diktat bereit zur
  Prüfung».
- Klick öffnet das **Fenster «Neu erfassen»**: zentriert, `max-w-2xl`, Kopf mit Überschrift «Neu
  erfassen» und Schliessen-X, darunter der Umschalter **Diktat · Termin · Aufgabe · Besorgung ·
  Sendung**, darunter der Inhalt der Art.
- Kein Seitenleisten-Eintrag «Diktat» mehr. Ein Diktat beginnt man über «+ Neu» → «Diktat», oder
  über die Aktion «Prüfen»/«Ansehen» einer Meldung.

### 3.2 Handy (unter `md`)

- Kein «+ Neu» in den Kopfzeilen (`max-md:hidden`). Der **runde Knopf** unten rechts (wie heute,
  mit Punkt) führt auf die **Seite `/erfassen`**.
- Die Seite ist eine normale, selbst scrollende Seite **ohne Bodenleiste, runden Knopf und
  Telefon-Kopfzeile** der Shell. Oben eine eigene, klebende Leiste: «‹ Zurück» und die Überschrift
  «Neu erfassen», darunter der Umschalter, darunter der Inhalt.
- Zurück (Knopf, Android-Zurück, Browser-Zurück, Wischgeste) verlässt die Seite wie «Abbrechen».
  Nach dem Speichern geht es zurück zur vorherigen Ansicht, die Meldung erscheint dort.
- Die Details-Dialoge der Prüfliste erscheinen als Vollbild über der Seite, mit Scroll-Sperre und
  angepasst an den sichtbaren Ausschnitt (Abschnitt 8); Android-Zurück schliesst nur sie.

### 3.3 Inhalt je Art (überall gleich)

| Art       | Inhalt                                                                                                     |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| Diktat    | `DictationPanel`: ohne Karten Feld (mit Mikrofon) und wartende Texte, mit Karten die Prüfliste.            |
| Termin    | Volles Formular (`EventDialog`, eingebettet).                                                              |
| Aufgabe   | Zeile «Neue Aufgabe …», darunter «Mehr Felder» und «Anlegen»; aufgeklappt das volle `TaskDialog`-Formular. |
| Besorgung | Zeile «Milch 2l @coop bis fr» mit `ShorthandPreview`; aufgeklappt `ItemDialog`.                            |
| Sendung   | Zeile «abholen @post bis 12.12.» mit `ShorthandPreview`; aufgeklappt `ShipmentDialog`.                     |

Der Reiter «Diktat» ist nur sichtbar, wenn `dictationTabVisible(…)` gilt (eingerichtet, Karten oder
gespeicherter Text; während der Stand lädt, bleibt er stehen, wenn er gewählt war). Sonst gibt es
vier Reiter, und eine Vorauswahl «Diktat» fällt auf «Aufgabe» zurück.

---

## 4. Komponenten- und Routenstruktur

### 4.1 Übersicht

```
AppShell
├─ CaptureButton            (neu; runder Knopf, nur unter md)
├─ NewEntryDialog           (umgebaut; Fensterrahmen ab md)
│   └─ EntrySurface surface="dialog"
└─ RouterView
    └─ CaptureView          (neu; Route /erfassen, Seitenrahmen)
        └─ EntrySurface surface="page"

EntrySurface                (neu; Umschalter + Inhalt, ein Zustand)
├─ NewEntryKindPicker       (erweitert um Diktat)
├─ DictationPanel           (Art Diktat; layout = surface)
├─ ShorthandLine            (neu; Aufgabe/Besorgung/Sendung, zugeklappt)
└─ EntryForm                (neu; eingebetteter Dialog je Art: Termin, aufgeklappt)
```

### 4.2 Was entfällt

- `components/layout/QuickCapture.vue` (ganz). Der runde Knopf zieht nach `CaptureButton.vue`,
  die Kurzschrift-Logik nach `lib/quick-capture.ts` und `composables/useShorthandCapture.ts`, die
  Zeile nach `ShorthandLine.vue`. Wegfallen: Blatt, Wischen zum Schliessen, «bleibt gerendert,
  Fokus synchron im Tipp», eigener Speicher `planner.quickCapture.mode`.
- `components/dictation/DictationDialog.vue` (ganz). Sein Inhalt (Panel, Escape-Logik,
  iPad-Tastatur) geht in `NewEntryDialog.vue` und `EntrySurface.vue` auf.
- In `AppShell.vue`: Seitenleisten-Eintrag «Diktat» (samt `Mic`, `dictationEntryVisible`,
  `[data-dictation-entry]`), `<QuickCapture />`, `<DictationDialog />`.
- Der Escape-Griff in `NewEntryDialog.vue` für Aufgabe und Termin (das Fenster hat jetzt einen
  eigenen, Abschnitt 9.3).
- Der Slot `kopf` der vier Dialoge wird nicht mehr benutzt. **Entscheid:** Er bleibt vorerst
  stehen (kostet nichts, kein Aufrufer); Entfernen ist eine Aufräumarbeit für später.
- Prop `heading` der vier Dialoge: Eingebettet zeigt der Dialog keine Überschrift, also gibt es
  keinen Aufrufer mehr. **Entscheid:** `heading` bleibt vorerst (harmlos); Aufräumen später,
  zusammen mit `kopf`.

### 4.3 Was umgebaut wird

- **`NewEntryDialog.vue`:** eigener Fensterrahmen (Abschnitt 9) um `EntrySurface`.
- **`NewEntryKindPicker.vue`:** fünf Arten, sichtbare Arten als Prop (Abschnitt 5.2).
- **`NewEntryButton.vue`:** `max-md:hidden`, Punkt, meldet seine Vorgabe für den runden Knopf an
  (Abschnitt 5.4).
- **`useNewEntry.ts`, `lib/new-entry.ts`:** Art `dictation`, Öffnen je Layout (Fenster oder
  Route), Query der Seite.
- **`useDictationSurface.ts`:** ein Register für die eine `EntrySurface` (Abschnitt 5.5).
- **`DictationPanel.vue`, `DictationCapture.vue`, `DictationReview.vue`:** `layout: 'dialog' |
'page'` (statt `'sheet' | 'dialog'`); `DictationReview` mit Seitenform und Zurück für die
  Details (Abschnitt 8).
- **Vier Dialoge und `ProcurementDialogFrame`:** Prop `embedded` (Abschnitt 7.1), `isDirty()`
  (Abschnitt 6.5), Anpassung an den sichtbaren Ausschnitt auf dem Telefon (Abschnitt 8.3).
- **`useModalFocus.ts`:** Scroll-Sperre und Fokus-Stellvertreter (Abschnitte 10 und 11).
- **`AppShell.vue`:** `CaptureButton`, Konfiguration von `useNewEntry`, Vollseite für
  `/erfassen`.
- **`router/table.ts`:** Route `erfassen`, `meta.vollseite`.

### 4.4 Was neu ist

| Datei                                              | Inhalt                                                                             |
| -------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `frontend/src/components/entry/EntrySurface.vue`   | Umschalter, Zustand der Art, Inhalt, Wechsel, Diktat-Oberfläche.                   |
| `frontend/src/components/entry/ShorthandLine.vue`  | Zeile, Vorschau, Fehler, «Mehr Felder», «Anlegen».                                 |
| `frontend/src/components/entry/EntryForm.vue`      | Ein eingebetteter Dialog je Art; reicht `entryTitle`, `isSaving`, `isDirty` durch. |
| `frontend/src/views/CaptureView.vue`               | Die Seite `/erfassen`.                                                             |
| `frontend/src/components/layout/CaptureButton.vue` | Der runde Knopf.                                                                   |
| `frontend/src/composables/useShorthandCapture.ts`  | Läden auflösen und anlegen, direktes Anlegen mit Meldungen (aus `QuickCapture`).   |
| `frontend/src/composables/useScrollLock.ts`        | Gezählte Scroll-Sperre (DOM).                                                      |
| `frontend/src/lib/scroll-lock.ts`                  | Reine Logik der Sperre (Modus, Stile merken und zurücksetzen), in Node testbar.    |
| `frontend/src/composables/useKeyboardHandoff.ts`   | Fokus-Stellvertreter für die Bildschirmtastatur (Abschnitt 11.2).                  |
| `frontend/src/composables/useViewportFit.ts`       | Stil für Vollbild-Fenster auf dem Telefon bei offener Tastatur (Abschnitt 8.3).    |

### 4.5 Route

```ts
// router/table.ts, Kind der Shell, nach 'heute'
{
  path: 'erfassen',
  name: 'erfassen',
  component: () => import('@/views/CaptureView.vue'),
  meta: { title: 'Neu erfassen', vollseite: true },
}
```

- `RouteMeta` bekommt `vollseite?: boolean` («Seite ohne Bodenleiste, runden Knopf und
  Telefon-Kopfzeile»).
- **Lazy wie alle Ansichten**, nicht statisch: `table.spec.ts` lädt `table.ts` in Node ohne
  Vue-Plugin; ein statischer Import einer `.vue`-Datei bräche die Tests. Damit der erste Wechsel
  nicht auf das Nachladen wartet, lädt `AppShell` den Baustein nach dem Einhängen vor
  (`onMounted(() => void import('@/views/CaptureView.vue'))`).
- **Query** (deutsch, wie die übrigen Adressen; was filtert, steht in der Abfrage):
  - `art`: `diktat` | `termin` | `aufgabe` | `besorgung` | `sendung`. Fehlt oder ungültig: die
    zuletzt genutzte Art (`readLastKind`).
  - `tag`: Id des Tag-Filters der Ansicht (wie überall `?tag=`).
  - `datum`: `JJJJ-MM-TT`, Anker des Kalenders (wie `CalendarView` `?datum=`).
  - `karte`: Id einer Diktat-Karte, deren Details gerade offen sind (Abschnitt 8.2). Beim Laden
    der Seite mit `karte` wird der Parameter per `replace` entfernt (eine Karte lebt nur im
    Gerätespeicher; nach einem Neuladen öffnet sich nichts von selbst).
- Die Seite rendert in **jeder** Breite (zentriert `max-w-2xl`). **Entscheid:** keine Umleitung
  auf das Fenster ab `md`: Ein iPad, das im geteilten Bildschirm die Breite wechselt, verlöre
  sonst die Eingabe. Umgekehrt bleibt ein offenes Fenster offen, wenn das Layout schmal wird; es
  bleibt dann zentriert und wird nicht Vollbild (Rand `p-4`, `max-h-[85dvh]`).
- Kein Schutz vor Seiten ohne Anmeldung nötig: die Route ist ein Kind der Shell (Guard wie alle).

---

## 5. Zustand

### 5.1 Arten (`lib/new-entry.ts`)

```ts
export const NEW_ENTRY_KINDS = ['event', 'task', 'item', 'shipment'] as const // bleibt
export type NewEntryKind = (typeof NEW_ENTRY_KINDS)[number] // bleibt (Formular-Arten)

/** Die Reiter in dieser Reihenfolge; Diktat zuerst. */
export const ENTRY_KINDS = ['dictation', ...NEW_ENTRY_KINDS] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]

export const ENTRY_LABELS: Record<EntryKind, string> // Diktat, Termin, Aufgabe, Besorgung, Sendung
export const ENTRY_SLUGS: Record<EntryKind, string> // diktat, termin, aufgabe, besorgung, sendung

/** Arten mit Kurzschrift-Zeile. */
export const SHORTHAND_KINDS = ['task', 'item', 'shipment'] as const
export type ShorthandKind = (typeof SHORTHAND_KINDS)[number]

export function isEntryKind(value: unknown): value is EntryKind
export function readLastKind(storage): EntryKind // nimmt jetzt auch 'dictation'
export function writeLastKind(storage, kind: EntryKind): void

/** Pfeiltasten über die **sichtbaren** Arten (ohne Diktat, wenn verborgen). */
export function kindForKey(
  current: EntryKind,
  key: string,
  kinds: readonly EntryKind[],
): EntryKind | null

/** Vorauswahl auflösen: Diktat nicht verfügbar → 'task'. */
export function availableKind(kind: EntryKind, dictationVisible: boolean): EntryKind

/** Query der Seite und zurück; ungültige Werte fallen weg. */
export function entryRouteQuery(kind: EntryKind, context: NewEntryContext): Record<string, string>
export function entryFromQuery(query: Record<string, unknown>): {
  kind: EntryKind | null
  context: NewEntryContext
}

/** Soll beim Öffnen die Bildschirmtastatur aufgehen (Abschnitt 11.2)? */
export function wantsKeyboard(kind: EntryKind, dictationHasCards: boolean): boolean
// task, item, shipment → true; dictation → !dictationHasCards; event → false
```

`dialogInputsFor` bleibt unverändert (nur Formular-Arten). `DEFAULT_KIND` bleibt `'task'`.

**Speicher:** `planner.neuErfassen.art` gilt jetzt für alles. Der alte Schlüssel
`planner.quickCapture.mode` wird nicht mehr gelesen; `writeLastKind` entfernt ihn beim ersten
Schreiben (im try/catch). Grund: zwei Erinnerungen an «zuletzt» widersprächen sich.

### 5.2 `NewEntryKindPicker.vue`

- Props: `modelValue: EntryKind`, `kinds: readonly EntryKind[]` (sichtbare, in `ENTRY_KINDS`-
  Reihenfolge), `disabled?: boolean`. Rest wie heute: `role="tablist"`, `aria-label` «Was
  erfassen?», **manuelle Aktivierung** (Pfeile, `Home`, `End` bewegen den Fokus; Enter,
  Leertaste, Klick wechseln), wandernder `tabindex`, `select(kind, keyboard)`.
- Raster: `grid-cols-3 min-[360px]:grid-cols-5` bei fünf Reitern, `grid-cols-2
min-[360px]:grid-cols-4` bei vier (Klasse aus `kinds.length`). Unter 360 px also zwei Zeilen.
- Gesperrt (`disabled`), solange ein Formular speichert oder das Diktat übernimmt
  (`dictation.committing`).

### 5.3 `useNewEntry.ts`

```ts
export interface NewEntryRequest {
  id: number
  kind: EntryKind
  context: NewEntryContext
  /** Wohin der Fokus beim Schliessen des Fensters zurückgeht («+ Neu»). */
  returnTo: HTMLElement | null
}

export interface NewEntryEnvironment {
  /** Navigation zur Seite (AppShell gibt `router.push` herein). */
  navigate(location: RouteLocationRaw): void
  /** Für `wantsKeyboard`. */
  dictationHasCards(): boolean
}

/** Einmal in AppShell.setup; Rückgabe meldet ab (Aushängen der Shell). */
export function configureNewEntry(env: NewEntryEnvironment): () => void

/**
 * Öffnen, **synchron im Klick**:
 * 1. `'zuletzt'` → `readLastKind`.
 * 2. `returnTo` = aktives Element (ohne `body` und ohne Stellvertreter).
 * 3. Nur Touch und `wantsKeyboard` → `primeKeyboard()` (Abschnitt 11.2).
 * 4. Breit (`isWideLayout()`) → `request` setzen (Fenster).
 *    Schmal → `env.navigate({ name: 'erfassen', query: entryRouteQuery(kind, context) })`.
 */
export function openNewEntry(kind: EntryKind | 'zuletzt', context?: NewEntryContext): void
export function closeNewEntry(): void
export function rememberKind(kind: EntryKind): void

/** Vorgabe der Ansicht für den runden Knopf (Abschnitt 5.4). */
export function registerEntryDefaults(
  get: () => { kind: EntryKind | 'zuletzt'; context: NewEntryContext },
): () => void
/** Runder Knopf: `openNewEntry` mit der angemeldeten Vorgabe, sonst `'zuletzt'` und `{}`. */
export function openFromDefaults(): void
```

**Warum eine Umgebung statt `import { router }`:** `useNewEntry` würde sonst `router/index.ts`
importieren, das `table.ts` lädt, das (lazy) `CaptureView` lädt, das wieder `useNewEntry`
braucht. Die Umgebung hält die Kette offen und macht `useNewEntry.spec.ts` ohne Router möglich.

`AppShell` schliesst das Fenster weiterhin bei jedem Seitenwechsel (`watch(route.fullPath,
closeNewEntry)`) und beim Aushängen.

### 5.4 Vorauswahl und Kontext

Unverändert aus `docs/spec-plus-neu.md` 3.3, plus Diktat:

| Wo                                      | Art                           | Kontext                 |
| --------------------------------------- | ----------------------------- | ----------------------- |
| Heute                                   | `'zuletzt'` (Vorgabe Aufgabe) | `{}`                    |
| Aufgaben · Liste und Kanban             | `task`                        | `{ tagId }`             |
| Aufgaben · Kalender                     | `task`                        | `{ tagId, day: Anker }` |
| Termine · Kalender                      | `event`                       | `{ tagId, day: Anker }` |
| Besorgen · Liste / Sendungen            | `item` / `shipment`           | `{}`                    |
| Andere Seiten (Suche, Einstellungen, …) | runder Knopf: `'zuletzt'`     | `{}`                    |
| Meldung «Prüfen» / «Ansehen»            | `dictation`                   | `{}`                    |

**Der runde Knopf kennt die Ansicht über `NewEntryButton`:** Jede Hauptansicht hat genau einen
`NewEntryButton`. Er bleibt auf dem Handy eingehängt (nur `max-md:hidden`) und meldet in
`onMounted` mit `registerEntryDefaults(() => ({ kind: props.kind, context: props.context ?? {}
}))` seine Vorgabe an (Getter, also beim Tipp gelesen: Kalenderanker und Tag-Filter stimmen).
Abmelden in `onBeforeUnmount`, nur wenn es noch die eigene Anmeldung ist. Damit ersetzt die
Vorgabe die bisherige Lesung `route.query.tag` in `QuickCapture` (gleiches Ergebnis in Aufgaben
und Kalender, kein Tag mehr auf Heute, wo `?tag=` ohnehin nichts filtert).

**Zuletzt genutzt** (`rememberKind`) wird gemerkt:

- Formular: bei `saved` des eingebetteten Dialogs.
- Kurzschrift: nach erfolgreichem «Anlegen» der Zeile.
- Diktat: wenn ein Text ans Aufteilen geht («Aufteilen», auch ohne Empfang in die
  Warteschlange). **Entscheid**, Begründung: Wer diktiert, nutzt das Diktat, auch wenn er die
  Prüfliste erst später übernimmt; auf Heute soll dann wieder das Diktat stehen. Ein blosser
  Wechsel der Art zählt nie. Umsetzung: `DictationCapture` meldet `split` nach erfolgreichem
  `dictation.split()`, `DictationPanel` und `DictationReview` reichen es durch.

### 5.5 Diktat-Oberfläche (`useDictationSurface.ts`)

Es gibt nur noch **eine** Oberfläche: die eingehängte `EntrySurface` (Fenster oder Seite, nie
beide zugleich, weil das Fenster bei jedem Seitenwechsel schliesst und auf der Seite kein
«+ Neu» erreichbar ist).

```ts
export interface DictationSurfaceHandle {
  /** Auf die Art Diktat wechseln (synchron), danach `reopen()`. */
  showDictation(): void
  /** Reaktiv: eingehängt und Art Diktat gewählt. */
  isShowingDictation(): boolean
}
export function registerDictationSurface(handle: DictationSurfaceHandle): () => void
export const dictationSurfaceOpen: ComputedRef<boolean> // handle?.isShowingDictation() ?? false
export function openDictation(): void
// eingehängt → handle.showDictation(); sonst openNewEntry('dictation', {})
```

- `useDictation.reportOutcome` bleibt unverändert: Meldung nur, wenn `dictationSurfaceOpen` falsch
  ist; Aktion «Prüfen»/«Ansehen» ruft `openDictation`. Neu heisst das: Steht das Fenster oder die
  Seite auf «Aufgabe», erscheint die Meldung, und «Prüfen» wechselt dort auf «Diktat» (der Text
  der Zeile bleibt gemerkt, Abschnitt 6.6). Ist nichts offen, öffnet «Prüfen» am Computer das
  Fenster, auf dem Handy die Seite mit `?art=diktat`.
- Speichert gerade ein Formular, ist der Wechsel gesperrt; `showDictation()` tut dann nichts (die
  Meldung ist schon weg; die Prüfliste wartet weiter, der Punkt bleibt).
- `useDictation` braucht sonst keine Änderung.

### 5.6 Zustand in `EntrySurface`

| Ref          | Bedeutung                                                                           |
| ------------ | ----------------------------------------------------------------------------------- |
| `kind`       | gewählte Art (`EntryKind`); Start: `availableKind(initialKind, dictationVisible)`   |
| `expanded`   | «Mehr Felder» offen; gilt für Aufgabe, Besorgung, Sendung; Start `false`            |
| `lineText`   | Text der Zeile                                                                      |
| `entryText`  | zuletzt gemerkter Titel ausserhalb des Diktats (Abschnitt 6.6)                      |
| `formInputs` | `shallowRef<DialogInputs \| null>`: nur beim Aufklappen und beim Wechsel neu gebaut |
| `formKey`    | Zähler; jedes Aufklappen hängt ein frisches Formular ein                            |
| `unresolved` | Hinweise beim Aufklappen (nicht übernommene Läden, Fehler der Kurzschrift)          |

Props: `surface: 'dialog' | 'page'`, `initialKind: EntryKind`, `context: NewEntryContext`. Emits:
`close` (abbrechen, nichts angelegt), `done` (etwas angelegt bzw. Prüfliste übernommen und
geschlossen). Expose: `focusTarget(): HTMLElement | null` (das Feld für den ersten Fokus nach
Abschnitt 9.2, ohne selbst zu fokussieren) und `busy(): boolean` (Speichern oder Übernehmen
läuft). Slot `vorne` (Inhalt vor dem Umschalter: im Fenster `h2` und X, auf der Seite die
Kopfleiste) und Prop `stickyHead` (Abschnitt 13.1). Die Diktat-Bausteine bekommen ihr Layout über
die Prop `layout` (`dialog` bzw. `page`); ein eigener Injection-Key ist nicht nötig. Der Inhalt ist
`role="tabpanel"` mit `aria-labelledby` auf den gewählten Reiter, die Reiter zeigen mit
`aria-controls` darauf (`entryTabId`).

Auf der Seite schreibt jeder Wechsel der Art die Query nach (`router.replace({ query: { ...query,
art } })`), damit ein Neuladen dieselbe Art zeigt (`scrollBehavior` gibt bei gleichem Namen
`false`, es springt nichts).

---

## 6. Kurzschrift und «Mehr Felder»

### 6.1 Zeile (`ShorthandLine.vue`)

Übernimmt aus `QuickCapture` unverändert: Platzhalter («Neue Aufgabe …», «Milch 2l @coop bis fr»,
«abholen @post bis 12.12.»), `aria-label` («Titel der Aufgabe», «Artikel in Kurzschrift»,
«Sendung in Kurzschrift»), `ShorthandPreview` bei Besorgung und Sendung, Fehlerzeile, Enter legt
an (`form @submit.prevent`).

Knöpfe darunter: **«Mehr Felder»** (`variant="outline"`, `aria-expanded="false"`,
`aria-controls` auf den Formularbereich) und **«Anlegen»** (primär, `type="submit"`, gesperrt bei
leerer Zeile, `loading` während des Anlegens). **Entscheid:** «Mehr Felder» geht auch mit leerer
Zeile (dann ein leeres Formular); «Details …» war bisher ohne Text gesperrt, aber «ausführlich
geht auch» heisst auch: gleich ins Formular.

Direktes Anlegen (`useShorthandCapture`, Logik aus `QuickCapture` wörtlich übernommen):

- Aufgabe: `createTask({ title, tagIds: [context.tagId]? })`, Meldung «Aufgabe angelegt».
- Besorgung: Kurzschrift-Fehler blockieren; unbekannte Läden werden **jetzt** angelegt
  (nacheinander, 409 → neu laden und erneut suchen); mehrdeutige fallen weg; Meldung «Auf die
  Einkaufsliste gesetzt» mit «Rückgängig» bzw. «Wieder auf die Liste gesetzt».
- Sendung: wie heute (`planTask` bei «liegt bereit» und Rücksendung/Verschicken mit Ort); Meldung
  «Sendung erfasst» mit Zusatz und «Rückgängig».
- Danach: `rememberKind(kind)`, Zeile leeren, `emit('done')` → Fenster schliesst bzw. Seite geht
  zurück. Fehler: Fehlerzeile, nichts schliesst.

### 6.2 Aufklappen: wie Erkanntes ins Formular kommt

Neu reine Funktionen in `lib/quick-capture.ts` (ohne Anlegen, ohne Netz):

```ts
export interface Expansion<T> {
  draft: T
  /** Was nicht übernommen wurde, als Satz für die Hinweiszeile. */
  notes: string[]
}

/** Besorgung: Name, Menge, «bis», nur eindeutig **bekannte** Läden. */
export function itemExpansion(
  text: string,
  today: PlainDate,
  shops: ShopDto[],
): Expansion<CreateProcurementItemRequest>

/** Sendung: Art, Richtung, Titel, Händler/Ort nur wenn bekannt, Daten, Sendungsnummer, Ersatz, planTask. */
export function shipmentExpansion(
  text: string,
  today: PlainDate,
  shops: ShopDto[],
  now: Date,
): Expansion<ShipmentDraft>

/** Gemeinsam mit dem direkten Anlegen: Entwurf aus geparster Kurzschrift und aufgelösten Ids. */
export function itemRequestFrom(
  parsed: ParsedItemShorthand,
  shopIds: string[],
): CreateProcurementItemRequest
export function shipmentDraftFrom(
  parsed: ParsedShipmentShorthand,
  ids: { shopId: string | null; placeId: string | null },
  now: Date,
): ShipmentDraft
```

`useShorthandCapture` benutzt `itemRequestFrom`/`shipmentDraftFrom` nach dem Auflösen (mit
Anlegen); die Expansionen benutzen sie mit `resolveShopQuery(…).kind === 'MATCH'`.

| Art       | Ins Formular                                                                                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Aufgabe   | `dialogInputsFor('task', context, lineText)`: ganzer Text als Titel, Tag aus dem Kontext.                                                                                            |
| Besorgung | `{ kind: 'item', draft: itemExpansion(…).draft }` (Name, Menge, «bis», bekannte Läden in Reihenfolge). Kurzschrift-Fehler blockieren nicht (wie «Details …»), sie stehen in `notes`. |
| Sendung   | `{ kind: 'shipment', draft: shipmentExpansion(…).draft }`; `ShipmentDialog` liest `kind` aus dem Entwurf (`kindOfDraft`). Prop-Typ `draft` im Fenster: `ShipmentDraft`.              |

**Entscheid: Beim Aufklappen wird kein Laden angelegt.** Bisher legte «Details …» unbekannte
Läden sofort an; brach man danach ab, blieb ein Laden ohne Artikel zurück. «Angelegt wird erst
beim Speichern» gilt jetzt auch für Läden. Unbekannte und mehrdeutige `@`-Wörter stehen als
Hinweis über dem Formular, zum Beispiel «Laden ‹Migrolino› gibt es noch nicht – im Formular unter
‹Laden› als neuen Laden anlegen.» bzw. «‹@co› passt auf mehrere Läden – im Formular wählen.».
`ShopSelect` kann neue Läden schon selbst anlegen. (Alternative, falls das stört: beim Aufklappen
wie bisher anlegen; dann aber dokumentiert als Ausnahme.)

Ablauf «Mehr Felder»:

1. `formInputs` aus der Tabelle bauen, `notes` setzen, `formKey += 1`, `expanded = true`.
2. Die Zeile wird **ausgeblendet** (nicht gelöscht: `lineText` bleibt unverändert stehen), an
   ihrer Stelle oben der Knopf **«Weniger Felder»** (`aria-expanded="true"`) mit der kleinen Zeile
   «Kurzschrift: ‹Milch 2l @coop bis fr›» (abgeschnitten, nur Lesen), darunter die Hinweise,
   darunter `EntryForm`.
3. Fokus: mit Maus oder Trackpad oder bei offener Tastatur ins erste Feld des Formulars (Titel
   bzw. Name); sonst auf «Weniger Felder». Das Formular trägt die Knöpfe «Abbrechen» und
   «Anlegen» seines Dialogs.

**Warum die Zeile nicht aktiv neben dem Formular bleibt:** Zwei Eingaben für denselben Titel
müssten sich gegenseitig nachführen; jedes neue Parsen überschriebe, was im Formular von Hand
korrigiert wurde. Aufgeklappt ist das Formular die einzige Quelle.

### 6.3 Zuklappen («Weniger Felder»)

- Das Formular wird ausgehängt, `formInputs = null`, `expanded = false`; die Zeile erscheint mit
  **ihrem Text von vor dem Aufklappen**. Änderungen im Formular gehen verloren, auch ein dort
  geänderter Titel. **Entscheid**, Begründung: Ein Rückschreiben des Formulartitels in die Zeile
  löschte die Kurzschrift-Teile («@coop bis fr»), die das Formular in eigene Felder gelegt hat;
  die Zeile wäre danach falsch.
- Hat das Formular Änderungen (`isDirty()`, Abschnitt 6.5), fragt
  `window.confirm('Die Angaben im Formular gehen verloren.')` (Muster wie «Neu aufteilen»). Nein
  → nichts geschieht.
- Während des Speicherns gesperrt.
- Fokus danach in die Zeile.

### 6.4 Termin

Keine Zeile, kein «Mehr Felder»: `EntryForm` mit `dialogInputsFor('event', context, entryText)`
(Titel, Tag, `day`). `expanded` spielt keine Rolle.

### 6.5 `isDirty()` der vier Dialoge

Neu in `defineExpose`: `isDirty(): boolean`, `true`, wenn der Formularzustand vom Stand direkt
nach dem Befüllen abweicht (JSON-Vergleich eines Schnappschusses; `TaskDialog`/`EventDialog` nach
dem `watch` auf `open`, `ItemDialog` beim Setzen von `initialized`, `ShipmentDialog` nach
`fillFromDraft`). Nur für «Weniger Felder»; Schliessen des ganzen Fensters fragt wie bisher nicht.

### 6.6 Wechsel der Art: was mitwandert

Regeln (rein, `lib/new-entry.ts`):

```ts
/** Der Titel, der beim Verlassen einer Art gemerkt wird; `null` für Diktat (nichts merken). */
export function textOnLeave(
  kind: EntryKind,
  state: { expanded: boolean; lineText: string; formTitle: string },
): string | null
// dictation → null; event → formTitle; Kurzschrift-Arten → expanded ? formTitle : lineText
```

- Beim Verlassen: `const t = textOnLeave(…)`; ist `t !== null`, wird `entryText = t`.
- Beim Betreten:
  - Diktat: Feld und Prüfliste wie im Datensatz; `entryText` bleibt unberührt.
  - Termin: Formular mit `dialogInputsFor('event', context, entryText)`.
  - Kurzschrift-Art, zugeklappt: `lineText = entryText` (wörtlich, wie heute zwischen den Reitern
    der Schnellerfassung).
  - Kurzschrift-Art, aufgeklappt (`expanded` bleibt beim Wechsel stehen): Formular mit
    `dialogInputsFor(kind, context, entryText)`; `lineText = entryText`, `notes` leer.
- Nicht während des Speicherns (Umschalter gesperrt) und nicht während `dictation.committing`.
- Verlassen des Diktats beendet eine laufende Aufnahme (`dictation.voice.stop()`); Betreten ruft
  `dictation.reopen()`.

**Entscheid: Diktat-Text und Titel vermischen sich nie.** Begründung: Der Diktat-Text ist ein
Abschnitt (`DRAFT`) im Gerätespeicher mit eigener Lebensdauer (Warteschlange, Aufteilen kostet,
Stufe 2); ein Titel, der dort hineinwandert, erzeugte einen Abschnitt, den niemand wollte. Ein
Diktat ist mehrere Einträge in einem Text; als Titel einer Aufgabe wäre es falsch und verschwände
zugleich aus dem gesicherten Abschnitt. Deshalb merkt sich die Oberfläche den Titel neben dem
Diktat: Aufgabe «Milch» → Diktat → Aufgabe zeigt wieder «Milch», und das Diktat-Feld behält seinen
Text.

---

## 7. Formulare eingebettet

### 7.1 Prop `embedded` der vier Dialoge

`TaskDialog`, `EventDialog`, `ItemDialog`, `ShipmentDialog` bekommen `embedded?: boolean`
(Vorgabe `false`; ohne die Prop ändert sich nichts). `ItemDialog`/`ShipmentDialog` reichen es an
`ProcurementDialogFrame` (`embedded?: boolean`) weiter. Eingebettet gilt:

| Thema         | Eingebettet                                                                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Hülle         | Kein `fixed inset-0`, kein Hintergrund, kein `role="dialog"`/`aria-modal`, kein `@click.self`; ein einfaches `div` im Fluss.                                             |
| Karte         | Ohne Rahmen, Schatten, Rundung, eigene Höhe und eigenes Scrollen (`overflow-y-auto` und `max-h-dvh` weg): scrollen tut das Fenster bzw. die Seite.                       |
| Kopf          | Keine Überschrift, kein Schliessen-X (beides hat das Fenster bzw. die Seite). `TaskDialog`/`EventDialog`: «Aus Vorlage …» bleibt, rechts ausgerichtet über dem Formular. |
| Fokusfalle    | `useModalFocus(root, { open: () => !props.embedded })`: eingebettet keine eigene Falle, keine Scroll-Sperre; die Falle hat das Fenster.                                  |
| Escape        | `ProcurementDialogFrame` legt eingebettet **kein** Token auf seinen Escape-Stapel und hört nicht auf `keydown`.                                                          |
| Fuss          | `ProcurementDialogFrame`: Fuss im Fluss (`border-t pt-3`, ohne `safe-area`), nicht fest unten. `TaskDialog`/`EventDialog`: Knöpfe wie bisher am Ende des Formulars.      |
| Ereignisse    | Unverändert: `saved` (vor `close`), `close`. «Abbrechen» → `close` → die Oberfläche bricht ab (Fenster zu bzw. Seite zurück).                                            |
| Folge-Dialoge | Unverändert als echte Fenster darüber (Serien-Rückfrage, verknüpfte Aufgabe aus der Sendung usw.): sie sind nicht eingebettet und haben Falle und Sperre wie immer.      |
| `autofocus`   | Bleibt am Titel bzw. Namen; das Setzen übernimmt die Oberfläche (Abschnitt 11).                                                                                          |

### 7.2 `EntryForm.vue`

Rendert genau einen der vier Dialoge mit `embedded`, `:open="true"`, ohne Bestand (`task`/`event`
`null`, `itemId`/`shipmentId` `null`) und den Eingaben aus `formInputs`; `:key="formKey"`.
Expose: `entryTitle()`, `isSaving()`, `isDirty()` (durchgereicht). Emits `saved` (→
`rememberKind`, dann `done`) und `close` (→ `close` der Oberfläche).

Reihenfolge `saved` vor `close`: Die Oberfläche merkt `saved` und behandelt das folgende `close`
als `done`, nicht als Abbrechen (Muster `detailSaved` aus `QuickCapture`).

---

## 8. Detail-Dialoge der Prüfliste auf dem Handy

### 8.1 Entscheid: Vollbild über der Seite, nicht Unterseite

Die Details («Details …» einer Karte) bleiben **Fenster über der Seite** (wie heute über dem
Blatt und am Computer über dem Fenster), jetzt mit Scroll-Sperre, die auf iOS hält (Abschnitt
10), und angepasst an den sichtbaren Ausschnitt (8.3). Android-Zurück schliesst nur sie (8.2).

Begründung, warum das robuster ist als eine Unterseite (`/erfassen/karte/:id`):

1. **Ein Weg für alle Geräte.** Am Computer liegen die Details ohnehin als Fenster über dem
   Fenster. Eine Unterseite nur auf dem Handy hiesse zwei Wege für dieselbe Bearbeitung, beide
   müssten Entwurfsmodus, `adopt` und Rückfokus können.
2. **Der Zustand bleibt, wo er ist.** `DictationReview` hält den Stand der Karte beim Öffnen
   (`details.draft`), damit eine Neuprüfung im Hintergrund das Formular nicht zurücksetzt, und
   rechnet den Patch dagegen (`adopt(entryId, draft, opened.draft)`). Eine Unterseite hängte
   `DictationReview` aus; dieser Stand müsste in die Adresse oder in einen weiteren modulweiten
   Speicher.
3. **Keine Tieflinks auf Gerätedaten.** Eine Karte lebt nur im Gerätespeicher (IndexedDB, lädt
   asynchron). Eine Adresse `/erfassen/karte/x` nach einem Neuladen, Wechsel des Mandanten oder
   nach «Übernehmen» in einem anderen Tab zeigte ins Leere.
4. **Die Ursache wird zentral behoben.** Das Rutschen kommt von der fehlenden Scroll-Sperre und
   vom Tastatur-Versatz (Abschnitt 2); beides gilt für jedes Fenster der App und wird in
   `useModalFocus` für alle behoben, wie der Nutzer es auch allgemein verlangt.

### 8.2 Zurück schliesst die Details (nur auf der Seite)

`DictationReview` mit `layout="page"`:

- `openDetails(entryId)` setzt zusätzlich `router.push({ query: { ...route.query, karte: entryId } })`.
- `watch(() => route.query.karte)`: Verschwindet der Parameter oder zeigt er auf eine andere
  Karte, während Details offen sind (Android-Zurück, Browser-Zurück, auch nach einem «Vorwärts»
  auf einen alten Eintrag), → `closeDetails()` ohne weitere Navigation.
- Fokus beim Öffnen: mit feinem Zeiger ins erste Feld, auf Touch auf den Dialog selbst (sonst
  ginge die Tastatur ungefragt auf und verdeckte das halbe Vollbild).
- `closeDetails()` aus dem Dialog (X, «Abbrechen», «In Prüfliste übernehmen», Escape): steht
  `karte` in der Query → `router.back()` (der `watch` schliesst dann), sonst direkt schliessen.
- Die Duplikat-Vorschau bekommt das gleiche Muster nicht (nur Lesen, ein Tipp schliesst sie).
- Im Fenster (`layout="dialog"`) bleibt alles wie heute, ohne Query.

### 8.3 Vollbild-Fenster und Tastatur (`useViewportFit`)

```ts
/** Stil für die äussere `fixed`-Hülle eines Vollbild-Fensters unter `sm`. */
export function useViewportFit(): ComputedRef<Record<string, string> | undefined>
// unter `sm` und keyboardLikelyUp(inset): { top: `${offsetTop}px`, bottom: 'auto', height: `${viewportHeight}px` }
// sonst undefined
```

Benutzt von `TaskDialog`, `EventDialog` und `ProcurementDialogFrame` (nicht `narrow`, nicht
`embedded`). Damit endet das Fenster über der Tastatur: Bei `TaskDialog`/`EventDialog` erreicht
man «Speichern» bzw. «In Prüfliste übernehmen» durch Scrollen im Fenster, beim Rahmen steht der
Fuss sichtbar über der Tastatur. Grundlage ist `useKeyboardInset` (`visualViewport`); ohne ihn
ändert sich nichts. `useKeyboardInset` gilt damit nicht mehr «nur im Blatt und im Dialog»
(Stufe 2, A.2); der Kommentar dort wird nachgeführt.

---

## 9. Das Fenster am Computer (`NewEntryDialog.vue`)

### 9.1 Aufbau

- Hintergrund `fixed inset-0 z-50 flex justify-center bg-black/40 p-4`, `items-center`; mit
  Bildschirmtastatur (iPad) `items-start` und `padding-top: 16px + offsetTop` (Logik aus
  `DictationDialog`, `useKeyboardInset`, `keyboardLikelyUp`).
- Feld `role="dialog"`, `aria-modal="true"`, `aria-labelledby` auf `h2` «Neu erfassen»
  (`tabindex="-1"`), `tabindex="-1"`, `flex w-full max-w-2xl flex-col rounded-xl border bg-card
shadow-lg`.
- **Höhe:** Diktat, Termin und aufgeklappte Formulare fest `h-[min(44rem,85dvh)]` (Diktat
  springt nicht zwischen Feld und Prüfliste, Formulare scrollen innen); zugeklappte Zeile
  `max-h-[85dvh]` mit natürlicher Höhe. **Entscheid:** Das Fenster wächst beim Aufklappen und beim
  Wechsel zwischen Zeile und Diktat; die Breite bleibt immer gleich. Eine feste Höhe auch für die
  eine Zeile wäre ein grosses leeres Fenster.
  Mit iPad-Tastatur: `height: min(44rem, viewportHeight − 32px)`.
- Kopf: `h2` und Schliessen-X (44 px, `aria-label` «Schliessen»), darunter der Umschalter.
  Inhalt `flex min-h-0 flex-1 flex-col`; Diktat mit `DictationPanel layout="dialog"` (wie heute im
  Dialog), sonst ein Scrollbereich `overflow-y-auto overscroll-contain px-4 pb-4`.
- Nicht teleportiert, `z-50` in `#app`. Die Details-Dialoge und die Duplikat-Vorschau hängen wie
  bisher am Ende von `body` und liegen darüber (Stufe 2, A.1, Stapelung unverändert).
- In `AppShell` wie heute: `<NewEntryDialog v-if="newEntry" :key="newEntry.id" :request="newEntry"
@close="closeNewEntry" />`, vor dem `ProcurementDialogHost`.

### 9.2 Fokus

- `useModalFocus(panel, { initialFocus: () => surface.focusTarget() ?? heading, returnFallback: () =>
request.returnTo })`:
  - Diktat ohne Karten → Textfeld (`focusTarget`); Diktat mit Karten → `h2`.
  - Kurzschrift zugeklappt → Zeile.
  - Termin und aufgeklappt → Titel bzw. Name, aber nur mit feinem Zeiger oder wenn der
    Stellvertreter die Tastatur hält (Abschnitt 11.2); sonst `h2`.
- Fokusfalle wie bei allen Fenstern; der Umschalter gehört zum Kreis, die eingebetteten Formulare
  auch (sie haben keine eigene Falle).
- Wechsel per Tastatur (Enter, Leertaste) → Fokus auf den gewählten Reiter; per Klick → in das
  erste Feld der neuen Art (wie bei «+ Neu» heute).
- Verschwindet das fokussierte Element (Feld beim Warten, Prüfliste nach dem Aufteilen,
  Formular beim Zuklappen) → `h2` (Muster aus `DictationDialog`).
- Schliessen → zurück auf `returnTo` («+ Neu»); über eine Meldung geöffnet, ist deren Knopf weg →
  der `NewEntryButton` der Ansicht (`[data-testid="new-entry"]`, sichtbar), sonst nichts.

### 9.3 Escape und Schliessen

- Escape am Dokument, solange offen (Logik aus `DictationDialog.onDocumentKeydown`): nur wenn
  dieses Fenster das oberste offene ist (`topModalDialog()` liegt in ihm), Fokus im Fenster, in
  den Meldungen oder auf `body`; nie während einer Komposition, nie wenn die Taste schon
  verbraucht ist (`defaultPrevented`). Gilt für **alle fünf Arten**.
- Klick daneben schliesst (nur wenn der Druck auch daneben begann).
- Schliessen: `dictation.voice.stop()`, `dictation.flush()`, Fenster zu. Eine Prüfliste bleibt im
  Datensatz (Punkt am «+ Neu»).
- Nicht während des Speicherns eines Formulars (X, Escape und Klick daneben tun dann nichts).
  Grund: wie beim Umschalter, sonst ginge «gespeichert» verloren.

---

## 10. Scroll-Sperre (alle Fenster)

### 10.1 Wo

In `useModalFocus`, dort wo heute die Dokument-Griffe an- und abgemeldet werden: erstes offenes
Fenster → `lockScroll()`, letztes geschlossen → `unlockScroll()`. Damit gilt sie für **jedes**
Fenster mit `useModalFocus` (vier Dialoge, Besorgen-Rahmen, Details, Duplikat-Vorschau,
Serien-Rückfrage, «Mehr»-Blatt, «Neu erfassen»), gezählt und verschachtelt. Eingebettete Formulare
(`open: () => false`) sperren nicht. Die Seite `/erfassen` sperrt nicht (sie ist kein Fenster).
Ebenso nicht die Rückfrage «Einkauf abschliessen» im Ladenmodus: Sie ist nicht modal, die Liste
darunter muss scrollbar bleiben (Option `lockScroll: false` von `useModalFocus`).

### 10.2 Wie (`lib/scroll-lock.ts`, `useScrollLock.ts`)

```ts
export type ScrollLockMode = 'FIXED' | 'OVERFLOW'
// schmal oder Touch-Gerät → FIXED, breit mit Maus oder Trackpad → OVERFLOW
export function scrollLockMode(wide: boolean, coarse?: boolean): ScrollLockMode

export interface ScrollLockEnv {
  html: { style: CSSStyleDeclarationLike }
  body: { style: CSSStyleDeclarationLike }
  scrollX(): number
  scrollY(): number
  scrollTo(x: number, y: number): void
  scrollbarWidth(): number // innerWidth − documentElement.clientWidth
  location(): string // nur pathname: `?karte=` derselben Seite ist kein Seitenwechsel
}
export function createScrollLock(
  env: ScrollLockEnv,
  mode: () => ScrollLockMode,
): { lock(): void; unlock(): void; suspend(): void; resume(): void; depth(): number }
```

- **FIXED (unter `md` und auf jedem Touch-Gerät, `(pointer: coarse)`, auch iPhone quer und
  iPad):** Position merken; `body`: `position: fixed; top: −y px; left: 0; right: 0; width:
100%`; `html`: `overflow: hidden; overscroll-behavior: none`. Das ist der Weg, der auf iOS
  hält: Ein blosses `overflow: hidden` verhindert dort nicht, dass Safari die Seite beim
  Fokussieren eines Felds im Fenster verschiebt. **Kein** `overflow: hidden` auf `body`: Neben
  `html { overflow: hidden }` würde `body` sonst selbst zum Scroll-Container, so hoch wie der
  ganze Inhalt, und klebende Elemente (Telefon-Kopfzeile, Kopf und Leiste der Seite) fielen an
  ihre natürliche Stelle.
- **OVERFLOW (breit mit Maus oder Trackpad):** `html`: `overflow: hidden`, `body`: `padding-right` = Breite der
  Bildlaufleiste (nur wenn > 0), damit nichts seitlich springt. Kein `position: fixed`, weil die
  klebende Seitenleiste (`md:sticky`) sonst hinter dem Hintergrund um die Scrollhöhe nach oben
  springen würde.
- **Zurücksetzen:** genau die vorherigen Inline-Stile (gemerkt beim Sperren), dann bei FIXED
  `scrollTo(x, y)` (sofort, ohne Animation). **Nicht**, wenn sich `location()` seit dem Sperren
  geändert hat: Ein Seitenwechsel schliesst Fenster (etwa «Neu erfassen»), und der Router setzt
  die neue Seite selbst nach oben; ein Zurückscrollen auf die alte Höhe käme ihm in die Quere.
- Gezählt: nur die erste Sperre setzt Stile, nur die letzte Freigabe setzt zurück; ein
  überzähliges `unlock()` tut nichts.
- **Seitenwechsel bei offenem Fenster** (Android-Zurück, Meldung «Prüfen», Link aus einem
  Dialog): Ein eigener `router.beforeEach` ruft bei geändertem Pfad `suspend()` auf (Stile
  zurück, alte Position wiederherstellen, Zähler behalten). So merkt sich der Router die echte
  Position der alten Seite (unter FIXED wäre `scrollY` 0) und kann die neue setzen. Wird der
  Wechsel abgebrochen, sperrt `afterEach` mit `resume()` wieder. Ein Fenster, das über den Wechsel
  offen bleibt, hält danach keine Sperre mehr; seine Freigabe zählt nur herunter. Grenze: Bei
  Browser-Zurück (`popstate`) merkt sich der Router die alte Position schon vor den Wächtern; ein
  späteres «Vorwärts» landet dann oben.
- **Router:** `scrollBehavior` gibt bei gleichem Routennamen `false` zurück (`erfassen` →
  `erfassen`, also `?art=` und `?karte=`); sonst setzte der Router beim Zurück aus den Details eine
  gemerkte Position gegen die Wiederherstellung der Sperre.

### 10.3 Grenzen

- FIXED auf breiten Touch-Geräten (iPad, iPhone quer): Die klebende Seitenleiste steht in einem
  festen `body`; ohne `overflow` an `body` bleibt sie stehen. Im Browser zu prüfen (Gerät bzw.
  Touch-Emulation).
- `overscroll-behavior: contain` bleibt an den inneren Scrollbereichen (Prüfliste), damit ein
  Wischen am Ende nicht auf `body` durchschlägt.

---

## 11. Fokus und Tastatur auf dem Handy

### 11.1 Seite

- `CaptureView` setzt den Fokus in `onMounted` (nach `nextTick`) über `surface.focusTarget()`
  (bei gehaltener Tastatur mit `claimKeyboard`):
  - Hält der Stellvertreter die Tastatur (11.2) → in das Zielfeld (Zeile bzw. Diktat-Feld).
  - Feiner Zeiger (Tastatur am iPad unter `md`, schmales Fenster am Computer) → Zielfeld wie im
    Fenster.
  - Sonst → `h1` «Neu erfassen» (`tabindex="-1"`, ohne Rahmen), damit Bildschirmleser die Seite
    ansagen und keine Tastatur aufgeht.
- Die Seite scrollt selbst (Dokument), keine inneren Scrollbereiche ausser dem Diktat-Textfeld.
  `DictationPanel`, `DictationCapture` und `DictationReview` mit `layout="page"`:
  - Panel: Liste wartender Texte ohne `max-h-[45%]` und ohne eigenes Scrollen.
  - Capture: Grösse wie bisher im Blatt (`rows` 8, `min-h-36`).
  - Review: Liste ohne `overflow-y-auto`; die Leiste mit «n übernehmen» und Fehler klebt unten
    (`sticky bottom-0 bg-card border-t pb-[calc(0.75rem+env(safe-area-inset-bottom))]`) und rückt
    mit offener Tastatur um `inset` nach oben (`:style="{ bottom: inset + 'px' }"`,
    `useKeyboardInset`), damit sie über der Tastatur bleibt, wenn man «+ Noch etwas diktieren»
    tippt. Ohne Tastatur gilt der `safe-area`-Abstand, mit Tastatur nicht.
  - `reveal()` (`scrollIntoView`) wirkt auf das Dokument; unverändert.
- Zeile und «Anlegen» stehen oben, also über der Tastatur; eingebettete Formulare haben ihre
  Knöpfe am Ende und sind durch Scrollen erreichbar (iOS lässt das Dokument bei offener Tastatur
  bis zum Ende scrollen).

### 11.2 Tastatur sofort: Stellvertreter (`useKeyboardHandoff`)

iOS öffnet die Bildschirmtastatur nur, wenn ein Feld **im selben Tipp** fokussiert wird. Nach
einem Seitenwechsel (die Seite hängt erst nach dem Tipp ein) geht sie nicht von selbst auf.
Bisher löste das das Blatt, indem es immer gerendert blieb; das entfällt.

**Es gibt einen gangbaren Weg, und er wird gebaut:** ein **Fokus-Stellvertreter**.

```ts
/** Im Tipp, synchron: ein unsichtbares Textfeld fokussieren; iOS öffnet die Tastatur. */
export function primeKeyboard(): void
/** Hält der Stellvertreter gerade den Fokus? */
export function keyboardPrimed(): boolean
/** Fokus vom Stellvertreter ins echte Feld; iOS lässt die Tastatur dabei offen. */
export function claimKeyboard(target: HTMLElement | null): void
```

- Der Stellvertreter ist ein `input type="text"`, einmal lazy an `body` gehängt: `position:
fixed; top: 0; left: 0; width: 1px; height: 1px; opacity: 0; font-size: 16px` (unter 16 px
  zoomt iOS), `data-focus-proxy`, `aria-label` «Neu erfassen», `tabindex="-1"`, `autocomplete`
  und `autocorrect` aus. **Nicht** `readonly` und nicht `display: none` (dann öffnet iOS nichts).
- `openNewEntry` ruft `primeKeyboard()` nur bei reiner Touch-Bedienung (`(pointer: coarse)` und
  nicht `(any-pointer: fine)`, wie `submitKeyModeOf`) und wenn `wantsKeyboard(kind, hasCards)`.
- `claimKeyboard(target)`: fokussiert `target` (ohne Scrollen, `preventScroll: true`) bzw. gibt
  bei `null` den Fokus frei (`blur`). Beim Übergang von einem fokussierten Feld in ein anderes
  lässt iOS die Tastatur offen.
- **Sicherheitsnetz:** Nach 1500 ms ohne `claimKeyboard` wird der Stellvertreter geleert und
  verliert den Fokus (Seite lud nicht, Fehler). Getipptes im Stellvertreter (sehr schnelle
  Finger) wird beim Übergeben ins Zielfeld übernommen (`target.value` vorne ergänzen und
  `input`-Ereignis auslösen) – nur wenn das Zielfeld leer ist.
- `useModalFocus`: `focusOutside()` übergeht `[data-focus-proxy]` (gilt als «nichts fokussiert»),
  sonst würde der Stellvertreter zum Rückkehrziel des Fensters. Das Fenster bekommt sein Ziel
  über `returnFallback` (`request.returnTo`).
- Auch fürs iPad-Fenster (ab `md`, Touch): Das Fenster hängt erst nach dem Tipp ein; ohne
  Stellvertreter ginge dort die Tastatur nicht mehr auf, wie es `DictationDialog` mit «bleibt
  gerendert» noch erreichte. Ein Mechanismus für beide Fälle.

**Grenzen und Rückfall:** Das Verhalten ist nicht vertraglich zugesichert (WebKit könnte es
ändern) und lässt sich im Desktop-Browser nicht prüfen. Fällt es weg oder macht es Ärger, wird nur
`primeKeyboard()` abgeschaltet; dann gilt die bekannte iOS-Grenze: Auf der Seite tippt man ins
Feld, und die Tastatur geht auf. Das ist hingenommen (Leitplanke). Android braucht den
Stellvertreter nicht, er schadet dort aber nicht (Chrome öffnet die Tastatur auch bei
programmatischem Fokus).

---

## 12. Meldungen und Tieflinks

| Auslöser                                                       | Computer (ab `md`)                                                   | Handy                                                                                           |
| -------------------------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| «Diktat aufgeteilt» → «Prüfen», «nicht aufgeteilt» → «Ansehen» | Fenster offen → auf Diktat wechseln; sonst Fenster mit Diktat öffnen | Seite offen → auf Diktat wechseln (`replace` `art=diktat`); sonst `push` `/erfassen?art=diktat` |
| Meldung erscheint überhaupt?                                   | nur wenn nicht schon «Diktat» gezeigt wird (`dictationSurfaceOpen`)  | ebenso                                                                                          |
| Kürzung (`truncated`), Kurzschrift-Meldungen, «Rückgängig»     | unverändert (`NoticeToasts` in der Shell, über allem)                | unverändert; nach dem Zurück auf der vorherigen Ansicht sichtbar                                |
| Adresse `/erfassen?art=…&tag=…&datum=…` direkt geöffnet        | Seite in der Shell (mit Seitenleiste)                                | Seite                                                                                           |
| `/erfassen?karte=…` neu geladen                                | `karte` wird entfernt (`replace`)                                    | ebenso                                                                                          |

Der Punkt «bereit zur Prüfung» (`dictation.hasCards`): am `NewEntryButton` (ab `md`) und am
`CaptureButton` (unter `md`), beide mit dem `aria-label`-Zusatz «Diktat bereit zur Prüfung».
`CaptureButton`: `aria-label` «Neu erfassen» bzw. «Neu erfassen, Diktat bereit zur Prüfung»
(bisher «Schnell erfassen»), `aria-haspopup` entfällt (es ist eine Navigation).

---

## 13. Zurück-Verhalten der Seite

- **«‹ Zurück»** (Knopf oben links, 44 px, `ChevronLeft` + Wort «Zurück») und **Escape** (nur
  wenn kein Fenster darüber liegt, nie während einer Komposition) rufen `leave()`.
- **`leave()`:** Gibt es einen App-Vorgänger (`window.history.state?.back` von vue-router ist
  gesetzt) → `router.back()`; sonst (Tieflink, neuer Tab) → `router.replace({ name: 'heute' })`.
  `scrollBehavior` stellt beim Zurück die gemerkte Position der vorherigen Ansicht wieder her
  (`saved`).
- **Android-Zurück, Browser-Zurück, Wischgeste:** normale Navigation weg von `/erfassen`.
  Wirkung wie Abbrechen.
- **Beim Verlassen** (`onBeforeUnmount` der Oberfläche, gilt für alle Wege): laufende Aufnahme
  beenden (`voice.stop()`), `dictation.flush()`. Kurzschrift-Text und offene Formulare gehen
  verloren, ohne Rückfrage (wie heute beim Schliessen des Blatts bzw. der Dialoge); der
  Diktat-Text bleibt im Gerätespeicher.
- **Während des Speicherns** (`busy`): «‹ Zurück» und Escape tun nichts, Browser- und
  Android-Zurück weist eine `onBeforeRouteLeave`-Wache ab (wie X, Escape und Klick daneben im
  Fenster). Sonst verschwände die Seite, bevor «angelegt» oder ein Fehler gemeldet werden kann.
- **Fokus nach dem Verlassen:** auf den runden Knopf (bzw. «+ Neu»), wenn er sonst auf `body`
  läge, ohne Scrollen; ein Bildschirmleser beginnt dann nicht wieder oben.
- **Belegt für Termin-Vorschläge:** `PendingEventHost` zeigt auf `/erfassen` keinen Vorschlag
  (die Seite ist kein Dialog, man steckt aber mitten in einer Eingabe); er geht zurück in die
  Liste (Abzeichen).
- **Meldungen** stehen auf der Seite unter dem klebenden Kopf, nicht über den Reitern.
- **Nach dem Speichern** (`done`): Meldung (aus dem jeweiligen Weg), dann `leave()`.
  Übernommene Prüfliste: `commit()` liefert `'CLOSED'` → `done` → `leave()`; bleiben Karten
  (Fehler, Teil übernommen), bleibt die Seite.
- **Details offen:** Zurück schliesst nur die Details (Abschnitt 8.2).
- **Bekannt:** Nach `router.back()` steht `/erfassen` als «Vorwärts» in der Geschichte; Vorwärts
  öffnet eine frische Erfassungsseite. Harmlos.
- Die vorherige Ansicht wird beim Zurück neu eingehängt (kein `KeepAlive`): Filter, Raster und
  Kalenderanker stehen in der Adresse und kommen wieder; flüchtiger Zustand (halb getippter Text
  im Erfassungsfeld der Einkaufsliste, waagrechte Scrollposition im Kanban) nicht. Siehe Risiken.

### 13.1 Seite in der Shell

`AppShell` liest `route.meta.vollseite`:

- Telefon-Kopfzeile (`md:hidden`-Header) nicht rendern.
- Seitenleiste/Bodenleiste: `max-md:hidden` (ab `md` bleibt die Seitenleiste).
- `main`: ohne `max-md:pb-[calc(4rem+…)]`.
- `CaptureButton` nicht rendern (zusätzlich zum Ladenmodus).

`CaptureView`-Aufbau:

```
<div class="mx-auto flex min-h-dvh w-full max-w-2xl flex-col">
  <EntrySurface surface="page" sticky-head …>
    <template #vorne>
      [‹ Zurück]  <h1 tabindex="-1">Neu erfassen</h1>
    </template>
  </EntrySurface>
</div>
```

`EntrySurface` mit `stickyHead` umschliesst Slot `vorne` und Umschalter mit `sticky top-0 z-30
border-b bg-background/95 backdrop-blur pt-[env(safe-area-inset-top)]`; der Inhalt folgt mit
`flex-1 px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]`.

**Entscheid:** Der Umschalter klebt mit der Kopfleiste oben (Art wechseln, ohne hochzuscrollen).
Ein klebender Kopf statt zweier übereinander, damit kein Versatz aus der Höhe der Leiste
berechnet werden muss. Im Fenster rendert `NewEntryDialog` `h2` und X im Slot `vorne`, ohne
`stickyHead` (der Kopf steht dort ohnehin fest über dem Scrollbereich).

---

## 14. Dateiliste

Neu:

- `docs/spec-erfassen.md` (diese Datei)
- `frontend/src/components/entry/EntrySurface.vue`
- `frontend/src/components/entry/ShorthandLine.vue`
- `frontend/src/components/entry/EntryForm.vue`
- `frontend/src/views/CaptureView.vue`
- `frontend/src/components/layout/CaptureButton.vue`
- `frontend/src/composables/useShorthandCapture.ts`
- `frontend/src/composables/useScrollLock.ts`
- `frontend/src/composables/useKeyboardHandoff.ts`
- `frontend/src/composables/useViewportFit.ts`
- `frontend/src/lib/scroll-lock.ts`, `frontend/src/lib/scroll-lock.spec.ts`

Geändert:

- `frontend/src/lib/new-entry.ts`, `new-entry.spec.ts`
- `frontend/src/lib/quick-capture.ts`, `quick-capture.spec.ts` (Expansionen, `…From`-Bausteine;
  `focusTarget`, `isSubmitKey`, `dictationTabVisible` bleiben; Kommentar «Schnellerfassung» →
  Erfassen)
- `frontend/src/composables/useNewEntry.ts`, `useNewEntry.spec.ts`
- `frontend/src/composables/useDictationSurface.ts`
- `frontend/src/composables/useModalFocus.ts` (Sperre, Stellvertreter)
- `frontend/src/composables/useKeyboardInset.ts` (nur Kommentar)
- `frontend/src/lib/focus-trap.ts` (nur Kommentar zu `isOpenDialog`: Blatt und Diktat-Dialog gibt
  es nicht mehr)
- `frontend/src/components/layout/NewEntryDialog.vue` (umgebaut)
- `frontend/src/components/layout/NewEntryKindPicker.vue`
- `frontend/src/components/layout/NewEntryButton.vue`
- `frontend/src/components/layout/AppShell.vue`
- `frontend/src/components/dictation/DictationPanel.vue`, `DictationCapture.vue`,
  `DictationReview.vue` (Layout `page`, `split`, Zurück für Details)
- `frontend/src/components/task/TaskDialog.vue`, `frontend/src/components/event/EventDialog.vue`,
  `frontend/src/components/procurement/ItemDialog.vue`, `ShipmentDialog.vue`,
  `ProcurementDialogFrame.vue` (`embedded`, `isDirty`, `useViewportFit`)
- `frontend/src/router/table.ts`, `table.spec.ts`
- `docs/spec-plus-neu.md`, `docs/spec-diktat.md`, `docs/spec-diktat-geraete-stufe2.md`,
  `docs/spec-diktat-stimme.md`, `docs/entwurf-diktat.md` (je ein Hinweis oben, Abschnitt 17),
  `README.md` (Absatz zu «+ Neu», Zeile 27)

Gelöscht:

- `frontend/src/components/layout/QuickCapture.vue`
- `frontend/src/components/dictation/DictationDialog.vue`

Nicht geändert: Ansichten (`TodayView`, `CalendarView`, `ProcurementView`, `TaskViewHeader`):
sie benutzen weiter `NewEntryButton` mit denselben Props. `ItemCaptureField` (Einkaufsliste),
Klick in einen Zeitslot, `ProcurementDialogHost`, `useDictation.ts`, Backend, `shared/`.

---

## 15. Pakete (nacheinander, dieselben Dateien)

1. **Grundlagen:** `lib/new-entry.ts`, `lib/scroll-lock.ts`, `lib/quick-capture.ts`
   (Expansionen), `useScrollLock`, `useKeyboardHandoff`, `useViewportFit`, `useModalFocus`
   (Sperre, Stellvertreter), Tests. Danach ist die Sperre für alle bestehenden Fenster schon aktiv.
2. **Einbettung:** `embedded`, `isDirty`, `useViewportFit` in den vier Dialogen und im Rahmen.
3. **Oberfläche:** `EntrySurface`, `ShorthandLine`, `EntryForm`, `useShorthandCapture`, Umschalter,
   `useNewEntry`, `useDictationSurface`, `NewEntryDialog`, `NewEntryButton`.
4. **Seite:** Route, `CaptureView`, `CaptureButton`, `AppShell` (Vollseite, Eintrag «Diktat» weg,
   `QuickCapture` und `DictationDialog` weg), Diktat-Bausteine `layout="page"`, Zurück für Details.
5. **Doku:** Hinweise, README.

Prüfbefehle (Wurzel `D:\Projects\Planner`, nach jedem Paket): `pnpm typecheck`; `pnpm lint`;
`pnpm test`; `npx prettier --check` auf die geänderten Dateien; Suche nach dem scharfen s in den
geänderten Dateien (muss 0 sein); `cd frontend && npx vite build`.

---

## 16. Tests

Vitest (Node, reine Logik; Komponententests stehen bewusst nicht im Umfang):

- **`lib/new-entry.spec.ts`:** `ENTRY_KINDS`-Reihenfolge (Diktat zuerst); `readLastKind` nimmt
  `dictation`, verwirft Unbekanntes; `writeLastKind` entfernt `planner.quickCapture.mode`, wirft
  nie; `kindForKey` mit vier und fünf sichtbaren Arten (umlaufend, `Home`/`End`, Diktat
  übersprungen wenn verborgen); `availableKind`; `entryRouteQuery`/`entryFromQuery` (Hin und
  zurück, leere Werte fallen weg, ungültige `art` → `null`, ungültiges `datum` fällt weg);
  `wantsKeyboard` (alle Arten, mit und ohne Karten); `textOnLeave` (Diktat `null`, Termin
  Formular, Kurzschrift zu/aufgeklappt).
- **`lib/quick-capture.spec.ts`:** `itemExpansion` (bekannter Laden übernommen, unbekannter und
  mehrdeutiger als Hinweis, Menge und «bis», Fehler der Kurzschrift als Hinweis, leerer Text);
  `shipmentExpansion` (EXPECTED/READY/RETURN/SEND, `planTask` wie beim direkten Anlegen, Ort nur
  bekannt, `readyAt` aus `now`); `itemRequestFrom` ohne `shops` bei leerer Liste.
- **`lib/scroll-lock.spec.ts`** (nachgebaute Umgebung): FIXED setzt und entfernt Stile, stellt die
  Position wieder her; OVERFLOW mit und ohne Bildlaufleiste; verschachtelt (zwei `lock`, ein
  `unlock` lässt gesperrt); überzähliges `unlock`; vorherige Inline-Stile bleiben erhalten; kein
  Zurückscrollen nach geänderter `location`.
- **`composables/useNewEntry.spec.ts`:** breit → `request` gesetzt, keine Navigation; schmal →
  `navigate` mit `{ name: 'erfassen', query }`; `'zuletzt'` aus dem Speicher (auch `dictation`);
  `registerEntryDefaults`/`openFromDefaults` (Getter beim Aufruf gelesen, Abmelden nur der
  eigenen Anmeldung, ohne Anmeldung `'zuletzt'`); ohne `configureNewEntry` schmal kein Absturz
  (nichts geschieht).
- **`router/table.spec.ts`:** Route `erfassen` mit `meta.vollseite` und Titel «Neu erfassen».
- Bestehende Tests (`focus-trap`, `dictation-*`, `useKeyboardInset`) laufen unverändert.

---

## 17. Doku nachführen

- **`docs/spec-plus-neu.md`:** Hinweis oben: «Abgelöst in Teilen durch `docs/spec-erfassen.md`
  (09.12.2026): Das Fenster hat einen eigenen Rahmen und die Art Diktat, Aufgabe/Besorgung/Sendung
  beginnen mit der Kurzschrift-Zeile, auf dem Handy gibt es kein «+ Neu» mehr (runder Knopf →
  Seite `/erfassen`); 3.1 (Dialoge im Slot `kopf`), 3.5 (Escape-Griff) und 3.6 sind überholt.»
- **`docs/spec-diktat.md`**, **`docs/spec-diktat-geraete-stufe2.md`:** Hinweis oben: «Blatt der
  Schnellerfassung (`QuickCapture`), Diktat-Dialog und Seitenleisten-Eintrag «Diktat» sind seit
  09.12.2026 durch das gemeinsame Erfassen ersetzt (`docs/spec-erfassen.md`): Fenster ab `md`,
  Seite `/erfassen` darunter. Überholt: 5.4 (Stufe 1), A.1 und die Oberflächen in B.8 (Stufe 2);
  Prüfliste, Warteschlange und Meldungen gelten weiter.»
- **`docs/spec-diktat-stimme.md`:** in 2.1 «grosses Feld (Blatt und Dialog)» → Hinweis «(Fenster
  und Seite, `docs/spec-erfassen.md`)».
- **`docs/entwurf-diktat.md`:** Hinweis oben, dass «Schnellerfassung» und «Blatt» jetzt «Erfassen»
  heissen.
- **`README.md`** Zeile 27: «+ Neu» öffnet am Computer und Tablet das Fenster «Neu erfassen» mit
  Diktat · Termin · Aufgabe · Besorgung · Sendung, auf dem Handy führt der runde Knopf auf die
  Seite «Neu erfassen»; Aufgabe, Besorgung und Sendung beginnen mit einer Zeile Kurzschrift,
  «Mehr Felder» zeigt das volle Formular (`docs/spec-erfassen.md`). «Schnellerfassung auf dem
  Handy» als eigener Weg entfällt im Satz.

---

## 18. Browser-Checkliste (Hauptsitzung)

Regeln: Nichts speichern (nur «Abbrechen», X, Escape, Zurück), **nie «Aufteilen»** und **nie das
Mikrofon** drücken (Kosten bei Anthropic bzw. Deepgram), keine Daten in die Dev-DB. Prüfliste nur
mit einem schon vorhandenen Datensatz. Der Browser-Bereich öffnet keine Tieflinks direkt (jede
Adresse landet auf der Wurzel): `/erfassen` über den runden Knopf erreichen.

Computer (≥ 1024 px):

1. Seitenleiste: kein Eintrag «Diktat». «+ Neu» auf Heute, Aufgaben (Liste, Kanban, Kalender),
   Termine, Besorgen (Liste, Sendungen) öffnet das Fenster mit der passenden Art.
2. Umschalter: fünf Reiter (bzw. vier ohne Diktat); Pfeile bewegen nur, Enter wechselt; Tab im
   Kreis über Kopf, Umschalter, Inhalt; Escape schliesst in allen fünf Arten; Fokus zurück auf
   «+ Neu».
3. Aufgabe: Zeile, «Mehr Felder» → Formular mit Titel, Tag aus dem Filter; «Weniger Felder» →
   Zeile mit altem Text; nach einer Änderung im Formular erst die Rückfrage.
4. Besorgung: «Milch 2l @coop bis fr» → Vorschau; «Mehr Felder» → Name, Menge, «bis», Laden; ein
   unbekannter Laden → Hinweis, kein neuer Laden in den Einstellungen.
5. Sendung: «abholen @post bis 12.12.» → «Mehr Felder» → Art «Liegt bereit», Ort, Datum.
6. Termin: Formular; im Termin-Kalender mit Ankertag und Tag-Filter vorbelegt.
7. Wechsel: «Milch» in Aufgabe → Diktat → Aufgabe zeigt «Milch»; Diktat-Feld behält seinen Text;
   Aufgabe aufgeklappt → Besorgung bleibt aufgeklappt mit Name «Milch».
8. Diktat: Feld, Mikrofon-Knopf sichtbar (nicht drücken); mit vorhandener Prüfliste: Karten,
   «Details …» öffnet über dem Fenster, Escape schliesst nur die Details, Fokus zurück auf
   «Details …».
9. Punkt am «+ Neu» bei vorhandener Prüfliste, `aria-label` mit Zusatz.
10. Hintergrund springt beim Öffnen nicht (lange Liste gescrollt, dann «+ Neu»), keine seitliche
    Verschiebung durch die Bildlaufleiste; nach dem Schliessen gleiche Position.

Tablet (Breite 820 und 768 px):

11. Wie Computer; das Fenster zentriert, Seitenleiste klebt hinter dem Hintergrund unverändert.

Handy (375 × 812, `resize_window` mobile, danach wieder desktop):

12. Kopfzeilen ohne «+»; runder Knopf auf Heute, Aufgaben, Termine, Besorgen, nicht im
    Ladenmodus. Tipp → Seite «Neu erfassen» ohne Bodenleiste und runden Knopf, Art passend zur
    Ansicht (Aufgaben → Aufgabe mit Tag-Filter, Kalender → Termin mit Ankertag, Besorgen → Besorgung).
13. Umschalter bei 375 px in einer Zeile, bei 340 px in zwei Zeilen; klebt beim Scrollen oben.
14. «‹ Zurück» → vorherige Ansicht an derselben Scrollposition; Browser-Zurück ebenso; Adresse
    danach ohne `/erfassen`.
15. Diktat mit Prüfliste: Liste scrollt mit der Seite (kein innerer Scrollbereich), «n übernehmen»
    klebt unten; «Details …» → Vollbild, Hintergrund bewegt sich nicht; Browser-Zurück schliesst
    nur die Details (Seite bleibt, Adresse ohne `karte`); X schliesst ebenfalls und nimmt `karte`
    weg.
16. Fenster auf der Seite generell: «Mehr»-Blatt öffnen auf einer langen, gescrollten Liste →
    Seite springt nicht, nach dem Schliessen gleiche Position.
17. Aufklappen auf dem Handy: Formular im Fluss, Knöpfe am Ende per Scrollen erreichbar.
18. Meldung: auf einer Ansicht eine Meldung mit «Prüfen» auslösen ist ohne Aufteilen nicht möglich
    → nur Code-Pfad prüfen (`openDictation` in der Konsole über die `?t=`-URL des Moduls, siehe
    Vite-HMR-Hinweis): ohne Seite → Navigation nach `/erfassen?art=diktat`; mit offener Seite auf
    Aufgabe → Wechsel auf Diktat.

Auf einem echten iPhone (Nutzer, nicht im Desktop-Browser prüfbar):

19. Runder Knopf → Seite, Tastatur geht direkt im Feld auf (Stellvertreter); bei Termin keine
    Tastatur.
20. Diktat-Details bearbeiten: Feld antippen → Fenster bleibt stehen, «In Prüfliste übernehmen»
    erreichbar, nach dem Schliessen steht die Seite wie vorher.
21. «+ Noch etwas diktieren» tippen → «n übernehmen» steht über der Tastatur.

---

## 19. Risiken und offene Punkte

1. **Einbettung der vier Dialoge** greift in viel benutzte Bausteine. Ohne `embedded` darf sich
   nichts ändern; im Browser die normalen Wege (Aufgabe bearbeiten, Termin aus dem Kalender,
   Sendung aus Heute, Details im Diktat) mitprüfen.
2. **Stellvertreter für die iOS-Tastatur** ist nur auf dem Gerät prüfbar und ein bekanntes, aber
   nicht zugesichertes Verhalten von WebKit. Rückfall: abschalten, Feld antippen (Abschnitt 11.2).
3. **Scroll-Sperre FIXED** setzt `body` auf `position: fixed`: Wiederherstellen der Position,
   Zusammenspiel mit dem Router (Abschnitt 10.2) und klebende Elemente zwischen `sm` und `md`.
   Gilt sofort für alle Fenster der App.
4. **Neu-Einhängen der vorherigen Ansicht** nach dem Zurück: flüchtiger Zustand geht verloren
   (Text im Erfassungsfeld der Einkaufsliste, innere Scrollpositionen, waagrechtes Kanban).
   Ladenmodus ist nicht betroffen (dort kein runder Knopf); «Prüfen» aus einer Meldung im
   Ladenmodus führt aber auf die Seite und zurück (Körbe sind modulweit, bleiben erhalten).
5. **Verhaltensänderung bei Läden:** «Mehr Felder» legt keine unbekannten Läden mehr an (bisher
   «Details …»). Bewusst, aber neu (Abschnitt 6.2).
6. **Kein Diktat-Einstieg am Computer** auf Seiten ohne «+ Neu» (Suche, Einstellungen,
   Benachrichtigungen, …), weil der Seitenleisten-Eintrag entfällt. Meldungen führen weiter
   hinein. Falls das stört: «+ Neu» auch dort, oder ein Kürzel (bisher bewusst keins).
7. **Höhe des Fensters** wechselt zwischen Zeile und Diktat/Formular (Abschnitt 9.1); im Browser
   beurteilen.
8. **Zwei Wege zu «Neu erfassen» am Handy entfallen** (Kopfzeilen-«+»); einziger Einstieg ist der
   runde Knopf, im Ladenmodus gibt es keinen (wie heute).
9. **Offen, nicht entschieden:** Soll «+ Neu» auf Heute bei wartender Prüfliste «Diktat»
   vorwählen? Heute gilt nur «zuletzt genutzt»; nicht gebaut.
10. **Aufräumen später:** Slot `kopf` und Prop `heading` der vier Dialoge haben keine Aufrufer
    mehr.

---

## 20. Diktat zuerst, Formulare unter «Manuell» (22.12.2026)

Wunsch: «Hauptsächlich soll im Planner die Dinge erfasst und bearbeitet werden mittels Diktieren
oder Sprechen oder Schreiben.» Das Formular bleibt möglich, nur weniger prominent. Entscheide
(Rückfrage): «Diktat + Manuell», keine gemerkte Art. Dieser Abschnitt geht den Abschnitten 3, 5
und 9 vor, wo sie widersprechen.

### 20.1 Aufbau

- **Zwei Reiter:** **Diktat** (Vorgabe, immer zuerst) und **Manuell** (`NewEntryKindPicker`, jetzt
  zwei kurze Reiter links statt fünf über die ganze Breite). Muster «Tabs» mit manueller
  Aktivierung wie bisher; gesperrt während Speichern/Übernehmen.
- **Manuell** zeigt zuerst die **Auswahl** Termin · Aufgabe · Besorgung · Sendung
  (`components/entry/ManualKindChooser.vue`, zwei mal zwei Knöpfe mit Symbol und Kurztext,
  Pfeiltasten wandern), dann das volle Formular der Art (eingebettet wie bisher, `EntryForm`).
  Über dem Formular **«‹ Andere Art»** zurück zur Auswahl (Fokus auf den Knopf der verlassenen Art)
  und der Name der Art; das Diktat bleibt oben als Reiter erreichbar. Der Titel wandert beim
  Wechsel weiter mit (`textOnLeave`; Auswahl und Diktat merken nichts).
- **Ohne Diktat** (nicht eingerichtet, kein Text, keine Karten): keine Reiter, gleich die Auswahl
  (`availableKind('dictation', false) === 'manual'`). Lädt der Stand noch, bleibt der Reiter
  «Diktat» stehen (`dictationTabVisible`, `lastMode` ist die gewünschte Art).
- **Keine gemerkte Art:** `readLastKind`, `writeLastKind`, `rememberKind` und die Vorgabe
  «zuletzt» sind entfernt. `configureNewEntry` räumt die alten Schlüssel `planner.neuErfassen.art`
  und `planner.quickCapture.mode` aus `localStorage` (`forgetLastKind`).

### 20.2 Einstiege

| Einstieg                                                                                                           | öffnet                                                                           |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| «+ Neu» (Aktuell, Aufgaben, Termine, Kalender, Besorgen, Sendungen)                                                | Diktat; Kontext (Tag-Filter, Kalenderanker) geht an ein Formular unter «Manuell» |
| runder Knopf (Handy)                                                                                               | Seite `/erfassen?art=diktat` mit dem Kontext der Ansicht                         |
| Meldung «Prüfen», `useDictationSurface`                                                                            | Diktat (wie bisher)                                                              |
| `openNewEntry('event' \| 'task' \| 'item' \| 'shipment', …)`                                                       | gleich das Formular, im Reiter «Manuell»                                         |
| `openNewEntry('manual')`, `/erfassen?art=manuell`                                                                  | die Auswahl                                                                      |
| Klick in einen Zeitslot des Kalenders, «Neuer Ort», «+ Neuer Ort …» im Ortsfeld, Artikel/Sendung aus der Prüfliste | unverändert die eigenen Dialoge, nicht «Neu erfassen»                            |

`NewEntryButton` hat keine Prop `kind` mehr (nur `context`); `registerEntryDefaults` nimmt einen
Getter für den Kontext. `?art=` kennt zusätzlich `manuell`; ohne gültige Art beginnt die Seite
beim Diktat.

### 20.3 Tests

`lib/new-entry.spec.ts` (Reiter, `tabOf`, `isFormKind`, `forgetLastKind`, `availableKind` →
Auswahl, `wantsKeyboard('manual')`, `?art=manuell`), `composables/useNewEntry.spec.ts` (Vorgabe
Diktat, runder Knopf immer Diktat, alte Schlüssel weg).

## 21. Handy-Feinschliff: keine Tastatur beim Öffnen, Knöpfe über der Tastatur (24.12.2026)

Beim Test auf dem iPhone ging mit «+ Neu» bzw. dem runden Knopf sofort die Tastatur auf: Das
Diktatfeld bekam den Fokus (über den Fokus-Stellvertreter), und Mikrofon und «Aufteilen» lagen
unter der Tastatur.

### 21.1 Kein Autofokus ins Diktatfeld auf Touch-Geräten

- `wantsKeyboard('dictation', …)` ist immer `false`: Beim Diktat wird der Fokus-Stellvertreter nie
  mehr vorbereitet (Seite `/erfassen` und Fenster, auch iPad). Aufgabe, Besorgung und Sendung
  unter «Manuell» behalten ihn.
- `EntrySurface.focusTarget()` gibt das Diktatfeld nur mit feinem Zeiger (`finePointer()`) zurück.
  Ohne feinen Zeiger geht der erste Fokus auf die Überschrift «Neu erfassen» (Bildschirmleser sagen
  die Seite an, keine Tastatur). Am Computer bleibt der Autofokus.
- Nach einer Aufnahme fokussiert nur der feine Zeiger das Feld (unverändert, 2.4).

### 21.2 Tippt man selbst ins Feld: Knöpfe über der Tastatur

- **Seite `/erfassen`, grosses Feld:** Mit offener Tastatur (`useKeyboardInset`, `inset` über
  100 px) klebt die Knopfzeile (Mikrofon, «Aufteilen») unten über der Tastatur (`sticky`, `bottom`
  = `inset`, wie die Leiste «n übernehmen» der Prüfliste), und das Feld schrumpft auf die Höhe des
  sichtbaren Ausschnitts minus 240 px (Kopf mit Reitern, Hinweise, Knöpfe; mindestens 96 px).
  Ohne Tastatur gilt das bisherige Layout. Der Rahmen des Felds scrollt auf der Seite nicht mehr
  selbst (sonst wäre `sticky` an ihm statt am Dokument festgemacht).
- **Prüfliste («+ Noch etwas diktieren», wartende Texte), Fenster und «Antwort sagen» im
  Vervollständigen-Durchgang:** `useKeepAboveKeyboard(feld, knöpfe)` rollt beim Fokussieren und
  wenn sich die Tastatur ändert (`visualViewport` `resize`) die Seite (oder den scrollenden
  Vorfahren) so weit, dass die Knöpfe ganz über der Tastatur stehen. Leisten mit
  `data-keyboard-footer` (die klebende Leiste der Prüfliste) zählen als verdeckt. Beim eigenen
  Scrollen wird nicht zurückgezogen. Kann der scrollende Vorfahre nicht weiter, rollt der Rest
  die Seite (`splitOverlap`). Auf der Seite `/erfassen` mit klebender Knopfzeile rollt er nicht
  (`skip`), sonst rückte jeder Fokus den Text um den Abstand weiter.
- **Fenster «Vervollständigen» ab `md` (iPad, Telefon quer):** wie «Neu erfassen» mit offener
  Tastatur oben ausgerichtet (`paddingTop` 16 px + `offsetTop`), Höhe auf den sichtbaren
  Ausschnitt minus 32 px begrenzt; so bleiben «Senden» und «Abbrechen» von «Antwort sagen»
  erreichbar.
- Kein `interactive-widget=resizes-content` im Viewport-Meta: Android würde dann das Layout
  verkleinern und die Bodenleiste über die Tastatur heben; `visualViewport` deckt beide Systeme ab.

### 21.3 Tests

`lib/new-entry.spec.ts` (`wantsKeyboard('dictation', …)` immer `false`),
`composables/useKeepAboveKeyboard.spec.ts` (`keyboardOverlap`: sichtbar, verdeckt, gerollter
Ausschnitt, klebende Leiste; `splitOverlap`). Das Verhalten der Tastatur selbst ist nur auf einem echten iPhone
prüfbar (siehe Browser-Checkliste der Übergabe).
