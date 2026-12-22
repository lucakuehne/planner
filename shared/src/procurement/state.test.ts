import { describe, expect, it } from 'vitest'
import {
  allInboundDone,
  isOrderRelevant,
  isShipmentLate,
  itemState,
  nextWalkRank,
  shipmentDate,
  shipmentEventDate,
  shipmentState,
  type ItemShipmentLink,
  type ShipmentStateInput,
} from './state.js'

// Der 01.12.2026 ist ein Dienstag.
const HEUTE = '2026-12-01'

const inbound = (over: Partial<ShipmentStateInput> = {}): ShipmentStateInput => ({
  direction: 'IN',
  doneAt: null,
  readyAt: null,
  expectedOn: null,
  pickupUntil: null,
  sendBy: null,
  ...over,
})

const outbound = (over: Partial<ShipmentStateInput> = {}): ShipmentStateInput =>
  inbound({ direction: 'OUT', ...over })

describe('shipmentState (Wahrheitstafel)', () => {
  it('1: erledigt gewinnt immer', () => {
    expect(shipmentState(inbound({ doneAt: '2026-11-30T10:00:00Z' }), null, HEUTE)).toBe('DONE')
    expect(
      shipmentState(
        outbound({ doneAt: new Date('2026-11-30T10:00:00Z'), sendBy: '2026-11-01' }),
        null,
        HEUTE,
      ),
    ).toBe('DONE')
    expect(
      shipmentState(
        inbound({ doneAt: '2026-11-30T10:00:00Z', readyAt: '2026-11-29T10:00:00Z' }),
        '2026-11-01',
        HEUTE,
      ),
    ).toBe('DONE')
  })

  it('2: offen und ausgehend ist «zu verschicken», egal welches Datum', () => {
    expect(shipmentState(outbound(), null, HEUTE)).toBe('TO_SEND')
    expect(shipmentState(outbound({ sendBy: '2026-11-01' }), null, HEUTE)).toBe('TO_SEND')
  })

  it('3: liegt bereit vor jedem Datum', () => {
    expect(
      shipmentState(
        inbound({ readyAt: '2026-11-30T10:00:00Z', expectedOn: '2026-11-01' }),
        null,
        HEUTE,
      ),
    ).toBe('READY')
  })

  it('4: überfällig ab Datum + 3 Tage', () => {
    expect(shipmentState(inbound({ expectedOn: '2026-11-28' }), null, HEUTE)).toBe('OVERDUE')
  })

  it('5: zwei Tage drüber ist noch erwartet', () => {
    expect(shipmentState(inbound({ expectedOn: '2026-11-29' }), null, HEUTE)).toBe('EXPECTED')
  })

  it('6: ohne Datum erwartet', () => {
    expect(shipmentState(inbound(), null, HEUTE)).toBe('EXPECTED')
  })

  it('nimmt den Tag des Lieferfensters vor expected_on', () => {
    const s = inbound({ expectedOn: '2026-12-05' })
    expect(shipmentDate(s, '2026-11-20')).toBe('2026-11-20')
    expect(shipmentState(s, '2026-11-20', HEUTE)).toBe('OVERDUE')
    expect(shipmentDate(s, null)).toBe('2026-12-05')
  })

  it('nimmt bei ausgehenden «aufgeben bis»', () => {
    expect(shipmentDate(outbound({ sendBy: '2026-12-04' }), '2026-11-01')).toBe('2026-12-04')
  })
})

describe('isShipmentLate', () => {
  it('ist bei überfällig wahr', () => {
    expect(isShipmentLate(inbound({ expectedOn: '2026-11-20' }), null, HEUTE)).toBe(true)
  })

  it('ist bei verpasster Abholfrist wahr, am letzten Tag noch nicht', () => {
    const ready = { readyAt: '2026-11-25T10:00:00Z' }
    expect(isShipmentLate(inbound({ ...ready, pickupUntil: '2026-11-30' }), null, HEUTE)).toBe(true)
    expect(isShipmentLate(inbound({ ...ready, pickupUntil: HEUTE }), null, HEUTE)).toBe(false)
    expect(isShipmentLate(inbound(ready), null, HEUTE)).toBe(false)
  })

  it('ist bei verpasster Aufgabefrist wahr', () => {
    expect(isShipmentLate(outbound({ sendBy: '2026-11-30' }), null, HEUTE)).toBe(true)
    expect(isShipmentLate(outbound({ sendBy: '2026-12-02' }), null, HEUTE)).toBe(false)
  })

  it('ist bei erledigten und erwarteten Sendungen falsch', () => {
    expect(
      isShipmentLate(
        outbound({ sendBy: '2026-11-01', doneAt: '2026-11-02T00:00:00Z' }),
        null,
        HEUTE,
      ),
    ).toBe(false)
    expect(isShipmentLate(inbound({ expectedOn: '2026-11-29' }), null, HEUTE)).toBe(false)
  })
})

describe('shipmentEventDate', () => {
  it('nimmt bei ganztägigen Terminen das startDate', () => {
    expect(
      shipmentEventDate({
        isAllDay: true,
        startDate: '2026-12-03',
        startsAt: '2026-12-02T23:00:00.000Z',
      }),
    ).toBe('2026-12-03')
  })

  it('nimmt sonst den Tag in Ortszeit, nicht in UTC', () => {
    // 23:30 Ortszeit am 02.12. ist in UTC noch 22:30 — aber 00:30 Ortszeit am
    // 03.12. ist in UTC noch der 02.12.
    expect(
      shipmentEventDate({ isAllDay: false, startDate: null, startsAt: '2026-12-02T23:30:00.000Z' }),
    ).toBe('2026-12-03')
    expect(
      shipmentEventDate({
        isAllDay: false,
        startDate: null,
        startsAt: new Date('2026-12-02T22:30:00.000Z'),
      }),
    ).toBe('2026-12-02')
  })

  it('ist ohne Termin null', () => {
    expect(shipmentEventDate(null)).toBeNull()
  })
})

const LISTED = '2026-11-20T10:00:00.000Z'
const VORHER = '2026-11-10T10:00:00.000Z'
const NACHHER = '2026-11-21T10:00:00.000Z'

const link = (over: Partial<ItemShipmentLink> = {}): ItemShipmentLink => ({
  direction: 'IN',
  outKind: null,
  doneAt: null,
  readyAt: null,
  linkedAt: NACHHER,
  ...over,
})

const offen = { acquiredAt: null, listedAt: LISTED }
const besorgt = { acquiredAt: '2026-11-25T10:00:00.000Z', listedAt: LISTED }

describe('itemState (Wahrheitstafel)', () => {
  it('1: eine offene Rücksendung macht ihn «zurück», auch wenn er besorgt ist', () => {
    expect(itemState(besorgt, [link({ direction: 'OUT', outKind: 'RETURN' })])).toBe('RETURNING')
  })

  it('2: besorgt', () => {
    expect(itemState(besorgt, [])).toBe('ACQUIRED')
    expect(itemState(besorgt, [link()])).toBe('ACQUIRED')
  })

  it('3: ein offenes Paket liegt bereit', () => {
    expect(itemState(offen, [link(), link({ readyAt: '2026-11-26T10:00:00.000Z' })])).toBe('READY')
  })

  it('4: ein offenes Paket ist unterwegs', () => {
    expect(itemState(offen, [link()])).toBe('ON_THE_WAY')
  })

  it('5: sonst offen', () => {
    expect(itemState(offen, [])).toBe('OPEN')
  })

  it('zählt erledigte Verknüpfungen von vor dem Wieder-Auflisten nicht', () => {
    // Das alte Paket ist längst da — der Artikel steht trotzdem wieder auf der Liste.
    const alt = link({ linkedAt: VORHER, doneAt: '2026-11-12T10:00:00.000Z' })
    expect(itemState(offen, [alt])).toBe('OPEN')
    expect(allInboundDone(offen, [alt])).toBe(false)
  })

  it('zählt offene Verknüpfungen von vor dem Wieder-Auflisten weiter', () => {
    expect(itemState(offen, [link({ linkedAt: VORHER })])).toBe('ON_THE_WAY')
  })

  it('lässt ein Geschenk (OUT/SEND) den Zustand nie beeinflussen', () => {
    expect(itemState(besorgt, [link({ direction: 'OUT', outKind: 'SEND' })])).toBe('ACQUIRED')
    expect(itemState(offen, [link({ direction: 'OUT', outKind: 'SEND' })])).toBe('OPEN')
  })

  it('lässt eine erledigte Rücksendung den Zustand nicht mehr bestimmen', () => {
    expect(
      itemState(besorgt, [
        link({ direction: 'OUT', outKind: 'RETURN', doneAt: '2026-11-27T10:00:00.000Z' }),
      ]),
    ).toBe('ACQUIRED')
  })
})

describe('itemState: bestellt ohne Sendung', () => {
  const bestellt = { ...offen, orderedAt: '2026-11-22T10:00:00.000Z' }

  it('ist bestellt, solange nichts anderes mehr sagt', () => {
    expect(itemState(bestellt, [])).toBe('ORDERED')
    expect(isOrderRelevant(bestellt)).toBe(true)
  })

  it('lässt besorgt, unterwegs, bereit und zurück vorgehen', () => {
    const abgehakt = { ...bestellt, acquiredAt: '2026-11-25T10:00:00.000Z' }
    expect(itemState(abgehakt, [])).toBe('ACQUIRED')
    expect(itemState(bestellt, [link()])).toBe('ON_THE_WAY')
    expect(itemState(bestellt, [link({ readyAt: '2026-11-26T10:00:00.000Z' })])).toBe('READY')
    expect(itemState(abgehakt, [link({ direction: 'OUT', outKind: 'RETURN' })])).toBe('RETURNING')
  })

  it('ist nach dem Zurücknehmen des Hakens wieder bestellt', () => {
    expect(itemState({ ...bestellt, acquiredAt: null }, [])).toBe('ORDERED')
  })

  it('zählt eine Bestellung von vor dem Wieder-Auflisten nicht', () => {
    const alt = { ...offen, orderedAt: VORHER }
    expect(isOrderRelevant(alt)).toBe(false)
    expect(itemState(alt, [])).toBe('OPEN')
  })

  it('rechnet ohne das Feld wie bisher', () => {
    expect(isOrderRelevant(offen)).toBe(false)
    expect(itemState({ ...offen, orderedAt: null }, [])).toBe('OPEN')
  })
})

describe('allInboundDone', () => {
  it('ist wahr, wenn alle relevanten Pakete erledigt sind', () => {
    const done = '2026-11-27T10:00:00.000Z'
    expect(allInboundDone(offen, [link({ doneAt: done }), link({ doneAt: done })])).toBe(true)
  })

  it('ist falsch, solange ein Paket offen ist', () => {
    expect(allInboundDone(offen, [link({ doneAt: '2026-11-27T10:00:00.000Z' }), link()])).toBe(
      false,
    )
  })

  it('ist ohne Pakete falsch', () => {
    expect(allInboundDone(offen, [])).toBe(false)
    expect(allInboundDone(offen, [link({ direction: 'OUT', outKind: 'RETURN' })])).toBe(false)
  })
})

describe('nextWalkRank', () => {
  it('übernimmt beim ersten Mal die Position', () => {
    expect(nextWalkRank(null, 4)).toBe(4)
  })

  it('mittelt danach zur Hälfte', () => {
    expect(nextWalkRank(4, 2)).toBe(3)
    expect(nextWalkRank(3, 0)).toBe(1.5)
  })
})
