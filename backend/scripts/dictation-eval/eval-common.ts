import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DictationModelOutput } from '../../src/dictation/dictation-model-schema'

/**
 * Gemeinsames für die Messreihe Diktat-Erfassung (Paket 0): Pfade, Datensatz,
 * Form der Ergebnisdatei, Preise. Gehört nicht zum Nest-Build (liegt ausserhalb
 * von `src`) und läuft nur über ts-node.
 */

export const EVAL_DIR = __dirname
export const DATASET_PATH = join(EVAL_DIR, 'dataset.json')
/**
 * Eigene, echte Diktate (Export aus der App oder `export-samples.ts`):
 * gitignoriert, nie einchecken.
 */
export const LOCAL_DATASET_PATH = join(EVAL_DIR, 'dataset.local.json')
export const RESULTS_DIR = join(EVAL_DIR, 'results')

export const EVAL_MODEL = 'claude-sonnet-5-5'

/** Preise Sonnet 5.5 in US-Dollar pro Million Tokens. */
export const PRICE_INPUT_PER_MTOK = 2
export const PRICE_OUTPUT_PER_MTOK = 10
/** Cache-Schreiben (5 Minuten) kostet 1.25 × Eingabe. */
export const PRICE_CACHE_WRITE_PER_MTOK = PRICE_INPUT_PER_MTOK * 1.25
/** Cache-Lesen kostet bei Sonnet 5.5 fest 0.10 $ pro Million (nicht 0.1 × Eingabe). */
export const PRICE_CACHE_READ_PER_MTOK = 0.1

export interface EvalContext {
  dictatedAt: string
  timezone: string
  today: string
  todayWeekday: string
  /** Die Orte (bisher Läden), wie die App sie kennt. */
  shops: string[]
  /** Davon Online-Orte (Paket D1): sie gehen mit «(online)» in den Kontext. */
  onlineShops?: string[]
  tags: string[]
}

/** Die Orte für den Kontext an Claude, Online-Orte mit «(online)» (wie `contextPlaceName`). */
export function contextShops(context: EvalContext): string[] {
  const online = new Set(context.onlineShops ?? [])
  return context.shops.map((name) => (online.has(name) ? `${name} (online)` : name))
}

export interface ExpectedEntry {
  kind: string
  titleAny: string[]
  titleNone?: string[]
  fields: Record<string, unknown>
  unsureAny?: string[]
  mustNotHave?: string[]
  /** Orte, für die ein Schritt nach den Regeln der App (`errandSteps`) ein Einkaufsgang werden muss. */
  errands?: string[]
  /** Keiner dieser Texte darf in einem Schritt stehen (etwa die Wartezeit). */
  stepsNone?: string[]
}

export interface EvalCase {
  id: string
  title: string
  text: string
  focus: string[]
  /** Nur eigene Fälle: Bezugszeit, Orte und Tags statt des festen Kontexts. */
  context?: EvalContext
  /** Nur eigene Fälle: von der Person ergänzte Felder; war es gesagt? Sonst aus `expected` streichen. */
  checkByHand?: string[]
  expected: {
    countExact: boolean
    entries: ExpectedEntry[]
    maxEntries?: number
    forbiddenTitles?: string[]
  }
}

export interface EvalDataset {
  version: number
  description: string
  context: EvalContext
  conventions: Record<string, unknown>
  cases: EvalCase[]
}

/** `dataset.json` und, falls vorhanden, die eigenen Fälle aus `dataset.local.json`. */
export function loadDataset(localPath: string = LOCAL_DATASET_PATH): EvalDataset {
  const dataset = withLocalCases(localPath)
  for (const evalCase of dataset.cases) assertStepWaits(evalCase)
  return dataset
}

/** Eine Wartezeit an einer Stelle, die es nicht gibt, fiele beim Bewerten sonst als Fehler der KI auf. */
function assertStepWaits({ id, expected }: EvalCase): void {
  for (const { fields } of expected.entries) {
    const { steps, stepWaits: waits } = fields
    if (waits === undefined) continue
    const valid =
      Array.isArray(waits) &&
      waits.every((minutes) => Number.isInteger(minutes) && minutes >= 0) &&
      waits.length <= (Array.isArray(steps) ? steps.length : 0)
    if (!valid) {
      throw new Error(
        `Fall ${id}: stepWaits braucht ganze Minuten ab 0, höchstens eine je Schritt.`,
      )
    }
  }
}

function withLocalCases(localPath: string): EvalDataset {
  const dataset = JSON.parse(readFileSync(DATASET_PATH, 'utf8')) as EvalDataset
  if (!existsSync(localPath)) return dataset
  const local = JSON.parse(readFileSync(localPath, 'utf8')) as { cases?: EvalCase[] }
  if (!Array.isArray(local.cases)) throw new Error('dataset.local.json: `cases` fehlt.')
  const ids = new Set(dataset.cases.map((c) => c.id))
  for (const { id } of local.cases) {
    if (ids.has(id)) throw new Error(`dataset.local.json: Fall ${id} gibt es schon.`)
    ids.add(id)
  }
  return { ...dataset, cases: [...dataset.cases, ...local.cases] }
}

/** Der Kontext eines Falls: der eigene, sonst der feste der Messreihe. */
export function contextOf(dataset: EvalDataset, evalCase: EvalCase): EvalContext {
  return evalCase.context ?? dataset.context
}

/** Nutzung, wie sie die API meldet (Felder können fehlen oder null sein). */
export interface UsageRecord {
  input_tokens: number
  output_tokens: number
  cache_creation_input_tokens: number
  cache_read_input_tokens: number
  /**
   * Anteil des Denkens an `output_tokens` (usage.output_tokens_details.thinking_tokens).
   * Fehlt in Ergebnisdateien von vor diesem Feld; Leser nehmen dann 0.
   */
  thinking_tokens: number
}

/** Fehler eines Aufrufs: nur Klasse, Status, Typ, Code und request_id. */
export interface CallErrorRecord {
  name: string
  status: number | null
  type: string | null
  errorCode: string | null
  requestId: string | null
  /** Kurzbeschreibung der API (nur bei 4xx), ohne Inhalt des Diktats. */
  apiMessage: string | null
}

export interface CaseResult {
  id: string
  latencyMs: number
  stopReason: string | null
  stopDetails: unknown
  usage: UsageRecord | null
  costUsd: number
  /** true, wenn die Kosten unbekannt sind (Timeout nach dem Senden); geschätzt mit dem Höchstwert. */
  costIsUpperBound: boolean
  requestId: string | null
  thinkingPresent: boolean
  contentBlockTypes: string[]
  /** Ergebnis von JSON.parse auf den ersten Textblock, sonst null. */
  output: unknown
  /** true, wenn `output` dem `dictationModelSchema` entspricht. */
  schemaValid: boolean
  /** NO_TEXT | JSON | SCHEMA | null */
  parseError: 'NO_TEXT' | 'JSON' | 'SCHEMA' | null
  /** Bei SCHEMA: Pfade und Codes der zod-Fehler (ohne Eingabewerte). */
  schemaIssues: { path: string; code: string }[]
  /** Rohtext der Antwort, nur wenn JSON.parse oder das Schema scheitert (erfundene Daten). */
  rawText: string | null
  error: CallErrorRecord | null
}

export interface RunFile {
  kind: 'dictation-eval-run'
  model: string
  datasetVersion: number
  context: EvalContext
  startedAt: string
  finishedAt: string | null
  maxUsd: number
  abortedReason: string | null
  totalCostUsd: number
  cases: CaseResult[]
}

export type ParsedOutput = DictationModelOutput

export function costOf(usage: UsageRecord): number {
  return (
    (usage.input_tokens * PRICE_INPUT_PER_MTOK +
      usage.cache_creation_input_tokens * PRICE_CACHE_WRITE_PER_MTOK +
      usage.cache_read_input_tokens * PRICE_CACHE_READ_PER_MTOK +
      usage.output_tokens * PRICE_OUTPUT_PER_MTOK) /
    1_000_000
  )
}

/** Zeitstempel für Dateinamen: ISO ohne Doppelpunkte und Millisekunden. */
export function fileTimestamp(date: Date): string {
  return date
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/:/g, '')
}

/** Neueste `run-*.json` in `results/`, sonst null. */
export function newestRunFile(): string | null {
  if (!existsSync(RESULTS_DIR)) return null
  const runs = readdirSync(RESULTS_DIR)
    .filter((name) => /^run-.*\.json$/.test(name))
    .sort()
  const last = runs.at(-1)
  return last ? join(RESULTS_DIR, last) : null
}

export function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

export function average(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, v) => sum + v, 0) / values.length
}
