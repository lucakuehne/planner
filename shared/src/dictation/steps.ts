import {
  DICTATION_STEP_TITLE_MAX,
  DICTATION_STEPS_WIRE_MAX,
  type DictationChangeValues,
} from '../contracts/dictation.js'
import { describeWait, MAX_WAIT_MINUTES } from '../tasks/readiness.js'
import { replaceEszett } from '../text/fold.js'
import { duplicateKey } from './duplicates.js'
import { clipText } from './flags.js'
import type { DictationModelEntry } from './model-entry.js'

/**
 * Unteraufgaben aus dem Diktat (Feld `steps`): «Ferien vorbereiten: Pass
 * prüfen, Koffer packen» ist **eine** Aufgabe mit Punkten, «bei Ferien
 * vorbereiten noch die Reiseapotheke dazu» eine Änderung, die Punkte anhängt.
 *
 * Rein gerechnet, damit Karte, Übernehmen und Rückgängig dieselbe Regel nutzen.
 */

/** Zwei Punkte sind derselbe, wenn sich nur die Schreibweise unterscheidet (wie bei Duplikaten). */
export function stepKey(title: string): string {
  return duplicateKey(title) || title.trim().toLowerCase()
}

/**
 * Ein Schritt samt dem, wie er am vorherigen hängt: `null` = lose, 0 = «nach
 * vorherigem», sonst so viele Minuten Wartezeit dazwischen. Beim ersten immer
 * `null`. Karte, Übernehmen und Proben rechnen nur mit dieser Form.
 */
export interface StepLine {
  title: string
  after: number | null
}

/** Die Schritte einer Karte als Zeilen; fehlende Stellen sind lose, überzählige fallen weg. */
export function stepLinesOf(draft: {
  steps: readonly string[]
  stepAfter?: readonly (number | null)[]
}): StepLine[] {
  return draft.steps.map((title, index) => ({
    title,
    after: index === 0 ? null : (draft.stepAfter?.[index] ?? null),
  }))
}

/** Die Umkehrung von `stepLinesOf`; ist alles lose, bleibt `stepAfter` leer. */
export function stepFieldsOf(lines: readonly StepLine[]): {
  steps: string[]
  stepAfter: Array<number | null>
} {
  const after = lines.map((line, index) => (index === 0 ? null : line.after))
  return {
    steps: lines.map((line) => line.title),
    stepAfter: after.some((value) => value !== null) ? after : [],
  }
}

/** Was sich sagen lässt: «Reihenfolge», «Reihenfolge und Wartezeiten» oder nichts. */
export function orderWord(lines: readonly StepLine[]): string | null {
  if (lines.some((line) => (line.after ?? 0) > 0)) return 'Reihenfolge und Wartezeiten'
  return lines.some((line) => line.after !== null) ? 'Reihenfolge' : null
}

/** Hängt ab dem zweiten jeder Schritt am vorherigen? */
function isChain(lines: readonly StepLine[]): boolean {
  return lines.length > 1 && lines.slice(1).every((line) => line.after !== null)
}

export interface ModelOrder {
  lines: StepLine[]
  /** Eine Wartezeit war länger als erlaubt und wurde gekürzt. */
  capped: boolean
  /** Die erste Wartezeit (Minuten), auf die kein Schritt folgt oder die negativ war. */
  dropped: number | null
}

/**
 * Reihenfolge und Wartezeiten der KI → Zeilen. **Die einzige Stelle, die
 * umrechnet:** `stepWaits[i]` steht *nach* Schritt i, `after` *vor* dem Schritt.
 *
 * Eine Wartezeit ohne gesagte Reihenfolge ordnet nur den Schritt nach ihr. Ab
 * `looseFrom` sind die Schritte immer lose (`mergeStepsIntoNewTasks`).
 */
export function orderFromModel(
  entry: Pick<DictationModelEntry, 'steps' | 'stepsInOrder' | 'stepWaits'>,
  looseFrom = Infinity,
): ModelOrder {
  const ordered = Math.min(entry.steps.length, looseFrom)
  const out: ModelOrder = { lines: [], capped: false, dropped: null }
  const waits = entry.stepWaits.map((minutes, index) => {
    if (minutes === 0) return 0
    if (minutes < 0 || index + 1 >= ordered) {
      out.dropped ??= Math.abs(minutes)
      return 0
    }
    if (minutes > MAX_WAIT_MINUTES) out.capped = true
    return Math.min(minutes, MAX_WAIT_MINUTES)
  })
  out.lines = entry.steps.map((title, index) => {
    const wait = waits[index - 1] ?? 0
    const follows = index > 0 && index < ordered && (entry.stepsInOrder || wait > 0)
    return { title, after: follows ? wait : null }
  })
  return out
}

/**
 * Ohne diesen Schritt. Überbrückt wie beim Löschen an der Aufgabe (P2): Bei
 * A → B → C folgt C danach auf A, mit der Wartezeit nach A. Ein loser
 * Nachfolger bleibt lose.
 */
export function removeLine(lines: readonly StepLine[], index: number): StepLine[] {
  const removed = lines[index]
  if (removed === undefined) return [...lines]
  const before = index === 0 ? null : removed.after
  return lines.flatMap((line, i) => {
    if (i === index) return []
    return i === index + 1 && line.after !== null ? [{ ...line, after: before }] : [line]
  })
}

/**
 * Einen Schritt eins hoch oder runter. In einer durchgehenden Kette bleibt es
 * eine, und jede Wartezeit bleibt bei dem Schritt, **nach** dem sie läuft; steht
 * dieser neu am Schluss, entfällt sie. Sonst behält eine Zeile ihre
 * Abhängigkeit nur, wenn noch derselbe Schritt direkt davor steht; eine neue
 * entsteht nie. `droppedWaitsAfter` nennt die Schritte, deren Wartezeit entfiel.
 */
export function moveLine(
  lines: readonly StepLine[],
  index: number,
  direction: 'up' | 'down',
): { lines: StepLine[]; droppedWaitsAfter: string[] } {
  const to = direction === 'up' ? index - 1 : index + 1
  if (!lines[index] || !lines[to]) return { lines: [...lines], droppedWaitsAfter: [] }
  const order = lines.map((_, i) => (i === index ? to : i === to ? index : i))
  const chain = isChain(lines)
  /** Wartezeit nach dem Schritt an der alten Stelle `i`. */
  const waitAfter = (i: number) => lines[i + 1]?.after ?? 0
  const moved = order.map((old, i): StepLine => {
    const previous = order[i - 1]
    const { title, after } = lines[old]!
    if (previous === undefined) return { title, after: null }
    if (chain) return { title, after: waitAfter(previous) }
    return { title, after: previous === old - 1 ? after : null }
  })
  const lost = lines.filter((_, i) => {
    if (waitAfter(i) === 0) return false
    const next = moved[order.indexOf(i) + 1]
    return (next?.after ?? 0) === 0
  })
  return { lines: moved, droppedWaitsAfter: lost.map((line) => line.title) }
}

/** Ein Schritt dazu: in einer durchgehenden Kette «nach vorherigem», sonst lose. */
export function appendLine(lines: readonly StepLine[], title: string): StepLine[] {
  return [...lines, { title, after: isChain(lines) ? 0 : null }]
}

/**
 * Eine neue Titelliste über die alten Zeilen gelegt: Weggefallene werden
 * überbrückt, und die Abhängigkeit bleibt nur, wo noch derselbe Schritt direkt
 * davor steht. Neues ist lose.
 */
export function carryOrder(before: readonly StepLine[], titles: readonly string[]): StepLine[] {
  const wanted = new Set(titles.map(stepKey))
  let kept = [...before]
  for (let i = kept.length - 1; i >= 0; i--) {
    if (!wanted.has(stepKey(kept[i]!.title))) kept = removeLine(kept, i)
  }
  const keys = kept.map((line) => stepKey(line.title))
  return titles.map((title, index) => {
    const at = keys.indexOf(stepKey(title))
    const samePrevious = index > 0 && at > 0 && keys[at - 1] === stepKey(titles[index - 1]!)
    return { title, after: samePrevious ? kept[at]!.after : null }
  })
}

export interface CleanStepLines {
  lines: StepLine[]
  /** Zweimal genannte Punkte; sie stehen in `lines` nur einmal. */
  repeated: string[]
  clipped: boolean
  /** Die erste Wartezeit (Minuten), die mit einem weggelassenen Punkt entfiel. */
  dropped: number | null
}

/** Gesagte bzw. bearbeitete Punkte: ohne leere und doppelte (überbrückt), auf die Titellänge gekürzt. */
export function cleanStepLines(lines: readonly StepLine[]): CleanStepLines {
  const out: CleanStepLines = { lines: [...lines], repeated: [], clipped: false, dropped: null }
  const seen = new Set<string>()
  for (let index = 0; index < out.lines.length;) {
    const line = out.lines[index]!
    const { text, clipped } = clipText(
      replaceEszett(line.title).replace(/\s+/g, ' ').trim(),
      DICTATION_STEP_TITLE_MAX,
    )
    const key = stepKey(text)
    if (text === '' || seen.has(key)) {
      if (text !== '') out.repeated.push(text)
      // Überbrückt wird mit der Wartezeit davor; die danach entfällt, am Schluss die davor.
      const next = out.lines[index + 1]?.after ?? null
      const lost = next ?? (index === 0 ? null : line.after)
      if (lost) out.dropped ??= lost
      out.lines = removeLine(out.lines, index)
      continue
    }
    seen.add(key)
    out.clipped ||= clipped
    out.lines[index] = { title: text, after: index === 0 ? null : line.after }
    index += 1
  }
  out.lines = out.lines.slice(0, DICTATION_STEPS_WIRE_MAX)
  return out
}

export interface CleanSteps {
  steps: string[]
  /** Zweimal genannte Punkte; sie stehen in `steps` nur einmal. */
  repeated: string[]
  clipped: boolean
}

/** Wie `cleanStepLines`, für Punkte ohne Reihenfolge (Änderungen). */
export function cleanSteps(titles: readonly string[]): CleanSteps {
  const { lines, repeated, clipped } = cleanStepLines(stepLinesOf({ steps: titles }))
  return { steps: lines.map((line) => line.title), repeated, clipped }
}

/** Was davon neu ist und was es unter den offenen Punkten schon gibt. */
export function splitKnownSteps(
  said: readonly string[],
  open: readonly string[],
): { added: string[]; known: string[] } {
  const keys = new Set(open.map(stepKey))
  const { steps } = cleanSteps(said)
  return {
    added: steps.filter((title) => !keys.has(stepKey(title))),
    known: steps.filter((title) => keys.has(stepKey(title))),
  }
}

/** Punkte als Zeilen einer Beschreibung, für Arten ohne Unteraufgaben. */
export function stepLines(lines: readonly StepLine[]): string[] {
  return lines.map(({ title, after }) =>
    after ? `- ${title}${WAIT_SUFFIX}${describeWait(after)}` : `- ${title}`,
  )
}
const WAIT_SUFFIX = ' · Wartezeit '

/** Steht der Punkt als Zeile von `stepLines` in diesem Text? */
export function hasStepLine(text: readonly string[], title: string): boolean {
  const line = `- ${title}`
  return text.some((entry) => entry === line || entry.startsWith(line + WAIT_SUFFIX))
}

/** Hängt die Änderung nur Punkte an? Dann stört sie keine andere Änderung desselben Eintrags. */
export function onlyAddsSteps(changes: DictationChangeValues): boolean {
  return (
    (changes.steps ?? null) !== null &&
    Object.entries(changes).every(([key, value]) => key === 'steps' || value === null)
  )
}

/** Angaben, die eine reine «Punkte dazu»-Änderung tragen darf: Sie beschreiben nur das Ziel. */
const DESCRIBES_TARGET: ReadonlySet<string> = new Set<keyof DictationModelEntry>([
  'kind',
  'fragment',
  'unsure',
  'recognitionFixes',
  'changeOp',
  'targetKind',
  'targetTitle',
  'targetDate',
  'targetTime',
  'targetPlace',
  'steps',
  'stepsInOrder',
  'stepWaits',
])

/** Hat die KI dieses Feld gefüllt? Platzhalter (`''`, `0`, `NONE`, `[]`, `[0, 0]`) sagen nichts. */
export function saysSomething(value: unknown): boolean {
  if (Array.isArray(value)) return value.some((entry) => entry !== 0)
  if (typeof value === 'object' && value !== null && 'basis' in value) return value.basis !== 'NONE'
  return value !== '' && value !== 0 && value !== false && value !== 'NONE'
}

/**
 * Punkte zu einer Aufgabe, die dasselbe Diktat weiter vorn neu anlegt, gehören
 * direkt zu ihr. So soll die KI schon antworten; kommt trotzdem eine Änderung,
 * fände der Server ihr Ziel nicht (es gibt die Aufgabe ja noch nicht).
 *
 * Nachgereichte Punkte sind lose, auch an einer Kette: Wo sie hingehören, hat
 * niemand gesagt. `looseFrom` ist die Stelle des ersten.
 */
export function mergeStepsIntoNewTasks(
  entries: readonly DictationModelEntry[],
): Array<{ entry: DictationModelEntry; looseFrom?: number }> {
  const out: Array<{ entry: DictationModelEntry; looseFrom?: number }> = []
  for (const entry of entries) {
    const pure =
      entry.kind === 'CHANGE' &&
      entry.steps.length > 0 &&
      (entry.changeOp === 'UPDATE' || entry.changeOp === 'NONE') &&
      Object.entries(entry).every(
        ([key, value]) => DESCRIBES_TARGET.has(key) || !saysSomething(value),
      )
    const wanted = duplicateKey(entry.targetTitle)
    const index =
      pure && wanted !== ''
        ? out.findIndex(({ entry: e }) => e.kind === 'TASK' && duplicateKey(e.title) === wanted)
        : -1
    if (index < 0) {
      out.push({ entry })
      continue
    }
    const { entry: task, looseFrom = task.steps.length } = out[index]!
    out[index] = { entry: { ...task, steps: [...task.steps, ...entry.steps] }, looseFrom }
  }
  return out
}
