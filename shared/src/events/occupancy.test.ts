import { describe, expect, it } from 'vitest'
import type { EventStatus } from '../constants.js'
import { durationMinutes, makeInterval } from '../time/interval.js'
import { startOfLocalDay } from '../time/timezone.js'
import {
  allDayInterval,
  countsTowardLoad,
  occupiedInterval,
  occupiesTime,
  overlapsWindow,
  touchedLocalDates,
  validateEventTiming,
  type EventLike,
} from './occupancy.js'

const timed = (start: string, end: string, extra: Partial<EventLike> = {}): EventLike => ({
  id: 'e1',
  startsAt: new Date(start),
  endsAt: new Date(end),
  isAllDay: false,
  startDate: null,
  endDate: null,
  travelBeforeMinutes: 0,
  travelAfterMinutes: 0,
  status: 'PLANNED',
  blocksCapacity: false,
  ...extra,
})

const allDay = (from: string, to: string, extra: Partial<EventLike> = {}): EventLike => ({
  ...timed('2026-09-03T00:00:00Z', '2026-09-03T00:00:00Z'),
  isAllDay: true,
  startDate: from,
  endDate: to,
  ...extra,
})

describe('occupiesTime', () => {
  it('zaehlt provisorisch, geplant und durchgefuehrt', () => {
    for (const status of ['PROVISIONAL', 'PLANNED', 'COMPLETED'] as EventStatus[]) {
      expect(occupiesTime(status), status).toBe(true)
    }
  })

  it('zaehlt nicht durchgefuehrte Termine nicht', () => {
    // Sonst blockiert ein abgesagter Termin dauerhaft Zeit im Kalender.
    expect(occupiesTime('NOT_COMPLETED')).toBe(false)
  })
})

describe('countsTowardLoad', () => {
  it('zaehlt einen Termin, der keine Zeit belegt, nicht zur Auslastung', () => {
    expect(countsTowardLoad({ status: 'PLANNED', busy: false })).toBe(false)
  })

  it('zaehlt einen Termin ohne Angabe wie bisher', () => {
    // Aeltere Zeilen und Prototypen kennen das Feld nicht: fehlend heisst belegt.
    expect(countsTowardLoad({ status: 'PLANNED' })).toBe(true)
    expect(countsTowardLoad({ status: 'PROVISIONAL', busy: true })).toBe(true)
  })

  it('bleibt bei nicht durchgefuehrten Terminen aus', () => {
    expect(countsTowardLoad({ status: 'NOT_COMPLETED', busy: true })).toBe(false)
  })
})

describe('allDayInterval', () => {
  it('belegt bei einem Tag genau 24 Stunden', () => {
    expect(durationMinutes(allDayInterval('2026-09-03', '2026-09-03'))).toBe(1440)
  })

  it('behandelt endDate als inklusiv', () => {
    // 3. bis 5. April sind drei Tage, nicht zwei.
    expect(durationMinutes(allDayInterval('2026-04-03', '2026-04-05'))).toBe(3 * 1440)
  })

  it('rechnet ueber die Zeitumstellung mit echter verstrichener Zeit', () => {
    // 29.03.2026 ist der Tag der Umstellung auf Sommerzeit: nur 23 Stunden.
    expect(durationMinutes(allDayInterval('2026-03-29', '2026-03-29'))).toBe(1380)
    // Und im Herbst 25 Stunden.
    expect(durationMinutes(allDayInterval('2026-10-25', '2026-10-25'))).toBe(1500)
  })

  it('beginnt an der lokalen Mitternacht, nicht an der UTC-Mitternacht', () => {
    expect(allDayInterval('2026-09-03', '2026-09-03').start.toISOString()).toBe(
      '2026-09-02T22:00:00.000Z',
    )
  })
})

describe('occupiedInterval', () => {
  it('nimmt bei einem Termin ohne Puffer genau seine Zeitspanne', () => {
    const interval = occupiedInterval(timed('2026-09-03T08:00:00Z', '2026-09-03T09:00:00Z'))
    expect(durationMinutes(interval)).toBe(60)
  })

  it('rechnet den Reisezeit-Puffer beidseitig hinzu', () => {
    const interval = occupiedInterval(
      timed('2026-09-03T08:00:00Z', '2026-09-03T09:00:00Z', {
        travelBeforeMinutes: 30,
        travelAfterMinutes: 15,
      }),
    )
    expect(durationMinutes(interval)).toBe(105)
    expect(interval.start.toISOString()).toBe('2026-09-03T07:30:00.000Z')
    expect(interval.end.toISOString()).toBe('2026-09-03T09:15:00.000Z')
  })

  it('ignoriert den Puffer bei ganztaegigen Terminen', () => {
    // Eine Anfahrt zu einem ganztaegigen Termin ist bedeutungslos.
    const interval = occupiedInterval(
      allDay('2026-09-03', '2026-09-03', { travelBeforeMinutes: 60, travelAfterMinutes: 60 }),
    )
    expect(durationMinutes(interval)).toBe(1440)
  })

  it('meldet einen ganztaegigen Termin ohne Datum als Fehler', () => {
    expect(() =>
      occupiedInterval(allDay('2026-09-03', '2026-09-03', { startDate: null })),
    ).toThrow()
  })

  it('nimmt bei fehlendem endDate den Starttag', () => {
    expect(
      durationMinutes(occupiedInterval(allDay('2026-09-03', '2026-09-03', { endDate: null }))),
    ).toBe(1440)
  })
})

describe('touchedLocalDates', () => {
  it('liefert bei einem Termin innerhalb eines Tages genau diesen Tag', () => {
    expect(touchedLocalDates(timed('2026-09-03T08:00:00Z', '2026-09-03T09:00:00Z'))).toEqual([
      '2026-09-03',
    ])
  })

  it('verteilt einen mehrtaegigen Termin auf alle beruehrten Tage', () => {
    // Di 22:00 bis Do 03:00 Ortszeit.
    const event = timed('2026-09-01T20:00:00Z', '2026-09-03T01:00:00Z')
    expect(touchedLocalDates(event)).toEqual(['2026-09-01', '2026-09-02', '2026-09-03'])
  })

  it('zaehlt den Folgetag nicht mit, wenn ein Termin exakt um Mitternacht endet', () => {
    const event = timed('2026-09-03T20:00:00Z', startOfLocalDay('2026-09-04').toISOString())
    expect(touchedLocalDates(event)).toEqual(['2026-09-03'])
  })

  it('beruecksichtigt den Puffer bei der Tageszuordnung', () => {
    // Termin ab 00:15 Ortszeit, 30 Minuten Anfahrt: beginnt am Vortag.
    const event = timed('2026-09-02T22:15:00Z', '2026-09-02T23:00:00Z', {
      travelBeforeMinutes: 30,
    })
    expect(touchedLocalDates(event)).toEqual(['2026-09-02', '2026-09-03'])
  })

  it('verteilt einen ganztaegigen Mehrtagestermin auf alle Tage', () => {
    expect(touchedLocalDates(allDay('2026-09-03', '2026-09-05'))).toEqual([
      '2026-09-03',
      '2026-09-04',
      '2026-09-05',
    ])
  })
})

describe('overlapsWindow', () => {
  const window = makeInterval(startOfLocalDay('2026-09-03'), startOfLocalDay('2026-09-04'))

  it('erkennt einen Termin innerhalb des Fensters', () => {
    expect(overlapsWindow(timed('2026-09-03T08:00:00Z', '2026-09-03T09:00:00Z'), window)).toBe(true)
  })

  it('erkennt einen Termin, der ins Fenster hineinragt', () => {
    expect(overlapsWindow(timed('2026-09-02T20:00:00Z', '2026-09-02T23:00:00Z'), window)).toBe(true)
  })

  it('schliesst einen Termin ausserhalb aus', () => {
    expect(overlapsWindow(timed('2026-09-05T08:00:00Z', '2026-09-05T09:00:00Z'), window)).toBe(
      false,
    )
  })

  it('zieht einen Termin durch den Puffer ins Fenster', () => {
    // Der Termin selbst liegt vor dem Fenster, der Nachlauf ragt hinein.
    const event = timed('2026-09-02T21:00:00Z', '2026-09-02T21:50:00Z', {
      travelAfterMinutes: 30,
    })
    expect(overlapsWindow(event, window)).toBe(true)
  })

  it('wertet blosse Beruehrung nicht als Ueberschneidung', () => {
    const event = timed(startOfLocalDay('2026-09-04').toISOString(), '2026-09-04T06:00:00Z')
    expect(overlapsWindow(event, window)).toBe(false)
  })
})

describe('validateEventTiming', () => {
  const base = {
    isAllDay: false,
    startsAt: new Date('2026-09-03T08:00:00Z'),
    endsAt: new Date('2026-09-03T09:00:00Z'),
    startDate: null,
    endDate: null,
  }

  it('akzeptiert einen gueltigen Termin mit Uhrzeit', () => {
    expect(validateEventTiming(base)).toEqual([])
  })

  it('beanstandet ein Ende vor dem Beginn', () => {
    expect(validateEventTiming({ ...base, endsAt: new Date('2026-09-03T07:00:00Z') })).toHaveLength(
      1,
    )
  })

  it('beanstandet Kalenderdaten an einem Termin mit Uhrzeit', () => {
    expect(validateEventTiming({ ...base, startDate: '2026-09-03' })).toHaveLength(1)
  })

  it('akzeptiert einen gueltigen ganztaegigen Termin', () => {
    expect(
      validateEventTiming({
        isAllDay: true,
        startsAt: null,
        endsAt: null,
        startDate: '2026-09-03',
        endDate: '2026-09-05',
      }),
    ).toEqual([])
  })

  it('beanstandet ein Enddatum vor dem Startdatum', () => {
    expect(
      validateEventTiming({
        isAllDay: true,
        startsAt: null,
        endsAt: null,
        startDate: '2026-09-05',
        endDate: '2026-09-03',
      }),
    ).toHaveLength(1)
  })

  it('beanstandet einen negativen oder unrealistischen Puffer', () => {
    expect(validateEventTiming({ ...base, travelBeforeMinutes: -5 })).toHaveLength(1)
    expect(validateEventTiming({ ...base, travelAfterMinutes: 24 * 60 + 1 })).toHaveLength(1)
    expect(validateEventTiming({ ...base, travelAfterMinutes: 24 * 60 })).toEqual([])
  })
})
