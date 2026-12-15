import type {
  ItemState,
  ProcurementHintKind,
  ShipmentDirection,
  ShipmentState,
} from '../constants.js'
import type { ProcurementHintDto, ProcurementSummaryDto } from '../contracts/procurement.js'
import type { PlainDate } from '../time/timezone.js'
import { addPlainDays } from './plain-date.js'
import { NEEDED_LOOKAHEAD_DAYS, PROCUREMENT_LOOKAHEAD_DAYS } from './state.js'

/**
 * Hinweise für Heute und das Briefing — rein, damit sie sich ohne Datenbank
 * prüfen lassen.
 */

export interface HintShipment {
  id: string
  title: string
  direction: ShipmentDirection
  state: ShipmentState
  date: PlainDate | null
  pickupUntil: PlainDate | null
  sendBy: PlainDate | null
  placeName: string | null
  /** Hängt an einer offenen, nicht gelöschten Aufgabe bzw. einem nicht gelöschten Termin. */
  coveredByTask: boolean
  coveredByEvent: boolean
}

export interface HintItem {
  id: string
  name: string
  state: ItemState
  neededBy: PlainDate | null
  shopIds: string[]
  mainShopName: string | null
}

/** Offene Aufgaben mit Laden und einem Tag ab heute. */
export interface HintTrip {
  shopId: string
  tripDate: PlainDate
}

/** Ausgabereihenfolge: das Dringendste zuerst. */
const HINT_ORDER: readonly ProcurementHintKind[] = [
  'OVERDUE',
  'EXPECTED_TODAY',
  'PICKUP_DUE',
  'SEND_DUE',
  'NEEDED_UNPLANNED',
]

/**
 * Die Hinweise der Heute-Karte.
 *
 * Eine Sendung an einer offenen Aufgabe oder an einem Termin erzeugt
 * **keinen** Hinweis — sie erscheint schon über die Aufgabe bzw. den Termin,
 * und derselbe Gang dreimal auf dem Bildschirm wäre Lärm.
 */
export function computeProcurementHints(
  input: {
    shipments: readonly HintShipment[]
    items: readonly HintItem[]
    trips: readonly HintTrip[]
  },
  today: PlainDate,
): ProcurementHintDto[] {
  const hints: ProcurementHintDto[] = []
  const soon = addPlainDays(today, PROCUREMENT_LOOKAHEAD_DAYS)
  const needed = addPlainDays(today, NEEDED_LOOKAHEAD_DAYS)

  const shipmentHint = (
    kind: ProcurementHintKind,
    s: HintShipment,
    date: PlainDate | null,
  ): ProcurementHintDto => ({
    kind,
    shipmentId: s.id,
    itemId: null,
    title: s.title,
    date,
    shopName: s.placeName,
  })

  for (const s of input.shipments) {
    if (s.coveredByTask || s.coveredByEvent) continue
    if (s.state === 'OVERDUE') {
      hints.push(shipmentHint('OVERDUE', s, s.date))
    } else if (s.direction === 'IN' && s.state === 'EXPECTED' && s.date === today) {
      hints.push(shipmentHint('EXPECTED_TODAY', s, s.date))
    } else if (s.state === 'READY' && s.pickupUntil !== null && s.pickupUntil <= soon) {
      // Auch verpasste Fristen: das Paket liegt vielleicht noch da.
      hints.push(shipmentHint('PICKUP_DUE', s, s.pickupUntil))
    } else if (s.state === 'TO_SEND' && s.sendBy !== null && s.sendBy <= soon) {
      hints.push(shipmentHint('SEND_DUE', s, s.sendBy))
    }
  }

  for (const item of input.items) {
    if (item.state !== 'OPEN' || item.neededBy === null || item.neededBy > needed) continue
    const neededBy = item.neededBy
    const planned = input.trips.some(
      (trip) =>
        item.shopIds.includes(trip.shopId) && trip.tripDate >= today && trip.tripDate <= neededBy,
    )
    if (planned) continue
    hints.push({
      kind: 'NEEDED_UNPLANNED',
      shipmentId: null,
      itemId: item.id,
      title: item.name,
      date: neededBy,
      shopName: item.mainShopName,
    })
  }

  return hints.sort((a, b) => {
    const byKind = HINT_ORDER.indexOf(a.kind) - HINT_ORDER.indexOf(b.kind)
    if (byKind !== 0) return byKind
    if (a.date !== b.date) {
      if (a.date === null) return 1
      if (b.date === null) return -1
      return a.date < b.date ? -1 : 1
    }
    return a.title.localeCompare(b.title, 'de-CH')
  })
}

/**
 * Die Besorgen-Zeile des Briefings — **ohne** Unterdrückung: das Briefing ist
 * eine Übersicht, keine Arbeitsliste, und dort soll das Paket auch dann
 * stehen, wenn ein Gang dafür geplant ist.
 */
export function summarizeProcurement(
  input: { shipments: readonly HintShipment[]; items: readonly HintItem[] },
  today: PlainDate,
): ProcurementSummaryDto {
  const soon = addPlainDays(today, PROCUREMENT_LOOKAHEAD_DAYS)
  return {
    dueItems: input.items.filter(
      (item) => item.state === 'OPEN' && item.neededBy !== null && item.neededBy <= today,
    ).length,
    arrivingToday: input.shipments
      .filter((s) => s.direction === 'IN' && s.state === 'EXPECTED' && s.date === today)
      .map((s) => ({ id: s.id, title: s.title })),
    pickups: input.shipments
      .filter((s) => s.state === 'READY')
      .map((s) => ({ id: s.id, title: s.title, place: s.placeName, until: s.pickupUntil })),
    sendsDue: input.shipments
      .filter((s) => s.state === 'TO_SEND' && s.sendBy !== null && s.sendBy <= soon)
      .map((s) => ({ id: s.id, title: s.title, date: s.sendBy })),
    overdue: input.shipments.filter((s) => s.state === 'OVERDUE').length,
  }
}

/**
 * Wird ein Artikel bald gebraucht? `neededBy` bis in `NEEDED_LOOKAHEAD_DAYS`
 * Tagen oder schon vorbei — dieselbe Grenze wie «Kein Einkauf geplant»; für
 * Online-Orte die Karte «Online bestellen» (Entwurf Orte, 6.1).
 */
export function isNeededSoon(neededBy: PlainDate | null, today: PlainDate): boolean {
  return neededBy !== null && neededBy <= addPlainDays(today, NEEDED_LOOKAHEAD_DAYS)
}
