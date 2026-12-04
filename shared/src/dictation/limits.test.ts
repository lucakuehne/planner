import { describe, expect, it } from 'vitest'
import { DICTATION_DEFAULT_DAILY_LIMIT } from '../contracts/dictation.js'
import { effectiveDictatedAt, isOverDailyLimit } from './limits.js'

describe('isOverDailyLimit', () => {
  it('sperrt erst, wenn das Limit erreicht ist', () => {
    expect(isOverDailyLimit(49, 50)).toBe(false)
    expect(isOverDailyLimit(50, 50)).toBe(true)
    expect(isOverDailyLimit(51, 50)).toBe(true)
  })

  it('sperrt bei Limit 0 jedes Aufteilen', () => {
    expect(isOverDailyLimit(0, 0)).toBe(true)
  })

  it('hat 50 als Vorgabe', () => {
    expect(DICTATION_DEFAULT_DAILY_LIMIT).toBe(50)
  })
})

describe('effectiveDictatedAt', () => {
  // Mi 02.12.2026, 09:15 Zürich
  const now = new Date('2026-12-02T08:15:00Z')
  const minutes = (n: number) => new Date(now.getTime() + n * 60_000)

  it('nimmt die Gerätezeit, wenn sie plausibel ist', () => {
    expect(effectiveDictatedAt(minutes(-60), now)).toEqual(minutes(-60))
    expect(effectiveDictatedAt(minutes(4), now)).toEqual(minutes(4))
    expect(effectiveDictatedAt(minutes(-6 * 24 * 60), now)).toEqual(minutes(-6 * 24 * 60))
  })

  it('nimmt die Serverzeit bei mehr als 5 Minuten in der Zukunft', () => {
    expect(effectiveDictatedAt(minutes(6), now)).toBe(now)
    expect(effectiveDictatedAt(minutes(5), now)).toEqual(minutes(5))
  })

  it('nimmt die Serverzeit bei mehr als 7 Tagen zurück', () => {
    expect(effectiveDictatedAt(minutes(-8 * 24 * 60), now)).toBe(now)
    expect(effectiveDictatedAt(minutes(-7 * 24 * 60), now)).toEqual(minutes(-7 * 24 * 60))
  })

  it('nimmt die Serverzeit bei einem ungültigen Zeitpunkt', () => {
    expect(effectiveDictatedAt(new Date('kein Datum'), now)).toBe(now)
  })
})
