import { describe, expect, it } from 'vitest'
import { eventSnapshot, shipmentSnapshot, taskSnapshot } from './target-snapshot.js'

describe('Schnappschüsse «vorher»', () => {
  it('Aufgabe: exklusive Frist → gemeinter Tag', () => {
    expect(
      taskSnapshot({
        title: 'Offerte',
        earliestStartAt: new Date('2026-12-02T23:00:00Z'),
        latestEndAt: new Date('2026-12-04T23:00:00Z'),
        estimatedMinutes: null,
        priority: 'NONE',
        statusCategory: 'OPEN',
      }),
    ).toMatchObject({ fromDate: '2026-12-03', dueDate: '2026-12-04' })
  })

  it('Termin 23:30 Zürich (UTC schon Folgetag nicht, aber Ende am Folgetag)', () => {
    const s = eventSnapshot({
      title: 'Nachtzug',
      isAllDay: false,
      startDate: null,
      endDate: null,
      startsAt: new Date('2026-12-03T22:30:00Z'),
      endsAt: new Date('2026-12-04T00:30:00Z'),
      location: null,
      status: 'PLANNED',
      seriesId: null,
      deliveryWindow: false,
    })
    expect(s).toMatchObject({
      date: '2026-12-03',
      startTime: '23:30',
      endDate: '2026-12-04',
      endTime: '01:30',
    })
  })

  it('ganztägig mehrtägig und eintägig', () => {
    const base = {
      title: 'Ferien',
      isAllDay: true,
      startsAt: new Date('2026-12-04T23:00:00Z'),
      endsAt: new Date('2026-12-06T23:00:00Z'),
      location: null,
      status: 'PLANNED' as const,
      seriesId: 'serie',
      deliveryWindow: false,
    }
    expect(
      eventSnapshot({ ...base, startDate: '2026-12-05', endDate: '2026-12-06' }),
    ).toMatchObject({
      allDay: true,
      date: '2026-12-05',
      endDate: '2026-12-06',
      startTime: null,
      seriesId: 'serie',
    })
    expect(
      eventSnapshot({ ...base, startDate: '2026-12-05', endDate: '2026-12-05' }).endDate,
    ).toBeNull()
  })

  it('Sendung: Art aus Richtung, Rücksendung und bereit', () => {
    const base = {
      title: 'Paket',
      done: false,
      expectedOn: null,
      pickupUntil: null,
      sendBy: null,
      tracking: null,
      merchant: null,
      pickupPlace: null,
    }
    expect(
      shipmentSnapshot({ ...base, direction: 'IN', outKind: null, readyAt: null }).shipmentType,
    ).toBe('EXPECTED')
    expect(
      shipmentSnapshot({ ...base, direction: 'IN', outKind: null, readyAt: new Date() })
        .shipmentType,
    ).toBe('READY')
    expect(
      shipmentSnapshot({ ...base, direction: 'OUT', outKind: 'RETURN', readyAt: null })
        .shipmentType,
    ).toBe('RETURN')
    expect(
      shipmentSnapshot({ ...base, direction: 'OUT', outKind: 'SEND', readyAt: null }).shipmentType,
    ).toBe('SEND')
  })
})
