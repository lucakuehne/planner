import { describe, expect, it } from 'vitest'
import { DICTATION_RUN_OUTCOMES } from './dictation-run.entity'
import {
  DictationRunsService,
  LIMIT_COUNTED_OUTCOMES,
  countsTowardLimit,
  limitDayStart,
} from './dictation-runs.service'

/*
 * Zählregel und Tagesgrenze des Tageslimits (`docs/spec-diktat.md`, 4.6,
 * 7.3). Die SQL-Zählung selbst prüfen die API-Tests gegen Postgres; hier nur,
 * welche Grenze und welche Ausgänge sie bekommt.
 */

describe('countsTowardLimit', () => {
  it.each([
    ['PENDING', true],
    ['OK', true],
    ['REFUSED', true],
    ['UNPARSABLE', true],
    ['MAX_TOKENS', true],
    ['TIMEOUT', true],
    ['NOT_SENT', false],
    ['ERROR', false],
  ] as const)('%s → %s', (outcome, counts) => {
    expect(countsTowardLimit(outcome)).toBe(counts)
  })

  it('deckt jeden Ausgang ab', () => {
    expect([...DICTATION_RUN_OUTCOMES].filter(countsTowardLimit)).toEqual([
      ...LIMIT_COUNTED_OUTCOMES,
    ])
  })
})

describe('limitDayStart: Zürcher Tag', () => {
  it('Winter (UTC+1): 23:30 UTC ist schon der nächste Zürcher Tag', () => {
    expect(limitDayStart(new Date('2026-12-02T23:30:00Z')).toISOString()).toBe(
      '2026-12-02T23:00:00.000Z',
    )
    expect(limitDayStart(new Date('2026-12-02T22:59:59Z')).toISOString()).toBe(
      '2026-12-01T23:00:00.000Z',
    )
  })

  it('Sommer (UTC+2)', () => {
    expect(limitDayStart(new Date('2026-07-01T21:59:00Z')).toISOString()).toBe(
      '2026-06-30T22:00:00.000Z',
    )
    expect(limitDayStart(new Date('2026-07-01T22:00:00Z')).toISOString()).toBe(
      '2026-07-01T22:00:00.000Z',
    )
  })

  it('Tag der Zeitumstellung (So 28.03.2027): Mitternacht ist noch Winterzeit', () => {
    expect(limitDayStart(new Date('2027-03-28T12:00:00Z')).toISOString()).toBe(
      '2027-03-27T23:00:00.000Z',
    )
  })
})

describe('DictationRunsService.countToday', () => {
  it('zählt ab dem Zürcher Tagesbeginn nur die zählenden Ausgänge, für die ganze Installation', async () => {
    const seen: Array<{ sql: string; params: unknown[] }> = []
    const db = {
      query: async (sql: string, params?: unknown[]) => {
        seen.push({ sql, params: params ?? [] })
        return [{ n: 7 }]
      },
    }
    const service = new DictationRunsService(
      {} as never,
      { now: () => new Date(), sleep: async () => {} },
      {} as never,
      {} as never,
    )
    await expect(service.countToday(db as never, new Date('2026-12-02T23:30:00Z'))).resolves.toBe(7)

    expect(seen).toHaveLength(1)
    const [dayStart, outcomes] = seen[0]!.params as [Date, string[]]
    expect(dayStart.toISOString()).toBe('2026-12-02T23:00:00.000Z')
    expect(outcomes).toEqual(['PENDING', 'OK', 'REFUSED', 'UNPARSABLE', 'MAX_TOKENS', 'TIMEOUT'])
    // Kein Filter nach Mandant oder Person: das Limit gilt für die Installation.
    expect(seen[0]!.sql).not.toMatch(/workspace_id|user_id/)
  })

  it('liefert 0 ohne Zeilen', async () => {
    const service = new DictationRunsService(
      {} as never,
      { now: () => new Date(), sleep: async () => {} },
      {} as never,
      {} as never,
    )
    await expect(
      service.countToday({ query: async () => [] } as never, new Date('2026-12-02T08:00:00Z')),
    ).resolves.toBe(0)
  })
})
