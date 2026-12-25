# Entwurf: Rückfragen beim Erfassen

Stand 25.12.2026. **Stufe 1 (P0 bis P3) ist gebaut, siehe Abschnitt 12.** Stufe 2 ist nicht gebaut; die übrigen Abschnitte sind die Planung davor. Grundlage sind der heutige Code und eine Messreihe mit 72 **erfundenen** Diktaten. Echte Diktate wurden nicht angeschaut.

Kennzeichnung: **[Annahme]** = nicht gemessen oder nicht geprüft. **[gesetzt]** = von uns gewählter Richtwert.

## Festgelegt (25.12.2026, geht allem anderen vor)

1. Die App **darf beim Erfassen von sich aus fragen**, aber nur bei fehlenden Pflichtangaben und klarem Entweder-oder. Dauer, Frist und Ort von Aufgaben bleiben in «Vervollständigen».
2. Termin ohne Ende: **nachfragen**, nie eine Stunde annehmen.
3. **Zuerst nur Stufe 1** (P0 bis P3). Über Stufe 2 («Dazu sagen») entscheidet der Nutzer nach dem Testen.
4. Namen: Der Bereich heisst **«Erfassen»** mit den Reitern **«Sprechen»** und **«Manuell»**.

## 1. Kurzantwort

**Lohnt es sich?** Ja, aber der Gewinn liegt weniger beim Chat als bei zwei einzelnen Dingen:

1. **Die App fragt kurz nach, direkt auf der Karte, und du antwortest mit einem Tipp.** «Wie lange? 30 min · 1 h · 1½ h · 2 h». Das spart Feld und Zeitrad, kostet nichts zusätzlich und geht ohne Empfang.
2. **Du kannst nachsagen, was nicht stimmt.** «Nein, das Auto doch erst am 4. Januar.» Heute ändert ein zweites Diktat keine offene Karte. Das ist der eigentliche Gesprächsteil, aber ein grosser Umbau.

**Empfehlung**

- **Stufe 1 jetzt:** Fragen mit Antwortknöpfen auf der Karte.
- **Stufe 2 nach eigenem Entscheid:** «Dazu sagen» für offene Karten. Entweder nach rund 50 echten Diktaten oder früher, wenn du es vermisst.

**Nicht empfohlen:** ein offener Chat, in dem die KI frei nachfragt. Er wäre langsamer und teurer. In der Messreihe hätte die KI keinen ihrer 5 Fehler durch eine eigene Frage gemeldet.

**Offen gesagt:** Stufe 1 macht das Erfassen bequemer, nicht genauer, und sie ist noch kein Gespräch. Dieses Gefühl kommt erst mit Stufe 2.

## 2. Was heute unklar bleibt

Die App erkennt vieles schon selbst und zeigt es als Marke, zum Beispiel «Ende fehlt» oder «morgens oder abends?». Antworten muss man aber meist über Felder und Rädchen.

| Unklarheit                                          | Beleg aus der Messreihe                          | Heute                                |
| --------------------------------------------------- | ------------------------------------------------ | ------------------------------------ |
| **Termin ohne Ende**                                | 17 von 24 Terminen mit Uhrzeit                   | Karte rot; etwa 3 Tipper und Zeitrad |
| **Morgens oder abends**                             | 3-mal, die Annahme «morgens» stimmte immer       | Marke ohne Antwortknopf              |
| **Heute, diese oder nächste Woche**                 | 2-mal auf neuen Karten, dazu auf Änderungskarten | Marke ohne Antwortknopf              |
| **Art unklar** («Irgendwas wegen der Versicherung») | 2-mal, davon 1 künstlicher Fall                  | Auswahl, etwa 2 Tipper               |
| **Offene Karte per Stimme korrigieren**             | nicht messbar                                    | geht nicht                           |
| **Welcher Eintrag ist gemeint?**                    | nicht messbar, die Messreihe hat keinen Bestand  | gelöst: Liste zum Antippen           |

**Was die Belege sonst zeigen**

- In 42 von 72 Fällen gab es nach unserer Einschätzung keinen Anlass für eine Frage.
- Echte Mehrdeutigkeit im Text gab es in rund 6 von 72 Fällen.
- 67 von 72 Fällen waren ganz richtig. Bei keinem der 5 falschen hatte die KI Unsicherheit gemeldet. Sie weiss also kaum, wann sie fragen müsste.

**Grenzen dieser Belege**

- Die Diktate sind erfunden und enthalten absichtlich Sonderfälle. Die Anteile sind keine echten Häufigkeiten.
- Lärm, halbe Sätze und Umentscheiden kommen kaum vor. Echte Diktate könnten mehr Rückfragen rechtfertigen.
- Was du gar nicht gesagt hast, zeigt keine dieser Zahlen.

**Früherer Entscheid:** Für «Vervollständigen» gilt «Die App fragt nie von sich aus» und «Beim Erfassen erscheint nichts». Dein neuer Wunsch lockert das. Offen ist, wie weit (Frage 1 in Abschnitt 11).

## 3. Drei Ausbaustufen im Vergleich

|                          | **Stufe 1: Fragen auf der Karte**                 | **Stufe 2: «Dazu sagen»**                                 | **Stufe 3: offener Chat**                     |
| ------------------------ | ------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------- |
| **Was es ist**           | Kurze Fragen aus festen Regeln, Antwort per Knopf | Ein gesprochener oder getippter Satz ändert offene Karten | Die KI fragt frei nach, über mehrere Runden   |
| **Nutzen**               | Ein Tipp statt Feld und Rad, vor allem beim Ende  | Mehrere Korrekturen in einem Satz                         | Hilft bei vagen Vorhaben; Nutzen nicht belegt |
| **Aufwand**              | klein bis mittel                                  | gross                                                     | sehr gross                                    |
| **Kosten je Diktat**     | rund 3.7 US-Cent, wie heute                       | rund 7.2 US-Cent mit einer Runde                          | rund 11 bis 22 US-Cent bei 3 bis 6 Aufrufen   |
| **KI-Wartezeit**         | rund 3.6 s wie heute, Antwort sofort              | dazu 2 bis 3 s je Runde                                   | 8 bis 15 s insgesamt                          |
| **Ohne Empfang**         | Antworten geht                                    | wartet auf Empfang                                        | geht nicht                                    |
| **Einmalige Messkosten** | keine                                             | rund 0.85 bis 1 $ je Durchgang, eher mehrere              | mindestens ähnlich **[Annahme]**              |
| **Hauptrisiko**          | «Wie lange?» kommt oft und nervt                  | falsche Karte wird geändert                               | lästig, langsam, viele Fragen ohne Nutzen     |
| **Empfehlung**           | **jetzt**                                         | **später entscheiden**                                    | **nicht bauen**                               |

Die Kosten sind aus der Messreihe gerechnet, ohne Zwischenspeicher und ohne Deepgram. Bei Stufe 2 und 3 ist die Länge der Runden geschätzt. Jede Runde zählt zum Tageslimit von 50 Aufrufen.

**Tippen schlägt Sprechen bei einer einzelnen Angabe.** Ein Knopf braucht einen Tipp. Eine gesprochene Antwort braucht mehrere Tipper, Wartezeit und einen Aufruf. Sprechen lohnt sich erst bei mehreren Angaben auf einmal.

## 4. Empfohlene Lösung: Stufe 1

**Grundsatz:** Die Karte fragt, nicht die KI. Die Prüfliste bleibt der einzige Ort des Ergebnisses.

|                   | **Frage**                                          | **Wechsel**                                                        |
| ----------------- | -------------------------------------------------- | ------------------------------------------------------------------ |
| Wann              | Eine Pflichtangabe fehlt                           | Die App hat eine Annahme getroffen, es gibt genau eine Alternative |
| Aussehen          | «Wie lange?» mit Knöpfen                           | **`08:00`** · `20:00`, die Annahme ist gewählt                     |
| Nichts tun heisst | Diese Karte bleibt liegen, die anderen gehen durch | Die Annahme gilt, wie heute                                        |

In den Beispielen ist angenommen, was die KI erkennt. Fette Knöpfe sind vorgewählt.

### A. Eindeutig: keine Frage

> Fr 25.12.: «Am Montag von 14 bis 15 Uhr Zahnarzt, und Milch beim Coop.»

- Termin **Zahnarzt**, Mo 28.12., 14:00 bis 15:00
- Besorgung **Milch**, Coop

Die App fragt nichts, auch nicht nach der Adresse des Zahnarztes. Knopf: «2 übernehmen».

### B. Mehrere Einträge, eine Frage

> Fr 25.12.: «Am Dienstag um halb drei Zahnarzt, dann Milch und Brot beim Coop und bis Donnerstag die Rechnung vom Elektriker bezahlen.»

- Termin **Zahnarzt**, Di 29.12., ab 14:30
  **Wie lange?** `30 min` `1 h` `1½ h` `2 h` `andere`
- Besorgungen **Milch** und **Brot**, Coop
- Aufgabe **Rechnung vom Elektriker bezahlen**, bis Do 31.12.

Unten steht «3 übernehmen · 1 Frage offen». Nach dem Tipp auf `1 h` steht dort «14:30 bis 15:30» und «4 übernehmen».

### C. Annahmen, die falsch sein können

> Mi 30.12.: «Nächsten Freitag um acht Znacht mit Sandra, zwei Stunden.»

- Termin **Znacht mit Sandra**, Fr 8.1., 08:00 bis 10:00
  Tag: `Fr 1.1.` **`Fr 8.1.`**
  Zeit: **`08:00`** `20:00`

Ein Tipp auf `20:00` ergibt 20:00 bis 22:00, das Ende wandert mit. Erkennt die KI «Znacht» als abends, entfällt die Zeile «Zeit».

### D. Art unklar

> «Irgendwas wegen der Versicherung noch.»

- **Versicherung**
  **Was ist das?** `Termin` `Aufgabe` `Besorgung` `Sendung`

Nach dem Tipp auf `Aufgabe` ist die Karte bereit. Es folgt keine Frage nach Frist, Dauer oder Ort.

### E. Unterwegs, ohne Empfang

> «Morgen um zehn Physio, und Rüebli kaufen.»

1. Das Diktat wartet auf dem Gerät und wird mit Empfang gesendet, wie heute.
2. Später fragt die Physio «Wie lange?», die Rüebli sind bereit.
3. Mit Zeit: `1 h`, dann «2 übernehmen».
4. Ohne Zeit: «1 übernehmen». Die Physio bleibt in der Prüfliste liegen.

Die Antwort braucht kein Netz, das Übernehmen schon.

### F. Bestehenden Termin ändern

> «Verschieb die Physio am Dienstag auf acht.»

- Änderung **Physio**, Di 29.12., 10:00 → **08:00**
  Zeit: **`08:00`** `20:00`

Hier sind Wechsel besonders wichtig, weil sie einen echten Kalendereintrag betreffen.

### G. Was Stufe 1 nicht kann

> Prüfliste offen, danach: «Morgens, eine Stunde. Und das Auto doch erst am 4. Januar.»

Das geht erst mit **Stufe 2**. Dort würde ein Satz zwei Karten ändern:

- Physio: 08:00 bis **09:00**
- Auto in die Garage bringen: Do 31.12. → **Mo 4.1.**

Der erste Wurf von Stufe 2 wäre bewusst eng:

- **Möglich:** Datum, Zeit, Dauer, Ort und Titel offener Karten ändern, dazu Neues anlegen.
- **Noch nicht möglich:** Art wechseln, Schritte mit Reihenfolge und Wartezeiten nachsagen.
- **Schutz:** «vorher → nachher» anzeigen, «Rückgängig» je Runde. Im Zweifel wird nichts geändert, und die App meldet es.

## 5. Regeln

### Gefragt wird

| Lage              | Antworten                                                              |
| ----------------- | ---------------------------------------------------------------------- |
| Ende fehlt        | 30 min, 1 h, 1½ h, 2 h, andere; nur wenn Datum und Beginn bekannt sind |
| Art fehlt         | vier Arten                                                             |
| Sendungsart fehlt | vier Sendungsarten                                                     |
| Ort mehrdeutig    | bis 4 Treffer, dazu «andere»                                           |

### Ein Wechsel erscheint

| Lage                      | Bedingung                                    |
| ------------------------- | -------------------------------------------- |
| Heute oder in einer Woche | nur wenn der Zeitpunkt heute noch bevorsteht |
| Diese oder nächste Woche  | nur wenn der frühere Tag nicht vorbei ist    |
| Morgens oder abends       | nur bei der Uhrzeit eines Termins            |

Wechsel gelten auch auf Änderungskarten.

### Nie gefragt wird

- nach Dauer, Frist oder Ort einer Aufgabe; das bleibt in «Vervollständigen»
- nach Schritten, Wartezeiten, Wiederholungen, Notizen oder «Noch etwas?»
- bei «Erkennungsfehler korrigiert?», «unsicher» und ungefährer Uhrzeit; dort genügt die Marke
- bei fehlendem Datum oder Beginn; die Karte bleibt rot, feste Knöpfe wären geraten
- auf Karten ohne Haken, etwa bei Duplikaten

### Wie viele höchstens

- **Je Karte eine Frage und zwei Wechsel.** Weiteres bleibt eine Marke.
- **Je Diktat keine feste Grenze.** Alle Fragen sind gleichzeitig sichtbar und kommen nie nacheinander. Sonst bliebe der vierte Termin ohne Ende rot, ohne dass die App fragt.
- Zum Vergleich: In der Messreihe hätten 54 von 72 Diktaten keine Frage und keinen Wechsel auf neuen Karten gehabt. Das Maximum war drei. Änderungskarten sind nicht mitgezählt.

### Verhalten

- Nichts springt auf, spricht oder öffnet von selbst die Tastatur oder das Mikrofon.
- Eine offene Frage hält die anderen Karten nicht auf.
- Die Prüfliste bleibt Pflicht. Die App schreibt nie «alles klar», denn keine Frage heisst nicht, dass alles stimmt.

## 6. Aussehen

### Handy

- Die Frage steht in der Karte unter den Marken, ohne Aufklappen.
- Darunter liegen grosse Knöpfe (44 px hoch), bei Bedarf auf zwei Zeilen. Ob das bei 375 px Breite gut aussieht, ist noch zu prüfen.
- Die gewählte Antwort bleibt hervorgehoben. Ein zweiter Tipp korrigiert sie.
- `andere` öffnet das bestehende Feld in der Karte. Nur dieser Knopf öffnet eine Eingabe.
- Neben «n übernehmen» steht «1 Frage offen». Ein Tipp springt zur Karte.
- Wechsel sehen ruhiger aus als Fragen und zählen nicht als offen.

### Computer

- Gleiche Karte im Fenster, Frage und Knöpfe auf einer Zeile.
- Bedienbar mit Tab, Pfeiltasten und Enter. Der Fokus bleibt nach der Antwort an seiner Stelle.

### Bewusst nicht dabei

Sprechblasen, Verlauf, Vorlesen und ein Mikrofon, das von selbst angeht. Automatisches Zuhören nach einer vorgelesenen Frage dürfte in der installierten iPhone-App unzuverlässig sein **[Annahme]**.

## 7. Technik kurz

Pfade ab `D:/Projects/Planner/`.

### Stufe 1

- **Fragenlogik:** neue reine Funktion in `shared/src/dictation/questions.ts`. Sie rechnet aus Marken und Feldwerten Fragen und Antworten.
- **Anzeige:** neue Zeile `DictationQuestionRow.vue`, verwendet in `DictationDraftCard.vue` und `DictationChangeCard.vue` (`frontend/src/components/dictation/`).
- **Antworten:** über die vorhandenen Wege in `frontend/src/composables/useDictation.ts` (`edit`, `editChange`, `switchKind`, `changeShipmentType`).
- **Unverändert:** KI-Anleitung, KI-Schema, Warteschlange und Tageslimit. Es braucht keine neue Messreihe.

**Dabei zu lösen**

1. **Knopfzahl:** «n übernehmen» zählt heute auch rote Karten mit, die gar nicht gesendet werden (`checkedCount` in `frontend/src/lib/dictation-review.ts`). Der Knopf muss zählen, was wirklich geht.
2. **Bestätigen:** Bleibt ein Wert gleich, tut `applyDraftEdit` nichts. Es braucht «Feld bestätigen», damit die Marke verschwindet.
3. **Ende mitführen:** Beim Wechsel von 08:00 auf 20:00 muss das Ende mitwandern. Über Mitternacht braucht es auch ein neues Enddatum, ebenso beim Dauerknopf.
4. **Woche:** «Minus 7 Tage» ist nicht immer richtig. Bei «diesen Montag», am Freitag gesagt, liegt der frühere Tag schon zurück.
5. **Gewählte Antwort merken:** als optionales Feld `answers` samt Alternativen im Entwurf auf dem Gerät (`frontend/src/lib/dictation-drafts.ts`). Es muss so gebaut sein, dass eine ältere App-Fassung keine Karte verliert.
6. **Aufbewahrte Diktate:** Antworten per Knopf kennzeichnen. Sonst sieht ein Wechsel später wie eine gewöhnliche Handkorrektur an einem KI-Fehler aus.

### Stufe 2

- Eine Runde wäre ein weiterer Abschnitt mit eigener `parseId`. Dazu gingen die offenen Karten mit, aber keine Titel aus dem Bestand.
- Die KI-Anleitung (`backend/src/dictation/dictation-prompt.ts`) müsste sehr wahrscheinlich geändert und die ganze Messreihe wiederholt werden.
- Handkorrekturen gewinnen gegen spätere Antworten. Schon übernommene Karten werden nicht angefasst.
- Heute verschwindet ein Abschnitt, der keine neue Karte bringt. Verlauf, «Rückgängig» und Aufbewahrung bräuchten dafür eigene Lösungen.

## 8. Name statt «Diktat»

| Vorschlag    | Dafür                                                            | Dagegen                                          |
| ------------ | ---------------------------------------------------------------- | ------------------------------------------------ |
| **Erfassen** | passt für Sprechen und Tippen, das Wort gibt es in der App schon | nüchtern; muss sich vom Reiter «Manuell» abheben |
| **Sprechen** | kurz, klar                                                       | Tippen geht dort auch                            |
| **Erzählen** | lädt zum freien Reden ein                                        | verspricht ein Gespräch, das erst Stufe 2 bietet |

**Vorschlag:** Der Bereich heisst «Erfassen», der erste Reiter «Sprechen», der zweite weiterhin «Manuell». «Erzählen» wäre passend, sobald Stufe 2 da ist. Es ist eine reine Textänderung.

## 9. Bau in Paketen

| Paket         | Inhalt                                                                                            | Aufwand          | Bezahlte Aufrufe         |
| ------------- | ------------------------------------------------------------------------------------------------- | ---------------- | ------------------------ |
| **P0**        | Irreführenden Hinweis «Wiederholung in den Details einstellen» berichtigen, Knopfzahl berichtigen | klein            | keine                    |
| **P1**        | Fragenlogik, «bestätigen», Ende mitführen, Tests                                                  | klein bis mittel | keine                    |
| **P2**        | Fragezeile auf neuen und auf Änderungskarten, «n Fragen offen», Prüfung am iPhone                 | klein bis mittel | keine                    |
| **P3**        | Antworten in aufbewahrten Diktaten kennzeichnen                                                   | klein            | keine                    |
| **Entscheid** | Echte Diktate auswerten, über Stufe 2 entscheiden                                                 | klein            | keine                    |
| **P4**        | Stufe 2 «Dazu sagen»                                                                              | gross            | ja, mit eigener Freigabe |

P1 bis P3 gehören zusammen und sollten gemeinsam ausgeliefert werden. P0 lohnt sich auch ohne den Rest.

**Getrennt zu behandeln, weil Fragen dort nicht helfen**

- «gestern fällig» geht als Frist verloren.
- «Früh um sieben» erhält unnötig die Marke «morgens oder abends?».

**Eigenes kleines Paket:** Eine schon erfasste Rücksendung wird nur über Titel oder Sendungsnummer erkannt. Ein Abgleich über den Händler könnte fragen: «Es gibt schon eine Rücksendung an Zalando. Ändern?» Das ginge ohne KI.

## 10. Messen und abbrechen

Ausgewertet wird nach rund 50 Diktaten oder 4 Wochen, ohne Textinhalte. Alle Schwellen sind **[gesetzt]**.

| Frage                                                            | Gut            | Sonst                               |
| ---------------------------------------------------------------- | -------------- | ----------------------------------- |
| «Wie lange?» per Knopf statt über «andere» oder Feld beantwortet | ab 80 %        | Knopfwerte anpassen                 |
| Immer dieselbe Dauer gewählt                                     | –              | ab 70 %: Vorgabewert neu besprechen |
| Wechsel wirklich umgeschaltet                                    | ab 20 %        | wieder nur Marke zeigen             |
| Diktate mit mehr als 2 Fragen                                    | höchstens 10 % | Regeln kürzen                       |

Dazu die wichtigste Frage an dich: **«Hilft es, oder stört es?»** Bei einem einzigen Nutzer zählt das mehr als jede Quote.

**Abbruch von Stufe 1:** Wenn dich die Fragen stören, nehmen wir sie weg. Die Marken bleiben wie heute. Einzelne Fragen lassen sich auch einzeln streichen.

**Start von Stufe 2, eines davon genügt:**

- Du vermisst das Nachsagen ausdrücklich.
- In mindestens 10 % der Diktate änderst du zwei oder mehr Felder derselben Karte von Hand.

**Abbruch von Stufe 2:** Wenn du sie in weniger als 5 % der Diktate nutzt, bauen wir sie nicht weiter aus. Wenn du mehr als 10 % der Runden zurücknimmst, ist die Zuordnung zu unsicher.

**Fragen durch die KI** prüfen wir erst wieder, wenn mindestens die Hälfte der von ihr als unsicher gemeldeten Felder tatsächlich korrigiert wird.

## 11. Offene Fragen an dich

1. **Darf die App beim Erfassen von sich aus fragen?**
   Empfehlung: ja, aber nur bei Pflichtangaben und klarem Entweder-oder. Dauer, Frist und Ort von Aufgaben bleiben in «Vervollständigen».

2. **Termin ohne Ende: fragen oder 1 Stunde annehmen?**
   Empfehlung: fragen. Annehmen spart Tipper, kehrt aber den früheren Entscheid «kein Ende erfinden» um. Ein falsches Ende stünde leicht unbemerkt im Kalender. Nach der Auswertung wissen wir, ob ein Vorgabewert passt.

3. **Reicht vorerst Stufe 1, oder soll «Dazu sagen» gleich folgen?**
   Empfehlung: Stufe 1 bauen, dann entscheiden. Ist dir das Gespräch der wichtigste Teil, planen wir Stufe 2 direkt danach. Dafür bräuchte es deine Freigabe für die Messkosten.

4. **Wie soll es heissen?**
   Empfehlung: Bereich «Erfassen» mit den Reitern «Sprechen» und «Manuell».

## 12. Stufe 1 wie gebaut

Gebaut sind P0 bis P3 und die Umbenennung. **Nicht** gebaut sind Stufe 2 und das «eigene kleine Paket» (Rücksendung über den Händler). KI-Anleitung, KI-Schema und Messreihe sind unverändert.

**Wo was liegt**

| Teil                                                        | Datei                                                              |
| ----------------------------------------------------------- | ------------------------------------------------------------------ |
| Fragen, Wechsel, Antworten (rein, ohne KI)                  | `shared/src/dictation/questions.ts`                                |
| Zeile mit Knöpfen                                           | `frontend/src/components/dictation/DictationQuestionRow.vue`       |
| Gemeinsames beider Karten (Anzeige, Fokus, «andere»)        | `frontend/src/composables/useCardAsks.ts`                          |
| Knopfzahl, «n Fragen offen», Texte                          | `frontend/src/lib/dictation-review.ts` (`commitCount`, `openNote`) |
| Antworten im Entwurf (`answers`) und in Proben (`answered`) | `frontend/src/lib/dictation-drafts.ts`, `dictation-samples.ts`     |

**Verhalten**

- Je Karte höchstens eine Frage, dann «Tag», dann «Zeit». Aufgeklappt bleibt nur «Was ist das?»; die Marken stehen dann wieder da, und das Feld übernimmt.
- Eine Marke, die als Zeile dasteht, entfällt samt rotem Rahmen und «Wird nicht übernommen». «Satzteil und Gründe» zeigt weiterhin alles.
- Die Antwort bleibt hervorgehoben und änderbar, auch nach einem Neuladen. Wer das Feld danach von Hand ändert, hat keine «Antwort» mehr.
- «n übernehmen» zählt, was wirklich hinausgeht. Ist nichts bereit, steht «Noch nichts bereit», ohne Haken «Nichts ausgewählt».
- «n Fragen offen» springt zur ersten Frage. Gibt es keine, aber Rotes, steht dort «n Karten unvollständig».
- «andere» klappt die Karte auf und geht zum Feld; am Handy ohne Tastatur.

**Gegenüber der Planung ergänzt oder anders**

- Auch ein **ganztägiger Termin, der eine Uhrzeit bekommt**, fragt «Wie lange?».
- Bei mehrdeutigem Ort nennt die Frage das Gesagte: «Welcher Ort ist mit ‹Coo› gemeint?»
- Änderungskarten von Sendungen haben neu Felder für Händler und Abhol- bzw. Abgabeort, sobald die Änderung sie nennt. Ohne sie hätte «andere» kein Ziel.
- Der Hinweis zur Wiederholung sagt nur noch bei Aufgabe und Termin, dass sie nach dem Übernehmen im Eintrag möglich ist.
- Für die Auswertung aus Abschnitt 10 gibt es keinen eigenen Zähler. Aufbewahrte Diktate zeigen je Feld «per Antwort»; wer sie nicht aufbewahrt, hat keine Zahlen.

- Der Wechsel «Zeit» verschiebt nie ein **selbst gesagtes Enddatum** und lässt ein **von Hand gesetztes Ende** stehen, wenn es nach dem neuen Beginn liegt. «Am 31. um acht bis am 1. um zwei» wird mit 20:00 zu 02:00 am selben 1. Januar.
- «Tag» und «Zeit» ergeben in jeder Reihenfolge dasselbe; die mit «Wie lange?» gewählte Dauer gilt danach weiter.
- Wer zwischen den Tagen zurückwechselt, behält eine inzwischen von Hand gesetzte Frist, ausser «ab» läge sonst nach «bis».
- Wählt man zuerst die Art, stehen die übrigen Antworten in der Probe als «per Antwort». Der Export erwartet sie nicht, sondern nennt in `checkByHand`, was die KI dazu gesagt hatte.

**Bekannte Grenzen**

- Ohne Datum fehlt der Wechsel «Zeit», wenn das Ende über Mitternacht käme («um acht bis eins»): Ohne Tag lässt sich kein Folgetag setzen. Sobald ein Datum da ist, erscheint er.
- Auf der Änderungskarte einer Besorgung führt «andere» bei einem zu entfernenden Ort nur zur Ortsauswahl.
- Die Kurzfassung eines aufbewahrten Diktats zählt per Antwort Ergänztes zu «unverändert»; die Einzelheiten zeigen es richtig.
- Am iPhone ist noch nicht geprüft.
