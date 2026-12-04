/**
 * Routennamen als Konstanten, nicht als Zeichenketten im Code verstreut.
 *
 * Der Grund ist konkret: der Ansichtsumschalter und die Seitenleiste setzen
 * ihr Ziel aus Objektart und Ansicht zusammen (`aufgaben` + `kalender`). Wäre
 * das eine freie Zeichenkette, würde ein Tippfehler dort keinen Fehler beim
 * Übersetzen erzeugen, sondern eine Navigation ins Leere beim Klick.
 */

/** Aufgaben und Termine sind gleichwertig — die Objektart ist die erste Achse. */
export const AREAS = ['aufgaben', 'termine'] as const
export type Area = (typeof AREAS)[number]

/** Die zweite Achse: wie dieselben Objekte dargestellt werden. */
export const VIEWS = ['liste', 'kanban', 'kalender'] as const
export type View = (typeof VIEWS)[number]

/**
 * Welche Ansichten es **je Bereich** gibt — und in welcher Reihenfolge.
 *
 * Die beiden Bereiche sind gleichwertig, aber nicht gleichartig: eine Aufgabe
 * hat einen Status und wandert durch ihn hindurch, ein Termin hat einen
 * Zeitpunkt. Ein Kanban-Board für Termine hätte keine Spalten, die etwas
 * bedeuten, und eine Terminliste ist nur ein schlechterer Kalender. Deshalb
 * trägt der Umschalter nicht überall dieselben drei Knöpfe.
 *
 * Das erste Element ist zugleich die Vorgabe des Bereichs.
 */
export const VIEWS_BY_AREA: Record<Area, readonly View[]> = {
  aufgaben: ['liste', 'kanban', 'kalender'],
  termine: ['kalender'],
}

export const AREA_LABELS: Record<Area, string> = {
  aufgaben: 'Aufgaben',
  termine: 'Termine',
}

export const VIEW_LABELS: Record<View, string> = {
  liste: 'Liste',
  kanban: 'Kanban',
  kalender: 'Kalender',
}

/** Die Vorgabeansicht eines Bereichs. */
export function defaultViewOf(area: Area): View {
  return VIEWS_BY_AREA[area][0]!
}

export function isArea(value: unknown): value is Area {
  return typeof value === 'string' && (AREAS as readonly string[]).includes(value)
}

export function isView(value: unknown): value is View {
  return typeof value === 'string' && (VIEWS as readonly string[]).includes(value)
}

/** Gibt es diese Ansicht in diesem Bereich? */
export function isViewOf(area: Area, value: unknown): value is View {
  return isView(value) && VIEWS_BY_AREA[area].includes(value)
}

/**
 * Ansichten, die abgeschafft wurden, weil eine andere ihre Aufgabe übernimmt.
 *
 * „Planen" — eine Woche mit den ungeplanten Aufgaben daneben — ist im
 * Aufgaben-Kalender aufgegangen. Wer dort gearbeitet hat, soll nach dem
 * Wechsel nicht in der Liste landen, sondern dort, wo er jetzt plant.
 */
export const MERGED_VIEWS: Readonly<Record<string, View>> = { planen: 'kalender' }

/**
 * Eine gespeicherte Ansicht, auf den heutigen Stand gebracht.
 *
 * Gespeicherte Werte überleben jede neue Fassung der Anwendung. Ist die
 * Ansicht in einer anderen aufgegangen, gilt diese; gibt es sie gar nicht
 * mehr, `null` — dann bleibt die Vorgabe des Bereichs.
 */
export function storedViewOf(area: Area, value: unknown): View | null {
  if (isViewOf(area, value)) return value
  const merged = typeof value === 'string' ? MERGED_VIEWS[value] : undefined
  return merged && isViewOf(area, merged) ? merged : null
}
