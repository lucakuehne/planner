import { describe, expect, it } from 'vitest'
import type { IsoWeekday } from '../constants.js'
import { describePlanSlot, nextShopTripDate, slotStart, tripDateOf } from './plan.js'

describe('nextShopTripDate', () => {
  // 2026-12-03 ist ein Donnerstag, 2026-12-07 ein Montag.
  const cases: Array<[IsoWeekday[], number, string | null, string, string]> = [
    [[4], 1, '2026-12-03', '2026-12-03', '2026-12-10'],
    [[4], 1, '2026-12-03', '2026-12-02', '2026-12-10'],
    [[4], 1, '2026-12-03', '2026-12-05', '2026-12-10'],
    [[4], 1, '2026-12-03', '2026-12-11', '2026-12-17'],
    [[4], 2, '2026-12-03', '2026-12-03', '2026-12-17'],
    [[4], 2, '2026-12-03', '2026-12-11', '2026-12-17'],
    [[1, 4], 1, '2026-12-07', '2026-12-07', '2026-12-10'],
    [[1, 4], 2, '2026-12-07', '2026-12-07', '2026-12-10'],
    [[1, 4], 2, '2026-12-10', '2026-12-10', '2026-12-21'],
  ]

  for (const [weekdays, intervalWeeks, occurrenceOn, completedOn, expected] of cases) {
    it(`${weekdays.join('+')} alle ${intervalWeeks} Wo., geplant ${occurrenceOn}, abgehakt ${completedOn} → ${expected}`, () => {
      expect(nextShopTripDate({ completedOn, occurrenceOn, weekdays, intervalWeeks })).toBe(
        expected,
      )
    })
  }

  it('rechnet ohne geplanten Tag ab dem Abhaken', () => {
    expect(
      nextShopTripDate({
        completedOn: '2026-12-01',
        occurrenceOn: null,
        weekdays: [4],
        intervalWeeks: 1,
      }),
    ).toBe('2026-12-03')
  })

  it('hält alle 2 Wochen Mo und Do über mehrere Durchgänge im Takt', () => {
    let occurrence = '2026-12-07'
    const seen: string[] = []
    for (let i = 0; i < 4; i += 1) {
      occurrence = nextShopTripDate({
        completedOn: occurrence,
        occurrenceOn: occurrence,
        weekdays: [1, 4],
        intervalWeeks: 2,
      })
      seen.push(occurrence)
    }
    expect(seen).toEqual(['2026-12-10', '2026-12-21', '2026-12-24', '2027-01-04'])
  })
})

describe('slotStart', () => {
  it('bleibt über die Umstellung auf Winterzeit bei 17:30 Ortszeit', () => {
    // 2026-10-22: Sommerzeit (+02:00), 2026-10-29: Winterzeit (+01:00).
    expect(slotStart('2026-10-22', '17:30').toISOString()).toBe('2026-10-22T15:30:00.000Z')
    expect(slotStart('2026-10-29', '17:30').toISOString()).toBe('2026-10-29T16:30:00.000Z')
  })

  it('nimmt bei der doppelten Herbststunde das erste Vorkommen', () => {
    expect(slotStart('2026-10-25', '02:30').toISOString()).toBe('2026-10-25T00:30:00.000Z')
  })
})

describe('describePlanSlot', () => {
  it('beschreibt einen Wochentag mit Uhrzeit', () => {
    expect(describePlanSlot({ weekdays: [4], startTime: '17:30', durationMinutes: 60 }, 1)).toBe(
      'jeden Do, 17:30',
    )
  })

  it('verbindet zwei Tage mit «und», ohne Uhrzeit', () => {
    expect(describePlanSlot({ weekdays: [4, 1], startTime: null, durationMinutes: 60 }, 1)).toBe(
      'jeden Mo und Do',
    )
  })

  it('nennt das Intervall', () => {
    expect(describePlanSlot({ weekdays: [6], startTime: '09:00', durationMinutes: 45 }, 2)).toBe(
      'alle 2 Wochen am Sa, 09:00',
    )
    expect(describePlanSlot({ weekdays: [1, 3, 5], startTime: null, durationMinutes: 30 }, 1)).toBe(
      'jeden Mo, Mi und Fr',
    )
  })
})

describe('tripDateOf', () => {
  it('nimmt den frühesten Zeitblock, auch wenn er vor dem frühesten Beginn liegt', () => {
    expect(
      tripDateOf({
        firstBlockStartsAt: '2026-12-02T16:30:00.000Z',
        earliestStartAt: '2026-12-02T23:00:00.000Z',
        latestEndAt: null,
      }),
    ).toBe('2026-12-02')
  })

  it('nimmt sonst den lokalen Tag des frühesten Beginns', () => {
    expect(
      tripDateOf({
        firstBlockStartsAt: null,
        earliestStartAt: '2026-12-02T23:00:00.000Z',
        latestEndAt: '2026-12-03T23:00:00.000Z',
      }),
    ).toBe('2026-12-03')
  })

  it('nimmt bei der exklusiven Deadline den Tag davor', () => {
    // Deadline «Do, 03.12.» liegt als Fr 00:00 Ortszeit in der Datenbank.
    expect(
      tripDateOf({
        firstBlockStartsAt: null,
        earliestStartAt: null,
        latestEndAt: new Date('2026-12-03T23:00:00.000Z'),
      }),
    ).toBe('2026-12-03')
  })

  it('ist ohne jede Angabe ungeplant', () => {
    expect(tripDateOf({ firstBlockStartsAt: null, earliestStartAt: null, latestEndAt: null })).toBe(
      null,
    )
  })
})
