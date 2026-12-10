import {
  addLocalDays,
  localDateOf,
  startOfLocalDay,
  touchedLocalDates,
  type EventDto,
  type PlainDate,
} from '@planner/shared'

/**
 * Die Terminliste: Termine nach Tagen gruppiert (`docs/spec-terminliste.md`).
 *
 * Reine Logik ohne Vue, damit Tagesgrenzen, mehrtägige Termine und die
 * Reihenfolge ohne Browser prüfbar sind. Die Termine kommen aus dem
 * Kalenderfenster des Servers — Serien sind dort schon zu Instanzen
 * expandiert; hier wird nichts nachgerechnet.
 */

/** Welcher Teil eines Termins an diesem Tag steht. */
export type EventDayPart =
  /** Beginnt und endet an diesem Tag (oder ist ein eintägiger Ganztagstermin). */
  | 'ganz'
  /** Erster Tag eines mehrtägigen Termins. */
  | 'beginn'
  /** Ein Tag mitten in einem mehrtägigen Termin. */
  | 'mitte'
  /** Letzter Tag eines mehrtägigen Termins. */
  | 'ende'

export interface EventListEntry {
  /** Eindeutig je Tag: derselbe Termin steht an mehreren Tagen. */
  key: string
  event: EventDto
  part: EventDayPart
  /** Tag 2 von 3 — nur bei mehrtägigen Terminen. */
  dayIndex: number
  dayCount: number
}

export interface EventListDay {
  date: PlainDate
  entries: EventListEntry[]
}

/** Die Kalendertage, die ein Termin **ohne** Reisezeit berührt. */
export function eventDates(event: EventDto): PlainDate[] {
  // Ein Termin ohne Dauer um 00:00: `touchedLocalDates` rechnet den letzten
  // Tag aus «Ende minus 1 ms» und landet im Vortag — die Liste wäre leer,
  // während der Monatskalender ihn zeigt. Er gehört zu seinem Beginntag.
  if (!event.isAllDay && new Date(event.endsAt).getTime() <= new Date(event.startsAt).getTime()) {
    return [localDateOf(new Date(event.startsAt))]
  }
  // Die Reisezeit verschiebt im Kalender die Belegung, nicht den Termin: ein
  // Termin um 00:30 mit einer Stunde Anfahrt gehört in der Liste nur zum
  // eigenen Tag, nicht auch zum Vortag.
  return touchedLocalDates({
    ...event,
    startsAt: new Date(event.startsAt),
    endsAt: new Date(event.endsAt),
    travelBeforeMinutes: 0,
    travelAfterMinutes: 0,
  })
}

function partOf(index: number, count: number): EventDayPart {
  if (count <= 1) return 'ganz'
  if (index === 0) return 'beginn'
  return index === count - 1 ? 'ende' : 'mitte'
}

/**
 * Sortierschlüssel innerhalb eines Tages: Ganztägiges und durchlaufende
 * Tage oben, dann was an diesem Tag endet (es beginnt gewissermassen um
 * Mitternacht), dann nach Beginn.
 */
function rank(entry: EventListEntry, date: PlainDate): number {
  if (entry.event.isAllDay || entry.part === 'mitte') return Number.NEGATIVE_INFINITY
  if (entry.part === 'ende') return startOfLocalDay(date).getTime()
  return new Date(entry.event.startsAt).getTime()
}

/**
 * Termine nach Tagen, nur Tage mit Terminen, von `from` bis `to` (inklusiv).
 *
 * Mehrere Fenster können denselben Termin liefern (ein mehrtägiger reicht
 * über die Grenze); er zählt nur einmal.
 */
export function groupEventsByDay(
  events: readonly EventDto[],
  from: PlainDate,
  to: PlainDate,
): EventListDay[] {
  const byDate = new Map<PlainDate, EventListEntry[]>()
  const seen = new Set<string>()

  for (const event of events) {
    if (seen.has(event.id)) continue
    seen.add(event.id)
    const dates = eventDates(event)
    dates.forEach((date, index) => {
      if (date < from || date > to) return
      const entries = byDate.get(date) ?? []
      entries.push({
        key: `${event.id}|${date}`,
        event,
        part: partOf(index, dates.length),
        dayIndex: index + 1,
        dayCount: dates.length,
      })
      byDate.set(date, entries)
    })
  }

  return [...byDate.keys()].sort().map((date) => ({
    date,
    entries: byDate
      .get(date)!
      .sort(
        (a, b) =>
          rank(a, date) - rank(b, date) || a.event.title.localeCompare(b.event.title, 'de-CH'),
      ),
  }))
}

/** Länge eines nachladbaren Abschnitts: vier Wochen, weit unter den 100 Tagen des Servers. */
export const EVENT_LIST_PAGE_DAYS = 28

/**
 * Die Fenster der Liste: ab `start` je `EVENT_LIST_PAGE_DAYS` Tage,
 * `before` Abschnitte zurück und `after` Abschnitte vorwärts.
 *
 * Feste Grenzen ab heute statt eines wachsenden Fensters: jedes Fenster ist
 * ein eigener Cache-Eintrag, und «Weitere laden» lädt nur den neuen
 * Abschnitt statt alles noch einmal.
 */
export function eventListWindows(
  start: PlainDate,
  before: number,
  after: number,
): { from: PlainDate; to: PlainDate }[] {
  const anchor = startOfLocalDay(start)
  const windows: { from: PlainDate; to: PlainDate }[] = []
  for (let page = -before; page < after; page += 1) {
    const first = addLocalDays(anchor, page * EVENT_LIST_PAGE_DAYS)
    const last = addLocalDays(anchor, (page + 1) * EVENT_LIST_PAGE_DAYS - 1)
    windows.push({ from: localDateOf(first), to: localDateOf(last) })
  }
  return windows
}

/**
 * Endet der Termin genau um Mitternacht (nach seinem Beginn)? Dann ist sein
 * Ende das Ende des Vortags: «bis 24:00», nicht «bis 00:00».
 */
export function endsAtMidnight(event: Pick<EventDto, 'startsAt' | 'endsAt'>): boolean {
  const end = new Date(event.endsAt)
  if (end.getTime() <= new Date(event.startsAt).getTime()) return false
  return startOfLocalDay(localDateOf(end)).getTime() === end.getTime()
}
