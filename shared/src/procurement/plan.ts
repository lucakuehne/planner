import type { IsoWeekday } from '../constants.js'
import { APP_TIMEZONE, localDateOf, type PlainDate } from '../time/timezone.js'
import { resolveWallClock } from '../time/wall-clock.js'
import { addPlainDays, mondayOf, plainDaysBetween, plainWeekday, timeOf } from './plain-date.js'

/**
 * Einen Einkauf einplanen — «jeden Do, 17:30».
 *
 * Aufgaben kennen keinen festen Rhythmus, nur «X nach Erledigung». Ein
 * Wocheneinkauf ist deshalb eine solche Serie mit der Einheit Woche plus
 * dieser **Einrastung**: der Nachfolger landet wieder auf einem der gewählten
 * Wochentage, auch wenn man einen Tag zu früh oder zu spät eingekauft hat.
 */
export interface PlanSlot {
  /** 1 = Mo … 7 = So, aufsteigend, ohne Doppel, mindestens einer. */
  weekdays: IsoWeekday[]
  /** `HH:MM` oder `null` = ohne Uhrzeit (dann ohne Zeitblock). */
  startTime: string | null
  durationMinutes: number
}

export const WEEKDAY_SHORT_DE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'] as const

/**
 * Der Tag des nächsten Einkaufs.
 *
 * Gezählt wird ab dem späteren von «abgehakt am» und «geplant am»: wer am
 * Mittwoch für Donnerstag einkauft, soll nicht schon am Donnerstag wieder
 * einkaufen müssen. Das Intervall gilt **je Woche** — in einer Einkaufswoche
 * kommen alle gewählten Wochentage dran, gemessen an der Woche der
 * abgehakten Instanz.
 */
export function nextShopTripDate(p: {
  completedOn: PlainDate
  /** Tag der abgehakten Instanz (lokaler Tag ihres frühesten Beginns). */
  occurrenceOn: PlainDate | null
  weekdays: readonly IsoWeekday[]
  /** 1 … 8 */
  intervalWeeks: number
}): PlainDate {
  const ref = p.occurrenceOn ?? p.completedOn
  const basis = p.completedOn > ref ? p.completedOn : ref
  const interval = Math.max(1, Math.floor(p.intervalWeeks))
  const refMonday = mondayOf(ref)

  // Spätestens nach (Intervall + 1) Wochen liegt ein passender Tag vor —
  // die Schranke hält die Schleife auch bei leerer Wochentagsliste endlich.
  const limit = 7 * (interval + 2)
  for (let offset = 1; offset <= limit; offset += 1) {
    const day = addPlainDays(basis, offset)
    if (!p.weekdays.includes(plainWeekday(day))) continue
    const weeks = plainDaysBetween(refMonday, mondayOf(day)) / 7
    if (weeks % interval === 0) return day
  }
  return addPlainDays(basis, 7 * interval)
}

/**
 * Beginn eines Zeitblocks: `date` + `startTime` als Wanduhrzeit.
 *
 * Über `resolveWallClock` und nie über Luxons `fromObject` — sonst rät die
 * Bibliothek den Versatz einer doppelten Herbst-Ortszeit aus dem heutigen
 * Datum (Repo-Gedächtnis).
 */
export function slotStart(date: PlainDate, startTime: string, zone: string = APP_TIMEZONE): Date {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number]
  const [hour, minute] = startTime.split(':').map(Number) as [number, number]
  return resolveWallClock({ year, month, day, hour, minute, second: 0 }, zone)
}

function joinDays(days: readonly IsoWeekday[]): string {
  const names = [...new Set(days)].sort((a, b) => a - b).map((d) => WEEKDAY_SHORT_DE[d - 1]!)
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} und ${names[names.length - 1]}`
}

/** «jeden Do, 17:30», «jeden Mo und Do», «alle 2 Wochen am Sa, 09:00». */
export function describePlanSlot(slot: PlanSlot, intervalWeeks: number): string {
  const days = joinDays(slot.weekdays)
  const rhythm = intervalWeeks <= 1 ? `jeden ${days}` : `alle ${intervalWeeks} Wochen am ${days}`
  return slot.startTime ? `${rhythm}, ${slot.startTime}` : rhythm
}

/**
 * Der Tag eines geplanten Gangs.
 *
 * Der früheste Zeitblock sagt am genauesten, wann man geht; sonst der
 * frühestmögliche Beginn; sonst der Tag der Deadline (die exklusive Grenze
 * minus eine Millisekunde, damit «bis Do» nicht zum Freitag wird). Nichts
 * davon: ungeplant.
 */
export function tripDateOf(
  t: {
    firstBlockStartsAt: string | Date | null
    earliestStartAt: string | Date | null
    latestEndAt: string | Date | null
  },
  zone: string = APP_TIMEZONE,
): PlainDate | null {
  if (t.firstBlockStartsAt != null) return localDateOf(new Date(timeOf(t.firstBlockStartsAt)), zone)
  if (t.earliestStartAt != null) return localDateOf(new Date(timeOf(t.earliestStartAt)), zone)
  if (t.latestEndAt != null) return localDateOf(new Date(timeOf(t.latestEndAt) - 1), zone)
  return null
}
