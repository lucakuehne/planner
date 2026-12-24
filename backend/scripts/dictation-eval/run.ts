import { mkdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import { loadDotEnv } from '../../src/config/load-dotenv'
import {
  dictationJsonSchema,
  dictationWireSchema,
  toFlatOutput,
} from '../../src/dictation/dictation-model-schema'
import {
  buildDictationRequest,
  DICTATION_MAX_TOKENS,
  DICTATION_SYSTEM_PROMPT,
} from '../../src/dictation/dictation-prompt'
import {
  average,
  type CallErrorRecord,
  type CaseResult,
  contextOf,
  contextShops,
  costOf,
  EVAL_MODEL,
  type EvalCase,
  type EvalDataset,
  fileTimestamp,
  loadDataset,
  median,
  PRICE_INPUT_PER_MTOK,
  PRICE_OUTPUT_PER_MTOK,
  RESULTS_DIR,
  type RunFile,
  type UsageRecord,
} from './eval-common'

/**
 * Messreihe Diktat-Erfassung (Paket 0, docs/entwurf-diktat.md, Entscheid 22).
 *
 * Standard ist der TROCKENLAUF: Er baut die Requests, schätzt Tokens und
 * Kosten und beendet sich, ohne den SDK-Client überhaupt zu erzeugen. Zur
 * Sicherheit ist `fetch` im Trockenlauf ausserdem durch eine Falle ersetzt.
 *
 * Echte Aufrufe nur mit BEIDEM: Flag `--live` und Umgebungsvariable
 * `DICTATION_EVAL_CONFIRM=yes` aus der Shell (nicht aus der .env). Die Aufrufe
 * laufen nacheinander, ohne Wiederholung, mit hartem Kostendeckel.
 *
 * Optionen: --live, --only=id1,id2, --limit=N, --max-usd=0.90 (höchstens 0.95), --full (im
 * Trockenlauf Systemtext und Schema ungekürzt zeigen).
 */

const DEFAULT_MAX_USD = 0.9
/**
 * Freigabe «unter 1 Dollar». Der Deckel wird VOR jedem Aufruf mit dem
 * Höchstwert dieses Aufrufs geprüft, die Summe bleibt also unter dem Deckel.
 */
const MAX_ALLOWED_USD = 0.95
/** Annahme für die Antwortlänge im Trockenlauf. */
const ASSUMED_OUTPUT_TOKENS = 1200
const CHARS_PER_TOKEN = 3.5
/** Nach so vielen Fehlern in Folge bricht der Lauf ab. */
const MAX_CONSECUTIVE_ERRORS = 3

interface Options {
  live: boolean
  only: string[] | null
  limit: number | null
  maxUsd: number
  full: boolean
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    live: false,
    only: null,
    limit: null,
    maxUsd: DEFAULT_MAX_USD,
    full: false,
  }
  for (const arg of argv) {
    if (arg === '--') continue
    if (arg === '--live') options.live = true
    else if (arg === '--full') options.full = true
    else if (arg.startsWith('--only=')) {
      options.only = arg
        .slice('--only='.length)
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    } else if (arg.startsWith('--limit=')) {
      const n = Number(arg.slice('--limit='.length))
      if (!Number.isInteger(n) || n < 1) throw new Error(`--limit braucht eine ganze Zahl ≥ 1`)
      options.limit = n
    } else if (arg.startsWith('--max-usd=')) {
      const usd = Number(arg.slice('--max-usd='.length))
      if (!Number.isFinite(usd) || usd <= 0 || usd > MAX_ALLOWED_USD) {
        throw new Error(
          `--max-usd muss grösser als 0 und höchstens ${MAX_ALLOWED_USD.toFixed(2)} sein (Freigabe: unter 1 Dollar)`,
        )
      }
      options.maxUsd = usd
    } else {
      throw new Error(`Unbekannte Option: ${arg}`)
    }
  }
  return options
}

function selectCases(dataset: EvalDataset, options: Options): EvalCase[] {
  let cases = dataset.cases
  if (options.only) {
    const unknown = options.only.filter((id) => !cases.some((c) => c.id === id))
    if (unknown.length > 0) throw new Error(`Unbekannte Fall-IDs: ${unknown.join(', ')}`)
    cases = cases.filter((c) => options.only!.includes(c.id))
  }
  if (options.limit !== null) cases = cases.slice(0, options.limit)
  return cases
}

function requestFor(dataset: EvalDataset, evalCase: EvalCase) {
  const context = contextOf(dataset, evalCase)
  const request = buildDictationRequest({
    text: evalCase.text,
    dictatedAt: new Date(context.dictatedAt),
    shops: contextShops(context),
    tags: context.tags,
    model: EVAL_MODEL,
  })
  // Nur in der Messreihe: Die 30 Aufrufe folgen dicht aufeinander, die feste
  // Anleitung wird also zwischengespeichert (5 Minuten) und danach zu einem
  // Zwanzigstel gelesen. Sonst sprengt die Reihe den Rahmen von 1 Dollar.
  // Die Kosten ohne Cache rechnet die Auswertung aus den Tokens zurück.
  const system =
    typeof request.system === 'string'
      ? [
          {
            type: 'text' as const,
            text: request.system,
            cache_control: { type: 'ephemeral' as const },
          },
        ]
      : request.system
  return { ...request, system }
}

/** Zeichen, die als Eingabe zählen: System, Nachrichten, Schema. */
function inputChars(request: Anthropic.MessageCreateParamsNonStreaming) {
  const system =
    typeof request.system === 'string'
      ? request.system.length
      : (request.system ?? []).reduce((sum, block) => sum + block.text.length, 0)
  const messages = request.messages.reduce(
    (sum, message) => sum + (typeof message.content === 'string' ? message.content.length : 0),
    0,
  )
  const schema = JSON.stringify(request.output_config?.format?.schema ?? {}).length
  return { system, messages, schema }
}

const usd = (value: number, digits = 4) => `$${value.toFixed(digits)}`

/** Geschätzte Eingabetokens eines Requests (Zeichen / 3.5, mit Schema). */
function estimatedInputTokens(request: Anthropic.MessageCreateParamsNonStreaming): number {
  const chars = inputChars(request)
  return (chars.system + chars.messages + chars.schema) / CHARS_PER_TOKEN
}

/**
 * Höchstkosten eines Aufrufs: Antwort am Deckel von max_tokens, Eingabe als
 * Schätzung oder, falls grösser, 10 % über der grössten bisher gemessenen.
 */
function worstCasePerCall(
  request: Anthropic.MessageCreateParamsNonStreaming,
  maxObservedInputTokens = 0,
): number {
  const input = Math.max(estimatedInputTokens(request), maxObservedInputTokens * 1.1)
  return (input * PRICE_INPUT_PER_MTOK + DICTATION_MAX_TOKENS * PRICE_OUTPUT_PER_MTOK) / 1_000_000
}

/**
 * Wortfolgen aus dem Datensatz, die wörtlich in der Anleitung stehen. Die
 * Beispiele der Anleitung sollen die Regeln zeigen, nicht die Testfälle
 * vorwegnehmen; sonst misst die Reihe Abschreiben statt Verallgemeinern.
 */
const OVERLAP_WORDS = 4

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
}

function promptOverlaps(cases: EvalCase[]): { id: string; phrases: string[] }[] {
  const promptWords = words(DICTATION_SYSTEM_PROMPT)
  const promptGrams = new Set<string>()
  for (let i = 0; i + OVERLAP_WORDS <= promptWords.length; i++) {
    promptGrams.add(promptWords.slice(i, i + OVERLAP_WORDS).join(' '))
  }
  const hits: { id: string; phrases: string[] }[] = []
  for (const evalCase of cases) {
    const caseWords = words(evalCase.text)
    const phrases = new Set<string>()
    for (let i = 0; i + OVERLAP_WORDS <= caseWords.length; i++) {
      const gram = caseWords.slice(i, i + OVERLAP_WORDS).join(' ')
      if (promptGrams.has(gram)) phrases.add(gram)
    }
    if (phrases.size > 0) hits.push({ id: evalCase.id, phrases: [...phrases] })
  }
  return hits
}

/** Geschätzte Tokens für den Inhalt eines Eintrags über die Platzhalter hinaus. */
const ENTRY_CONTENT_TOKENS = 40
/** Geschätzte Tokens pro Antwort für Rahmen und kurzes Denken. */
const OUTPUT_OVERHEAD_TOKENS = 300

/** Länge eines Eintrags, der in jedem Feld nur den Platzhalter trägt (kompaktes JSON). */
function placeholderEntryChars(): number {
  type Node = {
    type?: string
    enum?: unknown[]
    properties?: Record<string, Node>
    items?: Node
  }
  const placeholder = (node: Node): unknown => {
    switch (node.type) {
      case 'string':
        return node.enum ? 'NONE' : ''
      case 'integer':
      case 'number':
        return 0
      case 'boolean':
        return false
      case 'array':
        return []
      default:
        return Object.fromEntries(
          Object.entries(node.properties ?? {}).map(([key, child]) => [key, placeholder(child)]),
        )
    }
  }
  const root = dictationJsonSchema() as Node
  const entry = root.properties?.entries?.items ?? {}
  return JSON.stringify(placeholder(entry)).length
}

/**
 * Grösse des Schemas an die KI (`docs/spec-diktat-aendern.md`, 17.3): Die
 * Grammatik von Structured Outputs wächst mit wiederholten Objekten; das
 * erste Schema scheiterte mit «The compiled grammar is too large».
 */
export function schemaSize(): {
  chars: number
  entryProperties: number
  objects: number
  enumValues: number
} {
  type SchemaNode = {
    type?: string
    enum?: unknown[]
    properties?: Record<string, SchemaNode>
    items?: SchemaNode
  }
  const root = dictationJsonSchema() as SchemaNode
  let objects = 0
  let enumValues = 0
  const walk = (node: SchemaNode) => {
    if (node.type === 'object') objects += 1
    if (Array.isArray(node.enum)) enumValues += node.enum.length
    for (const child of Object.values(node.properties ?? {})) walk(child)
    if (node.items) walk(node.items)
  }
  walk(root)
  const entry = root.properties?.entries?.items
  return {
    chars: JSON.stringify(root).length,
    entryProperties: Object.keys(entry?.properties ?? {}).length,
    objects,
    enumValues,
  }
}

// ── Trockenlauf ─────────────────────────────────────────────────────────────

function installNetworkTrap(): void {
  const trap = () => {
    throw new Error('Trockenlauf: Netzwerkzugriff ist gesperrt.')
  }
  globalThis.fetch = trap as unknown as typeof fetch
}

function dryRun(
  dataset: EvalDataset,
  cases: EvalCase[],
  options: Options,
  keySource: KeySource,
): void {
  installNetworkTrap()

  console.log('TROCKENLAUF: kein Client, kein Netzwerk.')
  console.log(`Modell: ${EVAL_MODEL}`)
  const own = dataset.cases.filter((c) => c.context).length
  console.log(
    `Fälle: ${cases.length} (Datensatz: ${dataset.cases.length}, davon ${own} eigene aus dataset.local.json)`,
  )
  console.log(`ANTHROPIC_API_KEY vorhanden: ${keySource === 'fehlt' ? 'nein' : 'ja'}`)
  console.log(`Schlüssel aus: ${keySource}`)
  if (keySource === 'Umgebung') {
    console.log(
      '  --live verweigert: Der Schlüssel muss aus der .env kommen (Variable in der Shell entfernen).',
    )
  }
  const overlaps = promptOverlaps(cases)
  console.log(
    `Wortfolgen (≥ ${OVERLAP_WORDS} Wörter) aus dem Datensatz in der Anleitung: ${overlaps.length === 0 ? 'keine' : `${overlaps.length} Fälle`}`,
  )
  for (const hit of overlaps) console.log(`  ${hit.id}: «${hit.phrases.join('», «')}»`)
  console.log('')

  const first = cases[0]
  if (!first) {
    console.log('Keine Fälle ausgewählt.')
    return
  }

  const firstRequest = requestFor(dataset, first)
  const shown = options.full
    ? firstRequest
    : {
        ...firstRequest,
        system: `${DICTATION_SYSTEM_PROMPT.slice(0, 300)} … [gekürzt, ${DICTATION_SYSTEM_PROMPT.length} Zeichen]`,
        output_config: {
          ...firstRequest.output_config,
          format: {
            type: 'json_schema',
            schema: `[JSON-Schema, ${JSON.stringify(dictationJsonSchema()).length} Zeichen; --full zeigt es]`,
          },
        },
      }
  console.log(`Request-Body Fall 1 (${first.id}):`)
  console.log(JSON.stringify(shown, null, 2))
  console.log('')

  const schemaChars = JSON.stringify(dictationJsonSchema()).length
  console.log(
    `JSON-Schema: ${schemaChars} Zeichen, etwa ${Math.round(schemaChars / CHARS_PER_TOKEN)} Tokens (Zeichen / ${CHARS_PER_TOKEN})`,
  )
  const size = schemaSize()
  console.log(
    `Schemagrösse: ${size.chars} Zeichen, ${size.entryProperties} Eigenschaften je Eintrag, ${size.objects} Objekte, ${size.enumValues} Enum-Werte (Messreihe 02.12.2026: 2210/21/5/46; die erste, gescheiterte Fassung hatte rund 5900 Zeichen)`,
  )
  console.log(
    `Systemtext: ${DICTATION_SYSTEM_PROMPT.length} Zeichen, etwa ${Math.round(DICTATION_SYSTEM_PROMPT.length / CHARS_PER_TOKEN)} Tokens`,
  )
  console.log('')

  console.log('Geschätzte Eingabe pro Fall (Zeichen / 3.5; mit Schema | ohne Schema):')
  let totalWithSchema = 0
  let totalWithoutSchema = 0
  for (const evalCase of cases) {
    const chars = inputChars(requestFor(dataset, evalCase))
    const withSchema = Math.round((chars.system + chars.messages + chars.schema) / CHARS_PER_TOKEN)
    const withoutSchema = Math.round((chars.system + chars.messages) / CHARS_PER_TOKEN)
    totalWithSchema += withSchema
    totalWithoutSchema += withoutSchema
    console.log(`  ${evalCase.id.padEnd(34)} ${String(withSchema).padStart(6)} | ${withoutSchema}`)
  }
  const unclear = cases.filter((evalCase) => evalCase.checkByHand?.length)
  if (unclear.length > 0) {
    console.log('')
    console.log('Eigene Fälle, von Hand prüfen (ergänzt, vielleicht nie gesagt):')
    for (const { id, checkByHand } of unclear) console.log(`  ${id} ${checkByHand!.join(' | ')}`)
  }

  const outputTokens = ASSUMED_OUTPUT_TOKENS * cases.length
  const cost = (input: number) =>
    (input * PRICE_INPUT_PER_MTOK + outputTokens * PRICE_OUTPUT_PER_MTOK) / 1_000_000
  const worstCase = Math.max(...cases.map((c) => worstCasePerCall(requestFor(dataset, c))))

  console.log('')
  console.log(
    `Eingabe gesamt: etwa ${totalWithSchema} Tokens mit Schema (Ø ${Math.round(totalWithSchema / cases.length)}), ${totalWithoutSchema} ohne`,
  )
  console.log(
    `Ausgabe angenommen: ${ASSUMED_OUTPUT_TOKENS} Tokens pro Fall, ${outputTokens} gesamt`,
  )
  console.log(
    `Geschätzte Kosten (${PRICE_INPUT_PER_MTOK} $/M Eingabe, ${PRICE_OUTPUT_PER_MTOK} $/M Ausgabe): ${usd(cost(totalWithSchema))} mit Schema, ${usd(cost(totalWithoutSchema))} ohne Schema als Eingabe`,
  )
  // Zweite Schätzung: Jeder Eintrag trägt alle Felder mit Platzhaltern.
  const entryTokens = Math.round(placeholderEntryChars() / CHARS_PER_TOKEN) + ENTRY_CONTENT_TOKENS
  const expectedEntries = cases.reduce((sum, c) => sum + c.expected.entries.length, 0)
  const outputByEntries = expectedEntries * entryTokens + cases.length * OUTPUT_OVERHEAD_TOKENS
  const largest = cases.reduce((a, b) =>
    b.expected.entries.length > a.expected.entries.length ? b : a,
  )
  console.log(
    `Ausgabe nach erwarteten Einträgen: ${expectedEntries} Einträge × ~${entryTokens} Tokens + ${OUTPUT_OVERHEAD_TOKENS} pro Fall (Denken, Rahmen) = ~${outputByEntries} Tokens; grösster Fall ${largest.id} ~${largest.expected.entries.length * entryTokens + OUTPUT_OVERHEAD_TOKENS}`,
  )
  console.log(
    `Geschätzte Kosten nach Einträgen: ${usd((totalWithSchema * PRICE_INPUT_PER_MTOK + outputByEntries * PRICE_OUTPUT_PER_MTOK) / 1_000_000)} (mit Schema als Eingabe)`,
  )
  console.log(
    `Höchstens pro Aufruf (Antwort am Deckel von ${DICTATION_MAX_TOKENS} Tokens): ${usd(worstCase)}`,
  )
  console.log(
    `Kostendeckel live: ${usd(options.maxUsd, 2)}. Vor jedem Aufruf gilt: Summe + Höchstwert des Aufrufs ≤ Deckel, sonst Abbruch. Die Summe bleibt damit unter ${usd(options.maxUsd, 2)}.`,
  )
  console.log('')
  console.log('Live erst mit --live UND DICTATION_EVAL_CONFIRM=yes aus der Shell.')
}

// ── Live ────────────────────────────────────────────────────────────────────

function usageOf(usage: Anthropic.Usage): UsageRecord {
  return {
    input_tokens: usage.input_tokens ?? 0,
    output_tokens: usage.output_tokens ?? 0,
    cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
    cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
    thinking_tokens: usage.output_tokens_details?.thinking_tokens ?? 0,
  }
}

/**
 * HTTP-Status, bei denen die Anfrage den Server erreicht hat, die Antwort
 * aber ausblieb (408 Request Timeout, 499 Client Closed Request, 504 Gateway
 * Timeout). Erzeugte Tokens können trotzdem verrechnet werden.
 */
const TIMEOUT_STATUSES: readonly number[] = [408, 499, 504]

function errorRecord(error: unknown, AnthropicClass: typeof Anthropic): CallErrorRecord {
  if (error instanceof AnthropicClass.APIError) {
    const status = typeof error.status === 'number' ? error.status : null
    return {
      name: error.constructor.name,
      status,
      type: error.type ?? null,
      errorCode: error.errorCode ?? null,
      requestId: error.requestID ?? null,
      apiMessage:
        status !== null && status >= 400 && status < 500
          ? (error.apiMessage?.slice(0, 500) ?? null)
          : null,
    }
  }
  return {
    name: error instanceof Error ? error.constructor.name : typeof error,
    status: null,
    type: null,
    errorCode: null,
    requestId: null,
    apiMessage: null,
  }
}

/** Fehler, nach denen jeder weitere Aufruf sinnlos oder teuer wäre. */
function isFatal(record: CallErrorRecord): string | null {
  // Alle Fälle schicken dieselbe Form; ein 400 (Schema, Rolle, Parameter) trifft jeden.
  if (record.status === 400) return 'Anfrage ungültig (400), gilt für alle Fälle'
  if (record.status === 401) return 'Schlüssel ungültig (401)'
  if (record.status === 402) return 'Guthaben leer (402)'
  if (record.status === 403) return 'Keine Berechtigung (403)'
  if (record.status === 404) return 'Modell oder Endpunkt nicht gefunden (404)'
  if (record.status === 429 && record.errorCode === 'enforced_spend_limit_reached') {
    return 'Monatslimit erreicht (429 enforced_spend_limit_reached)'
  }
  return null
}

function interpretContent(message: Anthropic.Message) {
  const contentBlockTypes = message.content.map((block) => block.type as string)
  const thinkingPresent = contentBlockTypes.some(
    (type) => type === 'thinking' || type === 'redacted_thinking',
  )
  const textBlock = message.content.find((block) => block.type === 'text')
  const result: Pick<
    CaseResult,
    'output' | 'schemaValid' | 'parseError' | 'schemaIssues' | 'rawText'
  > & { contentBlockTypes: string[]; thinkingPresent: boolean } = {
    contentBlockTypes,
    thinkingPresent,
    output: null,
    schemaValid: false,
    parseError: null,
    schemaIssues: [],
    rawText: null,
  }
  if (!textBlock || textBlock.type !== 'text') {
    result.parseError = 'NO_TEXT'
    return result
  }
  try {
    result.output = JSON.parse(textBlock.text)
  } catch {
    result.parseError = 'JSON'
    result.rawText = textBlock.text
    return result
  }
  // Die KI liefert die kompakte Wire-Form; ausgewertet wird die flache Form.
  const parsed = dictationWireSchema.safeParse(result.output)
  if (parsed.success) {
    result.schemaValid = true
    result.output = toFlatOutput(parsed.data)
  } else {
    result.parseError = 'SCHEMA'
    result.rawText = textBlock.text
    result.schemaIssues = parsed.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      code: issue.code,
    }))
  }
  return result
}

async function liveRun(dataset: EvalDataset, cases: EvalCase[], options: Options) {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  if (!apiKey) {
    // Ohne Schlüssel fiele das SDK auf Umgebung und Anmeldeprofil zurück.
    throw new Error('ANTHROPIC_API_KEY fehlt oder ist leer (.env in der Repository-Wurzel).')
  }

  const { default: AnthropicClass } = await import('@anthropic-ai/sdk')
  const client = new AnthropicClass({
    apiKey,
    baseURL: 'https://api.anthropic.com',
    authToken: null,
    timeout: 120_000,
    maxRetries: 0,
    // Nicht über ANTHROPIC_LOG steuerbar: kein Debug-Log mit Request-Inhalten.
    logLevel: 'warn',
  })

  mkdirSync(RESULTS_DIR, { recursive: true })
  const startedAt = new Date()
  const outPath = join(RESULTS_DIR, `run-${fileTimestamp(startedAt)}.json`)
  const run: RunFile = {
    kind: 'dictation-eval-run',
    model: EVAL_MODEL,
    datasetVersion: dataset.version,
    context: dataset.context,
    startedAt: startedAt.toISOString(),
    finishedAt: null,
    maxUsd: options.maxUsd,
    abortedReason: null,
    totalCostUsd: 0,
    cases: [],
  }
  const save = () => writeFileSync(outPath, `${JSON.stringify(run, null, 2)}\n`, 'utf8')

  console.log(`LIVE: ${cases.length} Fälle, Modell ${EVAL_MODEL}, Deckel ${usd(options.maxUsd, 2)}`)
  console.log(`Ergebnisse: ${relative(process.cwd(), outPath)}`)
  save()

  let consecutiveErrors = 0
  let maxObservedInputTokens = 0
  for (const [index, evalCase] of cases.entries()) {
    const request = requestFor(dataset, evalCase)
    // Deckel vor dem Aufruf: Auch wenn dieser Aufruf bis max_tokens läuft,
    // bleibt die Summe unter dem Deckel.
    const worstCase = worstCasePerCall(request, maxObservedInputTokens)
    if (run.totalCostUsd + worstCase > options.maxUsd) {
      run.abortedReason = `Kostendeckel: ${usd(run.totalCostUsd)} + höchstens ${usd(worstCase)} für Fall ${evalCase.id} läge über ${usd(options.maxUsd, 2)}`
      break
    }

    const started = performance.now()
    const record: CaseResult = {
      id: evalCase.id,
      latencyMs: 0,
      stopReason: null,
      stopDetails: null,
      usage: null,
      costUsd: 0,
      costIsUpperBound: false,
      requestId: null,
      thinkingPresent: false,
      contentBlockTypes: [],
      output: null,
      schemaValid: false,
      parseError: null,
      schemaIssues: [],
      rawText: null,
      error: null,
    }

    try {
      const message = await client.messages.create(request)
      record.latencyMs = Math.round(performance.now() - started)
      record.requestId = message._request_id ?? null
      record.stopReason = message.stop_reason ?? null
      record.stopDetails = message.stop_details ?? null
      record.usage = usageOf(message.usage)
      record.costUsd = costOf(record.usage)
      maxObservedInputTokens = Math.max(
        maxObservedInputTokens,
        record.usage.input_tokens +
          record.usage.cache_creation_input_tokens +
          record.usage.cache_read_input_tokens,
      )
      Object.assign(record, interpretContent(message))
      consecutiveErrors = 0
    } catch (error) {
      record.latencyMs = Math.round(performance.now() - started)
      record.error = errorRecord(error, AnthropicClass)
      // Timeout oder Abbruch nach dem Senden: Kosten unbekannt, also mit dem
      // Höchstwert rechnen, damit der Deckel hält. APIConnectionError deckt
      // auch den Timeout des Clients ab; 408, 499 und 504 kommen als
      // APIError mit Status.
      const timedOut =
        error instanceof AnthropicClass.APIConnectionError ||
        (error instanceof AnthropicClass.APIError &&
          typeof error.status === 'number' &&
          TIMEOUT_STATUSES.includes(error.status))
      if (timedOut) {
        record.costUsd = worstCase
        record.costIsUpperBound = true
      }
      consecutiveErrors += 1
    }

    run.cases.push(record)
    run.totalCostUsd += record.costUsd
    save()

    const usage = record.usage
    console.log(
      [
        `[${String(index + 1).padStart(2)}/${cases.length}]`,
        evalCase.id.padEnd(34),
        `${String(record.latencyMs).padStart(6)} ms`,
        record.error
          ? `FEHLER ${record.error.status ?? '-'} ${record.error.type ?? record.error.name}${record.error.errorCode ? ` ${record.error.errorCode}` : ''} req=${record.error.requestId ?? '-'}`
          : `${record.stopReason} in=${usage?.input_tokens} out=${usage?.output_tokens} think=${usage?.thinking_tokens} ${usd(record.costUsd)} ${record.schemaValid ? 'schema ok' : `PARSE ${record.parseError}`}${record.thinkingPresent ? ' thinking' : ''} n=${Array.isArray((record.output as { entries?: unknown[] } | null)?.entries) ? (record.output as { entries: unknown[] }).entries.length : '-'}`,
        `Σ ${usd(run.totalCostUsd)}`,
      ].join('  '),
    )

    if (record.error) {
      if (record.error.apiMessage) console.log(`      API: ${record.error.apiMessage}`)
      const fatal = isFatal(record.error)
      if (fatal) {
        run.abortedReason = fatal
        break
      }
      if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        run.abortedReason = `${MAX_CONSECUTIVE_ERRORS} Fehler in Folge`
        break
      }
    }
  }

  run.finishedAt = new Date().toISOString()
  save()
  printTotals(run)
  if (run.abortedReason) console.log(`ABGEBROCHEN: ${run.abortedReason}`)
  console.log(`Gespeichert: ${outPath}`)
}

function printTotals(run: RunFile): void {
  const ok = run.cases.filter((c) => c.usage)
  const latencies = ok.map((c) => c.latencyMs)
  console.log('')
  console.log(
    `Fälle: ${run.cases.length}, mit Antwort ${ok.length}, Schema ok ${run.cases.filter((c) => c.schemaValid).length}, mit thinking ${run.cases.filter((c) => c.thinkingPresent).length}`,
  )
  console.log(`Kosten gesamt: ${usd(run.totalCostUsd)}`)
  console.log(
    `Wartezeit: Ø ${Math.round(average(latencies))} ms, Median ${Math.round(median(latencies))} ms, max ${latencies.length ? Math.max(...latencies) : 0} ms`,
  )
  console.log(
    `Tokens: Eingabe Ø ${Math.round(average(ok.map((c) => c.usage!.input_tokens)))}, Ausgabe Ø ${Math.round(average(ok.map((c) => c.usage!.output_tokens)))}, Cache gelesen Ø ${Math.round(average(ok.map((c) => c.usage!.cache_read_input_tokens)))}`,
  )
  const thinking = ok.map((c) => c.usage!.thinking_tokens ?? 0)
  console.log(
    `Denken (thinking_tokens, in der Ausgabe enthalten): Ø ${Math.round(average(thinking))}, max ${thinking.length ? Math.max(...thinking) : 0}, Antworten mit Denken ${thinking.filter((t) => t > 0).length}`,
  )
}

/** Woher der Schlüssel kommt; der Wert selbst wird nie ausgegeben. */
type KeySource = 'Umgebung' | '.env' | 'fehlt'

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  // Freigabe und Schlüsselquelle müssen vor dem Laden der .env gelesen werden:
  // loadDotEnv überschreibt keine Variable, die schon in der Shell steht.
  const confirmed = process.env.DICTATION_EVAL_CONFIRM === 'yes'
  const keyFromShell = Boolean(process.env.ANTHROPIC_API_KEY?.trim())
  loadDotEnv()
  const keySource: KeySource = keyFromShell
    ? 'Umgebung'
    : process.env.ANTHROPIC_API_KEY?.trim()
      ? '.env'
      : 'fehlt'

  const dataset = loadDataset()
  const cases = selectCases(dataset, options)

  if (options.live && confirmed) {
    if (keySource === 'Umgebung') {
      throw new Error(
        'ANTHROPIC_API_KEY steht in der Shell-Umgebung und hätte Vorrang vor der .env. Für die Messreihe nur den Schlüssel aus der .env verwenden: Variable in der Shell entfernen.',
      )
    }
    console.log(`Schlüssel aus: ${keySource}`)
    await liveRun(dataset, cases, options)
    return
  }
  if (options.live) {
    console.log('--live ohne DICTATION_EVAL_CONFIRM=yes: es bleibt beim Trockenlauf.')
    console.log('')
  }
  dryRun(dataset, cases, options, keySource)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
