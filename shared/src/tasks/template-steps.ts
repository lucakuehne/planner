import type { TaskDto } from '../contracts/tasks.js'
import type { StepTemplatePayload } from '../contracts/templates.js'

/**
 * Aus den Schritten einer Aufgabe werden die Schritte einer Vorlage
 * (`docs/entwurf-mehrteilige-aufgaben.md`, 6.5). Eine Rechnung für den Server,
 * der speichert, und für die Oberfläche, die vorher nennt, was wegfällt.
 */

/** Was von einem Schritt zählt. */
export type StepForTemplate = Pick<
  TaskDto,
  | 'id'
  | 'title'
  | 'descriptionMd'
  | 'estimatedDurationMinutes'
  | 'statusCategory'
  | 'places'
  | 'shopId'
  | 'blockedBy'
>

/** Eine Abhängigkeit, die eine Vorlage nicht abbilden kann: `step` wartet auch auf `blocker`. */
export interface TemplateStepLoss {
  step: string
  blocker: string
}

interface Before {
  title: string
  waitMinutes: number | null
}

/**
 * `steps` in der Reihenfolge der Anzeige.
 *
 * - Erledigte gehen mit, denn ein Ablauf wird oft erst nach dem ersten
 *   Durchlauf gespeichert. Abgebrochene nicht; sie werden wie beim Löschen
 *   überbrückt (`bridges.ts`): Bei A → B → C ohne B wartet C auf A, mit der
 *   Wartezeit nach A.
 * - Eine Abhängigkeit vom direkt vorherigen Schritt wird «nach vorherigem»,
 *   jede andere steht in `losses`. Ein abgebrochener Vorgänger ausserhalb der
 *   Aufgabe hält nichts auf und fehlt darum auch dort.
 * - Orte im Papierkorb fallen weg, wie bei der Vorlage selbst. Der Ort eines
 *   Gangs wird ein möglicher Ort, denn einen Gang trägt eine Vorlage nicht.
 */
export function stepsToTemplate(steps: readonly StepForTemplate[]): {
  steps: StepTemplatePayload[]
  losses: TemplateStepLoss[]
} {
  const byId = new Map(steps.map((step) => [step.id, step]))
  const isCancelled = (id: string) => byId.get(id)?.statusCategory === 'CANCELLED'

  /** Worauf ein Schritt ohne die abgebrochenen wartet, je Vorgänger die längste Wartezeit. */
  const beforeOf = (step: StepForTemplate, seen: ReadonlySet<string>): Map<string, Before> => {
    const found = new Map<string, Before>()
    const add = (id: string, before: Before) => {
      const known = found.get(id)
      if (!known || (before.waitMinutes ?? 0) > (known.waitMinutes ?? 0)) found.set(id, before)
    }
    for (const blocker of step.blockedBy) {
      const cancelled = isCancelled(blocker.id) ? byId.get(blocker.id) : undefined
      if (cancelled) {
        if (seen.has(cancelled.id)) continue
        for (const [id, before] of beforeOf(cancelled, new Set([...seen, cancelled.id]))) {
          add(id, before)
        }
      } else if (blocker.statusCategory !== 'CANCELLED') {
        add(blocker.id, { title: blocker.title, waitMinutes: blocker.waitMinutes })
      }
    }
    return found
  }

  const kept = steps.filter((step) => step.statusCategory !== 'CANCELLED')
  const losses: TemplateStepLoss[] = []
  const payloads = kept.map((step, index): StepTemplatePayload => {
    const before = beforeOf(step, new Set([step.id]))
    const previousId = kept[index - 1]?.id
    const previous = previousId === undefined ? undefined : before.get(previousId)
    for (const [id, { title }] of before) {
      if (id !== previousId) losses.push({ step: step.title, blocker: title })
    }
    const placeIds = step.places.filter((place) => !place.deleted).map((place) => place.id)
    if (step.shopId && !placeIds.includes(step.shopId)) placeIds.push(step.shopId)
    return {
      title: step.title,
      ...(step.descriptionMd ? { descriptionMd: step.descriptionMd } : {}),
      ...(step.estimatedDurationMinutes !== null
        ? { estimatedDurationMinutes: step.estimatedDurationMinutes }
        : {}),
      ...(placeIds.length > 0 ? { placeIds } : {}),
      afterPrevious: previous !== undefined,
      waitMinutesAfterPrevious: previous?.waitMinutes ?? null,
    }
  })
  return { steps: payloads, losses }
}
