import { describe, expect, it } from 'vitest'
import { wallClockOf } from '../time/wall-clock.js'
import {
  formatRecurrenceRule,
  normalizeAnchor,
  occurrenceWallTimesAfter,
  occurrenceWallTimesBetween,
  parseRecurrenceRule,
  ruleProduces,
} from './rule.js'

/**
 * Der begrenzte RRULE-Ausschnitt.
 *
 * Die Ablehnungen sind hier wichtiger als die Annahmen: eine Regel, die
 * angenommen und dann anders gerechnet wird als gedacht, erzeugt Termine, die
 * niemand erklären kann. Lieber eine klare Absage auf Deutsch.
 */

function parts(text: string) {
  const result = parseRecurrenceRule(text)
  if (!result.ok) throw new Error(`unerwartet abgelehnt: ${result.reason}`)
  return result.parts
}

function reason(text: string): string {
  const result = parseRecurrenceRule(text)
  if (result.ok) throw new Error('unerwartet angenommen')
  return result.reason
}

describe('angenommen wird', () => {
  it('die einfachste denkbare Regel', () => {
    expect(parts('FREQ=WEEKLY')).toMatchObject({ freq: 'WEEKLY', interval: 1, byDay: [] })
  })

  it('ein vorangestelltes RRULE:', () => {
    expect(parts('RRULE:FREQ=DAILY').freq).toBe('DAILY')
  })

  it('Wochentage und Abstand', () => {
    expect(parts('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE')).toMatchObject({
      freq: 'WEEKLY',
      interval: 2,
      byDay: [
        { weekday: 'MO', nth: null },
        { weekday: 'WE', nth: null },
      ],
    })
  })

  // „Der zweite Dienstag im Monat" und „der letzte Freitag" - ohne BYSETPOS,
  // das ausdruecklich draussen bleibt.
  it('einen Zähler am Wochentag', () => {
    expect(parts('FREQ=MONTHLY;BYDAY=2TU').byDay).toEqual([{ weekday: 'TU', nth: 2 }])
    expect(parts('FREQ=MONTHLY;BYDAY=-1FR').byDay).toEqual([{ weekday: 'FR', nth: -1 }])
  })

  it('den Monatstag, auch von hinten gezählt', () => {
    expect(parts('FREQ=MONTHLY;BYMONTHDAY=31').byMonthDay).toEqual([31])
    expect(parts('FREQ=MONTHLY;BYMONTHDAY=-1').byMonthDay).toEqual([-1])
  })

  it('Kleinschreibung', () => {
    expect(parts('freq=weekly;byday=mo').byDay).toEqual([{ weekday: 'MO', nth: null }])
  })
})

describe('abgelehnt wird', () => {
  // Die vier ausdrücklich ausgeschlossenen Angaben aus dem Plan.
  it.each(['BYSETPOS=-1', 'BYWEEKNO=3', 'BYYEARDAY=100'])('%s', (teil) => {
    expect(reason(`FREQ=WEEKLY;${teil}`)).toMatch(/nicht unterstützt/)
  })

  it('ein abweichender Wochenbeginn', () => {
    expect(reason('FREQ=WEEKLY;INTERVAL=2;WKST=SU')).toMatch(/Wochenbeginn/)
    // Montag ist die Vorgabe und stört nicht.
    expect(parseRecurrenceRule('FREQ=WEEKLY;WKST=MO').ok).toBe(true)
  })

  it('alles unterhalb eines Tages', () => {
    expect(reason('FREQ=HOURLY')).toMatch(/FREQ=HOURLY/)
    expect(reason('FREQ=DAILY;BYHOUR=9')).toMatch(/BYHOUR/)
  })

  it('eine Regel ohne FREQ', () => {
    expect(reason('INTERVAL=2')).toMatch(/FREQ/)
  })

  // Das Ende einer Serie steht an der Serie, nie im Regeltext. Zwei Wahrheiten
  // über dasselbe wären die Quelle der klassischen Serienfehler: ein
  // „ab hier"-Schnitt müsste COUNT zurückrechnen und UNTIL neu schreiben.
  it.each(['COUNT=5', 'UNTIL=20261231T225959Z'])('ein Ende im Regeltext (%s)', (teil) => {
    expect(reason(`FREQ=WEEKLY;${teil}`)).toMatch(/gehört nicht in die Regel/)
  })

  it('ein DTSTART in der Regel', () => {
    expect(reason('DTSTART:20260101T090000Z')).toMatch(/DTSTART/)
  })

  it('unsinnige Zahlen', () => {
    expect(reason('FREQ=WEEKLY;INTERVAL=0')).toMatch(/Abstand/)
    expect(reason('FREQ=MONTHLY;BYMONTHDAY=0')).toMatch(/BYMONTHDAY/)
    expect(reason('FREQ=YEARLY;BYMONTH=13')).toMatch(/BYMONTH/)
    expect(reason('FREQ=WEEKLY;BYDAY=XX')).toMatch(/Wochentag/)
  })

  it('Doppelungen', () => {
    expect(reason('FREQ=WEEKLY;FREQ=DAILY')).toMatch(/doppelt/)
  })

  // Wochentage bei einer täglichen Regel sind kein Fehler im Sinne des RFC,
  // aber eine Falle: der Benutzer meint „jeden Montag" und bekommt „jeden Tag".
  it('Wochentage bei täglicher Wiederholung', () => {
    expect(reason('FREQ=DAILY;BYDAY=MO')).toMatch(/sinnlos/)
  })

  it('ein Zähler am Wochentag bei wöchentlicher Wiederholung', () => {
    expect(reason('FREQ=WEEKLY;BYDAY=2TU')).toMatch(/monatlich/)
  })

  it('Leeres und Mehrzeiliges', () => {
    expect(reason('')).toMatch(/leer/)
    expect(reason('FREQ=WEEKLY\nRRULE:FREQ=DAILY')).toMatch(/einer Zeile/)
  })
})

describe('formatRecurrenceRule', () => {
  // Die Rückrichtung muss stabil sein: sie wird gebraucht, um ein UNTIL in die
  // schwebende Zeit zu übersetzen, und darf die Regel dabei nicht verändern.
  it.each([
    'FREQ=WEEKLY',
    'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE',
    'FREQ=MONTHLY;BYDAY=-1FR',
    'FREQ=MONTHLY;BYMONTHDAY=31',
    'FREQ=YEARLY;BYMONTHDAY=24;BYMONTH=12',
    'FREQ=DAILY;INTERVAL=3',
  ])('schreibt „%s" unverändert zurück', (text) => {
    expect(formatRecurrenceRule(parts(text))).toBe(text)
  })

  it('lässt den Abstand 1 weg, weil er die Vorgabe ist', () => {
    expect(formatRecurrenceRule(parts('FREQ=WEEKLY;INTERVAL=1'))).toBe('FREQ=WEEKLY')
  })

  // Die Reihenfolge der Angaben ist im RFC frei. Hier wird sie vereinheitlicht,
  // damit zwei gleichbedeutende Regeln denselben Text ergeben — sonst sähe jede
  // gespeicherte Regel anders aus als die eingegebene.
  it('bringt die Angaben in eine feste Reihenfolge', () => {
    expect(formatRecurrenceRule(parts('BYMONTH=12;FREQ=YEARLY;BYMONTHDAY=24'))).toBe(
      'FREQ=YEARLY;BYMONTHDAY=24;BYMONTH=12',
    )
  })
})

// ── Die Vorkommen ────────────────────────────────────────────────────────────

/** Wanduhrzeit aus einem lesbaren Datum. */
function wall(iso: string) {
  return wallClockOf(new Date(`${iso}Z`), 'utc')
}

describe('occurrenceWallTimesBetween', () => {
  const MONTAGS = parts('FREQ=WEEKLY;BYDAY=MO')
  const ANKER = wall('2026-03-02T09:00:00')

  it('liefert die Vorkommen des Fensters', () => {
    const batch = occurrenceWallTimesBetween(
      MONTAGS,
      ANKER,
      wall('2026-03-01T00:00:00'),
      wall('2026-03-23T00:00:00'),
      50,
    )
    expect(batch.times.map((t) => `${t.day}.${t.month}. ${t.hour}:00`)).toEqual([
      '2.3. 9:00',
      '9.3. 9:00',
      '16.3. 9:00',
    ])
    expect(batch.truncated).toBe(false)
  })

  // Die obere Grenze ist exklusiv — sonst erschiene ein Termin am
  // Monatsersten in zwei aufeinanderfolgenden Monatsansichten.
  it('schliesst die obere Grenze aus', () => {
    const batch = occurrenceWallTimesBetween(
      MONTAGS,
      ANKER,
      wall('2026-03-02T09:00:00'),
      wall('2026-03-09T09:00:00'),
      50,
    )
    expect(batch.times).toHaveLength(1)
  })

  it('meldet, wenn mehr da wäre als erlaubt', () => {
    const batch = occurrenceWallTimesBetween(
      MONTAGS,
      ANKER,
      wall('2026-03-01T00:00:00'),
      wall('2026-06-01T00:00:00'),
      2,
    )
    expect(batch.times).toHaveLength(2)
    expect(batch.truncated).toBe(true)
  })
})

describe('occurrenceWallTimesAfter', () => {
  it('beginnt einschliesslich beim gefragten Zeitpunkt', () => {
    const list = occurrenceWallTimesAfter(
      parts('FREQ=WEEKLY;BYDAY=MO'),
      wall('2026-03-02T09:00:00'),
      wall('2026-03-09T09:00:00'),
      2,
    )
    expect(list.map((t) => t.day)).toEqual([9, 16])
  })

  // Monatlich am 31. überspringt die kurzen Monate — so schreibt es RFC 5545
  // vor, und alles andere wäre geraten.
  it('überspringt bei „am 31." die kurzen Monate', () => {
    const list = occurrenceWallTimesAfter(
      parts('FREQ=MONTHLY;BYMONTHDAY=31'),
      wall('2026-01-31T09:00:00'),
      wall('2026-01-01T00:00:00'),
      4,
    )
    expect(list.map((t) => t.month)).toEqual([1, 3, 5, 7])
  })

  it('trifft mit BYMONTHDAY=-1 den letzten Tag, auch im Schaltjahr', () => {
    const list = occurrenceWallTimesAfter(
      parts('FREQ=MONTHLY;BYMONTHDAY=-1'),
      wall('2028-01-31T09:00:00'),
      wall('2028-01-01T00:00:00'),
      3,
    )
    expect(list.map((t) => `${t.day}.${t.month}.`)).toEqual(['31.1.', '29.2.', '31.3.'])
  })

  it('trifft den zweiten Dienstag und den letzten Freitag', () => {
    const zweiter = occurrenceWallTimesAfter(
      parts('FREQ=MONTHLY;BYDAY=2TU'),
      wall('2026-03-10T09:00:00'),
      wall('2026-03-01T00:00:00'),
      2,
    )
    expect(zweiter.map((t) => `${t.day}.${t.month}.`)).toEqual(['10.3.', '14.4.'])

    const letzter = occurrenceWallTimesAfter(
      parts('FREQ=MONTHLY;BYDAY=-1FR'),
      wall('2026-03-27T09:00:00'),
      wall('2026-03-01T00:00:00'),
      2,
    )
    expect(letzter.map((t) => `${t.day}.${t.month}.`)).toEqual(['27.3.', '24.4.'])
  })
})

describe('normalizeAnchor', () => {
  // Wer „ab Mittwoch, jeden Montag" eingibt, meint den folgenden Montag. Läge
  // der Anker daneben, hinge bei INTERVAL=2 die ganze Serie schief.
  it('rückt einen Mittwochsanker auf den nächsten Montag', () => {
    const gerückt = normalizeAnchor(parts('FREQ=WEEKLY;BYDAY=MO'), wall('2026-03-04T09:00:00'))
    expect(gerückt).toMatchObject({ year: 2026, month: 3, day: 9, hour: 9 })
  })

  it('lässt einen passenden Anker in Ruhe', () => {
    const anker = wall('2026-03-02T09:00:00')
    expect(normalizeAnchor(parts('FREQ=WEEKLY;BYDAY=MO'), anker)).toEqual(anker)
  })
})

describe('ruleProduces', () => {
  const MONTAGS = parts('FREQ=WEEKLY;BYDAY=MO')
  const ANKER = wall('2026-03-02T09:00:00')

  it('erkennt einen Zeitpunkt der Regel', () => {
    expect(ruleProduces(MONTAGS, ANKER, wall('2026-03-16T09:00:00'))).toBe(true)
  })

  // Wird die Regel geändert, ist eine Ausnahme auf einen Zeitpunkt, den die
  // neue Regel nicht mehr hervorbringt, gegenstandslos geworden.
  it('erkennt einen Zeitpunkt ausserhalb der Regel', () => {
    expect(ruleProduces(MONTAGS, ANKER, wall('2026-03-17T09:00:00'))).toBe(false)
    expect(ruleProduces(MONTAGS, ANKER, wall('2026-03-16T10:00:00'))).toBe(false)
  })
})
