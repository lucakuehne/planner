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
 * bedeuten. Deshalb trägt der Umschalter nicht überall dieselben drei Knöpfe.
 *
 * Termine haben seit 12.2026 wieder eine Liste (`docs/spec-terminliste.md`):
 * auf dem Handy ist ein Tagesraster nur ein Schlüsselloch, die Liste zeigt
 * die nächsten Wochen auf einen Blick.
 *
 * Das erste Element ist die Vorgabe des Bereichs auf schmalen Bildschirmen;
 * auf breiten gilt `WIDE_DEFAULT_VIEW`, wo es davon abweicht.
 */
export const VIEWS_BY_AREA: Record<Area, readonly View[]> = {
  aufgaben: ['liste', 'kanban', 'kalender'],
  termine: ['liste', 'kalender'],
}

/**
 * Ansichten, die es auf schmalen Bildschirmen (unter `md`) nicht gibt
 * (24.12.2026). Das Kanban-Board der Aufgaben bringt auf dem Handy wenig:
 * eine Spalte passt auf den Bildschirm, das Ziehen zwischen Spalten ist
 * fummelig. Der Umschalter blendet es aus, `/aufgaben/kanban` führt auf dem
 * Handy in die Liste (`narrowViewRedirect`); am Computer bleibt alles gleich.
 */
export const NARROW_HIDDEN_VIEWS: Partial<Record<Area, readonly View[]>> = {
  aufgaben: ['kanban'],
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

/**
 * Vorgabe auf breiten Bildschirmen, wo sie von der ersten Ansicht abweicht.
 *
 * Am Computer ist der Wochenkalender die bessere Übersicht über Termine, am
 * Handy die Liste.
 */
export const WIDE_DEFAULT_VIEW: Partial<Record<Area, View>> = { termine: 'kalender' }

/**
 * Schmaler Bildschirm — unter `md` (768 px), wie überall in der Anwendung.
 *
 * Ohne Fenster (Tests in Node) gilt breit.
 */
export function isNarrowScreen(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(max-width: 767px)').matches
  )
}

/** Die Vorgabeansicht eines Bereichs — auf dem Handy eine andere als am Computer. */
export function defaultViewOf(area: Area, narrow: boolean = isNarrowScreen()): View {
  return (narrow ? undefined : WIDE_DEFAULT_VIEW[area]) ?? VIEWS_BY_AREA[area][0]!
}

/** Gibt es diese Ansicht auf diesem Bildschirm? (Am Handy ohne Kanban.) */
export function viewShownOn(area: Area, view: View, narrow: boolean): boolean {
  return (
    VIEWS_BY_AREA[area].includes(view) && !(narrow && NARROW_HIDDEN_VIEWS[area]?.includes(view))
  )
}

/** Die Ansichten des Umschalters auf diesem Bildschirm. */
export function viewsShownOn(area: Area, narrow: boolean): readonly View[] {
  return VIEWS_BY_AREA[area].filter((view) => viewShownOn(area, view, narrow))
}

/**
 * Wohin eine Bereichsroute auf diesem Bildschirm führt: `null`, wenn sie so
 * bleibt; sonst der Name der Vorgabeansicht (am Handy `aufgaben-kanban` →
 * `aufgaben-liste`).
 */
export function narrowViewRedirect(
  meta: { art?: Area; ansicht?: View },
  narrow: boolean,
): string | null {
  if (!meta.art || !meta.ansicht) return null
  if (viewShownOn(meta.art, meta.ansicht, narrow)) return null
  return `${meta.art}-${defaultViewOf(meta.art, narrow)}`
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
