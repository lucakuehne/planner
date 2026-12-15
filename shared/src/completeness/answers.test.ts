import { describe, expect, it } from 'vitest'
import { nextAfterCompletion } from '../recurrence/after-completion.js'
import {
  deadlineBoundary,
  quickDeadlineDate,
  seriesDeadlineBoundary,
  seriesDeadlineLabel,
} from './answers.js'

// Der 15.12.2026 ist ein Dienstag.
const TUESDAY = '2026-12-15'

describe('quickDeadlineDate', () => {
  it('rechnet Heute, Morgen, Ende Woche, Ende nächster Woche und Ende Monat', () => {
    expect(quickDeadlineDate('TODAY', TUESDAY)).toBe('2026-12-15')
    expect(quickDeadlineDate('TOMORROW', TUESDAY)).toBe('2026-12-16')
    expect(quickDeadlineDate('END_OF_WEEK', TUESDAY)).toBe('2026-12-20')
    expect(quickDeadlineDate('END_OF_NEXT_WEEK', TUESDAY)).toBe('2026-12-27')
    expect(quickDeadlineDate('END_OF_MONTH', TUESDAY)).toBe('2026-12-31')
  })

  it('am Sonntag ist «Ende Woche» heute; Februar und Jahreswechsel stimmen', () => {
    expect(quickDeadlineDate('END_OF_WEEK', '2026-12-20')).toBe('2026-12-20')
    expect(quickDeadlineDate('END_OF_MONTH', '2028-02-10')).toBe('2028-02-29')
    expect(quickDeadlineDate('TOMORROW', '2026-12-31')).toBe('2027-01-01')
  })
})

describe('Fristen als exklusive Grenze', () => {
  it('endet um Mitternacht nach dem letzten Tag (Ortszeit)', () => {
    expect(deadlineBoundary('2026-12-15').toISOString()).toBe('2026-12-15T23:00:00.000Z')
    // Sommerzeit: Mitternacht ist 22:00 UTC.
    expect(deadlineBoundary('2026-07-01').toISOString()).toBe('2026-07-01T22:00:00.000Z')
  })

  it('rechnet die Serienfrist wie der Nachfolger einer Serie', () => {
    const completed = new Date('2026-12-14T15:00:00Z')
    const next = nextAfterCompletion(completed, { count: 1, unit: 'DAY' }, 'Europe/Zurich', 3)
    expect(seriesDeadlineBoundary(next.occurrenceStart, 3).toISOString()).toBe(
      next.latestEndAt!.toISOString(),
    )
  })

  it('beschriftet die Serien-Antworten', () => {
    expect([0, 1, 3, 7].map(seriesDeadlineLabel)).toEqual([
      'Am selben Tag',
      '+1 Tag',
      '+3 Tage',
      '+1 Woche',
    ])
  })
})
