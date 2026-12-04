import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addCalendarOffset,
  addNominalDuration,
  compareWallClock,
  fromFloatingUtc,
  nominalDurationBetween,
  nominalDurationMinutes,
  resolveWallClock,
  startOfWallDay,
  toFloatingUtc,
  wallClockDate,
  wallClockOf,
  withWallTime,
} from './wall-clock.js'

/**
 * Die Wanduhrzeit.
 *
 * Hier stehen die Festlegungen, auf denen jede Serie ruht — vor allem die
 * beiden Sonderfälle der Zeitumstellung. Sie sind Luxons Verhalten, aber sie
 * werden hier geprüft, weil ein stiller Wechsel darin jede Wiederholung
 * verschieben würde.
 *
 * Europe/Zurich 2026: Sommerzeit vom 29.03. 02:00 bis 25.10. 03:00.
 */
const ZONE = 'Europe/Zurich'

describe('resolveWallClock', () => {
  it('ist für einen eindeutigen Zeitpunkt die Umkehrung von wallClockOf', () => {
    const instant = new Date('2026-06-15T14:23:45Z')
    expect(resolveWallClock(wallClockOf(instant, ZONE), ZONE).toISOString()).toBe(
      instant.toISOString(),
    )
  })

  // 02:30 gibt es am Frühjahrssonntag nicht — die Uhr springt von 02:00 auf
  // 03:00. Der Plan verlangt Auflösung nach vorn.
  it('löst eine nicht existierende Ortszeit vorwärts auf', () => {
    const at = resolveWallClock(
      { year: 2026, month: 3, day: 29, hour: 2, minute: 30, second: 0 },
      ZONE,
    )
    expect(at.toISOString()).toBe(new Date('2026-03-29T03:30:00+02:00').toISOString())
  })

  // 02:30 gibt es am Herbstsonntag zweimal. Der Plan verlangt das erste
  // Vorkommen, also noch Sommerzeit (+02:00).
  it('nimmt bei einer doppelten Ortszeit das erste Vorkommen', () => {
    const at = resolveWallClock(
      { year: 2026, month: 10, day: 25, hour: 2, minute: 30, second: 0 },
      ZONE,
    )
    expect(at.toISOString()).toBe('2026-10-25T00:30:00.000Z')
  })

  /*
   * Die Auflösung darf nicht davon abhängen, WANN gerechnet wird. Luxon allein
   * rät den Versatz aus dem heutigen Datum: im Winter gerechnet wäre 02:30
   * am Herbstsonntag das zweite Vorkommen — ein Zeitauslöser feuerte dann
   * am Umstellungstag zweimal, eine Serieninstanz wechselte ihren Schlüssel.
   */
  describe('unabhängig vom heutigen Datum', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    for (const heute of ['2026-01-15T12:00:00Z', '2026-07-15T12:00:00Z', '2026-10-25T01:45:00Z']) {
      it(`löst gleich auf, wenn heute ${heute} ist`, () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date(heute))
        expect(
          resolveWallClock(
            { year: 2026, month: 10, day: 25, hour: 2, minute: 30, second: 0 },
            ZONE,
          ).toISOString(),
        ).toBe('2026-10-25T00:30:00.000Z')
        expect(
          resolveWallClock(
            { year: 2026, month: 3, day: 29, hour: 2, minute: 30, second: 0 },
            ZONE,
          ).toISOString(),
        ).toBe(new Date('2026-03-29T03:30:00+02:00').toISOString())
        expect(
          resolveWallClock(
            { year: 2026, month: 12, day: 24, hour: 18, minute: 0, second: 0 },
            ZONE,
          ).toISOString(),
        ).toBe('2026-12-24T17:00:00.000Z')
      })
    }
  })
})

describe('schwebende Zeit', () => {
  it('trägt die Wanduhrzeit unverändert hin und zurück', () => {
    const wall = { year: 2026, month: 3, day: 29, hour: 2, minute: 30, second: 0 }
    expect(fromFloatingUtc(toFloatingUtc(wall))).toEqual(wall)
  })

  // Der eigentliche Zweck: in der Verkleidung ist die Zeitumstellung
  // unsichtbar, und eine Regel zählt Wochentage richtig ab.
  it('macht aus zwei Montagen beiderseits der Umstellung denselben Wochentag', () => {
    const vor = toFloatingUtc(wallClockOf(new Date('2026-03-23T09:00:00+01:00'), ZONE))
    const nach = toFloatingUtc(wallClockOf(new Date('2026-03-30T09:00:00+02:00'), ZONE))
    expect(nach.getTime() - vor.getTime()).toBe(7 * 24 * 60 * 60 * 1000)
  })
})

describe('addCalendarOffset', () => {
  // „In drei Monaten" ab dem 31. Januar ist der 30. April, nicht der 1. Mai.
  it('kappt auf den letzten Tag des Zielmonats', () => {
    expect(
      addCalendarOffset(
        { year: 2026, month: 1, day: 31, hour: 9, minute: 0, second: 0 },
        1,
        'MONTH',
      ),
    ).toEqual({ year: 2026, month: 2, day: 28, hour: 9, minute: 0, second: 0 })
    expect(
      addCalendarOffset(
        { year: 2026, month: 1, day: 31, hour: 9, minute: 0, second: 0 },
        3,
        'MONTH',
      ),
    ).toEqual({ year: 2026, month: 4, day: 30, hour: 9, minute: 0, second: 0 })
  })

  it('trifft im Schaltjahr den 29. Februar', () => {
    expect(
      addCalendarOffset(
        { year: 2028, month: 1, day: 31, hour: 8, minute: 0, second: 0 },
        1,
        'MONTH',
      ),
    ).toEqual({ year: 2028, month: 2, day: 29, hour: 8, minute: 0, second: 0 })
  })

  // Über die Umstellung hinweg bleibt die Uhrzeit stehen; erst beim Auflösen
  // verschiebt sich der UTC-Zeitpunkt.
  it('behält bei Tagen die Uhrzeit über die Zeitumstellung', () => {
    const start = wallClockOf(new Date('2026-10-18T09:00:00+02:00'), ZONE)
    const ziel = addCalendarOffset(start, 14, 'DAY')
    expect(ziel).toMatchObject({ year: 2026, month: 11, day: 1, hour: 9 })
    expect(resolveWallClock(ziel, ZONE).toISOString()).toBe('2026-11-01T08:00:00.000Z')
    expect(resolveWallClock(start, ZONE).toISOString()).toBe('2026-10-18T07:00:00.000Z')
  })

  it('rechnet Wochen und Jahre', () => {
    const start = { year: 2026, month: 5, day: 4, hour: 7, minute: 30, second: 0 }
    expect(addCalendarOffset(start, 2, 'WEEK')).toMatchObject({ month: 5, day: 18 })
    expect(addCalendarOffset(start, 1, 'YEAR')).toMatchObject({ year: 2027, month: 5, day: 4 })
  })
})

describe('nominale Dauer', () => {
  // Tage nominal: zwei Tage bleiben zwei Tage, auch wenn einer 23 Stunden hat.
  it('behält bei Tagen die Uhrzeit, auch über die Umstellung', () => {
    const dauer = nominalDurationBetween(
      new Date('2026-03-21T10:00:00+01:00'),
      new Date('2026-03-23T10:00:00+01:00'),
      ZONE,
    )
    expect(dauer).toMatchObject({ days: 2, hours: 0, minutes: 0 })

    const ende = addNominalDuration(new Date('2026-03-28T10:00:00+01:00'), dauer, ZONE)
    expect(ende.toISOString()).toBe(new Date('2026-03-30T10:00:00+02:00').toISOString())
  })

  // Der Zeitanteil unterhalb eines Tages dagegen ist echte Zeit — so schreibt
  // es RFC 5545 vor.
  it('rechnet den Anteil unterhalb eines Tages exakt', () => {
    const dauer = nominalDurationBetween(
      new Date('2026-03-28T22:00:00+01:00'),
      new Date('2026-03-29T10:00:00+02:00'),
      ZONE,
    )
    expect(dauer.days).toBe(0)
    expect(dauer.hours).toBe(11)

    const ende = addNominalDuration(new Date('2026-04-04T22:00:00+02:00'), dauer, ZONE)
    expect(ende.toISOString()).toBe(new Date('2026-04-05T09:00:00+02:00').toISOString())
  })

  it('rundet die Minutenlänge auf', () => {
    expect(nominalDurationMinutes({ days: 1, hours: 2, minutes: 30, seconds: 30 })).toBe(
      24 * 60 + 150 + 1,
    )
  })
})

describe('Kleinkram', () => {
  it('vergleicht zwei Wanduhrzeiten', () => {
    const a = { year: 2026, month: 1, day: 1, hour: 0, minute: 0, second: 0 }
    const b = { year: 2026, month: 1, day: 1, hour: 0, minute: 0, second: 1 }
    expect(compareWallClock(a, b)).toBeLessThan(0)
    expect(compareWallClock(b, a)).toBeGreaterThan(0)
    expect(compareWallClock(a, a)).toBe(0)
  })

  it('schreibt den Kalendertag mit führenden Nullen', () => {
    expect(wallClockDate({ year: 2026, month: 3, day: 7, hour: 9, minute: 0, second: 0 })).toBe(
      '2026-03-07',
    )
  })

  it('ersetzt die Uhrzeit und behält das Datum', () => {
    expect(
      withWallTime(
        { year: 2026, month: 3, day: 7, hour: 9, minute: 0, second: 0 },
        {
          hour: 18,
          minute: 45,
          second: 0,
        },
      ),
    ).toEqual({ year: 2026, month: 3, day: 7, hour: 18, minute: 45, second: 0 })
  })

  it('setzt auf Tagesbeginn', () => {
    expect(
      startOfWallDay({ year: 2026, month: 3, day: 7, hour: 9, minute: 30, second: 15 }),
    ).toEqual({ year: 2026, month: 3, day: 7, hour: 0, minute: 0, second: 0 })
  })
})
