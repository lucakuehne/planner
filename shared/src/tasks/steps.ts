import type { StatusCategory } from '../constants.js'
import { isWaiting } from './readiness.js'
import { isOpen } from './status.js'

/**
 * Schritte einer Aufgabe (`docs/entwurf-mehrteilige-aufgaben.md`): reine Logik
 * für Server und Oberfläche.
 *
 * - **Ablauf:** mindestens eine Kante («Blockiert von») zwischen zwei Schritten.
 * - **Checkliste:** Schritte ohne solche Kante.
 * - **bereit:** offen, ohne offenen Blocker, auch wenn dieser kein Geschwister
 *   ist, und ohne laufende Wartezeit.
 * - **wartet:** offen, ohne offenen Blocker, aber `readyAt` liegt noch vor uns.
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
  /** Ende der Wartezeit (`readyAtOf`); steht auch noch da, wenn es vorbei ist. */
  readyAt: string | null
  blockedBy: readonly StepBlocker[]
}

/** `position` zählt ab 1 über alle Schritte. */
export interface StepFlowStep {
  id: string
  title: string
  position: number
}

export interface StepFlow {
  /** So viele Schritte sind bereit. */
  readyCount: number
  /** Der erste bereite Schritt. */
  next: StepFlowStep | null
  /** Schritte, deren Wartezeit läuft: nach Zeit, dann nach Position. */
  waiting: Array<StepFlowStep & { readyAt: string }>
}

/** Die Blocker, die noch offen sind. Erledigte und abgebrochene blockieren nicht. */
export function openBlockersOf<B extends Pick<StepBlocker, 'statusCategory'>>(step: {
  blockedBy: readonly B[]
}): B[] {
  return step.blockedBy.filter((blocker) => isOpen(blocker.statusCategory))
}

export function isStepReady(
  step: Pick<StepInput, 'statusCategory' | 'blockedBy' | 'readyAt'>,
  now: Date,
): boolean {
  return isUnblocked(step) && !isWaiting(step.readyAt, now)
}

/** Offen und ohne offenen Blocker: bereit, oder nur noch eine Frage der Zeit. */
function isUnblocked(step: Pick<StepInput, 'statusCategory' | 'blockedBy'>): boolean {
  return isOpen(step.statusCategory) && openBlockersOf(step).length === 0
}

/** Der Stand eines Ablaufs; `null` bei einer Checkliste (keine Kante zwischen Schritten). */
export function stepFlowOf(steps: readonly StepInput[], now: Date): StepFlow | null {
  const ids = new Set(steps.map((step) => step.id))
  if (!steps.some((step) => step.blockedBy.some((blocker) => ids.has(blocker.id)))) return null

  const flow: StepFlow = { readyCount: 0, next: null, waiting: [] }
  for (const [index, step] of steps.entries()) {
    if (!isUnblocked(step)) continue
    const entry = { id: step.id, title: step.title, position: index + 1 }
    if (step.readyAt !== null && isWaiting(step.readyAt, now)) {
      flow.waiting.push({ ...entry, readyAt: step.readyAt })
    } else {
      flow.readyCount += 1
      flow.next ??= entry
    }
  }
  flow.waiting.sort(
    (a, b) => Date.parse(a.readyAt) - Date.parse(b.readyAt) || a.position - b.position,
  )
  return flow
}

/**
 * Derselbe Stand zu einem späteren Zeitpunkt: Abgelaufene Wartezeiten zählen
 * als bereit. So springt die Anzeige um, ohne den Server zu fragen.
 */
export function stepFlowAt(flow: StepFlow, now: Date): StepFlow {
  const ripe = flow.waiting.filter((step) => !isWaiting(step.readyAt, now))
  if (ripe.length === 0) return flow
  const next = [...(flow.next ? [flow.next] : []), ...ripe].reduce((first, step) =>
    step.position < first.position ? step : first,
  )
  return {
    readyCount: flow.readyCount + ripe.length,
    next: { id: next.id, title: next.title, position: next.position },
    waiting: flow.waiting.filter((step) => isWaiting(step.readyAt, now)),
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
