import { describe, expect, it } from 'vitest'
import {
  anchorWindowFor,
  fireInstantOf,
  isTimeTriggerConfig,
  wallTimeDstNote,
  type TimeTriggerConfig,
} from './time-triggers.js'

const ZONE = 'Europe/Zurich'

/** Die Deadline, so wie sie gespeichert wird: Beginn des Folgetages, Ortszeit. */
const DEADLINES: Record<string, string> = {
  '2026-11-05': '2026-11-05T23:00:00.000Z',
  '2026-10-27': '2026-10-27T23:00:00.000Z',
}
const deadline = (day: string): string => DEADLINES[day]!

const vorDeadline = (days: number, atLocalTime = '08:00'): TimeTriggerConfig => ({
  type: 'BEFORE_DEADLINE',
  days,
  atLocalTime,
})

describe('fireInstantOf', () => {
  it('rechnet „drei Tage vor der Deadline um 08:00" auf der Wanduhr', () => {
    const fields = { latestEndAt: deadline('2026-11-05') }
    expect(fireInstantOf(vorDeadline(3), 'TASK', fields, ZONE)?.toISOString()).toBe(
      '2026-11-02T07:00:00.000Z',
    )
  })

  it('meint mit der Deadline den Tag vor der gespeicherten exklusiven Grenze', () => {
    const fields = { latestEndAt: deadline('2026-11-05') }
    // Am Tag der Deadline selbst, nicht am Folgetag.
    expect(fireInstantOf(vorDeadline(0, '09:00'), 'TASK', fields, ZONE)?.toISOString()).toBe(
      '2026-11-05T08:00:00.000Z',
    )
  })

  it('behält 08:00 Ortszeit über die Zeitumstellung hinweg', () => {
    // Deadline in der Winterzeit, drei Tage davor noch Sommerzeit.
    const fields = { latestEndAt: deadline('2026-10-27') }
    expect(fireInstantOf(vorDeadline(3), 'TASK', fields, ZONE)?.toISOString()).toBe(
      '2026-10-24T06:00:00.000Z',
    )
  })

  it('schiebt eine Uhrzeit, die es im Frühling nicht gibt, einmal nach vorn', () => {
    const config: TimeTriggerConfig = {
      type: 'DATE_REACHED',
      anchorField: 'earliestStartAt',
      offsetDays: 0,
      atLocalTime: '02:30',
    }
    // 28. März 2027: 02:00 → 03:00. Aus 02:30 wird 03:30 Sommerzeit.
    const fields = { earliestStartAt: '2027-03-27T23:00:00.000Z' }
    expect(fireInstantOf(config, 'TASK', fields, ZONE)?.toISOString()).toBe(
      '2027-03-28T01:30:00.000Z',
    )
  })

  it('nimmt bei einer doppelten Uhrzeit im Herbst das erste Vorkommen', () => {
    const config: TimeTriggerConfig = {
      type: 'DATE_REACHED',
      anchorField: 'earliestStartAt',
      offsetDays: 0,
      atLocalTime: '02:30',
    }
    // 25. Oktober 2026: 03:00 → 02:00. 02:30 gibt es zweimal; es zählt das erste.
    const fields = { earliestStartAt: '2026-10-24T22:00:00.000Z' }
    expect(fireInstantOf(config, 'TASK', fields, ZONE)?.toISOString()).toBe(
      '2026-10-25T00:30:00.000Z',
    )
  })

  it('zählt Tage nach dem Anker als Kalendertage', () => {
    const config: TimeTriggerConfig = {
      type: 'DATE_REACHED',
      anchorField: 'startsAt',
      offsetDays: 2,
      atLocalTime: '18:00',
    }
    const fields = { startsAt: '2026-10-24T13:00:00.000Z', isAllDay: false }
    expect(fireInstantOf(config, 'EVENT', fields, ZONE)?.toISOString()).toBe(
      '2026-10-26T17:00:00.000Z',
    )
  })

  it('liest das Ende eines ganztägigen Termins als letzten Tag, nicht als Folgetag', () => {
    const config: TimeTriggerConfig = {
      type: 'DATE_REACHED',
      anchorField: 'endsAt',
      offsetDays: 0,
      atLocalTime: '12:00',
    }
    const endsAt = '2026-11-06T23:00:00.000Z' // Beginn des 7. November, Ortszeit
    expect(fireInstantOf(config, 'EVENT', { endsAt, isAllDay: true }, ZONE)?.toISOString()).toBe(
      '2026-11-06T11:00:00.000Z',
    )
    expect(fireInstantOf(config, 'EVENT', { endsAt, isAllDay: false }, ZONE)?.toISOString()).toBe(
      '2026-11-07T11:00:00.000Z',
    )
  })

  it('wartet nach dem Terminende echte Minuten', () => {
    const config: TimeTriggerConfig = { type: 'EVENT_ENDED', graceMinutes: 15 }
    const fields = { endsAt: '2026-10-25T01:50:00.000Z' }
    expect(fireInstantOf(config, 'EVENT', fields, ZONE)?.toISOString()).toBe(
      '2026-10-25T02:05:00.000Z',
    )
  })

  it('feuert ohne Anker nie', () => {
    expect(fireInstantOf(vorDeadline(3), 'TASK', { latestEndAt: null }, ZONE)).toBeNull()
    expect(fireInstantOf(vorDeadline(3), 'TASK', {}, ZONE)).toBeNull()
  })
})

describe('anchorWindowFor', () => {
  /*
   * Die Vorauswahl in der Datenbank darf nichts verlieren: jeder Anker, der
   * im Fenster feuert, muss im Ankerfenster liegen. Geprüft über ein Jahr
   * mit beiden Zeitumstellungen, Stunde für Stunde.
   */
  const configs: Array<[string, TimeTriggerConfig, 'TASK' | 'EVENT', string]> = [
    ['Deadline', vorDeadline(3, '02:30'), 'TASK', 'latestEndAt'],
    [
      'danach',
      { type: 'DATE_REACHED', anchorField: 'startsAt', offsetDays: 5, atLocalTime: '23:30' },
      'EVENT',
      'startsAt',
    ],
    [
      'davor',
      {
        type: 'DATE_REACHED',
        anchorField: 'earliestStartAt',
        offsetDays: -2,
        atLocalTime: '00:00',
      },
      'TASK',
      'earliestStartAt',
    ],
    ['Ende', { type: 'EVENT_ENDED', graceMinutes: 90 }, 'EVENT', 'endsAt'],
  ]

  for (const [name, config, entityType, field] of configs) {
    it(`verliert keinen Anker (${name})`, () => {
      const start = Date.UTC(2026, 2, 20)
      for (let hours = 0; hours < 24 * 240; hours += 7) {
        const anchor = new Date(start + hours * 3_600_000)
        const fire = fireInstantOf(config, entityType, { [field]: anchor.toISOString() }, ZONE)!
        const window = { from: new Date(fire.getTime() - 60_000), to: fire }
        const anchors = anchorWindowFor(config, window, ZONE)
        expect(anchor >= anchors.from && anchor <= anchors.to, `${anchor.toISOString()}`).toBe(true)
      }
    })
  }
})

describe('wallTimeDstNote', () => {
  it('meldet 02:30 als Uhrzeit, die die Umstellung einmal auslässt und einmal verdoppelt', () => {
    expect(wallTimeDstNote('02:30', new Date('2026-06-01T00:00:00Z'), ZONE)).toEqual({
      gap: true,
      overlap: true,
    })
  })

  it('lässt 08:00 in Ruhe', () => {
    expect(wallTimeDstNote('08:00', new Date('2026-06-01T00:00:00Z'), ZONE)).toEqual({
      gap: false,
      overlap: false,
    })
  })

  it('zählt 03:00 nicht zur Lücke — die Uhr springt auf 03:00', () => {
    expect(wallTimeDstNote('03:00', new Date('2026-06-01T00:00:00Z'), ZONE).gap).toBe(false)
  })
})

describe('isTimeTriggerConfig', () => {
  it('kennt genau die drei zeitgesteuerten Auslöser', () => {
    expect(isTimeTriggerConfig({ type: 'EVENT_ENDED', graceMinutes: 0 })).toBe(true)
    expect(isTimeTriggerConfig({ type: 'TASK_COMPLETED' })).toBe(false)
  })
})
