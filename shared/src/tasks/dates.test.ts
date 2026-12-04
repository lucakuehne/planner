import { describe, expect, it } from 'vitest'
import { startOfLocalDay } from '../time/timezone.js'
import {
  MAX_ESTIMATED_DURATION_MINUTES,
  isOverdue,
  normalizeTaskDate,
  suggestLatestStart,
  validateTaskDates,
  type TaskDateFields,
} from './dates.js'

const empty: TaskDateFields = {
  earliestStartAt: null,
  latestStartAt: null,
  latestEndAt: null,
  estimatedDurationMinutes: null,
}

const d = (iso: string) => new Date(iso)
const codes = (f: Partial<TaskDateFields>) =>
  validateTaskDates({ ...empty, ...f }).map((v) => v.code)

describe('validateTaskDates', () => {
  it('akzeptiert eine Aufgabe ohne jede Datumsangabe', () => {
    expect(codes({})).toEqual([])
  })

  it('akzeptiert die korrekte Reihenfolge aller drei Daten', () => {
    expect(
      codes({
        earliestStartAt: d('2026-09-01T00:00:00Z'),
        latestStartAt: d('2026-09-05T00:00:00Z'),
        latestEndAt: d('2026-09-10T00:00:00Z'),
        estimatedDurationMinutes: 120,
      }),
    ).toEqual([])
  })

  it('beanstandet frueheste nach spaetester Startzeit', () => {
    expect(
      codes({
        earliestStartAt: d('2026-09-05T00:00:00Z'),
        latestStartAt: d('2026-09-01T00:00:00Z'),
      }),
    ).toContain('EARLIEST_START_AFTER_LATEST_START')
  })

  it('beanstandet fruehesten Start nach der Deadline', () => {
    expect(
      codes({
        earliestStartAt: d('2026-09-20T00:00:00Z'),
        latestEndAt: d('2026-09-10T00:00:00Z'),
      }),
    ).toContain('EARLIEST_START_AFTER_LATEST_END')
  })

  it('beanstandet spaetesten Start nach der Deadline', () => {
    expect(
      codes({
        latestStartAt: d('2026-09-20T00:00:00Z'),
        latestEndAt: d('2026-09-10T00:00:00Z'),
      }),
    ).toContain('LATEST_START_AFTER_LATEST_END')
  })

  it('erlaubt gleiche Zeitpunkte an allen Grenzen', () => {
    const same = d('2026-09-10T00:00:00Z')
    expect(codes({ earliestStartAt: same, latestStartAt: same, latestEndAt: same })).toEqual([])
  })

  it('beanstandet eine Dauer von 0 oder darunter', () => {
    expect(codes({ estimatedDurationMinutes: 0 })).toContain('ESTIMATED_DURATION_NOT_POSITIVE')
    expect(codes({ estimatedDurationMinutes: -30 })).toContain('ESTIMATED_DURATION_NOT_POSITIVE')
  })

  it('beanstandet eine gebrochene Minutenzahl', () => {
    expect(codes({ estimatedDurationMinutes: 12.5 })).toContain('ESTIMATED_DURATION_NOT_POSITIVE')
  })

  it('beanstandet eine unrealistisch grosse Dauer', () => {
    expect(codes({ estimatedDurationMinutes: MAX_ESTIMATED_DURATION_MINUTES + 1 })).toContain(
      'ESTIMATED_DURATION_TOO_LARGE',
    )
    expect(codes({ estimatedDurationMinutes: MAX_ESTIMATED_DURATION_MINUTES })).toEqual([])
  })

  it('prueft NICHT, ob die Deadline mit der Dauer erreichbar ist', () => {
    // Eine Machbarkeitsampel wurde ausdruecklich abgelehnt. Eine Aufgabe mit
    // 10 Tagen Aufwand und Deadline morgen ist hier voellig gueltig.
    expect(
      codes({
        earliestStartAt: d('2026-09-03T00:00:00Z'),
        latestEndAt: d('2026-09-04T00:00:00Z'),
        estimatedDurationMinutes: 10 * 24 * 60,
      }),
    ).toEqual([])
  })

  it('meldet mehrere Verstoesse gleichzeitig', () => {
    const result = codes({
      earliestStartAt: d('2026-09-20T00:00:00Z'),
      latestStartAt: d('2026-09-15T00:00:00Z'),
      latestEndAt: d('2026-09-10T00:00:00Z'),
      estimatedDurationMinutes: 0,
    })
    expect(result).toHaveLength(4)
  })
})

describe('suggestLatestStart', () => {
  it('zieht die geschaetzte Dauer von der Deadline ab', () => {
    const result = suggestLatestStart({
      latestEndAt: d('2026-09-10T00:00:00Z'),
      estimatedDurationMinutes: 120,
    })
    expect(result!.toISOString()).toBe('2026-09-09T22:00:00.000Z')
  })

  it('liefert null, wenn eine der beiden Angaben fehlt', () => {
    expect(suggestLatestStart({ latestEndAt: null, estimatedDurationMinutes: 120 })).toBeNull()
    expect(
      suggestLatestStart({
        latestEndAt: d('2026-09-10T00:00:00Z'),
        estimatedDurationMinutes: null,
      }),
    ).toBeNull()
  })

  it('rechnet ueber die Zeitumstellung hinweg mit echter verstrichener Zeit', () => {
    // Deadline 30.03.2026 00:00 lokal, Dauer 24h: der Sprung nach vorne
    // bedeutet, dass 24h vorher der 29.03. 01:00 lokal ist.
    const result = suggestLatestStart({
      latestEndAt: startOfLocalDay('2026-03-30'),
      estimatedDurationMinutes: 24 * 60,
    })
    expect(result!.toISOString()).toBe('2026-03-28T22:00:00.000Z')
  })
})

describe('normalizeTaskDate', () => {
  it('normalisiert ein inklusives Datum auf lokale Mitternacht', () => {
    expect(normalizeTaskDate(d('2026-09-03T14:37:00Z'), 'inclusive').toISOString()).toBe(
      startOfLocalDay('2026-09-03').toISOString(),
    )
  })

  it('normalisiert die Deadline auf den Beginn des Folgetages', () => {
    expect(normalizeTaskDate(d('2026-09-03T14:37:00Z'), 'exclusive-end').toISOString()).toBe(
      startOfLocalDay('2026-09-04').toISOString(),
    )
  })

  it('setzt keine 23:59:59-Grenze', () => {
    const normalized = normalizeTaskDate(d('2026-09-03T14:37:00Z'), 'exclusive-end')
    expect(normalized.getUTCSeconds()).toBe(0)
    expect(normalized.getUTCMilliseconds()).toBe(0)
  })

  it('ist an der Zeitumstellung stabil', () => {
    expect(normalizeTaskDate(d('2026-03-29T12:00:00Z'), 'exclusive-end').toISOString()).toBe(
      startOfLocalDay('2026-03-30').toISOString(),
    )
  })
})

describe('isOverdue', () => {
  it('gilt ab dem Erreichen der exklusiven Grenze als ueberfaellig', () => {
    const deadline = startOfLocalDay('2026-09-04')
    expect(isOverdue(deadline, new Date(deadline.getTime() - 1))).toBe(false)
    expect(isOverdue(deadline, deadline)).toBe(true)
    expect(isOverdue(deadline, new Date(deadline.getTime() + 1))).toBe(true)
  })

  it('ist ohne Deadline nie ueberfaellig', () => {
    expect(isOverdue(null, new Date())).toBe(false)
  })
})
