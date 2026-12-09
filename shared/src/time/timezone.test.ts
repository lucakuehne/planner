import { describe, expect, it } from 'vitest'
import {
  APP_TIMEZONE,
  eachLocalDate,
  endOfLocalDayExclusive,
  isPlainDate,
  isoWeekdayOf,
  localDateOf,
  localDayLengthMinutes,
  nextLocalDate,
  snapToGrid,
  startOfLocalDay,
} from './timezone.js'

// Europe/Zurich 2026: Umstellung auf Sommerzeit am 29.03., zurueck am 25.10.
const SPRING_FORWARD = '2026-03-29'
const FALL_BACK = '2026-10-25'
const NORMAL_DAY = '2026-09-03'

describe('APP_TIMEZONE', () => {
  it('ist fest auf Europe/Zurich gesetzt', () => {
    expect(APP_TIMEZONE).toBe('Europe/Zurich')
  })
})

describe('isPlainDate', () => {
  it('akzeptiert YYYY-MM-DD und lehnt alles andere ab', () => {
    expect(isPlainDate('2026-09-03')).toBe(true)
    expect(isPlainDate('2026-9-3')).toBe(false)
    expect(isPlainDate('2026-09-03T10:00:00Z')).toBe(false)
    expect(isPlainDate(new Date())).toBe(false)
    expect(isPlainDate(null)).toBe(false)
  })
})

describe('localDayLengthMinutes', () => {
  it('rechnet einen normalen Tag mit 1440 Minuten', () => {
    expect(localDayLengthMinutes(NORMAL_DAY)).toBe(1440)
  })

  it('rechnet den Umstellungstag im Fruehling mit 1380 Minuten', () => {
    expect(localDayLengthMinutes(SPRING_FORWARD)).toBe(1380)
  })

  it('rechnet den Umstellungstag im Herbst mit 1500 Minuten', () => {
    expect(localDayLengthMinutes(FALL_BACK)).toBe(1500)
  })
})

describe('startOfLocalDay / endOfLocalDayExclusive', () => {
  it('liefert am normalen Tag 22:00 UTC des Vortages (MESZ = UTC+2)', () => {
    expect(startOfLocalDay(NORMAL_DAY).toISOString()).toBe('2026-09-02T22:00:00.000Z')
  })

  it('setzt das Tagesende exklusiv auf den Beginn des Folgetages', () => {
    expect(endOfLocalDayExclusive(NORMAL_DAY).toISOString()).toBe(
      startOfLocalDay('2026-09-04').toISOString(),
    )
  })

  it('behandelt den Umstellungstag im Fruehling korrekt (00:00 existiert, 02:30 nicht)', () => {
    // 29.03.2026 00:00 MEZ = 23:00 UTC am 28.03.
    expect(startOfLocalDay(SPRING_FORWARD).toISOString()).toBe('2026-03-28T23:00:00.000Z')
    // Tagesende = 30.03. 00:00 MESZ = 29.03. 22:00 UTC
    expect(endOfLocalDayExclusive(SPRING_FORWARD).toISOString()).toBe('2026-03-29T22:00:00.000Z')
  })

  it('laesst keine Luecke oder Ueberlappung zwischen aufeinanderfolgenden Tagen', () => {
    for (const day of eachLocalDate('2026-03-27', '2026-03-31')) {
      const next = eachLocalDate(day, day)[0]!
      expect(endOfLocalDayExclusive(next).getTime()).toBeGreaterThan(
        startOfLocalDay(next).getTime(),
      )
    }
    expect(endOfLocalDayExclusive('2026-10-24').getTime()).toBe(
      startOfLocalDay('2026-10-25').getTime(),
    )
    expect(endOfLocalDayExclusive(FALL_BACK).getTime()).toBe(
      startOfLocalDay('2026-10-26').getTime(),
    )
  })
})

describe('localDateOf', () => {
  it('ordnet einen Zeitpunkt dem lokalen Kalendertag zu, nicht dem UTC-Tag', () => {
    // 02.09.2026 23:30 UTC ist in Zuerich schon der 03.09. (01:30 MESZ)
    expect(localDateOf(new Date('2026-09-02T23:30:00Z'))).toBe('2026-09-03')
    // 03.09.2026 21:30 UTC ist in Zuerich noch der 03.09. (23:30 MESZ)
    expect(localDateOf(new Date('2026-09-03T21:30:00Z'))).toBe('2026-09-03')
  })
})

describe('isoWeekdayOf', () => {
  it('zaehlt Montag als 1 und Sonntag als 7', () => {
    expect(isoWeekdayOf('2026-08-31')).toBe(1)
    expect(isoWeekdayOf('2026-09-06')).toBe(7)
  })
})

describe('eachLocalDate', () => {
  it('liefert beide Grenzen inklusiv', () => {
    expect(eachLocalDate('2026-09-01', '2026-09-03')).toEqual([
      '2026-09-01',
      '2026-09-02',
      '2026-09-03',
    ])
  })

  it('liefert einen einzelnen Tag bei gleichen Grenzen', () => {
    expect(eachLocalDate(NORMAL_DAY, NORMAL_DAY)).toEqual([NORMAL_DAY])
  })

  it('liefert eine leere Liste bei verdrehten Grenzen', () => {
    expect(eachLocalDate('2026-09-03', '2026-09-01')).toEqual([])
  })

  it('ueberspringt keinen Tag ueber den Umstellungstag hinweg', () => {
    expect(eachLocalDate('2026-03-28', '2026-03-30')).toEqual([
      '2026-03-28',
      '2026-03-29',
      '2026-03-30',
    ])
  })
})

describe('nextLocalDate', () => {
  it('liefert den Folgetag eines gewoehnlichen Tages', () => {
    expect(nextLocalDate(NORMAL_DAY)).toBe('2026-09-04')
  })

  it('stimmt ueber beide Zeitumstellungen hinweg', () => {
    // Vor- und Umstellungstag: 23 bzw. 25 Stunden, trotzdem genau ein Tag weiter.
    expect(nextLocalDate('2026-03-28')).toBe(SPRING_FORWARD)
    expect(nextLocalDate(SPRING_FORWARD)).toBe('2026-03-30')
    expect(nextLocalDate('2026-10-24')).toBe(FALL_BACK)
    expect(nextLocalDate(FALL_BACK)).toBe('2026-10-26')
  })

  it('wechselt ueber Monats-, Schaltjahres- und Jahresende', () => {
    expect(nextLocalDate('2026-09-30')).toBe('2026-10-01')
    expect(nextLocalDate('2026-02-28')).toBe('2026-03-01')
    expect(nextLocalDate('2028-02-28')).toBe('2028-02-29')
    expect(nextLocalDate('2026-12-31')).toBe('2027-01-01')
  })

  it('lehnt ein Datum im falschen Format ab', () => {
    expect(() => nextLocalDate('2026-9-3')).toThrow(TypeError)
  })
})

describe('snapToGrid', () => {
  it('rundet auf das naechste Vielfache der Rasterung', () => {
    expect(snapToGrid(new Date('2026-09-03T10:07:00Z'), 15).toISOString()).toBe(
      '2026-09-03T10:00:00.000Z',
    )
    expect(snapToGrid(new Date('2026-09-03T10:08:00Z'), 15).toISOString()).toBe(
      '2026-09-03T10:15:00.000Z',
    )
  })

  it('lehnt eine nicht positive Rasterung ab', () => {
    expect(() => snapToGrid(new Date(), 0)).toThrow(RangeError)
  })
})
