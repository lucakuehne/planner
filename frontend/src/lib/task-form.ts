import type { AfterCompletionInputDto, CompletenessField, TaskDto } from '@planner/shared'
import { isoToDayInput } from '@/composables/useFormat'

/**
 * Der Stand des Aufgabenformulars und sein Vergleich mit dem Gespeicherten.
 *
 * Der Dialog geht mit dem auf, was die Ansicht gerade hat, und das kann älter
 * sein als der Server. Deshalb folgt ein unberührtes Feld dem frischen Stand
 * (`followServer`) und geht beim Speichern nicht mit (`unchangedBodyKeys`).
 */
export interface TaskFormState {
  title: string
  descriptionMd: string
  statusId: string
  earliestStartAt: string
  latestStartAt: string
  latestEndAt: string
  estimatedDurationMinutes: string
  tagIds: string[]
  /** Höchstens ein Wert: eine Erinnerung vor der Deadline. */
  reminderOffsets: number[]
  /** Die möglichen Orte (Entwurf Orte, 7.1); ein Gang hat stattdessen seinen Gang-Ort. */
  placeIds: string[]
  notNeeded: CompletenessField[]
  /** «X nach Erledigung»; `null` heisst: einmalige Aufgabe. */
  afterCompletion: AfterCompletionInputDto | null
}

/** Das Formular zu einer Aufgabe; `null` ergibt das leere Formular. */
export function taskFormState(task: TaskDto | null): TaskFormState {
  return {
    title: task?.title ?? '',
    descriptionMd: task?.descriptionMd ?? '',
    statusId: task?.statusId ?? '',
    earliestStartAt: isoToDayInput(task?.earliestStartAt ?? null),
    latestStartAt: isoToDayInput(task?.latestStartAt ?? null),
    // Die Deadline ist die exklusive Grenze; angezeigt wird der Tag davor.
    latestEndAt: isoToDayInput(task?.latestEndAt ?? null, true),
    estimatedDurationMinutes: task?.estimatedDurationMinutes
      ? String(task.estimatedDurationMinutes)
      : '',
    tagIds: [...(task?.tagIds ?? [])],
    reminderOffsets:
      task && task.reminderOffsetMinutes !== null ? [task.reminderOffsetMinutes] : [],
    placeIds: (task?.places ?? []).map((place) => place.id),
    notNeeded: [...(task?.notNeeded ?? [])],
    afterCompletion: task?.afterCompletion
      ? { offset: task.afterCompletion, dueOffsetDays: task.afterCompletionDueOffsetDays }
      : null,
  }
}

/** Gleicher Inhalt? Für Formularwerte: Texte, Listen und kleine Objekte. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].every((key) =>
    sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  )
}

/** Unberührte Felder (`current` wie `before`) bekommen den neuen Wert, geänderte bleiben. */
export function followServer(
  current: TaskFormState,
  before: TaskFormState,
  next: TaskFormState,
): TaskFormState {
  const pick = <K extends keyof TaskFormState>(key: K): Pick<TaskFormState, K> =>
    ({ [key]: sameValue(current[key], before[key]) ? next[key] : current[key] }) as Pick<
      TaskFormState,
      K
    >
  return Object.assign(
    { ...next },
    ...(Object.keys(next) as Array<keyof TaskFormState>).map((key) => pick(key)),
  ) as TaskFormState
}

/** Welche Formularfelder hinter einem Feld der Anfrage stehen. */
const BODY_SOURCES: Record<string, ReadonlyArray<keyof TaskFormState>> = {
  title: ['title'],
  descriptionMd: ['descriptionMd'],
  earliestStartAt: ['earliestStartAt'],
  latestStartAt: ['latestStartAt'],
  latestEndAt: ['latestEndAt'],
  estimatedDurationMinutes: ['estimatedDurationMinutes'],
  tagIds: ['tagIds'],
  // Ohne Deadline keine Erinnerung: Sie hängt an beiden.
  reminderOffsetMinutes: ['reminderOffsets', 'latestEndAt'],
  placeIds: ['placeIds'],
  notNeeded: ['notNeeded'],
  afterCompletion: ['afterCompletion'],
}

/** Was «Als Vorlage speichern» von der Aufgabe selbst übernimmt. */
const TEMPLATE_FIELDS: ReadonlyArray<keyof TaskFormState> = [
  'title',
  'descriptionMd',
  'estimatedDurationMinutes',
  'reminderOffsets',
  'tagIds',
  'placeIds',
  'notNeeded',
]

/** Steht im Formular etwas Ungespeichertes, das der Vorlage fehlen würde? */
export function hasUnsavedTemplateFields(current: TaskFormState, before: TaskFormState): boolean {
  return TEMPLATE_FIELDS.some((field) => !sameValue(current[field], before[field]))
}

/** Die Felder der Anfrage, an denen im Formular nichts geändert wurde. */
export function unchangedBodyKeys(current: TaskFormState, before: TaskFormState): string[] {
  return Object.entries(BODY_SOURCES)
    .filter(([, fields]) => fields.every((field) => sameValue(current[field], before[field])))
    .map(([key]) => key)
}
