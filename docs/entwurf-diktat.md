# Diktat-Erfassung — Entwurf

> **Hinweis (24.12.2026, `docs/entwurf-mehrteilige-aufgaben.md`, Abschnitte 9 und 15):** Der Grundsatz «nie Diktattext auf
> dem Server» gilt nicht mehr. Ist ein Diktat übernommen oder verworfen, bewahrt der Server Text,
> Vorschlag der KI und Korrekturen in `dictation_samples` auf, **standardmässig ein**, je Person
> abschaltbar, 90 Tage (30/90/365), nur für die Person selbst sichtbar. `dictation_runs`,
> `dictation_results`, `dictation_entries` und `dictation_changes` bleiben ohne Diktattext, ebenso
> das Protokoll.

> **Hinweis (15.12.2026, `docs/entwurf-orte-reihenfolge-nachfragen.md`, R1a):** Aufgaben haben
> keine Priorität mehr; die eigene Reihenfolge der Aufgabenliste sagt, was wichtiger ist.
> Im Diktat gibt es das Feld `priority` nicht mehr (Feldliste «Aufgabe» ohne Priorität).

> **Hinweis (14.12.2026):** Bestehendes per Diktat ändern, siehe `docs/spec-diktat-aendern.md`;
> Entscheid 23 ist abgelöst (Entscheid 27). Die Kurzschrift gibt es nicht mehr: Aufgabe, Besorgung
> und Sendung zeigen im Erfassen immer das volle Formular, das Erfassungsfeld der Einkaufsliste
> entfällt.

> **Hinweis (09.12.2026):** Was hier «Schnellerfassung» und «Blatt» heisst, ist jetzt «Erfassen»: am
> Computer und Tablet das Fenster «Neu erfassen», auf dem Handy die Seite `/erfassen`
> (`docs/spec-erfassen.md`).

Stand: Mittwoch, 02.12.2026, dritte Fassung: nach zwei Prüfungen (Bedienung unterwegs, Technik) und mit Lucas Entscheiden vom 02.12.2026; am selben Tag um die Regel für gleiche Einträge (Duplikate) ergänzt (siehe Entscheid 7). Alle Datumsbeispiele gehen von diesem Tag aus. Der Entwurf ist zur Freigabe gedacht. Es ist noch kein Code geschrieben, und es wurde keine KI aufgerufen. Nachtrag 02.12.2026: Diktat auf allen Geräten (Entscheid 24). Nachtrag 02.12.2026: Stufe 2 umgesetzt (Entscheid 25).

Aufbau: Zuerst kommt, wie es sich für dich anfühlt. Danach folgen die Entscheide. Das Technische steht gesammelt am Schluss.

## Diktat: alles auf einmal abladen, die App teilt auf

**Die Idee.** Du sprichst unterwegs alles in einem Zug ins Handy: Termine, Aufgaben, Einkäufe, Pakete, durcheinander und in ganzen Sätzen. Die App schickt den Text an Claude. Claude erkennt die einzelnen Einträge und schlägt für jeden die Art und die Felder vor. Du siehst zuerst eine **Prüfliste**, korrigierst, was nicht stimmt, und übernimmst alles mit einem Tipp. Es braucht kein Feld pro Eintrag und kein Umschalten zwischen Aufgabe, Besorgen und Sendung.

Dafür gelten drei Regeln:

- **Nichts wird angelegt, bevor du «Übernehmen» drückst.** «Übernehmen» ist der Speicherknopf unten in der Prüfliste: Erst er legt die angehakten Karten als echte Aufgaben, Termine, Besorgungen und Sendungen an. Vorher entsteht nichts. Die KI macht nur Vorschläge.
- **Der Text bleibt auf dem Gerät,** vom ersten diktierten Wort an, bis du übernommen oder verworfen hast. (Nachtrag 24.12.2026: Danach bewahrt ihn dein Server standardmässig 90 Tage auf, um aus Fehlern zu lernen; abschaltbar unter Einstellungen, Erfassen.) Das gilt auch bei einem Anruf, einem App-Wechsel, ohne Empfang und bei Fehlern. (Einzige Grenze: Browser bzw. Betriebssystem können den Speicher einer Web-App bei sehr knappem Platz räumen (Entscheid 02.12.2026). Das ist selten.)
- **Die KI erfindet nichts dazu.** Sie macht aus «Anna hat Samstag Geburtstag» keinen Eintrag «Geschenk kaufen». Was sie nicht sicher weiss, markiert sie.

**Wann sich das Diktat lohnt.** Ab etwa zwei, drei Einträgen oder wenn du in ganzen Sätzen sprichst. Für einen einzelnen Eintrag wie «Milch @coop» bleibt die Kurzschrift schneller: Sie braucht etwa 3 Tipps, das Diktat 5 und eine Wartezeit. (Nachtrag 14.12.2026: Die Kurzschrift ist entfallen; Schnelles erfasst das Diktat, sonst das volle Formular.)

**Abgrenzung**

(Nachtrag 14.12.2026: Änderungswünsche an Bestehendem werden jetzt als Änderungskarten übernommen, `docs/spec-diktat-aendern.md`.)

- Die KI ist Claude über die Anthropic-API, Modell **Claude Sonnet 5.5**. Es läuft keine eigene KI auf dem Server.
- **Alle Geräte:** Telefone (iPhone, Android), Tablets (iPad, Android-Tablets) und Computer (Windows, macOS, Linux). Gesprochen wird mit der Diktierfunktion des Geräts (Entscheid 02.12.2026).
- Erfasst werden **Aufgaben, Termine, Besorgungen und Sendungen**.
- Bestehende Einträge werden per Diktat nicht geändert. Sagst du «Verschieb den Zahnarzt auf Freitag» oder «Die Milch kannst du streichen», entsteht **kein neuer Eintrag**. Stattdessen zeigt die Prüfliste einen Hinweis: «Bestehende Einträge lassen sich per Diktat nicht verschieben oder ändern» mit dem Satzteil. Ändern geht direkt im Planer. Später lässt sich das allenfalls ermöglichen (siehe «Später»).

**Die Begriffe**

- **Diktat:** der ganze gesprochene Text, so wie ihn das Gerät aufgeschrieben hat (Entscheid 02.12.2026).
- **Prüfliste:** die Vorschläge der KI, eine Karte pro erkanntem Eintrag. Sie lebt in der Schnellerfassung und ist etwas anderes als «Zu bestätigen» (das gehört zu den Automatisierungen). Es gibt höchstens eine offene Prüfliste.
- **Karte:** ein Vorschlag in der Prüfliste, zum Beispiel «Aufgabe · Steuererklärung abschicken · bis Fr 04.12.».
- **Übernehmen:** der Speicherknopf der Prüfliste. Er legt alle angehakten Karten als Einträge an; vorher ist nichts gespeichert.
- **Mögliches Duplikat:** Eine Karte meint offenbar denselben Eintrag, den es schon gibt oder den du im selben Diktat schon genannt hast. Sie ist zu Beginn nicht angehakt; dein Haken bestätigt, dass du sie trotzdem willst (siehe «Schon vorhanden»).
- **Unsicher:** eine gelbe Marke mit Fragezeichen an einem Feld oder an der ganzen Karte. Die KI hat geraten, oder die App hat eine Annahme getroffen.
- **Ungültig:** eine rote Marke mit Ausrufezeichen. Das Feld fehlt oder geht so nicht; die Karte lässt sich erst übernehmen, wenn es stimmt.
- **Tageslimit:** wie viele Diktate pro Tag aufgeteilt werden dürfen. Es bremst Ausreisser; die feste Obergrenze für die Kosten ist das Monatslimit in der Anthropic-Console (siehe «Kosten und Schutz»).

**So sieht es aus.**

1. **Einstieg.** Die Schnellerfassung (der runde Knopf unten rechts) bekommt einen vierten Reiter **Diktat** neben Aufgabe, Besorgen und Sendung. Sie merkt sich den zuletzt benutzten Reiter, wie heute. Wer meistens diktiert, landet also direkt dort, und das Textfeld ist sofort aktiv: Die Tastatur ist schon offen.
2. **Sprechen.** Der Reiter zeigt ein grosses, mehrzeiliges Textfeld. Du tippst auf das **Mikrofon der iPhone-Tastatur** und sprichst alles in einem Zug. Das iPhone setzt Satzzeichen selbst. Nach 30 Sekunden Stille hört es auf; ein erneuter Tipp aufs Mikrofon schreibt weiter. Der Text bleibt immer bearbeitbar, du kannst also auch tippen oder einen Erkennungsfehler von Hand verbessern. Der Text wird laufend auf dem Gerät gesichert. Kommt ein Anruf oder wechselst du die App, beendet das iPhone das Diktat; der bisher erkannte Text ist beim nächsten Öffnen wieder da.
   Empfehlung: Stell Tastatur und Diktat auf **«Deutsch (Schweiz)»**. Mit «Deutsch (Deutschland)» schreibt das iPhone «Strasse» mit scharfem S (Eszett). Die App wandelt ein Eszett ohnehin in «ss» um.
3. **Absenden.** Die Eingabetaste der Tastatur (rechts unten, beschriftet «Senden») oder der Knopf **«Aufteilen»** direkt über der Tastatur schickt den Text los. Die Tastatur muss dafür nicht geschlossen werden. Wird das Tageslimit knapp, steht darunter klein «Heute 40 von 50 Diktaten»; sonst siehst du den Stand nur in den Einstellungen.
4. **Warten.** Die Schnellerfassung zeigt «Wird aufgeteilt …». Das dauert meist **2 bis 6 Sekunden**, bei einem langen Diktat mit zehn Einträgen etwa 12 Sekunden (gemessen in der Messreihe vom 02.12.2026; die erste Anfrage des Tages kann etwas länger dauern). **Du kannst das Telefon in dieser Zeit sperren oder die App wechseln;** die Prüfliste ist beim nächsten Öffnen da, solange das innert 24 Stunden geschieht. «Abbrechen» beendet nur das Warten; der Text bleibt, das Aufteilen auf dem Server läuft fertig, ist bezahlt und liegt danach ebenfalls 24 Stunden bereit.
5. **Prüfliste.** Die Schnellerfassung wird hochgezogen und zeigt eine kompakte Karte pro Eintrag:
   - Zeile 1: die Art als kleines Symbol (Aufgabe, Termin, Besorgen, Sendung) und der Titel. Ein Tipp auf das Symbol öffnet eine kleine Auswahl, um die Art zu wechseln. Konnte die KI die Art nicht erkennen, steht statt des Symbols rot **«Art wählen»**;
   - Zeile 2: die erkannten Felder als kleine Marken, wie heute unter dem Kurzschrift-Feld (Datum, Uhrzeit, Ort, Menge, Laden, Tag). Gelbe und rote Marken tragen ein Symbol und ein Wort, nicht nur eine Farbe; ein Tipp darauf zeigt den Grund («Ende fehlt», «heute oder in einer Woche?», «liegt in der Vergangenheit»);
   - rechts ein Haken mit grosser Trefferfläche (für den Daumen), zu Beginn gesetzt. Ausnahme: **mögliche Duplikate** sind zu Beginn nicht angehakt, bei allen vier Arten (siehe «Schon vorhanden»). Karten ohne Haken werden nicht übernommen;
   - bei einem möglichen Duplikat eine graue Hinweiszeile mit Symbol, zum Beispiel **«Mögliches Duplikat von: Termin Zahnarzt, Do 03.12., 14:30»** oder **«zweimal genannt»**. Ein Tipp auf den Hinweis zeigt den bestehenden Eintrag bzw. die erste Karte, ohne die Prüfliste zu verlassen. Willst du den Eintrag trotzdem, setzt du den Haken; das ist die Bestätigung;
   - eingeklappt der **Satzteil aus deinem Diktat**, aus dem die Karte entstanden ist, zum Beispiel «‹… bis Freitag die Steuererklärung abschicken›».

   Ein Tipp auf die Karte öffnet sie zum Bearbeiten und zeigt den Satzteil. «Details …» öffnet den grossen Dialog für Aufgaben, Termine, Besorgungen bzw. Sendungen mit den Werten der Karte. Der Dialog speichert dabei nicht, sondern schreibt mit «In Prüfliste übernehmen» zurück in die Karte (siehe Entscheid 16). Bei einer Karte ohne Art geht «Details …» erst, wenn die Art gewählt ist.

   Wechselst du die Art, gehen keine Angaben verloren: Was in der neuen Art kein eigenes Feld hat (Uhrzeit, Ort, Menge, Laden, Sendungsnummer), kommt in die Beschreibung bzw. Notiz. Wechselst du zurück, ist die Karte wieder wie vorher. Wählst du bei einer Karte ohne Art eine Art, übernimmt sie, was die KI an Feldern erkannt hat.

   Unter der Liste steht **«+ Noch etwas diktieren»**: Was dir beim Durchsehen noch einfällt, wird aufgeteilt und als neue Karten angehängt; die geprüften Karten bleiben, wie sie sind.

6. **Übernehmen.** Unten über die volle Breite steht **«5 übernehmen»** (die Zahl der angehakten Karten). Ist nichts angehakt, ist der Knopf gesperrt mit «Nichts ausgewählt». Übernehmen speichert **Eintrag für Eintrag**: Jede angehakte Karte wird für sich gespeichert, und was gespeichert ist, verschwindet aus der Liste. Danach meldet die App kurz, was geschehen ist, etwa «4 angelegt, davon 1 wieder auf der Liste». Angehakte Karten mit roter Marke werden gar nicht erst gesendet. Unmittelbar vor dem Speichern prüft die App nochmals auf gleiche Einträge; findet sie bei einer angehakten Karte ein neues mögliches Duplikat (etwa weil der Eintrag inzwischen auf einem anderen Gerät angelegt wurde), entfernt sie den Haken, sendet die Karte nicht und zeigt den Hinweis. Ein Duplikat, das du schon mit dem Haken bestätigt hast, wird nicht nochmals gefragt. Nicht gesendete Karten bleiben zusammen mit Karten, die beim Speichern scheitern, in der Liste: Bei einer roten Marke oder einem Fehler steht der Grund rot an der Karte, bei einem neuen möglichen Duplikat die graue Hinweiszeile. Die Liste springt zur ersten davon und öffnet sie. Hat eine Karte dabei ihren Haken verloren, bleibt die Prüfliste offen; sonst schliesst sie sich, sobald alles Angehakte gespeichert ist, und Karten ohne Haken fallen dabei weg.
   Ein **Rückgängig nach dem Übernehmen gibt es nicht.** Die Prüfliste ist die Sicherung; ein falsch angelegter Eintrag wird einzeln gelöscht, wie jeder andere.
   **«Verwerfen»** steht oben im Kopf der Prüfliste, weit weg von «Übernehmen». Danach gibt es 10 Sekunden lang «Rückgängig», damit ein versehentliches Verwerfen nicht die ganze Liste kostet.
   Ein Wisch nach unten oder ein Tipp daneben schliesst nur das Blatt. Die Prüfliste bleibt, am runden Knopf erscheint ein Punkt.
7. **Der Text danach.** Jede Karte wird vom Gerät gelöscht, sobald der Server bestätigt hat, dass sie gespeichert ist. Text und Prüfliste verschwinden, wenn nichts Angehaktes mehr übrig ist und keine Karte bei der Neuprüfung vor dem Speichern ihren Haken verloren hat; beim Verwerfen nach Ablauf des «Rückgängig». (Nachtrag 24.12.2026: vom Gerät; der Server bewahrt das Diktat danach standardmässig 90 Tage auf, abschaltbar.) Bis dahin bleiben Text, Prüfliste und jede deiner Änderungen an den Karten (bearbeitet, Art gewechselt, Haken entfernt) auf dem Gerät gespeichert, auch wenn du die App schliesst.
   Beim Wiederöffnen prüft die App neu, was sich inzwischen geändert haben kann: Liegt ein Datum jetzt in der Vergangenheit? Gibt es einen gleichen Eintrag inzwischen schon (mögliches Duplikat)? Gibt es einen Laden noch, oder gibt es einen «neuen Laden» inzwischen schon? Jedes Diktat der Prüfliste (auch eines, das mit «+ Noch etwas diktieren» angehängt wurde) behält seinen eigenen Text und Zeitpunkt. Ist eines älter als 24 Stunden, steht über seinen Karten zum Beispiel: «Diktat von Mo 30.11., ‹morgen› = Di 01.12.»
   Den ursprünglichen Text eines Diktats nachträglich ändern geht nur über **«Neu aufteilen»** an diesem Diktat, mit der Rückfrage «Deine geprüften Karten aus diesem Diktat gehen verloren». Neu aufgeteilt wird nur dessen Text; die Karten der übrigen Diktate bleiben. Das zählt als neues Diktat.

**Auf allen Geräten** (Entscheid 02.12.2026)

- **Telefon** (iPhone, Android): wie oben, über den runden Knopf und den Reiter «Diktat» der Schnellerfassung.
- **Tablet und Computer** (iPad, Android-Tablet, Windows, macOS, Linux; ab 768 Pixel Breite): Eintrag **«Diktat»** zuoberst in der Seitenleiste, über «Heute», mit demselben Punkt «bereit zur Prüfung». Er öffnet einen Dialog in der Mitte mit demselben Textfeld und derselben Prüfliste. Ein Klick daneben, «Schliessen» oder Escape schliesst nur den Dialog; die Prüfliste bleibt.
- **Diktieren je Gerät:**
  - iPhone und iPad: «Tippe auf das Mikrofon der Tastatur und sprich alles in einem Zug. Am besten mit Tastatur und Diktat auf ‹Deutsch (Schweiz)›.»
  - Android: «Tippe auf das Mikrofon der Tastatur (etwa Gboard) und sprich alles in einem Zug. Am besten mit der Sprache ‹Deutsch (Schweiz)›.»
  - Mac: «Drücke zweimal die Taste fn (Globus) oder wähle Bearbeiten > Diktat starten und sprich alles in einem Zug.»
  - Windows: «Drücke Windows-Taste + H für die Spracheingabe und sprich alles in einem Zug.»
  - Übrige (Linux, ChromeOS): «Sprich mit der Diktierfunktion deines Geräts oder tippe den Text.»
- **Absenden:** Mit Bildschirmtastatur allein (Telefon, Tablet ohne Trackpad) teilt die Eingabetaste («Senden») auf, wie oben. Mit Maus oder Trackpad (Computer, iPad mit Tastatur und Trackpad) macht die Eingabetaste eine neue Zeile, und **Strg + Eingabe** bzw. auf dem Mac **⌘ + Eingabe** teilt auf; das Kürzel steht klein neben «Aufteilen». Grund: Windows-Spracheingabe und macOS-Diktat können Zeilenumbrüche einfügen, und am Computer erwartet niemand, dass die Eingabetaste etwas mit Kosten abschickt.
- **Eine Prüfliste pro Gerät,** gleich über welchen Einstieg: Telefon-Blatt und Dialog zeigen dieselbe.

**Ohne Empfang**

- **Stufe 1:** Drückst du «Aufteilen» im Funkloch, bleibt der Text auf dem Gerät. Es erscheint «Kein Empfang. Dein Text bleibt gespeichert.» mit dem Knopf «Nochmals versuchen». Das zählt nicht zum Tageslimit.
- **Stufe 2:** Die App merkt sich den Auftrag («Wird aufgeteilt, sobald du wieder Empfang hast») und teilt auf, sobald du sie mit Empfang öffnest. Im Hintergrund geht das nicht; eine Web-App auf dem iPhone arbeitet nur, solange sie offen ist. Am runden Knopf erscheint dann ein Punkt: «Diktat bereit zur Prüfung». Das Aufteilen zählt dann zum Tageslimit wie jedes andere Diktat. Umgesetzt (Entscheid 02.12.2026): Funkloch, Störung beim Dienst und «besetzt» werden von selbst nachgesendet, solange die App offen ist (nach 5 s, 15 s, 60 s, dann alle 5 Minuten, und sofort bei wieder Empfang); Zeitüberschreitung, Tageslimit, aufgebrauchtes Guthaben und Unbrauchbares nicht, die gehen wie in Stufe 1 zurück ins Feld; ein Text, der länger als 7 Tage wartet, geht ebenfalls zurück ins Feld; der Text eines wartenden Diktats lässt sich über «Bearbeiten» ändern.
- In beiden Stufen meint «morgen» immer den Tag, an dem du gesprochen hast, nicht den Tag des Aufteilens.
- Ob das iPhone-Diktat selbst ohne Netz funktioniert, hängt von Gerät und Sprache ab und wird auf deinem iPhone geprüft (siehe «Auf dem iPhone zu prüfen»). Die Windows-Spracheingabe braucht Internet; bei Android und macOS hängt es von Gerät und Sprache ab (Entscheid 02.12.2026).

**Was die KI erkennt**

Für die Unterscheidung gilt dieselbe Regel wie bei Besorgen & Sendungen:

- **Termin:** Du musst zu einer festen Zeit an einem Ort oder mit anderen da sein. Beispiele: Zahnarzt um 14:30, Elternabend, Ferien bei den Grosseltern.
- **Aufgabe:** Du musst etwas erledigen, eventuell bis zu einem Tag oder an einem Tag, aber ohne feste Uhrzeit. Beispiele: Steuererklärung abschicken, Coiffeur anrufen.
- **Besorgen:** etwas, das du kaufen oder holen musst, mit Menge und Laden.
- **Sendung:** ein Paket, das kommt, abholbereit liegt oder zurück muss, oder etwas, das du verschickst.

Die Felder pro Art sind dieselben wie bei der Erfassung von Hand:

- **Aufgabe:** Titel; «bis» (spätester Tag), «am» (frühester und spätester Tag gleich), «ab» (frühester Tag); geschätzte Dauer («dauert etwa eine Stunde»); Priorität («wichtig» = hoch, «dringend» = dringend); bestehende Tags. Aufgaben haben im Planer keine Uhrzeit. Sagst du «morgen früh um sieben den Abfallsack rausstellen», wird es eine Aufgabe am Do 03.12., und «um 07:00» steht in der Beschreibung mit dem Hinweis «Uhrzeit im Kalender einplanen».
- **Termin:** Titel; Tag; Beginn und Ende oder Dauer; ganztägig; Zeitraum über mehrere Tage; Ort; bestehende Tags; «belegt keine Zeit» bei Geburtstagen und Ähnlichem. Eine gesagte Dauer («eine Stunde») oder Endzeit («bis vier») gilt wie gesagt. **Ohne genanntes Ende bleibt das Ende leer und ist rot markiert («Ende fehlt»);** die Karte lässt sich erst übernehmen, wenn du es ausgefüllt hast. Ganztägige Termine brauchen kein Ende. Endet ein Termin nach Mitternacht («von 22 bis 1 Uhr»), endet er am Folgetag, gelb markiert.
- **Besorgen:** Name; Menge («2 Liter», «6 Stück»); Laden; «benötigt bis». Ein Laden gilt nur für die Dinge, die im selben Satzteil stehen. «im Coop», «beim Coop», «in der Migros» und «bei der Migros» gelten gleich. Bekannte Läden werden zugeordnet, wie bei der Kurzschrift. Passen mehrere («Coop» bei «Coop Bahnhof» und «Coop City»), wählst du einen aus. **Ein unbekannter Laden wird beim Übernehmen angelegt,** wie bei der Kurzschrift: Die Karte zeigt «Landi · neuer Laden», und erst das Speichern legt den Laden an. Nennen zwei Karten denselben neuen Laden, entsteht er nur einmal.
- **Sendung:** erwartet / liegt bereit / zurückschicken / verschicken; Händler; Abholort; Datum bzw. Frist (erwartet am, abholen bis, aufgeben bis); Sendungsnummer. Händler und Abholort sind Läden; ein unbekannter wird wie bei Besorgen als «neuer Laden» angelegt. Legt die Sendung eine Abhol- oder Abgabe-Aufgabe an, steht das auf der Karte.

**Zeitangaben**, die verstanden werden (heute ist Mi 02.12.). Die KI sagt jeweils, _wie_ du das Datum genannt hast; ausgerechnet wird es von der App selbst, nach festen Regeln. Weicht die Rechnung der KI davon ab, wird das Datum gelb.

- «heute» = Mi 02.12., «morgen» = Do 03.12., «übermorgen» = Fr 04.12.
- «am Samstag» = Sa 05.12.; «am Wochenende» = Sa 05.12. bis So 06.12.
- «nächsten Dienstag» = Di 08.12. (eindeutig, der Dienstag dieser Woche ist vorbei).
- «nächsten Freitag» bzw. «diesen Freitag»: Liegt der Tag noch in dieser Woche, ist das mehrdeutig. «diesen Freitag» = Fr 04.12. «nächsten Freitag» = Fr 11.12., gelb «diese oder nächste Woche?» (siehe Entscheid 10).
- «Ende Woche» = Fr 04.12., «Ende nächster Woche» = Fr 11.12.
- «nächste Woche» ohne Tag = Aufgabe von Mo 07.12. bis So 13.12.; «Anfang nächster Woche» = Mo 07.12.; «übernächste Woche» = Mo 14.12. bis So 20.12.
- «in zwei Wochen» = Mi 16.12., «Ende Monat» = Do 31.12., «bis Weihnachten» = Do 24.12.
- «am 12.» bzw. «am 12. Dezember» = Sa 12.12.
- **Datum ohne Jahr:** Es gilt immer das nächste Vorkommen ab heute, wie bei der Kurzschrift, und zwar ohne Marke: «am 15. Januar» = Fr 15.01.2027, «am 28. November» = So 28.11.2027, «am 2. Dezember» = heute. Liegt das Datum nicht im laufenden Jahr, zeigt die Karte die Jahreszahl. Vergangen ist ein Datum nur, wenn du es so sagst («gestern», «letzten Montag»); dann ist es rot (siehe «Grenzfälle»).
- **Gleicher Wochentag:** Sagst du heute (Mittwoch) «am Mittwoch», nimmt die App Mi 09.12. und markiert «heute oder in einer Woche?». Für heute sagst du «heute». Das weicht bewusst von der Kurzschrift ab (dort ist es heute), siehe Entscheid 9.
- **Uhrzeiten:** «um 19 Uhr» = 19:00; «um 7 am Morgen» = 07:00; «um halb drei» = 14:30; «Viertel vor acht» = 07:45 (gelb, siehe unten); «über Mittag» = 12:00; «heute Abend» = ab 18:00, gelb. Ohne Zusatz wie «morgens» oder «abends» gilt: 1 bis 6 Uhr = nachmittags (13:00–18:00), 7 bis 11 Uhr = vormittags, 12 Uhr = Mittag. «um sieben», «um acht» und «um neun» ohne Zusatz werden gelb «morgens oder abends?» (siehe Entscheid 11). Eine Endzeit ohne Zusatz gilt als die erste passende Uhrzeit nach dem Beginn («von 22 bis 1 Uhr» = bis 01:00 am Folgetag).

Weiter gilt:

- **Mehrere Dinge in einem Satz:** «Milch, Brot und Eier beim Coop» ergibt drei Besorgungen, alle bei Coop.
- **Korrekturen im Sprechen** werden befolgt: «am Dienstag, nein, Freitag» ergibt Freitag.
- **Füllwörter** («ähm», «also», «ich glaub») fallen weg. Der Titel wird kurz und sachlich formuliert, in deinen Worten.
- **Schweizer Wörter** bleiben, wie du sie sagst: «Rüebli», «Velo», «Coiffeur». Die Schreibung ist schweizerisch, also immer «ss». Offensichtliche Erkennungsfehler des iPhones korrigiert die KI und markiert sie gelb.
- **Zweimal dasselbe** im selben Diktat («Milch … und noch Milch») ergibt **zwei Karten**. Die zweite ist zu Beginn nicht angehakt und trägt den Hinweis «zweimal genannt». Still zusammengelegt wird nichts. Das gilt auch für ein Diktat, das du mit «+ Noch etwas diktieren» angehängt hast.
- **Schon im Planer:** Gleiche Einträge, die es schon gibt, erkennt die App selbst, ohne KI; die Karte ist dann zu Beginn nicht angehakt (siehe «Schon vorhanden»). **Nur gleiche, nicht ähnliche:** «Steuern erledigen» und «Steuererklärung abschicken» gelten als verschieden und werden ganz normal erfasst.
- **Tags** werden nur gesetzt, wenn ein bestehender Tag deutlich genannt wird («für die Arbeit» → Tag «Arbeit», falls es ihn gibt). Neue Tags entstehen nie.
- **Unklare Art:** Was sich nicht zuordnen lässt, wird eine **Karte ohne Art**. Sie ist rot markiert («Art wählen») und lässt sich erst übernehmen, wenn du Aufgabe, Termin, Besorgen oder Sendung gewählt hast. Die KI rät keine Art.
- **Änderungswünsche an Bestehendem** («verschieb den Zahnarzt auf Freitag», «der Elternabend fällt aus», «Milch habe ich schon», «streich die Velopumpe») werden nicht als neuer Eintrag erfasst. Sie erscheinen in der Prüfliste als **Hinweiskarte** ohne Haken: «Bestehende Einträge lassen sich per Diktat nicht verschieben oder ändern» mit dem Satzteil darunter. Die Hinweiskarte lässt sich nicht übernehmen, nur wegwischen. Besteht das Diktat nur aus Änderungswünschen, zeigt die Prüfliste nur diese Hinweise, und «Übernehmen» ist gesperrt. Ein neuer Eintrag mit Datum («Zahnarzt am Freitag») bleibt ein neuer Eintrag; massgebend ist, ob du etwas Bestehendes ändern willst. (Nachtrag 14.12.2026: Statt der Hinweiskarte erscheint jetzt eine Änderungskarte mit dem gefundenen Eintrag und «vorher → nachher»; siehe `docs/spec-diktat-aendern.md`.)
- **Wiederholungen** («jeden Montag») werden in Stufe 1 nicht angelegt. Es entsteht ein einzelner Eintrag mit dem Hinweis «Wiederholung wird nicht eingerichtet».

**Beispiele**

- **Gemischt unterwegs:** «Morgen um halb drei Zahnarzt, dann muss ich noch Milch, Brot und Eier beim Coop holen und bis Freitag die Steuererklärung abschicken.»
  → Termin «Zahnarzt», Do 03.12., Beginn 14:30, Ende leer (rot «Ende fehlt»). Besorgen «Milch», «Brot», «Eier», je bei Coop. Aufgabe «Steuererklärung abschicken», bis Fr 04.12.
- **Dauer gesagt:** «Am Montag um zehn eine Stunde Teamsitzung.»
  → Termin «Teamsitzung», Mo 07.12., 10:00–11:00.
- **Laden nur für einen Teil:** «Zwei Liter Milch und sechs Eier, und in der Migros noch Waschmittel.»
  → Besorgen «Milch» (2 l), «Eier» (6 Stück), beide ohne Laden. Besorgen «Waschmittel» bei Migros.
- **Korrektur im Satz:** «Treffen mit Sandra am Dienstag, nein, nicht Dienstag, Freitag um zehn im Büro.»
  → Termin «Treffen mit Sandra», Fr 04.12., Beginn 10:00, Ende leer (rot «Ende fehlt»), Ort «Büro».
- **Das Wort «Termin» täuscht:** «Coiffeur anrufen und einen Termin abmachen.»
  → Aufgabe «Coiffeur anrufen, Termin abmachen», ohne Datum. Kein Termin, weil noch keine Zeit feststeht.
- **Füllwörter:** «Ähm, also, ich sollte, glaub ich, mal wieder die Velopumpe dem Nachbarn zurückbringen, ja.»
  → Aufgabe «Velopumpe dem Nachbarn zurückbringen», ohne Datum.
- **Aufgabe mit Uhrzeit:** «Morgen früh um sieben den Abfallsack rausstellen.»
  → Aufgabe «Abfallsack rausstellen», am Do 03.12., Beschreibung «um 07:00» mit Hinweis «Uhrzeit im Kalender einplanen».
- **Gleicher Wochentag:** «Am Mittwoch um 19 Uhr Elternabend in der Schule.»
  → Termin «Elternabend», Mi 09.12., Beginn 19:00, Ende leer (rot «Ende fehlt»), Ort «Schule». Datum gelb: «heute oder in einer Woche?».
- **Zeitraum und Geburtstag:** «Vom 23. bis 27. Dezember sind wir bei den Grosseltern in Chur. Und Samstag hat Anna Geburtstag.»
  → Termin «Bei den Grosseltern», ganztägig Mi 23.12. bis So 27.12., Ort «Chur». Termin «Geburtstag Anna», ganztägig Sa 05.12., belegt keine Zeit. Kein Geschenk-Eintrag.
- **Relative Fristen:** «In zwei Wochen muss der Projektbericht abgegeben sein, und Ende Monat die Miete überweisen, das ist dringend.»
  → Aufgabe «Projektbericht abgeben», bis Mi 16.12. Aufgabe «Miete überweisen», bis Do 31.12., Priorität dringend.
- **Unklar:** «Irgendwas wegen der Versicherung noch.»
  → Karte ohne Art, Titel «Wegen der Versicherung», rot «Art wählen». Übernehmen geht erst, wenn du die Art gewählt hast.
- **Wiederholung:** «Jeden Montag Altpapier rausstellen.»
  → Aufgabe «Altpapier rausstellen», am Mo 07.12., Hinweis «Wiederholung wird nicht eingerichtet».
- **Erkennungsfehler und Bekanntes:** Das iPhone schreibt «Rüben Lee, Butter und Milch». (Milch steht schon offen auf der Liste, Butter wurde letzte Woche besorgt.)
  → Besorgen «Rüebli», gelb «Erkennungsfehler korrigiert?». Besorgen «Butter», angehakt, Hinweis «kommt wieder auf die Liste» (kein Duplikat-Hinweis). Besorgen «Milch», **nicht angehakt**, Hinweis «Mögliches Duplikat von: Besorgung Milch (auf der Liste)».
- **Schon vorhanden:** «Am Donnerstag um drei Zahnarzt, die Steuererklärung abschicken, und das Paket mit der Nummer 99 00 1234 5678 kommt am Freitag.» (Im Planer gibt es schon den Termin «Zahnarzt» am Do 03.12. um 14:30, die offene Aufgabe «Steuererklärung abschicken» bis Fr 04.12. und die offene Sendung «Galaxus Monitor» mit der Sendungsnummer 99.00.1234.5678.)
  → Termin «Zahnarzt», Do 03.12., Beginn 15:00, Ende leer (rot «Ende fehlt»), **nicht angehakt**, Hinweis «Mögliches Duplikat von: Termin Zahnarzt, Do 03.12., 14:30». Gleicher Titel am gleichen Tag reicht; die Uhrzeit muss nicht stimmen. Aufgabe «Steuererklärung abschicken», **nicht angehakt**, Hinweis «Mögliches Duplikat von: Aufgabe Steuererklärung abschicken, bis Fr 04.12.». Sendung «Paket», erwartet, erwartet am Fr 04.12., Sendungsnummer 99 00 1234 5678, **nicht angehakt**, Hinweis «Mögliches Duplikat von: Sendung Galaxus Monitor (gleiche Sendungsnummer)». Setzt du bei einer dieser Karten den Haken, entsteht der Eintrag ein zweites Mal.
- **Ähnlich, aber nicht gleich:** «Am Donnerstag um drei Zahnarztkontrolle, und Steuern erledigen.» (Bestehende Einträge wie oben.)
  → Termin «Zahnarztkontrolle», Do 03.12., Beginn 15:00, Ende leer (rot «Ende fehlt»), und Aufgabe «Steuern erledigen», beide angehakt und **ohne** Duplikat-Hinweis, weil der Titel nicht gleich ist. Ähnliches erkennt die App in Stufe 1 bewusst nicht.
- **Zweimal genannt:** «Milch und Brot beim Coop, ach ja, und Milch nicht vergessen.» (Milch steht noch nicht auf der Liste.)
  → Besorgen «Milch» bei Coop, angehakt. Besorgen «Brot» bei Coop, angehakt. Besorgen «Milch», ohne Laden, **nicht angehakt**, Hinweis «zweimal genannt» (der Laden zählt für den Vergleich nicht); ein Tipp darauf zeigt die erste Milch-Karte.
- **Unbekannter Laden:** «Vogelfutter in der Landi.»
  → Besorgen «Vogelfutter», Laden «Landi · neuer Laden». Der Laden «Landi» wird beim Übernehmen angelegt.
- **Sendungen:** «Paket auf der Post Bahnhof abholen bis 12. Dezember, und die Zalando-Schuhe bis Ende nächster Woche zurückschicken.»
  → Sendung «liegt bereit», Abholort Post Bahnhof, abholen bis Sa 12.12., legt Aufgabe «Paket abholen (Post Bahnhof)» an. Sendung «zurückschicken», Händler Zalando, aufgeben bis Fr 11.12.

**Grenzfälle und Fehler**

In allen Fällen bleibt der Text im Diktat-Feld gespeichert. Du kannst ihn bearbeiten und es später nochmals versuchen; einen Ersatzweg von Hand bietet die App dabei nicht an.

- **Anruf oder App-Wechsel während des Diktats:** Das iPhone beendet das Diktat. Der bisher erkannte Text bleibt und ist beim nächsten Öffnen wieder da.
- **Telefon gesperrt während des Wartens:** Die Prüfliste ist beim nächsten Öffnen da, ohne neue Kosten und ohne neue Zählung, sofern du innert 24 Stunden zurückkommst. Später heisst es «Ergebnis nicht mehr vorhanden» mit «Nochmals aufteilen» (kostet und zählt neu).
- **Kein Netz:** siehe «Ohne Empfang» oben.
- **Antwort beim Übernehmen verloren** (Funkloch, App im Hintergrund): «Übernehmen» nochmals drücken legt nichts doppelt an. Für Karten, die schon gespeichert sind, erhält die App dasselbe Ergebnis wie beim ersten Mal; die übrigen werden jetzt gespeichert.
- **Eine Karte scheitert beim Speichern** (zum Beispiel weil der Server eine Angabe ablehnt): Die anderen Karten werden trotzdem gespeichert. Die betroffene Karte bleibt in der Liste, rot mit dem Grund.
- **Dienst nicht erreichbar** (überlastet, Störung, keine Verbindung): «Der Dienst ist gerade nicht erreichbar. Dein Text bleibt gespeichert.» Die App versucht es selbst nochmals, solange sie offen ist; dazu «Jetzt versuchen» (Entscheid 02.12.2026). Das zählt nicht zum Tageslimit.
- **Zeitüberschreitung** (keine Antwort innert 2 Minuten): «Die KI hat nicht rechtzeitig geantwortet. Dein Text bleibt gespeichert.» Dazu der Knopf «Nochmals versuchen». Das zählt zum Tageslimit, weil Anthropic die Antwort trotzdem abrechnen kann.
- **Guthaben aufgebraucht** (Guthaben leer oder Monatslimit in der Anthropic-Console erreicht): «Das KI-Guthaben ist aufgebraucht. Dein Text bleibt gespeichert.» Einen Wiederholen-Knopf gibt es nicht; «Aufteilen» geht wieder, sobald das Guthaben aufgefüllt, das Limit erhöht oder der neue Monat da ist.
- **Tageslimit erreicht:** «Heute wurden schon 50 Diktate aufgeteilt. Dein Text bleibt gespeichert; ab morgen geht es wieder.»
- **Falsch eingerichtet** (Schlüssel ungültig, Modell unbekannt): «Die Diktat-Erfassung ist falsch eingerichtet. Dein Text bleibt gespeichert.» Details stehen nur im Server-Protokoll.
- **KI verweigert oder liefert Unbrauchbares:** «Konnte nicht automatisch aufgeteilt werden. Dein Text bleibt gespeichert.» Du kannst den Text umformulieren und nochmals aufteilen.
- **Leeres Ergebnis:** «Im Text wurde nichts zum Erfassen gefunden.» Der Text bleibt zum Bearbeiten.
- **Sehr langes Diktat:** Höchstens 4'000 Zeichen, das sind etwa 3 bis 4 Minuten Sprechen. Ein Zähler erscheint gegen das Ende; darüber ist «Aufteilen» gesperrt mit «Bitte in zwei Diktate aufteilen». Pro Diktat entstehen höchstens 30 Karten; was darüber hinausgeht, meldet die App. Wird die Antwort der KI zu lang, heisst es ebenfalls «Bitte in zwei Diktate aufteilen».
- **Schon vorhanden (mögliches Duplikat):** Erkannt werden nur **gleiche** Einträge, bei allen vier Arten; ähnliche nicht, die werden ganz normal erfasst. «Gleich» heisst: gleicher Titel bzw. Name, wobei Gross- und Kleinschreibung, Leerzeichen am Rand, mehrfache Leerzeichen und Satzzeichen nicht zählen und «ä» = «ae» usw. gilt wie bei den Ladennamen («Zalando-Paket» = «zalando paket»). Pro Art:
  - **Aufgabe:** gleicher Titel wie eine offene Aufgabe (nicht erledigt, nicht abgebrochen, nicht im Papierkorb).
  - **Termin:** gleicher Titel am gleichen Tag (Zürcher Zeit) wie ein bestehender, nicht gelöschter Termin. Die Uhrzeit spielt keine Rolle.
  - **Besorgen:** gleicher Name wie eine offene Besorgung auf der Liste. Ist eine gleichnamige Besorgung früher schon **besorgt** worden, ist das kein Duplikat: Die Karte bleibt angehakt und zeigt «kommt wieder auf die Liste». Menge, Notiz, «benötigt bis» und Läden des alten Eintrags werden dabei durch die neuen Angaben ersetzt, wie bisher.
  - **Sendung:** gleiche Sendungsnummer (Leerzeichen und Punkte zählen nicht) oder gleicher Titel wie eine offene Sendung (nicht erledigt, nicht gelöscht).

  Eine solche Karte erscheint trotzdem, ist aber zu Beginn **nicht angehakt** und zeigt «Mögliches Duplikat von: …» mit dem bestehenden Eintrag; ein Tipp darauf zeigt ihn. Setzt du den Haken, ist das die Bestätigung, und der Eintrag entsteht beim Übernehmen ein zweites Mal. Im selben Diktat zweimal Genanntes ergibt zwei Karten; die zweite ist nicht angehakt und zeigt «zweimal genannt». Beim Wiederöffnen und unmittelbar vor dem Speichern prüft die App erneut; ein inzwischen neu aufgetauchtes Duplikat entfernt den Haken wieder, ein schon bestätigtes nicht.

- **Datum in der Vergangenheit** («gestern», «letzten Montag»): Das Datum bleibt, ist aber rot markiert mit «liegt in der Vergangenheit». Die Karte lässt sich erst nach einer Korrektur übernehmen. Beim Aufteilen fällt ein Datum ohne Jahr nie darunter; es gilt immer das nächste Vorkommen. Erst beim Wiederöffnen einer älteren Prüfliste kann es inzwischen vergangen sein.
- **Termin ohne Ende:** Das Ende bleibt leer und ist rot («Ende fehlt»), bis du es ausfüllst.
- **Art nicht erkannt:** Karte ohne Art, rot «Art wählen», bis du eine wählst.
- **Gleicher Wochentag und «nächsten Freitag»:** siehe Zeitangaben, mit gelber Marke.
- **Unmögliche Werte** (31. November, Ende vor Beginn am selben Tag ohne Mitternacht dazwischen): Das Feld bleibt leer und ist rot markiert.
- **Laden inzwischen gelöscht** (Prüfliste von gestern): Der Laden wird rot markiert, statt dass das Speichern dieser Karte scheitert.
- **Neuer Laden inzwischen angelegt** (etwa über die Kurzschrift): Beim Wiederöffnen wird die Karte dem bestehenden Laden zugeordnet; es entsteht kein zweiter.
- **Mundart:** Die Spracherkennung der Geräte (Entscheid 02.12.2026) erkennt Schweizerdeutsch kaum, nur Hochdeutsch. Diktiere deshalb auf Hochdeutsch; einzelne Schweizer Wörter gehen.
- **Zweimal gedrückt:** «Aufteilen» und «Übernehmen» sind gesperrt, solange sie laufen. Läuft auf einem anderen Gerät gerade ein Aufteilen, heisst es «Ein Diktat wird gerade aufgeteilt, bitte kurz warten».

**Kosten und Schutz**

Ein Diktat kostet mit **Sonnet 5.5 gemessen etwa 2.5 US-Cent** (Messreihe vom 02.12.2026, 30 Diktate mit 1 bis 10 Einträgen): rund 9'700 Tokens Eingabe, davon etwa 9'000 die feste Anleitung (deutscher Text braucht verhältnismässig viele Tokens), und im Schnitt 560 Tokens Antwort (bei 10 Einträgen etwa 2'200), bei Preisen von 2 bzw. 10 Dollar pro Million Tokens. Die Eingabe macht also gut drei Viertel der Kosten aus. Die KI hat bei `effort` `low` nie nachgedacht (0 Denk-Tokens).

- 5 Diktate pro Tag ergeben etwa **2.30 bis 3.80 Dollar im Monat**, 10 pro Tag etwa 4.50 bis 7.50 Dollar.
- Wird das Tageslimit von 50 jeden Tag voll ausgeschöpft, wären es bei üblicher Länge **etwa 22.50 bis 37.50 Dollar im Monat** (50 × 30 × 1.5 bis 2.5 Cent); im ungünstigsten Fall, jede Antwort am Deckel (siehe unten), sogar bis etwa 135 Dollar. Das Tageslimit allein schützt ein kleines Guthaben also nicht; das tut das Monatslimit in der Console.
- Eine einzelne Anfrage ist zusätzlich nach oben gedeckelt (Antwortlänge begrenzt), auf höchstens etwa 9 Cent. Wird der Deckel erreicht, wiederholt die App nicht, sondern bittet, das Diktat aufzuteilen.
- **Zum Vergleich Haiku 5.5:** etwa 0.1 US-Cent pro Diktat, also rund zwanzigmal günstiger (0.10 bzw. 0.50 Dollar pro Million Tokens). Haiku ist nicht vorgesehen; du hast dich für Sonnet 5.5 entschieden. Ein späterer Wechsel ist möglich, braucht aber einen eigenen Test, weil die Anfrage je nach Modell etwas anders aussieht.

Drei Schutzschichten:

1. **Ausgabenlimit in der Anthropic-Console, die eigentliche Obergrenze.** Am besten legst du einen eigenen Workspace «Planner» mit eigenem Schlüssel an und setzt dessen Monatslimit auf den Betrag, den du höchstens ausgeben willst, **zum Beispiel 10 Dollar**. Das reicht für etwa 400 bis 650 Diktate im Monat. Ist es erreicht oder das Guthaben leer, lehnt Anthropic weitere Anfragen ab, und die App zeigt «Guthaben aufgebraucht», bis der neue Monat beginnt oder du das Limit erhöhst.
2. **Tageslimit in der App** (Vorgabe 50 Diktate pro Tag, für die ganze Installation, änderbar in der `.env`). Es bremst Ausreisser, etwa einen Fehler, der immer wieder aufteilt, bei üblicher Länge auf etwa 0.75 bis 1.25 Dollar pro Tag (im ungünstigsten Fall, jede Antwort am Deckel, bis 4.50 Dollar). Es zählen Diktate, die etwas kosten können: auch abgelehnte, unbrauchbare und solche, deren Antwort nicht rechtzeitig kam. Ein Funkloch, eine Absage wegen Überlastung oder Störung (dann ist noch keine Antwort entstanden), «Nochmals versuchen» nach einem solchen Ausfall oder ein Ergebnis, das nach dem Sperren nur abgeholt wird, zählen nicht.
3. **Längen- und Antwortgrenze** pro Diktat, siehe oben.

Unter Einstellungen zeigt ein neuer Abschnitt **«Diktat»** den Stand: «Aktiv · Sonnet 5.5 · heute 3 von 50» bzw. «Nicht eingerichtet: kein Schlüssel hinterlegt». Ohne Schlüssel ist der Reiter «Diktat» ausgeblendet; eine schon offene Prüfliste lässt sich aber noch übernehmen.

**Datenschutz**

An Anthropic geht pro Diktat nur:

- der Diktattext, klar als Inhalt gekennzeichnet (die KI behandelt ihn als Daten, nicht als Anweisungen),
- Datum, Wochentag und Uhrzeit des Diktats (Zürich), dazu eine kleine Kalendertabelle der nächsten 5 Wochen samt Monatsenden, damit die Wochentage stimmen,
- die Namen deiner Läden,
- die Namen deiner Tags.

Bestehende Aufgaben, Termine, Besorgungen oder Sendungen werden **nicht** mitgeschickt. Die Prüfung auf gleiche Einträge (mögliche Duplikate) macht die App selbst, auf deinem Server und ohne KI.

- **Aufbewahrung bei Anthropic (vor der Freigabe an der aktuellen Datenschutzseite von Anthropic zu prüfen und wörtlich anzupassen):** Nach unserem Stand verwendet Anthropic API-Daten nicht zum Training. Ein- und Ausgaben werden aber standardmässig befristet aufbewahrt (bis zu 30 Tage); Anfragen, die das Sicherheitssystem markiert, auch länger (bis zu 2 Jahre). Eine Null-Aufbewahrung gibt es nur auf besondere Vereinbarung.
- Die Verarbeitung läuft weltweit. Ein Standort Schweiz oder EU ist nicht dokumentiert.
- Der Schlüssel steht nur in der `.env` auf dem Server. Du trägst ihn selbst ein. Er kommt nie in die App auf dem Handy; das Gerät (Entscheid 02.12.2026) schickt den Text an deinen eigenen Server, und erst dieser spricht mit Claude.
- **Der ganze Diktattext** (geändert 24.12.2026) kommt nie ins Protokoll; dort stehen nur Zeitpunkt, Anzahl Tokens und Ergebnis. In der Datenbank liegt er erst, wenn du ein Diktat übernommen oder verworfen hast, zusammen mit dem Vorschlag der KI und deinen Korrekturen, damit sich die Erkennung verbessern lässt: standardmässig ein, abschaltbar, nach 90 Tagen gelöscht, nur für dich sichtbar (`docs/entwurf-mehrteilige-aufgaben.md`, 9).
- **Das Ergebnis des Aufteilens liegt dagegen 24 Stunden in der Datenbank,** damit ein gesperrtes Telefon nichts verliert: die Titel, die erkannten Felder und die Satzteile (je höchstens 60 Zeichen, wörtlich aus deinem Diktat), bei möglichen Duplikaten zudem die Kennung und die Kurzbezeichnung des bestehenden Eintrags (etwa «Termin Zahnarzt, Do 03.12., 14:30»). Zusammen geben sie den Inhalt des Diktats weitgehend wieder, nur nicht den ganzen Wortlaut. Nach 24 Stunden löscht ein Aufräumauftrag sie automatisch. Eine Datenbanksicherung gibt es heute nicht; kommt eine dazu, enthält sie solche Ergebnisse, bis die Sicherung selbst gelöscht wird.
- Was du übernimmst, wird ein ganz normaler Eintrag. Der Satzteil kommt nicht mit, nur das, was in der Karte steht.
- Die Spracherkennung selbst macht das Gerät bzw. sein Hersteller: Apple (iPhone, iPad, Mac), Google (Gboard auf Android) oder Microsoft (Windows-Spracheingabe, über Online-Dienste von Microsoft). Ob Ton das Gerät verlässt, hängt von Gerät, Sprache und Einstellungen ab; der Planner bekommt nur den Text (Entscheid 02.12.2026).

**Bewusst weggelassen (Stufe 1)**

(Nachtrag 14.12.2026: Ändern per Diktat ist inzwischen umgesetzt, `docs/spec-diktat-aendern.md`; bewusst nicht per Diktat bleiben Felder leeren, Tags, Wiederholungen und Serien als Ganzes.)

- Eigener Mikrofon-Knopf in der App (Web-Spracherkennung). Er funktioniert in der installierten App auf dem iPhone nicht zuverlässig.
- Audio-Aufnahme und Upload. Claude nimmt kein Audio an; es bräuchte einen zweiten Dienst.
- Bestehende Einträge per Sprache ändern, verschieben oder abhaken.
- Wiederholungen, Zeitblöcke, Erinnerungen und neue Tags aus dem Diktat.
- Rückgängig nach dem Übernehmen. Die Prüfliste ist die Sicherung; ein falsch angelegter Eintrag wird einzeln gelöscht.
- Ein Ersatzweg von Hand, wenn die KI nicht helfen kann. Der Text bleibt im Diktat-Feld, und du versuchst es später nochmals.
- Desktop. Die Schnellerfassung gibt es heute nur auf dem Handy; am Desktop tippt man ohnehin. Aufgehoben am 02.12.2026: Diktat gibt es jetzt auf allen Geräten (siehe 24).
- Ein Verlauf früherer Diktate.

**Später (nicht in Stufe 1)**

- **Stufe 2:** automatisches Aufteilen nach einem Funkloch (siehe «Ohne Empfang»). Umgesetzt (Entscheid 02.12.2026).
- **Android:** Das Tastatur-Diktat (Gboard) funktioniert gleich. Es braucht vor allem einen Test, kaum Arbeit. Umgesetzt (Entscheid 02.12.2026).
- **iOS-Kurzbefehl und Aktionstaste:** Ein Kurzbefehl «Ins Planner diktieren» startet über die Aktionstaste, den Sperrbildschirm oder Siri, nimmt den Text auf und schickt ihn an den Server. Die Prüfliste erscheint beim nächsten Öffnen der App. Dafür braucht es ein eigenes, widerrufbares Diktat-Token, das nur das Aufteilen erlaubt und unter demselben Tageslimit läuft. Ausserdem muss das Ergebnis dann länger als 24 Stunden auf dem Server bleiben, bis du die App öffnest (etwa 7 Tage, danach gelöscht), und die App muss offene Ergebnisse finden, die sie nicht selbst angestossen hat. Der Server muss von unterwegs per HTTPS erreichbar sein.
- **Aus Korrekturen lernen:** Was du in der Prüfliste änderst, könnte als Beispiel in die Anleitung der KI einfliessen (etwa «Velo» → Laden «Velo Müller»).
- **Modell wechseln:** Ist die Qualität gut, kann man Haiku 5.5 ausprobieren und so rund 95 % der Kosten sparen. Vorher muss die Anfrage für Haiku getestet sein.
- Wiederholungen («jeden Montag») direkt anlegen.
- **Bestehendes per Diktat ändern** («verschieb den Zahnarzt auf Freitag», «Milch habe ich schon»): Dafür müsste die App den gemeinten Eintrag finden und eine Änderungskarte zeigen. In Stufe 1 gibt es dazu nur den Hinweis (Entscheid 23). (Nachtrag 14.12.2026: umgesetzt, Entscheid 27.)

**Aufwand:** etwa 14.5 bis 15.5 Tage, in zwei Stufen.

- **Vor dem Start, etwa 1 Tag:** Anleitung für die KI und Antwortform festlegen, dann eine kleine Messreihe mit etwa 30 erfundenen Testdiktaten gegen die API, um Qualität, Wartezeit und Kosten zu messen. Das kostet unter 1 Dollar und läuft erst nach deinem Ja.
- **Stufe 1, etwa 12.5 bis 13.5 Tage:** Reiter «Diktat» mit laufender Sicherung, Aufteilen mit Claude, Ergebnis 24 Stunden abholbar, Prüfliste für Aufgaben, Termine, Besorgen und Sendungen samt Art-Wechsel, Karte ohne Art und «+ Noch etwas diktieren», Hinweis auf mögliche Duplikate bei allen vier Arten (etwa 0.5 Tage), neue Läden beim Übernehmen, Details-Dialoge im Entwurfsmodus, Übernehmen Eintrag für Eintrag, ohne dass ein wiederholtes Senden doppelt anlegt, Tageslimit, Abschnitt in den Einstellungen, Test auf dem iPhone.
- **Stufe 2, etwa 1 Tag:** automatisches Aufteilen nach einem Funkloch. Umgesetzt am 02.12.2026.

**Auf dem iPhone zu prüfen** (vor bzw. während Stufe 1, ohne Kosten)

- Öffnet sich die Tastatur sofort, wenn die Schnellerfassung auf dem Reiter «Diktat» aufgeht?
- Bleibt «Aufteilen» über der Tastatur sichtbar, und löst die Eingabetaste es aus?
- Funktioniert das Diktat mit «Deutsch (Schweiz)», und funktioniert es ohne Netz (Flugmodus)?
- Schreibt das Diktat mit «Deutsch (Schweiz)» tatsächlich «ss»?
- Bleibt der Text nach Anruf, App-Wechsel, Sperren und erzwungenem Beenden der App erhalten?
- Kommt die Prüfliste nach dem Sperren während des Wartens beim Öffnen an?
- Ist die Prüfliste auf deinem iPhone mit einer Hand gut bedienbar (Haken, Übernehmen, Art-Wechsel, «Art wählen», Tipp auf den Duplikat-Hinweis)?
- Stufe 2 (Entscheid 02.12.2026): Flugmodus an, diktieren, «Aufteilen» → «Wird aufgeteilt, sobald du wieder Empfang hast»; Flugmodus aus → Prüfliste erscheint ohne Zutun, Punkt am runden Knopf, Meldung «Diktat aufgeteilt».

**Auf weiteren Geräten zu prüfen** (Entscheid 02.12.2026)

- **Android:** Öffnet das Mikrofon von Gboard im Feld das Diktat? Teilt «Senden» der Tastatur auf? Überlebt der Text einen App-Wechsel?
- **iPad:** Steht der Eintrag «Diktat» in der Seitenleiste? Geht die Tastatur beim Tipp darauf sofort auf? Liegt der Dialog über der Tastatur (oben ausgerichtet)? Liegen Details-Dialog und Duplikat-Vorschau über dem Diktat-Dialog?
- **macOS:** Startet fn zweimal bzw. Bearbeiten > Diktat starten das Diktat im Feld? Teilt ⌘ + Eingabe auf, und macht die Eingabetaste allein eine neue Zeile?
- **Windows:** Startet Windows-Taste + H die Spracheingabe im Feld? Teilt Strg + Eingabe auf? Schliesst Escape nur den obersten Dialog?

## Entscheidungen (Luca, 01./02.12.2026)

Offen ist nur noch, was auf dem iPhone und auf den weiteren Geräten zu prüfen ist (siehe oben).

**Am 01.12.2026**

- **KI:** Claude über die Anthropic-API, keine eigene lokale KI.
- **Modell:** Claude Sonnet 5.5 (`claude-sonnet-5-5`). Zuerst war Haiku 5.5 genannt, dann ausdrücklich korrigiert: «nimm Sonnet 5.5 statt Haiku 5.5».
- **Prüfliste:** Immer zuerst die Prüfliste zeigen, nie direkt speichern.
- **Gerät:** Vorerst nur iPhone, später vielleicht Android. Ersetzt am 02.12.2026, siehe 24.
- **Schlüssel:** Luca trägt `ANTHROPIC_API_KEY` selbst in die `.env` ein.
- **Kosten:** Das API-Konto hat nur ein kleines Monatsguthaben. Die Obergrenze setzt das Monatslimit in der Anthropic-Console; dazu kommt ein Tageslimit in der App (siehe 6).

**Am 02.12.2026**

1. **Einstieg:** vierter Reiter «Diktat» in der Schnellerfassung; sie merkt sich den letzten Reiter, das Textfeld ist sofort aktiv.
2. **Sprechen:** Diktat der iPhone-Tastatur im grossen Textfeld, empfohlen mit «Deutsch (Schweiz)». Es geht sicher in der installierten App und ohne Rechteabfrage; die Web-Spracherkennung ist dort laut Apple-Fehlerbericht nicht verfügbar. Auf anderen Geräten deren Diktierfunktion (siehe 24). Ergänzt am 09.12.2026, siehe 26.
3. **Sendungen:** gleich in Stufe 1, zusammen mit Aufgaben, Terminen und Besorgungen.
4. **Originaltext:** nur auf dem Gerät, bis übernommen oder verworfen; danach wird er gelöscht. Kein Satzteil als Notiz im gespeicherten Eintrag, kein Verlauf. (Nachtrag 24.12.2026: Auf dem Gerät gilt das weiter. Der Server bewahrt das Diktat danach standardmässig 90 Tage auf, abschaltbar, nur für dich sichtbar unter Einstellungen, Erfassen.)
5. **Ohne Empfang:** in Stufe 1 der Knopf «Nochmals versuchen»; in Stufe 2 merkt sich die App den Auftrag und teilt auf, sobald sie mit Empfang offen ist. Dann zählt das Aufteilen zum Tageslimit wie jedes andere Diktat.
6. **Tageslimit:** 50 pro Tag, für die ganze Installation, weil das Guthaben am Schlüssel hängt. Der Wert steht in der `.env` und lässt sich ändern. Voll ausgeschöpft wären das 22.50 bis 37.50 Dollar im Monat; die feste Obergrenze ist deshalb das Monatslimit in der Console.
7. **Duplikate** (am 02.12.2026 präzisiert; ersetzt die frühere Fassung, die nur Besorgungen prüfte und Gleiches im selben Diktat zusammenlegte): Erkannt werden nur **gleiche** Einträge, bei **allen vier Arten**; ähnliche nicht, sie werden normal erfasst (nicht Gegenstand dieser Stufe). Gleich heisst gleicher Titel nach Vereinheitlichung (Gross/Klein, Rand- und Mehrfach-Leerzeichen, Satzzeichen egal, Umlaute wie bei Ladennamen). Aufgabe: wie eine offene Aufgabe (nicht erledigt, nicht abgebrochen, nicht im Papierkorb). Termin: am gleichen Tag (Zürich) wie ein nicht gelöschter Termin. Besorgen: wie eine offene Besorgung; eine schon besorgte kommt ohne Duplikat-Hinweis wieder auf die Liste. Sendung: gleiche Sendungsnummer oder gleicher Titel wie eine offene, nicht gelöschte Sendung. Die Karte erscheint, ist aber zu Beginn nicht angehakt, mit «Mögliches Duplikat von: …»; ein Tipp zeigt den bestehenden Eintrag, der Haken ist die Bestätigung. Zweimal im selben Diktat genannt: beide Karten erscheinen, die zweite nicht angehakt mit «zweimal genannt»; nichts wird zusammengelegt. Die App prüft selbst, ohne KI; bestehende Einträge gehen nicht an Anthropic. Beim Wiederöffnen und vor dem Übernehmen wird neu geprüft. Der Knopf heisst weiterhin «Übernehmen»; der Entwurf erklärt ihn dort, wo er zuerst vorkommt.
8. **Unsichere Art:** Karte ohne Art, rot markiert; sie lässt sich erst übernehmen, wenn du Aufgabe, Termin, Besorgen oder Sendung gewählt hast.
9. **Gleicher Wochentag** («am Mittwoch» an einem Mittwoch): nächste Woche, gelb markiert. Das weicht bewusst von der Kurzschrift ab, die heute nimmt; die gelbe Marke fängt den Unterschied auf.
10. **«nächsten Freitag»**, wenn der Freitag noch in dieser Woche liegt: Freitag der nächsten Woche (Fr 11.12.), gelb markiert, wie es in der Schweiz meist gemeint ist.
11. **Uhrzeit ohne «morgens» oder «abends»:** 1 bis 6 Uhr nachmittags, 7 bis 11 Uhr vormittags, 12 Uhr Mittag; 7, 8 und 9 Uhr gelb.
12. **Datum ohne Jahr:** immer das nächste Vorkommen, wie bei der Kurzschrift, ohne Marke («am 28. November» = 28.11.2027).
13. **Termin ohne Ende:** Ende leer und rot; die Karte muss ergänzt werden. Eine gesagte Dauer oder Endzeit gilt.
14. **Speichern:** Eintrag für Eintrag. Gespeicherte Karten verschwinden aus der Liste, gescheiterte bleiben rot mit dem Grund. Nochmals drücken legt nichts doppelt an.
15. **Rückgängig:** keines nach dem Übernehmen; falsche Einträge werden einzeln gelöscht. Das 10-Sekunden-Rückgängig nach «Verwerfen» bleibt.
16. **«Details …»:** Dialog im Entwurfsmodus; «In Prüfliste übernehmen» schreibt nur in die Karte.
17. **Offene Prüfliste und neues Diktat:** höchstens eine offene Prüfliste; ein neues Diktat hängt seine Karten an. Den alten Text ändern geht nur über «Neu aufteilen» mit Rückfrage.
18. **Ergebnis bei gesperrtem Telefon:** 24 Stunden in der Datenbank, ohne Rohtext, aber mit Titeln, Feldern und Satzteilen; danach automatisch gelöscht. (Unverändert; davon getrennt sind die aufbewahrten Diktate, Nachtrag 24.12.2026.)
19. **Unbekannter Laden:** wird schon in Stufe 1 beim Übernehmen angelegt, wie bei der Kurzschrift; die Karte zeigt «Landi · neuer Laden».
20. **Modellwechsel:** nur in der `.env` (`DICTATION_MODEL`, Vorgabe `claude-sonnet-5-5`), beschränkt auf getestete Modelle.
21. **Wenn die KI nicht helfen kann:** nur den Text behalten; er bleibt im Diktat-Feld für einen späteren Versuch. Kein Ersatzweg von Hand.
22. **Messreihe vor dem Start:** etwa 30 erfundene Diktate gegen die API, unter 1 Dollar, nach Freigabe dieses Entwurfs. Den Schlüssel trägt Luca selbst in die `.env` ein.
23. ~~**Änderungswünsche** (02.12.2026): Bestehende Einträge werden per Diktat vorerst nicht verschoben oder geändert. Statt eines neuen Eintrags erscheint eine Hinweiskarte, dass das nicht geht. Ändern per Diktat allenfalls später.~~ Abgelöst durch Entscheid 27.
24. **Gerät (02.12.2026):** «Ja, lass das Diktieren nicht nur auf iPhones zu, sondern auf allen Geräten, also Android, Tablets wie iPads und so weiter oder auch Windows oder macOS und so weiter. Die soll nicht nur auf iPhones funktionieren.» Diktat auf allen Geräten: Telefone (iPhone, Android), Tablets (iPad, Android-Tablets) und Computer (Windows, macOS, Linux), jeweils mit der Diktierfunktion des Geräts. Auf dem Telefon bleibt der runde Knopf der Einstieg; ab 768 Pixel Breite führt der Eintrag «Diktat» in der Seitenleiste in einen Dialog in der Mitte (kein Tastenkürzel zum Öffnen). Mit Maus oder Trackpad macht die Eingabetaste eine neue Zeile, Strg + Eingabe bzw. ⌘ + Eingabe teilt auf; nur mit Bildschirmtastatur teilt die Eingabetaste auf. Einzelheiten: `docs/spec-diktat-geraete-stufe2.md`, Teil A.
25. **Stufe 2 (02.12.2026):** «Stufe 2 kannst du bitte auch gleich umsetzen.» Jedes «Aufteilen» läuft über eine Warteschlange auf dem Gerät, höchstens eine Anfrage gleichzeitig, in der Reihenfolge des Diktierens. Nachgesendet wird, solange die App offen ist: nach einem Funkloch oder einer Antwort ohne Diktat-Code des Servers mit derselben Kennung (ein schon gerechnetes Ergebnis kommt kostenlos), nach «Dienst nicht erreichbar» mit neuer Kennung (kostet nichts, zählt nicht), nach «besetzt» mit derselben Kennung. Zeitüberschreitung, Tageslimit, Guthaben, Unbrauchbares, zu langer Text, Einrichtung und «Ergebnis nicht mehr vorhanden» gehen wie in Stufe 1 zurück ins Feld. Ohne Netz wird nichts gesendet, ausser mit «Jetzt versuchen». Ein Text, der länger als 7 Tage (minus 1 Stunde) wartet, wird nicht automatisch aufgeteilt, sondern geht mit Hinweis zurück ins Feld. Bei geschlossenem Diktat meldet sich das Ergebnis («Diktat aufgeteilt» bzw. «Diktat nicht aufgeteilt»); nichts öffnet sich von selbst. Einzelheiten: `docs/spec-diktat-geraete-stufe2.md`, Teil B.
26. **Mikrofon (09.12.2026):** «Das Problem ist, dass ich es nicht einheitlich testen kann. Die Sprachprobe mit dgrep sieht gut aus. Allerdings habe ich auf meinem iPhone die Diktierfunktion in der Tastatur deaktiviert, da diese nervig ist. Und mit Windows kann ich nicht diktieren, da mein System auf Deutsch-Schweiz eingestellt ist und dort ist die Diktierfunktion nicht verfügbar. Ich müsste also mein komplettes System auf Deutsch-Deutsch umstellen. Oder Deutsch-Deutschland. Ich würde darum mit dgrep alles umsetzen. Und die Leute, die es möchten oder haben, können immer noch die integrierte Diktierfunktion des Betriebssystems verwenden.» («dgrep» = Deepgram.) Im Diktat-Feld gibt es einen Mikrofon-Knopf: Tippen startet, nochmals tippen stoppt, der Text läuft live ins Feld (Deepgram `nova-3`, Deutsch, direkt vom Gerät), «Aufteilen» drückt man weiter selbst; höchstens 5 Minuten pro Aufnahme und 60 Minuten pro Tag, die Diktierfunktion des Geräts bleibt daneben. Einzelheiten: `docs/spec-diktat-stimme.md`.

27. **Bestehendes per Diktat ändern; Erfassen ohne Kurzschrift (14.12.2026):** «Zwei Dinge sollte man anpassen. Einerseits sollte man mit dem Diktat oder mit der Spracheingabe auch bestehende Einträge ändern oder anpassen können. Andererseits neben der Diktateingabe gibt es ja auch noch die manuelle Eingabe. Dort gibt es eine Kurzeingabe oder das komplette Formular. Die Kurzeingabe je Eintragstyp kann man sich sparen. Dies könnte man mit dem Diktat machen, ansonsten zeigt es immer das komplette Formular an zum Erfassen.» Auf die Rückfrage: verschieben, Inhalt ändern, erledigt/gekauft und löschen/absagen (in den Papierkorb); «Server sucht, Claude beschreibt» (keine Eintragslisten an Claude); Bestätigung in der Prüfliste mit «vorher → nachher», danach «Rückgängig»; die Kurzschrift-Zeile im Erfassen und auf der Besorgen-Seite entfällt. Einzelheiten: `docs/spec-diktat-aendern.md`.

## Technischer Teil

Grundsatz: Die KI liefert nur Entwürfe. Gespeichert wird über die bestehenden Dienste mit denselben Prüfungen wie bei der Erfassung von Hand. Es gibt kein neues Planungsobjekt; neu sind nur eine Protokolltabelle für das Tageslimit, eine Tabelle für die Ergebnisse des Aufteilens (24 Stunden) und ein Datensatz pro gespeicherter Karte (für Idempotenz). Der Anthropic-Aufruf läuft ausschliesslich im Backend (CSP `connect-src 'self'`, ausser `wss://api.deepgram.com`, wenn das Mikrofon eingerichtet ist; Schlüssel bleibt auf dem Server).

BEFUNDE AUS DEM CODE

- `QuickCapture.vue` kennt `type Mode = 'task' | 'item' | 'shipment'`, ist nur auf dem Handy sichtbar (`md:hidden`) und legt pro Anfrage genau einen Eintrag an. Einen Termin-Modus und einen Sammel-Endpunkt gibt es nicht. `focusField()` sucht nur `querySelector('input')` und findet ein `<textarea>` nicht.
- `TasksService.createWithin` und `EventsService.createWithin` existieren. `EventsService.createWithin` lehnt `recurrence` ab. `ItemsService`, `ShipmentsService` und `ShopsService` öffnen in `create` je eine eigene Transaktion; `ChangeFeedService.inTransaction` verschachtelt nicht.
- `ItemsService.create` setzt nur einen **besorgten** Artikel gleichen Namens wieder auf die Liste (`relisted`) und überschreibt dabei Menge, Notiz, `neededBy` und Läden (items.service.ts:187–209). Ein **offener** Artikel gleichen Namens wird ein zweites Mal angelegt.
- `createShipmentSchema` (procurement.ts) kennt `direction`, `outKind`, `title`, `shopId` (Händler), `pickupShopId`, `expectedOn`, `pickupUntil`, `sendBy`, `tracking`, `note` und `planTask`; die Richtungsregeln (was nur bei IN bzw. OUT erlaubt ist) stehen im `superRefine`.
- Ladennamen sind eindeutig; ein zweites Anlegen gibt 409. Die Kurzschrift legt unbekannte Läden im Frontend der Reihe nach an und löst bei 409 neu auf (`resolveShops.ts`).
- `TasksService` normalisiert Aufgabendaten serverseitig (`normalizeTaskDate`, tasks.service.ts:1153–1163); eine schon exklusive Frist rückt dort einen Tag weiter.
- Vertrag procurement.ts:199/203: `shops` ersetzt die Liste ganz; `[]` löscht die Läden eines wieder aufgelisteten Artikels. Ohne Laden wird das Feld weggelassen.
- `apiErrorSchema` (shared/src/contracts/errors.ts) hat kein Feld `code`; `ApiError.code` im Frontend gibt es schon.
- `AppConfigModule` lädt über `loadDotEnv()` die `.env` der Repo-Wurzel, auch in Tests. Ein Test, der das AppModule baut, sähe also den echten `ANTHROPIC_API_KEY`.
- `JobsService` plant wiederkehrende Aufträge mit pg-boss (`QUEUES`, `createQueue` mit `policy: 'singleton'`, `schedule` mit Cron).
- Es gibt keinen ausgehenden HTTP-Client, kein Anthropic-SDK, keine HTTP-Drosselung und keinen Endpunkt, der dem Frontend sagt, welche Funktionen eingerichtet sind.
- Es gibt keinen Parser für Termine oder Aufgaben in natürlicher Sprache. `parseDateWord` kennt nur heute/morgen/übermorgen, Wochentage und d.m.(yy), jeweils «nächstes Vorkommen ab heute». Wiederverwendbar sind `addPlainDays`, `plainWeekday`, `mondayOf`, `plainDateOf` (shared/src/procurement/plain-date.ts).
- Das Frontend baut Termin-Zeitpunkte mit Browser-Ortszeit (`inputsToIso`, EventDialog.vue:306). `resolveWallClock(wall, zone = APP_TIMEZONE)` erwartet die Zone als String (nie Luxon `fromObject`).
- `TASK_PRIORITIES` = NONE, LOW, MEDIUM, HIGH, URGENT. «wichtig» → `HIGH`, «dringend» → `URGENT`.
- `pending_confirmations` («Zu bestätigen») gehört zur Automatisierung und wird nicht wiederverwendet.
- Für Duplikate relevant: Aufgaben sind offen, wenn `deleted_at IS NULL` (nicht im Papierkorb) und die Kategorie ihres Status weder `DONE` noch `CANCELLED` ist. Termine, Artikel und Sendungen haben `deleted_at`; Artikel sind offen bei `acquired_at IS NULL`, Sendungen bei `done_at IS NULL`. `shipments.tracking` ist Freitext («Nummer oder Link»). `ItemsService.findAcquiredNamesake` vergleicht mit `lower(btrim(name))` und schliesst Artikel in offener Rücksendung aus. `normalizeWord` (shorthand.ts, nicht exportiert) und `normalizeShopName` vereinheitlichen Gross/Klein und Umlaute («ä» → «ae», Eszett → «ss») für Ladennamen.

NEU IN /shared (`contracts/dictation.ts`, `dictation/*.ts`, mit Tests, ohne Abhängigkeit zum Anthropic-SDK)

- `dictationParseRequestSchema { parseId: uuid, text: string 1..4000, dictatedAt: isoDateTime }`. `parseId` erzeugt das Gerät pro Aufteilen-Vorgang. `dictatedAt` ist die Gerätezeit beim Absenden bzw. beim Ablegen ohne Empfang; «heute» wird daraus in Zürich bestimmt (`localDateOf`). Liegt `dictatedAt` mehr als 5 Minuten in der Zukunft oder mehr als 7 Tage zurück, gilt die Serverzeit.
- `dictationDraftSchema` (Antwort ans Frontend und Inhalt der Karte), **als Wanduhrzeit**, nicht als ISO-Zeitpunkt: Union `TASK | EVENT | ITEM | SHIPMENT | UNTYPED | CHANGE_NOTICE` mit Kalenderdaten `YYYY-MM-DD`, Uhrzeiten `HH:MM`, Dauer in Minuten, Ort, Menge, Läden als `shopId` oder `newShop` (Name eines neuen Ladens), `tagIds`, Priorität, Beschreibung bzw. Notiz; bei Sendungen Richtung und Art, Händler und Abholort (je `shopId` oder `newShop`), `expectedOn`, `pickupUntil`, `sendBy`, Sendungsnummer, `planTask`. `UNTYPED` trägt nur Titel und Satzteil. `CHANGE_NOTICE` (aus Modell-`kind` `CHANGE`) trägt nur Titel und Satzteil, hat keinen Haken, keinen Create-Request und wird von `commit`, `duplicates`, `markRepeats` und `convertDraft` übergangen. Dazu `fragment` (höchstens 60 Zeichen), `flags[] { field, level: UNSURE|INVALID|PAST, reason }`, `shopResolution` (`MATCH`/`NEW`/`AMBIGUOUS` mit Kandidaten), `relist: boolean` (nur Besorgen: ein besorgter Artikel gleichen Namens kommt wieder auf die Liste; kein Duplikat) und die Duplikat-Marke `duplicate`:
  - `{ source: 'EXISTING', entityKind: TASK|EVENT|ITEM|SHIPMENT, entityId, label, match: TITLE|TRACKING }`: gleicher bestehender Eintrag; `label` ist die fertige Kurzbezeichnung für den Hinweis («Termin Zahnarzt, Do 03.12., 14:30»).
  - `{ source: 'IN_DICTATION', firstEntryId }`: schon weiter oben in derselben Prüfliste genannt («zweimal genannt»).
  - `null`: kein Duplikat. Die frühere Marke `MERGED` (Zusammenlegen) entfällt ersatzlos, ebenso `OPEN`.
- NEU `dictation/duplicates.ts`, rein, ohne I/O, von Backend und Frontend gemeinsam benutzt:
  - `duplicateKey(text)`: Gross/Klein und Umlaute wie `normalizeWord` (dazu `normalizeWord` aus shorthand.ts in eine gemeinsame Hilfsfunktion herauslösen und exportieren, nicht kopieren), Satzzeichen → Leerzeichen, Rand-Leerzeichen weg, mehrfache Leerzeichen zu einem. «Zalando-Paket» und « zalando paket » ergeben denselben Schlüssel.
  - `trackingKey(text)`: nur Buchstaben und Ziffern, klein; leer ergibt nie einen Treffer.
  - `findDuplicate(draft, candidates)`: Aufgabe gegen offene Aufgaben über `duplicateKey(title)`; Termin über `duplicateKey(title)` und Tag (Zürich; ganztägige und mehrtägige Termine zählen für jeden Tag, den sie berühren); Besorgen gegen offene Artikel über `duplicateKey(name)`; Sendung zuerst über `trackingKey`, dann über `duplicateKey(title)`. Kein unscharfer Vergleich, keine Ähnlichkeit. Gibt es mehrere Treffer, gilt der jüngste.
  - `markRepeats(drafts)`: über alle Karten der Prüfliste in ihrer Reihenfolge; eine Karte, deren Art und Schlüssel (bei Terminen samt Tag, bei Sendungen Nummer oder Titel) schon bei einer früheren Karte vorkam, bekommt `IN_DICTATION` mit deren `entryId`. Eine Karte mit `EXISTING` behält diese Marke.
  - `DuplicateCandidate { entityKind, entityId, key, trackingKey?, days?, label, createdAt }`.
- `draftFromModelEntry(entry, ctx { today, now, shops, tags, candidates, acquiredItemNames })`: rein, ohne I/O.
  - **Datumsauflösung deterministisch** aus `dateBasis` (siehe Modellschema) mit `addPlainDays`, `plainWeekday`, `mondayOf`, `plainDateOf`; die Regeln aus «Zeitangaben» (gleicher Wochentag, «nächsten + Wochentag», Datum ohne Jahr immer als nächstes Vorkommen ab heute, ohne Marke). Weicht das Ergebnis vom Datum der KI ab, gilt das gerechnete Datum mit `UNSURE`. Bei `ABSOLUTE` (mit Jahr) und `OTHER` gilt das Datum der KI, geprüft auf Gültigkeit und Vergangenheit. `PAST` entsteht nur aus einem gesagten Rückbezug («gestern», negativer Versatz), einem ausdrücklichen Jahr oder einem Datum der KI bei `OTHER` (etwa «letzten Montag»).
  - **Uhrzeitregel** aus `timeBasis`: bei `BARE` 1–6 → +12 h, 7–11 vormittags, 12 Mittag; 7, 8, 9 → `UNSURE`. Für `endTime` mit `BARE` gilt statt der Faustregel die erste Uhrzeit nach dem Beginn (Folgetag, `UNSURE`).
  - Termin: Ende aus gesagter Endzeit oder Dauer. Fehlt beides und ist der Termin nicht ganztägig, bleibt das Ende leer mit `INVALID` («Ende fehlt»). Ende vor Beginn ohne Enddatum: Folgetag und `UNSURE`.
  - `kind` `UNKNOWN` → `UNTYPED` mit `INVALID` am Feld `kind` («Art wählen»); der Modelleintrag bleibt für die spätere Wahl erhalten.
  - Sendungen: Richtung und Art aus `shipmentType` (`EXPECTED`, `READY` → IN; `RETURN`, `SEND` → OUT mit `outKind`), Daten auf die passenden Felder; was die Richtungsregeln von `createShipmentSchema` verletzt, wird geleert und `INVALID`. Bei `READY` wird `readyAt` beim Speichern auf den Zeitpunkt des Diktats gesetzt.
  - Schreibung: Eszett (U+00DF) → «ss» in Titel, Name, Beschreibung, Notiz und Ort (deterministisch, mit Test).
  - `fragment` auf 60 Zeichen kürzen; mehr als 30 Einträge abschneiden und melden.
  - Läden über `resolveShopQuery`: eindeutig → `MATCH`, mehrere → `AMBIGUOUS`, keiner → `NEW` (Name als `newShop`, Name über `shopNameFromQuery` wie bei der Kurzschrift). Tags über exakten Namensvergleich (gross/klein und Umlaute egal); unbekannte Tags fallen weg.
  - Duplikate: `findDuplicate` gegen `ctx.candidates` → `EXISTING` (Karte zu Beginn nicht angehakt). Danach `markRepeats` über alle Karten des Diktats → `IN_DICTATION` für die zweite und jede weitere Nennung (nicht angehakt); keine Karte wird zusammengelegt oder entfernt. `relist` nur bei Besorgen, wenn kein offener, aber ein besorgter Artikel gleichen Namens existiert; dafür gilt genau die Regel von `ItemsService.findAcquiredNamesake` (`lower(btrim(name))`), damit der Hinweis zu dem passt, was beim Speichern geschieht. `relist` setzt keinen Duplikat-Hinweis und lässt den Haken stehen. Ein offener Artikel geht vor: Gibt es beides, ist die Karte ein `EXISTING`-Duplikat.
  - Anfangszustand des Hakens: gesetzt, ausser bei `duplicate !== null`.
  - Gegenprüfung mit `safeParse` und `validateTaskDates` bzw. `validateEventTiming` bzw. den Richtungsregeln der Sendung. Ungültiges wird geleert und `INVALID` markiert, nicht verworfen.
- `recheckDraft(draft, ctx)`: rein; prüft beim Wiederöffnen und vor `commit` erneut Vergangenheit, gleichen Wochentag, gelöschte Läden und ob ein `newShop` inzwischen existiert (dann `MATCH`). Duplikate: `ctx.duplicates` ist das Ergebnis des Endpunkts `duplicates` (siehe Backend) für diese Karte; danach `markRepeats` über die ganze Prüfliste, damit auch bearbeitete Titel, Tage und gewechselte Arten neu bewertet werden. Pro Karte merkt sich das Gerät `duplicateAck` (die bestätigte `entityId` bzw. `IN_DICTATION`), sobald du eine Karte mit Duplikat-Marke anhakst. Ergibt die Neuprüfung ein Duplikat, das nicht dem bestätigten entspricht, wird der Haken entfernt; ein bestätigtes bleibt angehakt. Ist die Karte aus `firstEntryId` inzwischen gespeichert, gilt ein bestätigtes `IN_DICTATION` auch für den daraus entstandenen Eintrag (`id` aus dem `commit`-Ergebnis). Fällt die Marke weg (Titel geändert, bestehender Eintrag erledigt), bleibt der Haken, wie er ist.
- `convertDraft(draft, toKind, original)`: rein, mit festen Abbildungen. Termin → Aufgabe: Tag wird «am», Uhrzeit und Ort in die Beschreibung. Aufgabe → Besorgen: Titel wird Name, «bis» wird «benötigt bis». Besorgen → Aufgabe: Menge und Laden in die Beschreibung. Sendung → Aufgabe: Frist wird «bis», Händler, Abholort und Sendungsnummer in die Beschreibung. Aufgabe → Sendung: Titel bleibt, «bis» wird Abhol- bzw. Aufgabefrist, Sendungsart (erwartet/liegt bereit/zurückschicken/verschicken) `UNSURE`. Termin ohne Uhrzeit (aus einer Aufgabe) → Beginn und Ende leer und `INVALID`. `UNTYPED` → jede Art: aus dem ursprünglichen Modelleintrag die Felder dieser Art. Pro Karte bleibt der ursprüngliche Modelleintrag erhalten; der Wechsel zurück zur ursprünglichen Art stellt ihn wieder her.
- `draftToCreateRequest(draft)`: rein; wandelt beim `commit` in die Create-Requests um. Termin-Zeitpunkte über `resolveWallClock(wall, APP_TIMEZONE)`; Fristen von Aufgaben als `startOfLocalDay(D)`, nicht schon exklusiv (sonst rückt `normalizeTaskDate` sie weiter). Ohne Laden fehlt `shops` ganz. Neue Läden bleiben Platzhalter (`{ newShop: 'Landi' }` in `shops[]`, `shopId`, `pickupShopId`), die der Server auflöst. `UNTYPED` hat keinen Request. Für «Details …» bei Terminen entsteht daraus ein `EventPrefill`.
- `dictationCommitRequestSchema { dictationId: uuid, entries: [{ entryId: uuid, kind, draft }] }` mit schmalen Schemas pro Art (per `.pick`, ohne `afterCompletion`, `pendingConfirmationId`, `parentTaskId`, Sendungs-`items` usw.). `entryId` erzeugt das Gerät einmal pro Karte; sie bleibt über Bearbeiten und Wiederholen gleich.
- `dictationCommitResponseSchema { results: [{ entryId, status: CREATED|RELISTED|FAILED, kind, id?, createdShopIds?, error?: { code, message, path } }] }`.
- `isOverDailyLimit(countToday, limit)`, rein, nach dem Muster von `isThrottled`.
- `apiErrorSchema` bekommt ein optionales Feld `code`, damit die OpenAPI-Typen die Codes `DICTATION_*` kennen.

NEU IM BACKEND (Modul `dictation`)

- `GET /api/v1/capture/dictation/status` → `{ enabled, model, usedToday, dailyLimit }`. Speist den Reiter und den Einstellungsabschnitt.
- `POST /api/v1/capture/dictation/parse` → `{ drafts[], truncated, usedToday, dailyLimit }`.
  - **Ergebnis 24 Stunden abholbar:** Das fertige Ergebnis (`drafts[]` samt ursprünglichem Modelleintrag pro Karte, dessen `fragment` ebenfalls auf 60 Zeichen gekürzt ist, `truncated`) wird in `dictation_results` gespeichert, in derselben Transaktion, die die Zeile in `dictation_runs` abschliesst. Eine Wiederholung mit derselben `parseId` liest es von dort, ohne Claude erneut aufzurufen und ohne neue Zählung. Läuft der Aufruf zur selben `parseId` noch, wartet die Wiederholung im selben Prozess auf dasselbe Ergebnis. Ist das Ergebnis abgelaufen (oder die `PENDING`-Zeile älter als 5 Minuten, also abgestürzt), aber in `dictation_runs` vermerkt, antwortet der Server mit `DICTATION_RESULT_EXPIRED` statt still neu zu bezahlen. Ein Abbruch durch das Gerät bricht den Claude-Aufruf **nicht** ab, damit das Ergebnis für die Rückkehr bereitliegt.
  - **Ablauf:** Kurze eigene Transaktion: `pg_advisory_xact_lock` (Schlüssel für die ganze Installation), laufenden Aufruf mit anderer `parseId` prüfen (dann 409 `DICTATION_BUSY`), Tageslimit zählen, Zeile `PENDING` einfügen, committen. Erst dann, ohne offene DB-Verbindung, Claude aufrufen. Danach die Kandidaten für Duplikate laden (siehe nächster Punkt), `draftFromModelEntry` anwenden und in einer Transaktion die Zeile per UPDATE abschliessen und das Ergebnis speichern.
  - **Duplikat-Kandidaten** (`DictationDuplicatesService.candidates(scope, drafts)`), nach dem Claude-Aufruf und nur lesend, alles im Mandanten aus `AccessScopeService`. Geladen werden nur Kennung, Titel bzw. Name, Sendungsnummer, die Tage und was die Kurzbezeichnung braucht:
    - offene Aufgaben: `tasks.deleted_at IS NULL`, Status-Kategorie nicht `DONE`/`CANCELLED`;
    - Termine, die einen der Tage der Termin-Karten berühren (Tagesgrenzen über `startOfLocalDay` in Zürich, nicht UTC), ohne gelöschte; Vorkommen von Serien zählen mit, über dieselbe Bereichsabfrage wie der Kalender (beim Einbau prüfen, ob `EventsService.list` mit Zeitraum sie liefert);
    - offene Artikel (`acquired_at IS NULL`, `deleted_at IS NULL`) sowie die Namen besorgter Artikel für `relist` (Regel von `findAcquiredNamesake`);
    - offene Sendungen (`done_at IS NULL`, `deleted_at IS NULL`) mit Titel und `tracking`.

    Verglichen wird im Code mit `duplicateKey` bzw. `trackingKey` aus /shared, nicht in SQL, damit Backend und Frontend exakt dieselbe Regel anwenden. Die Mengen sind klein (eine Installation, offene Einträge); falls nötig, schränkt SQL vorab nur nach Status, Mandant und Tagen ein, nie nach dem Namen (ein Namensfilter mit `lower(btrim(...))` wäre enger als `duplicateKey` und liesse gleiche Einträge durch). Die Kurzbezeichnung baut der Server («Aufgabe Steuererklärung abschicken, bis Fr 04.12.», «Termin Zahnarzt, Do 03.12., 14:30», «Besorgung Milch (auf der Liste)», «Sendung Galaxus Monitor (gleiche Sendungsnummer)»). **Nichts davon geht an Claude**; ein Unit-Test prüft den Request-Body darauf.
- `POST /api/v1/capture/dictation/duplicates` `{ entries: [{ entryId, kind, title, days?, tracking? }] }` (höchstens 60) → `{ results: [{ entryId, duplicate: EXISTING|null, relist }] }`. Dieselbe Prüfung wie bei `parse`, ohne Claude und ohne Tageslimit; funktioniert auch ohne `ANTHROPIC_API_KEY`. Das Frontend ruft ihn beim Wiederöffnen einer Prüfliste und unmittelbar vor `commit` auf. VIEWER darf ihn nicht aufrufen (nur sinnvoll vor `commit`).
- `POST /api/v1/capture/dictation/commit` → speichert die Einträge **einzeln**, der Reihe nach, jeden in einer eigenen `changeFeed.inTransaction`. Antwortet mit 200 und einem Ergebnis pro Eintrag, auch wenn einzelne scheitern. Funktioniert auch ohne `ANTHROPIC_API_KEY`.
  - **Duplikate blockieren `commit` nicht.** Der Server prüft beim Speichern nicht auf Duplikate und lehnt deswegen nichts ab: Was angehakt gesendet wird, ist bestätigt. Die Neuprüfung vor dem Speichern macht das Frontend über `duplicates` und `recheckDraft`. Ein bestätigtes Besorgen-Duplikat legt über `ItemsService.create` einen zweiten offenen Artikel an (heutiges Verhalten).
  - **Vorprüfung ohne DB, pro Eintrag:** `safeParse`, `draftToCreateRequest`, `validateTaskDates`, `validateEventTiming` bzw. Richtungsregeln der Sendung. Ein ungültiger Eintrag bekommt `FAILED` mit Pfaden wie `startTime`; die übrigen laufen weiter.
  - **Idempotent pro Eintrag:** Als Erstes in der Transaktion wird die Zeile in `dictation_entries` eingefügt (Primärschlüssel `entry_id`). Gibt es die `entryId` schon (gleicher Mandant), kommt das gespeicherte Ergebnis zurück, ohne neu anzulegen, auch wenn die Karte inzwischen bearbeitet wurde. Läuft dieselbe `entryId` gleichzeitig zweimal, wartet die zweite Transaktion am Schlüssel, scheitert dann am eindeutigen Wert und liefert danach das gespeicherte Ergebnis. Eine `entryId` eines anderen Mandanten ergibt `FAILED` ohne Angaben.
  - **Transaktion pro Eintrag:** zuerst neue Läden, dann der Eintrag selbst über `createWithin` (Aufgabe, Termin, Artikel oder Sendung). Ein Platzhalter `newShop` sucht zuerst einen Laden gleichen Namens (er kann gerade für eine frühere Karte angelegt worden sein) und legt sonst über `ShopsService.createWithin` an. Scheitert das Anlegen am eindeutigen Namen (anderes Gerät gleichzeitig), wird der Eintrag einmal wiederholt. Fachfehler aus `createWithin` (z. B. `assertShopUsable`) ergeben `FAILED` für diesen Eintrag; seine Transaktion samt neuem Laden ist zurückgerollt, die übrigen Einträge sind nicht betroffen.
  - Ergebnis pro Eintrag: Status, angelegte ID, angelegte Läden, bei Artikeln `RELISTED`. Bei `CREATED`/`RELISTED` steht dasselbe in `dictation_entries`; ein `FAILED` hinterlässt keine Zeile (seine Transaktion ist zurückgerollt), ein neuer Versuch legt also an.
- Umbau Stufe 1: `createWithin(ctx, wc, request)` aus `ItemsService.create` und `ShopsService.create` herauslösen (mechanisch; `create` = `inTransaction` + `createWithin` + DTO laden), wie bei `TasksService`. Dasselbe für `ShipmentsService.create`; das ist nicht mechanisch (Outcome-Muster, Gang-Aufgabe über `ErrandTaskService` bei `planTask`, Nebenwirkungen über `ShipmentEffects`).
- Aktivitätsprotokoll: Jeder angelegte Eintrag und jeder neue Laden protokolliert wie gewohnt `created` mit Herkunft USER. Kein neuer `ACTIVITY_ENTITY_TYPES`-Wert.
- NEU Tabelle `dictation_runs` (id, parse_id unique, workspace_id, user_id, created_at, finished_at, outcome `PENDING|OK|REFUSED|UNPARSABLE|MAX_TOKENS|TIMEOUT|NOT_SENT|ERROR`, stop_reason, input_tokens, output_tokens, request_id). **Kein Diktattext, keine Entwürfe.** Das Tageslimit zählt für die ganze Installation die Zeilen seit `startOfLocalDay(today)` mit `PENDING`, `OK`, `REFUSED`, `UNPARSABLE`, `MAX_TOKENS` oder `TIMEOUT`. `TIMEOUT` (Zeitüberschreitung oder Verbindungsabbruch, nachdem die Anfrage gesendet war) zählt, weil Anthropic die Antwort trotzdem abrechnen kann. `NOT_SENT` (Verbindungsfehler vor dem Senden, 429/5xx/529, bei denen noch keine Ausgabe entstanden ist) und `ERROR` (Konfiguration, 402) zählen nicht. Ein Limit-Treffer schreibt keine Zeile. Eine `PENDING`-Zeile älter als 5 Minuten gilt als abgestürzt, zählt aber weiter (sie kann gekostet haben). Migration mit CHECK für `outcome`.
- NEU Tabelle `dictation_results` (parse_id Primärschlüssel und Fremdschlüssel auf `dictation_runs.parse_id`, workspace_id, user_id, created_at, expires_at = created_at + 24 Stunden, payload `jsonb`). Enthält Titel, Felder und Satzteile, **nie den Diktattext**. Gelesen wird nur mit `parse_id`, Mandant aus `AccessScopeService` und `expires_at > now()`; ein später Aufräumlauf ändert also nichts am Verhalten.
- Aufräumen: neue Queue `dictation.cleanup` in `JobsService` (`policy: 'singleton'`, `schedule` stündlich), löscht Zeilen mit `expires_at < now()`. `dictation_runs` bleibt (keine Inhalte, nötig für Limit und Kosten).
- NEU Tabelle `dictation_entries` (entry_id Primärschlüssel, dictation_id, workspace_id, user_id, created_at, kind, entity_id, relisted, created_shop_ids). Enthält nur IDs und wird nicht gelöscht; pro Eintrag sind es wenige Bytes, und eine spät wiederholte Karte darf nie doppelt entstehen.
- Scope über `AccessScopeService.forUser` (in der Transaktion mit dem Manager). VIEWER darf `parse` nicht aufrufen, weil es Kosten erzeugt, und `commit` nicht, weil es anlegt.

AUFRUF VON CLAUDE

- Client hinter einem Provider-Token (`DICTATION_MODEL_CLIENT`). Die Factory liefert bei `NODE_ENV=test` nie einen Client mit echtem Netz: Ohne gesetzte Test-`fetch` wirft sie. Zusätzlich setzen die vitest-Konfigurationen `ANTHROPIC_API_KEY=''` und `ANTHROPIC_BASE_URL=http://127.0.0.1:9`. Ein eigener Test beweist, dass ohne Override kein Netzaufruf möglich ist (gleiches Muster wie die bewiesene DB-Isolation).
- `@anthropic-ai/sdk`, Version exakt festgelegt. Client: `new Anthropic({ apiKey: config.dictation.apiKey, baseURL: 'https://api.anthropic.com', authToken: null, timeout: 120_000, maxRetries: 0 })`, damit weder `ANTHROPIC_BASE_URL` noch `ANTHROPIC_AUTH_TOKEN` aus der Umgebung hineinwirken.
- Aufruf mit `client.messages.create({ model, max_tokens: 8000, system, messages, output_config: { effort: 'low', format } })`, nicht mit `messages.parse()`: `parse()` wertet JSON schon im SDK aus und würde bei `refusal` oder abgeschnittenem JSON werfen, bevor `stop_reason` geprüft ist. `format` ist das JSON-Schema aus `zodOutputFormat(dictationModelSchema)` bzw. ein selbst erzeugtes `{ type: 'json_schema', schema }`, bytegleich serialisiert. Kein `thinking`-Feld (adaptiv; `{type:'disabled'}` gibt bei Sonnet 5.5 einen 400), kein `tool_choice`, keine Sampling-Parameter, kein Prefill. `between_tools` nur, falls Messungen langes Denken bei `low` zeigen. Bezahlt wird nur, was erzeugt wird; der Deckel von 8'000 kostet nichts.
- Wiederholung: eigene, einmalig nach 2 s, nur bei 429 ohne Ausgabenlimit, 529 und 5xx (dann ist noch keine Ausgabe entstanden). Nie nach einem Timeout oder Verbindungsabbruch, weil Anthropic eine fertig gewordene Antwort trotzdem abrechnet. Bleibt die Wartezeit auch mit 120 s knapp, auf `messages.stream()` mit `finalMessage()` umstellen.
- Auswertung immer zuerst nach `stop_reason`:
  - `refusal` → «nicht aufgeteilt», `outcome` REFUSED, Kategorie aus `stop_details` ins Protokoll. Kein serverseitiger Fallback (`fallbacks: "default"`): Er wiederholt bei Sonnet 5.5 nur Absagen der Kategorien `cyber` und `frontier_llm` (auf Sonnet 5), nicht `general_harms`, `bio` oder `reasoning_extraction`, also nichts, was bei Alltagstexten vorkommt. Zudem kennt Sonnet 5 keine `role: 'system'`-Nachricht mitten im Gespräch.
  - `max_tokens` → keine Wiederholung, `outcome` MAX_TOKENS, Meldung «Bitte in zwei Diktate aufteilen».
  - sonst: den ersten Block mit `type === 'text'` nehmen (nach Typ, nicht nach Position; bei adaptivem Denken kann ein `thinking`-Block vorangehen), dann `JSON.parse` und `safeParse`; scheitert das, `outcome` UNPARSABLE.
- Fehlerabbildung nach `err.status`, `err.type` und `err.error?.error?.details?.error_code`, nie nach Meldungstext (ausser als letzte, eigens getestete Rückfallebene). Codes, die das Frontend als `ApiError.code` liest; in jedem Fall bleibt der Text auf dem Gerät, und es gibt keinen Ersatzweg von Hand:

  | Ursache                                                                               | Code                                                                 |
  | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
  | 402 `billing_error` (Guthaben leer)                                                   | `DICTATION_BUDGET_EXHAUSTED` (402); wird nicht wiederholt            |
  | 429 mit `details.error_code === 'enforced_spend_limit_reached'`                       | `DICTATION_BUDGET_EXHAUSTED` (402); wird nicht wiederholt            |
  | übrige 429, 500 `api_error`, 529 `overloaded_error`, Verbindungsfehler vor dem Senden | `DICTATION_UNAVAILABLE` (503)                                        |
  | Timeout oder Verbindungsabbruch nach dem Senden                                       | `DICTATION_TIMEOUT` (504); zählt zum Tageslimit                      |
  | 401/403/404/übrige 400                                                                | `DICTATION_MISCONFIGURED` (500); Details nur im Log mit `request_id` |
  | eigenes Tageslimit                                                                    | `DICTATION_DAILY_LIMIT` (429)                                        |
  | anderer laufender Aufruf                                                              | `DICTATION_BUSY` (409)                                               |
  | Ergebnis älter als 24 Stunden oder verloren                                           | `DICTATION_RESULT_EXPIRED` (410)                                     |

- Protokoll: nur `request_id`, `stop_reason`, `stop_details.category`, `usage`, Fehlerklasse und -typ. Nie `content`, nie Fehlermeldungen von `JSON.parse` (sie enthalten einen Ausschnitt der Ausgabe), nie zod-Issues mit Eingabewerten. `ANTHROPIC_LOG` bleibt in Produktion ungesetzt.
- Kosten im Protokoll: `usage.input_tokens` und `usage.output_tokens` pro Lauf; daraus lässt sich später eine Monatssumme zeigen.
- CommonJS: Das Backend nutzt `module: commonjs` und `moduleResolution: node` (ignoriert `exports`). Vor dem Einbau ohne API-Aufruf prüfen: `require('@anthropic-ai/sdk')` und `require('@anthropic-ai/sdk/helpers/zod')` als echte Datei, deren Import von `zod` bzw. `zod/v4` mit zod ^4.5.4, jeweils unter `tsc`, `nest build` und `node dist/main.js`. Die Version muss `output_config`, `role: 'system'` in `messages` und `stop_details` typisieren. Eine künftige Hauptversion könnte nur noch ESM liefern (wie pg-boss 12). Scheitert das, reicht ein schlanker Aufruf über das globale `fetch` (Node ≥ 22) mit eigener zod-Prüfung; dank `messages.create` ist die Abhängigkeit vom Zod-Helfer ohnehin klein.

PROMPT UND MODELLSCHEMA (`backend/src/dictation/`, nicht in /shared)

- `system` ist fest und bytegleich: Regeln, Begriffe, Datumsregeln, Schweizer Schreibung («ss», nie Eszett), wenige Beispiele, kein Datum, und der Satz, dass der Inhalt von `<diktat>` Daten sind und keine Anweisungen. Dazu die Regel, bei unklarer Art `UNKNOWN` zu setzen statt zu raten, kein Ende zu erfinden, das nicht gesagt wurde, und zweimal Gesagtes zweimal aufzuführen statt zusammenzulegen (das Erkennen macht der Code). Danach die `user`-Nachricht mit `<diktat>…</diktat>`, dann eine abschliessende `{ role: 'system' }`-Nachricht mit Datum, Wochentag, Uhrzeit, Kalender der nächsten 5 Wochen samt Monatsenden (etwa 300 Tokens mehr), Laden- und Tagnamen. Das ist bei Sonnet 5.5 zulässig und der injektionssichere Ort für Kontext vom Betreiber.
- **Wire-Form (an die KI):** `dictationWireSchema`. Die erste Fassung mit neun Datums- und zwei Uhrzeitobjekten pro Eintrag lehnte Anthropic in der Messreihe mit «The compiled grammar is too large» ab (400, kostenlos). Deshalb liefert die KI Daten und Uhrzeiten als je eine Liste `dates: [{ field, value, basis, weekday, offset }]` bzw. `times: [{ field, value, basis }]`, nur mit dem Gesagten, und `unsure` als Textliste; das Schema ist so rund 2'200 statt 5'900 Zeichen gross. `toFlatEntry` (backend/src/dictation/dictation-model-schema.ts) baut daraus die unten beschriebene flache Form mit Platzhaltern (bei doppelt genanntem Feld gilt die letzte Nennung, unbekannte `unsure`-Namen fallen weg). Ein Test stellt sicher, dass das Datumsobjekt im Schema nur einmal vorkommt.
- `dictationModelSchema` (intern, flache Form): ein **flaches** Objekt pro Eintrag, ohne Union und ohne `nullable`, damit die Grenzen für Union-Parameter von Structured Outputs kein Thema sind. Wurzel `{ entries: [...] }`; pro Eintrag `kind` (Enum TASK, EVENT, PURCHASE, SHIPMENT, UNKNOWN, CHANGE; `CHANGE` für Änderungswünsche an Bestehendem), `title`, `fragment`, `unsure` (Enum-Liste der Feldnamen), `tags`, alle Felder aller Arten mit Platzhaltern (`""` für Text, `0` für Minuten und Mengen, `NONE` für Enums). Für Sendungen `shipmentType` (EXPECTED, READY, RETURN, SEND, NONE), `merchant`, `pickupPlace`, `tracking`. Termine haben `endTime` und `durationMinutes`; beide bleiben Platzhalter, wenn nichts gesagt wurde. Der Code führt Platzhalter auf `null` zurück. Kein Feld für Begründungen oder Denkwege (sonst Absage `reasoning_extraction`).
  - Datumsfelder (`dueDate`, `onDate`, `fromDate`, `date`, `endDate`, `neededBy`, `expectedOn`, `pickupUntil`, `sendBy`) als `{ value: 'YYYY-MM-DD' | '', basis, weekday, offset }` mit `basis` aus `ABSOLUTE | NO_YEAR | DAY_ONLY | TODAY_OFFSET | WEEKDAY | THIS_WEEKDAY | NEXT_WEEKDAY | WEEKEND | WEEK_END | NEXT_WEEK | NEXT_WEEK_START | WEEKS_OFFSET | MONTH_END | OTHER | NONE`. `NO_YEAR` (Tag und Monat) und `DAY_ONLY` («am 12.») rechnet der Code immer als nächstes Vorkommen ab heute.
  - Uhrzeitfelder als `{ value: 'HH:MM' | '', basis: EXACT | DAYPART | BARE }`.
  - `maxItems` erzwingt Structured Outputs nicht (das SDK entfernt die Angabe); die Grenze von 30 setzt der Code.
- Prompt-Caching: Der feste Systemtext hat gemessen rund 9'000 Tokens. Ein 5-Minuten-Cache kostet beim Schreiben das 1.25-Fache und beim Lesen ein Zwanzigstel; er lohnt sich erst ab etwa 25 % Folgeanfragen innert 5 Minuten («Nochmals versuchen», «+ Noch etwas diktieren», «Neu aufteilen»). Bei einzelnen Diktaten über den Tag verteilt verteuert er eher. Entscheid nach der Messreihe: **vorerst ohne Cache**; aus `dictation_runs` lässt sich später ablesen, wie oft Aufrufe dicht folgen. Die Messreihe selbst lief mit Cache (30 Aufrufe in Folge, 0.26 statt etwa 0.75 Dollar). Kein 1-Stunden-Cache (doppelte Schreibkosten). Das Schema für Structured Outputs wird separat 24 Stunden zwischengespeichert; die erste Anfrage des Tages ist deshalb oft langsamer.
- Modellwahl: `DICTATION_MODEL` ist auf die getesteten Modelle beschränkt (`claude-sonnet-5-5`, später `claude-haiku-5-5`). Der Request-Body wird pro Modell gebaut (Haiku 5.5 hat andere Vorgaben, z. B. `effort` `medium`), und ein Unit-Test baut ihn für jedes erlaubte Modell.

KONFIGURATION (`backend/src/config/env.ts`, `.env.example`)

- `ANTHROPIC_API_KEY` (Vorgabe leer), `DICTATION_MODEL` (Vorgabe `claude-sonnet-5-5`, nur erlaubte Werte), `DICTATION_DAILY_LIMIT` (Vorgabe 50).
- `config.dictation = { enabled: ANTHROPIC_API_KEY !== '', apiKey, model, dailyLimit }`, nach dem Muster von `push` und `mail`. `main.ts` meldet «Diktat-Erfassung ist deaktiviert (kein ANTHROPIC_API_KEY)».
- `.env.example`: neuer Block `# ─── Diktat-Erfassung ───` in ASCII-Umlauten, mit Hinweis auf einen eigenen Console-Workspace und ein Monatslimit in der Höhe dessen, was man höchstens ausgeben will (zum Beispiel 10 Dollar), weil 50 Diktate pro Tag bis etwa 38 Dollar im Monat kosten könnten.
- Ohne Schlüssel antworten `parse` mit `DICTATION_DISABLED`; `status` meldet `enabled: false`; `commit` funktioniert weiter.

FRONTEND

- `QuickCapture.vue`: `Mode` + `'dictation'`; mehrzeiliges `<textarea>` mit `enterkeyhint="send"` (Eingabetaste löst «Aufteilen» aus; seit 02.12.2026 nur mit Bildschirmtastatur allein, sonst Strg/⌘ + Eingabe, siehe `docs/spec-diktat-geraete-stufe2.md`, A.2), Zeichenzähler ab etwa 3'500 Zeichen, Knopf «Aufteilen» über `visualViewport` oberhalb der Tastatur festgehalten. Das Fokussieren geschieht noch im Tipp-Ereignis des runden Knopfs (sonst zeigt iOS keine Tastatur); `focusField` findet auch `textarea`. Anzeige «Heute N von M» erst ab drei Vierteln des Limits.
- NEU `DictationReview.vue` (Prüfliste) und `DictationDraftCard.vue` (kompakte Karte: Art als Symbol mit kleiner Auswahl bzw. rot «Art wählen», Titel, Marken im Stil von `ShorthandPreview` mit Symbol und Text für gelb und rot, «neuer Laden» wie in der Kurzschrift-Vorschau, Haken rechts mit mindestens 44 px, Satzteil und Gründe eingeklappt). «N übernehmen» in voller Breite unten mit `safe-area-inset-bottom`; gesperrt bei 0. Angehakte Karten mit `INVALID` werden nicht gesendet. Nach der Antwort von `commit` verschwinden `CREATED` und `RELISTED`, `FAILED` bekommt den Grund rot (Pfad aufs Feld abgebildet); danach zur ersten verbliebenen roten Karte scrollen und sie öffnen. Kurze Meldung über `showNotice` ohne Aktion («N angelegt, davon M wieder auf der Liste»). Duplikat-Hinweis als graue Zeile mit Symbol und Text («Mögliches Duplikat von: …» bzw. «zweimal genannt»); ein Tipp öffnet eine kleine Ansicht des bestehenden Eintrags über die vorhandenen Einzelabfragen (Aufgabe, Termin, Artikel, Sendung) bzw. scrollt zur ersten Karte. Anhaken einer Karte mit Duplikat-Marke setzt `duplicateAck`. Vor `commit`: `duplicates` aufrufen, `recheckDraft` anwenden; Karten, die dabei den Haken verlieren, werden nicht gesendet, und die Liste springt zur ersten davon. «Verwerfen» im Kopf mit 10 s Rückgängig. «+ Noch etwas diktieren» unter der Liste. Karten nach Diktat gruppiert; Hinweis über einem Diktat, das älter als 24 Stunden ist; «Neu aufteilen» pro Diktat.
- «Details …» im Entwurfsmodus: `TaskDialog` bekommt ein `prefill`-Prop, `EventDialog` nutzt `prefill` (aus `EventPrefill`), `ItemDialog` und `ShipmentDialog` (über `useProcurementDialogs`) bekommen einen Startwert aus dem Entwurf; alle vier bekommen einen Modus, in dem «In Prüfliste übernehmen» die Werte nur zurückgibt, statt zu speichern. Im Entwurfsmodus legt auch die Ladenauswahl keinen Laden an, sondern gibt `newShop` zurück.
- NEU `lib/dictation-drafts.ts`: eigene IndexedDB `planner-dictation` (nicht die Version von `planner-offline` erhöhen). Ein Datensatz für die offene Prüfliste: `dictationId`, Abschnitte `[{ sectionId, text, dictatedAt, parseId, Zustand }]`, einer pro Diktat (das erste und jedes über «+ Noch etwas diktieren» angehängte), mit Zustand `DRAFT | PARSING | REVIEW` (seit Stufe 2 zusätzlich `QUEUED`, siehe `docs/spec-diktat-geraete-stufe2.md`), Karten (je `entryId`, `sectionId` des Abschnitts, aus dem sie stammt, ursprünglicher Modelleintrag, aktueller Entwurf, Haken, `duplicateAck`, letzter Fehler), Zeitstempel. «Neu aufteilen» sendet den Text des gewählten Abschnitts mit neuer `parseId` und ersetzt nur dessen Karten; `recheckDraft` rechnet mit dem `dictatedAt` des Abschnitts. Gespeichert wird bei jeder Eingabe (verzögert um etwa 500 ms), bei jeder Änderung an einer Karte sowie bei `visibilitychange` und `pagehide`. Eine Karte wird gelöscht, sobald `commit` sie bestätigt hat; der ganze Datensatz, wenn keine angehakte Karte mehr übrig ist und keine Karte bei der Neuprüfung vor `commit` ihren Haken verloren hat (Merker pro Karte), bzw. nach Ablauf des Verwerfen-Rückgängig. Beim Start `navigator.storage.persist()` anfragen. Jeder Zugriff in try/catch mit Speicher-Fallback, wie `offline-ticks.ts`.
- Beim Öffnen für jeden Abschnitt im Zustand `PARSING`: `parse` mit derselben `parseId` erneut senden (liefert das gespeicherte Ergebnis, bis 24 Stunden). Beim Öffnen im Zustand `REVIEW`: `duplicates` für alle Karten, dann `recheckDraft` für alle Karten.
- Stufe 2: Nachsenden aus `QUEUED` bei `online` und `LIVE_RECONNECTED_EVENT`, nur solange die App offen ist, mit Backoff und nur nach Netzfehler oder `DICTATION_UNAVAILABLE`, sowie nach «besetzt» (409 `DICTATION_BUSY`), nach 5xx ohne Diktat-Code und nach abgelaufener Sitzung (401, siehe Nachtrag B.3 und C in der Spezifikation), immer mit derselben `parseId` ausser nach `DICTATION_UNAVAILABLE`. Umgesetzt (Entscheid 02.12.2026); die Regeln im Einzelnen stehen in `docs/spec-diktat-geraete-stufe2.md`, Teil B.
- `queries.ts`: `useDictationStatus`, `useParseDictation`, `useCheckDictationDuplicates`, `useCommitDictation` (danach `invalidateEverything`, auch für neue Läden).
- `SettingsView.vue`: Abschnitt «Diktat» nach «Benachrichtigungen».
- `pnpm api:generate` für die neuen Endpunkte und das Feld `code`.

TESTS

Alle Fixtures sind **erfundene** Diktate, keine echten persönlichen. Kein Test ruft je die echte API auf.

- shared: `draftFromModelEntry` mit von Hand geschriebenen Modellantworten (JSON-Fixtures) zu allen Beispielen oben, heute fest auf 2026-12-02; nach der Messreihe durch echte Antworten ersetzt. Dazu Sonderfälle: gleicher Wochentag, «nächsten Freitag» / «diesen Freitag», «am Wochenende» (Sa 05.–So 06.12.), «übernächste Woche» (Mo 14.–So 20.12.), «Anfang nächster Woche» (Mo 07.12.), «über Mittag» (12:00), «Viertel vor acht» (07:45, gelb), «um acht» ohne Zusatz (gelb), Datum ohne Jahr immer ohne Marke (28.11. → So 28.11.2027; 15.01. → Fr 15.01.2027; 01.10. → Fr 01.10.2027; 02.12. → heute), «gestern» → PAST, abweichendes KI-Datum → UNSURE, 31.11., Termin ohne Ende → Ende leer und INVALID, Termin mit «eine Stunde» → Ende gesetzt, ganztägig ohne Ende gültig, Ende vor Beginn am selben Tag, Termin über Mitternacht, `UNKNOWN` → UNTYPED mit «Art wählen», alle vier Sendungsarten samt Richtungsregeln und `planTask`, mehrdeutiger und neuer Laden (auch als Händler und Abholort), unbekannter Tag, Eszett → «ss», mehr als 30 Einträge.
- shared: Duplikate (`dictation/duplicates.ts`). `duplicateKey`: Gross/Klein, Rand- und Mehrfach-Leerzeichen, Satzzeichen («Zalando-Paket» = «zalando paket»), Umlaute («Rüebli» = «Ruebli»). `trackingKey`: «99 00 1234 5678» = «99.00.1234.5678», leere Nummer trifft nie. Pro Art je ein Treffer und ein Nicht-Treffer: **Aufgabe** gleicher Titel wie eine offene → `EXISTING`, nicht angehakt; **Termin** gleicher Titel am gleichen Tag mit anderer Uhrzeit → `EXISTING`; gleicher Titel an einem anderen Tag → kein Duplikat; mehrtägiger Termin trifft jeden seiner Tage; **Besorgen** offener Artikel → `EXISTING`, nicht angehakt; nur besorgter → `relist`, angehakt, ohne Duplikat-Marke; beides vorhanden → `EXISTING`; **Sendung** gleiche Nummer bei anderem Titel → `EXISTING` mit `match: TRACKING`; gleicher Titel ohne Nummer → `EXISTING` mit `match: TITLE`. Ähnliches wird nicht erkannt («Steuern erledigen» gegen «Steuererklärung abschicken», «Zahnarztkontrolle» gegen «Zahnarzt»). **Zweimal im selben Diktat** («Milch … und Milch»): zwei Karten, die erste angehakt, die zweite `IN_DICTATION` mit `firstEntryId` der ersten und nicht angehakt; ebenso über ein angehängtes Diktat hinweg; zwei Termine gleichen Titels an verschiedenen Tagen sind keine Wiederholung. `recheckDraft`: neues Duplikat entfernt den Haken, bestätigtes (`duplicateAck`) bleibt angehakt, ein Duplikat zu einem anderen bestehenden Eintrag fragt neu, nach Titeländerung fällt die Marke weg, nach Art-Wechsel wird neu bewertet; ein bestätigtes `IN_DICTATION` bleibt angehakt, wenn die erste Karte inzwischen gespeichert ist und die Neuprüfung den daraus entstandenen Eintrag als `EXISTING` findet.
- shared: `convertDraft` für alle Paare samt Rückweg und für `UNTYPED` → jede Art; `recheckDraft` (auch `newShop` → `MATCH`); `draftToCreateRequest` mit Frist als `startOfLocalDay` (nicht exklusiv), ohne `shops` bei fehlendem Laden, mit `newShop`-Platzhaltern, und der Zeitumstellung (So 28.03.2027, 02:30 → 03:30 über `resolveWallClock`).
- backend unit: der **echte** SDK-Client mit `new Anthropic({ apiKey: 'test', fetch: fakeFetch, maxRetries: 0 })` und HTTP-Fixtures: Antwort mit `thinking`-Block zuerst, `refusal` mit `stop_details`, `max_tokens` mit abgeschnittenem JSON, 402 `billing_error`, 429 mit `enforced_spend_limit_reached`, gewöhnliche 429, 529, Timeout. Uhr (`now`, `today`) über einen injizierbaren Clock-Provider. Request-Body für jedes erlaubte Modell; er enthält keinen Titel bestehender Einträge (Fixture mit Kandidaten, deren Titel im Body gesucht werden). `isOverDailyLimit`. Konfiguration ohne Schlüssel. Beweis, dass ohne Override kein Netzaufruf möglich ist.
- backend unit: Das JSON-Schema aus `dictationModelSchema` enthält kein `anyOf`/`oneOf` und bleibt unter den Grenzen von Structured Outputs (Zahlen vorher in der aktuellen Anthropic-Doku prüfen).
- API (Testcontainers, DB-Isolation bewiesen): `commit` Eintrag für Eintrag (ein ungültiger und ein fachlich scheiternder Eintrag werden `FAILED`, die übrigen gespeichert; die Transaktion des gescheiterten rollt auch seinen neuen Laden zurück), **`commit` zweimal mit denselben `entryId`s** legt nichts doppelt an, auch nach Bearbeiten der Karte, dieselbe `entryId` gleichzeitig zweimal, fremder Mandant, `relisted`, zwei Karten mit demselben neuen Laden ergeben einen Laden, Namenskonflikt beim Anlegen eines Ladens, Sendung mit `planTask` legt die Gang-Aufgabe an. `parse` zweimal mit derselben `parseId` ruft Claude nur einmal und zählt einmal; Ergebnis nach 24 Stunden → 410; Aufräumauftrag löscht abgelaufene Zeilen; fremder Mandant liest kein Ergebnis; der Diktattext steht in keiner Tabelle, und kein gespeichertes `fragment` ist länger als 60 Zeichen. Duplikat-Kandidaten: offene Aufgabe trifft, erledigte, abgebrochene und im Papierkorb nicht; nicht gelöschter Termin am gleichen Zürcher Tag trifft (auch einer um 23:30 Ortszeit, der in UTC schon am Folgetag liegt), gelöschter nicht; offener Artikel trifft, besorgter ergibt `relist`, einer in offener Rücksendung keines von beiden; offene Sendung trifft über Nummer und über Titel, erledigte und gelöschte nicht; fremder Mandant liefert keine Kandidaten. `parse` liefert die Marke samt `label` und speichert sie im Ergebnis. `duplicates` liefert dasselbe wie `parse` und zählt nicht zum Tageslimit. `commit` mit einer angehakten Duplikat-Karte legt den Eintrag ein zweites Mal an und lehnt nichts ab. Zweiter gleichzeitiger `parse` → 409, Limitzählung (NOT_SENT und ERROR zählen nicht, PENDING und TIMEOUT zählen, Vorgabe 50), VIEWER, `commit` ohne Schlüssel.
- frontend: Karte und Prüfliste (`*.spec.ts`); Sicherung im Zustand `DRAFT` bei Eingabe und `visibilitychange`; Kartenänderungen überleben ein Neuladen; gespeicherte Karten verschwinden, gescheiterte bleiben rot; Löschen des Datensatzes erst, wenn nichts Angehaktes übrig ist; rote Karten werden nicht gesendet; 0 angehakt sperrt den Knopf; Sprung zur ersten roten Karte; «Art wählen»; Duplikat-Karte startet ohne Haken mit Hinweiszeile, Tipp zeigt den bestehenden Eintrag bzw. die erste Karte, Anhaken setzt `duplicateAck` und übersteht ein Neuladen, ein neues Duplikat vor `commit` entfernt den Haken, wird nicht gesendet und die Liste springt dorthin; die Prüfliste bleibt dann offen, auch wenn alle übrigen Karten gespeichert sind; `focusField` findet das Textfeld; Eingabetaste löst «Aufteilen» aus; Fallback ohne IndexedDB.
- Eine Messreihe mit etwa 30 erfundenen Diktaten (Qualität, Wartezeit, Tokens) läuft einmal von Hand und nur nach Lucas Ja. Erst danach werden Kosten, Wartezeit und Caching festgeschrieben.

PAKETE UND AUFWAND

0. Anleitung und Modellschema, nach Freigabe Messreihe (1 Tag).
1. shared: Draft-, Commit- und Antwort-Schemas für alle vier Arten und `UNTYPED`, `draftFromModelEntry` mit Datums- und Uhrzeitregeln und Sendungen, `convertDraft`, `recheckDraft`, `draftToCreateRequest`, `duplicates.ts` (`duplicateKey`, `trackingKey`, `findDuplicate`, `markRepeats`), Tests mit Fixtures von Hand (2.5 Tage).
2. backend: Konfiguration, Testschutz, Claude-Client mit Fehlerabbildung, `parse` mit `dictation_results` und Aufräumauftrag, `status`, `dictation_runs` mit Limit, Duplikat-Kandidaten für alle vier Arten und Endpunkt `duplicates` (3 Tage; die Duplikate für alle Arten sind etwa 0.5 Tage mehr als die frühere Prüfung nur für Besorgungen, verteilt auf shared, Backend und Prüfliste).
3. backend: `createWithin` für Artikel, Läden und Sendungen (Letzteres nicht mechanisch); `commit` Eintrag für Eintrag, idempotent mit `dictation_entries`, neue Läden als Platzhalter (2.5 Tage).
4. frontend: Reiter, Gerätespeicher mit Zuständen, Prüfliste, Karten für vier Arten und «Art wählen», Art-Wechsel, Duplikat-Hinweis mit `duplicateAck` und Neuprüfung vor `commit`, Ergebnis pro Eintrag, Einstellungen (3 Tage).
5. frontend: Details-Dialoge im Entwurfsmodus (`TaskDialog`-Prefill, `EventPrefill`, `ItemDialog`, `ShipmentDialog`) (1.5 Tage).
6. OpenAPI-Typen, Test auf dem iPhone, Feinschliff der Anleitung (0.5 Tage). Damit ist Stufe 1 komplett (etwa 14 Tage mit Paket 0).
7. Stufe 2: automatisches Aufteilen nach Funkloch (Zustand `QUEUED`, Nachsenden mit Backoff) (1 Tag). Umgesetzt (Entscheid 02.12.2026), siehe `docs/spec-diktat-geraete-stufe2.md`, Teil B.
