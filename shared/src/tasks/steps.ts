import type { StatusCategory } from '../constants.js'
import { isOpen } from './status.js'

/**
 * Schritte einer Aufgabe (`docs/entwurf-mehrteilige-aufgaben.md`): reine Logik
 * für Server und Oberfläche.
 *
 * - **Ablauf:** mindestens eine Kante («Blockiert von») zwischen zwei Schritten.
 * - **Checkliste:** Schritte ohne solche Kante.
 * - **bereit:** offen und ohne offenen Blocker, auch wenn dieser kein
 *   Geschwister ist.
 *
 * Listen kommen immer in Anzeigereihenfolge (`sort_order`, `id`) und ohne
 * gelöschte Schritte; `blockedBy` nennt keine gelöschten Aufgaben.
 */
export interface StepBlocker {
  id: string
  title: string
  statusCategory: StatusCategory
}

export interface StepInput {
  id: string
  title: string
  statusCategory: StatusCategory
  estimatedDurationMinutes?: number | null
  blockedBy: readonly StepBlocker[]
}

export interface StepFlow {
  /** So viele Schritte sind bereit. */
  readyCount: number
  /** Der erste bereite Schritt; `position` zählt ab 1 über alle Schritte. */
  next: { id: string; title: string; position: number } | null
}

/** Die Blocker, die noch offen sind. Erledigte und abgebrochene blockieren nicht. */
export function openBlockersOf<B extends Pick<StepBlocker, 'statusCategory'>>(step: {
  blockedBy: readonly B[]
}): B[] {
  return step.blockedBy.filter((blocker) => isOpen(blocker.statusCategory))
}

export function isStepReady(step: Pick<StepInput, 'statusCategory' | 'blockedBy'>): boolean {
  return isOpen(step.statusCategory) && openBlockersOf(step).length === 0
}

/** Der Stand eines Ablaufs; `null` bei einer Checkliste (keine Kante zwischen Schritten). */
export function stepFlowOf(steps: readonly StepInput[]): StepFlow | null {
  const ids = new Set(steps.map((step) => step.id))
  if (!steps.some((step) => step.blockedBy.some((blocker) => ids.has(blocker.id)))) return null

  const nextIndex = steps.findIndex(isStepReady)
  const next = steps[nextIndex]
  return {
    readyCount: steps.filter(isStepReady).length,
    next: next ? { id: next.id, title: next.title, position: nextIndex + 1 } : null,
  }
}

/**
 * Kanten, die gegen die Reihenfolge zeigen: Ein offener Schritt wartet auf ein
 * offenes Geschwister, das weiter unten steht. Ist einer von beiden erledigt
 * oder abgebrochen, wartet niemand mehr.
 */
export function backwardEdges<T extends StepInput>(
  steps: readonly T[],
): Array<{ step: T; blocker: T }> {
  const indexOf = new Map(steps.map((step, index) => [step.id, index]))
  return steps.flatMap((step, index) => {
    if (!isOpen(step.statusCategory)) return []
    return openBlockersOf(step).flatMap((blocker) => {
      const blockerIndex = indexOf.get(blocker.id)
      return blockerIndex !== undefined && blockerIndex > index
        ? [{ step, blocker: steps[blockerIndex]! }]
        : []
    })
  })
}

/**
 * Summe der geschätzten Dauer der offenen Schritte; `missing` zählt die offenen
 * ohne Dauer. `null`, wenn keiner eine Dauer hat.
 */
export function openEffort(
  steps: ReadonlyArray<Pick<StepInput, 'statusCategory' | 'estimatedDurationMinutes'>>,
): { minutes: number; missing: number } | null {
  const open = steps.filter((step) => isOpen(step.statusCategory))
  const durations = open.flatMap((step) => step.estimatedDurationMinutes ?? [])
  if (durations.length === 0) return null
  return {
    minutes: durations.reduce((sum, minutes) => sum + minutes, 0),
    missing: open.length - durations.length,
  }
}
