import { VOICE_MIN_SECONDS, replaceEszett, type DictationVoiceStatusDto } from '@planner/shared'

/**
 * Diktat mit Mikrofon (Deepgram; `docs/spec-diktat-stimme.md`): die reine
 * Logik, ohne DOM, damit die Tests in Node laufen.
 *
 * - `buildListenUrl`: Adresse der Live-Verbindung samt Parametern und
 *   Stichwörtern; `mip_opt_out=true` lässt sich nicht abschalten.
 * - `applyResult` / `transcriptOf`: Zwischen- und Endergebnisse zum Text.
 * - `splitAt` / `insertTranscript`: wohin der neue Text im Feld kommt.
 * - `voiceButtonState`: Zustand des Mikrofon-Knopfs.
 * - `Downsampler`: Ton des Geräts (meist 44,1 oder 48 kHz, Float32) zu
 *   linear16 PCM mit 16 kHz, über Blockgrenzen hinweg ohne Versatz.
 * - Deutsche Meldungen für Mikrofon- und Verbindungsfehler.
 *
 * Quellen: https://developers.deepgram.com/reference/speech-to-text/listen-streaming
 * (Parameter, Nachrichten), https://developers.deepgram.com/docs/keyterm
 * (Stichwörter: je Begriff ein eigener Parameter),
 * https://developers.deepgram.com/docs/audio-keep-alive (KeepAlive alle
 * 3–5 s, sonst Abbruch nach etwa 12 s ohne Daten),
 * https://developers.deepgram.com/docs/close-stream (CloseStream: Rest
 * verarbeiten, Metadata schicken, schliessen).
 */

export const DEEPGRAM_LISTEN_URL = 'wss://api.deepgram.com/v1/listen'
export const TARGET_SAMPLE_RATE = 16_000
/** Text-Nachricht, wenn gerade kein Ton fliesst (Doku: alle 3–5 s). */
export const KEEP_ALIVE_INTERVAL_MS = 4_000
/** So viele Sekunden vor der erlaubten Dauer kommt der Hinweis «Noch 30 Sekunden.». */
export const VOICE_WARN_BEFORE_SECONDS = 30

/** Parameter der Live-Verbindung. PCM statt webm/opus, weil iOS Safari kein webm aufnimmt. */
export const LISTEN_PARAMS = {
  model: 'nova-3',
  language: 'de',
  interim_results: 'true',
  smart_format: 'true',
  punctuate: 'true',
  encoding: 'linear16',
  sample_rate: String(TARGET_SAMPLE_RATE),
  channels: '1',
  // Kein Training mit diesen Aufnahmen (Model Improvement Program).
  mip_opt_out: 'true',
} as const

/**
 * Die Adresse der Live-Verbindung. Nur die Abtastrate lässt sich ändern;
 * jedes Stichwort ist ein eigener `keyterm`-Parameter (Leerzeichen werden
 * `+`). Kommas oder Gewichte im Begriff würden still zu einem einzigen
 * Begriff; der Server filtert sie schon heraus.
 */
export function buildListenUrl(
  options: { sampleRate?: number; keyterms?: readonly string[] } = {},
): string {
  const query = new URLSearchParams({ ...LISTEN_PARAMS })
  if (options.sampleRate !== undefined) query.set('sample_rate', String(options.sampleRate))
  for (const term of options.keyterms ?? []) query.append('keyterm', term)
  return `${DEEPGRAM_LISTEN_URL}?${query.toString()}`
}

/**
 * Unterprotokolle für den Browser, der keine eigenen Kopfzeilen setzen kann:
 * `['bearer', <Token>]` für kurzlebige Token aus `/v1/auth/grant`.
 *
 * Belegt ist das NICHT in der offiziellen Doku: Die Seite
 * https://developers.deepgram.com/docs/using-the-sec-websocket-protocol zeigt
 * nur `['token', <API-Schlüssel>]`, die Token-Doku nur die HTTP-Kopfzeile
 * `Authorization: Bearer <JWT>`. `bearer` als Unterprotokoll stammt aus dem
 * Quellcode des deepgram-js-sdk und ist live bestätigt (08.12.2026).
 */
export function listenProtocols(accessToken: string): string[] {
  return ['bearer', accessToken]
}

// ── Schweizer Schreibweise ──────────────────────────────────────────────────

/**
 * Deepgram schreibt mit `language=de` das scharfe s; der Planner schreibt
 * Schweizer Hochdeutsch: U+00DF → «ss», U+1E9E → «SS».
 */
export function toSwissSpelling(text: string): string {
  return replaceEszett(text)
}

// ── Ergebnisse zum Text ─────────────────────────────────────────────────────

/** Was von einer `Results`-Nachricht gebraucht wird. */
export interface ListenResult {
  transcript: string
  isFinal: boolean
  speechFinal: boolean
  fromFinalize: boolean
}

export type ListenMessage =
  | { type: 'Results'; result: ListenResult }
  | { type: 'Metadata'; requestId: string | null; duration: number | null }
  | { type: 'Error'; description: string }
  | { type: 'Other'; name: string }

/** Liest eine Text-Nachricht von Deepgram; Unbekanntes wird `Other`, Kaputtes `null`. */
export function parseListenMessage(raw: string): ListenMessage | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!data || typeof data !== 'object') return null
  const msg = data as Record<string, unknown>
  const type = typeof msg.type === 'string' ? msg.type : ''
  if (type === 'Results') {
    const channel = msg.channel as { alternatives?: Array<{ transcript?: unknown }> } | undefined
    const transcript = channel?.alternatives?.[0]?.transcript
    return {
      type: 'Results',
      result: {
        transcript: typeof transcript === 'string' ? transcript : '',
        isFinal: msg.is_final === true,
        speechFinal: msg.speech_final === true,
        fromFinalize: msg.from_finalize === true,
      },
    }
  }
  if (type === 'Metadata') {
    return {
      type: 'Metadata',
      requestId: typeof msg.request_id === 'string' ? msg.request_id : null,
      duration: typeof msg.duration === 'number' ? msg.duration : null,
    }
  }
  if (type === 'Error') {
    const description =
      typeof msg.description === 'string'
        ? msg.description
        : typeof msg.message === 'string'
          ? msg.message
          : 'Unbekannter Fehler'
    return { type: 'Error', description }
  }
  return { type: 'Other', name: type || 'unbekannt' }
}

/** Endgültige Teile (bleiben) und der laufende Zwischentext (wird ersetzt). */
export interface TranscriptState {
  finals: string[]
  interim: string
}

export function emptyTranscript(): TranscriptState {
  return { finals: [], interim: '' }
}

/**
 * Ein Ergebnis einrechnen: Ein Endergebnis (`is_final`) wird angehängt und
 * löscht den Zwischentext; ein Zwischenergebnis ersetzt den bisherigen
 * Zwischentext. Deepgram schickt pro Abschnitt erst Zwischenstände und dann
 * genau ein Endergebnis. Alles in Schweizer Schreibweise.
 */
export function applyResult(state: TranscriptState, result: ListenResult): TranscriptState {
  const text = toSwissSpelling(result.transcript.trim())
  if (result.isFinal) {
    return { finals: text ? [...state.finals, text] : state.finals, interim: '' }
  }
  return { finals: state.finals, interim: text }
}

export function finalText(state: TranscriptState): string {
  return state.finals.join(' ')
}

/** Alles, was zu sehen ist: Endgültiges, dann der Zwischentext. */
export function transcriptOf(state: TranscriptState): string {
  return [finalText(state), state.interim].filter(Boolean).join(' ')
}

/**
 * Nach dem Ende: Ein übriger Zwischentext (kam kein Endergebnis mehr) zählt
 * mit, damit nichts Gesprochenes verloren geht.
 */
export function closeTranscript(state: TranscriptState): TranscriptState {
  return state.interim
    ? { finals: [...state.finals, state.interim], interim: '' }
    : { finals: state.finals, interim: '' }
}

// ── Einfügen ins Feld ───────────────────────────────────────────────────────

/** Markierung bzw. Cursor im Feld (`selectionStart`/`selectionEnd`). */
export interface InsertPoint {
  start: number
  end: number
}

/**
 * Text vor und nach der Einfügestelle. Ohne Stelle (`null`: das Feld hatte
 * beim Tipp auf das Mikrofon keinen Fokus) kommt der neue Text ans Ende; eine
 * Markierung wird ersetzt.
 */
export function splitAt(text: string, at: InsertPoint | null): { before: string; after: string } {
  if (!at) return { before: text, after: '' }
  const start = Math.max(0, Math.min(text.length, Math.min(at.start, at.end)))
  const end = Math.max(start, Math.min(text.length, Math.max(at.start, at.end)))
  return { before: text.slice(0, start), after: text.slice(end) }
}

/**
 * Neuen Text zwischen `before` und `after` setzen, Leerzeichen sauber: genau
 * eines vor dem neuen Text (ausser am Anfang oder nach Leerraum), eines
 * danach (ausser am Ende, vor Leerraum oder vor `.,;:!?)`). `caret` steht
 * hinter dem eingefügten Text.
 */
export function insertTranscript(
  before: string,
  added: string,
  after: string,
): { text: string; caret: number } {
  const piece = added.trim()
  if (!piece) return { text: before + after, caret: before.length }
  const lead = before === '' || /\s$/.test(before) ? '' : ' '
  const trail = after === '' || /^[\s.,;:!?)]/.test(after) ? '' : ' '
  const head = `${before}${lead}${piece}`
  return { text: `${head}${trail}${after}`, caret: head.length }
}

/**
 * Wohin eine Aufnahme schreibt: Text vor und nach der Einfügestelle (beim
 * Start festgehalten) und die endgültigen Stücke. `created`: Der Abschnitt
 * existiert (bei leerem Feld entsteht er mit dem ersten Stück).
 */
export interface VoiceTarget {
  sectionId: string
  before: string
  after: string
  finals: string
  created: boolean
}

/**
 * Das Ziel einer neuen Aufnahme. Grundlage ist der Text, der gerade **im
 * Feld** steht (`fieldText`), nicht der gespeicherte des Abschnitts: Eine
 * Diktierfunktion des Geräts kann die letzten Wörter ohne `input`-Ereignis
 * eingesetzt haben, und die Einfügestelle stammt aus demselben Feld. Ohne
 * Abschnitt bekommt die Aufnahme die Kennung `newSectionId`; steht dann schon
 * Text im Feld, muss der Abschnitt sofort mit diesem Text entstehen
 * (`seed`), sonst ginge er verloren.
 */
export function voiceTargetFor(input: {
  section: { sectionId: string; text: string } | null
  fieldText: string | undefined
  at: InsertPoint | null
  newSectionId: string
}): { target: VoiceTarget; seed: string | null } {
  const base = input.fieldText ?? input.section?.text ?? ''
  const { before, after } = splitAt(base, input.at)
  const seed = !input.section && base !== '' ? base : null
  return {
    target: {
      sectionId: input.section?.sectionId ?? input.newSectionId,
      before,
      after,
      finals: '',
      created: input.section !== null || seed !== null,
    },
    seed,
  }
}

/** Ein endgültiges Stück anhängen: das neue Ziel und der ganze Text des Abschnitts. */
export function appendVoiceFinal(
  target: VoiceTarget,
  piece: string,
): { target: VoiceTarget; text: string } {
  const finals = target.finals ? `${target.finals} ${piece}` : piece
  return {
    target: { ...target, finals, created: true },
    text: insertTranscript(target.before, finals, target.after).text,
  }
}

/**
 * Die Live-Anzeige während der Aufnahme: Text bis hinter das Endgültige
 * (normal), der Zwischentext (grau) mit sauberen Leerzeichen, der Rest.
 */
export function liveSegments(
  live: { text: string; caret: number },
  interim: string,
): { head: string; interim: string; tail: string } {
  const head = live.text.slice(0, live.caret)
  const tail = live.text.slice(live.caret)
  const piece = interim.trim()
  if (!piece) return { head, interim: '', tail }
  const lead = head === '' || /\s$/.test(head) ? '' : ' '
  const trail = tail === '' || /^[\s.,;:!?)]/.test(tail) ? '' : ' '
  return { head, interim: `${lead}${piece}${trail}`, tail }
}

// ── Knopf ───────────────────────────────────────────────────────────────────

/** Ablauf einer Aufnahme (`useDictationVoice`); Fehler stehen im Hinweis, nicht hier. */
export type VoicePhase = 'idle' | 'microphone' | 'connecting' | 'listening' | 'finishing'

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

/**
 * Reihenfolge: `HIDDEN` → läuft hier eine Aufnahme (hat Vorrang, auch wenn
 * das Netz währenddessen wegfällt) → `BUSY` → `INSECURE` → `OFFLINE` →
 * `EXHAUSTED` → `IDLE`.
 */
export function voiceButtonState(input: {
  enabled: boolean | undefined
  editable: boolean
  secure: boolean
  online: boolean
  remainingSeconds: number | undefined
  phase: VoicePhase
  recordingHere: boolean
}): VoiceButtonState {
  if (input.enabled !== true || !input.editable) return 'HIDDEN'
  if (input.phase !== 'idle') {
    if (input.recordingHere) {
      if (input.phase === 'listening') return 'LISTENING'
      if (input.phase === 'finishing') return 'FINISHING'
      return 'STARTING'
    }
    return 'BUSY'
  }
  if (!input.secure) return 'INSECURE'
  if (!input.online) return 'OFFLINE'
  if (input.remainingSeconds !== undefined && input.remainingSeconds < VOICE_MIN_SECONDS) {
    return 'EXHAUSTED'
  }
  return 'IDLE'
}

/** Gesperrte Zustände mit Hinweis unter dem Feld. */
export function isBlockedVoiceState(state: VoiceButtonState): boolean {
  return state === 'INSECURE' || state === 'OFFLINE' || state === 'EXHAUSTED' || state === 'BUSY'
}

/** Rest des Tageskontingents in Sekunden (nie negativ). */
export function remainingVoiceSeconds(status: DictationVoiceStatusDto): number {
  return Math.max(0, status.dailySeconds - status.usedSecondsToday)
}

/** Erlaubte Dauer der nächsten Aufnahme laut Status. */
export function voiceMaxSecondsOf(status: DictationVoiceStatusDto): number {
  return Math.min(status.maxSeconds, remainingVoiceSeconds(status))
}

/**
 * Den Stand des Tageskontingents zeigen? Wie beim Diktat-Tageslimit erst,
 * wenn mehr als die Hälfte verbraucht ist.
 */
export function showVoiceUsage(status: DictationVoiceStatusDto | undefined): boolean {
  if (!status || !status.enabled || status.dailySeconds <= 0) return false
  return status.usedSecondsToday * 2 > status.dailySeconds
}

/** «Mikrofon heute: 34 von 60 Minuten» (aufgerundet, damit 10 s nicht «0» heissen). */
export function voiceUsageLine(status: DictationVoiceStatusDto): string {
  const used = Math.min(
    Math.ceil(status.usedSecondsToday / 60),
    Math.round(status.dailySeconds / 60),
  )
  return `Mikrofon heute: ${used} von ${Math.round(status.dailySeconds / 60)} Minuten`
}

/** «0:42», «4:59», «12:00». */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

// ── Ton ─────────────────────────────────────────────────────────────────────

/**
 * Rate, mit der gesendet wird: 16 kHz, ausser das Gerät liefert weniger
 * (etwa 8 kHz bei einem Bluetooth-Headset im Telefonie-Profil). Dann wird
 * nicht umgerechnet, und die Verbindung öffnet mit der Rate des Geräts.
 */
export function captureRate(deviceRate: number): number {
  return Math.min(TARGET_SAMPLE_RATE, Math.round(deviceRate))
}

/** Float32 (−1…1) zu Int16 (linear16), mit Begrenzung. */
export function floatTo16BitPcm(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length)
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i] ?? 0))
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff)
  }
  return out
}

/**
 * Herunterrechnen auf 16 kHz durch Mittelwert über das jeweilige
 * Quellfenster (einfacher Tiefpass gegen Aliasing). Hält Reste und den
 * Bruchteil der Position zwischen den Blöcken fest, damit über lange
 * Aufnahmen kein Versatz entsteht.
 */
export class Downsampler {
  private readonly ratio: number
  private rest = new Float32Array(0)
  private offset = 0

  constructor(
    readonly inputRate: number,
    readonly outputRate: number = TARGET_SAMPLE_RATE,
  ) {
    if (!(inputRate > 0) || !(outputRate > 0)) throw new Error('Ungültige Abtastrate')
    if (outputRate > inputRate) throw new Error('Nur Herunterrechnen wird unterstützt')
    this.ratio = inputRate / outputRate
  }

  /** Neue Samples (Float32) → fertige Samples in der Zielrate (Float32). */
  process(chunk: Float32Array): Float32Array {
    const buffer = new Float32Array(this.rest.length + chunk.length)
    buffer.set(this.rest, 0)
    buffer.set(chunk, this.rest.length)

    // Kleiner Zuschlag gegen Rundungsfehler bei nicht ganzzahligem Verhältnis (44,1 kHz).
    const count = Math.max(0, Math.floor((buffer.length - this.offset) / this.ratio + 1e-9))
    const out = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const start = Math.floor(this.offset + i * this.ratio + 1e-9)
      const end = Math.min(
        buffer.length,
        Math.max(start + 1, Math.floor(this.offset + (i + 1) * this.ratio + 1e-9)),
      )
      let sum = 0
      for (let j = start; j < end; j++) sum += buffer[j] ?? 0
      out[i] = sum / (end - start)
    }

    const position = this.offset + count * this.ratio
    const consumed = Math.min(buffer.length, Math.floor(position + 1e-9))
    this.offset = Math.max(0, position - consumed)
    this.rest = buffer.slice(consumed)
    return out
  }

  /** Neue Samples direkt als linear16 PCM. */
  processToPcm(chunk: Float32Array): Int16Array {
    return floatTo16BitPcm(this.process(chunk))
  }
}

// ── Meldungen ───────────────────────────────────────────────────────────────

/** Meldung zu einem Fehler aus `getUserMedia` (nach `error.name`). */
export function microphoneErrorMessage(error: unknown): string {
  const name = (error as { name?: unknown })?.name
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Das Mikrofon ist nicht erlaubt. Bitte in den Browser- bzw. Website-Einstellungen das Mikrofon für diese Seite zulassen und neu laden.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Kein Mikrofon gefunden.'
    case 'NotReadableError':
    case 'AbortError':
      return 'Das Mikrofon ist belegt oder lässt sich nicht öffnen (benutzt eine andere App es gerade?).'
    default:
      return 'Das Mikrofon liess sich nicht starten.'
  }
}

/** Ohne sicheren Kontext (HTTPS oder localhost) gibt es kein Mikrofon. */
export const INSECURE_CONTEXT_MESSAGE =
  'Das Mikrofon geht nur über HTTPS oder auf localhost. Bitte die Seite über eine sichere Adresse öffnen.'

export const VOICE_OFFLINE_MESSAGE =
  'Ohne Empfang geht das Mikrofon nicht. Tippen oder die Diktierfunktion des Geräts gehen weiterhin.'

export const VOICE_BUSY_MESSAGE = 'Es läuft schon eine Aufnahme.'

export const VOICE_AUDIO_SETUP_MESSAGE =
  'Die Tonverarbeitung liess sich nicht starten. Bitte nochmals auf das Mikrofon tippen; hilft das nicht, die Seite neu laden.'

export const VOICE_SERVER_UNREACHABLE_MESSAGE =
  'Der Server ist nicht erreichbar (kein Netz?). Das Mikrofon geht gerade nicht.'

export const VOICE_CONNECT_FAILED_MESSAGE =
  'Die Verbindung zur Spracherkennung kam nicht zustande (kein Netz oder blockiert). Bitte nochmals versuchen.'

export const VOICE_INTERRUPTED_MESSAGE =
  'Aufnahme unterbrochen (Bildschirm gesperrt, App gewechselt, Anruf oder ein anderes Programm am Mikrofon). Der bisherige Text ist erhalten.'

export const VOICE_SPLIT_LOCKED_MESSAGE = 'Erst die Aufnahme beenden, dann aufteilen.'

export const VOICE_HALF_MINUTE_MESSAGE = 'Noch 30 Sekunden.'

/** «Das Mikrofon ist für heute aufgebraucht (60 Minuten). …» */
export function voiceExhaustedMessage(dailySeconds: number): string {
  return `Das Mikrofon ist für heute aufgebraucht (${Math.round(dailySeconds / 60)} Minuten). Tippen oder die Diktierfunktion des Geräts gehen weiterhin.`
}

/** «45 Sekunden», «1 Minute», «5 Minuten», «1:30 Minuten». */
export function durationLabel(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  if (total < 60) return `${total} ${total === 1 ? 'Sekunde' : 'Sekunden'}`
  if (total % 60 === 0) {
    const minutes = total / 60
    return `${minutes} ${minutes === 1 ? 'Minute' : 'Minuten'}`
  }
  return `${formatClock(total)} Minuten`
}

/** Nach Ablauf der erlaubten Dauer einer Aufnahme. */
export function voiceLimitMessage(maxSeconds: number): string {
  return `Nach ${durationLabel(maxSeconds)} beendet. Der Text ist erhalten; für mehr nochmals auf das Mikrofon tippen.`
}

export const VOICE_DAILY_LIMIT_REACHED_MESSAGE =
  'Das Mikrofon ist für heute aufgebraucht. Der Text ist erhalten. Tippen oder die Diktierfunktion des Geräts gehen weiterhin.'

/** Beim Start, wenn der Rest des Tages die Aufnahme kürzt: «Heute noch höchstens 2 Minuten.» */
export function voiceShortenedMessage(maxSeconds: number): string {
  return `Heute noch höchstens ${durationLabel(maxSeconds)}.`
}

/**
 * Meldung zu einem Schliessen der Verbindung. Deepgram schliesst mit 1000,
 * wenn nach `CloseStream` alles gesendet ist; 1008 bei unlesbaren Daten,
 * 1011 bei internen Fehlern oder Zeitüberschreitung (Grund etwa `NET-0001`).
 * Scheitert schon der Aufbau (Token ungültig, kein Netz), meldet der Browser
 * nur 1006 ohne Grund. Code und Grund sagen Nutzern nichts; sie stehen nur in
 * der Konsole (`closeDetail`).
 */
export function closeMessage(input: {
  code: number
  reason: string
  opened: boolean
  stopping: boolean
}): string | null {
  const { code, reason, opened, stopping } = input
  if (code === 1000 && stopping) return null
  if (code === 1000 && opened) return 'Die Spracherkennung hat die Verbindung von sich aus beendet.'
  if (!opened) return VOICE_CONNECT_FAILED_MESSAGE
  if (reason.startsWith('NET-0001')) {
    return 'Die Spracherkennung hat die Verbindung wegen fehlender Tondaten geschlossen.'
  }
  if (code === 1008) return 'Die Spracherkennung konnte die Tondaten nicht lesen.'
  if (code === 1006) return 'Die Verbindung ist abgebrochen (kein Netz?).'
  return 'Die Verbindung zur Spracherkennung wurde unterbrochen.'
}

/** Code und Grund des Schliessens für die Konsole: «1011: NET-0001», «1006». */
export function closeDetail(input: { code: number; reason: string }): string {
  return input.reason ? `${input.code}: ${input.reason}` : String(input.code)
}
