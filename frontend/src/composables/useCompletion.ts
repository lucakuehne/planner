import type { TaskDto } from '@planner/shared'
import { formatDuration } from '@/composables/useFormat'

/**
 * Die beiden Regeln rund um die Ist-Dauer.
 *
 * Sie stehen hier und nicht in der Komponente, weil beide Entscheidungen sind
 * und keine Darstellung: **wann** überhaupt nach der tatsächlichen Dauer
 * gefragt wird, und **was** die Zahl hinterher aussagt. Beides muss sich
 * prüfen lassen, ohne eine Vue-Komponente zu montieren.
 *
 * Bewusst *nicht* hier: eine Bewertung der Abweichung. „45 min über der
 * Schätzung" ist eine Beobachtung, „zu langsam" wäre ein Urteil — und die
 * Anwendung urteilt nirgends über den Benutzer.
 */

/** Nur die Felder, auf die es ankommt — so ist die Regel auch einzeln prüfbar. */
export type CompletionFacts = Pick<
  TaskDto,
  | 'actualDurationMinutes'
  | 'estimatedDurationMinutes'
  | 'plannedMinutes'
  | 'suggestedActualDurationMinutes'
>

/**
 * Womit das Feld „tatsächlich gebraucht" vorbelegt wird — `null` heisst:
 * gar nicht erst fragen.
 *
 * Die Reihenfolge ist die Reihenfolge der Verlässlichkeit. Eine früher
 * erfasste Ist-Dauer ist eine Messung und schlägt alles andere; wer eine
 * Aufgabe wieder öffnet und erneut abhakt, will seine Zahl korrigieren und
 * nicht neu raten. Danach kommt die Summe der Zeitblöcke — sie sagt, wann
 * tatsächlich daran gearbeitet werden sollte. Erst zuletzt die Schätzung.
 *
 * Ohne all das bleibt die Frage aus: eine Aufgabe ohne Schätzung und ohne
 * Zeitblock hat nichts, woran sich eine Ist-Dauer messen liesse, und die
 * Frage wäre eine Hürde vor dem Häkchen ohne Gegenwert.
 */
export function suggestedActualMinutes(task: CompletionFacts): number | null {
  return (
    task.actualDurationMinutes ??
    task.suggestedActualDurationMinutes ??
    task.estimatedDurationMinutes ??
    null
  )
}

/**
 * Die Zeitbilanz einer Aufgabe als ein Satz — oder `null`, wenn es nichts zu
 * berichten gibt.
 *
 * Geplant und gebraucht stehen nebeneinander, weil erst das Paar etwas
 * aussagt: zwei Stunden eingeplant und eine gebraucht heisst etwas anderes
 * als eine Stunde eingeplant und eine gebraucht.
 */
export function timeSummary(task: CompletionFacts): string | null {
  const parts: string[] = []

  if (task.plannedMinutes > 0) parts.push(`${formatDuration(task.plannedMinutes)} eingeplant`)

  if (task.actualDurationMinutes) {
    const actual = `${formatDuration(task.actualDurationMinutes)} gebraucht`
    const estimate = task.estimatedDurationMinutes
    const diff = estimate ? task.actualDurationMinutes - estimate : 0
    parts.push(
      diff === 0
        ? actual
        : `${actual} — ${formatDuration(Math.abs(diff))} ${diff > 0 ? 'über' : 'unter'} der Schätzung`,
    )
  }

  return parts.length > 0 ? parts.join(' · ') : null
}
