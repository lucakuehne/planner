import {
  countsTowardLoad,
  occupiedInterval,
  occupiesTime,
  type EventLike,
} from '../events/occupancy.js'
import {
  clipTo,
  durationMinutes,
  makeInterval,
  unionMinutes,
  type Interval,
} from '../time/interval.js'
import {
  APP_TIMEZONE,
  endOfLocalDayExclusive,
  startOfLocalDay,
  type PlainDate,
} from '../time/timezone.js'
import { capacityForDay, type CapacityProfile } from './profile.js'

/**
 * Die Tagesauslastung — die eine Rechnung, die Server und Browser teilen.
 *
 * Sie beantwortet drei Fragen: wie viel Zeit ist an diesem Tag belegt, wie
 * viel steht zur Verfügung, und ist ein Projektbudget überschritten. Aus ihr
 * entstehen der Auslastungsbalken und beide Warnungen.
 *
 * **Vereinigungsmenge, nicht Summe.** Zwei Termine, die sich zwei Stunden
 * überlappen, belegen nicht vier Stunden. Das klingt selbstverständlich und
 * ist der häufigste Fehler in solchen Rechnungen.
 *
 * Rein: kein I/O, kein `Date.now()`. Damit läuft sie im Server und im Browser
 * nachweislich gleich — und genau das ist die Bedingung dafür, dass der
 * Balken im Kalender dieselbe Zahl zeigt wie die Antwort des Servers.
 */

/** Ein Termin, wie die Kapazitätsrechnung ihn braucht. */
export type ScheduledEvent = EventLike

/** Ein selbst gelegter Zeitblock für eine Aufgabe. */
export interface TimeBlockLike {
  id: string
  startsAt: Date
  endsAt: Date
}

/** Ein belegtes Stück Tag, bereits auf die Tagesgrenzen zugeschnitten. */
export interface LoadSegment {
  kind: 'EVENT' | 'TIME_BLOCK'
  id: string
  start: Date
  end: Date
  minutes: number
}

export interface DayLoad {
  date: PlainDate
  /** Null, wenn für diesen Tag keine Obergrenze hinterlegt ist. */
  capacityMinutes: number | null
  occupiedMinutes: number
  segments: LoadSegment[]
  /** Nur wahr, wenn es überhaupt eine Obergrenze gibt und sie gerissen wird. */
  isOverloaded: boolean
}

export interface DayLoadInput {
  day: PlainDate
  events: readonly ScheduledEvent[]
  timeBlocks?: readonly TimeBlockLike[]
  /** Die Tagesobergrenze insgesamt. */
  globalProfile?: CapacityProfile | null
  zone?: string
}

export function computeDayLoad(input: DayLoadInput): DayLoad {
  const zone = input.zone ?? APP_TIMEZONE
  const window = makeInterval(
    startOfLocalDay(input.day, zone),
    endOfLocalDayExclusive(input.day, zone),
  )

  const counting = input.events.filter(countsTowardLoad)

  /**
   * Ganztägige Abwesenheit: setzt die Kapazität auf null.
   *
   * Ferien sind keine Belegung von acht Stunden, sondern das Fehlen des ganzen
   * Tages. Als Belegung gezählt würden sie 1440 Minuten ergeben und jede
   * andere Zahl des Tages erdrücken.
   *
   * **Nur an ihren eigenen Tagen.** Der Kalender reicht die Terminliste des
   * ganzen Fensters an jeden einzelnen Tag weiter; ohne diese Prüfung nähme
   * eine Abwesenheit in der übernächsten Woche schon heute die Kapazität.
   *
   * Über **alle** stattfindenden Termine, nicht nur `counting`: «belegt keine
   * Zeit» (`busy = false`) betrifft die Belegung, nicht die Abwesenheit — eine
   * Abwesenheit nimmt den Tag auch dann, wenn jemand das Häkchen gesetzt hat.
   */
  const blocksWholeDay = input.events.some(
    (event) =>
      occupiesTime(event.status) &&
      event.isAllDay &&
      event.blocksCapacity &&
      coversDay(event, input.day),
  )

  const segments: LoadSegment[] = []

  for (const event of counting) {
    // Ganztägige Termine erzeugen grundsätzlich keine Belegung — weder die
    // Abwesenheit (sie nimmt die Kapazität) noch der informative Ganztages-
    // eintrag, der sonst den Tag füllen würde, ohne dass jemand beschäftigt ist.
    if (event.isAllDay) continue

    const clipped = clipTo(occupiedInterval(event, zone), window)
    if (!clipped) continue
    segments.push(toSegment('EVENT', event.id, clipped))
  }

  for (const block of input.timeBlocks ?? []) {
    const clipped = clipTo(makeInterval(block.startsAt, block.endsAt), window)
    if (!clipped) continue
    segments.push(toSegment('TIME_BLOCK', block.id, clipped))
  }

  segments.sort((a, b) => a.start.getTime() - b.start.getTime())

  const occupiedMinutes = unionMinutes(segments.map(toInterval))

  const capacityMinutes = blocksWholeDay ? 0 : capacityForDay(input.globalProfile, input.day, zone)

  return {
    date: input.day,
    capacityMinutes,
    occupiedMinutes,
    // Ohne hinterlegte Obergrenze gibt es nichts zu überschreiten. Eine
    // Warnung ohne Bezugsgrösse wäre Lärm, kein Hinweis.
    isOverloaded: capacityMinutes !== null && occupiedMinutes > capacityMinutes,
    segments,
  }
}

/** Deckt ein ganztägiger Termin diesen Kalendertag ab? Beide Grenzen inklusiv. */
function coversDay(event: ScheduledEvent, day: PlainDate): boolean {
  if (!event.startDate) return false
  // Reine Kalenderdaten im Format JJJJ-MM-TT lassen sich als Zeichenketten
  // vergleichen — jeder Umweg über Zeitstempel holte die Zeitzone zurück,
  // die hier gerade nicht gemeint ist.
  return event.startDate <= day && day <= (event.endDate ?? event.startDate)
}

function toInterval(segment: LoadSegment): Interval {
  return makeInterval(segment.start, segment.end)
}

function toSegment(kind: LoadSegment['kind'], id: string, interval: Interval): LoadSegment {
  return {
    kind,
    id,
    start: interval.start,
    end: interval.end,
    minutes: durationMinutes(interval),
  }
}
