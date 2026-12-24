# Ortssuche beim Anlegen eines Orts (24.12.2026)

Wunsch nach dem Test auf dem Handy: Wer einen neuen Ort anlegt (z.B. einen weiteren Coop), muss
heute den Namen tippen und die Adresse selbst heraussuchen. Neu kann man suchen: «Coop Uster»
tippen, einen Treffer wählen, Name und Adresse sind ausgefüllt.

**Entscheid:** OpenStreetMap ohne Schlüssel (beim Tippen Photon, auf ausdrücklichen Wunsch
Nominatim). Kein Google, keine Kosten, kein Konto.

## 1. Ablauf

1. Man tippt beim Anlegen eines Vor-Ort-Orts den Namen (ab 3 Zeichen, 350 ms entprellt).
2. Darunter erscheinen bis zu 8 Treffer mit Name und Adresse, dazu «Daten © OpenStreetMap».
3. Ein Tipp oder Klick füllt Name und Adresse. Der Name bleibt änderbar; heisst ein Geschäft bei
   OpenStreetMap nur «Coop», schlägt der Server «Coop Uster» vor (Ort angehängt, wenn er nicht
   schon als ganzes Wort im Namen steht).
4. Findet Photon nichts (oder ist gestört), erscheint «Genauer suchen»: Das fragt einmal
   Nominatim für genau diesen Text. Beim Tippen fragt der Server Nominatim nie; die
   Nutzungsregeln der OSMF verbieten Autovervollständigung auf der Nominatim-API.
5. Ohne Treffer, bei Ausfall oder abgeschalteter Suche tippt man wie bisher selbst; die Liste ist
   nie Pflicht.

**Tastatur** (Muster Combobox): Der Fokus bleibt im Feld. Pfeil runter/hoch wählt einen Treffer
vor, Enter übernimmt ihn, Escape schliesst nur die Treffer. Ohne vorgewählten Treffer tut Enter,
was es vorher tat (z.B. anlegen). Liste `role="listbox"`, Feld mit `aria-controls` und
`aria-activedescendant`.

Gespeichert wird nur, was ohnehin gespeichert wurde: Name, Art (vor Ort) und Adresse. Koordinaten
und OSM-Kennung kommen mit, werden aber nicht gespeichert (es gibt keine Felder dafür).

## 2. Wo gesucht wird

| Stelle                                                          | Suche im Feld                                            | Wahl bewirkt                                 |
| --------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------- |
| Orte verwalten (`PlacesEditor`), «Neuer Ort»                    | Name                                                     | Name und Adresse füllen                      |
| Orte verwalten, bestehender Ort                                 | eigenes Feld «Adresse suchen»                            | Adresse setzen und speichern                 |
| Mögliche Orte einer Aufgabe (`PlacePicker`), «+ Neuer Ort»      | Name                                                     | Name und Adresse füllen (neues Feld Adresse) |
| Ortsauswahl mit «+ Neuer Ort …» (`ShopSelect`, nicht im Diktat) | Name                                                     | Name und Adresse füllen (neues Feld Adresse) |
| Ort eines Termins (`PlaceCombo`)                                | Ort, erst nach «Als Ort speichern»                       | Ort mit Adresse anlegen und verknüpfen       |
| Vervollständigen, «Wo …?» bei Aufgaben                          | Suchtext                                                 | Ort mit Adresse anlegen und wählen           |
| Vervollständigen, «Wo …?» bei Terminen und Besorgungen          | Suchtext, erst nach «Als Ort speichern» bzw. «(vor Ort)» | Ort mit Adresse anlegen und wählen           |

Online-Orte suchen nie. Im Entwurfsmodus der Diktat-Prüfliste (`new:<Name>`) gibt es keine Suche,
weil der Ort erst beim Übernehmen entsteht und keine Adresse trägt.

**Freier Text bleibt zuhause:** Beim Ort eines Termins ist freier Text wie «bei Anna» normal.
Deshalb geht dort beim Tippen nichts an OpenStreetMap; erst «Als Ort speichern» öffnet die Suche
(daneben «Ohne Adresse speichern» und «Abbrechen»). Solange sie offen ist, ruht die
Vorschlagsliste der eigenen Orte, damit sie die Treffer nicht verdeckt. Bei Besorgungen im
Vervollständigen ist die Art erst mit «(vor Ort)» bekannt; erst dann wird gesucht.

Beim bestehenden Ort sucht nicht das Adressfeld selbst: Es speichert beim Verlassen und bei
Enter, ein Suchtext wie «Coop Uster» landete sonst als Adresse. «Adresse suchen» öffnet ein
eigenes Suchfeld (vorbelegt mit dem Namen des Orts); Enter darin speichert nichts.

## 3. Server

`GET /api/v1/places/search?q=…[&explicit=1]` (angemeldet, liest nur) →
`{ enabled, hits[], notice, more }` (`placeSearchResponseSchema` in
`shared/src/contracts/place-search.ts`). Immer 200; ein Ausfall ist eine leere Liste mit Hinweis.
`more: true` heisst: beim Tippen nichts gefunden (oder Photon gestört), «Genauer suchen» lohnt.

- **Photon** (beim Tippen): `https://photon.komoot.io/api/?q=…&lang=de&limit=8&lat=46.8&lon=8.23`
  (Schwerpunkt Schweiz, Treffer mit `countrycode` CH zuerst).
- **Nominatim** (nur mit `explicit=1`):
  `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&countrycodes=ch&limit=8&accept-language=de&q=…`.
  Nach 429, 403 oder 5xx 10 Minuten Pause (länger, wenn `Retry-After` es sagt); solange meldet
  der Server `more: false`.
- **Regeln:** User-Agent `Planner-selfhosted/1.0` (keine persönlichen Angaben), nur der Suchtext
  geht hinaus und steht nicht im Log, 5 s Zeitlimit, Antworten höchstens 1 MB, 10 min
  Zwischenspeicher im Speicher (200 Einträge), Nominatim höchstens 1 Anfrage pro Sekunde (wer
  länger als 2,5 s warten müsste, bekommt den Hinweis), höchstens 60 Aufrufe pro Minute für die
  ganze Installation.
- **Adresse:** «Strasse Nr, PLZ Ort» (`swissAddress`); fehlende Teile fallen weg. Hat ein
  Nominatim-Treffer keinen Namen, heisst er nach Strasse und Nummer («Bankstrasse 20»), nicht
  nach dem Anfang von `display_name` (dort steht bei Hausadressen die Hausnummer).
- **Abschalten:** `PLACE_SEARCH_ENABLED=false` → `enabled: false`; die Oberfläche fragt dann in
  dieser Sitzung nicht mehr.
- **Testschutz:** wie beim Mikrofon. Im Test geht jeder Aufruf an
  `options.fetch ?? testFetch ?? Falle`; ausserhalb eines Tests ist ein gesetzter Test-fetch ein
  Fehler.

## 4. Tests

- `backend/src/place-search/place-search-normalize.spec.ts`: Adresse, Namensvorschlag (ganzes
  Wort), Photon und Nominatim, Hausadresse ohne Namen, fremde Formen, Doppelte, Grenze 8.
- `backend/src/place-search/place-search-client.spec.ts`: Testschutz, Parameter, beim Tippen nur
  Photon, Nominatim nur ausdrücklich, Pause nach 429 mit `Retry-After`, Grösse 1 MB,
  Fehlerarten, Zwischenspeicher, Abstand bei Nominatim, Grenze pro Minute.
- `backend/test/place-search.api-spec.ts`: Treffer, kurze Suche, Ausfall mit `more`,
  `explicit=1` und Pause, Anmeldung, abgeschaltet.
- `frontend/src/lib/place-search.spec.ts`, `frontend/src/composables/usePlaceSearch.spec.ts`:
  Mindestlänge, Entprellen, still nach Wahl, inaktiv, Hinweis und «leer», «Genauer suchen»,
  abgeschaltet.
- Keine Komponententests für `PlaceSearchHits` und die Einbindungen (das Projekt testet
  Komponenten bisher nicht); geprüft im Browser (Checkliste im Bericht).

## 5. Offen

- Photon und Nominatim sind freie Dienste ohne Zusage; bei Missbrauch können sie sperren. Für
  eine Installation mit wenigen Personen reicht die Grenze bei Weitem.
- Es gibt keinen Rückweg auf den Kartenausschnitt (keine Karte in der App); «In Karten öffnen»
  nutzt weiter die gespeicherte Adresse.
