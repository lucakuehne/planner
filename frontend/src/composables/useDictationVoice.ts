import { getCurrentInstance, onBeforeUnmount, ref, shallowRef } from 'vue'
import { ApiError } from '@/api/client'
import {
  Downsampler,
  INSECURE_CONTEXT_MESSAGE,
  KEEP_ALIVE_INTERVAL_MS,
  VOICE_AUDIO_SETUP_MESSAGE,
  VOICE_CONNECT_FAILED_MESSAGE,
  VOICE_DAILY_LIMIT_REACHED_MESSAGE,
  VOICE_HALF_MINUTE_MESSAGE,
  VOICE_INTERRUPTED_MESSAGE,
  VOICE_OFFLINE_MESSAGE,
  VOICE_SERVER_UNREACHABLE_MESSAGE,
  VOICE_WARN_BEFORE_SECONDS,
  applyResult,
  buildListenUrl,
  captureRate,
  closeDetail,
  closeMessage,
  closeTranscript,
  emptyTranscript,
  finalText,
  listenProtocols,
  microphoneErrorMessage,
  parseListenMessage,
  voiceLimitMessage,
  voiceShortenedMessage,
  type TranscriptState,
  type VoicePhase,
} from '@/lib/dictation-voice'

/**
 * Diktat mit Mikrofon (Deepgram; `docs/spec-diktat-stimme.md`, 6.1):
 * Mikrofon → 16 kHz PCM → WebSocket → Text, live. Hervorgegangen aus der
 * Sprachprobe.
 *
 * Ablauf von `start()`: AudioContext sofort im Tipp anlegen (iOS verlangt
 * eine Geste; deshalb muss `start()` **synchron** im `click` laufen),
 * Mikrofon öffnen (stellt das Gerät die Hardware dabei auf eine andere Rate
 * um, wird der Kontext neu angelegt), Ton schon sammeln, dann den
 * kurzlebigen Token holen und die Verbindung öffnen; was vor dem Öffnen
 * gesprochen wurde, geht danach mit (bis 30 s). `stop()` holt den Rest aus dem
 * Worklet, beendet das Mikrofon, schickt `CloseStream` und wartet, bis
 * Deepgram die letzten Endergebnisse samt Metadata geschickt und geschlossen
 * hat (höchstens `FINISH_TIMEOUT_MS`).
 *
 * - **Grenze** (4.3): gezählt wird der erfasste Ton, nicht die Uhr. Bei
 *   `maxSeconds` aus der Token-Antwort stoppt die Aufnahme wie beim Tippen.
 *   Dazu zwei Wächter nach der Uhr: 10 s ohne Ton aus dem Worklet gilt als
 *   Unterbruch, und `maxSeconds` + 30 s nach dem Öffnen ist spätestens Schluss.
 * - **Stichwörter** (5.4): Scheitert der Aufbau mit Stichwörtern, einmal ohne
 *   (gleicher Token); klappt das, bleiben sie für die Laufzeit der Seite weg.
 * - **Meldung** (4.2): Nach dem Ende einmal die Tondauer melden
 *   (`Metadata.duration`, sonst gesendete Samples; nie verbunden: 0), beim
 *   Verlassen der Seite mit `keepalive`. Ein Fehler wird verschluckt: die
 *   Reservierung auf dem Server bleibt, das ist sicher.
 * - **Unterbrüche** (Bildschirm gesperrt, App gewechselt, Anruf, Mikrofon
 *   von einem anderen Programm übernommen) beenden die Aufnahme sofort,
 *   statt sie still und kostenpflichtig offen zu lassen. Solange
 *   aufgenommen wird, hält eine Wake Lock den Bildschirm an.
 *
 * Nichts wird gespeichert; Ton bleibt im Speicher dieser Seite, Text geht
 * über `onFinal` an das Diktat.
 */

export interface VoiceNotice {
  kind: 'error' | 'info'
  text: string
}

export type VoiceFinishReason =
  'STOPPED' | 'LIMIT' | 'DAILY_LIMIT' | 'INTERRUPTED' | 'FAILED' | 'CANCELLED'

export interface VoiceGrant {
  accessToken: string
  sessionId: string
  maxSeconds: number
  keyterms: string[]
}

const FINISH_TIMEOUT_MS = 8_000
/** So lange höchstens auf den Rest aus dem Worklet warten. */
const FLUSH_TIMEOUT_MS = 300
/** So lange höchstens auf `resume()` des AudioContext warten. */
const RESUME_TIMEOUT_MS = 2_000
/** Höchstens 30 s Ton puffern, solange die Verbindung noch aufgebaut wird. */
const PENDING_SECONDS = 30
/**
 * Wächter nach der Uhr, zusätzlich zur Grenze nach erfasstem Ton: kommt so
 * lange kein Ton mehr aus dem Worklet, gilt die Aufnahme als unterbrochen.
 */
const STALL_MS = 10_000
/** Spätestens so viele Sekunden nach der erlaubten Dauer (ab Verbindung) ist Schluss. */
const CLOCK_GRACE_SECONDS = 30

/**
 * Lehnte Deepgram die Verbindung mit Stichwörtern ab und klappte sie ohne,
 * bleiben die Stichwörter für die Laufzeit der Seite weg.
 */
let keytermsRejected = false

interface Session {
  context: AudioContext
  stream: MediaStream | null
  source: MediaStreamAudioSourceNode | null
  capture: AudioNode | null
  sink: GainNode | null
  socket: WebSocket | null
  downsampler: Downsampler | null
  /** Rate, mit der gesendet wird (meist 16 kHz). */
  outputRate: number
  pending: Int16Array[]
  pendingSamples: number
  samplesSent: number
  /** Erfasster Ton (gepuffert und gesendet) in der Senderate: Grundlage der Grenze. */
  samplesCaptured: number
  /** Abgerechnete Dauer laut Deepgram (`Metadata.duration`, Sekunden), falls gekommen. */
  billedSeconds: number | null
  transcript: TranscriptState
  grant: VoiceGrant | null
  /** Erlaubte Dauer: erst aus dem Status geschätzt, dann aus der Token-Antwort. */
  maxSeconds: number
  /** Die Grenze laut Konfiguration (unterscheidet «Grenze» von «Tag aufgebraucht»). */
  configMaxSeconds: number
  warned: boolean
  limit: 'LIMIT' | 'DAILY_LIMIT' | null
  retriedWithoutKeyterms: boolean
  opened: boolean
  stopping: boolean
  finished: boolean
  cancelled: boolean
  /** Die Seite wird gerade verlassen: Meldung mit `keepalive`. */
  leaving: boolean
  audioReleased: boolean
  /** Meldung, falls die Aufnahme von aussen unterbrochen wurde. */
  interruption: string | null
  micReady: boolean
  lastSentAt: number
  /** Zuletzt Ton aus dem Worklet bekommen (Uhr der Seite). */
  lastCapturedAt: number
  /** Verbindung offen seit (Uhr der Seite). */
  openedAt: number
  keepAlive: ReturnType<typeof setInterval> | null
  finishTimer: ReturnType<typeof setTimeout> | null
  onFlushed: (() => void) | null
  wakeLock: WakeLockSentinel | null
}

/** Mikrofon offen, aber die Tonverarbeitung scheiterte. */
class AudioSetupError extends Error {
  constructor(cause: unknown) {
    super('Tonverarbeitung fehlgeschlagen', { cause })
    this.name = 'AudioSetupError'
  }
}

type AudioContextCtor = typeof AudioContext

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    AudioContext?: AudioContextCtor
    webkitAudioContext?: AudioContextCtor
  }
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Sicherer Kontext mit Mikrofon-Schnittstelle (HTTPS oder localhost). */
export function voiceSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext === true &&
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function'
  )
}

export function useDictationVoice(options: {
  fetchToken: () => Promise<VoiceGrant>
  reportUsage: (sessionId: string, seconds: number, init: { keepalive: boolean }) => Promise<void>
  /** Ein endgültiges Stück Text, schon in Schweizer Schreibweise. */
  onFinal: (text: string) => void
  /** Die Aufnahme ist zu Ende (auch nach Abbruch oder Fehler). */
  onFinished: (result: { text: string; reason: VoiceFinishReason }) => void
}) {
  const phase = ref<VoicePhase>('idle')
  const interim = ref('')
  const capturedSeconds = ref(0)
  const maxSeconds = ref<number | null>(null)
  const notice = shallowRef<VoiceNotice | null>(null)

  let session: Session | null = null

  const now = () => performance.now()

  function releaseAudio(s: Session): void {
    s.audioReleased = true
    for (const track of s.stream?.getTracks() ?? []) {
      track.onended = null
      track.stop()
    }
    s.stream = null
    try {
      s.source?.disconnect()
      s.capture?.disconnect()
      s.sink?.disconnect()
    } catch {
      // schon getrennt
    }
    if (s.capture && 'port' in s.capture) (s.capture as AudioWorkletNode).port.onmessage = null
    if (s.capture && 'onaudioprocess' in s.capture) {
      ;(s.capture as ScriptProcessorNode).onaudioprocess = null
    }
    s.source = s.capture = s.sink = null
    s.onFlushed?.()
    s.onFlushed = null
    s.context.onstatechange = null
    if (s.context.state !== 'closed') void s.context.close().catch(() => undefined)
  }

  function clearTimers(s: Session): void {
    if (s.keepAlive) clearInterval(s.keepAlive)
    if (s.finishTimer) clearTimeout(s.finishTimer)
    s.keepAlive = s.finishTimer = null
  }

  function releaseWakeLock(s: Session): void {
    const lock = s.wakeLock
    s.wakeLock = null
    if (lock && !lock.released) void lock.release().catch(() => undefined)
  }

  /** Bildschirm während der Aufnahme anlassen (wo unterstützt; sonst still nichts). */
  function requestWakeLock(s: Session): void {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return
    navigator.wakeLock
      .request('screen')
      .then((lock) => {
        if (s.finished) void lock.release().catch(() => undefined)
        else s.wakeLock = lock
      })
      .catch(() => undefined)
  }

  /** Die Tondauer melden, einmal, ohne Wiederholung; ein Fehler wird verschluckt. */
  function report(s: Session): void {
    const grant = s.grant
    if (!grant) return
    const seconds = s.opened ? Math.ceil(s.billedSeconds ?? s.samplesSent / s.outputRate) : 0
    void options
      .reportUsage(grant.sessionId, Math.max(0, seconds), { keepalive: s.leaving })
      .catch(() => undefined)
  }

  /** Die Aufnahme abschliessen: Resttext übergeben, melden, alles freigeben. */
  function finish(s: Session, failure: string | null): void {
    if (s.finished) return
    s.finished = true
    clearTimers(s)
    releaseAudio(s)
    releaseWakeLock(s)
    const socket = s.socket
    s.socket = null
    if (socket && socket.readyState <= WebSocket.OPEN) {
      socket.onclose = socket.onmessage = socket.onerror = socket.onopen = null
      try {
        socket.close(1000)
      } catch {
        // egal
      }
    }
    report(s)

    // Ein übriger Zwischentext zählt mit, damit nichts Gesprochenes verloren geht.
    const leftover = s.transcript.interim
    const closed = closeTranscript(s.transcript)
    s.transcript = emptyTranscript()
    if (!s.cancelled && leftover) options.onFinal(leftover)

    if (session === s) session = null
    interim.value = ''
    phase.value = 'idle'

    // Ein Unterbruch geht einem Fehler vor: Nach Sperre oder App-Wechsel
    // folgen beim Zurückkehren oft noch Zeitüberschreitung oder 1006, die
    // Ursache ist aber der Unterbruch, und der Text ist erhalten.
    let reason: VoiceFinishReason = 'STOPPED'
    if (s.cancelled) reason = 'CANCELLED'
    else if (s.interruption) reason = 'INTERRUPTED'
    else if (failure) reason = 'FAILED'
    else if (s.limit) reason = s.limit

    if (reason === 'FAILED') notice.value = { kind: 'error', text: failure! }
    else if (reason === 'INTERRUPTED') notice.value = { kind: 'error', text: s.interruption! }
    else if (reason === 'LIMIT') {
      notice.value = { kind: 'info', text: voiceLimitMessage(s.maxSeconds) }
    } else if (reason === 'DAILY_LIMIT') {
      notice.value = { kind: 'info', text: VOICE_DAILY_LIMIT_REACHED_MESSAGE }
    } else if (notice.value?.kind === 'info') {
      // «Noch 30 Sekunden.» bzw. «Heute noch höchstens …» gelten nur während der Aufnahme.
      notice.value = null
    }

    options.onFinished({ text: s.cancelled ? '' : finalText(closed), reason })
  }

  function send(s: Session, pcm: Int16Array): void {
    if (pcm.length === 0) return
    s.samplesCaptured += pcm.length
    s.lastCapturedAt = now()
    if (s.socket && s.opened && s.socket.readyState === WebSocket.OPEN) {
      s.socket.send(pcm)
      s.samplesSent += pcm.length
      s.lastSentAt = now()
    } else if (s.pendingSamples + pcm.length <= PENDING_SECONDS * s.outputRate) {
      // Noch nicht verbunden: sammeln (begrenzt) und beim Öffnen nachschicken.
      s.pending.push(pcm)
      s.pendingSamples += pcm.length
    }
    checkLimit(s)
  }

  /** Laufzeit nachführen, 30 s vorher warnen, bei der Grenze sauber stoppen. */
  function checkLimit(s: Session): void {
    const seconds = s.samplesCaptured / s.outputRate
    if (Math.floor(seconds) !== capturedSeconds.value) capturedSeconds.value = Math.floor(seconds)
    if (s.stopping) return
    if (seconds >= s.maxSeconds) {
      s.limit = s.maxSeconds < s.configMaxSeconds ? 'DAILY_LIMIT' : 'LIMIT'
      stopSession(s, true)
      return
    }
    if (
      !s.warned &&
      s.maxSeconds > VOICE_WARN_BEFORE_SECONDS * 2 &&
      seconds >= s.maxSeconds - VOICE_WARN_BEFORE_SECONDS
    ) {
      s.warned = true
      notice.value = { kind: 'info', text: VOICE_HALF_MINUTE_MESSAGE }
    }
  }

  function onAudio(s: Session, samples: Float32Array): void {
    if (s.finished || s.audioReleased || !s.downsampler) return
    send(s, s.downsampler.processToPcm(samples))
  }

  /** Von aussen unterbrochen: sofort sauber beenden, der bisherige Text bleibt. */
  function interrupt(s: Session, reason: string): void {
    if (s.finished || s.stopping) return
    s.interruption = reason
    stopSession(s, false)
  }

  async function startCapture(s: Session, Ctor: AudioContextCtor): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })
    s.stream = stream
    if (s.finished) {
      releaseAudio(s)
      return
    }
    s.micReady = true

    const track = stream.getAudioTracks()[0]
    const trackRate = track?.getSettings().sampleRate
    // iOS stellt beim Öffnen des Mikrofons die Hardware oft um (etwa auf
    // 48 kHz); ein vorher angelegter Kontext bliebe auf der alten Rate und
    // verzerrt den Ton. Dann neu anlegen – mit laufender Aufnahme darf er
    // auch ohne Geste starten.
    if (typeof trackRate === 'number' && trackRate > 0 && trackRate !== s.context.sampleRate) {
      void s.context.close().catch(() => undefined)
      s.context = new Ctor()
    }

    if (track) track.onended = () => interrupt(s, VOICE_INTERRUPTED_MESSAGE)
    try {
      await buildGraph(s, stream)
    } catch (cause) {
      if (s.finished) return
      throw new AudioSetupError(cause)
    }
  }

  async function createCaptureNode(s: Session): Promise<AudioNode | null> {
    if (s.context.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        await s.context.audioWorklet.addModule(
          `${import.meta.env.BASE_URL}dictation-voice-worklet.js`,
        )
        if (s.finished) return null
        const node = new AudioWorkletNode(s.context, 'dictation-voice-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
        })
        node.port.onmessage = (event: MessageEvent<Float32Array | string>) => {
          if (event.data === 'flushed') s.onFlushed?.()
          else if (event.data instanceof Float32Array) onAudio(s, event.data)
        }
        return node
      } catch {
        // Modul liess sich nicht laden (alter Cache, CSP, Netz): Rückfall unten.
        if (s.finished) return null
      }
    }
    // Rückfall für Browser ohne (funktionierendes) AudioWorklet.
    const node = s.context.createScriptProcessor(4096, 1, 1)
    node.onaudioprocess = (event) =>
      onAudio(s, new Float32Array(event.inputBuffer.getChannelData(0)))
    return node
  }

  async function buildGraph(s: Session, stream: MediaStream): Promise<void> {
    if (s.context.state !== 'running') {
      await Promise.race([s.context.resume().catch(() => undefined), delay(RESUME_TIMEOUT_MS)])
    }
    if (s.finished) return
    if (s.context.state !== 'running') throw new Error('AudioContext läuft nicht')

    s.outputRate = captureRate(s.context.sampleRate)
    s.downsampler = new Downsampler(s.context.sampleRate, s.outputRate)
    s.source = s.context.createMediaStreamSource(stream)
    // Stummer Ausgang: manche Browser verarbeiten nur, was am Ziel hängt.
    s.sink = s.context.createGain()
    s.sink.gain.value = 0
    s.sink.connect(s.context.destination)

    const capture = await createCaptureNode(s)
    if (s.finished || !capture) return
    s.capture = capture
    s.source.connect(s.capture)
    s.capture.connect(s.sink)

    // iOS meldet einen Unterbruch (Anruf, Siri, Sperre) als `interrupted`,
    // andere Browser als `suspended`.
    s.context.onstatechange = () => {
      if (s.context.state !== 'running') interrupt(s, VOICE_INTERRUPTED_MESSAGE)
    }
  }

  /** Ton und Kontext laufen noch (sonst lohnt kein KeepAlive mehr). */
  function audioAlive(s: Session): boolean {
    if (s.context.state !== 'running') return false
    return (s.stream?.getAudioTracks() ?? []).some((t) => t.readyState === 'live')
  }

  function openSocket(s: Session, grant: VoiceGrant, keyterms: readonly string[]): void {
    const socket = new WebSocket(
      buildListenUrl({ sampleRate: s.outputRate, keyterms }),
      listenProtocols(grant.accessToken),
    )
    socket.binaryType = 'arraybuffer'
    s.socket = socket

    socket.onopen = () => {
      if (s.finished) return
      s.opened = true
      s.openedAt = now()
      if (s.retriedWithoutKeyterms) keytermsRejected = true
      if (!s.stopping) phase.value = 'listening'
      for (const chunk of s.pending) {
        socket.send(chunk)
        s.samplesSent += chunk.length
      }
      s.pending = []
      s.pendingSamples = 0
      s.lastSentAt = now()
      s.keepAlive = setInterval(() => {
        if (socket.readyState !== WebSocket.OPEN || s.stopping) return
        // Wächter, falls ein Unterbruch kein Ereignis auslöste: kein
        // KeepAlive für eine tote Aufnahme, die sonst weiter kostet.
        // Ebenso, wenn das Worklet keinen Ton mehr liefert.
        if (!audioAlive(s) || now() - s.lastCapturedAt >= STALL_MS) {
          interrupt(s, VOICE_INTERRUPTED_MESSAGE)
          return
        }
        // Grenze nach der Uhr, falls die Zählung des Tons je hängen bliebe.
        if (now() - s.openedAt >= (s.maxSeconds + CLOCK_GRACE_SECONDS) * 1_000) {
          s.limit = s.maxSeconds < s.configMaxSeconds ? 'DAILY_LIMIT' : 'LIMIT'
          stopSession(s, true)
          return
        }
        if (now() - s.lastSentAt >= KEEP_ALIVE_INTERVAL_MS) {
          socket.send(JSON.stringify({ type: 'KeepAlive' }))
          s.lastSentAt = now()
        }
      }, 1_000)
      // Schon gestoppt, während die Verbindung aufging (Tipp auf «Abbrechen» kam zu spät).
      if (s.stopping) closeOpenSocket(s, socket)
    }

    socket.onmessage = (event: MessageEvent) => {
      if (typeof event.data !== 'string') return
      const message = parseListenMessage(event.data)
      if (!message) return
      if (message.type === 'Results') {
        const before = s.transcript.finals.length
        s.transcript = applyResult(s.transcript, message.result)
        if (s.transcript.finals.length > before) {
          options.onFinal(s.transcript.finals[s.transcript.finals.length - 1]!)
        }
        if (!s.finished) interim.value = s.transcript.interim
      } else if (message.type === 'Metadata') {
        if (message.duration !== null) s.billedSeconds = message.duration
      }
      // `Error`: Deepgram schliesst danach; die Meldung kommt aus `closeMessage`.
    }

    socket.onclose = (event: CloseEvent) => {
      // Rückfall ohne Stichwörter (5.4): Eine Ablehnung (HTTP 400) ist im
      // Browser nicht von einem Netzfehler zu unterscheiden.
      if (
        !s.opened &&
        !s.stopping &&
        !s.finished &&
        keyterms.length > 0 &&
        !s.retriedWithoutKeyterms
      ) {
        s.retriedWithoutKeyterms = true
        console.warn(
          'Diktat mit Mikrofon: Verbindung mit Stichwörtern scheiterte, neuer Versuch ohne.',
        )
        try {
          openSocket(s, grant, [])
        } catch {
          finish(s, VOICE_CONNECT_FAILED_MESSAGE)
        }
        return
      }
      const failure = closeMessage({
        code: event.code,
        reason: event.reason,
        opened: s.opened,
        stopping: s.stopping,
      })
      if (failure)
        console.warn(`Diktat mit Mikrofon: Verbindung geschlossen (${closeDetail(event)}).`)
      finish(s, failure)
    }
  }

  /**
   * Eine Aufnahme starten. **Synchron im Tipp aufrufen** (AudioContext auf
   * iOS). `maxSeconds` ist die erlaubte Dauer laut Status (bis die
   * Token-Antwort sie genau sagt), `configMaxSeconds` die Grenze laut
   * Konfiguration.
   */
  function start(limits: { maxSeconds: number; configMaxSeconds: number }): boolean {
    if (session) return false
    notice.value = null
    interim.value = ''
    capturedSeconds.value = 0
    maxSeconds.value = limits.maxSeconds

    if (!voiceSupported()) {
      notice.value = { kind: 'error', text: INSECURE_CONTEXT_MESSAGE }
      return false
    }
    if (navigator.onLine === false) {
      notice.value = { kind: 'error', text: VOICE_OFFLINE_MESSAGE }
      return false
    }
    const Ctor = audioContextCtor()
    if (!Ctor) {
      notice.value = {
        kind: 'error',
        text: 'Dieser Browser kann keinen Ton verarbeiten (kein AudioContext).',
      }
      return false
    }

    // Im Tipp anlegen und anstossen: iOS lässt ihn sonst stumm.
    const context = new Ctor()
    void context.resume().catch(() => undefined)
    const s: Session = {
      context,
      stream: null,
      source: null,
      capture: null,
      sink: null,
      socket: null,
      downsampler: null,
      outputRate: captureRate(context.sampleRate),
      pending: [],
      pendingSamples: 0,
      samplesSent: 0,
      samplesCaptured: 0,
      billedSeconds: null,
      transcript: emptyTranscript(),
      grant: null,
      maxSeconds: limits.maxSeconds,
      configMaxSeconds: limits.configMaxSeconds,
      warned: false,
      limit: null,
      retriedWithoutKeyterms: false,
      opened: false,
      stopping: false,
      finished: false,
      cancelled: false,
      leaving: false,
      audioReleased: false,
      interruption: null,
      micReady: false,
      lastSentAt: now(),
      lastCapturedAt: now(),
      openedAt: 0,
      keepAlive: null,
      finishTimer: null,
      onFlushed: null,
      wakeLock: null,
    }
    session = s
    requestWakeLock(s)
    phase.value = 'microphone'
    void run(s, Ctor)
    return true
  }

  async function run(s: Session, Ctor: AudioContextCtor): Promise<void> {
    try {
      await startCapture(s, Ctor)
    } catch (e) {
      finish(
        s,
        e instanceof AudioSetupError ? VOICE_AUDIO_SETUP_MESSAGE : microphoneErrorMessage(e),
      )
      return
    }
    if (s.finished) return

    phase.value = 'connecting'
    let grant: VoiceGrant
    try {
      grant = await options.fetchToken()
    } catch (e) {
      finish(s, e instanceof ApiError ? e.message : VOICE_SERVER_UNREACHABLE_MESSAGE)
      return
    }
    s.grant = grant
    // Inzwischen gestoppt: nie verbunden, also 0 Sekunden melden.
    if (s.finished) {
      report(s)
      return
    }
    s.maxSeconds = grant.maxSeconds
    maxSeconds.value = grant.maxSeconds
    if (grant.maxSeconds < s.configMaxSeconds) {
      notice.value = { kind: 'info', text: voiceShortenedMessage(grant.maxSeconds) }
    }
    checkLimit(s)
    if (s.stopping) return

    try {
      openSocket(s, grant, keytermsRejected ? [] : grant.keyterms)
    } catch {
      finish(s, VOICE_CONNECT_FAILED_MESSAGE)
    }
  }

  /** Den halb vollen Block aus dem Worklet holen (höchstens `FLUSH_TIMEOUT_MS`). */
  function flushCapture(s: Session): Promise<void> {
    const node = s.capture
    if (!node || !('port' in node)) return Promise.resolve()
    return new Promise((resolve) => {
      const timer = setTimeout(done, FLUSH_TIMEOUT_MS)
      function done(): void {
        clearTimeout(timer)
        s.onFlushed = null
        resolve()
      }
      s.onFlushed = done
      ;(node as AudioWorkletNode).port.postMessage('flush')
    })
  }

  /** Mikrofon aus (Anzeige im Browser verschwindet), dann abschliessen. */
  function closeOpenSocket(s: Session, socket: WebSocket): void {
    if (s.finished) return
    releaseAudio(s)
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'CloseStream' }))
    }
  }

  function stopSession(s: Session, flush: boolean): void {
    if (s.stopping || s.finished) return
    s.stopping = true

    const socket = s.socket
    if (!socket || !s.opened) {
      // Noch nicht verbunden: gar nicht erst verbinden (keine Kosten). Die
      // laufenden Schritte in `run()` sehen `finished` und hören auf.
      finish(s, null)
      return
    }
    phase.value = 'finishing'
    s.finishTimer = setTimeout(
      () => finish(s, 'Die Spracherkennung hat nach dem Stopp nicht rechtzeitig abgeschlossen.'),
      FINISH_TIMEOUT_MS,
    )
    // Beim Unterbruch nicht warten: die Seite kann gleich eingefroren werden.
    if (flush) void flushCapture(s).then(() => closeOpenSocket(s, socket))
    else closeOpenSocket(s, socket)
  }

  /** «Stopp»: sauber beenden, der letzte Text kommt noch. */
  function stop(): void {
    if (session) stopSession(session, true)
  }

  /** Sofort alles schliessen, ohne zu warten (Seite wird verlassen). */
  function dispose(leaving = true): void {
    const s = session
    if (!s) return
    s.stopping = true
    s.leaving = leaving
    if (s.socket?.readyState === WebSocket.OPEN) {
      try {
        s.socket.send(JSON.stringify({ type: 'CloseStream' }))
      } catch {
        // egal
      }
    }
    finish(s, null)
  }

  /** Sofort beenden und den Text verwerfen (Abschnitt verworfen, abgemeldet). */
  function cancel(): void {
    const s = session
    if (!s) return
    s.cancelled = true
    dispose(false)
  }

  function clearNotice(): void {
    notice.value = null
  }

  const onPageHide = () => dispose(true)
  // App-Wechsel oder Sperre lösen kein `pagehide` aus, nur `visibilitychange`.
  // Erst ab offenem Mikrofon: Die Freigabe-Abfrage selbst soll nicht abbrechen.
  const onVisibilityChange = () => {
    const s = session
    if (document.visibilityState === 'hidden' && s && s.micReady) {
      interrupt(s, VOICE_INTERRUPTED_MESSAGE)
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onPageHide)
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      window.removeEventListener('pagehide', onPageHide)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      dispose(true)
    })
  }

  return {
    phase,
    interim,
    capturedSeconds,
    maxSeconds,
    notice,
    start,
    stop,
    cancel,
    dispose,
    clearNotice,
  }
}

export type DictationVoiceEngine = ReturnType<typeof useDictationVoice>
