import type { StatusCategory, StatusSetDto, TaskDto, WorkspaceRole } from '@planner/shared'

/**
 * Woraus die Spalten des Boards entstehen.
 *
 * Es gibt genau ein Status-Set je Mandant, also eine Spalte je Status — mit
 * den Namen, Farben und der Reihenfolge, die der Benutzer selbst vergeben hat.
 * Als reine Funktionen, weil sich Reihenfolge und Schreibrecht so in drei
 * Zeilen prüfen lassen statt in einem Browser.
 */

export interface BoardColumn {
  /** Die Status-Id — eine Spalte ist genau ein Status. */
  key: string
  label: string
  color: string
  category: StatusCategory
}

/** Die Status in eigener Reihenfolge; `sortOrder`, nicht die Lieferreihenfolge. */
export function statusColumns(set: StatusSetDto): BoardColumn[] {
  return [...set.statuses]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((status) => ({
      key: status.id,
      label: status.name,
      color: status.color,
      category: status.category,
    }))
}

/** In welcher Spalte eine Aufgabe liegt. */
export function columnKeyOf(task: TaskDto): string {
  return task.statusId
}

/**
 * Dürfen Karten überhaupt bewegt werden?
 *
 * Wer im Mandanten nur lesen darf, bekommt vom Server ein 403. Eine Karte,
 * die man ziehen kann und die der Server dann ablehnt, ist schlechter als
 * eine, die sich gar nicht erst aufnehmen lässt. Solange die Rolle noch nicht
 * geladen ist, bleibt alles fest — kurz unbeweglich ist harmloser als kurz
 * beweglich und dann abgelehnt.
 */
export function canMoveCards(role: WorkspaceRole | undefined): boolean {
  return role !== undefined && role !== 'VIEWER'
}
