import { isOpen, type TaskDto } from '@planner/shared'

/**
 * Die Einkaufsschritte, die «Einkauf einplanen» datieren kann: offene Schritte
 * mit diesem Ort als Gang, ohne jedes Datum und ohne Zeitblock, in einer offenen
 * Aufgabe. Der Server prüft dasselbe nochmals (`STEP_NOT_PLANNABLE`).
 *
 * Zuerst der Schritt, dessen Aufgabe am frühesten fertig sein muss; ohne Frist
 * zuletzt, sonst in der gelieferten Reihenfolge.
 */
export function undatedErrandSteps(tasks: readonly TaskDto[], shopId: string): TaskDto[] {
  return tasks
    .filter(
      (task) =>
        task.shopId === shopId &&
        isOpen(task.statusCategory) &&
        task.parent !== null &&
        isOpen(task.parent.statusCategory) &&
        task.seriesId === null &&
        task.earliestStartAt === null &&
        task.latestStartAt === null &&
        task.latestEndAt === null &&
        task.plannedMinutes === 0,
    )
    .sort((a, b) => dueOf(a) - dueOf(b))
}

function dueOf(step: TaskDto): number {
  const due = step.parent?.latestEndAt
  return due ? Date.parse(due) : Number.MAX_SAFE_INTEGER
}
