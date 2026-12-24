# Spezifikation: Diktat mit Mikrofon (Deepgram)

> **Hinweis (14.12.2026):** Mit dem Mikrofon diktierte Änderungen an Bestehendem («die Physio auf
> Montag verschieben») laufen über dieselbe Prüfliste wie getippte (`docs/spec-diktat-aendern.md`).

Stand: 09.12.2026. Nachtrag zu `docs/spec-diktat.md` (Stufe 1) und
`docs/spec-diktat-geraete-stufe2.md` (alle Geräte, Stufe 2). Ersetzt den Probelauf
`docs/sprachprobe.md` (die Datei entfällt, ihr Inhalt steht hier und in `docs/betrieb.md`).

Kurz: Im Diktat-Feld gibt es einen Mikrofon-Knopf. Tippen startet die Aufnahme, nochmals tippen
stoppt sie. Der Text läuft live ins Feld (laufende Teile grau, endgültige normal) und ist danach
normal bearbeitbar. «Aufteilen» drückt man weiter selbst. Die Spracherkennung macht Deepgram
(`nova-3`, Deutsch), direkt vom Gerät aus; der Server gibt nur kurzlebige Token aus und zählt die
Minuten. Die Diktierfunktion des Geräts bleibt daneben unverändert nutzbar.

---

## 0. Entscheid

**Luca, 09.12.2026 (wörtlich):**

> «Das Problem ist, dass ich es nicht einheitlich testen kann. Die Sprachprobe mit dgrep sieht gut
> aus. Allerdings habe ich auf meinem iPhone die Diktierfunktion in der Tastatur deaktiviert, da
> diese nervig ist. Und mit Windows kann ich nicht diktieren, da mein System auf Deutsch-Schweiz
> eingestellt ist und dort ist die Diktierfunktion nicht verfügbar. Ich müsste also mein komplettes
> System auf Deutsch-Deutsch umstellen. Oder Deutsch-Deutschland. Ich würde darum mit dgrep alles
> umsetzen. Und die Leute, die es möchten oder haben, können immer noch die integrierte
> Diktierfunktion des Betriebssystems verwenden.»

(«dgrep» = Deepgram.)

Daraus, so dem Nutzer angekündigt (Hauptsitzung):

1. Mikrofon-Knopf im Diktat-Feld, im Blatt (Telefon) und im Diktat-Dialog (breites Layout).
   Tippen startet, nochmals tippen stoppt. Live-Text im Feld, danach bearbeitbar. Keine
   automatische Aufteilung.
2. Läden- und Tag-Namen des Mandanten gehen als Stichwörter (`keyterm`) an Deepgram (Abschnitt 5).
3. Kostenbremse: höchstens 5 Minuten pro Aufnahme, höchstens 60 Minuten pro Tag für die ganze
   Installation (Zürcher Tag), beides per Umgebungsvariable (Abschnitt 4).
4. Ohne Empfang ist der Mikrofon-Knopf gesperrt, mit Hinweis. Tippen, Diktat des Geräts und die
   Warteschlange (Stufe 2) bleiben unverändert.
5. Datenschutz: `mip_opt_out=true` immer; kein Ton gespeichert, keine Transkripte im Server-Log.
6. Die Probe-Seite «Sprachprobe» entfällt; ihre Technik wandert ins Diktat (Abschnitt 7).
7. Ohne `DEEPGRAM_API_KEY` gibt es keinen Mikrofon-Knopf; das Diktat funktioniert wie bisher.

---

## 1. Belege (Deepgram-Doku, gelesen am 09.12.2026)

| Thema                   | Beleg                                                                                                                                       | Kernaussage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stichwörter             | https://developers.deepgram.com/docs/keyterm                                                                                                | Keyterm Prompting gibt es für Nova-3 «monolingual and multilingual» und Flux. Grenze: höchstens **500 Token** über alle Stichwörter je Anfrage; empfohlen sind die wichtigsten **20 bis 50** Begriffe. Übergabe als wiederholter Parameter `keyterm=A&keyterm=B`, Leerzeichen als `%20`/`+`. Kommas, Strichpunkte, Zeilenumbrüche oder Gewichte (`term:0.15`) werden **still** als ein einziger wörtlicher Begriff genommen. Eigennamen gross schreiben, keine allgemeinen Wörter. Stichwörter erscheinen in den Nutzungsprotokollen bei Deepgram (dort `redact_usage=true` als Option erwähnt). Bei Überschreitung: Fehler «Keyterm limit exceeded». |
| Sprachen                | https://developers.deepgram.com/docs/models-languages-overview                                                                              | Nova-3 monolingual: Deutsch `de`, `de-DE`, `de-AT`, `de-CH`. Keine Spalte zu Keyterm je Sprache.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Deutsch                 | https://developers.deepgram.com/changelog/2025/8/15                                                                                         | Deutsch (`de`) als Nova-3-Monolingual-Modell seit 15.08.2025.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Deutsch (Schweiz)       | https://developers.deepgram.com/changelog/2025/11/24                                                                                        | `de-CH` seit 24.11.2025.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Keyterm mehrsprachig    | https://developers.deepgram.com/changelog/2025/12/10                                                                                        | Nur für `language=multi`: verlangt eine neuere Modellversion, sonst «Bad Request: The selected Nova-3 model does not support keyterm prompting». Für `de` (monolingual) nichts Eigenes.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Live-Parameter          | https://developers.deepgram.com/reference/speech-to-text/listen-streaming                                                                   | `keyterm` unterliegt der 500-Token-Grenze; `Metadata` trägt `duration` und `request_id`; Steuernachrichten `KeepAlive`, `Finalize`, `CloseStream`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Token                   | https://developers.deepgram.com/reference/auth/tokens/grant, https://developers.deepgram.com/guides/fundamentals/token-based-authentication | `POST /v1/auth/grant`, `ttl_seconds` (Vorgabe 30, höchstens 3600); der Token gilt nur für den Verbindungsaufbau.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| KeepAlive / CloseStream | https://developers.deepgram.com/docs/audio-keep-alive, https://developers.deepgram.com/docs/close-stream                                    | KeepAlive alle 3 bis 5 s, sonst Abbruch nach etwa 12 s ohne Daten; CloseStream verarbeitet den Rest, schickt Metadata, schliesst.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Training                | https://developers.deepgram.com/docs/the-deepgram-model-improvement-partnership-program                                                     | `mip_opt_out=true`: kein Training mit den Aufnahmen.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

**Live bestätigt (Hauptsitzung, 08.12.2026):** `POST /v1/auth/grant` mit `Authorization: Token
<Schlüssel>` und `{ "ttl_seconds": 60 }` liefert `access_token`; der Schlüssel braucht die Rolle
**Member** (sonst 403 «Insufficient permissions»). Browser-WebSocket
`wss://api.deepgram.com/v1/listen?model=nova-3&language=de&…&mip_opt_out=true` mit dem
Unterprotokoll `['bearer', <Token>]` öffnet, `Metadata` kommt, `CloseStream` schliesst mit 1000.

**Keyterm mit `language=de`: Befund.** Die Keyterm-Seite sagt ausdrücklich «monolingual and
multilingual … using the Nova-3 Models», und `de` ist ein Nova-3-Monolingual-Modell. Ein
ausdrückliches «Deutsch: ja» steht nirgends; die einzige dokumentierte Einschränkung betrifft
`multi`. **Entscheid:** Stichwörter mitschicken, aber mit Rückfall (5.4): Kommt die Verbindung
mit Stichwörtern nicht zustande, versucht das Gerät es sofort einmal ohne. Die Hauptsitzung
bestätigt live (Abschnitt 10, Punkt 1).

---

## 2. Bedienung

### 2.1 Wo der Knopf steht

- In **jedem bearbeitbaren Diktat-Feld** von `DictationCapture.vue`, also dem grossen Feld (Fenster
  und Seite, `docs/spec-erfassen.md`) und dem kompakten Feld «+ Noch etwas diktieren» in der Prüfliste. Es gibt
  höchstens einen Abschnitt im Zustand `DRAFT` (Stufe 2, B.1); genau in ihn schreibt die Aufnahme.
- **Nicht** bei wartenden (`QUEUED`) oder laufenden (`PARSING`) Texten: Die sind nur lesbar.
- Platz: in der unteren Knopfzeile, **links vor «Aufteilen»**, als quadratischer Knopf (44 × 44 px,
  `variant="outline"`, Symbol `Mic` aus `lucide-vue-next`). Grund: auf dem Telefon mit dem Daumen
  erreichbar, verdeckt keinen Text (ein Knopf im Feld läge über der letzten Zeile) und bleibt
  sichtbar, wenn das Blatt schrumpft. Im kompakten Feld ohne Abschnitt (noch leer) erscheint die
  Knopfzeile mit dem Mikrofon allein, damit man auch dort ohne Tippen anfangen kann.
- Ohne `DEEPGRAM_API_KEY` (`voice.enabled === false`) oder solange der Status nicht geladen ist:
  **kein Knopf**, alles wie heute.

### 2.2 Zustände des Knopfs

Reine Funktion `voiceButtonState(input)` in `lib/dictation-voice.ts` (testbar):

```ts
export type VoiceButtonState =
  | 'HIDDEN' // nicht eingerichtet, Status unbekannt, oder Feld nicht bearbeitbar
  | 'INSECURE' // kein sicherer Kontext (nur Entwicklung über LAN-IP): gesperrt + Hinweis
  | 'OFFLINE' // navigator.onLine === false: gesperrt + Hinweis
  | 'EXHAUSTED' // Tageskontingent aufgebraucht (Status): gesperrt + Hinweis
  | 'BUSY' // eine Aufnahme läuft in einem anderen Feld dieser Seite: gesperrt
  | 'IDLE' // bereit: «Aufnahme starten»
  | 'STARTING' // Mikrofon wird geöffnet bzw. Verbindung wird aufgebaut
  | 'LISTENING' // hört zu
  | 'FINISHING' // gestoppt, letzter Text kommt

export function voiceButtonState(input: {
  enabled: boolean | undefined
  editable: boolean
  secure: boolean
  online: boolean
  remainingSeconds: number | undefined
  phase: VoicePhase // aus useDictationVoice
  recordingHere: boolean // die laufende Aufnahme gehört zu diesem Feld
}): VoiceButtonState
```

Reihenfolge der Prüfung: `HIDDEN` → läuft hier eine Aufnahme (`STARTING`/`LISTENING`/`FINISHING`
haben Vorrang, auch wenn das Netz währenddessen wegfällt) → `BUSY` → `INSECURE` → `OFFLINE` →
`EXHAUSTED` (`remainingSeconds < VOICE_MIN_SECONDS`, 10 s) → `IDLE`.

| Zustand                                    | Aussehen                                                                                                    | `aria-label`               | Tippen                                                                                                         |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `IDLE`                                     | `Mic`                                                                                                       | «Aufnahme starten»         | startet                                                                                                        |
| `STARTING`                                 | kleiner Kreisel                                                                                             | «Aufnahme abbrechen»       | stoppt; vor dem Verbinden heisst das: keine Verbindung, keine Kosten                                           |
| `LISTENING`                                | `Square` in Rot, daneben Laufzeit «0:42» (`tabular-nums`), pulsierender Punkt (`motion-safe:animate-pulse`) | «Aufnahme stoppen»         | stoppt                                                                                                         |
| `FINISHING`                                | Kreisel                                                                                                     | «Letzter Text kommt …»     | nichts (`aria-disabled="true"`, bleibt fokussierbar, damit der Fokus in der Fokusfalle nicht auf `body` fällt) |
| `OFFLINE`, `INSECURE`, `EXHAUSTED`, `BUSY` | `Mic`, gedämpft                                                                                             | «Mikrofon nicht verfügbar» | nichts (`aria-disabled`), Hinweis steht darunter (`aria-describedby`)                                          |

Kein `aria-pressed` (Nachtrag aus dem Review): Das Label wechselt schon, beides zusammen liest
sich widersprüchlich («Aufnahme stoppen, gedrückt»). Ein Statustext für Bildschirmleser (immer
vorhandene `role="status"`-Region, nur bei Zustandswechsel, nicht bei jedem Wort): «Aufnahme
läuft», «Aufnahme beendet.» samt Grund (etwa «Nach 5 Minuten beendet …»); Hinweise während der
Aufnahme («Noch 30 Sekunden.») gehen über dieselbe Region.

### 2.3 Während der Aufnahme: Live-Anzeige statt Textfeld

- Das `<textarea>` bleibt im DOM, wird aber per `v-show` ausgeblendet. An seiner Stelle steht ein
  **`<div>` mit denselben Klassen und derselben Höhe** (`whitespace-pre-wrap`, `overflow-y-auto`),
  nicht fokussierbar. Inhalt: Text vor der Einfügestelle, die endgültigen Teile (normal), der
  Zwischentext (`text-muted-foreground`), Text nach der Einfügestelle. Wächst der Text, scrollt
  das `div` ans Ende der eingefügten Stelle.
- **Warum kein `readonly`-Textfeld:** Ein `<textarea>` kann nicht zwei Farben zeigen, und auf iOS
  zeigt ein fokussiertes `readonly`-Feld zwar keine Tastatur, aber die Leiste mit Pfeilen und
  «Fertig», und jedes Setzen von `value` verschiebt Cursor und Scroll. Ein `div` ist schlicht
  nicht fokussierbar: **Die Bildschirmtastatur geht während der Aufnahme nicht auf.**
- Beim Start: Hat das Feld den Fokus (Tastatur offen), wird es im Tipp **geblurrt**; die Tastatur
  geht zu und gibt Platz für den Text. Das Mikrofon-Tippen setzt **nie** den Fokus ins Feld.
- Während der Aufnahme sind **«Aufteilen»**, die Tastenkombination und «Entfernen» gesperrt;
  darunter steht klein «Erst die Aufnahme beenden, dann aufteilen.», solange die Aufnahme läuft
  (`STARTING`, `LISTENING`, `FINISHING`).
- **Gesichert wie getippter Text:** Jedes Endergebnis schreibt sofort über
  `dictation.setText(...)` in den Abschnitt (Gerätespeicher, wie jeder Tastendruck). Der
  Zwischentext wird nicht gespeichert. Wird der Tab mitten in der Aufnahme beendet, ist alles
  Endgültige da.
- Gibt es noch keinen Abschnitt (leeres Feld), entsteht er mit dem ersten Endergebnis
  (`setText(null, …)`), danach gilt `dictation.draftSection.value.sectionId`.

### 2.4 Nach dem Stopp

- Das `div` verschwindet, das `<textarea>` zeigt den ganzen Text und ist normal bearbeitbar.
- **Fokus:** Mit Maus oder Trackpad (`submitMode === 'MOD_ENTER'`) geht der Fokus ins Feld, der
  Cursor hinter den eingefügten Text; so kann man gleich korrigieren oder mit Strg/⌘ + Enter
  aufteilen. **Nur Touch** (`ENTER`): kein Fokus, damit nicht die Tastatur «Aufteilen» verdeckt;
  wer korrigieren will, tippt ins Feld.
- Keine automatische Aufteilung.

### 2.5 Wohin der neue Text kommt

**Entscheid:** An die **Cursor-Position, wenn das Feld beim Tippen auf das Mikrofon den Fokus
hatte**; sonst **ans Ende**. Eine Markierung wird ersetzt (wie beim Tippen und beim Diktat des
Geräts).

Begründung: Wer im Feld steht und den Cursor gesetzt hat, meint diese Stelle; das Diktat der
Geräte verhält sich genauso. Ohne Fokus ist die Stelle unsichtbar und je nach Browser zufällig
(Safari meldet für ein nie fokussiertes Feld `selectionStart = 0`); dann ist «weiterdiktieren am
Ende» das einzig Vorhersehbare. Die Fokus-Frage wird im `pointerdown` des Knopfs gestellt
(`document.activeElement === field`, dazu `selectionStart`/`selectionEnd`), also bevor der Tipp
den Fokus wegnimmt; ohne Zeigegerät (Tastatur: Tab auf den Knopf, Leertaste) hat das Feld den Fokus
schon verloren, es gilt das Ende. Das ist bewusst so: Wer mit Tab zum Knopf geht, hat das Feld
verlassen.

Nachtrag aus dem Review: Die gemerkte Stelle gilt nur, wenn das `click` innerhalb einer Sekunde
nach dem `pointerdown` kommt (ein abgebrochener Tipp liesse sonst eine alte Stelle stehen).
Grundlage für Stelle und Text ist der **Inhalt des Felds** beim Tipp, nicht der gespeicherte Text
des Abschnitts (`voiceTargetFor`): Eine Diktierfunktion des Geräts kann die letzten Wörter ohne
`input`-Ereignis eingesetzt haben. Steht Text im Feld, aber gibt es noch keinen Abschnitt, entsteht
er beim Start sofort mit diesem Text.

Reine Funktion in `lib/dictation-voice.ts`:

```ts
export interface InsertPoint {
  start: number
  end: number
}
/** Text vor/nach der Einfügestelle, Leerzeichen sauber. */
export function splitAt(text: string, at: InsertPoint | null): { before: string; after: string }
export function insertTranscript(
  before: string,
  added: string,
  after: string,
): { text: string; caret: number }
```

Regeln: `added` getrimmt. Zwischen `before` und `added` genau ein Leerzeichen, ausser `before` ist
leer oder endet auf Zeilenumbruch oder Leerraum. Zwischen `added` und `after` ein Leerzeichen,
ausser `after` ist leer oder beginnt mit Leerraum oder `.,;:!?)`. Leeres `added` gibt
`before + after` unverändert zurück. `caret` = Ende von `added` im Ergebnis. `joinText` aus der
Probe geht darin auf.

### 2.6 Schweizer Schreibweise

Deepgram schreibt mit `language=de` das scharfe s (U+00DF, gross U+1E9E). Der Planner schreibt
Schweizer Hochdeutsch. **Entscheid:** Jedes Ergebnis geht durch `toSwissSpelling(text)` (U+00DF →
«ss», U+1E9E → «SS»; im Code als Unicode-Escapes (`\u00DF`, `\u1E9E`) geschrieben, damit die Prüfung «scharfes s = 0»
die Quelle nicht anschlägt). Eindeutig und ohne Risiko. `language=de-CH` ist ein eigenes Modell
und ungetestet; es bleibt eine Frage für später (Abschnitt 10, Punkt 4).

### 2.7 Ende der Aufnahme von selbst

| Anlass                                                                        | Verhalten                                                                                          | Meldung (unter dem Feld)                                                                                                                                       |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 30 s vor der erlaubten Dauer                                                  | weiter                                                                                             | «Noch 30 Sekunden.» (`text-xs`, kein `alert`)                                                                                                                  |
| erlaubte Dauer erreicht (Ton gezählt, 4.3)                                    | sauber stoppen wie beim Tippen (Worklet-Rest, `CloseStream`, letzte Endergebnisse)                 | «Nach 5 Minuten beendet. Der Text ist erhalten; für mehr nochmals auf das Mikrofon tippen.» (Minuten aus `maxSeconds`)                                         |
| erlaubte Dauer war vom Tageskontingent gekürzt                                | wie oben                                                                                           | «Das Mikrofon ist für heute aufgebraucht. Der Text ist erhalten. Tippen oder die Diktierfunktion des Geräts gehen weiterhin.»                                  |
| Bildschirm gesperrt, App/Tab gewechselt, Anruf, Mikrofon weg                  | sofort beenden, ohne Warten                                                                        | wie in der Probe: «Aufnahme unterbrochen (Bildschirm gesperrt, App gewechselt, Anruf oder ein anderes Programm am Mikrofon). Der bisherige Text ist erhalten.» |
| Verbindung bricht ab                                                          | beenden                                                                                            | Meldungen aus `closeMessage` (Probe), «Deepgram» ersetzt durch «die Spracherkennung»                                                                           |
| Blatt bzw. Dialog wird geschlossen (Escape, Daneben-Tippen, Schliessen-Knopf) | sauber stoppen; der Text landet trotzdem im Abschnitt, weil die Aufnahme nicht am Feld hängt (6.2) | keine                                                                                                                                                          |
| Abschnitt wird verworfen oder abgemeldet                                      | sofort beenden, Text verwerfen                                                                     | keine                                                                                                                                                          |

Meldungen der Aufnahme stehen **nicht** in `section.lastError` (das gehört dem Aufteilen), sondern
im Zustand der Aufnahme (`voice.notice`), sichtbar unter dem Feld, das die Aufnahme gemacht hat,
bis zur nächsten Aufnahme oder dem nächsten Tastendruck. Wird der Abschnitt aufgeteilt oder
verworfen, verschwindet sein Hinweis mit ihm; unter einem leeren Feld steht nur ein Hinweis einer
Aufnahme, die nie einen Abschnitt hatte (etwa Mikrofon verweigert). Ein gesperrter Knopf zeigt
seinen Grund immer, auch neben einem alten Hinweis. Fehler mit `role="alert"`; Hinweise (Dauer
erreicht) über die Live-Region aus 2.2. Ein Unterbruch geht einem gleichzeitigen Fehler vor
(nach Sperre folgen oft Zeitüberschreitung oder 1006). Codes wie «1006» oder «NET-0001» stehen
nur in der Konsole, nicht in der Meldung. Dauern unter einer Minute heissen «30 Sekunden».

### 2.8 Fehlertexte

| Fall                                                                      | Text                                                                                                                                                |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ohne Empfang (Knopf gesperrt)                                             | «Ohne Empfang geht das Mikrofon nicht. Tippen oder die Diktierfunktion des Geräts gehen weiterhin.»                                                 |
| Kein sicherer Kontext                                                     | «Das Mikrofon geht nur über HTTPS oder auf localhost. Bitte die Seite über eine sichere Adresse öffnen.» (wie Probe)                                |
| Kontingent aufgebraucht (Knopf gesperrt oder 429 beim Start)              | «Das Mikrofon ist für heute aufgebraucht (60 Minuten). Tippen oder die Diktierfunktion des Geräts gehen weiterhin.» (Minuten aus der Konfiguration) |
| Kontingent fast aufgebraucht (beim Start, `maxSeconds` < Grenze)          | «Heute noch höchstens 2 Minuten.» bzw. «… 45 Sekunden.» (Hinweis, Aufnahme läuft)                                                                   |
| Andere Aufnahme läuft                                                     | «Es läuft schon eine Aufnahme.»                                                                                                                     |
| Mikrofon verweigert / fehlt / belegt                                      | `microphoneErrorMessage` der Probe, unverändert                                                                                                     |
| Tonverarbeitung scheitert                                                 | «Die Tonverarbeitung liess sich nicht starten. Bitte nochmals auf das Mikrofon tippen; hilft das nicht, die Seite neu laden.»                       |
| Server nicht erreichbar                                                   | «Der Server ist nicht erreichbar (kein Netz?). Das Mikrofon geht gerade nicht.»                                                                     |
| 503 `DICTATION_VOICE_DISABLED`                                            | «Das Mikrofon ist auf dem Server nicht eingerichtet.»                                                                                               |
| 502 `DICTATION_VOICE_UPSTREAM`                                            | Meldungen der Probe (`UPSTREAM_MESSAGES`), «Deepgram» bleibt dort stehen (hilft beim Einrichten)                                                    |
| 429 `DICTATION_VOICE_RATE_LIMIT`                                          | «Zu viele Versuche. Bitte eine Minute warten.»                                                                                                      |
| Verbindung kommt nicht zustande (auch nach dem Rückfall ohne Stichwörter) | «Die Verbindung zur Spracherkennung kam nicht zustande (kein Netz oder blockiert). Bitte nochmals versuchen.»                                       |

### 2.9 Hinweise neben dem Feld

- `DICTATION_PLATFORM_HINTS` (leeres grosses Feld) bekommt eine zweite Fassung für «Knopf
  bereit» (`IDLE`): «Tippe auf das Mikrofon und sprich alles in einem Zug.» (Windows und Mac:
  «Klicke …») und danach kurz der Weg des Geräts (`DICTATION_PLATFORM_SHORT_HINTS`, etwa «Oder:
  die Diktierfunktion der Tastatur.», «Oder: Windows-Taste + H.»). Nicht eingerichtet oder
  gesperrt: der bisherige ausführliche Hinweis allein (der Grund der Sperre steht darunter).
- Stand des Tageskontingents: wie beim Diktat-Tageslimit nur, wenn mehr als die Hälfte verbraucht
  ist: «Mikrofon heute: 34 von 60 Minuten» (`showVoiceUsage(status)`), in der Zeile von «Heute x
  von y Diktaten».

---

## 3. Datenfluss

```
Tippen auf Mikrofon (Geste)
 ├─ AudioContext anlegen + resume()             (synchron im Tipp, iOS)
 ├─ getUserMedia → AudioWorklet (Rückfall ScriptProcessor) → 16 kHz linear16, Puffer (≤ 30 s)
 ├─ POST /api/v1/capture/dictation/voice/token
 │     Server: angemeldet, Herkunft, Schreibrecht, Bremse 30/min/Person,
 │             Tageskontingent unter Riegel prüfen + Sitzung reservieren,
 │             Deepgram /v1/auth/grant (ttl 60 s), Läden/Tags → Stichwörter
 │     ← { accessToken, expiresIn, sessionId, maxSeconds, keyterms[] }
 ├─ WebSocket wss://api.deepgram.com/v1/listen?…&keyterm=…&mip_opt_out=true, ['bearer', token]
 │     (scheitert der Aufbau mit Stichwörtern: einmal ohne, gleicher Token)
 ├─ Puffer nachschicken, dann laufend PCM; KeepAlive bei Pausen (4 s)
 ├─ Results → toSwissSpelling → Endgültiges per setText in den Abschnitt, Zwischentext nur Anzeige
 ├─ Stopp (Tipp, Grenze, Unterbruch): Worklet-Rest, Mikrofon aus, CloseStream → Rest + Metadata → 1000
 └─ POST /api/v1/capture/dictation/voice/usage { sessionId, seconds }   (Metadata.duration, sonst gezählte Samples)
```

Ton und Text gehen **direkt vom Gerät zu Deepgram**, nie über den Server. Der Server sieht nur:
wer wann einen Token wollte, wie viele Sekunden gemeldet wurden.

**Parameter der Verbindung** (`LISTEN_PARAMS`, wie Probe, live bewährt): `model=nova-3`,
`language=de`, `interim_results=true`, `smart_format=true`, `punctuate=true`,
`encoding=linear16`, `sample_rate=16000` (oder tiefer, wenn das Gerät weniger liefert),
`channels=1`, `mip_opt_out=true`, dazu `keyterm` je Stichwort. `buildListenUrl` erlaubt nur noch
`sample_rate` zu überschreiben; `mip_opt_out` lässt sich nicht abschalten (Test).

---

## 4. Zählung und Grenzen

### 4.1 Konfiguration

| Variable                        | Vorgabe | Bereich   | Bedeutung                                                                                                                   |
| ------------------------------- | ------- | --------- | --------------------------------------------------------------------------------------------------------------------------- |
| `DEEPGRAM_API_KEY`              | leer    | –         | leer = kein Mikrofon-Knopf. Schlüssel mit Rolle **Member** (sonst 403 bei `/v1/auth/grant`).                                |
| `DICTATION_VOICE_MAX_SECONDS`   | `300`   | 30 … 3600 | höchstens so lange eine Aufnahme                                                                                            |
| `DICTATION_VOICE_DAILY_MINUTES` | `60`    | 0 … 1440  | höchstens so viele Minuten pro Zürcher Tag, ganze Installation; `0` sperrt das Mikrofon (Knopf sichtbar, gesperrt, Hinweis) |

`AppConfig.speechProbe` wird zu `AppConfig.dictation.voice: { enabled, apiKey, maxSeconds,
dailySeconds }` (`dailySeconds = DICTATION_VOICE_DAILY_MINUTES * 60`). Konstanten in
`@planner/shared` (`contracts/dictation-voice.ts`): `DICTATION_VOICE_DEFAULT_MAX_SECONDS = 300`,
`DICTATION_VOICE_DEFAULT_DAILY_MINUTES = 60`, `VOICE_MIN_SECONDS = 10`.

### 4.2 Gewählter Weg: Reservieren und Korrigieren

**Entscheid:** Jede Token-Ausgabe **reserviert** die erlaubte Dauer dieser Aufnahme; nach dem Ende
**meldet** das Gerät die tatsächliche Tondauer, und die Meldung **ersetzt** die Reservierung.
Gezählt wird `SUM(COALESCE(reported_seconds, reserved_seconds))` über die Sitzungen des Zürcher
Tages.

Begründung:

- Das Hauptrisiko sind **vergessene und abgebrochene Sitzungen** (Tab zu, Telefon gesperrt,
  Absturz, kein Netz nach dem Stopp). Eine reine Meldung im Nachhinein würde sie gar nicht zählen;
  die Reservierung zählt sie mit der vollen Dauer. Das ist **auf der sicheren Seite**: Deepgram
  kann höchstens so viel abrechnen, wie das Gerät streamt, und das Gerät stoppt spätestens bei
  `maxSeconds` (4.3). Fehlt die Meldung, ist das Kontingent schlimmstenfalls zu früh voll, nie zu
  spät.
- Ein Zähler «Sitzungen × 5 Minuten» ohne Korrektur wäre ebenso sicher, aber nach 12 kurzen
  Aufnahmen wäre der Tag vorbei. Die Korrektur macht die Zählung genau, sobald sie ankommt.
- Missbrauch durch eigene Nutzer (gefälschte kleine Meldungen, Gerät, das über `maxSeconds`
  hinaus streamt) ist laut Vorgabe kein Hauptrisiko. Die Bremse von 30 Token pro Person und
  Minute bleibt trotzdem.
- Die Tagesgrenze wird **vor** der Token-Ausgabe geprüft. Läuft eine Aufnahme über
  Mitternacht, zählt sie zum Tag ihres Beginns (wie `dictation_runs`).

**Erlaubte Dauer einer Aufnahme:** `maxSeconds = min(config.maxSeconds, dailySeconds − usedToday)`.
Ist der Rest kleiner als `VOICE_MIN_SECONDS` (10 s), gibt es keinen Token (429
`DICTATION_VOICE_DAILY_LIMIT`). Prüfen, Reservieren und Einfügen geschehen in **einer kurzen
Transaktion unter einem Riegel** (`SELECT pg_advisory_xact_lock(hashtext('dictation_voice'))`, wie
`PARSE_LOCK_SQL` beim Diktat), damit zwei gleichzeitige Starts das Kontingent nicht doppelt
vergeben. Der Aufruf bei Deepgram geschieht **nach** der Transaktion; scheitert er, wird die
Reservierung sofort auf 0 gemeldet (`reported_seconds = 0`), damit ein Ausfall bei Deepgram kein
Kontingent frisst.

**Meldung:** `seconds = ceil(Metadata.duration)` oder, falls keine `Metadata` kam,
`ceil(gesendete Samples / Rate)`; nie verbunden → `0`. Der Server nimmt die erste Meldung je
Sitzung (`UPDATE … WHERE reported_seconds IS NULL`), begrenzt auf `0 … reserved_seconds + 30`
(Deepgram zählt den vor dem Verbinden gepufferten Ton und das Abschliessen mit; 30 s Spielraum,
mehr nie). Spätere Meldungen ändern nichts (idempotent, Antwort trotzdem 204). Unbekannte oder
fremde Sitzung (anderer Benutzer): 404 `DICTATION_VOICE_SESSION_UNKNOWN`. Älter als 24 Stunden:
wird ignoriert (204), die Reservierung bleibt.

Das Gerät meldet in `finish()` einmal, ohne Wiederholung; ein Fehler wird verschluckt (die
Reservierung bleibt, also sicher). Beim Verlassen der Seite (`pagehide`) mit `keepalive: true`,
damit die Meldung den Abbau der Seite überlebt (der eigene `fetch` mit `credentials: 'include'`
und dem Herkunfts-Header, wie `api/client.ts` es macht; nur falls `openapi-fetch` `keepalive` nicht
durchreicht).

### 4.3 Grenze pro Aufnahme auf dem Gerät

Das Gerät zählt **den erfassten Ton** (Samples in der Senderate, gepuffert und gesendet), nicht
die Uhr: Das ist, was Deepgram abrechnet, und es stimmt auch, wenn der Verbindungsaufbau dauert.
Bei `capturedSeconds >= maxSeconds` (aus der Token-Antwort) stoppt es wie beim Tippen auf
«Stopp». 30 s vorher der Hinweis (2.7). Die Anzeige «0:42» im Knopf ist dieselbe Zahl.
Zusätzlich (Nachtrag aus dem Review) zwei Wächter nach der Uhr im KeepAlive-Takt: Kommt 10 s
lang kein Ton aus dem Worklet, gilt die Aufnahme als unterbrochen; und spätestens
`maxSeconds + 30` s nach dem Öffnen der Verbindung ist Schluss, falls die Zählung je hängt.

### 4.4 Persistenz: eine kleine Tabelle

**Entscheid:** Tabelle `dictation_voice_sessions` mit Migration, keine Zählung im Speicher.

Begründung: Das Backend startet bei jedem Ausrollen (Portainer) und nach Abstürzen neu; ein
Zähler im Speicher fiele dabei auf 0 und hebelte die Tagesgrenze aus. Die Tabelle folgt dem
Muster von `dictation_runs` (gleiche Tagesberechnung `limitDayStart`, gleiche Uhr), ist winzig
(eine Zeile pro Aufnahme, kein Inhalt) und erlaubt einen Blick auf die Kosten. Kein Aufräumen
nötig: auch `dictation_runs` wird nicht aufgeräumt, und selbst 100 Aufnahmen am Tag sind
36 500 Zeilen im Jahr.

Migration `backend/src/database/migrations/1788600000000-DictationVoice.ts`:

```sql
CREATE TABLE dictation_voice_sessions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     uuid NOT NULL,
  user_id          uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  reserved_seconds integer NOT NULL,
  reported_seconds integer,
  reported_at      timestamptz,
  CONSTRAINT fk_dictation_voice_sessions_workspace_id
    FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
  CONSTRAINT fk_dictation_voice_sessions_user_id
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT ck_dictation_voice_sessions_reserved CHECK (reserved_seconds BETWEEN 1 AND 3600),
  CONSTRAINT ck_dictation_voice_sessions_reported
    CHECK (reported_seconds IS NULL OR reported_seconds BETWEEN 0 AND 3630),
  CONSTRAINT ck_dictation_voice_sessions_report_pair
    CHECK ((reported_seconds IS NULL) = (reported_at IS NULL))
);
CREATE INDEX ix_dictation_voice_sessions_created_at ON dictation_voice_sessions (created_at);
```

`down` löscht die Tabelle. Entität `dictation-voice-session.entity.ts` (wie `DictationRun`) in
`ENTITIES` (`database/data-source.ts`) eintragen; geschrieben und gelesen wird mit rohem SQL wie in
`DictationRunsService`. Kein Token, kein Text, keine Stichwörter in der Tabelle.

---

## 5. Stichwörter (Keyterm Prompting)

### 5.1 Quelle

Die Läden (nicht gelöscht) und Tags des Mandanten, dieselbe Abfrage wie
`DictationParseService.contextNames` (dorthin herauslösen in eine kleine Funktion
`loadContextNames(db, workspaceId)` in `backend/src/dictation/dictation-context-names.ts`, von
beiden benutzt). Sie werden **serverseitig** in der Token-Antwort mitgegeben (`keyterms`), nicht
vom Gerät aus den eigenen Abfragen zusammengesucht: eine Stelle, eine Regel, und das Gerät muss
nicht erst Läden und Tags laden.

### 5.2 Auswahl (`selectKeyterms`, rein, getestet)

```ts
export const VOICE_KEYTERM_MAX_COUNT = 50 // Deepgram: «20-50 terms»
export const VOICE_KEYTERM_MAX_CHARS = 600 // Summe; weit unter 500 Token (s. u.)
export const VOICE_KEYTERM_MAX_TERM_CHARS = 50
export function selectKeyterms(input: { shops: string[]; tags: string[] }): string[]
```

1. Erst Läden, dann Tags, je nach Name (so kommen sie aus der Abfrage).
2. Jeder Name: Leerraum zusammengezogen, getrimmt, `toSwissSpelling`. Ausgelassen: kürzer als
   3 Zeichen, länger als 50, nur Ziffern, oder mit `,`, `;`, `:` oder Zeilenumbruch (die Doku
   warnt: sonst still ein einziger, nutzloser Begriff; `:` sähe aus wie ein Gewicht).
3. Doppelte nach `fold` aus `@planner/shared` (Gross/Klein, Umlaute) nur einmal; der erste gewinnt.
4. Höchstens 50 Begriffe und höchstens 600 Zeichen insgesamt; was nicht mehr passt, fällt weg
   (Läden zuerst, weil sie fast immer Eigennamen sind, die eine Erkennung ohne Hilfe verfehlt:
   «Landi», «Digitec», «Jumbo»).

**Warum 600 Zeichen:** Wir haben keinen Tokenizer von Deepgram. Deutsche Eigennamen brauchen
grob 2 bis 4 Zeichen pro Token; 600 Zeichen sind also höchstens etwa 300 Token, sicher unter der
Grenze von 500, die sonst die ganze Verbindung ablehnt.

**Allgemeine Wörter:** Die Doku rät von allgemeinen Wörtern ab. Tags wie «Haushalt» sind solche,
aber gerade die soll das Aufteilen später wiedererkennen; ein Stichwort kann die Erkennung nur zu
diesem Wort hin verschieben, das ist hier erwünscht. Wir filtern deshalb nicht nach Bedeutung.

### 5.3 Übergabe

`buildListenUrl({ sampleRate, keyterms })` hängt jeden Begriff als eigenes `keyterm=` an
(`URLSearchParams.append`, Leerzeichen werden `+`). Kein Mid-Stream-`Configure`.

### 5.4 Rückfall ohne Stichwörter

Schliesst sich die Verbindung **vor** `onopen` (Browser meldet 1006 ohne Grund; eine Ablehnung
durch Deepgram mit HTTP 400 ist so nicht von einem Netzfehler zu unterscheiden) und waren
Stichwörter dabei, öffnet das Gerät **sofort einmal** eine zweite Verbindung **ohne**
Stichwörter, mit demselben Token (er gilt 60 s und nur für den Aufbau; dieselbe Sitzung, also
keine zweite Reservierung). Öffnet diese, merkt sich das Gerät für die Laufzeit der Seite
`keytermsRejected = true` und lässt Stichwörter weg. Scheitert auch sie, gilt die Meldung aus 2.8
und nichts wird gemerkt. Der Ton wird in dieser Zeit weiter gepuffert (bis 30 s), es geht nichts
verloren.

### 5.5 Datenschutz der Stichwörter

Läden- und Tag-Namen gehen an Deepgram und stehen laut Doku in deren Nutzungsprotokollen. Das ist
im Einstellungstext genannt (8.2). `redact_usage=true` ist in der Doku der Live-Parameter nicht
aufgeführt; wir setzen es nicht ungeprüft (Abschnitt 10, Punkt 3).

---

## 6. Technik im Gerät

### 6.1 `useSpeechProbe` → `useDictationVoice`

Übernimmt alles aus der Probe (AudioWorklet mit Rückfall, 16 kHz, Puffer vor der Verbindung,
KeepAlive, CloseStream mit Worklet-Rest, Unterbrüche über `visibilitychange`, `track.onended`,
AudioContext-Zustand und Wächter, Wake Lock, `isSecureContext`) und ändert:

- **Keine Messwerte mehr** ausser `capturedSeconds` (für Laufzeit und Grenze) und der Dauer für die
  Meldung. `ProbeMetrics`, `formatMs`-Teile für Mikrofon/Verbindung/erster Text entfallen.
- `start(options: { maxSecondsHint?: number })` muss **synchron im Tipp** aufgerufen werden
  (AudioContext). Neue Optionen am Composable: `fetchToken` liefert `{ accessToken, sessionId,
maxSeconds, keyterms }`, `reportUsage(sessionId, seconds)`, `onFinal(text)` (ein endgültiges
  Stück, schon `toSwissSpelling`), `onFinished(result: { text, reason })` mit `reason ∈ 'STOPPED' |
'LIMIT' | 'DAILY_LIMIT' | 'INTERRUPTED' | 'FAILED'`.
- Grenze nach 4.3, Rückfall nach 5.4, Meldung nach 4.2.
- `phase`: `'idle' | 'microphone' | 'connecting' | 'listening' | 'finishing'`; Fehler gehen in
  `notice` (`{ kind: 'error' | 'info', text }`), nicht in eine eigene Phase.

### 6.2 Eine Aufnahme pro Seite, nicht pro Feld

Das Blatt und der Dialog sind gleichzeitig gerendert (der Dialog bleibt inert im DOM), und das
Schliessen soll den Text nicht verlieren. Deshalb lebt die Aufnahme **einmal** neben dem Diktat:
`useDictation` legt `useDictationVoice` an und gibt sie als `dictation.voice` heraus
(`injectDictation().voice`). Zustand: `phase`, `interim`, `insert` (`before`, `finals`, `after`,
`sectionId`), `notice`, `noticeSectionId`, `capturedSeconds`, `maxSeconds`. `DictationCapture`
zeigt die Live-Anzeige nur, wenn die Aufnahme zu seinem Abschnitt gehört (bzw. es das Feld ohne
Abschnitt ist und die Aufnahme noch keinen hat).

Text schreiben: Jedes `onFinal` setzt `setText(sectionId, insertTranscript(before, finals,
after).text)`. Hat jemand den Abschnitt verworfen (`removeSection`, «Verwerfen»), ruft das Diktat
`voice.cancel()` (sofort beenden, Text weg). Abmelden (`session.user` wechselt): `cancel()`.

Schliessen von Blatt (`QuickCapture`) und Dialog (`DictationDialog.close`): `voice.stop()`.
`onBeforeUnmount` und `pagehide`: wie in der Probe `dispose()`.

### 6.3 Status und Kontingent im Gerät

`useDictationVoiceStatus()` (TanStack Query, `qk.dictation.voiceStatus()`, `staleTime` 60 s,
`refetchOnWindowFocus`), nach jeder Meldung und jeder 429-Antwort `invalidate`; nach einer
Meldung erst, wenn sie beantwortet ist (sonst liest der Status womöglich noch die volle
Reservierung). Ist das Kontingent aufgebraucht, fragt der Status alle 5 Minuten nach (Zürcher
Tageswechsel ohne Fokuswechsel). Ohne Status (App ohne Empfang geöffnet) gilt der zuletzt
bekannte Wert von `enabled` (`localStorage`): Der Knopf steht dann gesperrt mit Hinweis da,
statt zu fehlen. Unabhängig vom
Status des Aufteilens: Der Mikrofon-Knopf braucht keinen `ANTHROPIC_API_KEY` (ohne ihn kann man
sprechen, aber nicht aufteilen; der Text bleibt gespeichert wie heute).

---

## 7. Umbenennungen und Dateiliste

### 7.1 Shared

| Alt                                    | Neu                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `shared/src/contracts/speech-probe.ts` | `shared/src/contracts/dictation-voice.ts`                                                                                                                                                                                                                                                                                      |
| `speechProbeStatusSchema`              | `dictationVoiceStatusSchema`: `{ enabled, maxSeconds, dailySeconds, usedSecondsToday }`                                                                                                                                                                                                                                        |
| `speechProbeTokenSchema`               | `dictationVoiceTokenSchema`: `{ accessToken, expiresIn, sessionId (uuid), maxSeconds (int ≥ 1), keyterms (string[] ≤ 50) }`                                                                                                                                                                                                    |
| –                                      | `dictationVoiceUsageRequestSchema`: `{ sessionId: uuid, seconds: int 0…3630 }`                                                                                                                                                                                                                                                 |
| `SPEECH_PROBE_ERROR_CODES`             | `DICTATION_VOICE_ERROR_CODES`: `DICTATION_VOICE_DISABLED` (503), `DICTATION_VOICE_UPSTREAM` (502), `DICTATION_VOICE_RATE_LIMIT` (429), `DICTATION_VOICE_DAILY_LIMIT` (429), `DICTATION_VOICE_SESSION_UNKNOWN` (404). Eigene Liste, **nicht** in `DICTATION_ERROR_CODES` (die gehören dem Aufteilen und steuern `errorAction`). |

`shared/src/index.ts` exportiert die neue Datei statt der alten.

### 7.2 Backend

| Alt                                      | Neu                                                                                                                                                                                                                                                                                      |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/speech-probe/`              | `backend/src/dictation/voice/`                                                                                                                                                                                                                                                           |
| `deepgram-token-client.ts`               | `voice/deepgram-token-client.ts` (`DICTATION_VOICE_TOKEN_CLIENT`, `VoiceNetworkBlockedError`, `VoiceDisabledError`, `setDictationVoiceTestFetch`; Logik unverändert)                                                                                                                     |
| `speech-probe-network-guard.spec.ts`     | `voice/deepgram-network-guard.spec.ts`                                                                                                                                                                                                                                                   |
| `speech-probe.service.ts` (+ `.spec.ts`) | `voice/dictation-voice.service.ts` (+ `.spec.ts`): `status(ctx)`, `issueToken(ctx)`, `reportUsage(ctx, req)`                                                                                                                                                                             |
| –                                        | `voice/dictation-voice-usage.service.ts`: `usedToday(db, now)`, `reserve(db, …)`, `report(db, …)`, `release(db, id)`; rohes SQL                                                                                                                                                          |
| –                                        | `voice/dictation-voice-keyterms.ts` (+ `.spec.ts`): `selectKeyterms`                                                                                                                                                                                                                     |
| –                                        | `voice/dictation-voice-session.entity.ts`                                                                                                                                                                                                                                                |
| `speech-probe.controller.ts`             | `voice/dictation-voice.controller.ts`, `@Controller('capture/dictation/voice')`: `GET status`, `POST token` (200), `POST usage` (204). Alle angemeldet, `POST` mit Herkunftsprüfung (globale Guards). `token` und `usage` mit `scope.assertCanWrite` (wie `parse`); `status` jede Rolle. |
| `speech-probe.module.ts`                 | `voice/dictation-voice.module.ts` (`DictationVoiceModule`, `TypeOrmModule.forFeature([DictationVoiceSession])`, Uhr: `DICTATION_CLOCK` wiederverwenden)                                                                                                                                  |
| `SPEECH_PROBE_CLOCK`                     | entfällt; die Bremse nimmt `DICTATION_CLOCK.now().getTime()`                                                                                                                                                                                                                             |
| –                                        | `dictation/dictation-context-names.ts` (5.1)                                                                                                                                                                                                                                             |
| –                                        | `database/migrations/1788600000000-DictationVoice.ts`                                                                                                                                                                                                                                    |
| `backend/test/speech-probe.api-spec.ts`  | `backend/test/dictation-voice.api-spec.ts`                                                                                                                                                                                                                                               |

Weiter anzupassen: `app.module.ts` (`DictationVoiceModule` statt `SpeechProbeModule`),
`bootstrap.ts` (CSP `connect-src 'self' wss://api.deepgram.com` nur bei
`config.dictation.voice.enabled`; Kommentar nachführen), `main.ts` (Log «Diktat mit Mikrofon
(Deepgram) ist eingeschaltet.», ohne Schlüssel), `config/env.ts` und `env.spec.ts` (4.1),
`vitest.config.mts` und `vitest.api.config.mts` (`DEEPGRAM_API_KEY: ''` bleibt, Kommentar
«Testschutz Mikrofon»), `database/data-source.ts` (`ENTITIES`).

**Server-Log:** nur Art und HTTP-Status eines Grant-Fehlers (wie bisher), nie Schlüssel, Token,
Stichwörter oder Sekunden je Person. Kein Transkript erreicht den Server überhaupt.

### 7.3 Frontend

| Alt                                                                | Neu                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/speech-probe.ts` (+ `.spec.ts`)                           | `src/lib/dictation-voice.ts` (+ `.spec.ts`); neu darin: `voiceButtonState`, `splitAt`, `insertTranscript`, `toSwissSpelling`, `showVoiceUsage`, `formatClock` («4:59»), `buildListenUrl({ sampleRate, keyterms })`; `formatMs` und `joinText` entfallen |
| `src/composables/useSpeechProbe.ts`                                | `src/composables/useDictationVoice.ts` (6.1)                                                                                                                                                                                                            |
| `public/speech-probe-worklet.js`                                   | `public/dictation-voice-worklet.js`, Prozessorname `dictation-voice-capture`                                                                                                                                                                            |
| `src/views/SpeechProbeView.vue`                                    | **entfällt**                                                                                                                                                                                                                                            |
| Route `einstellungen/sprachprobe` (`router/table.ts`)              | **entfällt**; `router/table.spec.ts` nachführen                                                                                                                                                                                                         |
| `useSpeechProbeStatus`, `fetchSpeechProbeToken` (`api/queries.ts`) | `useDictationVoiceStatus`, `fetchDictationVoiceToken`, `reportDictationVoiceUsage`                                                                                                                                                                      |
| `qk.speechProbe` (`api/queryKeys.ts`)                              | `qk.dictation.voiceStatus()`                                                                                                                                                                                                                            |
| `src/api/schema.d.ts`                                              | neu erzeugen: `pnpm api:generate`                                                                                                                                                                                                                       |
| –                                                                  | `src/components/dictation/DictationVoiceButton.vue` (Knopf, Zustände 2.2, Laufzeit)                                                                                                                                                                     |
| `DictationCapture.vue`                                             | Knopf in der Knopfzeile, Live-Anzeige (2.3), `pointerdown`-Einfügestelle (2.5), Sperre von «Aufteilen», Hinweise (2.7, 2.9)                                                                                                                             |
| `DictationDialog.vue`, `QuickCapture.vue`                          | beim Schliessen `voice.stop()`                                                                                                                                                                                                                          |
| `composables/useDictation.ts`                                      | legt `voice` an (6.2), `cancel()` bei Verwerfen/Abmelden                                                                                                                                                                                                |
| `lib/dictation-platform.ts`                                        | `DICTATION_VOICE_HINT`                                                                                                                                                                                                                                  |
| `views/SettingsView.vue`                                           | Link zur Probe weg, Text nach 8.2                                                                                                                                                                                                                       |

**PWA:** Der Worklet liegt in `public/` (gleiche Herkunft, CSP-tauglich). Prüfen, dass der Service
Worker die neue Datei ausliefert bzw. nicht mit dem App-Rahmen beantwortet (`navigateFallback`
gilt nur für Navigationen; ein Blick in `vite.config.ts` genügt).

---

## 8. Doku nachführen

### 8.1 Dateien

- `docs/sprachprobe.md`: **löschen**. Das Testen auf dem Telefon (Tunnel, `PUBLIC_BASE_URL`,
  `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS`) zieht in `docs/betrieb.md`, Abschnitt «Diktat mit
  Mikrofon» (Unterabschnitt «Auf dem Telefon testen»).
- `docs/betrieb.md`: Tabelle der Variablen um `DEEPGRAM_API_KEY` (optional, leer = kein
  Mikrofon; Schlüssel mit Rolle **Member** in der Deepgram-Console anlegen, sonst 403),
  `DICTATION_VOICE_MAX_SECONDS` (300) und `DICTATION_VOICE_DAILY_MINUTES` (60). Satz zur CSP:
  `wss://api.deepgram.com` ist nur mit Schlüssel erlaubt. Kosten: Deepgram rechnet die gestreamte
  Tondauer ab; 60 Minuten am Tag sind die obere Grenze.
- `ops/deploy/docker-compose.yml`: nach dem Diktat-Block
  ```yaml
  # Leer = kein Mikrofon-Knopf im Diktat (Deepgram). Schlüssel mit Rolle Member.
  DEEPGRAM_API_KEY: ${DEEPGRAM_API_KEY:-}
  DICTATION_VOICE_MAX_SECONDS: ${DICTATION_VOICE_MAX_SECONDS:-300}
  DICTATION_VOICE_DAILY_MINUTES: ${DICTATION_VOICE_DAILY_MINUTES:-60}
  ```
- `.env.example`: Abschnitt «Sprachprobe (Deepgram, nur Probelauf)» wird «Diktat mit Mikrofon
  (Deepgram)», mit beiden Grenzen und dem Hinweis auf die Rolle Member (ASCII wie die übrigen
  Kommentare dort).
- `docs/entwurf-diktat.md`, «Entscheidungen»: neuer Punkt **26. Mikrofon (09.12.2026)** mit dem
  Entscheid wörtlich (Abschnitt 0) und einer Zeile Zusammenfassung; Punkt 2 («Sprechen») bekommt
  den Zusatz «Ergänzt am 09.12.2026, siehe 26». Im technischen Teil den Satz «CSP `connect-src
'self'`» um «ausser `wss://api.deepgram.com`, wenn das Mikrofon eingerichtet ist» ergänzen.
- `docs/spec-diktat-geraete-stufe2.md`, A.3: ein Satz «Mit eingerichtetem Mikrofon steht davor
  der Hinweis auf den Mikrofon-Knopf; siehe `docs/spec-diktat-stimme.md`».

### 8.2 Einstellungen › Diktat

Der Absatz unter «Diktat» bekommt nach dem ersten Satz (nur wenn `voice.enabled`):

> Mit dem Mikrofon-Knopf im Diktat-Feld erkennt Deepgram deine Sprache live. Ton und Text gehen
> direkt von deinem Gerät zu Deepgram, werden dort nicht gespeichert und nicht zum Training benutzt;
> die Namen deiner Läden und Tags gehen als Stichwörter mit. Eine Aufnahme dauert höchstens
> 5 Minuten, zusammen höchstens 60 Minuten am Tag. Die Diktierfunktion deines Geräts geht
> weiterhin.

(Minuten aus dem Status.) Die Karte zeigt dazu «Mikrofon heute: 12 von 60 Minuten». Die Zeile «Die
Spracherkennung macht dein Gerät bzw. dessen Hersteller …» bleibt, mit «Ohne Mikrofon-Knopf» davor,
wenn das Mikrofon eingerichtet ist. Ohne Schlüssel bleibt der Text wie heute.

---

## 9. Tests

### 9.1 Shared

- Schemas: `dictationVoiceTokenSchema` lehnt mehr als 50 Stichwörter ab; Usage-Schema Grenzen.

### 9.2 Backend Unit (Vitest)

- `deepgram-network-guard.spec.ts`: übernommen, Namen angepasst (Falle im Test, Falle bei
  Test-`fetch` ausserhalb eines Tests, Schlüssel nie in Fehlern).
- `dictation-voice-keyterms.spec.ts`: Reihenfolge Läden vor Tags; Dubletten nach `fold`;
  Auslassen von zu kurz/lang, Ziffern, `,;:`/Zeilenumbruch; Kappung bei 50 und bei 600 Zeichen;
  scharfes s wird «ss» (Testdaten als Unicode-Escape `\u00DF`).
- `dictation-voice.service.spec.ts` (mit falschem Client und fester Uhr): aus → 503; Bremse 30/min
  → 429; Rest < 10 s → 429 `DICTATION_VOICE_DAILY_LIMIT`; `maxSeconds` = kleinerer Wert aus Grenze
  und Rest; Grant-Fehler → 502 und Reservierung auf 0 gemeldet; Log enthält weder Schlüssel noch
  Stichwörter.
- `env.spec.ts`: Vorgaben 300/60, Bereichsgrenzen, `0` erlaubt, `enabled` nur mit Schlüssel.

### 9.3 API (Testcontainers, `dictation-voice.api-spec.ts`)

Erfundener Schlüssel und falscher `fetch` wie bisher; nie Deepgram.

- Ohne Schlüssel: Status `enabled: false`; Token 503.
- Status ohne Schlüssel im Körper; 401 ohne Anmeldung (Status, Token, Usage); 403 bei fremder
  Herkunft, ohne Deepgram zu fragen; Leserolle: Status ja, Token 403.
- Token: Antwort mit `sessionId`, `maxSeconds = 300`, `keyterms` aus Läden und Tags **des eigenen**
  Mandanten (ein zweiter Mandant mit «Fremdladen» taucht nicht auf), gelöschter Laden fehlt; der
  Grant-Aufruf geht mit `Authorization: Token …` und `ttl_seconds: 60`.
- Kontingent: mit `DICTATION_VOICE_DAILY_MINUTES=10` und `MAX_SECONDS=300` → zwei Token
  reservieren 600 s, der dritte → 429; nach Meldung `seconds: 20` für den ersten ist wieder Platz,
  `maxSeconds` des nächsten = 280 (Rest); gleichzeitig zwei Starts bei Rest 300 → genau einer
  bekommt 300 (Riegel).
- Meldung: zweite Meldung ändert nichts; Meldung über `reserved + 30` wird gekappt; fremde
  Sitzung → 404 `DICTATION_VOICE_SESSION_UNKNOWN`; Status `usedSecondsToday` stimmt.
- Zürcher Tag: Zeile von gestern 23:59 Zürich zählt nicht (Uhr über `DICTATION_CLOCK`, Zeile mit
  gesetztem `created_at` per SQL im Test-Container).
- Grant-Fehler → 502 und die Reservierung zählt 0.
- Migration läuft im Harness (Tabelle vorhanden, `down` wieder sauber, falls es dafür schon ein
  Muster gibt).

### 9.4 Frontend (Vitest)

- `lib/dictation-voice.spec.ts`: alles aus `speech-probe.spec.ts` (Parameter, Nachrichten,
  Ergebnisse, Downsampler, Meldungen) plus: `buildListenUrl` mit mehreren `keyterm` (je eigener
  Parameter, Leerzeichen kodiert), ohne Stichwörter kein `keyterm`, `mip_opt_out=true` immer;
  `insertTranscript`/`splitAt` (leer, Ende, Mitte, Markierung ersetzen, Zeilenumbruch,
  Satzzeichen danach); `toSwissSpelling`; `voiceButtonState` (jede Zeile der Tabelle 2.2, Vorrang
  der laufenden Aufnahme bei Netzverlust); `showVoiceUsage`; `formatClock`.
- `router/table.spec.ts`: keine Route `sprachprobe` mehr.
- `useDictation.spec`-Muster, falls vorhanden: Verwerfen ruft `voice.cancel()`.

Der Ablauf mit echtem Mikrofon und WebSocket wird nicht in Vitest nachgebaut; die Hauptsitzung
prüft im Browser (Desktop) und auf dem iPhone über einen Tunnel.

### 9.5 Prüfbefehle (Wurzel)

`pnpm typecheck`; `pnpm lint`; `pnpm test`; `pnpm --filter @planner/backend test:api`;
`prettier --check` der geänderten Dateien; Suche nach dem scharfen s in allen geänderten Dateien
= 0; `pnpm api:generate` ohne Unterschied danach.

---

## 10. Offene Punkte und Risiken (für die Hauptsitzung)

1. **Keyterm mit `language=de` live bestätigen.** Doku sagt «monolingual … Nova-3», ohne Deutsch
   zu nennen. Prüfen: Verbindung mit zwei `keyterm` öffnet (kein Rückfall im Log der Konsole);
   ein Ladenname wie «Landi» wird erkannt. Scheitert es, greift der Rückfall (5.4) ohne Schaden.
2. **Unterprotokoll `bearer`** ist nur durch den SDK-Quellcode und den Live-Test belegt, nicht
   durch die Doku. Ändert Deepgram das, bricht jeder Start mit «Verbindung kam nicht zustande».
3. **`redact_usage`** nicht gesetzt (nicht in der Referenz der Live-Parameter); Läden- und
   Tag-Namen stehen damit im Nutzungsprotokoll bei Deepgram. Falls gewünscht, live prüfen und
   ergänzen.
4. **`de` statt `de-CH`:** `de` ist live erprobt («sieht gut aus»). `de-CH` gibt es seit
   24.11.2025 als eigenes Modell; ein Vergleich auf dem iPhone wäre eine Zeile in `LISTEN_PARAMS`.
   Das scharfe s wird ohnehin zu «ss» (2.6).
5. **Grenze pro Aufnahme ist nur auf dem Gerät durchgesetzt.** Ein manipuliertes Gerät könnte
   länger streamen; Deepgram bietet am kurzlebigen Token keine Dauergrenze. Laut Vorgabe kein
   Hauptrisiko; die Reservierung zählt trotzdem höchstens `maxSeconds + 30` je Meldung, und die
   Bremse begrenzt die Zahl der Starts.
6. **Fehlende Meldungen** (Absturz, kein Netz) zählen mit der vollen reservierten Dauer. Bei
   vielen Abbrüchen ist das Tageskontingent früher voll als nötig; nie zu spät.
7. **iOS:** AudioContext muss im Tipp entstehen (`start()` synchron im `click`), und
   `pointerdown`-Logik darf `preventDefault` nicht rufen (sonst kein `click` auf iOS). Bildschirm
   sperren beendet die Aufnahme (mit Meldung, Text bleibt). Die Wake Lock hält ihn bis dahin an.
8. **Blatt und Dialog gleichzeitig im DOM:** Die Aufnahme hängt deshalb am Diktat, nicht am Feld
   (6.2). Beim Wechsel der Breite während einer Aufnahme (Dialog schliesst sich) wird gestoppt,
   der Text bleibt.
9. **Kosten:** 60 Minuten am Tag ausgeschöpft wären bei Nova-3 Streaming einige Franken im Monat;
   der genaue Preis steht auf der Preisseite von Deepgram und wurde hier nicht nachgeschlagen.
