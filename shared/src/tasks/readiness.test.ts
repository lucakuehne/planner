import { describe, expect, it } from 'vitest'
import type { StatusCategory } from '../constants.js'
import { describeReadyAt, describeWait, isWaiting, readyAtOf } from './readiness.js'

const blocker = (
  completedAt: string | null,
  waitMinutes: number | null,
  statusCategory: StatusCategory = completedAt ? 'DONE' : 'OPEN',
) => ({ statusCategory, completedAt: completedAt ? new Date(completedAt) : null, waitMinutes })

const iso = (date: Date | null) => date?.toISOString() ?? null

describe('readyAtOf', () => {
  it('zählt ab dem Abschluss, auf die volle Minute abgerundet', () => {
    expect(iso(readyAtOf([blocker('2026-12-24T10:20:37.512Z', 50)]))).toBe(
      '2026-12-24T11:10:00.000Z',
    )
  })

  it('ist ohne Wartezeit und mit einem offenen Vorgänger null', () => {
    expect(readyAtOf([])).toBeNull()
    expect(readyAtOf([blocker('2026-12-24T10:20:00Z', null)])).toBeNull()
    expect(readyAtOf([blocker('2026-12-24T10:20:00Z', 50), blocker(null, null)])).toBeNull()
    expect(readyAtOf([blocker('2026-12-24T10:20:00Z', 50), blocker(null, 5, 'BLOCKED')])).toBeNull()
  })

  it('nimmt von mehreren das späteste Ende', () => {
    const ready = readyAtOf([
      blocker('2026-12-24T10:00:00Z', 90),
      blocker('2026-12-24T11:00:00Z', 10),
      blocker('2026-12-24T12:00:00Z', null),
    ])
    expect(iso(ready)).toBe('2026-12-24T11:30:00.000Z')
  })

  it('ein abgebrochener Vorgänger sperrt nicht und trägt nichts bei', () => {
    const cancelled = blocker('2026-12-24T10:00:00Z', 90, 'CANCELLED')
    expect(readyAtOf([cancelled])).toBeNull()
    expect(iso(readyAtOf([cancelled, blocker('2026-12-24T10:00:00Z', 5)]))).toBe(
      '2026-12-24T10:05:00.000Z',
    )
  })

  it('eine Stunde ist auch in der Nacht der Umstellung eine Stunde', () => {
    // 25.10.2026, 02:30 Sommerzeit; eine Stunde später ist es wieder 02:30.
    const autumn = readyAtOf([blocker('2026-10-25T00:30:00Z', 60)])!
    expect(iso(autumn)).toBe('2026-10-25T01:30:00.000Z')
    expect(describeReadyAt(autumn, new Date('2026-10-25T00:30:00Z'))).toBe('02:30')
    // 28.03.2027, 01:30; eine Stunde später ist es 03:30.
    const spring = readyAtOf([blocker('2027-03-28T00:30:00Z', 60)])!
    expect(describeReadyAt(spring, new Date('2027-03-28T00:30:00Z'))).toBe('03:30')
  })
})

describe('isWaiting', () => {
  it('endet genau auf die Minute', () => {
    const readyAt = '2026-12-24T11:10:00.000Z'
    expect(isWaiting(readyAt, new Date('2026-12-24T11:09:59.999Z'))).toBe(true)
    expect(isWaiting(readyAt, new Date(readyAt))).toBe(false)
    expect(isWaiting(null, new Date(readyAt))).toBe(false)
  })
})

describe('describeReadyAt', () => {
  const now = new Date('2026-12-24T10:20:00Z')

  it('nennt am selben Tag nur die Uhrzeit, sonst auch den Tag', () => {
    expect(describeReadyAt('2026-12-24T10:10:00Z', now)).toBe('11:10')
    expect(describeReadyAt('2026-12-24T22:59:00Z', now)).toBe('23:59')
    // Mitternacht in Zürich, nicht in UTC.
    expect(describeReadyAt('2026-12-24T23:00:00Z', now)).toBe('Fr. 25.12., 00:00')
    expect(describeReadyAt(new Date('2026-12-25T07:10:00Z'), now)).toBe('Fr. 25.12., 08:10')
  })
})

describe('describeWait', () => {
  it.each([
    [1, '1 min'],
    [30, '30 min'],
    [90, '1 h 30 min'],
    [120, '2 h'],
    [1440, '1 Tag'],
    [1530, '1 Tag 1 h 30 min'],
    [4320, '3 Tage'],
    [10_080, '7 Tage'],
  ])('%i Minuten sind «%s»', (minutes, text) => {
    expect(describeWait(minutes)).toBe(text)
  })
})
