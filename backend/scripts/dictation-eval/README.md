# Messreihe Diktat-Erfassung: Datensatz

`dataset.json` enthält 52 **erfundene** Diktate (Version 5; d31 bis d44 sind Änderungsfälle, d45 bis d52 Ortsfälle, siehe unten) für die Messreihe aus Paket 0 von `docs/entwurf-diktat.md` (Entscheid 22). Zu jedem Diktat steht das erwartete Ergebnis im **Modellschema** (Abschnitt «PROMPT UND MODELLSCHEMA»), nicht im Draft-Schema der App. Personen, Firmen und Sendungsnummern sind ausgedacht.

Die Texte sind so geschrieben, wie das iPhone mit «Deutsch (Schweiz)» sie aufschreibt: mit Satzzeichen, Zahlen teils als Ziffern, vereinzelt mit Erkennungsfehlern («Rüben Lee», «Nasen Spray»).

## Fester Kontext (für alle Fälle)

- Diktiert am `2026-12-02T09:15:00+01:00`, Mittwoch, Zone `Europe/Zurich`.
- Orte: Coop, Migros, Coop City, Coop Bahnhof, Post Bahnhof, Galaxus, Zalando, Apotheke, Digitec, Physio Zentrum, Waschanlage Uster, Waschanlage Wetzikon. Online-Orte (`onlineShops`, im Kontext mit «(online)»): Galaxus, Zalando, Digitec.
- Tags: Arbeit, Familie, Haus.

Bestehende Einträge gibt es keine. Duplikate gegen den Planer prüft die App selbst, ohne KI; der Datensatz prüft nur, dass zweimal Genanntes zweimal erscheint (d16).

## Aufbau eines Falls

`{ id, title, text, focus[], expected: { countExact, entries[], maxEntries?, forbiddenTitles? } }`

Pro erwartetem Eintrag: `kind` (TASK, EVENT, PURCHASE, SHIPMENT, UNKNOWN, CHANGE), `titleAny`, `fields`, optional `unsureAny`, `mustNotHave`, `titleNone`.

## Wie der Bewerter die Angaben liest

- **Anzahl:** `countExact: true` heisst genau so viele Einträge; `false` heisst mindestens die gelisteten, höchstens `maxEntries`.
- **Zuordnung:** Einträge werden zuerst über die Reihenfolge, sonst über den besten Titeltreffer zugeordnet. Dann wird `kind` verglichen.
- **Titel:** `titleAny` ist erfüllt, wenn der Titel einen der Teile enthält, ohne Gross/Klein und mit «ä» = «ae» usw. `titleNone` darf nicht vorkommen. `forbiddenTitles` darf in keinem Titel des Falls vorkommen.
- **Nur gelistete Felder zählen.** Nicht gelistete Felder werden nicht bewertet. `mustNotHave` nennt Felder, die Platzhalter bleiben müssen (`""`, `0`, `NONE`, leere Liste), etwa `endTime` und `durationMinutes` bei einem Termin ohne gesagtes Ende.
- **Datumsfelder** `{ value, basis, basisAny?, weekday?, offset? }`: `value` ist das Datum, das der **Code** nach den Regeln aus «Zeitangaben» rechnet. Bewertet werden (a) die `basis` des Modells (gleich `basis` oder in `basisAny`), (b) das Datum des Modells gegen `value` und (c) das Datum, das der Code aus der Basis des Modells rechnet, gegen `value`. `weekday` (MO..SU) und `offset` zeigen, welche Angaben die Rechnung braucht; sie dienen auch als Selbsttest des Rechners.
- **Uhrzeitfelder** `{ value: HH:MM, basis, basisAny? }`: Wert und Basis des Modells. Bei `BARE` ist `value` schon nach der Faustregel gerechnet («um drei» = 15:00, «um acht» = 08:00); eine Endzeit `BARE` ist die erste passende Uhrzeit nach dem Beginn.
- **Feldalternativen:** Ein Schlüssel wie `onDate|dueDate` ist erfüllt, wenn eines der Felder passt (nur bei Aufgaben, deren Wortlaut «am» und «bis» offenlässt).
- **Wertvergleiche:** einfacher Wert = gleich (Text ohne Gross/Klein und Rand-Leerzeichen); `{ any: [...] }`; `{ contains: [...] }`; `{ empty: true }` = Platzhalter; `{ nonEmpty: true }`; Liste = gleiche Menge.
- **Orte** (`merchant`, `pickupPlace`, `targetPlace`, je Eintrag von `places` und `removePlaces`): Der Wert des Modells wird wie `resolveShopQuery` aufgelöst (exakter Name vor eindeutigem Präfix), der Zusatz «(online)» zählt dabei nicht. «beim Coop» muss also «Coop» ergeben, nicht «Coop City» oder «Coop Bahnhof»; ein unbekannter Ort («Landi») bleibt als neuer Ort stehen. Verlangt die Erwartung «(online)» («Interdiscount (online)»), muss das Modell den Ort so markieren.
- **Ortslisten** (`places`, `removePlaces`): gleiche Anzahl, und jeder erwartete Ort entspricht einem gelieferten (Reihenfolge egal); ein einzelner Text heisst genau ein Ort. Läufe von vor Version 5 (`shop`, `targetShop`) liest der Bewerter als `places` bzw. `targetPlace`.
- **Sendungsnummern** werden nur über Buchstaben und Ziffern verglichen («99 00 1234 5678» = «99.00.1234.5678»).
- **`unsureAny`:** Mindestens einer dieser Feldnamen steht in `unsure` des Modells.
- **Schreibung:** In keinem Textfeld darf ein Eszett stehen.

## Feldnamen

Die Erwartungen benutzen die Namen des Modellschemas (`backend/src/dictation/dictation-model-schema.ts`): `startTime`, `endTime`, `durationMinutes` (bei Terminen die gesagte Dauer, bei Aufgaben die gesagte geschätzte), `allDay`, `showAsFree`, `location`, `tags`, `quantity` (Text wie gesagt, etwa «2 Liter»), `places` (Liste), `note`, `recurrence` und die Sendungsfelder.

Einige Erwartungen sind kürzer geschrieben; der Bewerter bildet sie auf das Schema ab (`conventions.scorerAliases` in `dataset.json`):

- `busy: false` heisst `showAsFree: true`.
- `quantity` (Zahl) und `unit` liest der Bewerter aus dem Mengentext: «2 Liter» und «zwei Liter» ergeben 2 und «Liter».
- `description` heisst `note`.

Fehlt ein Feld im Schema ganz, ist das eine Lücke im Schema und kein Fehler des Modells.

## Änderungsfälle

Seit 14.12.2026 kann das Diktat Bestehendes ändern (`docs/spec-diktat-aendern.md`). Die Fälle d31 bis d44 prüfen das (Schwerpunkte `aenderung verschieben`, `aenderung relativ`, `aenderung erledigt`, `aenderung loeschen`, `aenderung inhalt`, `abgrenzung neu/aenderung`, `korrektur in aenderung`); der Bewerter weist sie zusätzlich als eigene Zeile «Änderungen» aus.

- Bei einer erwarteten Änderung (`kind` CHANGE) vergleicht `titleAny` mit **`targetTitle`** (Rückfall `title`); auch die Zuordnung der Einträge nutzt dann `targetTitle`.
- Neue Feldnamen: `changeOp` (UPDATE, DONE, DELETE, NONE), `targetKind` (TASK, EVENT, PURCHASE, SHIPMENT, NONE), `targetPlace` (bis Version 4 `targetShop`; wie die Orte über `resolveShopQuery`), `removePlaces` (Liste), `targetDate` (wie die Datumsfelder, Rolle «Anfang»), `targetTime` (wie die Uhrzeitfelder), `shiftMinutes` (Zahl, auch `{ any: [...] }`).
- Die neuen Werte stehen in den gewohnten Feldern (`date`, `startTime`, `dueDate`, `quantity`, `location`, `sendBy` …).
- Bewertet wurde bisher nur gegen von Hand geschriebene Antworten (`backend/test/fixtures/aenderungen-von-hand.json`); eine echte Messung der Änderungsfälle steht aus und braucht ein Ja des Nutzers.

## Ortsfälle

Seit 15.12.2026 kennt das Diktat Orte (Paket D1, `docs/entwurf-orte-reihenfolge-nachfragen.md`, 10.2). Die Fälle d45 bis d52 (Schwerpunkt `orte`) prüfen: Aufgabe an zwei Orten (`places` mit zwei Orten, `location` leer), Termin an einem bekannten Ort (`location` genau wie in der Liste, `places` leer), Termin an einem freien Ort («bei Anna»), Besorgungen bei einem bekannten und einem neuen Online-Ort, einen Ort einer Aufgabe hinzufügen und einen entfernen, «bestellen» bei einem neuen Ort vor Ort ohne «(online)» (d51) und eine Aufgabe bei einer Person ohne Ort (d52). Der Bewerter zählt ein «(online)» an einem neuen Ort, das die Erwartung nicht verlangt, als Fehler. Gemessen ist das noch nicht; ein Live-Lauf braucht ein Ja des Nutzers.

## Eigene Fälle (`dataset.local.json`)

Läufer und Bewerter lesen neben `dataset.json` auch `dataset.local.json`, falls es sie gibt. Darin stehen **echte** Diktate, die in der App unter Einstellungen → Diktat → «Aufbewahrte Diktate» als Messfall markiert wurden. Die Datei ist gitignoriert und gehört nie ins Repo; ins eingecheckte `dataset.json` kommt etwas daraus nur von Hand und anonymisiert (Namen, Adressen, Orte ersetzen).

- **Holen:** in der App «Messfälle herunterladen» und die Datei hierher legen, oder mit Zugriff auf die Datenbank `pnpm --filter @planner/backend run eval:dictation:export` (`-- --email=…`, wenn mehrere Personen Messfälle haben).
- **Form:** `{ version, exportedAt, cases }`; jeder Fall wie oben, dazu `context` mit seiner eigenen Bezugszeit, den Orten und Tags (Stand beim Export). Kennungen beginnen mit `local-`.
- **Erwartung:** Unverändert Übernommenes erwartet die Angaben der KI, Korrigiertes den korrigierten Wert mit beliebiger `basis`, von Hand Entferntes steht in `mustNotHave`. Verworfene Karten fallen weg; als Duplikat weggelassene dürfen vorkommen (`countExact: false`). Vor einem Messlauf von Hand prüfen: Wer etwas verwirft, weil er es nicht braucht, macht aus einer richtigen Erkennung sonst einen Fehler.
- **Ergänztes:** Felder, die die KI leer liess und die Person ausfüllte, werden erwartet und zusätzlich in `checkByHand` genannt (der Trockenlauf listet sie auf). Kommt die Angabe im Text nicht vor, das Feld aus `expected` streichen. Ausnahme ist das Ende eines Termins ohne gesagte Zeit oder Dauer: Es wird nie erwartet. Hat die KI ein gesagtes Ende übersehen, von Hand eintragen.
- «Antwort sagen» (Vervollständigen) taugt nicht als Messfall: Dort kennt die KI den Eintrag schon.
- Ein Live-Lauf nimmt die eigenen Fälle mit (Kosten); mit `--only=` lässt sich auswählen. Auch `results/` enthält dann echte Texte und bleibt gitignoriert.

## Anleitung und Datensatz getrennt halten

Die Beispiele in der Anleitung (`DICTATION_SYSTEM_PROMPT`) zeigen dieselben Regeln mit anderen, ebenfalls erfundenen Sätzen. Der Trockenlauf meldet jede Wortfolge von vier und mehr Wörtern, die aus einem Diktat des Datensatzes wörtlich in der Anleitung steht. Der Bewerter weist die Fälle mit Schwerpunkt `beispiel` (d01 bis d18, die Beispiele aus dem Entwurf) getrennt von den übrigen aus.

## Lauf

- Trockenlauf (Standard, kein Netzwerk): `pnpm --filter @planner/backend run eval:dictation`. Er zeigt auch die Grösse des Schemas an die KI (Zeichen, Eigenschaften je Eintrag, Objekte, Enum-Werte); die Grammatik von Structured Outputs wächst mit wiederholten Objekten.
- Live, einmal und nur nach Freigabe: `--live` **und** `DICTATION_EVAL_CONFIRM=yes` aus der Shell. Der Schlüssel muss aus der `.env` kommen; steht `ANTHROPIC_API_KEY` schon in der Shell, verweigert das Skript den Live-Lauf. In PowerShell: `$env:DICTATION_EVAL_CONFIRM='yes'; pnpm --filter @planner/backend run eval:dictation -- --live; Remove-Item Env:DICTATION_EVAL_CONFIRM`.
- Kostendeckel `--max-usd` (Standard 0.90, höchstens 0.95): Vor jedem Aufruf muss die bisherige Summe plus der Höchstwert dieses Aufrufs (Antwort bis `max_tokens`) unter dem Deckel liegen, sonst bricht der Lauf ab. Ein 400 bricht sofort ab, weil alle Fälle dieselbe Anfrageform haben.
- Bewertung: `pnpm --filter @planner/backend run eval:dictation:score`. Sie zeigt auch die Denk-Tokens (`thinking_tokens`, Ø und max), als Grundlage für den Entscheid über `between_tools`.

Bei Aufgaben mit Uhrzeit (d07) wird die Uhrzeit in `startTime` erwartet; die Beschreibung «um 07:00» mit dem Hinweis baut der Code.
