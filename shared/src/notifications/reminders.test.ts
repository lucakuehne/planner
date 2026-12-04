import { describe, expect, it } from 'vitest'
import {
  describeDeadlineWhen,
  describeReminderOffset,
  describeReminderWhen,
  eventReminderAnchor,
  reminderFireAt,
  taskReminderAnchor,
} from './reminders.js'

const ZONE = 'Europe/Zurich'
// 25. Oktober 2026: 03:00 → 02:00, Sommerzeit endet.

describe('reminderFireAt', () => {
  it('rechnet Minuten und Stunden als echte Zeit', () => {
    const start = new Date('2026-10-26T13:00:00.000Z') // Montag 14:00 Winterzeit
    expect(reminderFireAt(start, 15, ZONE).toISOString()).toBe('2026-10-26T12:45:00.000Z')
    expect(reminderFireAt(start, 90, ZONE).toISOString()).toBe('2026-10-26T11:30:00.000Z')
  })

  it('rechnet ganze Tage auf der Wanduhr — über die Zeitumstellung hinweg', () => {
    const start = new Date('2026-10-26T13:00:00.000Z') // Montag 14:00 Winterzeit
    // Zwei Tage vorher ist Samstag 14:00 Sommerzeit — nicht 48 Stunden (15:00).
    expect(reminderFireAt(start, 2 * 1440, ZONE).toISOString()).toBe('2026-10-24T12:00:00.000Z')
  })

  it('kombiniert Tage auf der Wanduhr mit dem Rest in Minuten', () => {
    const start = new Date('2026-10-26T13:00:00.000Z')
    // Sonntag 14:00 (Winterzeit, 13:00Z), dann 30 Minuten früher.
    expect(reminderFireAt(start, 1440 + 30, ZONE).toISOString()).toBe('2026-10-25T12:30:00.000Z')
  })

  it('erinnert bei 0 Minuten genau zum Bezugspunkt', () => {
    const start = new Date('2026-10-26T13:00:00.000Z')
    expect(reminderFireAt(start, 0, ZONE)).toEqual(start)
  })
})

describe('Bezugspunkte', () => {
  it('nimmt bei einem Termin mit Uhrzeit den Beginn', () => {
    const startsAt = new Date('2026-11-05T13:00:00.000Z')
    expect(eventReminderAnchor({ startsAt, isAllDay: false }, ZONE)).toEqual(startsAt)
  })

  it('nimmt bei einem ganztägigen Termin 9:00 am ersten Tag', () => {
    const startsAt = new Date('2026-11-04T23:00:00.000Z') // 5. November 00:00 Ortszeit
    expect(eventReminderAnchor({ startsAt, isAllDay: true }, ZONE).toISOString()).toBe(
      '2026-11-05T08:00:00.000Z',
    )
    // „1 Tag vorher" heisst dann der Vortag um 9:00.
    const anchor = eventReminderAnchor({ startsAt, isAllDay: true }, ZONE)
    expect(reminderFireAt(anchor, 1440, ZONE).toISOString()).toBe('2026-11-04T08:00:00.000Z')
  })

  it('nimmt bei einer Aufgabe 9:00 am Tag der Deadline, nicht die exklusive Grenze', () => {
    const latestEndAt = new Date('2026-11-05T23:00:00.000Z') // Deadline 5. November
    expect(taskReminderAnchor(latestEndAt, ZONE).toISOString()).toBe('2026-11-05T08:00:00.000Z')
  })
})

describe('describeReminderOffset', () => {
  it.each([
    [0, 'TIMED', 'zu Beginn'],
    [15, 'TIMED', '15 Minuten vorher'],
    [60, 'TIMED', '1 Stunde vorher'],
    [90, 'TIMED', '1 Stunde 30 Minuten vorher'],
    [1440, 'TIMED', '1 Tag vorher'],
    [10080, 'TIMED', '1 Woche vorher'],
    [0, 'DAY', 'am Tag um 9:00'],
    [2880, 'DAY', '2 Tage vorher um 9:00'],
  ] as const)('%i Minuten (%s) → „%s"', (minutes, kind, text) => {
    expect(describeReminderOffset(minutes, kind)).toBe(text)
  })
})

describe('describeReminderWhen', () => {
  const now = new Date('2026-11-02T22:50:00.000Z') // Montag 23:50 Ortszeit
  it('sagt „heute", „morgen" nach dem Kalendertag, nicht nach 24 Stunden', () => {
    expect(
      describeReminderWhen(
        { startsAt: new Date('2026-11-02T22:55:00.000Z'), isAllDay: false },
        now,
        ZONE,
      ),
    ).toBe('heute um 23:55')
    expect(
      describeReminderWhen(
        { startsAt: new Date('2026-11-02T23:10:00.000Z'), isAllDay: false },
        now,
        ZONE,
      ),
    ).toBe('morgen um 00:10')
  })

  it('nennt weiter entfernte Tage mit Wochentag und Datum', () => {
    expect(
      describeReminderWhen(
        { startsAt: new Date('2026-11-06T13:00:00.000Z'), isAllDay: false },
        now,
        ZONE,
      ),
    ).toBe('am Freitag, 6. November um 14:00')
  })

  it('kennzeichnet ganztägige Termine', () => {
    expect(
      describeReminderWhen(
        { startsAt: new Date('2026-11-03T23:00:00.000Z'), isAllDay: true },
        now,
        ZONE,
      ),
    ).toBe('übermorgen (ganztägig)')
  })

  it('nennt bei einer Aufgabe den Tag der Deadline', () => {
    // Deadline 3. November: gespeichert als 4. November 00:00 Ortszeit.
    expect(describeDeadlineWhen(new Date('2026-11-03T23:00:00.000Z'), now, ZONE)).toBe(
      'Deadline morgen',
    )
  })
})
