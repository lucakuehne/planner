import type { BriefingPayload } from '../contracts/notifications.js'
import type { ProcurementSummaryDto } from '../contracts/procurement.js'
import { APP_TIMEZONE } from '../time/timezone.js'

/**
 * Das Morgen-Briefing als Text — rein, damit es sich ohne Datenbank prüfen lässt.
 *
 * Eine Zeile Überblick im Titel, eine im Text: wie viele Termine, was fällig
 * und was überfällig ist, wie voll der Tag ist. Die Einzelheiten stehen in
 * der Nutzlast und zeigt das Zentrum aufgeklappt — eine Benachrichtigung ist
 * zum Überfliegen da, nicht zum Lesen.
 */

/** So viele Einträge je Liste landen in der Nutzlast; die Zahlen zählen alles. */
export const BRIEFING_LIST_LIMIT = 8

export interface BriefingSource {
  date: string
  events: ReadonlyArray<{ id: string; title: string; startsAt: string; isAllDay: boolean }>
  dueTasks: ReadonlyArray<{ taskId: string; title: string; parentTitle?: string | null }>
  /** Bereit nach einer Wartezeit; ohne die, die schon fällig oder überfällig sind. */
  readyTasks?: ReadonlyArray<{ taskId: string; title: string; parentTitle?: string | null }>
  overdueTasks: ReadonlyArray<{
    taskId: string
    title: string
    parentTitle?: string | null
    date: string
  }>
  capacity: { capacityMinutes: number | null; occupiedMinutes: number; isOverloaded: boolean }
  /** Die Besorgen-Lage; fehlt sie, entfällt die Zeile. */
  procurement?: ProcurementSummaryDto | null
}

export interface ComposedBriefing {
  title: string
  body: string
  payload: BriefingPayload
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function hours(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

/**
 * Die Besorgen-Zeile: «Besorgen: 1 Paket kommt, 2 abholen» — oder `null`,
 * wenn nichts ansteht. Nur Teile über null, damit die Zeile kurz bleibt.
 */
export function describeProcurementBriefing(s: ProcurementSummaryDto): string | null {
  const teile: string[] = []
  const kommen = s.arrivingToday.length
  if (kommen > 0) teile.push(kommen === 1 ? '1 Paket kommt' : `${kommen} Pakete kommen`)
  if (s.pickups.length > 0) teile.push(`${s.pickups.length} abholen`)
  if (s.sendsDue.length > 0) teile.push(`${s.sendsDue.length} aufgeben`)
  if (s.overdue > 0) teile.push(`${s.overdue} überfällig`)
  if (s.dueItems > 0) teile.push(`${s.dueItems} Artikel fällig`)
  return teile.length > 0 ? `Besorgen: ${teile.join(', ')}` : null
}

export function composeBriefing(
  source: BriefingSource,
  zone: string = APP_TIMEZONE,
): ComposedBriefing {
  const [y, mo, d] = source.date.split('-').map(Number) as [number, number, number]
  // Mittag UTC: sicher derselbe Kalendertag in jeder europäischen Zone.
  const day = new Date(Date.UTC(y, mo - 1, d, 12))
  const datum = new Intl.DateTimeFormat('de-CH', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: zone,
  }).format(day)
  const zeit = new Intl.DateTimeFormat('de-CH', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: zone,
  })

  const events = [...source.events].sort((a, b) => a.startsAt.localeCompare(b.startsAt))
  const teile: string[] = []
  if (events.length > 0) {
    const erster = events.find((e) => !e.isAllDay)
    teile.push(
      erster
        ? `${count(events.length, 'Termin', 'Termine')}, der erste um ${zeit.format(new Date(erster.startsAt))}`
        : count(events.length, 'Termin', 'Termine'),
    )
  }
  if (source.dueTasks.length > 0) {
    teile.push(`${count(source.dueTasks.length, 'Aufgabe', 'Aufgaben')} fällig`)
  }
  const ready = source.readyTasks ?? []
  if (ready.length > 0) teile.push(`${count(ready.length, 'Aufgabe', 'Aufgaben')} bereit`)
  if (source.overdueTasks.length > 0) {
    teile.push(`${source.overdueTasks.length} überfällig`)
  }
  const { capacityMinutes, occupiedMinutes, isOverloaded } = source.capacity
  if (capacityMinutes !== null && capacityMinutes > 0) {
    teile.push(
      `${hours(occupiedMinutes)} von ${hours(capacityMinutes)} verplant${isOverloaded ? ' — überlastet' : ''}`,
    )
  } else if (occupiedMinutes > 0) {
    teile.push(`${hours(occupiedMinutes)} verplant`)
  }
  const besorgen = source.procurement ? describeProcurementBriefing(source.procurement) : null
  if (besorgen) teile.push(besorgen)

  return {
    title: `Dein Tag: ${datum}`,
    body: teile.length > 0 ? teile.join(' · ') : 'Nichts geplant, nichts fällig.',
    payload: {
      date: source.date,
      events: events.slice(0, BRIEFING_LIST_LIMIT).map((e) => ({
        id: e.id,
        title: e.title,
        startsAt: e.startsAt,
        isAllDay: e.isAllDay,
      })),
      eventCount: events.length,
      dueTasks: source.dueTasks
        .slice(0, BRIEFING_LIST_LIMIT)
        .map((t) => ({ id: t.taskId, title: t.title, parentTitle: t.parentTitle ?? null })),
      dueCount: source.dueTasks.length,
      readyTasks: ready
        .slice(0, BRIEFING_LIST_LIMIT)
        .map((t) => ({ id: t.taskId, title: t.title, parentTitle: t.parentTitle ?? null })),
      readyCount: ready.length,
      overdueTasks: source.overdueTasks.slice(0, BRIEFING_LIST_LIMIT).map((t) => ({
        id: t.taskId,
        title: t.title,
        parentTitle: t.parentTitle ?? null,
        date: t.date,
      })),
      overdueCount: source.overdueTasks.length,
      occupiedMinutes,
      capacityMinutes,
      isOverloaded,
      procurement: source.procurement ?? null,
    },
  }
}
