import {
  isOpen,
  openBlockersOf,
  openEffort,
  type StepBlocker,
  type StepInput,
  type TaskDto,
} from '@planner/shared'
import { formatDuration } from '@/composables/useFormat'

/**
 * Texte zu den Schritten einer Aufgabe (`docs/entwurf-mehrteilige-aufgaben.md`,
 * 7.1, 7.2 und 17), einzige Quelle für Liste, Board und Aufgabendialog.
 * Die Logik dahinter teilt sich die Oberfläche mit dem Server
 * (`shared/src/tasks/steps.ts`).
 */

function stepCount(count: number): string {
  return count === 1 ? '1 Schritt' : `${count} Schritte`
}

/**
 * Der Stand an der Elternaufgabe: bei einem Ablauf der nächste Schritt, bei
 * einer Checkliste und wenn nichts mehr offen ist «2/5 Schritte». `null` ohne
 * Schritte.
 */
export function stepsSummary(
  task: Pick<TaskDto, 'subtaskCount' | 'openSubtaskCount' | 'stepFlow'>,
): string | null {
  const { subtaskCount: count, openSubtaskCount: open, stepFlow } = task
  if (count === 0) return null
  if (!stepFlow || open === 0) return `${count - open}/${count} Schritte`
  if (!stepFlow.next) return 'Kein Schritt bereit'
  if (stepFlow.readyCount > 1) return `${stepFlow.readyCount} Schritte bereit`
  return `Schritt ${stepFlow.next.position}/${count}: ${stepFlow.next.title}`
}

/** Worauf eine Aufgabe jetzt wartet. Eine erledigte oder abgebrochene wartet auf nichts mehr. */
export function currentBlockers(
  task: Pick<StepInput, 'statusCategory' | 'blockedBy'>,
): StepBlocker[] {
  return isOpen(task.statusCategory) ? openBlockersOf(task) : []
}

/** «nach: Planen, Material kaufen», solange ein offener Schritt auf Offenes wartet, sonst `null`. */
export function waitingText(step: Pick<StepInput, 'statusCategory' | 'blockedBy'>): string | null {
  const blockers = currentBlockers(step)
  return blockers.length > 0 ? `nach: ${blockerTitles(blockers)}` : null
}

export function blockerTitles(blockers: readonly Pick<StepBlocker, 'title'>[]): string {
  return blockers.map((blocker) => blocker.title).join(', ')
}

/**
 * «4 Schritte · noch 35 min». Fehlt bei einigen offenen Schritten die Dauer,
 * sagt der Kopf das, statt eine zu genaue Summe zu nennen.
 */
export function stepsHeading(
  steps: ReadonlyArray<Pick<StepInput, 'statusCategory' | 'estimatedDurationMinutes'>>,
): string {
  const count = stepCount(steps.length)
  const effort = openEffort(steps)
  if (!effort) return count
  const minutes = formatDuration(effort.minutes)
  return effort.missing > 0
    ? `${count} · noch mindestens ${minutes}, ${effort.missing} ohne Dauer`
    : `${count} · noch ${minutes}`
}

/** «Planen · Umzug»: wo für den Titel der Elternaufgabe keine eigene Zeile Platz hat. */
export function titleWithParent(title: string, parentTitle: string | null | undefined): string {
  return parentTitle ? `${title} · ${parentTitle}` : title
}

/**
 * Mit einem gelöschten Schritt fallen seine Abhängigkeiten weg. Der Hinweis
 * nennt, wer nun nicht mehr wartet; `null`, wenn niemand auf ihn wartete.
 */
export function releasedText(
  steps: ReadonlyArray<Pick<StepInput, 'title' | 'statusCategory' | 'blockedBy'>>,
  removed: Pick<StepInput, 'id' | 'title'>,
): string | null {
  const released = steps.filter((step) =>
    currentBlockers(step).some((blocker) => blocker.id === removed.id),
  )
  if (released.length === 0) return null
  const names = released.map((step) => `«${step.title}»`).join(', ')
  return `${names} ${released.length === 1 ? 'wartet' : 'warten'} nicht mehr auf «${removed.title}».`
}

/** Ist «nach vorherigem» an? Eine Kante zum direkt vorherigen Geschwister. */
export function followsPrevious(
  steps: ReadonlyArray<Pick<StepInput, 'id' | 'blockedBy'>>,
  index: number,
): boolean {
  const previous = steps[index - 1]
  return Boolean(previous && steps[index]?.blockedBy.some((blocker) => blocker.id === previous.id))
}
