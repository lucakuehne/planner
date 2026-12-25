import { type DictationWireEntry } from './dictation-model-schema'

/**
 * Ein falsches Anthropic für Tests: ein `fetch`, das vorbereitete HTTP-Antworten
 * liefert und jeden Aufruf festhält (`docs/spec-diktat.md`, 2.3, 7.3, 7.4).
 *
 * Kein Netz, kein echter Schlüssel. Der echte SDK-Client läuft damit
 * unverändert (Kopfzeilen, Fehlerklassen, Timeout), nur die Leitung ist
 * falsch. Unit-Tests importieren diese Datei direkt; API-Tests über
 * `backend/test/fake-anthropic.ts` (dort nur weitergereicht, weil Dateien
 * unter `src` nichts aus `test` importieren dürfen).
 *
 * Wird ein Aufruf gestellt, für den keine Antwort vorbereitet ist, wirft das
 * `fetch` `FakeAnthropicExhaustedError` (das SDK meldet es als
 * Verbindungsfehler) und zählt ihn in `unexpectedCalls`.
 */

export const FAKE_ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages'

export interface FakeAnthropicCall {
  url: string
  method: string
  headers: Headers
  /** Der Request-Körper als Text (für die Suche nach Titeln). */
  bodyText: string
  /** Der Request-Körper als JSON, `null`, wenn er keines war. */
  body: Record<string, unknown> | null
}

/** Eine vorbereitete Antwort: liefert eine `Response` oder wirft wie ein `fetch`. */
export type FakeAnthropicReply = (call: FakeAnthropicCall, init?: RequestInit) => Promise<Response>

export class FakeAnthropicExhaustedError extends Error {
  constructor() {
    super('Fake-Anthropic: keine Antwort vorbereitet.')
    this.name = 'FakeAnthropicExhaustedError'
  }
}

export class FakeAnthropic {
  readonly calls: FakeAnthropicCall[] = []
  unexpectedCalls = 0
  private readonly queue: FakeAnthropicReply[] = []
  private fallback: FakeAnthropicReply | null = null

  /** Antworten in dieser Reihenfolge, je eine pro Aufruf. */
  reply(...replies: FakeAnthropicReply[]): this {
    this.queue.push(...replies)
    return this
  }

  /** Antwort für jeden Aufruf, wenn die Reihe leer ist (`null` = keine). */
  always(reply: FakeAnthropicReply | null): this {
    this.fallback = reply
    return this
  }

  /** Noch nicht abgeholte Antworten. */
  get pending(): number {
    return this.queue.length
  }

  reset(): void {
    this.calls.length = 0
    this.queue.length = 0
    this.fallback = null
    this.unexpectedCalls = 0
  }

  /** Alle Request-Körper hintereinander (für «enthält keinen Titel …»). */
  allBodies(): string {
    return this.calls.map((call) => call.bodyText).join('\n')
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    const bodyText = typeof init?.body === 'string' ? init.body : ''
    let body: Record<string, unknown> | null = null
    try {
      const parsed: unknown = JSON.parse(bodyText)
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>
    } catch {
      body = null
    }
    const call: FakeAnthropicCall = {
      url,
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      bodyText,
      body,
    }
    this.calls.push(call)
    const next = this.queue.shift() ?? this.fallback
    if (!next) {
      this.unexpectedCalls += 1
      throw new FakeAnthropicExhaustedError()
    }
    return next(call, init)
  }
}

// ── Bausteine für Antworten ──────────────────────────────────────────────────

let counter = 0
const nextId = (prefix: string) => `${prefix}_fake_${(counter += 1)}`

/** Ein Eintrag der Wire-Form mit allen Platzhaltern; `partial` überschreibt. */
export function wireEntry(partial: Partial<DictationWireEntry> = {}): DictationWireEntry {
  return {
    kind: 'UNKNOWN',
    title: '',
    fragment: '',
    unsure: [],
    recognitionFixes: [],
    tags: [],
    note: '',
    recurrence: '',
    dates: [],
    times: [],
    durationMinutes: 0,
    allDay: false,
    showAsFree: false,
    location: '',
    quantity: '',
    places: [],
    shipmentType: 'NONE',
    merchant: '',
    pickupPlace: '',
    tracking: '',
    changeOp: 'NONE',
    targetKind: 'NONE',
    targetTitle: '',
    targetPlace: '',
    shiftMinutes: 0,
    removePlaces: [],
    steps: [],
    stepsInOrder: false,
    stepWaits: [],
    ...partial,
  }
}

/**
 * Ein Änderungswunsch an Bestehendem (`kind` CHANGE) mit Platzhaltern für
 * alle übrigen Felder (`docs/spec-diktat-aendern.md`, 9.1).
 */
export function changeEntry(
  partial: Partial<DictationWireEntry> & Pick<DictationWireEntry, 'changeOp' | 'targetTitle'>,
): DictationWireEntry {
  return wireEntry({ kind: 'CHANGE', ...partial })
}

export type FakeContentBlock =
  { type: 'text'; text: string } | { type: 'thinking'; thinking: string; signature: string }

export interface FakeMessageOptions {
  content?: FakeContentBlock[]
  stopReason?: string | null
  stopDetails?: { type: string; category: string | null; explanation?: string | null } | null
  usage?: { input_tokens: number; output_tokens: number }
  requestId?: string
  model?: string
}

function json(status: number, body: unknown, requestId: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'request-id': requestId },
  })
}

/** Eine Antwort mit Status 200 (Form der Messages-API). */
export function messageReply(options: FakeMessageOptions = {}): FakeAnthropicReply {
  return async (call) => {
    const requestId = options.requestId ?? nextId('req')
    const model =
      options.model ?? (typeof call.body?.model === 'string' ? call.body.model : 'claude-test')
    return json(
      200,
      {
        id: nextId('msg'),
        type: 'message',
        role: 'assistant',
        model,
        content: options.content ?? [{ type: 'text', text: '{"entries":[]}' }],
        stop_reason: options.stopReason === undefined ? 'end_turn' : options.stopReason,
        stop_sequence: null,
        stop_details: options.stopDetails ?? null,
        usage: options.usage ?? { input_tokens: 1200, output_tokens: 300 },
      },
      requestId,
    )
  }
}

/** Gültige Antwort mit diesen Einträgen (Wire-Form, Platzhalter ergänzt). */
export function entriesReply(
  entries: ReadonlyArray<Partial<DictationWireEntry>>,
  options: Omit<FakeMessageOptions, 'content'> & { thinkingFirst?: boolean } = {},
): FakeAnthropicReply {
  const text = JSON.stringify({ entries: entries.map((entry) => wireEntry(entry)) })
  const content: FakeContentBlock[] = options.thinkingFirst
    ? [
        { type: 'thinking', thinking: 'Erfundene Überlegung.', signature: 'sig' },
        { type: 'text', text },
      ]
    : [{ type: 'text', text }]
  return messageReply({ ...options, content })
}

/** Absage mit `stop_details`. */
export function refusalReply(category: string | null = 'cyber'): FakeAnthropicReply {
  return messageReply({
    stopReason: 'refusal',
    stopDetails: { type: 'refusal', category, explanation: null },
    content: [],
  })
}

/** Am Deckel abgeschnitten, mit unvollständigem JSON. */
export function maxTokensReply(): FakeAnthropicReply {
  return messageReply({
    stopReason: 'max_tokens',
    content: [{ type: 'text', text: '{"entries":[{"kind":"TASK","title":"Abgeschni' }],
    usage: { input_tokens: 1200, output_tokens: 8000 },
  })
}

/** Fehlerantwort der API, etwa `errorReply(429, 'rate_limit_error')`. */
export function errorReply(
  status: number,
  type: string,
  options: { errorCode?: string; message?: string; requestId?: string } = {},
): FakeAnthropicReply {
  return async () => {
    const requestId = options.requestId ?? nextId('req')
    return json(
      status,
      {
        type: 'error',
        error: {
          type,
          message: options.message ?? 'Erfundener Fehler.',
          ...(options.errorCode ? { details: { error_code: options.errorCode } } : {}),
        },
        request_id: requestId,
      },
      requestId,
    )
  }
}

/** Verbindungsfehler wie von undici: `TypeError('fetch failed')` mit Ursache samt `code`. */
export function connectionErrorReply(code = 'ECONNREFUSED'): FakeAnthropicReply {
  return async () => {
    const cause = Object.assign(new Error(`connect ${code} 192.0.2.1:443`), { code })
    throw new TypeError('fetch failed', { cause })
  }
}

/** Antwortet nie; bricht erst ab, wenn das SDK abbricht (Timeout des Clients). */
export function hangingReply(): FakeAnthropicReply {
  return (_call, init) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal
      if (!signal) return
      const abort = () =>
        reject(signal.reason ?? new DOMException('Der Vorgang wurde abgebrochen.', 'AbortError'))
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    })
}
