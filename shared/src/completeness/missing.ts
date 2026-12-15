import {
  CLOSED_STATUS_CATEGORIES,
  COMPLETENESS_FIELDS,
  COMPLETENESS_FIELDS_BY_TYPE,
  type CompletenessEntityType,
  type CompletenessField,
  type ItemState,
  type StatusCategory,
} from '../constants.js'

/**
 * Was als «fehlende Angabe» zählt (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * 6.6, Paket V1).
 *
 * Eine reine Regel an einer Stelle: Das Backend rechnet damit `missing` in den
 * DTOs (Formularzeile «Fehlt noch»), die Zählung in SQL
 * (`backend/src/completeness/completeness-sql.ts`) folgt derselben Regel, und
 * ein Vergleichstest prüft beide auf denselben Fällen.
 *
 * - **Aufgabe** (offen, nicht gelöscht, nur oberste Ebene): Dauer, Frist
 *   (bei Serienaufgaben: `dueOffsetDays` des Prototyps), Ort (Gang-Ort oder
 *   mögliche Orte; Orte im Papierkorb zählen als vorhanden, E12). Eine
 *   gesperrte Frist (Gang einer offenen Sendung) fehlt nie.
 * - **Termin** (nicht gelöscht, belegt Zeit, nicht ganztägig, kein
 *   Lieferfenster; Ende in der Zukunft, bei Serien: die Serie läuft noch):
 *   Ort, wenn `location` leer ist.
 * - **Besorgung** (Zustand OPEN): Ort, wenn keine Orte (auch keine im
 *   Papierkorb).
 *
 * Jeweils ausser die Angabe steht in `notNeeded` («Ignorieren»).
 */

export interface TaskCompletenessInput {
  statusCategory: StatusCategory
  parentTaskId: string | null
  deleted?: boolean
  estimatedDurationMinutes: number | null
  latestEndAt: string | Date | null
  /**
   * Die Serie einer wiederkehrenden Aufgabe: deren Frist ist «x Tage nach
   * Beginn» im Prototyp. `null` bei einer einmaligen Aufgabe.
   */
  series: { dueOffsetDays: number | null } | null
  /**
   * Die Frist folgt einer offenen Sendung, für die der Gang erzeugt wurde
   * (Deadline-Sperre): Dann fehlt sie nie, auch wenn sie leer ist.
   */
  deadlineLocked?: boolean
  /** Gang-Ort oder mögliche Orte — auch solche im Papierkorb. */
  hasPlace: boolean
  notNeeded: readonly string[]
}

export interface EventCompletenessInput {
  deleted?: boolean
  endsAt: string | Date
  isAllDay: boolean
  busy: boolean
  /** Lieferfenster einer Sendung (nicht gelöscht). */
  isDeliveryWindow: boolean
  location: string | null
  notNeeded: readonly string[]
  /**
   * Gehört der Termin zu einer Serie, zählt nicht sein Ende, sondern ob die
   * Serie noch läuft (`ends_at` leer oder in der Zukunft). `null` sonst.
   */
  series: { endsAt: string | Date | null } | null
}

export interface ItemCompletenessInput {
  state: ItemState
  deleted?: boolean
  /** Orte des Artikels — auch solche im Papierkorb. */
  hasPlace: boolean
  notNeeded: readonly string[]
}

function time(value: string | Date): number {
  return value instanceof Date ? value.getTime() : Date.parse(value)
}

/** Nur die bekannten Angaben der Art, ohne Doppel, in fester Reihenfolge. */
export function normalizeNotNeeded(
  values: readonly string[] | null | undefined,
  type: CompletenessEntityType = 'TASK',
): CompletenessField[] {
  const allowed = COMPLETENESS_FIELDS_BY_TYPE[type]
  const wanted = new Set(values ?? [])
  return allowed.filter((field) => wanted.has(field))
}

function without(
  fields: readonly CompletenessField[],
  notNeeded: readonly string[],
): CompletenessField[] {
  const ignored = new Set(notNeeded)
  return fields.filter((field) => !ignored.has(field))
}

export function missingTaskFields(task: TaskCompletenessInput): CompletenessField[] {
  if (task.deleted || task.parentTaskId !== null) return []
  if (CLOSED_STATUS_CATEGORIES.includes(task.statusCategory)) return []
  const fields: CompletenessField[] = []
  if (task.estimatedDurationMinutes === null) fields.push('DURATION')
  const hasDeadline = task.series ? task.series.dueOffsetDays !== null : task.latestEndAt !== null
  if (!hasDeadline && !task.deadlineLocked) fields.push('DEADLINE')
  if (!task.hasPlace) fields.push('PLACE')
  return without(fields, task.notNeeded)
}

export function missingEventFields(event: EventCompletenessInput, now: Date): CompletenessField[] {
  if (event.deleted || !event.busy || event.isAllDay || event.isDeliveryWindow) return []
  const running = event.series
    ? event.series.endsAt === null || time(event.series.endsAt) > now.getTime()
    : time(event.endsAt) > now.getTime()
  if (!running) return []
  if ((event.location ?? '').trim() !== '') return []
  return without(['PLACE'], event.notNeeded)
}

export function missingItemFields(item: ItemCompletenessInput): CompletenessField[] {
  if (item.deleted || item.state !== 'OPEN' || item.hasPlace) return []
  return without(['PLACE'], item.notNeeded)
}

/**
 * Die Löschregel (5.4, E8): Wer eine Angabe setzt, löscht ihre Marke. Aus dem
 * **Ergebnis** gerechnet, nicht aus der Anfrage — so steht im Formular nie
 * gleichzeitig «Frist 18.12.» und «Nicht nötig: Frist». Löscht jemand den
 * Wert später wieder, zählt die Angabe wieder als fehlend.
 */
export function settleNotNeeded(
  notNeeded: readonly string[] | null | undefined,
  has: Partial<Record<CompletenessField, boolean>>,
  type: CompletenessEntityType = 'TASK',
): CompletenessField[] {
  return normalizeNotNeeded(notNeeded, type).filter((field) => !has[field])
}

/** Gleich, ohne Rücksicht auf die Reihenfolge? */
export function sameFields(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const set = new Set(a)
  return b.every((value) => set.has(value))
}

/** Für Prüfungen ohne Zod (Prototypen in jsonb): nur bekannte Werte. */
export function isCompletenessField(value: unknown): value is CompletenessField {
  return typeof value === 'string' && (COMPLETENESS_FIELDS as readonly string[]).includes(value)
}
