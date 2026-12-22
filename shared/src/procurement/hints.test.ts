import { describe, expect, it } from 'vitest'
import {
  computeProcurementHints,
  summarizeProcurement,
  type HintItem,
  type HintShipment,
} from './hints.js'

// Der 01.12.2026 ist ein Dienstag.
const HEUTE = '2026-12-01'

const shipment = (over: Partial<HintShipment> = {}): HintShipment => ({
  id: 's',
  title: 'Paket',
  direction: 'IN',
  state: 'EXPECTED',
  date: null,
  pickupUntil: null,
  sendBy: null,
  placeName: null,
  coveredByTask: false,
  coveredByEvent: false,
  ...over,
})

const item = (over: Partial<HintItem> = {}): HintItem => ({
  id: 'i',
  name: 'Milch',
  state: 'OPEN',
  neededBy: null,
  shopIds: ['coop'],
  mainShopName: 'Coop',
  ...over,
})

const kinds = (input: Parameters<typeof computeProcurementHints>[0]): string[] =>
  computeProcurementHints(input, HEUTE).map((h) => h.kind)

describe('computeProcurementHints', () => {
  it('meldet jede Art von Hinweis, das Dringendste zuerst', () => {
    const hints = computeProcurementHints(
      {
        shipments: [
          shipment({ id: 'heute', state: 'EXPECTED', date: HEUTE }),
          shipment({ id: 'alt', state: 'OVERDUE', date: '2026-11-20' }),
          shipment({
            id: 'abholen',
            state: 'READY',
            pickupUntil: '2026-12-03',
            placeName: 'Post',
          }),
          shipment({ id: 'aufgeben', direction: 'OUT', state: 'TO_SEND', sendBy: '2026-12-02' }),
        ],
        items: [item({ id: 'milch', neededBy: '2026-12-04' })],
        trips: [],
      },
      HEUTE,
    )
    expect(hints.map((h) => [h.kind, h.shipmentId ?? h.itemId, h.date])).toEqual([
      ['OVERDUE', 'alt', '2026-11-20'],
      ['EXPECTED_TODAY', 'heute', HEUTE],
      ['PICKUP_DUE', 'abholen', '2026-12-03'],
      ['SEND_DUE', 'aufgeben', '2026-12-02'],
      ['NEEDED_UNPLANNED', 'milch', '2026-12-04'],
    ])
    expect(hints[2]!.shopName).toBe('Post')
    expect(hints[4]!.shopName).toBe('Coop')
  })

  it('ordnet innerhalb einer Art nach Datum', () => {
    const hints = computeProcurementHints(
      {
        shipments: [
          shipment({ id: 'b', state: 'OVERDUE', date: '2026-11-25' }),
          shipment({ id: 'a', state: 'OVERDUE', date: '2026-11-10' }),
        ],
        items: [],
        trips: [],
      },
      HEUTE,
    )
    expect(hints.map((h) => h.shipmentId)).toEqual(['a', 'b'])
  })

  it('unterdrückt Sendungen an einer Aufgabe oder einem Termin', () => {
    expect(
      kinds({
        shipments: [
          shipment({ state: 'OVERDUE', date: '2026-11-20', coveredByEvent: true }),
          shipment({ state: 'READY', pickupUntil: HEUTE, coveredByTask: true }),
        ],
        items: [],
        trips: [],
      }),
    ).toEqual([])
  })

  it('meldet auch verpasste Abholfristen, aber keine fernen', () => {
    expect(
      kinds({
        shipments: [
          shipment({ id: 'verpasst', state: 'READY', pickupUntil: '2026-11-28' }),
          shipment({ id: 'fern', state: 'READY', pickupUntil: '2026-12-04' }),
          shipment({ id: 'ohne', state: 'READY', pickupUntil: null }),
        ],
        items: [],
        trips: [],
      }),
    ).toEqual(['PICKUP_DUE'])
  })

  it('meldet einen fälligen Artikel nicht, wenn ein Gang bis dahin geplant ist', () => {
    const milch = item({ neededBy: '2026-12-03' })
    expect(
      kinds({ shipments: [], items: [milch], trips: [{ shopId: 'coop', tripDate: '2026-12-02' }] }),
    ).toEqual([])
    // Ein Gang erst nach dem «bis» hilft nicht.
    expect(
      kinds({ shipments: [], items: [milch], trips: [{ shopId: 'coop', tripDate: '2026-12-05' }] }),
    ).toEqual(['NEEDED_UNPLANNED'])
    // Ein Gang in einen anderen Laden auch nicht.
    expect(
      kinds({
        shipments: [],
        items: [milch],
        trips: [{ shopId: 'migros', tripDate: '2026-12-02' }],
      }),
    ).toEqual(['NEEDED_UNPLANNED'])
  })

  it('meldet Artikel erst ab drei Tagen vorher und nur offene', () => {
    expect(
      kinds({
        shipments: [],
        items: [
          item({ id: 'fern', neededBy: '2026-12-05' }),
          item({ id: 'unterwegs', neededBy: HEUTE, state: 'ON_THE_WAY' }),
          item({ id: 'ohne', neededBy: null }),
        ],
        trips: [],
      }),
    ).toEqual([])
  })
})

describe('summarizeProcurement', () => {
  it('zählt ohne Unterdrückung', () => {
    const summary = summarizeProcurement(
      {
        shipments: [
          shipment({ id: 'kommt', title: 'Monitor', date: HEUTE, coveredByEvent: true }),
          shipment({
            id: 'bereit',
            title: 'Schuhe',
            state: 'READY',
            placeName: 'Post',
            pickupUntil: '2026-12-10',
            coveredByTask: true,
          }),
          shipment({
            id: 'retour',
            title: 'Retour',
            direction: 'OUT',
            state: 'TO_SEND',
            sendBy: '2026-12-03',
          }),
          shipment({ id: 'spaeter', direction: 'OUT', state: 'TO_SEND', sendBy: '2026-12-09' }),
          shipment({ id: 'alt', state: 'OVERDUE', date: '2026-11-01' }),
        ],
        items: [
          item({ neededBy: HEUTE }),
          item({ neededBy: '2026-11-30' }),
          item({ neededBy: '2026-12-02' }),
          item({ neededBy: HEUTE, state: 'ACQUIRED' }),
          item({ neededBy: HEUTE, state: 'ORDERED' }),
        ],
      },
      HEUTE,
    )
    expect(summary).toEqual({
      dueItems: 2,
      arrivingToday: [{ id: 'kommt', title: 'Monitor' }],
      pickups: [{ id: 'bereit', title: 'Schuhe', place: 'Post', until: '2026-12-10' }],
      sendsDue: [{ id: 'retour', title: 'Retour', date: '2026-12-03' }],
      overdue: 1,
    })
  })
})
