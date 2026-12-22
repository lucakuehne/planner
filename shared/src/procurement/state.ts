import type { ItemState, ShipmentDirection, ShipmentOutKind, ShipmentState } from '../constants.js'
import { APP_TIMEZONE, localDateOf, type PlainDate } from '../time/timezone.js'
import { addPlainDays, timeOf } from './plain-date.js'

/**
 * Zustände von Sendungen und Artikeln — rein gerechnet, nie gespeichert.
 *
 * Gespeichert werden nur die Tatsachen (erwartet am, liegt bereit seit,
 * erledigt am). Ein abgelegter Zustand müsste bei jedem Tageswechsel
 * nachgeführt werden — «überfällig» wird eine Sendung, ohne dass jemand sie
 * anfasst.
 */

/** Ab so vielen Tagen nach dem erwarteten Tag gilt eine Sendung als überfällig. */
export const SHIPMENT_OVERDUE_DAYS = 3
/** Abholen/Aufgeben: Hinweis ab so vielen Tagen vor der Frist. */
export const PROCUREMENT_LOOKAHEAD_DAYS = 2
/** «bis»-Datum eines Artikels: Hinweis ab so vielen Tagen vorher. */
export const NEEDED_LOOKAHEAD_DAYS = 3
/** Die geschätzte Dauer eines erzeugten Abhol- bzw. Abgabegangs. */
export const ERRAND_TASK_MINUTES = 15
/** Dauer eines eingeplanten Einkaufs, wenn der Laden keine eigene Vorgabe hat. */
export const DEFAULT_SHOP_TRIP_MINUTES = 60

export interface ShipmentStateInput {
  direction: ShipmentDirection
  doneAt: string | Date | null
  readyAt: string | Date | null
  expectedOn: PlainDate | null
  pickupUntil: PlainDate | null
  sendBy: PlainDate | null
}

/** Der Tag eines Lieferfenster-Termins: ganztägig das startDate, sonst der lokale Tag von startsAt. */
export function shipmentEventDate(
  event: { isAllDay: boolean; startDate: PlainDate | null; startsAt: string | Date } | null,
  zone: string = APP_TIMEZONE,
): PlainDate | null {
  if (!event) return null
  if (event.isAllDay && event.startDate) return event.startDate
  const startsAt = event.startsAt instanceof Date ? event.startsAt : new Date(event.startsAt)
  return localDateOf(startsAt, zone)
}

/**
 * Der massgebliche Tag einer Sendung.
 *
 * IN: der Tag des Lieferfensters vor `expected_on` — wer ein Fenster
 * vereinbart hat, weiss es genauer als die Schätzung beim Bestellen.
 * OUT: «aufgeben bis».
 */
export function shipmentDate(s: ShipmentStateInput, eventDate: PlainDate | null): PlainDate | null {
  if (s.direction === 'OUT') return s.sendBy
  return eventDate ?? s.expectedOn
}

export function shipmentState(
  s: ShipmentStateInput,
  eventDate: PlainDate | null,
  today: PlainDate,
): ShipmentState {
  if (s.doneAt != null) return 'DONE'
  if (s.direction === 'OUT') return 'TO_SEND'
  if (s.readyAt != null) return 'READY'
  const date = shipmentDate(s, eventDate)
  // Reine Kalenderdaten im Format JJJJ-MM-TT vergleichen sich als Zeichenketten.
  if (date !== null && addPlainDays(date, SHIPMENT_OVERDUE_DAYS) <= today) return 'OVERDUE'
  return 'EXPECTED'
}

/** Ist eine Frist verpasst? Rot in Liste und Kalender. */
export function isShipmentLate(
  s: ShipmentStateInput,
  eventDate: PlainDate | null,
  today: PlainDate,
): boolean {
  const state = shipmentState(s, eventDate, today)
  if (state === 'OVERDUE') return true
  if (state === 'READY') return s.pickupUntil !== null && s.pickupUntil < today
  if (state === 'TO_SEND') return s.sendBy !== null && s.sendBy < today
  return false
}

export interface ItemStateInput {
  acquiredAt: string | Date | null
  listedAt: string | Date
  /**
   * «Bestellt» ohne Sendung (`ordered_at`). Fehlt das Feld, gilt der Artikel
   * als nicht bestellt: ältere Aufrufer rechnen wie bisher.
   */
  orderedAt?: string | Date | null
}

/**
 * Zählt die Bestellung noch?
 *
 * Nur, wenn sie seit dem letzten «auf die Liste» besteht (wie erledigte
 * Pakete in `relevantLinks`): Kommt ein Artikel wieder auf die Liste, ist die
 * alte Bestellung erledigt, ohne dass jemand sie löschen muss. Dieselbe Regel
 * steht in SQL in `orderedItemCondition` (Backend, `item-mapper.ts`).
 */
export function isOrderRelevant(item: ItemStateInput): boolean {
  if (item.orderedAt == null) return false
  return timeOf(item.orderedAt) >= timeOf(item.listedAt)
}

export interface ItemShipmentLink {
  direction: ShipmentDirection
  outKind: ShipmentOutKind | null
  doneAt: string | Date | null
  readyAt: string | Date | null
  /** `shipment_items.created_at` — seit wann der Artikel an der Sendung hängt. */
  linkedAt: string | Date
}

/**
 * Zählt diese Verknüpfung für den Artikel?
 *
 * Offene immer. Erledigte nur, wenn sie seit dem letzten «auf die Liste»
 * besteht — sonst gälte ein wieder aufgelisteter Artikel sofort wieder als
 * besorgt, weil sein altes Paket längst angekommen ist. `OUT/SEND` (ein
 * Geschenk, das man verschickt) zählt nie: es sagt nichts darüber, ob man den
 * Artikel noch braucht.
 */
function relevantLinks(
  item: ItemStateInput,
  links: readonly ItemShipmentLink[],
): ItemShipmentLink[] {
  const listedAt = timeOf(item.listedAt)
  return links.filter(
    (link) =>
      !(link.direction === 'OUT' && link.outKind === 'SEND') &&
      (link.doneAt == null || timeOf(link.linkedAt) >= listedAt),
  )
}

/**
 * Der Zustand eines Artikels.
 *
 * Aufrufer übergeben nur Verknüpfungen zu **nicht gelöschten** Sendungen.
 * Vorrang: zurück, besorgt, bereit, unterwegs, bestellt, offen. Abhaken lässt
 * `ordered_at` stehen: Nimmt man den Haken zurück, ist der Artikel wieder
 * «bestellt».
 * «Besorgt erst, wenn alle Pakete da sind» setzt `acquired_at` durch, nicht
 * diese Funktion.
 */
export function itemState(item: ItemStateInput, links: readonly ItemShipmentLink[]): ItemState {
  const relevant = relevantLinks(item, links)
  const open = relevant.filter((link) => link.doneAt == null)

  if (open.some((link) => link.direction === 'OUT' && link.outKind === 'RETURN')) {
    return 'RETURNING'
  }
  if (item.acquiredAt != null) return 'ACQUIRED'
  const inbound = open.filter((link) => link.direction === 'IN')
  if (inbound.some((link) => link.readyAt != null)) return 'READY'
  if (inbound.length > 0) return 'ON_THE_WAY'
  // Bestellt ohne Sendung: ein verfolgtes Paket sagt mehr, deshalb erst hier.
  if (isOrderRelevant(item)) return 'ORDERED'
  return 'OPEN'
}

/** Die relevanten IN-Verknüpfungen eines offenen Artikels sind alle erledigt (und es gibt mind. eine). */
export function allInboundDone(item: ItemStateInput, links: readonly ItemShipmentLink[]): boolean {
  const inbound = relevantLinks(item, links).filter((link) => link.direction === 'IN')
  return inbound.length > 0 && inbound.every((link) => link.doneAt != null)
}

/**
 * Die gelernte Gangreihenfolge eines Artikels in einem Laden.
 *
 * Ein gleitender Mittelwert: ein einzelner Einkauf in anderer Reihenfolge
 * (der Laden hat umgebaut, man hat etwas vergessen) verschiebt den Artikel,
 * wirft ihn aber nicht ans andere Ende.
 */
export function nextWalkRank(previous: number | null, position: number): number {
  return previous === null ? position : 0.5 * previous + 0.5 * position
}
