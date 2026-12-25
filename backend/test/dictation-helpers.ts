import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  EMPTY_CHANGE_VALUES,
  type DictationChangeDraft,
  type DictationTargetCandidate,
  DICTATION_DATE_FIELDS,
  DICTATION_TIME_FIELDS,
  storedModelEntrySchema,
  type DictationEventDraft,
  type DictationItemDraft,
  type DictationModelEntry,
  type DictationShipmentDraft,
  type DictationTaskDraft,
} from '@planner/shared'
import { expect } from 'vitest'
import { systemDictationClock } from '../src/dictation/dictation-clock'
import { setDictationTestFetch } from '../src/dictation/dictation-model-client'
import { type DictationWireEntry } from '../src/dictation/dictation-model-schema'
import { FakeAnthropic, messageReply, type FakeAnthropicReply } from './fake-anthropic'
import { type ApiHarness } from './harness'
import { type TestUser } from './fixtures'

/**
 * Bausteine der Diktat-API-Tests (`docs/spec-diktat.md`, 7.4, Paket T).
 *
 * **Nie die echte API.** Die vitest-Konfiguration setzt `ANTHROPIC_API_KEY`
 * leer und `ANTHROPIC_BASE_URL` auf einen toten Port; wer `parse` braucht,
 * setzt mit `enableFakeDictation()` einen erfundenen Schlüssel und den
 * falschen `fetch`, **bevor** `startApiHarness()` die Konfiguration liest.
 *
 * Die Modellantworten stammen aus der Messreihe vom 02.12.2026
 * (Auszug in `test/fixtures/messreihe-2026-12-02.json`): echte
 * Antworten auf erfundene Diktate, als flache Form gespeichert und hier in
 * die Wire-Form zurückgebaut.
 */

/** «Jetzt» aller Diktat-Tests: Mi 02.12.2026, 09:15 Zürich (wie die Messreihe). */
export const DICTATION_NOW = new Date('2026-12-02T08:15:00.000Z')
export const TODAY = '2026-12-02'

/**
 * Die Uhr des Diktat-Moduls festsetzen (Provider `DICTATION_CLOCK` nutzt
 * `systemDictationClock` als Wert; der Test ändert dasselbe Objekt, weil
 * `harness.ts` unverändert bleibt). `sleep` kehrt sofort zurück, damit eine
 * Wiederholung nach 2 s den Test nicht aufhält.
 */
export function fixDictationClock(now: Date = DICTATION_NOW): void {
  systemDictationClock.now = () => new Date(now.getTime())
  systemDictationClock.sleep = async () => {}
}

/** Erfundener Schlüssel und falscher `fetch`; vor `startApiHarness()` aufrufen. */
export function enableFakeDictation(): FakeAnthropic {
  process.env.ANTHROPIC_API_KEY = 'sk-ant-test-nicht-echt'
  const anthropic = new FakeAnthropic()
  setDictationTestFetch(anthropic.fetch)
  return anthropic
}

// ── Messreihe ────────────────────────────────────────────────────────────────

const EVAL_DIR = join(__dirname, '..', 'scripts', 'dictation-eval')
// Auszug aus der Messreihe (results/ ist nicht eingecheckt): nur Kontext und
// erkannte Einträge, damit die Tests auch in der CI laufen.
const RUN_FILE = join(__dirname, 'fixtures', 'messreihe-2026-12-02.json')
/** Auszug aus der Messreihe vom 24.12.2026: Ergänzungen, die als neue Aufgabe kamen. */
const SUPPLEMENT_FILE = join(__dirname, 'fixtures', 'messreihe-2026-12-24.json')
const DATASET_FILE = join(EVAL_DIR, 'dataset.json')

interface RunFile {
  context: { shops: string[]; tags: string[] }
  cases: Array<{ id: string; output: { entries: DictationModelEntry[] } | null }>
}
interface DatasetFile {
  cases: Array<{ id: string; text: string }>
}

let run: RunFile | null = null
let dataset: DatasetFile | null = null

/**
 * Liest gespeicherte Einträge über die flache Form, wie gespeicherte Ergebnisse
 * gelesen werden (ältere ohne Änderungsfelder bekommen Platzhalter, `shop` wird
 * `places`, `targetShop` wird `targetPlace`).
 */
function readRunFile(file: string): RunFile {
  const raw = JSON.parse(readFileSync(file, 'utf8')) as RunFile
  return {
    ...raw,
    cases: raw.cases.map((c) => ({
      ...c,
      output: c.output
        ? { entries: c.output.entries.map((e) => storedModelEntrySchema.parse(e)) }
        : null,
    })),
  }
}

function loadRun(): RunFile {
  if (!run) {
    const base = readRunFile(RUN_FILE)
    run = { ...base, cases: [...base.cases, ...readRunFile(SUPPLEMENT_FILE).cases] }
  }
  return run
}

// Von Hand geschriebene Antworten zu Änderungsfällen (nicht gemessen).
const HAND_FILE = join(__dirname, 'fixtures', 'aenderungen-von-hand.json')
let hand: RunFile | null = null

/** Ein von Hand geschriebener Änderungsfall (d33, d37, d39, d42): Diktat und Antwort. */
export function handCase(id: string): { text: string; entries: DictationWireEntry[] } {
  hand ??= readRunFile(HAND_FILE)
  const output = hand.cases.find((c) => c.id === id)?.output
  const text = loadDataset().cases.find((c) => c.id === id)?.text
  if (!output || !text) throw new Error(`Von Hand: Fall ${id} fehlt.`)
  return { text, entries: output.entries.map(flatToWire) }
}
function loadDataset(): DatasetFile {
  dataset ??= JSON.parse(readFileSync(DATASET_FILE, 'utf8')) as DatasetFile
  return dataset
}

/** Die Läden und Tags, die die Messreihe kannte. */
export function messreiheContext(): { shops: string[]; tags: string[] } {
  return loadRun().context
}

/** Flache Form → Wire-Form: nur gesagte Daten und Uhrzeiten kommen in die Listen. */
export function flatToWire(entry: DictationModelEntry): DictationWireEntry {
  const dates: DictationWireEntry['dates'] = []
  for (const field of DICTATION_DATE_FIELDS) {
    const date = entry[field]
    if (date.basis !== 'NONE' || date.value !== '') dates.push({ field, ...date })
  }
  const times: DictationWireEntry['times'] = []
  for (const field of DICTATION_TIME_FIELDS) {
    const time = entry[field]
    if (time.basis !== 'NONE' || time.value !== '') times.push({ field, ...time })
  }
  return {
    kind: entry.kind,
    title: entry.title,
    fragment: entry.fragment,
    unsure: [...entry.unsure],
    recognitionFixes: entry.recognitionFixes,
    tags: entry.tags,
    note: entry.note,
    recurrence: entry.recurrence,
    dates,
    times,
    durationMinutes: entry.durationMinutes,
    allDay: entry.allDay,
    showAsFree: entry.showAsFree,
    location: entry.location,
    quantity: entry.quantity,
    places: entry.places,
    shipmentType: entry.shipmentType,
    merchant: entry.merchant,
    pickupPlace: entry.pickupPlace,
    tracking: entry.tracking,
    changeOp: entry.changeOp,
    targetKind: entry.targetKind,
    targetTitle: entry.targetTitle,
    targetPlace: entry.targetPlace,
    shiftMinutes: entry.shiftMinutes,
    removePlaces: entry.removePlaces,
    steps: entry.steps,
    stepsInOrder: entry.stepsInOrder,
    stepWaits: entry.stepWaits,
  }
}

/** Ein Fall der Messreihe: das erfundene Diktat und die echte Antwort der KI. */
export function messreiheCase(id: string): { text: string; entries: DictationWireEntry[] } {
  const output = loadRun().cases.find((c) => c.id === id)?.output
  const text = loadDataset().cases.find((c) => c.id === id)?.text
  if (!output || !text) throw new Error(`Messreihe: Fall ${id} fehlt.`)
  return { text, entries: output.entries.map(flatToWire) }
}

/** Die Antwort der KI auf diesen Fall, als HTTP-Antwort des falschen `fetch`. */
export function messreiheReply(id: string): FakeAnthropicReply {
  const { entries } = messreiheCase(id)
  return messageReply({
    content: [{ type: 'text', text: JSON.stringify({ entries }) }],
    usage: { input_tokens: 1800, output_tokens: 400 },
  })
}

// ── Anfragen ─────────────────────────────────────────────────────────────────

export interface ParseBody {
  parseId: string
  text: string
  dictatedAt: string
}

export function parseBody(text: string, parseId: string = randomUUID()): ParseBody {
  return { parseId, text, dictatedAt: DICTATION_NOW.toISOString() }
}

export function parse(user: TestUser, body: ParseBody) {
  return user.client.post('/capture/dictation/parse', body)
}

export async function parseOk(user: TestUser, body: ParseBody): Promise<any> {
  const response = await parse(user, body)
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body
}

export function commit(
  user: TestUser,
  entries: Array<{ entryId: string; draft: unknown; dictatedAt?: string }>,
  dictationId: string = randomUUID(),
) {
  return user.client.post('/capture/dictation/commit', {
    dictationId,
    entries: entries.map((entry) => ({
      entryId: entry.entryId,
      dictatedAt: entry.dictatedAt ?? DICTATION_NOW.toISOString(),
      draft: entry.draft,
    })),
  })
}

export async function commitOk(
  user: TestUser,
  entries: Array<{ entryId: string; draft: unknown; dictatedAt?: string }>,
  dictationId?: string,
): Promise<any[]> {
  const response = await commit(user, entries, dictationId)
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body.results
}

export interface DuplicatesEntry {
  entryId?: string
  kind: 'TASK' | 'EVENT' | 'ITEM' | 'SHIPMENT'
  title: string
  days?: string[]
  tracking?: string | null
  templateId?: string
}

export function duplicates(user: TestUser, entries: DuplicatesEntry[]) {
  return user.client.post('/capture/dictation/duplicates', {
    entries: entries.map((entry) => ({ entryId: randomUUID(), ...entry })),
  })
}

export async function duplicatesOk(user: TestUser, entries: DuplicatesEntry[]): Promise<any[]> {
  const response = await duplicates(user, entries)
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body.results
}

/** Alle Zeilen der Diktat-Tabellen als Text (für «Text steht nirgends»). */
export async function dictationTablesAsText(harness: ApiHarness): Promise<string> {
  const rows = await harness.dataSource.query<Array<{ row: string }>>(
    `SELECT row_to_json(t)::text AS row FROM dictation_runs t
     UNION ALL SELECT row_to_json(t)::text FROM dictation_results t
     UNION ALL SELECT row_to_json(t)::text FROM dictation_entries t
     UNION ALL SELECT row_to_json(t)::text FROM dictation_samples t`,
  )
  return rows.map((r) => r.row).join('\n')
}

export async function runRows(
  harness: ApiHarness,
): Promise<Array<{ parse_id: string; outcome: string; error_code: string | null }>> {
  return harness.dataSource.query(
    `SELECT parse_id, outcome, error_code FROM dictation_runs ORDER BY created_at, id`,
  )
}

// ── Entwürfe von Hand ────────────────────────────────────────────────────────

const common = { fragment: '', flags: [], hints: [], duplicate: null }

export function taskDraft(over: Partial<DictationTaskDraft> = {}): DictationTaskDraft {
  return {
    kind: 'TASK',
    title: 'Steuererklärung abschicken',
    ...common,
    description: null,
    fromDate: null,
    dueDate: null,
    estimatedMinutes: null,
    places: [],
    steps: [],
    stepAfter: [],
    template: null,
    errands: [],
    tagIds: [],
    ...over,
  }
}

export function eventDraft(over: Partial<DictationEventDraft> = {}): DictationEventDraft {
  return {
    kind: 'EVENT',
    title: 'Zahnarzt',
    ...common,
    allDay: false,
    date: '2026-12-03',
    endDate: null,
    startTime: '14:30',
    endTime: '15:30',
    location: null,
    placeId: null,
    description: null,
    busy: true,
    tagIds: [],
    ...over,
  }
}

export function itemDraft(over: Partial<DictationItemDraft> = {}): DictationItemDraft {
  return {
    kind: 'ITEM',
    title: 'Milch',
    ...common,
    quantity: null,
    note: null,
    neededBy: null,
    shops: [],
    relist: false,
    ...over,
  }
}

export function shipmentDraft(over: Partial<DictationShipmentDraft> = {}): DictationShipmentDraft {
  return {
    kind: 'SHIPMENT',
    title: 'Paket',
    ...common,
    shipmentType: 'EXPECTED',
    merchant: null,
    pickupPlace: null,
    expectedOn: null,
    pickupUntil: null,
    sendBy: null,
    tracking: null,
    note: null,
    planTask: false,
    ...over,
  }
}

/** «… erledigt» bzw. «… löschen» an einer bestehenden Aufgabe, bis und mit Übernehmen. */
export async function dictateChange(
  user: TestUser,
  id: string,
  title: string,
  op: 'DONE' | 'DELETE',
): Promise<any> {
  const query = { title, day: null, dayFlexible: false, time: null, shop: null }
  const targets = await user.client.post('/capture/dictation/targets', {
    entries: [{ entryId: randomUUID(), op, targetKind: 'TASK', query, targetId: id, ready: false }],
  })
  expect(targets.status, JSON.stringify(targets.body)).toBeLessThan(300)
  const chosen = targets.body.results[0].candidates.find(
    (candidate: DictationTargetCandidate) => candidate.entityId === id,
  )
  const draft: DictationChangeDraft = {
    kind: 'CHANGE',
    title,
    fragment: 'erfunden',
    flags: [],
    hints: [],
    duplicate: null,
    op,
    targetKind: 'TASK',
    query,
    candidates: [chosen],
    targetState: 'FOUND',
    targetId: id,
    changes: { ...EMPTY_CHANGE_VALUES },
  }
  const entryId = randomUUID()
  const [result] = await commitOk(user, [{ entryId, draft }])
  return { ...result, entryId }
}

/** «Rückgängig» am übernommenen Diktat. */
export async function undoDictated(user: TestUser, entryId: string): Promise<any> {
  const response = await user.client.post('/capture/dictation/undo', { entryIds: [entryId] })
  expect(response.status, JSON.stringify(response.body)).toBeLessThan(300)
  return response.body.results[0]
}
