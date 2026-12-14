# Spezifikation: Diktat auf allen Geräten und Stufe 2 (Nachtrag)

> **Hinweis (14.12.2026):** Das Diktat kann jetzt auch Bestehendes verschieben, ändern, erledigen
> und löschen; die Prüfliste zeigt «vorher → nachher», «Rückgängig» nimmt Änderungen zurück
> (`docs/spec-diktat-aendern.md`, löst Entscheid 23 ab). Die Kurzschrift-Zeile im Erfassen gibt es
> nicht mehr.

> **Hinweis:** Blatt der Schnellerfassung (`QuickCapture`), Diktat-Dialog und Seitenleisten-Eintrag
> «Diktat» sind seit 09.12.2026 durch das gemeinsame Erfassen ersetzt (`docs/spec-erfassen.md`):
> Fenster ab `md`, Seite `/erfassen` darunter. Überholt: 5.4 (Stufe 1), A.1 und die Oberflächen in
> B.8 (Stufe 2); Prüfliste, Warteschlange und Meldungen gelten weiter.

Grundlage: `docs/spec-diktat.md` (Stufe 1, gebaut und geprüft) und `docs/entwurf-diktat.md`. Auftrag
von Luca am 02.12.2026, wörtlich: «Ja, lass das Diktieren nicht nur auf iPhones zu, sondern auf
allen Geräten, also Android, Tablets wie iPads und so weiter oder auch Windows oder macOS und so
weiter. Die soll nicht nur auf iPhones funktionieren. Dann Stufe 2 kannst du bitte auch gleich
umsetzen.»

Damit gilt zweierlei:

- **Teil A, alle Geräte:** Telefone (iPhone, Android), Tablets (iPad, Android-Tablets) und Computer
  (Windows, macOS, Linux), im schmalen Layout (Schnellerfassung) **und** im breiten Layout ab `md`
  (768 px). Das ersetzt den Entscheid «Gerät: Vorerst nur iPhone» vom 01.12.2026.
- **Teil B, Stufe 2:** automatisches Aufteilen nach einem Funkloch (Zustand `QUEUED`), wie im
  Entwurf freigegeben: «Ohne Empfang», Entscheid 5, Gerätespeicher («Stufe 2 zusätzlich `QUEUED`»),
  «Stufe 2: Nachsenden aus `QUEUED` bei `online` und `LIVE_RECONNECTED_EVENT`, nur solange die App
  offen ist, mit Backoff und nur nach Netzfehler oder `DICTATION_UNAVAILABLE`», Paket 7 und «Am
  runden Knopf erscheint dann ein Punkt: Diktat bereit zur Prüfung».

Alle übrigen Entscheide des Entwurfs bleiben und werden hier nicht neu verhandelt: Modell Sonnet
5.5, immer zuerst die Prüfliste, Tageslimit 50, Diktat über die Diktierfunktion des Geräts statt
eines eigenen Mikrofon-Knopfs (keine Web-Spracherkennung), Duplikate nur bei gleichen Einträgen,
Änderungswünsche nur als Hinweiskarte, kein Rückgängig nach dem Übernehmen, 10 s Rückgängig nach
dem Verwerfen.

Wo der Entwurf schweigt, steht **«Entscheid:»**; alle stehen gesammelt in Abschnitt 5. Gebaut wird
in zwei Paketen **nacheinander**: zuerst **Q** (Stufe 2), dann **G** (alle Geräte). Weil sie
nacheinander laufen, dürfen sie dieselben Dateien ändern (Abschnitt 4).

Sprache der Oberfläche: de-CH, **nie Eszett**. Code, der das Zeichen erwähnen muss, schreibt
`'\u00df'`.

---

## 0. Leitplanken

Es gelten alle Leitplanken aus `docs/spec-diktat.md`, Abschnitt 0. Besonders:

- **Nie die Anthropic-API aufrufen.** Kein Live-Lauf von `backend/scripts/dictation-eval` (nie
  `--live`, nie `DICTATION_EVAL_CONFIRM`). Jeder Test arbeitet mit falschem `fetch` bzw. falscher
  API. `D:\Projects\Planner\.env` enthält den echten `ANTHROPIC_API_KEY`: nie ausgeben, nie
  kopieren. Der Testschutz von vitest bleibt unverändert.
- **Kein Commit, keine Dev-Server, kein Browser** (die Leitung prüft im Browser). Keine Probedaten
  in der Dev-Datenbank (Container `planner-dev-postgres-1`, Port 5433; der native Dienst auf 5432
  wird nie angefasst). API-Tests laufen mit Testcontainers.
- **Prompt und Wire-Schema bleiben unverändert** (`backend/src/dictation/dictation-prompt.ts`,
  `dictation-model-schema.ts`; der SHA-256-Test prüft das Schema). **Kein Backend-Umbau, kein neuer
  Endpunkt, keine Vertragsänderung:** `pnpm api:generate` liefert vor und nach beiden Paketen
  dieselbe Ausgabe.
- Projektlektionen: Vite-HMR kann eine zweite Modulinstanz erzeugen (betrifft die modulweiten
  Zustände in `useDictation.ts` und `useDictationSurface.ts` nur im Browser-Test, nie in
  Produktion); Wanduhrzeiten nur über `resolveWallClock`, nie Luxon `fromObject`; findet
  `pnpm typecheck` plötzlich die Deklarationen von `@planner/shared` nicht, zuerst
  `pnpm --filter @planner/shared build` und dann nochmals prüfen.
- Frontend-Tests laufen in Node ohne DOM und ohne IndexedDB (`frontend/vitest.config.ts`, nur
  `src/**/*.spec.ts`). Prüfbare Logik gehört deshalb in reine Module unter `frontend/src/lib/`;
  Komponenten bleiben dünn.

---

## 1. Befunde aus dem Code (Stand nach Stufe 1)

- **F-1:** `QuickCapture.vue` ist die einzige Oberfläche des Diktats. Der runde Knopf, das Blatt
  und der Hintergrund tragen `md:hidden`: ab 768 px (jedes iPad, jeder Computer) ist das Diktat
  unerreichbar. `QuickCapture` ist trotzdem immer eingehängt (`AppShell.vue`), nur per CSS
  versteckt.
- **F-2:** `provideDictation()` steht in `QuickCapture.vue`. Der Zustand von `useDictation.ts`
  lebt modulweit (ein Datensatz, Sicherung, `inflight`), die Mutationen hängen aber an der
  Instanz, die `provideDictation()` baut. `injectDictation()` fällt ohne Anbieter auf eine eigene
  Instanz zurück.
- **F-3:** `DictationDuplicatePreview.vue` trägt `md:hidden` (z-[70], Blatt von unten): Im breiten
  Layout wäre ein Tipp auf «Mögliches Duplikat von: …» wirkungslos. Die übrigen Bausteine
  (`DictationReview`, `DictationDraftCard`, `DictationCardEditor`, `DictationKindPicker`,
  `DictationCapture`) haben keine Breakpoint-Klassen.
- **F-4:** Stapelung: Blatt und Hintergrund der Schnellerfassung `z-50`; `TaskDialog` und
  `EventDialog` `z-50` mit `sm:items-center`; `ProcurementDialogFrame` `z-50` bzw. `z-[55]`
  (`stacked`) und eine modulweite Escape-Reihenfolge; `NoticeToasts` `z-[60]`;
  `SeriesScopeDialog` `z-[60]`. Die Details-Dialoge rendert `DictationReview` per
  `<Teleport to="body">`, also am Ende von `body` und damit über allem, was in `#app` liegt.
  `TaskDialog` und `EventDialog` haben keinen eigenen Escape-Griff.
- **F-5:** `isSubmitKey` (`lib/quick-capture.ts`): Eingabetaste ohne Umschalt und ohne
  Komposition löst «Aufteilen» aus. Am Computer mit Hardware-Tastatur wäre das eine Falle: Wer
  einen Absatz will oder wessen Diktierfunktion die Eingabetaste schickt, teilt ungewollt auf.
- **F-6:** `useKeyboardInset` (`visualViewport`) wird nur im Blatt benutzt. Auf dem iPad schrumpft
  in der installierten App beim Öffnen der Bildschirmtastatur ebenfalls nur der sichtbare
  Ausschnitt; ein mittig schwebender Dialog läge mit seinem unteren Teil hinter der Tastatur.
- **F-7:** Stufe 1 nach einem Netzfehler (kein `ApiError`) oder einem 5xx ohne `DICTATION_*`-Code:
  Abschnitt bleibt `PARSING` mit derselben `parseId` und `lastError`; «Nochmals versuchen» ruft
  `resume()` (dieselbe `parseId`). `refetchOnReopen` holt beim Öffnen nur `PARSING` **ohne** Fehler
  ab. Ein automatisches Nachsenden bei `online`/`visibilitychange` wurde bewusst nicht gebaut
  (Stufe 2). Diese Sperre fällt jetzt.
- **F-8:** Server (`dictation-parse.service.ts`, `answerExisting`): Dieselbe `parseId` nochmals
  - Lauf `OK` → gespeichertes Ergebnis, **ohne Kosten und ohne neue Zählung** (24 h);
  - Lauf `PENDING`, jünger als 5 min → 409 `DICTATION_BUSY`; älter → 410;
  - **jeder andere abgeschlossene Lauf → derselbe Fehler wie beim ersten Mal, ohne neuen Aufruf.**
    Eine `parseId`, deren Lauf mit `NOT_SENT` (503 `DICTATION_UNAVAILABLE`) endete, ist also
    verbraucht: Ihr erneutes Senden liefert für immer wieder 503. Ein Nachsenden nach einem vom
    Server gemeldeten `DICTATION_UNAVAILABLE` braucht deshalb eine **neue** `parseId`. Das ist
    kostenlos, denn `NOT_SENT` zählt nicht und hat nichts gekostet.
  - Ohne Lauf: 503 `DICTATION_DISABLED` ohne Schlüssel; 409 `DICTATION_BUSY`, wenn ein **anderer**
    Lauf unter dem Riegel `PENDING` ist (die eigene Zeile wird dann **nicht** angelegt, die
    Transaktion rollt zurück, dieselbe `parseId` bleibt unbenutzt); 429 `DICTATION_DAILY_LIMIT`
    (keine Zeile).
- **F-9:** `effectiveDictatedAt` (shared `dictation/limits.ts`): Liegt `dictatedAt` mehr als
  `DICTATION_MAX_AGE_DAYS` (7) Tage zurück oder mehr als 5 min in der Zukunft, rechnet der Server
  still mit der Serverzeit. Ein Text, der länger als 7 Tage in der Warteschlange lag, bekäme also
  «morgen» = morgen ab heute, ohne Hinweis.
- **F-10:** `useServerEvents` löst `LIVE_RECONNECTED_EVENT` auf `window` aus, sobald die
  Live-Verbindung nach einem Abbruch wieder steht. `ProcurementDialogHost.vue` zeigt das Muster
  zum Nachsenden: beim Einhängen, bei `online`, bei `LIVE_RECONNECTED_EVENT` und per Intervall,
  solange etwas wartet; die Haken liegen in `lib/offline-ticks.ts`.
- **F-11:** `DICTATION_NETWORK_MODE = 'always'` (`api/queries.ts`): Die Mutationen laufen auch,
  wenn der Browser «offline» meldet. Das bleibt; Stufe 2 entscheidet selbst, wann gesendet wird.
- **F-12:** `SettingsView.vue`, Abschnitt «Diktat»: «In der Schnellerfassung alles in einem Zug
  diktieren …». Er nennt kein Gerät, verweist aber nur auf die Schnellerfassung, die es ab `md`
  nicht gibt.
- **F-13:** Zwei offene Tabs teilen sich den IndexedDB-Datensatz, halten aber je einen eigenen
  Stand im Speicher; `loadFor` liest nur beim Wechsel des Mandanten neu. Das ist eine bekannte
  Grenze von Stufe 1 (zuletzt geschrieben gewinnt) und wird hier nur so weit behandelt, dass kein
  Diktat doppelt bezahlt wird (B.6).

---

## 2. Teil B: Stufe 2 (Paket Q, zuerst)

Teil B steht vor Teil A, weil Paket Q zuerst gebaut wird.

### B.1 Zustände eines Abschnitts

```ts
// frontend/src/lib/dictation-drafts.ts
export type DictationSectionState = 'DRAFT' | 'QUEUED' | 'PARSING' | 'REVIEW'
export interface DictationSection {
  sectionId: string
  text: string
  /** Gesetzt ab QUEUED. In QUEUED und PARSING nie null. */
  parseId: string | null
  /**
   * Ging eine Anfrage mit dieser parseId schon hinaus? Dann ist ungewiss, ob der Server
   * gerechnet hat (bezahltes Ergebnis möglich). Neu in Stufe 2; ältere Datensätze: siehe B.2.
   */
  parseIdSent: boolean
  /** Gerätezeit beim ersten Absenden bzw. beim Ablegen ohne Empfang; nach der Antwort der wirksame Wert. */
  dictatedAt: string | null
  state: DictationSectionState
  lastError: { code: string | null; message: string } | null
}
```

Bedeutung:

| Zustand   | Bedeutung                                                                                                                                                                  | Text bearbeitbar         |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `DRAFT`   | Text wird geschrieben oder nach einem endgültigen Fehler wieder bearbeitet. `parseId` null.                                                                                | ja                       |
| `QUEUED`  | **Neu.** Wartet auf das Aufteilen. `parseId` und `dictatedAt` gesetzt. `lastError` = letzte Ursache (oder null, wenn noch nie versucht).                                   | nein («Bearbeiten», B.5) |
| `PARSING` | Eine Anfrage mit dieser `parseId` ist unterwegs, oder sie war unterwegs, als die App beendet wurde (verwaist). `parseIdSent` = true. Seit Stufe 2 **nie** mit `lastError`. | nein                     |
| `REVIEW`  | Aufgeteilt, Karten in der Prüfliste.                                                                                                                                       | nur über «Neu aufteilen» |

**Entscheid:** Ein Abschnitt in `QUEUED` trägt **immer** eine `parseId`. Eine neue `parseId`
entsteht nur an zwei Stellen: bei «Aufteilen» (`DRAFT` → `QUEUED`) und unmittelbar nach einem vom
Server gemeldeten `DICTATION_UNAVAILABLE` (dann ist die alte verbraucht, F-8). Jede neue `parseId`
wird gespeichert (`await persistNow()`), **bevor** sie zum ersten Mal gesendet wird. Jedes
automatische Senden ist damit ein Senden einer schon gespeicherten `parseId`; zwei Tabs oder ein
Neuladen mitten im Senden können nie zwei verschiedene Läufe für denselben Text auslösen.

Übergänge:

```
DRAFT   --Aufteilen-->                                   QUEUED (neue parseId, parseIdSent false)
QUEUED  --Warteschlange sendet (B.4)-->                  PARSING (parseIdSent true, gespeichert vor dem Senden)
PARSING --Antwort mit Karten-->                          REVIEW
PARSING --Antwort ohne Karten-->                         DRAFT (EMPTY, wie Stufe 1)
PARSING --Fehler, Weg nach B.3-->                        QUEUED (gleiche oder neue parseId) | DRAFT
QUEUED  --älter als 7 Tage (B.7)-->                      DRAFT (DICTATION_QUEUE_EXPIRED, dictatedAt null)
PARSING (verwaist) --älter als 7 Tage-->                 DRAFT (DICTATION_QUEUE_EXPIRED, dictatedAt null)
QUEUED  --«Bearbeiten» (B.5)-->                          DRAFT (parseId null)
QUEUED  --«Entfernen»-->                                 (Abschnitt weg)
REVIEW  --«Neu aufteilen»-->                             DRAFT (wie Stufe 1)
```

### B.2 Gerätespeicher und Übernahme alter Datensätze

`frontend/src/lib/dictation-drafts.ts`:

- `sectionSchema`: `state: z.enum(['DRAFT', 'QUEUED', 'PARSING', 'REVIEW'])`,
  `parseIdSent: z.boolean().optional()`. Datenbankname, Version (`planner-dictation`, 1) und
  `DictationRecord.version` (1) bleiben; neue Felder sind abwärtsverträglich.
- Nach dem Prüfen läuft jeder Abschnitt durch die reine Funktion

  ```ts
  export function migrateSection(raw: z.infer<typeof sectionSchema>): DictationSection
  ```

  in dieser Reihenfolge:
  1. `PARSING` **mit** `lastError` (der ungewisse Zustand von Stufe 1, F-7) → `QUEUED`, gleiche
     `parseId`, `parseIdSent: true`, `lastError` bleibt.
  2. `PARSING` ohne `lastError` → `parseIdSent: true`.
  3. `QUEUED` ohne `parseId` oder ohne `dictatedAt` (kann nur ein kaputter Datensatz sein) →
     `DRAFT`, `parseId: null`, `parseIdSent: false`, `lastError` bleibt.
  4. sonst `parseIdSent: raw.parseIdSent ?? false`; `DRAFT` und `REVIEW` behalten ihre Werte.

  `parseRecord` wendet `migrateSection` auf alle Abschnitte an. Ein Abschnitt allein lässt den
  Datensatz nie scheitern, wenn er die Hülle erfüllt (wie bisher bei den Karten).

- `emptyRecord` bleibt; neue Abschnitte bekommen `parseIdSent: false`.
- **Entscheid (Rückweg):** Ein Stufe-1-Stand kann einen Datensatz mit `QUEUED` nicht lesen (sein
  `sectionSchema` kennt den Zustand nicht, die ganze Hülle gilt als kaputt). Ein Zurückrollen auf
  Stufe 1 ist deshalb nur mit leerer Warteschlange sicher. Das steht als Hinweis im Kommentar von
  `sectionSchema`; mehr wird dafür nicht gebaut.

### B.3 Welcher Fehler wohin führt

Neue reine Funktion in `frontend/src/lib/dictation-queue.ts`:

```ts
export type DictationFailureRoute = 'QUEUE_SAME' | 'QUEUE_NEW' | 'DRAFT'
export function failureRoute(failure: DictationParseFailure): DictationFailureRoute
```

`parseFailureOf` (`lib/dictation-review.ts`) bleibt unverändert und liefert `code`, `message`,
`keepParseId`. Reihenfolge der Prüfung:

| Fall                                                                                                         | Erkennung                          | Weg          | `parseId`                    | Begründung                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------- | ------------ | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Netzfehler (kein `ApiError`): Anfrage kam vielleicht an                                                      | `keepParseId` und `code === null`  | `QUEUE_SAME` | gleiche                      | Ungewiss; dieselbe `parseId` holt ein schon gerechnetes Ergebnis kostenlos ab oder lässt den Server jetzt rechnen.                                       |
| 5xx ohne `DICTATION_*`-Code (Proxy, 502/503/504 eines Gateways)                                              | `keepParseId` (Code ersetzt)       | `QUEUE_SAME` | gleiche                      | Wie oben; auch ein Gateway-Timeout, hinter dem der Server weiterrechnet.                                                                                 |
| 503 `DICTATION_UNAVAILABLE` vom Server (Anthropic überlastet, 429/5xx/529, Verbindungsfehler vor dem Senden) | `code === 'DICTATION_UNAVAILABLE'` | `QUEUE_NEW`  | **neue**, sofort gespeichert | Lauf `NOT_SENT`: nichts gekostet, nicht gezählt; die alte `parseId` ist verbraucht (F-8).                                                                |
| 409 `DICTATION_BUSY`                                                                                         | `code === 'DICTATION_BUSY'`        | `QUEUE_SAME` | gleiche                      | Entweder läuft ein **anderer** Lauf (dann wurde unsere Zeile nicht angelegt) oder **unser** Lauf rechnet noch; beides löst sich mit derselben `parseId`. |
| 504 `DICTATION_TIMEOUT`                                                                                      | Code                               | `DRAFT`      | frei                         | Gezählt, kann gekostet haben; ein neuer Versuch kostet nochmals. Wie Stufe 1: «Nochmals versuchen» von Hand (neue `parseId`).                            |
| 429 `DICTATION_DAILY_LIMIT`                                                                                  | Code                               | `DRAFT`      | frei                         | Ab morgen wieder; kein Knopf (wie Stufe 1).                                                                                                              |
| 402 `DICTATION_BUDGET_EXHAUSTED`                                                                             | Code                               | `DRAFT`      | frei                         | Erst nach Aufladen; kein Knopf.                                                                                                                          |
| 422 `DICTATION_UNPARSABLE`                                                                                   | Code                               | `DRAFT`      | frei                         | Hat gekostet; «Nochmals versuchen» von Hand.                                                                                                             |
| 422 `DICTATION_TOO_LONG`                                                                                     | Code                               | `DRAFT`      | frei                         | Text muss geändert werden.                                                                                                                               |
| 503 `DICTATION_DISABLED`, 500 `DICTATION_MISCONFIGURED`                                                      | Code                               | `DRAFT`      | frei                         | Einrichtung; kein Knopf.                                                                                                                                 |
| 410 `DICTATION_RESULT_EXPIRED`                                                                               | Code                               | `DRAFT`      | frei                         | Ein bezahltes Ergebnis ist weg; neu aufteilen kostet. Nur von Hand: «Nochmals aufteilen».                                                                |
| 400, 403 und übrige 4xx (401 siehe Nachtrag C.1)                                                             | kein `keepParseId`                 | `DRAFT`      | frei                         | Anfrage oder Sitzung kaputt; nichts Automatisches.                                                                                                       |

In jedem Fall bleibt der Text auf dem Gerät; nur `QUEUE_*` sendet später selbst. Die Meldungen und
Knöpfe für `DRAFT` mit Fehler sind die von Stufe 1 (`dictationErrorMessage`, `errorAction`).

`applyParseFailure` (`lib/dictation-review.ts`) bekommt den Weg und einen Erzeuger für neue IDs:

```ts
export function applyParseFailure(
  record: DictationRecord,
  sectionId: string,
  parseId: string,
  failure: DictationParseFailure,
  newId: () => string,
): DictationRecord
// gilt nur, solange der Abschnitt PARSING mit genau dieser parseId ist (sonst record unverändert)
// QUEUE_SAME → { state: 'QUEUED', parseId, parseIdSent: true, lastError }
// QUEUE_NEW  → { state: 'QUEUED', parseId: newId(), parseIdSent: false, lastError }
// DRAFT      → { state: 'DRAFT', parseId: null, parseIdSent: false, lastError }
```

`refetchOnReopen` entfällt (ersetzt durch `nextQueuedSection`, B.4). `errorAction` bleibt; neu
liefert es für `DICTATION_QUEUE_EXPIRED` `null`. `dictationErrorMessage` kennt den neuen
Gerätecode `DICTATION_QUEUE_EXPIRED` (B.7). `shouldCloseRecord` hält die Prüfliste auch bei
`QUEUED` offen (wie bei `PARSING`).

### B.4 Die Warteschlange

#### B.4.1 Was zur Warteschlange gehört

```ts
// lib/dictation-queue.ts
export function nextQueuedSection(
  record: DictationRecord | null,
  inflight: ReadonlySet<string>,
  skip: ReadonlySet<string>,
): DictationSection | null
```

Der erste Abschnitt **in der Reihenfolge von `record.sections`** (das ist die Reihenfolge des
Diktierens; «+ Noch etwas diktieren» hängt hinten an, «Neu aufteilen» behält den Platz), der

- `QUEUED` ist, oder
- `PARSING` ist und dessen `parseId` nicht in `inflight` steht (verwaist: die App wurde während
  des Wartens beendet oder neu geladen; «Abbrechen» lässt die Anfrage dagegen weiterlaufen, sie
  steht weiter in `inflight`),

und dessen `sectionId` nicht in `skip` steht (Schutz gegen Endlosschleifen innerhalb eines
Durchgangs). Ein verworfener Datensatz (`discardedAt`) liefert `null`.

#### B.4.2 Einen Abschnitt senden

Die eigentliche Arbeit steckt in einer Funktion **ohne Vue**, damit sie in Node mit falscher API
geprüft werden kann:

```ts
// lib/dictation-queue.ts
export interface SendSectionDeps {
  /** Der sichtbare Datensatz (nicht verworfen), jeweils frisch gelesen. */
  current(): DictationRecord | null
  /** Ersetzt den Datensatz im Speicher (setRecord). */
  update(next: DictationRecord): void
  /** Wartet, bis der aktuelle Stand in IndexedDB steht (persistNow). */
  persist(): Promise<void>
  /** Der gespeicherte Datensatz (store.load), für den Abgleich zwischen Tabs (B.6). */
  loadStored(): Promise<DictationRecord | null>
  parse(request: DictationParseRequest): Promise<DictationParseResponse>
  newId(): string
  now(): Date
  dailyLimit(): number
  /** inflight pflegen (reaktiv in useDictation). */
  markInflight(parseId: string, on: boolean): void
  /** Wartet das Blatt sichtbar auf diesen Abschnitt? (für die Schleife bei BUSY) */
  stillAwaited(sectionId: string): boolean
  sleep(ms: number): Promise<void>
}
export type SendOutcome =
  | {
      kind: 'LEFT_QUEUE'
      before: DictationSection
      after: DictationSection | null
      response: DictationParseResponse | null
    }
  | { kind: 'STILL_QUEUED'; before: DictationSection }
  | { kind: 'SKIPPED' }
export async function sendSection(
  deps: SendSectionDeps,
  sectionId: string,
  options: { foreground: boolean },
): Promise<SendOutcome>
```

Ablauf:

1. Abschnitt aus `deps.current()` holen. Nicht `QUEUED` und nicht verwaistes `PARSING` → `SKIPPED`.
2. **Alter (B.7):** `isQueueExpired(section.dictatedAt, deps.now())` → `expireQueuedSection`,
   `update`, `persist` → `LEFT_QUEUE` (ohne `response`).
3. **Abgleich mit dem Speicher (B.6):** `stored = await deps.loadStored()`;
   `adoptStoredParseId(current, stored, sectionId)`; hat sich etwas geändert → `update`. (Nach dem
   Review ersetzt durch `checkStored`, siehe Nachtrag C.2.)
4. **Als unterwegs markieren:** `state: 'PARSING'`, `parseIdSent: true`, `lastError: null`;
   `update`, dann **`await deps.persist()`**, erst danach senden. `markInflight(parseId, true)`.
5. `deps.parse({ parseId, text: section.text.trim(), dictatedAt })`.
   - Erfolg → `applyParseResponse` (Stufe 1, unverändert) → `update` → `LEFT_QUEUE` mit
     `response` (die Karten oder «nichts gefunden»).
   - Fehler → `failure = parseFailureOf(error, deps.dailyLimit())`. Bei `DICTATION_BUSY` und
     `options.foreground` und `deps.stillAwaited(sectionId)`: wie Stufe 1 alle 3 s dieselbe
     `parseId` nachfragen, höchstens 40-mal (`BUSY_RETRY_MS`, `BUSY_RETRY_MAX` ziehen von
     `useDictation.ts` hierher um). Sonst `applyParseFailure(…, failure, deps.newId)` → `update`;
     bei `QUEUE_NEW` zusätzlich **`await deps.persist()`**, bevor die Funktion zurückkehrt (die
     neue `parseId` steht so im Speicher, bevor sie je gesendet wird). Ergebnis `STILL_QUEUED`,
     wenn der Abschnitt danach `QUEUED` ist, sonst `LEFT_QUEUE` (`after` = der Abschnitt,
     `response` null).
6. `finally`: `markInflight(parseId, false)`.

Die Hülle in `useDictation` (die `send`-Abhängigkeit des Läufers, B.4.3) legt bei
`foreground: true` die `sectionId` vor dem Aufruf in `awaiting` und nimmt sie danach wieder heraus
(sichtbares «Wird aufgeteilt …» mit «Abbrechen»); `stillAwaited` liest `awaiting`. Sie zeigt wie
bisher die Meldung zu `truncated`; die Rückmeldung aus B.8 läuft über `onOutcome` des Läufers.

Eine Antwort für einen inzwischen veränderten Abschnitt (andere `parseId`, entfernt, verworfen)
ändert nichts; das sichern `applyParseResponse` und `applyParseFailure` schon heute.

#### B.4.3 Der Läufer

```ts
// lib/dictation-queue.ts
export type QueueTrigger =
  'START' | 'OPEN' | 'VISIBLE' | 'ONLINE' | 'RECONNECTED' | 'TIMER' | 'SPLIT' | 'MANUAL'
export interface DictationQueueDeps {
  next(skip: ReadonlySet<string>): DictationSection | null // nextQueuedSection mit aktuellem Stand
  send(sectionId: string, options: { foreground: boolean }): Promise<SendOutcome>
  isOnline(): boolean
  /** navigator.locks.request(name, { ifAvailable: true }, …); ohne Locks: run(true). */
  withLock<T>(run: (acquired: boolean) => Promise<T>): Promise<T>
  setTimer(run: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
  onOutcome?(outcome: SendOutcome): void // Rückmeldung (B.8)
}
export interface DictationQueue {
  kick(trigger: QueueTrigger, foreground?: string): void
  stop(): void
  /** Für die Anzeige: läuft gerade ein Durchgang? */
  readonly running: boolean
}
export function createDictationQueue(deps: DictationQueueDeps): DictationQueue
export function nextRetryDelay(failures: number): number
export const QUEUE_RETRY_MS = [5_000, 15_000, 60_000, 300_000] as const
export const QUEUE_OFFLINE_POLL_MS = 60_000
```

Regeln:

- **Höchstens eine Anfrage pro Gerät:** Der Läufer ist ein Einzelstück (B.9). `kick` während
  eines Durchgangs merkt sich nur «nochmals» (und eine allfällige `foreground`-Kennung); nach dem
  Durchgang folgt **ein** weiterer. Nie zwei `send` gleichzeitig.
- **Reihenfolge:** Ein Durchgang holt mit `next(skip)` den ersten wartenden Abschnitt, sendet ihn,
  nimmt ihn in `skip` auf und holt den nächsten. Mehrere `QUEUED` gehen so der Reihe nach.
- **Ohne Netz:** Ist `isOnline()` falsch und der Auslöser nicht `MANUAL`, wird nichts gesendet,
  der Fehlerzähler bleibt, und ein Timer `QUEUE_OFFLINE_POLL_MS` (60 s) prüft nach, falls das
  `online`-Ereignis ausbleibt. `MANUAL` («Jetzt versuchen») sendet auch dann einmal
  (`navigator.onLine` irrt sich gelegentlich); scheitert es, gilt die Regel «Fehlschlag».
- **Fehlschlag** (`STILL_QUEUED`): Durchgang endet, `failures += 1`, Timer mit
  `nextRetryDelay(failures)`: 1 → 5 s, 2 → 15 s, 3 → 60 s, ab 4 → 300 s (alle 5 min).
- **Erfolg** (`LEFT_QUEUE`) setzt `failures = 0` und geht zum nächsten Abschnitt. Ist nichts mehr
  da: `failures = 0`, Timer weg.
- **Auslöser, die den Fehlerzähler zurücksetzen** und sofort einen Durchgang starten: `ONLINE`
  (`window` `online`), `RECONNECTED` (`LIVE_RECONNECTED_EVENT`), `VISIBLE`
  (`visibilitychange` → `visible`, dazu `pageshow` mit `persisted`), `START` (Datensatz geladen),
  `OPEN` (Blatt bzw. Dialog geöffnet), `SPLIT` («Aufteilen»), `MANUAL` («Jetzt versuchen»).
  `TIMER` setzt nicht zurück.
- **Zwischen Tabs:** Der Durchgang läuft in `withLock` mit dem Namen `planner.dictation.queue`.
  Ist die Sperre besetzt (`acquired` false; ein anderer Tab arbeitet), wird nichts gesendet und
  ein Timer `nextRetryDelay(1)` (5 s) gesetzt. Ohne `navigator.locks` (über `http://` im
  Heimnetz, alte Browser) läuft der Durchgang ohne Sperre; die Sicherheit kommt dann aus B.6.
- **`foreground`:** Wird beim Senden genau dieses Abschnitts als `{ foreground: true }` an `send`
  gegeben (er bekommt die sichtbare Warteanzeige mit «Abbrechen», B.8). Gilt nur bis zu diesem
  Senden.
- **Schutz:** Liefert `next` einen Abschnitt, der in diesem Durchgang schon gesendet wurde, endet
  der Durchgang (`skip`). Eine Ausnahme in `send` beendet den Durchgang wie `STILL_QUEUED`.
- **`stop()`:** Timer weg, laufender Durchgang darf zu Ende laufen, danach keine neuen
  Durchgänge; spätere `kick` sind wirkungslos.

### B.5 Aufteilen, Jetzt versuchen, Bearbeiten, Entfernen

In `composables/useDictation.ts`:

- **`split(sectionId)`** («Aufteilen», «Nochmals versuchen» und «Nochmals aufteilen» nach einem
  `DRAFT`-Fehler): nur aus `DRAFT` mit Text bis 4'000 Zeichen.
  `{ state: 'QUEUED', parseId: newUuid(), parseIdSent: false, dictatedAt: dictatedAtForSplit(section, now), lastError: null }`,
  `await persistNow()`, dann `queue.kick('SPLIT', sectionId)`. **Entscheid:** Jedes Aufteilen läuft
  über die Warteschlange. So gibt es nie zwei Anfragen gleichzeitig, und ein neues Diktat überholt
  kein älteres wartendes. Mit Netz und leerer Warteschlange sendet der Läufer sofort; die Person
  sieht wie in Stufe 1 «Wird aufgeteilt …» mit «Abbrechen». Ohne Netz (`navigator.onLine`
  falsch) wird nichts gesendet; der Abschnitt zeigt «Wird aufgeteilt, sobald du wieder Empfang
  hast».
- **`tryNow(sectionId)`** («Jetzt versuchen» an einem `QUEUED`-Abschnitt): ruft
  `queue.kick('MANUAL', sectionId)`. Ersetzt `resume()`, das entfällt. Weil der Läufer der Reihe nach arbeitet, startet
  der Knopf die ganze Warteschlange sofort; der angetippte Abschnitt bekommt die sichtbare
  Warteanzeige, sobald er an der Reihe ist.
- **`editQueued(sectionId): 'OK' | 'BLOCKED'`** («Bearbeiten» an einem `QUEUED`-Abschnitt):
  **Entscheid:** Der Text eines wartenden Abschnitts ist nicht direkt bearbeitbar (sonst ginge
  unter derselben `parseId` ein anderer Text hinaus, und der Server lieferte das Ergebnis des alten
  Texts). «Bearbeiten» setzt ihn auf `DRAFT` zurück: `parseId: null`, `parseIdSent: false`,
  `lastError: null`, `dictatedAt` **bleibt** («morgen» bleibt der Tag des Diktierens).
  - Ist `parseIdSent` wahr, fragt die Komponente vorher mit `window.confirm`: «Dieser Text wurde
    vielleicht schon aufgeteilt. Bearbeitest du ihn, geht dieses Ergebnis verloren, und das neue
    Aufteilen zählt nochmals zum Tageslimit.» Ist `parseIdSent` falsch (nie gesendet, oder neue
    `parseId` nach `DICTATION_UNAVAILABLE`), geht es ohne Rückfrage: Es kann kein Ergebnis geben.
  - Es gibt höchstens einen `DRAFT`-Abschnitt (B.8). Steht in einem anderen `DRAFT` schon Text,
    liefert die Funktion `BLOCKED`, und die Komponente zeigt
    `showNotice('Erst den anderen Text aufteilen', 'Im Feld steht noch ein Text, der nicht aufgeteilt ist.')`.
    Ein leerer anderer `DRAFT` wird dabei entfernt.
- **`removeSection(sectionId)`** («Entfernen»): auch für `QUEUED`, mit der bestehenden Rückfrage
  «Diesen Text verwerfen?». Nicht für `PARSING` (die Antwort ist unterwegs).
- **`resplit(sectionId)`** («Neu aufteilen»): **Entscheid:** gesperrt, solange ein `DRAFT` mit
  Text oder ein `PARSING` besteht; ein `QUEUED` sperrt nicht. Ein leerer `DRAFT` wird entfernt.
  Sonst wie Stufe 1.
- **`discard()`** («Verwerfen»): verwirft wie bisher den ganzen Datensatz, also auch wartende
  Texte; das «Rückgängig» bringt sie zurück und ruft danach `queue.kick('OPEN')`.
- **`reopen()`** (Blatt bzw. Dialog geöffnet): `loadFor`, `queue.kick('OPEN')`, dann wie bisher
  die Neuprüfung der Karten. Die Schleife über `refetchOnReopen` entfällt.

Reine Hilfen in `lib/dictation-queue.ts`:

```ts
export function dictatedAtForSplit(section: DictationSection, now: Date): string
// section.dictatedAt, wenn gesetzt und nicht abgelaufen (isQueueExpired), sonst now.toISOString()
export function pendingSections(record: DictationRecord | null): DictationSection[] // QUEUED und PARSING, in Reihenfolge
export function draftSection(record: DictationRecord | null): DictationSection | null // der (einzige) DRAFT
```

`useDictation` liefert statt `activeSection` jetzt `draftSection`, `pendingSections`, `inflight`
(reaktiv, `ReadonlySet<string>` der `parseId`s), `online` (reaktiv aus `navigator.onLine` und den
Ereignissen `online`/`offline`), `split`, `tryNow`, `editQueued`; `resume` und `activeSection`
entfallen. `hasText` zählt `QUEUED` wie bisher mit (alles ausser `REVIEW` mit Text).

### B.6 Zwei Tabs: nie doppelt bezahlt

Drei Schichten, jede für sich ausreichend für den häufigen Fall:

1. **Gleiche `parseId`:** Automatisch gesendet wird nur eine schon gespeicherte `parseId`
   (B.1). Senden zwei Tabs dieselbe, wartet der zweite Aufruf im Server auf dasselbe Versprechen
   (`inflight`) oder holt das gespeicherte Ergebnis ab: ein Lauf, eine Zählung.
2. **Sperre:** `navigator.locks` (`ifAvailable`) lässt nur einen Tab gleichzeitig senden (B.4.3).
3. **Gespeicherte `parseId` gewinnt:** Vor jedem Senden liest `sendSection` den gespeicherten
   Datensatz und gleicht ab:

   ```ts
   export function adoptStoredParseId(
     current: DictationRecord,
     stored: DictationRecord | null,
     sectionId: string,
   ): DictationRecord
   ```

   Gehört `stored` zum selben `dictationId` und hat derselbe Abschnitt dort eine **andere**,
   nicht leere `parseId` (ein anderer Tab hat nach `DICTATION_UNAVAILABLE` eine neue vergeben oder
   schon aufgeteilt), übernimmt der Abschnitt im Speicher diese `parseId` mit
   `parseIdSent: stored.parseIdSent || stored.state !== 'QUEUED'`. Sonst bleibt alles. Hat der
   andere Tab schon aufgeteilt (`REVIEW`), holt das Senden mit dessen `parseId` das gespeicherte
   Ergebnis kostenlos ab.

Nach dem Review verschärft: `checkStored` statt `adoptStoredParseId`, siehe Nachtrag C.2.

Mehr Abgleich zwischen Tabs (Karten, Bearbeitungen) gibt es nicht; das bleibt die Grenze von Stufe
1 (F-13).

### B.7 Älter als 7 Tage

```ts
export const QUEUE_EXPIRY_MARGIN_MS = 60 * 60 * 1000
export function isQueueExpired(dictatedAt: string | null, now: Date): boolean
// true, wenn dictatedAt fehlt, ungültig ist oder länger als
// DICTATION_MAX_AGE_DAYS · 24 h − QUEUE_EXPIRY_MARGIN_MS zurückliegt
export function expireQueuedSection(record: DictationRecord, sectionId: string): DictationRecord
// QUEUED oder verwaistes PARSING → DRAFT, parseId null, parseIdSent false, dictatedAt null,
// lastError { code: 'DICTATION_QUEUE_EXPIRED', message: dictationErrorMessage('DICTATION_QUEUE_EXPIRED', 0) }
```

**Entscheid:** Ein Text, der länger als 7 Tage (minus 1 Stunde Reserve für die Laufzeit) wartet,
wird **nicht** automatisch aufgeteilt, weil der Server sonst still ab heute rechnete (F-9). Er
geht zurück ins Feld mit der Meldung: «Dieses Diktat ist älter als 7 Tage und wurde nicht
automatisch aufgeteilt. Zeitangaben wie ‹morgen› würden jetzt ab heute gerechnet. Bitte prüfe den
Text und teile ihn neu auf.» `dictatedAt` wird geleert, damit das neue Aufteilen ehrlich ab jetzt
rechnet. Ein Ergebnis kann dabei nicht verloren gehen: Ein Ergebnis auf dem Server liegt nur 24
Stunden. Dasselbe gilt für ein verwaistes `PARSING` dieses Alters und für `dictatedAtForSplit`
(ein `DRAFT` mit altem Zeitpunkt aus einem früheren Fehler rechnet beim Aufteilen ab jetzt).

### B.8 Anzeige und Rückmeldung

**Abschnitte in der Oberfläche.** Der Bereich zum Diktieren (Blatt ohne Karten, und der untere
Teil der Prüfliste) zeigt neu:

1. jeden Abschnitt aus `pendingSections`, in Reihenfolge, als `DictationCapture` mit diesem
   Abschnitt (kompakte Darstellung, nur Lesen);
2. darunter das Feld für den Text: `DictationCapture` mit `draftSection` (ohne `DRAFT`: `null`, der
   Abschnitt entsteht beim ersten Zeichen, wie bisher). **Entscheid:** Es gibt höchstens einen
   `DRAFT`. Das Feld ist ausgeblendet, solange ein Abschnitt sichtbar erwartet wird
   (`awaiting` nicht leer), wie in Stufe 1, damit die Tastatur beim Erscheinen der Prüfliste
   nicht mitten im Tippen springt.

Diese Zusammenstellung steckt in einem neuen Baustein **`DictationPanel.vue`**: mit Karten
`DictationReview`, sonst Liste plus Feld. `QuickCapture` benutzt ihn (und in Teil A der Dialog).
`DictationReview` rendert in seinem unteren Bereich dieselbe Liste plus Feld (kompakt), statt
nur `activeSection`.

**`DictationCapture.vue`, Darstellung je Zustand:**

| Zustand                                             | Anzeige                                                                                                                                                                                                               |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `QUEUED`                                            | Text grau, höchstens 3 Zeilen (wie `PARSING`); darunter `role="status"` der Text aus `queuedStatusText`; Knöpfe «Jetzt versuchen» (outline, sm), «Bearbeiten» (ghost, sm), «Entfernen» (ghost, sm, wenn `removable`). |
| `PARSING`, sichtbar erwartet                        | unverändert: «Wird aufgeteilt …» mit «Abbrechen».                                                                                                                                                                     |
| `PARSING`, nicht erwartet (unterwegs oder verwaist) | kleiner Kreisel und «Wird im Hintergrund aufgeteilt …» (ersetzt «Das Ergebnis erscheint beim nächsten Öffnen.»; es erscheint jetzt von selbst).                                                                       |
| `DRAFT`                                             | unverändert (Feld, Fehler, «Aufteilen»).                                                                                                                                                                              |

```ts
// lib/dictation-queue.ts
export function queuedStatusText(section: DictationSection, context: { online: boolean }): string
```

| Lage                                                    | Text                                                                             |
| ------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `!online`, oder `lastError.code === null` (Netzfehler)  | «Kein Empfang. Wird aufgeteilt, sobald du wieder Empfang hast.»                  |
| `lastError.code === 'DICTATION_UNAVAILABLE'`            | «Der Dienst ist gerade nicht erreichbar. Es wird automatisch nochmals versucht.» |
| `lastError.code === 'DICTATION_BUSY'`                   | «Ein anderes Diktat wird gerade aufgeteilt. Deins folgt automatisch.»            |
| `lastError === null`, online (wartet auf das vorherige) | «Wird gleich aufgeteilt …»                                                       |

Die Zeile «Dein Text bleibt gespeichert.» steht bei `QUEUED` immer als zweite, kleine Zeile.

**Rückmeldung, wenn das Blatt bzw. der Dialog zu ist.** Neu `composables/useDictationSurface.ts`
(modulweit):

```ts
export type DictationSurfaceKind = 'sheet' | 'dialog'
export interface DictationSurfaceHandle {
  /** Synchron öffnen (Fokus im Ereignis, siehe A.1). */
  open(): void
  isOpen(): boolean
}
export function registerDictationSurface(
  kind: DictationSurfaceKind,
  handle: DictationSurfaceHandle,
): () => void
export function openDictation(): void // Paket Q: das Blatt; Paket G: je nach Layout (A.1)
export const dictationSurfaceOpen: ComputedRef<boolean> // irgendeine Oberfläche offen
```

`QuickCapture` meldet sich als `sheet` an; `isOpen()` ist `open && activeMode === 'dictation'`.

`useDictation` ruft nach jedem `send` (über `onOutcome`) die reine Funktion

```ts
export function queueOutcomeNotice(
  outcome: SendOutcome,
): { title: string; body: string; action: 'REVIEW' | 'SHOW' } | null
```

- Abschnitt jetzt `REVIEW` → «Diktat aufgeteilt», «Bereit zur Prüfung.», Aktion «Prüfen».
- Abschnitt jetzt `DRAFT` mit `lastError` (endgültiger Fehler, «nichts gefunden», abgelaufen) →
  «Diktat nicht aufgeteilt», die Meldung aus `lastError`, Aktion «Ansehen».
- `STILL_QUEUED`, `SKIPPED` → `null` (kein Lärm bei jedem Fehlversuch).

Gezeigt wird die Meldung mit `showNotice(title, body, { label, run: openDictation })` nur, wenn
`dictationSurfaceOpen` falsch ist. Bei offener Oberfläche ändert sich die Anzeige an Ort und Stelle
(die Karten erscheinen). **Entscheid:** Das gilt für jedes Ende eines Wartens, nicht nur für
Nachgesendetes; auch ein Ergebnis, das nach «Abbrechen» oder einem Neuladen ankommt, meldet sich
so. **Nichts öffnet sich von selbst.** Die bestehende Meldung zu `truncated` bleibt zusätzlich.

**Punkt am runden Knopf:** unverändert, solange Karten bestehen (`hasCards`), mit
`aria-label` «Schnell erfassen, Diktat bereit zur Prüfung». **Entscheid:** Für wartende Texte gibt
es keinen eigenen Punkt; der Punkt heisst nur «bereit zur Prüfung».

**Tageslimit:** Nachgesendetes zählt wie jedes Diktat (der Server zählt beim Senden).
`useParseDictation` entwertet danach wie bisher `qk.dictation.all`.

### B.9 Wo die Warteschlange lebt

Heute baut `QuickCapture` den Baustein (`provideDictation`, F-2). Das reicht für Stufe 2 nicht
sauber, weil der Läufer unabhängig von jeder Oberfläche laufen muss und in Teil A der Dialog
denselben Baustein braucht. Deshalb:

- **`AppShell.vue`** ruft `provideDictation()` in seinem `setup` (dort, wo auch
  `useServerEvents()` steht; die Shell lebt so lange wie die Anmeldung). `QuickCapture` und alle
  Diktat-Bausteine benutzen `injectDictation()`.
- **`provideDictation()`** baut wie bisher den Baustein und zusätzlich, einmal, den Läufer
  (`createDictationQueue`, modulweit gemerkt) mit den Abhängigkeiten dieser Instanz
  (`parseMutation.mutateAsync`, `store`, `persistNow`, `newUuid`, `navigator.locks` falls
  vorhanden, `setTimeout`). Es hängt die Auslöser an: `window` `online` und `offline` (auch für
  `online` im Baustein), `LIVE_RECONNECTED_EVENT`, `document` `visibilitychange` (sichtbar →
  `VISIBLE`; verborgen → wie bisher sichern), `window` `pageshow`. Abbau mit `onScopeDispose`:
  Ereignisse weg, `queue.stop()`, modulweite Referenz auf `null` (Abmelden hängt die Shell ab;
  der Datensatz bleibt nach Entscheid 29 von Stufe 1 auf dem Gerät).
- **`loadFor`** ruft nach dem Laden `queue?.kick('START')` (App-Start, Wechsel des Mandanten).
- `useDictation()` ohne Anbieter (Rückfall von `injectDictation`) baut **keinen** Läufer.
- `ProcurementDialogHost.vue` bleibt unverändert; sein Muster (F-10) ist das Vorbild.

### B.10 Tests Paket Q

Alle ohne Netz, mit falscher API und `vi.useFakeTimers()`.

- `lib/dictation-queue.spec.ts` (neu):
  - `failureRoute`: jede Zeile der Tabelle in B.3 (Netzfehler, 502 ohne Code, 504 ohne Code,
    503 `DICTATION_UNAVAILABLE`, 409, 504 `DICTATION_TIMEOUT`, 429, 402, 422 beide, 503
    `DICTATION_DISABLED`, 500 `DICTATION_MISCONFIGURED`, 410, 400, 401).
  - `nextRetryDelay`: 1 → 5 s, 2 → 15 s, 3 → 60 s, 4 und 9 → 300 s.
  - `nextQueuedSection`: Reihenfolge der Abschnitte; `PARSING` in `inflight` übersprungen,
    verwaistes `PARSING` genommen; `skip`; `DRAFT` und `REVIEW` nie; verworfener Datensatz → null.
  - `isQueueExpired`: 6 Tage 22 h nein, 6 Tage 23 h 30 min ja, ungültig ja, null ja;
    `dictatedAtForSplit` behält einen frischen Zeitpunkt und ersetzt einen abgelaufenen.
  - `expireQueuedSection`: Felder wie in B.7; andere Abschnitte unverändert.
  - `adoptStoredParseId`: andere `parseId` im Speicher → übernommen; gleiche → unverändert
    (gleiche Referenz); anderer `dictationId` → unverändert; `REVIEW` im Speicher → `parseId`
    übernommen, `parseIdSent` true.
  - `queuedStatusText`: alle vier Lagen.
  - `queueOutcomeNotice`: `REVIEW` → «Diktat aufgeteilt»; `DRAFT` mit Fehler → «Diktat nicht
    aufgeteilt» mit der Meldung; `STILL_QUEUED` → null.
  - `sendSection` mit falschen Abhängigkeiten (Speicher als Variable, `parse` als `vi.fn`):
    - `persist` wird **vor** `parse` aufgerufen, und der gespeicherte Stand ist `PARSING` mit
      `parseIdSent: true`;
    - Erfolg mit Karten → `REVIEW`, Karten da, `LEFT_QUEUE`;
    - `TypeError('Load failed')` → `QUEUED`, gleiche `parseId`, `STILL_QUEUED`;
    - 503 `DICTATION_UNAVAILABLE` → `QUEUED` mit **neuer** `parseId`, `parseIdSent: false`, und
      `persist` vor der Rückkehr; das nächste Senden benutzt diese neue `parseId`;
    - 409 nicht im Vordergrund → `QUEUED`, gleiche `parseId`; im Vordergrund mit
      `stillAwaited` → nachgefragt nach 3 s, dann Erfolg;
    - 504 `DICTATION_TIMEOUT` → `DRAFT`, `parseId` null, `LEFT_QUEUE`;
    - 410 → `DRAFT` mit `DICTATION_RESULT_EXPIRED`;
    - abgelaufen (8 Tage) → kein `parse`-Aufruf, `DRAFT` mit `DICTATION_QUEUE_EXPIRED`;
    - gespeicherte andere `parseId` → gesendet wird die gespeicherte;
    - Antwort, nachdem der Abschnitt inzwischen entfernt wurde → nichts geändert;
    - `markInflight` an und wieder aus, auch bei Fehler.
  - `createDictationQueue` mit falschem `send`:
    - drei `QUEUED` → drei Aufrufe nacheinander, der zweite erst nach dem Ende des ersten (nie
      zwei offene Versprechen);
    - `kick` während eines Durchgangs → genau ein weiterer Durchgang danach;
    - `STILL_QUEUED` → Timer 5 s, dann 15 s, 60 s, 300 s, 300 s; ein `LEFT_QUEUE` setzt zurück;
    - offline: kein `send`, Timer 60 s; `kick('ONLINE')` sendet sofort und setzt zurück;
      `kick('MANUAL')` sendet auch offline;
    - `withLock` mit `acquired: false` → kein `send`, Timer 5 s;
    - `foreground` nur für den genannten Abschnitt;
    - `send` liefert `LEFT_QUEUE`, aber `next` nennt denselben Abschnitt wieder → kein
      Endlos-Durchgang;
    - `send` wirft → Durchgang endet, Timer gesetzt;
    - nach `stop()` keine Timer und keine Sendungen mehr;
    - leere Warteschlange → kein Timer.
- `lib/dictation-drafts.spec.ts` (erweitert): Datensatz ohne `parseIdSent` und ohne `QUEUED`
  (Stufe-1-Form) lädt; `PARSING` mit `lastError` → `QUEUED` mit derselben `parseId` und
  `parseIdSent: true`; `PARSING` ohne Fehler → `parseIdSent: true`; `QUEUED` ohne `parseId` →
  `DRAFT`; `QUEUED` übersteht Speichern und Laden.
- `lib/dictation-review.spec.ts` (angepasst): `applyParseFailure` mit den drei Wegen (statt
  `keepParseId` → bleibt `PARSING`); `refetchOnReopen`-Tests entfallen; `shouldCloseRecord` mit
  `QUEUED` → falsch; `dictationErrorMessage('DICTATION_QUEUE_EXPIRED')`; `errorAction` dafür null.
- Kein Test für Komponenten (wie bisher). Kein Backend-Test nötig; `test:api` muss unverändert
  grün sein.

---

## 3. Teil A: Alle Geräte (Paket G, danach)

### A.1 Breites Layout: Einstieg und Dialog

**Einstieg.** `AppShell.vue` bekommt in der Seitenleiste (nur ab `md`) einen Eintrag **«Diktat»**,
direkt **über** der Navigation «Bereiche» (vor «Heute»), als `button` (keine Route):

- Klassen wie die Bereichseinträge der Seitenleiste, also etwa
  `hidden md:flex items-center gap-2.5 rounded-md px-3 py-2 text-sm`; Symbol `Mic` aus `lucide-vue-next` (`size-4`), Text «Diktat».
- Rechts ein Punkt wie am runden Knopf (`size-2.5 rounded-full bg-destructive`), solange Karten
  bestehen; `aria-label` dann «Diktat, bereit zur Prüfung», sonst «Diktat».
- Sichtbar nach `dictationTabVisible({ …, lastMode: '' })`: eingerichtet, oder Karten, oder ein
  gespeicherter Text (also auch ohne Schlüssel und ohne Empfang erreichbar). Während der Stand
  lädt, bleibt er verborgen, ausser es gibt Text oder Karten.
- Klick → `openDictation()`.

**Entscheid:** Kein globales Tastenkürzel zum Öffnen (Konflikte mit Browser und Diktierfunktion);
zusätzlich führt die Aktion «Prüfen» bzw. «Ansehen» der Meldungen aus B.8 hinein. Die Telefon-
Bodenleiste bleibt unverändert; dort bleibt der runde Knopf der Einstieg.

**Welche Oberfläche.** Neu `composables/useMediaQuery.ts`:

```ts
export function useMediaQuery(query: string): Readonly<Ref<boolean>> // matchMedia + change; ohne window: false
export const WIDE_QUERY = '(min-width: 768px)' // Tailwind md
export function isWideLayout(): boolean // matchMedia(WIDE_QUERY).matches, ohne window false
```

`openDictation()` (in `useDictationSurface.ts`) öffnet **synchron** im breiten Layout den Dialog,
sonst das Blatt. Wechselt das Layout über die Grenze, schliesst die jeweils andere Oberfläche
(`watch` auf `useMediaQuery(WIDE_QUERY)` in `QuickCapture` bzw. im Dialog, mit `flush()`); die
offene Prüfliste bleibt im Datensatz.

**Dialog.** Neu `components/dictation/DictationDialog.vue`, in `AppShell.vue` direkt nach
`<QuickCapture />` eingehängt, nicht teleportiert:

- Nur gerendert, wenn das Layout breit ist (`v-if` auf `useMediaQuery(WIDE_QUERY)`).
- **Bleibt gerendert, auch geschlossen** (wie das Blatt): geschlossen mit `invisible`,
  `pointer-events-none`, `opacity-0`, `inert`, `aria-hidden="true"`. Grund: Auf dem iPad öffnet
  iOS die Bildschirmtastatur nur, wenn der Fokus **im Tipp-Ereignis selbst und synchron** gesetzt
  wird. `open()` (über `registerDictationSurface('dialog', …)`) nimmt deshalb `inert` weg, merkt
  sich das fokussierte Element (`returnFocus`), setzt den Fokus synchron und setzt erst
  danach `open` auf `true`; zuletzt `dictation.reopen()`.
- Hintergrund `fixed inset-0 z-50 flex justify-center bg-black/40 p-4`, `items-center`; Klick
  daneben schliesst (`@click.self`).
- Feld `role="dialog"`, `aria-modal="true"`, `aria-labelledby` auf die Überschrift «Diktat»
  (`h2`, `tabindex="-1"`); `flex w-full max-w-2xl flex-col rounded-xl border bg-card shadow-lg`;
  **Höhe fest** `h-[min(44rem,85dvh)]`, damit der Dialog beim Wechsel vom Textfeld zur Prüfliste
  nicht springt. Kopf: Überschrift und Schliessen-Knopf (`X`, `aria-label` «Schliessen», 44 px).
  Inhalt: `<DictationPanel layout="dialog" @close="close" />` mit `p-4`, ohne
  `safe-area-inset-bottom`.
- **Tastatur auf dem iPad:** `useKeyboardInset()` auch hier. Ist `inset > 0`, steht das Feld oben
  (`items-start`, Abstand `16px` plus `visualViewport.offsetTop`) und seine Höhe ist
  `min(44rem, viewportHeight − 32px)`. Am Computer ist `inset` immer 0 und nichts ändert sich.
- Schliessen: `open = false`, Fokus aus dem Dialog nehmen, `dictation.flush()`, Fokus zurück auf
  `returnFocus` (meist den Eintrag «Diktat»), sofern es noch im Dokument steht.
- Genau eine offene Prüfliste pro Gerät bleibt: Blatt und Dialog zeigen denselben modulweiten
  Datensatz (`injectDictation`, F-2), gleich über welchen Einstieg.

**Was im Diktat-Weg `md:hidden` ist, muss breit gehen:**

| Baustein                                                                                              | Heute                                 | Neu                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `QuickCapture.vue`                                                                                    | Knopf, Hintergrund, Blatt `md:hidden` | bleibt so (Telefon-Layout); der Dialog übernimmt ab `md`.                                                                                                                                 |
| `DictationDuplicatePreview.vue`                                                                       | `md:hidden`, Blatt von unten          | `md:hidden` weg; ab `md` mittig: Hintergrund `md:items-center md:justify-center md:p-4`, Feld `md:max-w-md md:rounded-xl md:border md:pb-4`. `z-[70]` bleibt (über Dialog und Meldungen). |
| `DictationKindPicker.vue`, `DictationCardEditor.vue`, `DictationDraftCard.vue`, `DictationReview.vue` | keine Breakpoints                     | unverändert; im Dialog trägt `DictationReview` den Rand unten selbst (`pt-3`, kein `safe-area`).                                                                                          |

**Stapelung im Dialog.** Der Dialog liegt in `#app` mit `z-50`. Die Details-Dialoge (`TaskDialog`,
`EventDialog` `z-50`; `ItemDialog`, `ShipmentDialog` über `ProcurementDialogFrame` `z-50`) rendert
`DictationReview` per `<Teleport to="body">`; sie hängen also **nach** `#app` im DOM und liegen bei
gleichem `z-50` darüber. `DictationDuplicatePreview` (`z-[70]`) und `NoticeToasts` (`z-[60]`)
liegen ohnehin darüber. **Entscheid:** Daran wird nichts geändert; der Dialog wird nicht
teleportiert und bekommt keinen höheren `z-index` als `z-50`. Der Wurzelknoten der Shell bildet
keinen eigenen Stapelkontext (kein `transform`, kein `z-index`), das bleibt so.

### A.2 Tastatur: Bildschirm- und Hardware-Tastatur

**Absenden.** Neu in `lib/dictation-platform.ts`:

```ts
export type SubmitKeyMode = 'ENTER' | 'MOD_ENTER'
export function submitKeyModeOf(media: { coarse: boolean; anyFine: boolean }): SubmitKeyMode
// coarse && !anyFine → 'ENTER' (nur Touch: Telefon, Tablet ohne Trackpad); sonst 'MOD_ENTER'
```

`media` kommt aus `useMediaQuery('(pointer: coarse)')` und `useMediaQuery('(any-pointer: fine)')`
(reaktiv: ein iPad, an das eine Tastatur mit Trackpad angesteckt wird, wechselt).

`isSubmitKey` (`lib/quick-capture.ts`) bekommt den Modus:

```ts
export function isSubmitKey(
  event: {
    key: string
    shiftKey: boolean
    ctrlKey: boolean
    metaKey: boolean
    isComposing: boolean
  },
  mode: SubmitKeyMode,
): boolean
// isComposing → false; key ≠ 'Enter' → false; ctrlKey || metaKey → true;
// shiftKey → false; mode 'ENTER' → true; 'MOD_ENTER' → false
```

- **Touch** (`ENTER`): wie Stufe 1, die Eingabetaste («Senden») teilt auf, Umschalt+Eingabe macht
  eine neue Zeile. `enterkeyhint="send"`.
- **Hardware-Tastatur** (`MOD_ENTER`): Eingabe macht eine neue Zeile; **Strg+Eingabe** bzw.
  **⌘+Eingabe** teilt auf. `enterkeyhint="enter"`. Neben «Aufteilen» steht klein
  `<kbd>` «Strg + Enter» bzw. auf dem Mac «⌘ + Enter» (`shortcutLabel(platform)`, A.3). Grund:
  Windows-Spracheingabe und macOS-Diktat können Zeilenumbrüche einfügen, und am Computer erwartet
  niemand, dass die Eingabetaste ein Formular mit Kosten abschickt.
- Strg/⌘+Eingabe gilt in beiden Modi.

**Escape.** Im Blatt wie bisher (`@keydown.esc` am Blatt). Im Dialog am Feld (`@keydown`), nur
ohne `event.isComposing` (sonst bricht Escape eine Eingabemethode ab, nicht den Dialog). Escape
aus einem teleportierten Details-Dialog oder der Duplikat-Vorschau erreicht den Diktat-Dialog
nicht (anderer DOM-Zweig); die Vorschau und `ProcurementDialogFrame` schliessen sich selbst.

**Fokus.**

- Öffnen ohne Karten: Fokus synchron ins Textfeld (`focusTarget(panel)`), wie im Blatt.
- Öffnen mit Karten: Fokus auf die Überschrift «Diktat» (`tabindex="-1"`), nicht auf
  «Verwerfen» oder «Übernehmen».
- **Fokusfalle** im Dialog: neu `lib/focus-trap.ts`:

  ```ts
  export const FOCUSABLE_SELECTOR: string // a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])
  export function wrapFocusIndex(current: number, count: number, backwards: boolean): number | null
  // count 0 → null; vorwärts vom letzten → 0; rückwärts vom ersten (oder -1) → count − 1; sonst null (Browser macht es)
  ```

  Der Dialog fängt `Tab` am Feld ab und setzt den Fokus nur beim Überlauf um. Weil der Griff am
  Feld hängt, wirkt er in teleportierten Details-Dialogen nicht; sie bleiben frei bedienbar.

  **Abgelöst (03.12.2026):** Alle modalen Fenster der App, auch der Diktat-Dialog, benutzen
  `composables/useModalFocus.ts`. Nur das oberste offene Fenster fängt `Tab`, und zwar bei jedem
  Schritt (`nextTabMove`), weil Safari ab Werk nur Textfelder ansteuert; in Datums- und
  Zeitfeldern macht es der Browser, und ein `focusin`-Wächter holt den Fokus zurück.
  `wrapFocusIndex` gibt es nicht mehr; die reine Logik (`stepTarget`, `trapTarget`,
  `topOpenDialog`) steht weiter in `lib/focus-trap.ts`.

- Schliessen: Fokus zurück (A.1).

**Textfeld im Dialog.** `DictationCapture` bekommt `layout?: 'sheet' | 'dialog'` (Vorgabe
`sheet`), durchgereicht von `DictationPanel`. Im Dialog: `rows` 10, Feld füllt den Inhalt
(`min-h-40 flex-auto resize-none`, wie im Blatt), weil der Dialog eine feste Höhe hat. **Entscheid:**
kein automatisches Wachsen, kein Ziehgriff; ein langer Text scrollt im Feld.

**`useKeyboardInset`** nur im Blatt (Telefon) und im Dialog (iPad, A.1). Nirgends sonst.

### A.3 Hinweis je Plattform

Neu in `lib/dictation-platform.ts`:

```ts
export type DictationPlatform = 'IOS' | 'ANDROID' | 'MAC' | 'WINDOWS' | 'OTHER'
export interface NavigatorLike {
  userAgent: string
  maxTouchPoints?: number
  userAgentData?: { platform?: string; mobile?: boolean } | null
}
export function dictationPlatformOf(nav: NavigatorLike | null | undefined): DictationPlatform
export const DICTATION_PLATFORM_HINTS: Record<DictationPlatform, string>
export function shortcutLabel(platform: DictationPlatform): string // MAC und IOS → '⌘ + Enter', sonst 'Strg + Enter' (Nachtrag C.6)
```

Erkennung, in dieser Reihenfolge:

1. Ohne `nav` → `OTHER`.
2. `userAgentData.platform` (Chromium) gesetzt: `'Android'` → `ANDROID`, `'Windows'` →
   `WINDOWS`, `'macOS'` → `MAC`, `'iOS'` → `IOS`, sonst (`'Linux'`, `'Chrome OS'`, …) → `OTHER`.
3. `userAgent` enthält `iPhone`, `iPad` oder `iPod` → `IOS`.
4. `userAgent` enthält `Macintosh` und `maxTouchPoints > 1` → `IOS` (iPadOS meldet sich als Mac).
5. `Android` → `ANDROID`; `Windows` → `WINDOWS`; `Macintosh` oder `Mac OS X` → `MAC`.
6. sonst `OTHER` (Linux, ChromeOS, unbekannt).

Texte (kurz, Schweizer Schreibung):

| Plattform | Hinweis                                                                                                                           |
| --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `IOS`     | «Tippe auf das Mikrofon der Tastatur und sprich alles in einem Zug. Am besten mit Tastatur und Diktat auf ‹Deutsch (Schweiz)›.»   |
| `ANDROID` | «Tippe auf das Mikrofon der Tastatur (etwa Gboard) und sprich alles in einem Zug. Am besten mit der Sprache ‹Deutsch (Schweiz)›.» |
| `MAC`     | «Drücke zweimal die Taste fn (Globus) oder wähle Bearbeiten > Diktat starten und sprich alles in einem Zug.»                      |
| `WINDOWS` | «Drücke Windows-Taste + H für die Spracheingabe und sprich alles in einem Zug.»                                                   |
| `OTHER`   | «Sprich mit der Diktierfunktion deines Geräts oder tippe den Text.»                                                               |

Gezeigt:

- in `DictationCapture`, nicht kompakt, solange das Feld leer ist: als kleine graue Zeile
  (`text-xs text-muted-foreground`) unter dem Feld, anstelle der Zähler-Zeile. Nicht in der
  kompakten Form («+ Noch etwas diktieren»), dort ist der Platz knapp und die Person kennt den Weg.
  Der Platzhalter bleibt «Einfach alles diktieren: Termine, Aufgaben, Einkäufe, Pakete …».
- in den Einstellungen (A.4).

Die Plattform wird einmal beim Laden des Moduls aus `navigator` bestimmt
(`dictationPlatformOf(typeof navigator === 'undefined' ? null : navigator)`), nicht reaktiv.

Mit eingerichtetem Mikrofon steht davor der Hinweis auf den Mikrofon-Knopf; siehe
`docs/spec-diktat-stimme.md` (Nachtrag 09.12.2026).

### A.4 Einstellungen

`views/SettingsView.vue`, Abschnitt «Diktat», neuer Einleitungstext (ersetzt den heutigen):

> Alles in einem Zug diktieren: auf dem Telefon über den runden Knopf (Reiter «Diktat»), auf
> Tablet und Computer über «Diktat» in der Seitenleiste. Claude teilt den Text in Aufgaben,
> Termine, Besorgungen und Sendungen auf, und du prüfst, bevor etwas angelegt wird. Ohne Empfang
> merkt sich die App den Text und teilt ihn auf, sobald sie wieder Empfang hat, solange sie offen
> ist. Den Schlüssel und das Tageslimit legt die `.env` auf dem Server fest.

In der Karte darunter, nach der Statuszeile:

- «Auf diesem Gerät: » + `DICTATION_PLATFORM_HINTS[platform]`;
- klein: «Die Spracherkennung macht dein Gerät bzw. dessen Hersteller (Apple, Google, Microsoft),
  nicht der Planner. Die Windows-Spracheingabe nutzt dafür Online-Dienste von Microsoft.»

Nur Anzeige, keine Einstellung.

### A.5 Entwurf nachführen (`docs/entwurf-diktat.md`)

Jede Änderung trägt den Vermerk «(Entscheid 02.12.2026)». Bestehende Sätze werden ergänzt oder
ersetzt, die Liste «Auf dem iPhone zu prüfen» bleibt unverändert stehen.

**Paket G (Geräte):**

- Stand (Zeile 3): Nachsatz «Nachtrag 02.12.2026: Diktat auf allen Geräten (Entscheid 24)».
- Regel «Der Text bleibt auf dem Gerät» (Zeile 14): «iOS kann den Speicher einer Web-App …» →
  «Browser bzw. Betriebssystem können den Speicher einer Web-App bei sehr knappem Platz räumen».
- Abgrenzung (Zeile 22; im Auftrag «Was du bekommst» genannt): «Vorerst nur das iPhone …» →
  «Alle Geräte: Telefone (iPhone, Android), Tablets (iPad, Android-Tablets) und Computer
  (Windows, macOS, Linux). Gesprochen wird mit der Diktierfunktion des Geräts (Entscheid
  02.12.2026).»
- Begriffe (Zeile 28): «so wie ihn das iPhone aufgeschrieben hat» → «… das Gerät …».
- Neuer kurzer Abschnitt nach «So sieht es aus», «**Auf allen Geräten**»: Telefon (runder
  Knopf, Reiter «Diktat»), Tablet und Computer (Eintrag «Diktat» in der Seitenleiste, Dialog in
  der Mitte); Diktieren je Plattform (die fünf Texte aus A.3); am Computer Eingabe = neue Zeile,
  Strg/⌘+Eingabe = Aufteilen; eine Prüfliste pro Gerät, egal über welchen Einstieg.
- Ohne Empfang (Zeile 70): «Ob das iPhone-Diktat selbst ohne Netz funktioniert …» ergänzen:
  «Die Windows-Spracheingabe braucht Internet; bei Android und macOS hängt es von Gerät und
  Sprache ab.»
- Grenzfall Mundart (Zeile 186): «Das iPhone erkennt …» → «Die Spracherkennung der Geräte
  erkennt …».
- Datenschutz (Zeile 219): «das iPhone schickt den Text …» → «das Gerät schickt den Text …».
  Zeile 223 ersetzen: «Die Spracherkennung selbst macht das Gerät bzw. sein Hersteller: Apple
  (iPhone, iPad, Mac), Google (Gboard auf Android) oder Microsoft (Windows-Spracheingabe, über
  Online-Dienste von Microsoft). Ob Ton das Gerät verlässt, hängt von Gerät, Sprache und
  Einstellungen ab; der Planner bekommt nur den Text.»
- Bewusst weggelassen, «Desktop» (Zeile 233): ergänzen «aufgehoben am 02.12.2026: Diktat gibt
  es jetzt auf allen Geräten».
- Später, «Android» (Zeile 239): «umgesetzt (Entscheid 02.12.2026)».
- Nach «Auf dem iPhone zu prüfen» neu «**Auf weiteren Geräten zu prüfen**»: Android (Gboard-
  Mikrofon im Feld, «Senden» teilt auf, Text überlebt App-Wechsel), iPad (Eintrag in der
  Seitenleiste, Tastatur geht beim Tipp sofort auf, Dialog liegt über der Tastatur, Details- und
  Duplikat-Dialog liegen über dem Diktat-Dialog), macOS (fn zweimal bzw. Bearbeiten > Diktat
  starten im Feld, ⌘+Eingabe teilt auf, Eingabe macht eine Zeile), Windows (Windows-Taste + H,
  Strg+Eingabe, Escape schliesst nur den obersten Dialog).
- Entscheidungen 01.12.2026, «Gerät: Vorerst nur iPhone …» → anhängen «ersetzt am 02.12.2026,
  siehe 24». Entscheid 2 ergänzen: «auf anderen Geräten deren Diktierfunktion (siehe 24)».
- Neu **24. Gerät (02.12.2026):** wörtliches Zitat von Luca (Einleitung dieses Dokuments); alle
  Geräte, breites Layout mit Eintrag «Diktat» und Dialog, Strg/⌘+Eingabe am Computer.

**Paket Q (Stufe 2):**

- Stand (Zeile 3): Nachsatz «Stufe 2 umgesetzt (Entscheid 25)».
- Ohne Empfang, «Stufe 2» (Zeile 68): ergänzen «umgesetzt (Entscheid 02.12.2026)» und die
  Regeln in einem Satz: Funkloch, Störung beim Dienst und «besetzt» werden nachgesendet;
  Zeitüberschreitung, Tageslimit, Guthaben und Unbrauchbares nicht; älter als 7 Tage → zurück
  ins Feld; der Text eines wartenden Diktats lässt sich über «Bearbeiten» ändern.
- Grenzfälle, «Dienst nicht erreichbar» (Zeile 163): «Dazu der Knopf ‹Nochmals versuchen›» →
  «Die App versucht es selbst nochmals, solange sie offen ist; dazu ‹Jetzt versuchen›».
- Später, «Stufe 2» (Zeile 238): «umgesetzt».
- Aufwand, «Stufe 2» (Zeile 250): «umgesetzt am 02.12.2026».
- Technischer Teil, Zeile 435 «(Stufe 2 zusätzlich `QUEUED`)» → «(seit Stufe 2 zusätzlich
  `QUEUED`, siehe `docs/spec-diktat-geraete-stufe2.md`)»; Zeile 437 und Paket 7 (Zeile 464):
  Verweis auf diese Spezifikation.
- Neu **25. Stufe 2 (02.12.2026):** «Stufe 2 kannst du bitte auch gleich umsetzen»; die Regeln
  aus B.3 und B.7 in Kurzform.
- Auf dem iPhone zu prüfen: neuer Punkt «Flugmodus an, diktieren, ‹Aufteilen› → ‹Wird
  aufgeteilt, sobald du wieder Empfang hast›; Flugmodus aus → Prüfliste erscheint ohne Zutun,
  Punkt am runden Knopf, Meldung ‹Diktat aufgeteilt›».

`docs/spec-diktat.md` (Paket Q): unter der Einleitung ein Hinweis «Nachtrag: Stufe 2 und alle
Geräte in `docs/spec-diktat-geraete-stufe2.md`; dort überholt sind 5.4 (Abholen beim Öffnen),
5.5 (Fehler beim Aufteilen, `resume`) und 7.5 (`isSubmitKey`).» Die Zeile «Nicht Teil dieser
Stufe: Stufe 2 …, Android …» bekommt den Zusatz «(seit 02.12.2026 im Nachtrag)».

### A.6 Tests Paket G

- `lib/dictation-platform.spec.ts` (neu):
  - `dictationPlatformOf`: iPhone-Safari-UA → `IOS`; iPad-UA alt (`iPad`) → `IOS`; iPadOS-UA
    (`Macintosh`, `maxTouchPoints: 5`) → `IOS`; Mac-UA mit `maxTouchPoints: 0` → `MAC`;
    Android-Chrome-UA → `ANDROID`; Windows-Edge-UA → `WINDOWS`; Linux-Firefox-UA → `OTHER`;
    ChromeOS-UA → `OTHER`; `userAgentData.platform` gewinnt über einen widersprechenden UA
    (`'Windows'` → `WINDOWS`, `'Chrome OS'` → `OTHER`); `null` → `OTHER`. Die UA-Zeichenketten
    sind feste, erfundene Fixtures in der Datei.
  - `DICTATION_PLATFORM_HINTS`: jeder Text vorhanden, keiner enthält `'\u00df'`; `IOS` nennt
    «Deutsch (Schweiz)», `WINDOWS` «Windows-Taste + H», `MAC` «fn».
  - `submitKeyModeOf`: Touch → `ENTER`; Touch mit Trackpad → `MOD_ENTER`; Maus → `MOD_ENTER`.
  - `shortcutLabel`: `MAC` und `IOS` → «⌘ + Enter», sonst «Strg + Enter» (Nachtrag C.6).
- `lib/quick-capture.spec.ts` (angepasst): `isSubmitKey` mit Modus: `ENTER`: Enter ja,
  Umschalt+Enter nein, Komposition nein; `MOD_ENTER`: Enter nein, Strg+Enter ja, ⌘+Enter ja,
  Strg+Enter während Komposition nein; andere Taste nein.
- `lib/focus-trap.spec.ts` (neu): `wrapFocusIndex` vorwärts am Ende → 0; rückwärts am Anfang →
  letzter; rückwärts ohne Fokus im Feld (`-1`) → letzter; in der Mitte → null; `count` 0 → null.
  Seit 03.12.2026 `stepTarget` und `nextTabMove` statt `wrapFocusIndex` (siehe Fokus oben).
- Keine Komponententests (Node ohne DOM); die Leitung prüft im Browser: breites Layout, Dialog,
  Stapelung, Fokus, Escape, Tastatur auf dem iPad.

---

## 4. Pakete

Beide Pakete laufen **nacheinander**, zuerst Q, dann G. G baut auf dem Stand von Q auf (Datei-
überschneidungen sind gewollt). Kein Paket ändert Backend, `/shared`, Vertrag, Prompt oder
Wire-Schema.

### 4.1 Paket Q: Stufe 2

| Datei                                                        | Änderung                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/src/lib/dictation-queue.ts` (neu)                  | `failureRoute`, `nextRetryDelay`, `QUEUE_RETRY_MS`, `QUEUE_OFFLINE_POLL_MS`, `nextQueuedSection`, `pendingSections`, `draftSection`, `isQueueExpired`, `expireQueuedSection`, `dictatedAtForSplit`, `adoptStoredParseId`, `queuedStatusText`, `queueOutcomeNotice`, `sendSection`, `createDictationQueue` |
| `frontend/src/lib/dictation-queue.spec.ts` (neu)             | B.10                                                                                                                                                                                                                                                                                                      |
| `frontend/src/lib/dictation-drafts.ts` (+ `.spec.ts`)        | `QUEUED`, `parseIdSent`, `migrateSection`, Hinweis zum Rückweg                                                                                                                                                                                                                                            |
| `frontend/src/lib/dictation-review.ts` (+ `.spec.ts`)        | `applyParseFailure` mit Weg und `newId`; `refetchOnReopen` weg; `shouldCloseRecord` mit `QUEUED`; `DICTATION_QUEUE_EXPIRED` in `dictationErrorMessage`/`errorAction`                                                                                                                                      |
| `frontend/src/composables/useDictation.ts`                   | Läufer und Auslöser (B.9), `split` über die Warteschlange, `tryNow`, `editQueued`, `removeSection`, `resplit`, `reopen`, `inflight`/`online` reaktiv, `draftSection`/`pendingSections`, Meldungen (B.8); `BUSY_RETRY_*` nach `dictation-queue.ts`                                                         |
| `frontend/src/composables/useDictationSurface.ts` (neu)      | Anmeldung der Oberflächen, `openDictation` (in Q nur Blatt), `dictationSurfaceOpen`                                                                                                                                                                                                                       |
| `frontend/src/components/layout/AppShell.vue`                | `provideDictation()` im `setup`                                                                                                                                                                                                                                                                           |
| `frontend/src/components/layout/QuickCapture.vue`            | `injectDictation()` statt `provideDictation()`; Anmeldung als `sheet`; `DictationPanel` statt eigener Weiche; Kommentar nachführen                                                                                                                                                                        |
| `frontend/src/components/dictation/DictationPanel.vue` (neu) | Prüfliste oder Liste der wartenden Abschnitte plus Feld (B.8)                                                                                                                                                                                                                                             |
| `frontend/src/components/dictation/DictationCapture.vue`     | Darstellung `QUEUED` und `PARSING` im Hintergrund, Knöpfe «Jetzt versuchen», «Bearbeiten», «Entfernen»; `retry` ruft `split` bzw. `tryNow`                                                                                                                                                                |
| `frontend/src/components/dictation/DictationReview.vue`      | unterer Bereich: wartende Abschnitte plus Feld; Sperre von «Neu aufteilen» nach B.5                                                                                                                                                                                                                       |
| `frontend/src/api/queries.ts`                                | nur der Kommentar zu `DICTATION_NETWORK_MODE` (Stufe 2 entscheidet selbst, wann gesendet wird); kein Code                                                                                                                                                                                                 |
| `docs/entwurf-diktat.md`                                     | Stufe-2-Teil aus A.5                                                                                                                                                                                                                                                                                      |
| `docs/spec-diktat.md`                                        | Hinweis auf diesen Nachtrag (A.5)                                                                                                                                                                                                                                                                         |

### 4.2 Paket G: alle Geräte

| Datei                                                             | Änderung                                                                                                                                                              |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/src/lib/dictation-platform.ts` (neu)                    | `dictationPlatformOf`, `DICTATION_PLATFORM_HINTS`, `submitKeyModeOf`, `shortcutLabel`                                                                                 |
| `frontend/src/lib/dictation-platform.spec.ts` (neu)               | A.6                                                                                                                                                                   |
| `frontend/src/lib/focus-trap.ts` (neu) + `focus-trap.spec.ts`     | `FOCUSABLE_SELECTOR`, `wrapFocusIndex` (seit 03.12.2026 `nextTabMove`, `useModalFocus`)                                                                               |
| `frontend/src/lib/quick-capture.ts` (+ `.spec.ts`)                | `isSubmitKey` mit Modus                                                                                                                                               |
| `frontend/src/composables/useMediaQuery.ts` (neu)                 | `useMediaQuery`, `WIDE_QUERY`, `isWideLayout`                                                                                                                         |
| `frontend/src/composables/useDictationSurface.ts`                 | `openDictation` wählt nach Layout Blatt oder Dialog                                                                                                                   |
| `frontend/src/components/dictation/DictationDialog.vue` (neu)     | Dialog nach A.1 und A.2                                                                                                                                               |
| `frontend/src/components/dictation/DictationPanel.vue`            | Prop `layout`, durchgereicht                                                                                                                                          |
| `frontend/src/components/dictation/DictationCapture.vue`          | Prop `layout`; Hinweis je Plattform; `isSubmitKey` mit Modus; `enterkeyhint` nach Modus; Kürzel neben «Aufteilen»; Kommentare ohne «iPhone-Tastatur» als einzigen Weg |
| `frontend/src/components/dictation/DictationDuplicatePreview.vue` | ab `md` mittig, `md:hidden` weg                                                                                                                                       |
| `frontend/src/components/layout/AppShell.vue`                     | Eintrag «Diktat» in der Seitenleiste; `<DictationDialog />` nach `<QuickCapture />`                                                                                   |
| `frontend/src/components/layout/QuickCapture.vue`                 | schliesst bei Wechsel ins breite Layout                                                                                                                               |
| `frontend/src/views/SettingsView.vue`                             | Text und Hinweis (A.4)                                                                                                                                                |
| `docs/entwurf-diktat.md`                                          | Geräte-Teil aus A.5                                                                                                                                                   |

### 4.3 Prüfbefehle (Wurzel `D:\Projects\Planner`, nach jedem Paket)

```
pnpm --filter @planner/shared build
pnpm api:generate            (zweimal; Ausgabe gleich und gleich wie vor dem Paket)
pnpm typecheck
pnpm test
pnpm --filter @planner/backend test:api
pnpm lint
npx prettier --check <geänderte Dateien>
grep nach '\u00df' (Eszett) in allen geänderten Dateien: kein Treffer
```

Nicht erlaubt: Live-Lauf der Messreihe, `DICTATION_EVAL_CONFIRM`, Dev-Server, Browser, Commits,
Probedaten in der Dev-DB, Zugriff auf Postgres 5432, Änderungen an `.env`.

---

## 5. Entscheide

Wo der Entwurf schweigt, gilt die genannte Vorgabe. Keiner dieser Punkte öffnet einen von Luca
entschiedenen Punkt neu.

**Stufe 2**

1. **`QUEUED` trägt immer eine `parseId`.** Neue `parseId` nur bei «Aufteilen» und nach einem vom
   Server gemeldeten `DICTATION_UNAVAILABLE`; jede neue wird gespeichert, bevor sie gesendet wird.
   So kann kein Tab und kein Neuladen denselben Text zweimal bezahlt aufteilen (B.1, B.6).
2. **Neues Feld `parseIdSent`**, damit «Bearbeiten» weiss, ob ein bezahltes Ergebnis verloren
   gehen kann (B.1, B.5).
3. **Stufe-1-Zustand `PARSING` mit Fehler wird beim Laden `QUEUED`** mit derselben `parseId`
   (B.2). Ein Zurückrollen auf Stufe 1 ist nur mit leerer Warteschlange sicher.
4. **Wege der Fehler** nach B.3: Netzfehler und 5xx ohne Code → gleiche `parseId`;
   `DICTATION_UNAVAILABLE` → neue `parseId`; `DICTATION_BUSY` → gleiche `parseId` (im Vordergrund
   zuerst die 3-s-Schleife von Stufe 1); alles andere → zurück ins Feld wie in Stufe 1, darunter
   `DICTATION_TIMEOUT` (gezählt, kann gekostet haben) und `DICTATION_RESULT_EXPIRED` (neu
   aufteilen kostet; nur von Hand).
5. **Jedes «Aufteilen» läuft über die Warteschlange:** höchstens eine Anfrage pro Gerät,
   Reihenfolge des Diktierens, kein Überholen.
6. **Ohne Netz (`navigator.onLine` falsch) wird nicht gesendet**, ausser mit «Jetzt versuchen».
7. **Backoff** 5 s, 15 s, 60 s, danach alle 5 min; ohne Netz Nachprüfen alle 60 s ohne Zählung;
   zurückgesetzt bei Erfolg, `online`, Wiederverbindung des Live-Stroms, Sichtbarwerden, App-Start,
   Öffnen, «Aufteilen» und «Jetzt versuchen».
8. **Zwischen Tabs** `navigator.locks` (`planner.dictation.queue`, `ifAvailable`), falls
   vorhanden, und vor jedem Senden «gespeicherte `parseId` gewinnt» (B.6). Kein weiterer Abgleich
   zwischen Tabs.
9. **Vor dem Senden wird `PARSING` gespeichert** (`await persistNow()`); ein Neuladen mitten im
   Senden findet die `parseId` und holt das Ergebnis ab.
10. **Text in `QUEUED` nur über «Bearbeiten»:** zurück ins Feld, `parseId` frei, Zeitpunkt
    bleibt; Rückfrage nur, wenn schon gesendet wurde. Höchstens ein Text im Feld (`DRAFT`).
11. **Älter als 7 Tage minus 1 Stunde** → nicht automatisch, zurück ins Feld mit Meldung,
    `dictatedAt` geleert; gilt auch für verwaistes `PARSING` und für «Aufteilen» eines alten
    `DRAFT` (B.7).
12. **Rückmeldung** bei geschlossener Oberfläche über `showNotice` («Diktat aufgeteilt», «Bereit
    zur Prüfung.», Aktion «Prüfen»; bzw. «Diktat nicht aufgeteilt», Aktion «Ansehen»), für jedes
    Ende eines Wartens; nichts öffnet sich von selbst. Kein Punkt für wartende Texte.
13. **Läufer in `provideDictation()`, aufgerufen in `AppShell`**; `QuickCapture` bezieht den
    Baustein per `injectDictation()`. `useDictation()` ohne Anbieter baut keinen Läufer.
14. **Mehrere wartende Abschnitte** stehen in Reihenfolge über dem Feld; das Feld ist während
    eines sichtbaren Wartens ausgeblendet (wie Stufe 1).
15. **«Neu aufteilen»** ist gesperrt bei Text im Feld oder laufendem Aufteilen, nicht bei
    wartenden Texten.
16. **«Verwerfen»** verwirft auch wartende Texte; «Rückgängig» bringt sie zurück und stösst die
    Warteschlange an.
17. **Kein Backend-, Vertrags- oder Prompt-Umbau.** Alles Nötige leistet die bestehende
    Idempotenz der `parseId` (F-8).

**Alle Geräte**

18. **Einstieg ab `md`:** Eintrag «Diktat» (Symbol `Mic`) zuoberst in der Seitenleiste, über
    «Heute», mit demselben Punkt wie der runde Knopf; sichtbar nach `dictationTabVisible` mit
    `lastMode: ''`. Kein Tastenkürzel. Die Meldungen aus Entscheid 12 führen ebenfalls hinein.
19. **Dialog statt Blatt ab `md`**, mittig, feste Höhe `min(44rem, 85dvh)`, `max-w-2xl`, in `#app`
    mit `z-50`, nicht teleportiert; die teleportierten Details-Dialoge liegen damit darüber.
20. **Der Dialog bleibt geschlossen gerendert** (`inert`, unsichtbar), damit der Fokus beim Tipp
    synchron gesetzt werden kann (Tastatur auf dem iPad).
21. **Layoutwechsel** über 768 px schliesst die jeweils andere Oberfläche; die Prüfliste bleibt.
22. **Eingabetaste nach Zeigegerät:** nur Touch (`pointer: coarse` ohne `any-pointer: fine`) →
    Eingabe teilt auf; sonst Eingabe = neue Zeile, Strg/⌘+Eingabe teilt auf (mit Hinweis am
    Knopf). Strg/⌘+Eingabe gilt immer.
23. **Escape** schliesst Blatt bzw. Dialog nur aus dem eigenen DOM-Zweig und nie während einer
    Komposition; teleportierte Dialoge schliessen sich selbst.
24. **Fokus:** ohne Karten ins Textfeld, mit Karten auf die Überschrift; Fokusfalle nur am
    Dialogfeld (teleportierte Dialoge bleiben frei); beim Schliessen zurück zum Auslöser. Seit
    03.12.2026 fängt jedes modale Fenster selbst, immer nur das oberste (`useModalFocus`).
25. **iPad-Tastatur:** `useKeyboardInset` auch im Dialog; mit Tastatur oben ausgerichtet und in
    der Höhe begrenzt.
26. **Duplikat-Vorschau ab `md` mittig** statt verborgen; `z-[70]` bleibt.
27. **Plattform** nach A.3; iPadOS mit Mac-Kennung und Touch → `IOS`; Linux und ChromeOS →
    `OTHER`; `userAgentData` zuerst. Einmal beim Laden bestimmt.
28. **Hinweis je Plattform** nur im grossen, leeren Feld und in den Einstellungen; nie in der
    kompakten Form.
29. **Textfeld im Dialog** füllt den Inhalt (feste Dialoghöhe), ohne automatisches Wachsen und
    ohne Ziehgriff.
30. **Datenschutz-Hinweis** zur Spracherkennung (Apple, Google, Microsoft) im Entwurf und klein in
    den Einstellungen.

## 6. Nachtrag C: nach dem Review (02.12.2026)

Drei Reviews (Kosten und Korrektheit der Warteschlange, Bedienung auf allen Geräten, Treue zur
Spezifikation) haben Mängel gefunden. Behoben ist Folgendes; die Entscheide von Luca bleiben
unberührt.

**C.1 Fehlerwege.** 401 (Sitzung abgelaufen und nicht zu erneuern) gilt neu als `keepParseId` und
führt zu `QUEUE_SAME`, nicht mehr zu `DRAFT`: Der Server hat diese Anfrage nicht gerechnet, ein
früheres Senden derselben `parseId` aber vielleicht schon. Nach dem erneuten Anmelden holt
dieselbe `parseId` das Ergebnis kostenlos ab; der Läufer steht beim Abmelden ohnehin still.

**C.2 Zwei Tabs.** `adoptStoredParseId` ist ersetzt durch `checkStored(current, stored, sectionId)`
mit dem Ergebnis `SEND` (mit abgeglichenem Datensatz) oder `RELOAD` (nicht senden, den
gespeicherten Stand übernehmen, ohne ihn zurückzuschreiben). Der gespeicherte Stand gilt:

- dort noch `QUEUED` oder `PARSING`: senden, mit `parseId`, **Text** und Zeitpunkt von dort (zu
  einer `parseId` gehört immer genau ihr Text);
- Datensatz weg, ein anderer oder verworfen; Abschnitt entfernt, zurück im Feld oder schon
  aufgeteilt: `RELOAD`, keine Anfrage;
- nicht lesbar, oder die Ablage ist nur noch im Speicher des Tabs (`store.degraded()`): senden
  wie bisher.

Beim `RELOAD` bleibt, was in diesem Tab im Feld getippt und noch nicht gespeichert ist
(`mergeTypedDrafts`). Die Grenze F-13 (ein veralteter Tab überschreibt mit jeder Speicherung den
ganzen Datensatz) bleibt.

**C.3 Frist.** Jede Anfrage `parse` bricht nach `PARSE_TIMEOUT_MS` = 180 s ab (Server 120 s plus
Reserve; `withTimeout`). Ein Abbruch ist ein Netzfehler, also `QUEUE_SAME`, kostenlos. Sonst
hielte eine stumm hängende Verbindung die ganze Warteschlange und die Sperre in allen Tabs fest.

**C.4 Läufer und sichtbares Warten.**

- «Aufteilen» wartet nur sichtbar («Wird aufgeteilt …», Feld ausgeblendet), wenn der Text gleich
  an der Reihe ist (keine anderen wartenden Texte, kein laufender Durchgang). Sonst steht er mit
  «Wird gleich aufgeteilt …» in der Liste, und das Feld bleibt frei (B.4.2 wörtlich).
- «Abbrechen» nimmt auch die Vormerkung im Läufer weg (`clearForeground`); das Warten kommt
  nicht zurück, wenn der Text später an die Reihe kommt.
- Hält ein anderer Tab die Sperre, geht ein «Jetzt versuchen» nicht verloren.
- Nach `stop()` (Abmelden) gibt es keine Rückmeldung mehr; `awaiting` wird beim Abbau geleert.

**C.5 Höchstens ein Text im Feld, auch im Hintergrund.** Jeder Weg zurück ins Feld (Fehler,
«nichts gefunden», zu alt) geht über `returnToField`: Ein leerer anderer `DRAFT` fällt weg; steht
im Feld schon Text, rückt der zurückgekehrte Abschnitt ans Ende. Das Feld zeigt den ersten
`DRAFT`, also weiter den Text der Person; der zurückgekehrte steht mit Meldung und Knöpfen in der
Liste darüber (`listedSections`). Entscheid 14 gilt damit für das Feld, nicht mehr für den ganzen
Datensatz.

**C.6 Alle Geräte.**

- `PendingEventHost` zählt nur offene Dialoge (`isOpenDialog`: nicht `inert`, nicht
  `aria-hidden`, sichtbar). Das immer gerenderte Blatt und der geschlossene Diktat-Dialog
  verhinderten sonst jeden Termin-Vorschlag.
- Details-Dialoge aus der Prüfliste bekommen beim Öffnen den Fokus (erstes Eingabefeld); beim
  Schliessen geht er zurück zu «Details …». Escape schliesst Aufgabe und Termin im Entwurfsmodus,
  wenn sie oben liegen.
- Der Diktat-Dialog hängt Escape und Tab, solange er offen ist, ans Dokument und hat
  `tabindex="-1"`: Nach einem Klick auf eine nicht fokussierbare Stelle (in Safari auch auf einen
  Knopf) greifen beide weiter. Tab läuft über Dialog und die Aktionen der Meldungen
  («Rückgängig»); liegt ein anderer Dialog darüber, holt Tab den Fokus dorthin. `summary` zählt
  mit.
- Wurde der Dialog über eine Meldung geöffnet, geht der Fokus beim Schliessen auf den Eintrag
  «Diktat».
- Die Tastatur gilt im Dialog erst ab 100 px `inset` als offen (`keyboardLikelyUp`).
- Im Blatt darf die Liste wartender Texte schrumpfen; das Feld hat ein Mindestmass. Im Dialog
  ist das grosse Feld bei wenig Höhe (Telefon quer) kleiner.
- Ab `md` rendert das Blatt kein Diktat (sonst doppelte Karten-IDs); Sprungziele sucht die
  Prüfliste nur in sich selbst.
- `shortcutLabel` und `ariaShortcut`: `MAC` und `IOS` ergeben «⌘ + Enter» bzw. `Meta+Enter`.
- Bei leerem Feld steht «Heute N von M» unter dem Hinweis zur Plattform, wenn es gezeigt wird.
- Einstellungen: «bei schmalem Bildschirm (Telefon hochkant) über den runden Knopf …, sonst über
  ‹Diktat› in der Seitenleiste».

**Bewusst nicht geändert:** `sentAt` gegen das Ablaufen nach 7 Tagen (B.7 bleibt: lieber kein
falsches Datum), Android-Tablets im Desktop-Modus (Linux mit Touch ist auch ein Linux-Laptop mit
Touchscreen), Telefone mit Stift (`any-pointer: fine`, nur am Gerät zu klären), synchroner Fokus
bei «Ansehen» aus einer Meldung auf einem anderen Reiter des Blatts (`nextTick` ist nötig), ein
Öffnen des Dialogs unter einem anderen offenen Dialog (selten; der andere bleibt oben bedienbar).

**Nach der Browserprüfung (02.12.2026):** Mit Karten in der Prüfliste schob ein neu wartender Text
das Feld unter den Rand des Blatts, und das erste Zeichen liess «Aufteilen» unter dem Rand
erscheinen. `DictationReview` zieht das Feld (samt Knöpfen) mit Fokus darin nach
(`scrollIntoView({ block: 'nearest' })`), sobald die Warteliste wächst oder das Feld vom leeren
zum gefüllten Zustand wechselt. Bekannte Lücke, nicht Teil dieses Nachtrags: Die Detaildialoge
der App (Aufgabe, Termin usw.) haben keine Fokusfalle; Tab verlässt sie nach dem letzten Knopf,
auch ausserhalb des Diktats. **Behoben am 03.12.2026** mit `useModalFocus` für alle modalen
Fenster.
