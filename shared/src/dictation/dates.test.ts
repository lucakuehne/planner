import { describe, expect, it } from 'vitest'
import { HEUTE } from './__fixtures__/entwurf.js'
import { resolveEndTime, resolveModelDate, resolveModelTime, type DictationMark } from './dates.js'
import type { DictationDateBasis, DictationTimeBasis } from './model-entry.js'

// «Heute» ist Mi 02.12.2026; der Montag dieser Woche ist der 30.11.

const unsure = (code: DictationMark['code'], detail: string | null = null): DictationMark => ({
  level: 'UNSURE',
  code,
  detail,
})
const PAST: DictationMark = { level: 'PAST', code: 'PAST', detail: null }

function date(
  basis: DictationDateBasis,
  extra: {
    value?: string
    weekday?: number
    offset?: number
    role?: 'start' | 'end'
    today?: string
  } = {},
) {
  return resolveModelDate(
    { value: extra.value ?? '', basis, weekday: extra.weekday ?? 0, offset: extra.offset ?? 0 },
    extra.role ?? 'start',
    extra.today ?? HEUTE,
  )
}

const time = (value: string, basis: DictationTimeBasis) => resolveModelTime({ value, basis })

describe('resolveModelDate', () => {
  it('NONE: kein Datum, keine Marke', () => {
    expect(date('NONE', { value: '2026-12-04' })).toEqual({ date: null, marks: [] })
  })

  it('TODAY_OFFSET: heute, morgen, übermorgen; gestern ist vorbei', () => {
    expect(date('TODAY_OFFSET')).toEqual({ date: '2026-12-02', marks: [] })
    expect(date('TODAY_OFFSET', { offset: 1 })).toEqual({ date: '2026-12-03', marks: [] })
    expect(date('TODAY_OFFSET', { offset: 2 })).toEqual({ date: '2026-12-04', marks: [] })
    expect(date('TODAY_OFFSET', { offset: -1, value: '2026-12-01' })).toEqual({
      date: '2026-12-01',
      marks: [PAST],
    })
  })

  it('WEEKDAY: nächstes Vorkommen; der gleiche Wochentag ist in einer Woche, gelb', () => {
    expect(date('WEEKDAY', { weekday: 5 })).toEqual({ date: '2026-12-04', marks: [] })
    expect(date('WEEKDAY', { weekday: 1 })).toEqual({ date: '2026-12-07', marks: [] })
    expect(date('WEEKDAY', { weekday: 2 })).toEqual({ date: '2026-12-08', marks: [] })
    // «Am Mittwoch» an einem Mittwoch: Mi 09.12., «heute oder in einer Woche?».
    expect(date('WEEKDAY', { weekday: 3, value: '2026-12-09' })).toEqual({
      date: '2026-12-09',
      marks: [unsure('SAME_WEEKDAY')],
    })
  })

  it('THIS_WEEKDAY: «diesen Freitag» ist Fr 04.12.; schon vorbei heisst nächste Woche, gelb', () => {
    expect(date('THIS_WEEKDAY', { weekday: 5 })).toEqual({ date: '2026-12-04', marks: [] })
    expect(date('THIS_WEEKDAY', { weekday: 3 })).toEqual({ date: '2026-12-02', marks: [] })
    expect(date('THIS_WEEKDAY', { weekday: 1 })).toEqual({
      date: '2026-12-07',
      marks: [unsure('THIS_OR_NEXT_WEEK')],
    })
  })

  it('NEXT_WEEKDAY: «nächsten Freitag» Fr 11.12. gelb, «nächsten Dienstag» Di 08.12. ohne Marke', () => {
    expect(date('NEXT_WEEKDAY', { weekday: 5 })).toEqual({
      date: '2026-12-11',
      marks: [unsure('THIS_OR_NEXT_WEEK')],
    })
    expect(date('NEXT_WEEKDAY', { weekday: 2 })).toEqual({ date: '2026-12-08', marks: [] })
    // Heutiger Wochentag: ohne Marke (Entscheid 12).
    expect(date('NEXT_WEEKDAY', { weekday: 3 })).toEqual({ date: '2026-12-09', marks: [] })
  })

  it('ungültiger Wochentag: der Wert der KI, falls gültig, sonst nichts; beides gelb', () => {
    for (const basis of ['WEEKDAY', 'THIS_WEEKDAY', 'NEXT_WEEKDAY'] as const) {
      expect(date(basis, { weekday: 0, value: '2026-12-04' })).toEqual({
        date: '2026-12-04',
        marks: [unsure('RECALCULATED')],
      })
      expect(date(basis, { weekday: 9 })).toEqual({ date: null, marks: [unsure('RECALCULATED')] })
    }
  })

  it('WEEKEND: «am Wochenende» Sa 05. bis So 06.12.; am Sonntag nur noch Sonntag', () => {
    expect(date('WEEKEND').date).toBe('2026-12-05')
    expect(date('WEEKEND', { role: 'end' }).date).toBe('2026-12-06')
    expect(date('WEEKEND', { offset: 1 }).date).toBe('2026-12-12')
    expect(date('WEEKEND', { today: '2026-12-06' })).toEqual({ date: '2026-12-06', marks: [] })
    expect(date('WEEKEND', { today: '2026-12-06', role: 'end' }).date).toBe('2026-12-06')
  })

  it('WEEK_END: «Ende Woche» Fr 04.12., «Ende nächster Woche» Fr 11.12.; am Wochenende gelb', () => {
    expect(date('WEEK_END')).toEqual({ date: '2026-12-04', marks: [] })
    expect(date('WEEK_END', { offset: 1 })).toEqual({ date: '2026-12-11', marks: [] })
    expect(date('WEEK_END', { today: '2026-12-05' })).toEqual({
      date: '2026-12-11',
      marks: [unsure('THIS_OR_NEXT_WEEK')],
    })
  })

  it('NEXT_WEEK: ganze Woche; «übernächste Woche» Mo 14. bis So 20.12.', () => {
    expect(date('NEXT_WEEK', { offset: 1 }).date).toBe('2026-12-07')
    expect(date('NEXT_WEEK', { offset: 1, role: 'end' }).date).toBe('2026-12-13')
    expect(date('NEXT_WEEK', { offset: 2 }).date).toBe('2026-12-14')
    expect(date('NEXT_WEEK', { offset: 2, role: 'end' }).date).toBe('2026-12-20')
    // Versatz 0 gilt als nächste Woche.
    expect(date('NEXT_WEEK').date).toBe('2026-12-07')
  })

  it('NEXT_WEEK_START: «Anfang nächster Woche» Mo 07.12.', () => {
    expect(date('NEXT_WEEK_START', { offset: 1 })).toEqual({ date: '2026-12-07', marks: [] })
    expect(date('NEXT_WEEK_START', { offset: 1, role: 'end' }).date).toBe('2026-12-07')
  })

  it('WEEKS_OFFSET: «in zwei Wochen» Mi 16.12.; zurück ist vorbei', () => {
    expect(date('WEEKS_OFFSET', { offset: 2 })).toEqual({ date: '2026-12-16', marks: [] })
    expect(date('WEEKS_OFFSET', { offset: -1 })).toEqual({ date: '2026-11-25', marks: [PAST] })
  })

  it('MONTH_END: «Ende Monat» Do 31.12.; Monate darüber hinaus', () => {
    expect(date('MONTH_END')).toEqual({ date: '2026-12-31', marks: [] })
    expect(date('MONTH_END', { offset: 1 }).date).toBe('2027-01-31')
    expect(date('MONTH_END', { offset: 2 }).date).toBe('2027-02-28')
    expect(date('MONTH_END', { today: '2028-02-10' }).date).toBe('2028-02-29')
  })

  it('NO_YEAR: nächstes Vorkommen ab heute, immer ohne Marke', () => {
    expect(date('NO_YEAR', { value: '2026-11-28' })).toEqual({ date: '2027-11-28', marks: [] })
    expect(date('NO_YEAR', { value: '2027-11-28' })).toEqual({ date: '2027-11-28', marks: [] })
    expect(date('NO_YEAR', { value: '2027-01-15' })).toEqual({ date: '2027-01-15', marks: [] })
    expect(date('NO_YEAR', { value: '2026-01-15' })).toEqual({ date: '2027-01-15', marks: [] })
    expect(date('NO_YEAR', { value: '2027-10-01' })).toEqual({ date: '2027-10-01', marks: [] })
    expect(date('NO_YEAR', { value: '2026-12-02' })).toEqual({ date: '2026-12-02', marks: [] })
    expect(date('NO_YEAR', { value: '2026-12-24' })).toEqual({ date: '2026-12-24', marks: [] })
  })

  it('NO_YEAR: der 29.02. findet sein Schaltjahr', () => {
    expect(date('NO_YEAR', { value: '2028-02-29' }).date).toBe('2028-02-29')
    // Auch wenn die KI ein Jahr ohne 29.02. schreibt: Monat und Tag zählen.
    expect(date('NO_YEAR', { value: '2027-02-29' })).toEqual({ date: '2028-02-29', marks: [] })
  })

  it('NO_YEAR: ein Datum, das es nicht gibt, bleibt leer und rot', () => {
    expect(date('NO_YEAR', { value: '2026-11-31' })).toEqual({
      date: null,
      marks: [{ level: 'INVALID', code: 'INVALID_DATE', detail: 'KI: 31.11.' }],
    })
    expect(date('NO_YEAR', { value: '' }).marks[0]?.code).toBe('INVALID_DATE')
  })

  it('DAY_ONLY: «am 12.» ist Sa 12.12.; ein vergangener Tag im nächsten Monat', () => {
    expect(date('DAY_ONLY', { value: '2026-12-12' })).toEqual({ date: '2026-12-12', marks: [] })
    expect(date('DAY_ONLY', { value: '2027-01-01' })).toEqual({ date: '2027-01-01', marks: [] })
    expect(date('DAY_ONLY', { value: '2026-12-31' }).date).toBe('2026-12-31')
    // Der 31. im Februar: weiter bis zum nächsten Monat mit 31 Tagen.
    expect(date('DAY_ONLY', { value: '2027-03-31', today: '2027-02-02' }).date).toBe('2027-03-31')
  })

  it('DAY_ONLY, Befund (b): gleicher Tag in einem anderen Monat gilt mit Monat der KI, gelb', () => {
    expect(date('DAY_ONLY', { value: '2027-01-15', role: 'end' })).toEqual({
      date: '2027-01-15',
      marks: [unsure('RECALCULATED')],
    })
  })

  it('DAY_ONLY: ein vorbeigegangenes Datum der KI wird nachgerechnet', () => {
    // «am 1.» am 02.12.: der 01.01., nicht der 01.12. des nächsten Jahres.
    expect(date('DAY_ONLY', { value: '2026-12-01' })).toEqual({
      date: '2027-01-01',
      marks: [unsure('RECALCULATED', 'KI: Di 01.12.')],
    })
  })

  it('ABSOLUTE: der Wert der KI; vorbei → PAST; ungültig → leer und rot', () => {
    expect(date('ABSOLUTE', { value: '2027-03-03' })).toEqual({ date: '2027-03-03', marks: [] })
    expect(date('ABSOLUTE', { value: '2026-11-30' })).toEqual({ date: '2026-11-30', marks: [PAST] })
    expect(date('ABSOLUTE', { value: '2026-11-31' })).toEqual({
      date: null,
      marks: [{ level: 'INVALID', code: 'INVALID_DATE', detail: 'KI: 31.11.' }],
    })
  })

  it('OTHER: der Wert der KI, immer gelb; leer bleibt leer', () => {
    expect(date('OTHER', { value: '2026-12-10' })).toEqual({
      date: '2026-12-10',
      marks: [unsure('MODEL_UNSURE')],
    })
    expect(date('OTHER', { value: '2026-11-30' })).toEqual({
      date: '2026-11-30',
      marks: [unsure('MODEL_UNSURE'), PAST],
    })
    expect(date('OTHER')).toEqual({ date: null, marks: [unsure('MODEL_UNSURE')] })
  })

  it('Gegenprüfung: weicht die KI ab, gilt die Rechnung, gelb mit dem Wert der KI', () => {
    expect(date('WEEKDAY', { weekday: 5, value: '2026-12-11' })).toEqual({
      date: '2026-12-04',
      marks: [unsure('RECALCULATED', 'KI: Fr 11.12.')],
    })
    expect(date('MONTH_END', { value: '2026-12-30' }).marks).toEqual([
      unsure('RECALCULATED', 'KI: Mi 30.12.'),
    ])
    // Stimmt die KI, keine Marke.
    expect(date('WEEKS_OFFSET', { offset: 2, value: '2026-12-16' }).marks).toEqual([])
  })

  it('PAST entsteht nur aus negativem Versatz, ABSOLUTE und OTHER', () => {
    const past = (r: { marks: DictationMark[] }) => r.marks.some((m) => m.level === 'PAST')
    expect(past(date('WEEKEND', { today: '2026-12-06' }))).toBe(false)
    expect(past(date('NO_YEAR', { value: '2026-11-28' }))).toBe(false)
    expect(past(date('THIS_WEEKDAY', { weekday: 1 }))).toBe(false)
    expect(past(date('TODAY_OFFSET', { offset: -2 }))).toBe(true)
  })
})

describe('resolveModelTime', () => {
  it('NONE: keine Uhrzeit', () => {
    expect(time('', 'NONE')).toEqual({ time: null, nextDay: false, marks: [] })
  })

  it('EXACT: «um 19 Uhr», «um 7 am Morgen» ohne Marke', () => {
    expect(time('19:00', 'EXACT')).toEqual({ time: '19:00', nextDay: false, marks: [] })
    expect(time('07:00', 'EXACT')).toEqual({ time: '07:00', nextDay: false, marks: [] })
    expect(time('7:05', 'EXACT').time).toBe('07:05')
  })

  it('EXACT ungültig: leer, gelb', () => {
    expect(time('25:00', 'EXACT')).toEqual({
      time: null,
      nextDay: false,
      marks: [unsure('MODEL_UNSURE')],
    })
  })

  it('BARE: 1 bis 6 Uhr nachmittags, 7 bis 11 vormittags, 12 Mittag', () => {
    expect(time('14:30', 'BARE')).toEqual({ time: '14:30', nextDay: false, marks: [] }) // halb drei
    expect(time('15:00', 'BARE').time).toBe('15:00')
    expect(time('18:00', 'BARE').time).toBe('18:00')
    expect(time('10:00', 'BARE')).toEqual({ time: '10:00', nextDay: false, marks: [] })
    expect(time('11:30', 'BARE').marks).toEqual([])
    expect(time('12:00', 'BARE')).toEqual({ time: '12:00', nextDay: false, marks: [] })
  })

  it('BARE: «um acht», «Viertel vor acht» und «um neun» sind gelb', () => {
    expect(time('08:00', 'BARE')).toEqual({
      time: '08:00',
      nextDay: false,
      marks: [unsure('MORNING_OR_EVENING')],
    })
    expect(time('07:45', 'BARE')).toEqual({
      time: '07:45',
      nextDay: false,
      marks: [unsure('MORNING_OR_EVENING')],
    })
    expect(time('09:00', 'BARE').marks).toEqual([unsure('MORNING_OR_EVENING')])
  })

  it('BARE: weicht die Rechnung von der KI ab, zusätzlich gelb', () => {
    expect(time('02:30', 'BARE')).toEqual({
      time: '14:30',
      nextDay: false,
      marks: [unsure('RECALCULATED', 'KI: 02:30')],
    })
    expect(time('20:00', 'BARE')).toEqual({
      time: '08:00',
      nextDay: false,
      marks: [unsure('MORNING_OR_EVENING'), unsure('RECALCULATED', 'KI: 20:00')],
    })
    expect(time('00:30', 'BARE').time).toBe('12:30')
  })

  it('DAYPART: «über Mittag» 12:00 ohne Marke, «heute Abend» 18:00 gelb', () => {
    expect(time('12:00', 'DAYPART')).toEqual({ time: '12:00', nextDay: false, marks: [] })
    expect(time('18:00', 'DAYPART')).toEqual({
      time: '18:00',
      nextDay: false,
      marks: [unsure('DAYPART')],
    })
  })
})

describe('resolveEndTime', () => {
  const end = (value: string, basis: DictationTimeBasis, start: string | null) =>
    resolveEndTime({ value, basis }, start)

  it('«von 22 bis 1 Uhr»: 01:00 am Folgetag, gelb', () => {
    expect(end('01:00', 'BARE', '22:00')).toEqual({
      time: '01:00',
      nextDay: true,
      marks: [unsure('NEXT_DAY')],
    })
  })

  it('«ab 20 Uhr bis elf»: 23:00', () => {
    expect(end('11:00', 'BARE', '20:00')).toEqual({ time: '23:00', nextDay: false, marks: [] })
    expect(end('23:00', 'BARE', '20:00').time).toBe('23:00')
  })

  it('die erste passende Uhrzeit nach dem Beginn', () => {
    expect(end('21:00', 'BARE', '19:00').time).toBe('21:00') // «bis neun»
    expect(end('09:00', 'BARE', '19:00').time).toBe('21:00')
    expect(end('16:00', 'BARE', '15:00').time).toBe('16:00') // «bis vier»
    expect(end('04:00', 'BARE', '15:00').time).toBe('16:00')
    expect(end('11:00', 'BARE', '09:00').time).toBe('11:00')
    expect(end('12:00', 'BARE', '23:00')).toEqual({
      time: '00:00',
      nextDay: true,
      marks: [unsure('NEXT_DAY')],
    })
  })

  it('ohne Beginn wie eine alleinstehende Uhrzeit', () => {
    expect(end('04:00', 'BARE', null)).toEqual(time('04:00', 'BARE'))
    expect(end('08:00', 'BARE', null).marks).toEqual([unsure('MORNING_OR_EVENING')])
  })

  it('EXACT und DAYPART unabhängig vom Beginn', () => {
    expect(end('09:00', 'EXACT', '10:00')).toEqual({ time: '09:00', nextDay: false, marks: [] })
    expect(end('18:00', 'DAYPART', '10:00').marks).toEqual([unsure('DAYPART')])
    expect(end('', 'NONE', '10:00')).toEqual({ time: null, nextDay: false, marks: [] })
  })
})
