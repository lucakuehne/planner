import type {
  DictationTaskDraft,
  StepTemplatePayload,
  TaskDto,
  TaskTemplatePayload,
  TemplateDto,
  TemplateStepLoss,
} from '@planner/shared'
import { formatDuration } from '@/composables/useFormat'
import { TAGS_ENABLED } from '@/lib/features'
import { stepCount, stepOrderText } from '@/lib/steps'

/**
 * Texte zu Vorlagen mit Schritten (`docs/entwurf-mehrteilige-aufgaben.md`, 19):
 * Auswahl, Schrittliste, «Als Vorlage speichern» und der Hinweis zur
 * Wiederholung.
 */

/** Wie viele Schritte eine Vorlage trägt (0 bei Terminen und einfachen Aufgaben). */
export function templateStepCount(template: Pick<TemplateDto, 'items'>): number {
  return template.items.filter((item) => item.parentItemId !== null).length
}

/** «Wäsche waschen · 3 Schritte» in jeder Auswahl, ohne Schritte nur der Name. */
export function templateOptionText(template: Pick<TemplateDto, 'name' | 'items'>): string {
  const count = templateStepCount(template)
  return count > 0 ? `${template.name} · ${stepCount(count)}` : template.name
}

/** «10 min · nach vorherigem · Wartezeit 1 h 30 min · Waschküche»; leer, wenn nichts zutrifft. */
export function templateStepText(
  step: StepTemplatePayload,
  placeNames: ReadonlyMap<string, string>,
): string {
  const parts: string[] = []
  if (step.estimatedDurationMinutes) parts.push(formatDuration(step.estimatedDurationMinutes))
  if (step.afterPrevious) parts.push(stepOrderText(step.waitMinutesAfterPrevious ?? 0))
  // Ein Ort im Papierkorb fehlt in der Liste und fällt auch beim Anwenden weg.
  const places = (step.placeIds ?? []).flatMap((id) => placeNames.get(id) ?? [])
  if (places.length > 0) parts.push(places.join(', '))
  return parts.join(' · ')
}

/**
 * «Dazu aus der Vorlage: Dauer 2 h · Orte Waschküche · Beschreibung · Erinnerung»: was sie
 * einer diktierten Aufgabe ausser den Schritten mitgibt, nämlich nur, was auf
 * der Karte leer ist (dieselbe Regel wie beim Übernehmen). `null`, wenn nichts.
 */
export function templateExtrasText(
  template: Pick<TemplateDto, 'items'>,
  draft: Pick<DictationTaskDraft, 'description' | 'estimatedMinutes' | 'places' | 'tagIds'>,
  placeNames: ReadonlyMap<string, string>,
): string | null {
  const root = template.items.find((item) => item.parentItemId === null)
  const payload = (root?.payload ?? {}) as TaskTemplatePayload
  const parts: string[] = []
  if (draft.estimatedMinutes === null && payload.estimatedDurationMinutes) {
    parts.push(`Dauer ${formatDuration(payload.estimatedDurationMinutes)}`)
  }
  const places = (payload.placeIds ?? []).flatMap((id) => placeNames.get(id) ?? [])
  if (draft.places.length === 0 && places.length > 0) parts.push(`Orte ${places.join(', ')}`)
  if (!draft.description && payload.descriptionMd) parts.push('Beschreibung')
  if (TAGS_ENABLED && draft.tagIds.length === 0 && payload.tagIds?.length) parts.push('Tags')
  // Erinnerung und Zuständigkeit kennt die Karte nicht; sie kommen immer mit.
  if (payload.reminderOffsetMinutes != null) parts.push('Erinnerung')
  if (payload.assigneeUserId) parts.push('Zuständigkeit')
  return parts.length > 0 ? `Dazu aus der Vorlage: ${parts.join(' · ')}` : null
}

/** Welche Abhängigkeiten eine Vorlage nicht abbildet, höchstens zwei mit Namen; `null` ohne. */
export function templateLossText(losses: readonly TemplateStepLoss[]): string | null {
  const [first, second, ...rest] = losses
  if (!first) return null
  let text = `Nicht übernommen: «${first.step}» wartet auch auf «${first.blocker}»`
  if (second) text += `, «${second.step}» auch auf «${second.blocker}»`
  if (rest.length > 0) {
    text += ` und ${rest.length} weitere ${rest.length === 1 ? 'Abhängigkeit' : 'Abhängigkeiten'}`
  }
  return `${text}.`
}

/**
 * Die Meldung nach dem Speichern. Bei einer erledigten Aufgabe, die sich
 * wiederholt, gibt es die nächste schon, ohne Schritte oder mit den bisherigen.
 */
export function templateSavedText(
  name: string,
  savedSteps: number,
  task: Pick<TaskDto, 'statusCategory' | 'afterCompletion' | 'parentTaskId'> | null = null,
): string {
  const saved = `Vorlage „${name}" gespeichert.`
  const late =
    savedSteps > 0 &&
    task?.statusCategory === 'DONE' &&
    task.afterCompletion !== null &&
    task.parentTaskId === null
  return late ? `${saved} Diese Schritte gelten ab der übernächsten Wiederholung.` : saved
}

/** Woher die Schritte bei der Wiederholung kommen, oder dass sie fehlen werden (`save`). */
export interface RepeatNote {
  text: string
  save: boolean
}

/** `repeats`: Wiederholt sich die Aufgabe nach dem Stand des Formulars? */
export function repeatNote(
  task: Pick<TaskDto, 'parentTaskId' | 'subtaskCount' | 'template'> | null,
  repeats: boolean,
): RepeatNote | null {
  if (!task || !repeats || task.parentTaskId !== null) return null
  if (task.template && task.template.stepCount > 0) {
    return {
      text: `Die Schritte kommen bei der Wiederholung aus der Vorlage «${task.template.name}».`,
      save: false,
    }
  }
  if (task.subtaskCount === 0) return null
  return { text: 'Schritte werden bei der Wiederholung nicht übernommen.', save: true }
}
