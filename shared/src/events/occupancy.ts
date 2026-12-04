import { CAPACITY_RELEVANT_EVENT_STATUSES, type EventStatus } from '../constants.js'
import { makeInterval, type Interval } from '../time/interval.js'
import {
  APP_TIMEZONE,
  eachLocalDate,
  endOfLocalDayExclusive,
  localDateOf,
  startOfLocalDay,
  type PlainDate,
} from '../time/timezone.js'

/**
 * Ein Termin, soweit die Zeitrechnung ihn kennen muss.
 *
 * Ganztägige Termine tragen **echte Kalenderdaten** (`startDate`/`endDate`,
 * beide inklusiv), keine Zeitstempel um Mitternacht. Nur so bleibt „3.–5.
 * April" über einen späteren Zeitzonenwechsel hinweg off-by-one-frei.
 */
export interface EventLike {
  id: string
  startsAt: Date
  endsAt: Date
  isAllDay: boolean
  startDate: PlainDate | null
  endDate: PlainDate | null
  /** Vorlaufzeit in Minuten, die im Kalender mitblockiert. */
  travelBeforeMinutes: number
  /** Nachlaufzeit in Minuten. */
  travelAfterMinutes: number
  status: EventStatus
  /** Ganztägige Abwesenheit: setzt die Tageskapazität auf 0. */
  blocksCapacity: boolean
  /** «Belegt keine Zeit» bei `false`. Fehlend heisst belegt. */
  busy?: boolean
}

/** Belegt dieser Termin Zeit? Nicht durchgeführte Termine tun das nicht. */
export function occupiesTime(status: EventStatus): boolean {
  return CAPACITY_RELEVANT_EVENT_STATUSES.includes(status)
}

/**
 * Zählt dieser Termin zur Auslastung?
 *
 * Getrennt von `occupiesTime`, weil die Konflikterkennung weiter jeden
 * stattfindenden Termin sieht: ein Lieferfenster «belegt keine Zeit», aber
 * wer zur selben Zeit einen Arzttermin hat, soll das trotzdem merken.
 */
export function countsTowardLoad(event: Pick<EventLike, 'status' | 'busy'>): boolean {
  return occupiesTime(event.status) && event.busy !== false
}

/**
 * Leitet Start und Ende eines ganztägigen Termins aus den Kalenderdaten ab.
 *
 * `endDate` ist **inklusiv** (der letzte Tag gehört dazu), das Ergebnis-
 * intervall endet **exklusiv** am Folgetag. Ein eintägiger Termin am 03.09.
 * belegt also 03.09. 00:00 bis 04.09. 00:00 Ortszeit.
 */
export function allDayInterval(
  startDate: PlainDate,
  endDate: PlainDate,
  zone: string = APP_TIMEZONE,
): Interval {
  return makeInterval(startOfLocalDay(startDate, zone), endOfLocalDayExclusive(endDate, zone))
}

/**
 * Das Zeitfenster, das ein Termin tatsächlich blockiert — inklusive
 * Reisezeit-Puffer.
 *
 * Der Puffer zählt bewusst mit: zwei Termine an verschiedenen Orten, zwischen
 * denen keine Anfahrt passt, sind ein echter Konflikt und keine Kleinigkeit.
 */
export function occupiedInterval(event: EventLike, zone: string = APP_TIMEZONE): Interval {
  if (event.isAllDay) {
    if (!event.startDate) {
      throw new Error(`Ganztägiger Termin ${event.id} hat kein startDate.`)
    }
    // Bei ganztägigen Terminen ist ein Reisezeit-Puffer bedeutungslos.
    return allDayInterval(event.startDate, event.endDate ?? event.startDate, zone)
  }

  return makeInterval(
    new Date(event.startsAt.getTime() - event.travelBeforeMinutes * 60_000),
    new Date(event.endsAt.getTime() + event.travelAfterMinutes * 60_000),
  )
}

/**
 * Alle lokalen Kalendertage, die ein Termin berührt.
 *
 * Ein mehrtägiger Termin taucht damit an jedem betroffenen Tag auf, ohne dass
 * die Aufrufer selbst über Tagesgrenzen rechnen müssen.
 */
export function touchedLocalDates(event: EventLike, zone: string = APP_TIMEZONE): PlainDate[] {
  if (event.isAllDay && event.startDate) {
    return eachLocalDate(event.startDate, event.endDate ?? event.startDate)
  }

  const interval = occupiedInterval(event, zone)
  const first = localDateOf(interval.start, zone)
  // Das Intervallende ist exklusiv: endet ein Termin exakt um Mitternacht,
  // gehört der Folgetag nicht mehr dazu.
  const lastInstant = new Date(interval.end.getTime() - 1)
  const last = localDateOf(lastInstant, zone)

  return eachLocalDate(first, last)
}

/** Überschneidet der Termin das Fenster? Grundlage der Kalenderabfrage. */
export function overlapsWindow(
  event: EventLike,
  window: Interval,
  zone: string = APP_TIMEZONE,
): boolean {
  const occupied = occupiedInterval(event, zone)
  return (
    occupied.start.getTime() < window.end.getTime() &&
    window.start.getTime() < occupied.end.getTime()
  )
}

/**
 * Prüft die Gültigkeit der Zeitangaben eines Termins.
 *
 * Trennt die beiden Darstellungsformen sauber: ganztägig arbeitet mit
 * Kalenderdaten, zeitgebunden mit Zeitstempeln. Eine Mischung ist immer ein
 * Fehler in der aufrufenden Schicht.
 */
export function validateEventTiming(event: {
  isAllDay: boolean
  startsAt: Date | null
  endsAt: Date | null
  startDate: PlainDate | null
  endDate: PlainDate | null
  travelBeforeMinutes?: number
  travelAfterMinutes?: number
}): string[] {
  const problems: string[] = []

  if (event.isAllDay) {
    if (!event.startDate) problems.push('Ein ganztägiger Termin braucht ein Startdatum.')
    if (event.startDate && event.endDate && event.endDate < event.startDate) {
      problems.push('Das Enddatum liegt vor dem Startdatum.')
    }
  } else {
    if (!event.startsAt || !event.endsAt) {
      problems.push('Ein Termin mit Uhrzeit braucht Beginn und Ende.')
    } else if (event.endsAt.getTime() < event.startsAt.getTime()) {
      problems.push('Das Ende liegt vor dem Beginn.')
    }
    if (event.startDate || event.endDate) {
      problems.push('Kalenderdaten sind ganztägigen Terminen vorbehalten.')
    }
  }

  for (const [label, value] of [
    ['Die Vorlaufzeit', event.travelBeforeMinutes],
    ['Die Nachlaufzeit', event.travelAfterMinutes],
  ] as const) {
    if (value === undefined || value === null) continue
    if (!Number.isInteger(value) || value < 0) {
      problems.push(`${label} muss eine nicht negative Anzahl Minuten sein.`)
    } else if (value > 24 * 60) {
      problems.push(`${label} darf 24 Stunden nicht überschreiten.`)
    }
  }

  return problems
}
