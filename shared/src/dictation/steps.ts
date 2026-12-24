import {
  DICTATION_STEP_TITLE_MAX,
  DICTATION_STEPS_WIRE_MAX,
  type DictationChangeValues,
} from '../contracts/dictation.js'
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

export interface CleanSteps {
  steps: string[]
  /** Zweimal genannte Punkte; sie stehen in `steps` nur einmal. */
  repeated: string[]
  clipped: boolean
}

/** Gesagte bzw. bearbeitete Punkte: ohne leere und doppelte, auf die Titellänge gekürzt. */
export function cleanSteps(titles: readonly string[]): CleanSteps {
  const out: CleanSteps = { steps: [], repeated: [], clipped: false }
  const seen = new Set<string>()
  for (const raw of titles) {
    const { text, clipped } = clipText(
      replaceEszett(raw).replace(/\s+/g, ' ').trim(),
      DICTATION_STEP_TITLE_MAX,
    )
    if (text === '') continue
    const key = stepKey(text)
    if (seen.has(key)) {
      out.repeated.push(text)
      continue
    }
    seen.add(key)
    out.clipped ||= clipped
    if (out.steps.length < DICTATION_STEPS_WIRE_MAX) out.steps.push(text)
  }
  return out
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
export function stepLines(steps: readonly string[]): string[] {
  return steps.map((title) => `- ${title}`)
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
])

/** Hat die KI dieses Feld gefüllt? Platzhalter (`''`, `0`, `NONE`, `[]`) sagen nichts. */
export function saysSomething(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'object' && value !== null && 'basis' in value) return value.basis !== 'NONE'
  return value !== '' && value !== 0 && value !== false && value !== 'NONE'
}

/**
 * Punkte zu einer Aufgabe, die dasselbe Diktat weiter vorn neu anlegt, gehören
 * direkt zu ihr. So soll die KI schon antworten; kommt trotzdem eine Änderung,
 * fände der Server ihr Ziel nicht (es gibt die Aufgabe ja noch nicht).
 */
export function mergeStepsIntoNewTasks(
  entries: readonly DictationModelEntry[],
): DictationModelEntry[] {
  const out: DictationModelEntry[] = []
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
        ? out.findIndex((e) => e.kind === 'TASK' && duplicateKey(e.title) === wanted)
        : -1
    if (index < 0) {
      out.push(entry)
      continue
    }
    const task = out[index]!
    out[index] = { ...task, steps: [...task.steps, ...entry.steps] }
  }
  return out
}
