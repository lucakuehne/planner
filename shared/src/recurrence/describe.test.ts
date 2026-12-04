import { describe, expect, it } from 'vitest'
import { describeAfterCompletion, describeRecurrence, describeRecurrenceEnd } from './describe.js'
import { endsAtForCount } from './expand.js'
import type { RecurrenceSeriesLike } from './types.js'

/**
 * Der Klartext.
 *
 * `FREQ=MONTHLY;BYDAY=-1FR` sagt niemandem etwas; „monatlich am letzten
 * Freitag" schon. Dieser Satz steht im Editor unter den Eingabefeldern und ist
 * die eigentliche Kontrolle — deshalb wird er wörtlich geprüft.
 */
const ZONE = 'Europe/Zurich'

function serie(over: Partial<RecurrenceSeriesLike> = {}): RecurrenceSeriesLike {
  return {
    id: 'serie-1',
    entityType: 'EVENT',
    mode: 'RRULE',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
    anchorStartAt: new Date('2026-03-02T09:00:00+01:00'),
    anchorEndAt: new Date('2026-03-02T10:00:00+01:00'),
    anchorTimezone: ZONE,
    endsAt: null,
    afterCompletionCount: null,
    afterCompletionUnit: null,
    paddingBeforeMinutes: 0,
    paddingAfterMinutes: 0,
    ...over,
  }
}

describe('describeRecurrence', () => {
  it.each([
    ['FREQ=DAILY', 'täglich'],
    ['FREQ=DAILY;INTERVAL=3', 'alle 3 Tage'],
    ['FREQ=WEEKLY', 'wöchentlich'],
    ['FREQ=WEEKLY;BYDAY=MO', 'wöchentlich am Montag'],
    ['FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE', 'alle 2 Wochen am Montag und Mittwoch'],
    ['FREQ=WEEKLY;BYDAY=MO,WE,FR', 'wöchentlich am Montag, Mittwoch und Freitag'],
    ['FREQ=MONTHLY;BYMONTHDAY=31', 'monatlich am 31.'],
    ['FREQ=MONTHLY;BYMONTHDAY=-1', 'monatlich am letzten Tag'],
    ['FREQ=MONTHLY;BYDAY=2TU', 'monatlich am zweiten Dienstag'],
    ['FREQ=MONTHLY;BYDAY=-1FR', 'monatlich am letzten Freitag'],
    ['FREQ=MONTHLY;INTERVAL=3', 'alle 3 Monate'],
    ['FREQ=YEARLY;BYMONTHDAY=24;BYMONTH=12', 'jährlich am 24. Dezember'],
    ['FREQ=YEARLY;BYMONTH=6', 'jährlich im Juni'],
  ])('beschreibt „%s" als „%s"', (rrule, text) => {
    expect(describeRecurrence(rrule)).toBe(text)
  })

  // Im Editor soll dort stehen, was fehlt — nicht eine leere Zeile.
  it('gibt bei einer unlesbaren Regel den Grund zurück', () => {
    expect(describeRecurrence('FREQ=WEEKLY;BYSETPOS=-1')).toMatch(/BYSETPOS/)
  })
})

describe('describeAfterCompletion', () => {
  it.each([
    [1, 'DAY' as const, 'einen Tag nach dem Abhaken'],
    [3, 'DAY' as const, '3 Tage nach dem Abhaken'],
    [1, 'WEEK' as const, 'eine Woche nach dem Abhaken'],
    [6, 'WEEK' as const, '6 Wochen nach dem Abhaken'],
    [1, 'MONTH' as const, 'einen Monat nach dem Abhaken'],
    [1, 'YEAR' as const, 'ein Jahr nach dem Abhaken'],
  ])('beschreibt %i %s', (count, unit, text) => {
    expect(describeAfterCompletion(count, unit)).toBe(text)
  })
})

describe('describeRecurrenceEnd', () => {
  it('erkennt eine Serie ohne Ende', () => {
    expect(describeRecurrenceEnd(serie())).toEqual({ kind: 'NEVER', lastDate: null, count: null })
  })

  // Die Rückrechnung: „endet nach 12 Terminen" ist beim Speichern zu einem
  // Zeitpunkt geworden und muss beim Öffnen wieder als Anzahl erscheinen.
  it('rechnet eine Anzahl zurück', () => {
    const s = serie({ endsAt: endsAtForCount(serie(), 12) })
    expect(describeRecurrenceEnd(s)).toMatchObject({ kind: 'COUNT', count: 12 })
  })

  // Ein vom Benutzer gewähltes Datum liegt nicht eine Sekunde nach einem
  // Vorkommen — daran unterscheiden sich die beiden Formen.
  it('erkennt ein gewähltes Datum als Datum', () => {
    const s = serie({ endsAt: new Date('2026-06-01T00:00:00+02:00') })
    expect(describeRecurrenceEnd(s)).toMatchObject({ kind: 'UNTIL', lastDate: '2026-05-31' })
  })

  it('nennt als letzten Tag den Tag vor der exklusiven Grenze', () => {
    const s = serie({ endsAt: endsAtForCount(serie(), 3) })
    // Die dritte Instanz ist Montag, der 16. März.
    expect(describeRecurrenceEnd(s).lastDate).toBe('2026-03-16')
  })
})
