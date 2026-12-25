import { describe, expect, it } from 'vitest'
import type {
  DictationChangeDraft,
  DictationChangeValues,
  DictationDraft,
  DictationEventDraft,
  DictationTargetCandidate,
  DictationTargetSnapshot,
} from '../contracts/dictation.js'
import { SHOPS, TAGS, context, modelEntry, said, saidTime } from './__fixtures__/entwurf.js'
import { EMPTY_CHANGE_VALUES, isRedChange, selectedCandidate, applyChange } from './change.js'
import { restoreChangeCard, switchCardKind } from './convert.js'
import { draftFromModelEntry } from './draft-from-model.js'
import type { DictationModelEntry } from './model-entry.js'
import {
  answerCard,
  answeredFields,
  coversFlag,
  dictationAsks,
  endAfter,
  type AnswerContext,
  type DictationAsk,
  type DictationAskCard,
  type DictationAskId,
} from './questions.js'
import { applyDraftEdit, recheckDraft, validateDraft } from './recheck.js'

/** Rückfragen auf den Karten. «Heute» ist Fr 25.12.2026, 10:00, wenn nichts anderes steht. */

const FRIDAY = '2026-12-25'
const at = (day: string, time = '10:00') => new Date(`${day}T${time}:00+01:00`)
const ctxAt = (now: Date, extra: Partial<AnswerContext> = {}): AnswerContext => ({
  now,
  shops: SHOPS,
  tags: TAGS,
  kindDay: FRIDAY,
  ...extra,
})
const ctx = ctxAt(at(FRIDAY))

function card(
  partial: Partial<DictationModelEntry>,
  today = FRIDAY,
  shops: typeof SHOPS = SHOPS,
): DictationAskCard {
  const entry = modelEntry(partial)
  return {
    draft: draftFromModelEntry(entry, context({ today, shops })),
    modelEntry: entry,
    previousDrafts: {},
    checked: true,
  }
}

const brief = (asks: DictationAsk[]) =>
  asks.map(
    (a) => `${a.id}: ${a.options.map((o) => (o.selected ? `[${o.label}]` : o.label)).join(' ')}`,
  )
const asksOf = (c: DictationAskCard, context_ = ctx) => brief(dictationAsks(c, context_))
const ids = (c: DictationAskCard, context_ = ctx) => dictationAsks(c, context_).map((a) => a.id)
const values = (c: DictationAskCard) =>
  (c.draft.kind === 'CHANGE' ? c.draft.changes : c.draft) as unknown as Record<string, unknown>
const marks = (c: DictationAskCard) =>
  'flags' in c.draft ? c.draft.flags.map((f) => `${f.field} ${f.code}`) : []
const answer = (c: DictationAskCard, id: DictationAskId, value: string, context_ = ctx) =>
  answerCard(c, id, value, context_)
const edit = (c: DictationAskCard, patch: Partial<DictationEventDraft>): DictationAskCard => ({
  ...c,
  draft: applyDraftEdit(c.draft as DictationEventDraft, patch, { today: FRIDAY, shops: SHOPS }),
})

const TUESDAY = said('2026-12-29', 'WEEKDAY', { weekday: 2 })
const dentist = (extra: Partial<DictationModelEntry> = {}) =>
  card({
    kind: 'EVENT',
    title: 'Zahnarzt',
    date: TUESDAY,
    startTime: saidTime('14:30', 'BARE'),
    ...extra,
  })

describe('Wann nie etwas erscheint', () => {
  it('alles gesagt, ohne Haken, alte Hinweiskarte', () => {
    expect(ids(dentist({ durationMinutes: 60 }))).toEqual([])
    expect(ids({ ...dentist(), checked: false })).toEqual([])
    const notice: DictationDraft = { kind: 'CHANGE_NOTICE', title: '', fragment: '' }
    expect(ids({ ...dentist(), draft: notice })).toEqual([])
  })
  it('Aufgaben werden nie nach Dauer, Frist oder Ort gefragt', () => {
    expect(ids(card({ title: 'Rasen mähen', durationMinutes: 0 }))).toEqual([])
    expect(ids(card({ title: 'Anrufen', startTime: saidTime('08:00', 'BARE') }))).toEqual([])
  })
})

describe('Fragen', () => {
  it('Art: vier Knöpfe, danach fragt die neue Karte weiter', () => {
    const c = card({
      kind: 'UNKNOWN',
      title: 'Versicherung',
      date: said('2026-12-26', 'TODAY_OFFSET', { offset: 1 }),
      startTime: saidTime('10:00', 'BARE'),
    })
    expect(dictationAsks(c, ctx)[0]).toMatchObject({
      type: 'QUESTION',
      text: 'Was ist das?',
      other: false,
      answered: false,
      field: 'kind',
    })
    expect(asksOf(c)).toEqual(['KIND: Termin Aufgabe Besorgung Sendung'])
    expect(ids(answer(c, 'KIND', 'TASK'))).toEqual([])
    const event = answer(c, 'KIND', 'EVENT')
    expect(ids(event)).toEqual(['END'])
    expect(event.answers).toEqual([
      {
        id: 'KIND',
        field: 'kind',
        value: 'EVENT',
        options: ['EVENT', 'TASK', 'ITEM', 'SHIPMENT'],
        set: { kind: 'EVENT' },
      },
    ])
    expect(answeredFields(event)).toEqual(['kind'])
  })

  it('Art: gerechnet wird ab dem Tag des Diktats', () => {
    const c = card(
      { kind: 'UNKNOWN', title: 'Physio', date: said('', 'TODAY_OFFSET', { offset: 1 }) },
      '2026-12-24',
    )
    const next = answer(c, 'KIND', 'EVENT', { ...ctx, kindDay: '2026-12-24' })
    expect(next.draft).toMatchObject({ kind: 'EVENT', date: '2026-12-25' })
  })

  it('Sendungsart: das Datum wandert mit, die Antwort nennt alle Felder', () => {
    const c = card({
      kind: 'SHIPMENT',
      title: 'Paket',
      expectedOn: said('2026-12-29', 'WEEKDAY', { weekday: 2 }),
    })
    expect(asksOf(c)).toEqual(['SHIPMENT_TYPE: Erwartet Liegt bereit Rücksendung Verschicken'])
    const ready = answer(c, 'SHIPMENT_TYPE', 'READY')
    expect(ready.draft).toMatchObject({
      shipmentType: 'READY',
      expectedOn: null,
      pickupUntil: '2026-12-29',
      planTask: true,
    })
    expect(answeredFields(ready).sort()).toEqual([
      'expectedOn',
      'pickupUntil',
      'planTask',
      'shipmentType',
    ])
    expect(marks(ready)).toEqual([])
    expect(asksOf(ready)).toEqual([
      'SHIPMENT_TYPE: Erwartet [Liegt bereit] Rücksendung Verschicken',
    ])
    expect(answer(ready, 'SHIPMENT_TYPE', 'EXPECTED').draft).toMatchObject({
      expectedOn: '2026-12-29',
      pickupUntil: null,
    })
  })

  it('Ende: nur mit Datum und Beginn, ohne anderes Enddatum, nicht in der Vergangenheit', () => {
    expect(asksOf(dentist())).toEqual(['END: 30 min 1 h 1½ h 2 h'])
    expect(dictationAsks(dentist(), ctx)[0]).toMatchObject({
      text: 'Wie lange?',
      other: true,
      field: 'endTime',
    })
    expect(ids(dentist({ date: said('', 'NONE') }))).toEqual([])
    expect(ids(dentist({ startTime: saidTime('', 'NONE') }))).toEqual([])
    expect(ids(dentist({ allDay: true, startTime: saidTime('', 'NONE') }))).toEqual([])
    expect(ids(dentist({ endDate: said('2026-12-31', 'NO_YEAR') }))).toEqual([])
    expect(ids(dentist({ date: said('2026-12-20', 'ABSOLUTE') }))).toEqual([])
    // Endzeit ohne Beginn: nichts zu fragen.
    expect(
      ids(dentist({ startTime: saidTime('', 'NONE'), endTime: saidTime('08:00', 'BARE') })),
    ).toEqual([])
  })

  it('ein verworfenes Ende wird gefragt; die Antwort räumt den roten Grund weg', () => {
    const c = dentist({
      endDate: said('2026-12-29', 'WEEKDAY', { weekday: 2 }),
      startTime: saidTime('10:00', 'EXACT'),
      endTime: saidTime('09:00', 'EXACT'),
    })
    expect(marks(c)).toEqual(['endTime END_BEFORE_START'])
    const asks = dictationAsks(c, ctx)
    expect(asks.map((a) => a.id)).toEqual(['END'])
    expect(coversFlag(asks, (c.draft as DictationEventDraft).flags[0]!)).toBe(true)
    const done = answer(c, 'END', '60')
    expect(marks(done)).toEqual([])
    expect(done.draft).toMatchObject({ endTime: '11:00', endDate: null })
  })

  it('Sendungsart geht vor Ort; je Karte eine Frage und zwei Wechsel', () => {
    const c = card({ kind: 'SHIPMENT', title: 'Jacke', merchant: 'Coo', pickupPlace: 'Coo' })
    expect(ids(c)).toEqual(['SHIPMENT_TYPE'])
    expect(ids(answer(c, 'SHIPMENT_TYPE', 'READY'))).toEqual(['SHOP'])
    const all = card({
      kind: 'EVENT',
      title: 'Znacht',
      date: said('2027-01-01', 'WEEKDAY', { weekday: 5 }),
      startTime: saidTime('08:00', 'BARE'),
    })
    expect(ids(all)).toEqual(['END', 'DAY', 'TIME'])
  })
})

describe('Ort', () => {
  const shipment = (extra: Partial<DictationModelEntry> = {}) =>
    card({ kind: 'SHIPMENT', title: 'Jacke', shipmentType: 'READY', merchant: 'Coo', ...extra })

  it('Name statt Kennung, nur bestehende, höchstens vier', () => {
    const c = shipment()
    const [ask] = dictationAsks(c, ctx)
    expect(ask).toMatchObject({
      text: 'Welcher Händler ist mit ‹Coo› gemeint?',
      other: true,
      field: 'merchant',
    })
    expect(ask!.options.map((o) => o.label).sort()).toEqual(['Coop', 'Coop Bahnhof', 'Coop City'])
    const less = SHOPS.filter((shop) => shop.id !== 'shop-coop')
    expect(dictationAsks(c, { ...ctx, shops: less })[0]!.options).toHaveLength(2)
    expect(ids(c, { ...ctx, shops: [] })).toEqual([])

    const six = ['A', 'B', 'C', 'D', 'E', 'F'].map((x) => ({ id: x, name: `Landi ${x}` }))
    const many = card({ kind: 'PURCHASE', title: 'Futter', places: ['Land'] }, FRIDAY, six)
    expect(dictationAsks(many, { ...ctx, shops: six })[0]!.options).toHaveLength(4)
  })

  it('zwei mehrdeutige nacheinander; danach lässt sich die letzte Antwort korrigieren', () => {
    const one = answer(shipment({ pickupPlace: 'Coo' }), 'SHOP', 'shop-coop-city')
    expect(values(one).merchant).toEqual({ kind: 'MATCH', shopId: 'shop-coop-city' })
    expect(dictationAsks(one, ctx)[0]).toMatchObject({
      text: 'Welcher Ort ist mit ‹Coo› gemeint?',
      field: 'pickupPlace',
      answered: false,
    })
    // Derselbe Ort noch einmal ist eine neue Antwort, kein Wiederholen.
    const two = answer(one, 'SHOP', 'shop-coop-city')
    expect(values(two).pickupPlace).toEqual({ kind: 'MATCH', shopId: 'shop-coop-city' })
    expect(answeredFields(two).sort()).toEqual(['merchant', 'pickupPlace'])
    expect(dictationAsks(two, ctx)[0]).toMatchObject({
      text: 'Welcher Ort ist mit ‹Coo› gemeint?',
      answered: true,
      covers: [],
    })
    const other = answer(two, 'SHOP', 'shop-coop-bahnhof')
    expect(values(other)).toMatchObject({
      merchant: { shopId: 'shop-coop-city' },
      pickupPlace: { shopId: 'shop-coop-bahnhof' },
    })
  })

  it('in einer Liste: ersetzen an Ort und Stelle, Doppeltes nur einmal', () => {
    const c = card({ kind: 'PURCHASE', title: 'Brot', places: ['Migros', 'Coo', 'Coop City'] })
    const next = answer(c, 'SHOP', 'shop-coop')
    expect(values(next).shops).toEqual(
      ['shop-migros', 'shop-coop', 'shop-coop-city'].map((shopId) => ({ kind: 'MATCH', shopId })),
    )
    expect(values(answer(c, 'SHOP', 'shop-coop-city')).shops).toEqual(
      ['shop-migros', 'shop-coop-city'].map((shopId) => ({ kind: 'MATCH', shopId })),
    )
    // Ein inzwischen gelöschter Ort fällt aus den Knöpfen.
    const less = SHOPS.filter((shop) => shop.id !== 'shop-coop-bahnhof')
    const [ask] = dictationAsks(next, { ...ctx, shops: less })
    expect(ask!.options.map((o) => o.value)).not.toContain('shop-coop-bahnhof')
    expect(ask!.options.find((o) => o.selected)!.label).toBe('Coop')
  })
})

describe('Ende rechnen', () => {
  it('am selben Tag, über Mitternacht, in den Umstellungsnächten nie Länge 0', () => {
    expect(endAfter('2026-12-29', '14:30', 60)).toEqual({ endTime: '15:30', endDate: null })
    expect(endAfter('2026-12-29', '23:30', 60)).toEqual({
      endTime: '00:30',
      endDate: '2026-12-30',
    })
    expect(endAfter('2026-12-31', '23:00', 60).endDate).toBe('2027-01-01')
    // Frühling: 02:00 gibt es nicht, gespeichert wird 03:00.
    expect(endAfter('2027-03-28', '02:00', 30)).toEqual({ endTime: '03:30', endDate: null })
    // Herbst: 02:00 bis 03:00 kommt zweimal.
    expect(endAfter('2026-10-25', '02:00', 30).endTime).toBe('02:30')
    expect(endAfter('2026-10-25', '02:00', 60).endTime).toBe('03:00')
    for (const day of ['2027-03-28', '2026-10-25']) {
      for (const start of ['00:30', '01:00', '01:30', '02:00', '02:30', '03:00']) {
        for (const minutes of [30, 60, 90, 120]) {
          expect(endAfter(day, start, minutes).endTime, `${day} ${start} ${minutes}`).not.toBe(
            start,
          )
        }
      }
    }
  })

  it('alle vier Knöpfe hintereinander; derselbe nochmals ändert nichts', () => {
    let c = dentist()
    for (const [minutes, end] of [
      ['30', '15:00'],
      ['60', '15:30'],
      ['90', '16:00'],
      ['120', '16:30'],
    ] as const) {
      c = answer(c, 'END', minutes)
      expect(c.draft).toMatchObject({ endTime: end, endDate: null })
      expect(c.answers).toHaveLength(1)
    }
    expect(asksOf(c)).toEqual(['END: 30 min 1 h 1½ h [2 h]'])
    expect(answer(c, 'END', '120')).toBe(c)
    expect(answer(c, 'END', '45')).toBe(c)
    expect(marks(c)).toEqual([])
  })
})

describe('Wechsel «Zeit»', () => {
  const eight = (extra: Partial<DictationModelEntry> = {}) =>
    dentist({ startTime: saidTime('08:00', 'BARE'), ...extra })
  const times = (c: DictationAskCard) => {
    const { startTime, endTime, endDate } = c.draft as DictationEventDraft
    return [startTime, endTime, endDate]
  }
  const there = (c: DictationAskCard) => answer(c, 'TIME', '20:00')
  const back = (c: DictationAskCard) => answer(there(c), 'TIME', '08:00')

  it('hin und zurück, das Ende wandert mit', () => {
    expect(times(there(eight()))).toEqual(['20:00', null, null])

    const two = eight({ durationMinutes: 120 })
    expect(asksOf(two)).toEqual(['TIME: [08:00] 20:00'])
    expect(times(there(two))).toEqual(['20:00', '22:00', null])
    expect(times(back(two))).toEqual(['08:00', '10:00', null])

    const till22 = eight({ endTime: saidTime('22:00', 'EXACT') })
    expect(times(there(till22))).toEqual(['20:00', '22:00', null])
    expect(times(back(till22))).toEqual(['08:00', '22:00', null])

    const till19 = eight({ endTime: saidTime('19:00', 'EXACT') })
    expect(times(there(till19))).toEqual(['20:00', '07:00', '2026-12-30'])
    expect(times(back(till19))).toEqual(['08:00', '19:00', null])

    const midnight = eight({ durationMinutes: 300 })
    expect(times(there(midnight))).toEqual(['20:00', '01:00', '2026-12-30'])
    expect(times(back(midnight))).toEqual(['08:00', '13:00', null])
  })

  it('ein selbst gesagtes Enddatum verschiebt sich nie', () => {
    // «Am 31. um acht bis am 1. Januar um zwei»
    const newYear = eight({
      date: said('2026-12-31', 'NO_YEAR'),
      endDate: said('2027-01-01', 'NO_YEAR'),
      endTime: saidTime('02:00', 'BARE'),
    })
    expect(times(newYear)).toEqual(['08:00', '14:00', '2027-01-01'])
    expect(times(there(newYear))).toEqual(['20:00', '02:00', '2027-01-01'])
    expect(times(back(newYear))).toEqual(['08:00', '14:00', '2027-01-01'])
    // «Dienstag um acht bis Donnerstag um vier»: Der Nachmittag bleibt.
    const days = eight({
      endDate: said('2026-12-31', 'NO_YEAR'),
      endTime: saidTime('04:00', 'BARE'),
    })
    expect(times(there(days))).toEqual(['20:00', '16:00', '2026-12-31'])
    expect(times(back(days))).toEqual(['08:00', '16:00', '2026-12-31'])
    // «bis am Mittwoch um elf»: liegt schon richtig, auch auf dem Rückweg.
    const morning = eight({
      endDate: said('2026-12-30', 'NO_YEAR'),
      endTime: saidTime('11:00', 'BARE'),
    })
    expect(times(there(morning))).toEqual(['20:00', '11:00', '2026-12-30'])
    expect(times(back(morning))).toEqual(['08:00', '11:00', '2026-12-30'])
    const exact = eight({
      endDate: said('2026-12-30', 'NO_YEAR'),
      endTime: saidTime('14:00', 'EXACT'),
    })
    expect(times(there(exact))).toEqual(['20:00', '14:00', '2026-12-30'])
  })

  it('ein von Hand gesetztes Ende bleibt, wenn es nach dem neuen Beginn liegt', () => {
    const late = edit(eight(), { endTime: '22:00' })
    expect(times(there(late))).toEqual(['20:00', '22:00', null])
    expect(answeredFields(there(late))).toEqual(['startTime'])
    expect(times(back(late))).toEqual(['08:00', '22:00', null])
    // Auch wenn die KI etwas nannte, das von Hand überschrieben wurde.
    for (const heard of [
      { endTime: saidTime('10:00', 'BARE') },
      { endTime: saidTime('10:00', 'EXACT') },
      { durationMinutes: 120 },
    ]) {
      const c = edit(eight(heard), { endTime: '22:00' })
      expect(times(there(c)), JSON.stringify(heard)).toEqual(['20:00', '22:00', null])
    }
    // Davor gilt weiter: Es wandert mit, und zurück.
    const early = edit(eight(), { endTime: '10:00' })
    expect(times(there(early))).toEqual(['20:00', '22:00', null])
    expect(times(back(early))).toEqual(['08:00', '10:00', null])
    // Vor dem Beginn ist es schon rot und wird nicht auch noch verstellt.
    expect(times(there(edit(eight(), { endTime: '01:00' })))).toEqual(['20:00', '01:00', null])
    // Ein von Hand gesetztes Enddatum bleibt ebenso.
    const trip = edit(eight({ endTime: saidTime('10:00', 'BARE') }), { endDate: '2026-12-31' })
    expect(times(there(trip))[2]).toBe('2026-12-31')
  })

  it('Ende, dann Zeit, dann Ende: die gewählte Dauer stimmt weiter', () => {
    const c = there(answer(answer(eight(), 'END', '60'), 'END', '120'))
    expect(times(c)).toEqual(['20:00', '22:00', null])
    expect(asksOf(c)).toEqual(['END: 30 min 1 h 1½ h [2 h]', 'TIME: 08:00 [20:00]'])
    expect(times(answer(c, 'END', '30'))).toEqual(['20:00', '20:30', null])
    expect(answeredFields(c).sort()).toEqual(['endDate', 'endTime', 'startTime'])
  })

  it('bestätigen entfernt nur die eigenen gelben Marken', () => {
    const c = eight({ durationMinutes: 60, unsure: ['title', 'durationMinutes'] })
    expect(marks(c)).toEqual([
      'startTime MORNING_OR_EVENING',
      'title MODEL_UNSURE',
      'endTime MODEL_UNSURE',
    ])
    const same = answer(c, 'TIME', '08:00')
    expect(marks(same)).toEqual(['title MODEL_UNSURE', 'endTime MODEL_UNSURE'])
    expect(times(same)).toEqual(['08:00', '09:00', null])
    // Der Wechsel bleibt stehen, damit der andere Knopf erreichbar ist.
    expect(asksOf(same)).toEqual(['TIME: [08:00] 20:00'])
    expect(dictationAsks(same, ctx)[0]).toMatchObject({ answered: true, covers: [] })
  })

  it('geprüft wird die Alternative, nicht die Annahme; ohne Datum erscheint er trotzdem', () => {
    const today = eight({ date: said(FRIDAY, 'TODAY_OFFSET'), durationMinutes: 60 })
    expect(ids(today)).toEqual(['TIME'])
    expect(ids(today, ctxAt(at(FRIDAY, '20:30')))).toEqual([])
    expect(ids(eight({ date: said('', 'NONE'), durationMinutes: 60 }))).toEqual(['TIME'])
  })
})

describe('Wechsel «Tag»', () => {
  const WEDNESDAY = '2026-12-30'
  const wednesday = ctxAt(at(WEDNESDAY))
  const nextFriday = said('2027-01-08', 'NEXT_WEEKDAY', { weekday: 5 })

  it('«nächsten Freitag um acht Znacht, zwei Stunden» am Mittwoch', () => {
    const c = card(
      {
        kind: 'EVENT',
        title: 'Znacht',
        date: nextFriday,
        startTime: saidTime('08:00', 'BARE'),
        durationMinutes: 120,
      },
      WEDNESDAY,
    )
    expect(asksOf(c, wednesday)).toEqual([
      'DAY: Fr 01.01.2027 [Fr 08.01.2027]',
      'TIME: [08:00] 20:00',
    ])
    expect(dictationAsks(c, wednesday).map((a) => a.text)).toEqual(['Tag', 'Zeit'])
    const asks = dictationAsks(c, wednesday)
    const flags = (c.draft as DictationEventDraft).flags
    expect(flags.every((flag) => coversFlag(asks, flag))).toBe(true)
    const earlier = answer(c, 'DAY', '2027-01-01', wednesday)
    expect(earlier.draft).toMatchObject({ date: '2027-01-01', endDate: null, endTime: '10:00' })
    expect(asksOf(earlier, wednesday)[0]).toBe('DAY: [Fr 01.01.2027] Fr 08.01.2027')
    const again = answer(earlier, 'DAY', '2027-01-08', wednesday)
    expect(again.draft).toMatchObject({ date: '2027-01-08' })
    expect(marks(again)).toEqual(['startTime MORNING_OR_EVENING'])
  })

  it('der frühere Tag ist vorbei: nur die Marke', () => {
    const monday = card({
      kind: 'PURCHASE',
      title: 'Brot',
      neededBy: said('2026-12-28', 'THIS_WEEKDAY', { weekday: 1 }),
    })
    expect(marks(monday)).toEqual(['neededBy THIS_OR_NEXT_WEEK'])
    expect(ids(monday)).toEqual([])
    const weekEnd = card({ title: 'Bericht', dueDate: said('', 'WEEK_END') }, '2026-12-26')
    expect(marks(weekEnd)).toEqual(['dueDate THIS_OR_NEXT_WEEK'])
    expect(ids(weekEnd, ctxAt(at('2026-12-26')))).toEqual([])
  })

  it('Aufgabe «am Freitag»: heute oder in einer Woche, «ab» und «bis» gemeinsam', () => {
    const c = card({ title: 'Putzen', onDate: said('', 'WEEKDAY', { weekday: 5 }) })
    expect(asksOf(c)).toEqual(['DAY: heute, Fr 25.12. [Fr 01.01.2027]'])
    const today = answer(c, 'DAY', FRIDAY)
    expect(today.draft).toMatchObject({ fromDate: FRIDAY, dueDate: FRIDAY })
    expect(marks(today)).toEqual([])
    expect(answeredFields(today)).toEqual(['fromDate', 'dueDate'])
    expect(answer(today, 'DAY', '2027-01-01').draft).toMatchObject({
      fromDate: '2027-01-01',
      dueDate: '2027-01-01',
    })
    // Kurz nach Mitternacht geprüft: Die Alternative ist gestern.
    expect(ids(c, ctxAt(at('2026-12-26', '00:10')))).toEqual([])
  })

  it('heute nur, wenn der Beginn noch bevorsteht; bei offener Zeit genügt einer', () => {
    const meeting = (startTime: DictationModelEntry['startTime'], allDay = false) =>
      card({
        kind: 'EVENT',
        title: 'Sitzung',
        date: said('', 'WEEKDAY', { weekday: 5 }),
        startTime,
        allDay,
        durationMinutes: 60,
      })
    expect(ids(meeting(saidTime('14:00', 'EXACT')))).toEqual(['DAY'])
    expect(ids(meeting(saidTime('09:00', 'EXACT')))).toEqual([])
    expect(ids(meeting(saidTime('08:00', 'BARE')))).toEqual(['DAY', 'TIME'])
    expect(ids(meeting(saidTime('', 'NONE'), true))).toEqual(['DAY'])
  })

  it('ein ausgerechnetes Ende geht mit, ein gesagtes Enddatum bleibt stehen', () => {
    const party = card({
      kind: 'EVENT',
      title: 'Party',
      date: said('', 'WEEKDAY', { weekday: 5 }),
      startTime: saidTime('23:00', 'EXACT'),
      durationMinutes: 120,
    })
    expect(party.draft).toMatchObject({ date: '2027-01-01', endDate: '2027-01-02' })
    const today = answer(party, 'DAY', FRIDAY)
    expect(today.draft).toMatchObject({ date: FRIDAY, endDate: '2026-12-26', endTime: '01:00' })
    expect(answer(today, 'DAY', '2027-01-01').draft).toMatchObject({ endDate: '2027-01-02' })

    const night = card({
      kind: 'EVENT',
      title: 'Skitour',
      date: said('', 'WEEKDAY', { weekday: 5 }),
      endDate: said('2027-01-02', 'ABSOLUTE'),
      startTime: saidTime('22:00', 'EXACT'),
      endTime: saidTime('06:00', 'EXACT'),
    })
    expect(answer(night, 'DAY', FRIDAY).draft).toMatchObject({
      date: FRIDAY,
      endDate: '2027-01-02',
      endTime: '06:00',
    })
  })

  it('Tag wechseln, nachdem die Dauer über Mitternacht gewählt wurde', () => {
    const c = card({
      kind: 'EVENT',
      title: 'Party',
      date: said('', 'WEEKDAY', { weekday: 5 }),
      startTime: saidTime('23:30', 'EXACT'),
    })
    const today = answer(answer(c, 'DAY', FRIDAY), 'END', '60')
    expect(today.draft).toMatchObject({ endDate: '2026-12-26', endTime: '00:30' })
    const later = answer(today, 'DAY', '2027-01-01')
    expect(later.draft).toMatchObject({ date: '2027-01-01', endDate: '2027-01-02' })
    expect(asksOf(later)[0]).toBe('END: 30 min [1 h] 1½ h 2 h')
    expect(answeredFields(later).sort()).toEqual(['date', 'endDate', 'endTime'])
  })

  it('«Zeit» und «Tag» ergeben in jeder Reihenfolge dasselbe', () => {
    const span = (endDate: string, endTime: string, weekday: number) =>
      card(
        {
          kind: 'EVENT',
          title: 'Hütte',
          date: nextFriday,
          endDate: said(endDate, 'NEXT_WEEKDAY', { weekday }),
          startTime: saidTime('08:00', 'BARE'),
          endTime: saidTime(endTime, 'BARE'),
        },
        WEDNESDAY,
      )
    const run = (c: DictationAskCard, ...steps: Array<[DictationAskId, string]>) => {
      const { date, startTime, endDate, endTime } = steps.reduce(
        (now, [id, value]) => answer(now, id, value, wednesday),
        c,
      ).draft as DictationEventDraft
      return [date, startTime, endDate, endTime]
    }
    const saturday = span('2027-01-09', '02:00', 6)
    const night = ['2027-01-01', '20:00', '2027-01-02', '02:00']
    expect(run(saturday, ['TIME', '20:00'], ['DAY', '2027-01-01'])).toEqual(night)
    expect(run(saturday, ['DAY', '2027-01-01'], ['TIME', '20:00'])).toEqual(night)
    // Hin und zurück behält das Enddatum seine Marke und wandert weiter mit.
    const back = [
      ['TIME', '20:00'],
      ['TIME', '08:00'],
      ['DAY', '2027-01-01'],
    ] as Array<[DictationAskId, string]>
    expect(run(saturday, ...back)).toEqual(['2027-01-01', '08:00', '2027-01-02', '14:00'])
    const sunday = span('2027-01-10', '04:00', 7)
    const weekend = ['2027-01-01', '20:00', '2027-01-03', '16:00']
    expect(run(sunday, ['TIME', '20:00'], ['DAY', '2027-01-01'])).toEqual(weekend)
    expect(run(sunday, ['DAY', '2027-01-01'], ['TIME', '20:00'])).toEqual(weekend)
  })

  it('ein mit «Wie lange?» geschriebenes Enddatum wandert mit, auch wenn eines gesagt war', () => {
    const friday = said('', 'WEEKDAY', { weekday: 5 })
    const c = card({
      kind: 'EVENT',
      title: 'Party',
      date: friday,
      endDate: friday,
      startTime: saidTime('23:00', 'EXACT'),
    })
    const long = answer(c, 'END', '120')
    expect(long.draft).toMatchObject({ date: '2027-01-01', endDate: '2027-01-02' })
    const today = answer(long, 'DAY', FRIDAY)
    expect(today.draft).toMatchObject({ date: FRIDAY, endDate: '2026-12-26', endTime: '01:00' })
    expect(asksOf(today)[0]).toBe('END: 30 min 1 h 1½ h [2 h]')
    expect(answer(today, 'DAY', '2027-01-01').draft).toMatchObject({ endDate: '2027-01-02' })
  })

  it('Umentscheiden lässt eine von Hand gesetzte Frist stehen, solange nichts rot wird', () => {
    const c = answer(
      card({ title: 'Putzen', onDate: said('', 'WEEKDAY', { weekday: 5 }) }),
      'DAY',
      FRIDAY,
    )
    const due = (dueDate: string): DictationAskCard => ({
      ...c,
      draft: applyDraftEdit(
        c.draft as Extract<DictationDraft, { kind: 'TASK' }>,
        { dueDate },
        { today: FRIDAY, shops: SHOPS },
      ),
    })
    const later = answer(due('2027-01-15'), 'DAY', '2027-01-01')
    expect(later.draft).toMatchObject({ fromDate: '2027-01-01', dueDate: '2027-01-15' })
    expect(answeredFields(later)).toEqual(['fromDate'])
    expect(answer(later, 'DAY', FRIDAY).draft).toMatchObject({
      fromDate: FRIDAY,
      dueDate: '2027-01-15',
    })
    // «ab» läge sonst nach «bis»: Die Frist geht mit.
    const moved = answer(due('2026-12-28'), 'DAY', '2027-01-01')
    expect(moved.draft).toMatchObject({ fromDate: '2027-01-01', dueDate: '2027-01-04' })
    expect(marks(moved)).toEqual([])
  })

  it('die gewählte Dauer gilt auch am Tag der Zeitumstellung', () => {
    const c = card(
      {
        kind: 'EVENT',
        title: 'Nachtschicht',
        date: said('2027-04-04', 'NEXT_WEEKDAY', { weekday: 7 }),
        startTime: saidTime('02:30', 'EXACT'),
      },
      '2027-03-24',
    )
    const spring = ctxAt(new Date('2027-03-24T10:00:00+01:00'))
    const next = answer(answer(c, 'END', '60', spring), 'DAY', '2027-03-28', spring)
    expect(next.draft).toMatchObject({ date: '2027-03-28', startTime: '02:30', endTime: '04:30' })
  })

  it('macht die Alternative etwas neu rot, bleibt es bei der Marke', () => {
    const c = card({
      title: 'Bericht',
      fromDate: said('2026-12-31', 'NO_YEAR'),
      dueDate: said('', 'WEEKDAY', { weekday: 5 }),
    })
    expect(marks(c)).toEqual(['dueDate SAME_WEEKDAY'])
    expect(ids(c)).toEqual([])
  })
})

describe('Gültigkeit', () => {
  it('Handänderung löst die Antwort, der alte Wert gilt wieder; anderes stört nicht', () => {
    const c = answer(dentist(), 'END', '60')
    const byHand = edit(c, { endTime: '15:45' })
    expect(ids(byHand)).toEqual([])
    expect(answeredFields(byHand)).toEqual([])
    expect(asksOf(edit(byHand, { endTime: '15:30' }))).toEqual(['END: 30 min [1 h] 1½ h 2 h'])
    expect(ids(edit(c, { title: 'Dentalhygiene' }))).toEqual(['END'])
    expect(ids(edit(c, { allDay: true, startTime: null, endTime: null }))).toEqual([])
  })

  it('nach dem Wechsel von Hand gekürzt: das Ende ist keine Antwort mehr', () => {
    const c = answer(
      dentist({ startTime: saidTime('08:00', 'BARE'), durationMinutes: 60 }),
      'TIME',
      '20:00',
    )
    expect(answeredFields(edit(c, { endTime: '20:30' }))).toEqual(['startTime'])
  })

  it('ein anderer Ort der Karte besteht inzwischen: die Antwort zählt weiter', () => {
    const c = answer(
      card({ kind: 'PURCHASE', title: 'Brot', places: ['Coo', 'Volg'] }),
      'SHOP',
      'shop-coop',
    )
    const shops = [...SHOPS, { id: 'shop-volg', name: 'Volg' }]
    const check = { today: FRIDAY, shops, tagIds: [], duplicateCheck: null }
    const checked = { ...c, draft: recheckDraft(c.draft, check) }
    expect(values(checked).shops).toContainEqual({ kind: 'MATCH', shopId: 'shop-volg' })
    expect(answeredFields(checked, shops)).toEqual(['shops'])
    // Von Hand ein anderer Ort statt des neuen: bearbeitet.
    const byHand = applyDraftEdit(
      checked.draft as Extract<DictationDraft, { kind: 'ITEM' }>,
      {
        shops: [
          { kind: 'MATCH', shopId: 'shop-coop' },
          { kind: 'MATCH', shopId: 'shop-migros' },
        ],
      },
      { today: FRIDAY, shops },
    )
    expect(answeredFields({ ...checked, draft: byHand }, shops)).toEqual([])
  })

  it('Artwechsel hin und zurück', () => {
    const c = answer(dentist(), 'END', '60')
    const lite = { today: FRIDAY, shops: SHOPS, tags: TAGS }
    const task = switchCardKind(c, 'TASK', lite)
    expect(ids(task)).toEqual([])
    expect(answeredFields(task)).toEqual([])
    expect(asksOf(switchCardKind(task, 'EVENT', lite))).toEqual(['END: 30 min [1 h] 1½ h 2 h'])
  })

  it('unbekannte Antworten einer neueren Fassung bleiben liegen', () => {
    const later = { id: 'SPAETER', field: 'x', value: '1', options: [], set: { title: 'Zahnarzt' } }
    const c = answer({ ...dentist(), answers: [later] }, 'END', '60')
    expect(c.answers!.map((a) => a.id)).toEqual(['SPAETER', 'END'])
    expect(ids(c)).toEqual(['END'])
    expect(answeredFields(c).sort()).toEqual(['endDate', 'endTime'])
  })
})

describe('Änderungskarten', () => {
  const physio: Extract<DictationTargetSnapshot, { kind: 'EVENT' }> = {
    kind: 'EVENT',
    title: 'Physio',
    allDay: false,
    date: '2026-12-29',
    endDate: null,
    startTime: '10:00',
    endTime: '11:00',
    location: null,
    placeId: null,
    status: 'PLANNED',
    seriesId: null,
    deliveryWindow: false,
  }
  const candidate = (
    before: DictationTargetSnapshot,
    entityId = 'x',
  ): DictationTargetCandidate => ({
    entityKind: before.kind,
    entityId,
    label: before.title,
    score: 1,
    before,
  })
  function change(
    before: DictationTargetSnapshot,
    entry: Partial<DictationModelEntry>,
    changes: Partial<DictationChangeValues> = {},
  ): DictationAskCard {
    const c = card({ kind: 'CHANGE', changeOp: 'UPDATE', targetTitle: before.title, ...entry })
    const draft = c.draft as DictationChangeDraft
    return {
      ...c,
      draft: validateDraft(
        {
          ...draft,
          candidates: [candidate(before)],
          targetState: 'FOUND',
          targetId: 'x',
          changes: { ...draft.changes, ...changes },
        },
        SHOPS,
      ),
    }
  }
  const after = (c: DictationAskCard) => {
    const draft = c.draft as DictationChangeDraft
    return applyChange(selectedCandidate(draft)!.before, 'UPDATE', draft.changes, { shops: SHOPS })
      .after
  }
  const red = (c: DictationAskCard) => isRedChange(c.draft as DictationChangeDraft)
  const toEight = { startTime: saidTime('08:00', 'BARE') }

  it('nichts ohne gewählten Eintrag, ohne Haken und bei «erledigt»', () => {
    const c = change(physio, toEight)
    const draft = c.draft as DictationChangeDraft
    expect(ids(c)).toEqual(['TIME'])
    expect(ids({ ...c, draft: { ...draft, targetId: null } })).toEqual([])
    expect(ids({ ...c, draft: { ...draft, op: 'DONE' } })).toEqual([])
    expect(ids({ ...c, checked: false })).toEqual([])
  })

  it('«auf acht»: die Dauer bleibt; «inzwischen geändert» bleibt stehen', () => {
    const base = change(physio, toEight)
    const draft = base.draft as DictationChangeDraft
    const c = {
      ...base,
      draft: {
        ...draft,
        flags: [
          ...draft.flags,
          { field: 'target', level: 'UNSURE', code: 'TARGET_CHANGED', detail: null } as const,
        ],
      },
    }
    const next = answer(c, 'TIME', '20:00')
    expect(values(next)).toMatchObject({ startTime: '20:00', endTime: null })
    expect(after(next)).toMatchObject({ startTime: '20:00', endTime: '21:00' })
    expect(marks(next)).toEqual(['target TARGET_CHANGED'])
    expect(answeredFields(next)).toEqual(['startTime'])
  })

  it('ein gesetztes Ende wandert mit, auch wenn es dann gleich «vorher» ist', () => {
    const late = { ...physio, startTime: '19:00', endTime: '22:00' }
    const c = change(late, { ...toEight, endTime: saidTime('10:00', 'BARE') })
    expect(values(c)).toMatchObject({ startTime: '08:00', endTime: '10:00' })
    const next = answer(c, 'TIME', '20:00')
    expect(values(next)).toMatchObject({ startTime: '20:00', endTime: '22:00', endDate: null })
    expect(after(next)).toMatchObject({ startTime: '20:00', endTime: '22:00' })
    expect(after(answer(next, 'TIME', '08:00'))).toMatchObject({ endTime: '10:00' })
  })

  it('ein von Hand gesetztes Ende bleibt stehen', () => {
    const c = change(physio, { startTime: saidTime('07:00', 'BARE') }, { endTime: '21:30' })
    expect(after(answer(c, 'TIME', '19:00'))).toMatchObject({
      startTime: '19:00',
      endTime: '21:30',
      endDate: null,
    })
  })

  it('ein gesagtes Enddatum bleibt stehen', () => {
    const c = change(physio, {
      ...toEight,
      endDate: said('2026-12-31', 'NO_YEAR'),
      endTime: saidTime('04:00', 'BARE'),
    })
    expect(after(c)).toMatchObject({ endTime: '16:00', endDate: '2026-12-31' })
    expect(after(answer(c, 'TIME', '20:00'))).toMatchObject({
      startTime: '20:00',
      endTime: '16:00',
      endDate: '2026-12-31',
    })
  })

  it('eine Alternative ohne Wirkung wird nicht angeboten', () => {
    const evening = { ...physio, startTime: '20:00', endTime: '21:00' }
    expect(ids(change(evening, toEight))).toEqual([])
  })

  it('Tag: Termin und Frist einer Aufgabe', () => {
    const c = change(physio, { date: said('', 'WEEKDAY', { weekday: 5 }) })
    // Heute 10:00 steht nicht mehr bevor.
    expect(ids(c)).toEqual([])
    expect(ids(c, ctxAt(at(FRIDAY, '09:00')))).toEqual(['DAY'])
    const task: DictationTargetSnapshot = {
      kind: 'TASK',
      title: 'Offerte',
      fromDate: null,
      dueDate: '2026-12-28',
      estimatedMinutes: null,
      places: [],
      errand: false,
      openSteps: [],
      parent: null,
      statusCategory: 'OPEN',
    }
    const due = change(task, { dueDate: said('', 'WEEKDAY', { weekday: 5 }) })
    expect(values(answer(due, 'DAY', FRIDAY))).toMatchObject({ dueDate: FRIDAY, fromDate: null })
  })

  it('ganztägig bekommt eine Uhrzeit: gefragt wird das Ende, nie angenommen', () => {
    const allDay = { ...physio, allDay: true, startTime: null, endTime: null }
    const c = change(allDay, toEight)
    expect(marks(c)).toContain('endTime END_MISSING')
    expect(red(c)).toBe(true)
    expect(ids(c)).toEqual(['END', 'TIME'])
    const done = answer(c, 'END', '90')
    expect(red(done)).toBe(false)
    expect(after(done)).toMatchObject({ allDay: false, startTime: '08:00', endTime: '09:30' })
    const evening = answer(done, 'TIME', '20:00')
    expect(after(evening)).toMatchObject({ startTime: '20:00', endTime: '21:30' })
    expect(asksOf(evening)[0]).toBe('END: 30 min 1 h [1½ h] 2 h')
    // Über Mitternacht samt Folgetag.
    const night = change(allDay, { startTime: saidTime('23:30', 'EXACT') })
    expect(after(answer(night, 'END', '60'))).toMatchObject({
      endTime: '00:30',
      endDate: '2026-12-30',
    })
    // «bis Mittwoch» ohne Endzeit lässt sich nicht in Minuten sagen.
    expect(ids(change(allDay, toEight, { endDate: '2026-12-30' }))).toEqual(['TIME'])
  })

  it('Orte: Termin, wegfallende Orte und nur, was etwas bewirkt', () => {
    const ambiguous = { kind: 'AMBIGUOUS', query: 'Coo', shopIds: ['shop-coop', 'shop-coop-city'] }
    const shops = [ambiguous] as DictationChangeValues['shops']
    const event = change(physio, {}, { shops })
    const asks = dictationAsks(event, ctx)
    expect(asks[0]).toMatchObject({ id: 'SHOP', field: 'location' })
    expect(coversFlag(asks, (event.draft as DictationChangeDraft).flags[0]!)).toBe(true)
    expect(after(answer(event, 'SHOP', 'shop-coop'))).toMatchObject({
      location: 'Coop',
      placeId: 'shop-coop',
    })
    expect(ids(change(physio, {}, { shops, location: 'Bern' }))).toEqual([])

    const item = (names: string[]): DictationTargetSnapshot => ({
      kind: 'ITEM',
      title: 'Brot',
      quantity: null,
      neededBy: null,
      shops: SHOPS.filter((s) => names.includes(s.name)).map((s) => ({
        shopId: s.id,
        name: s.name,
      })),
      acquired: false,
    })
    // Nur einer passt: klar. Zwei passen: fragen. Keiner: eine Wahl hülfe nicht.
    expect(ids(change(item(['Coop', 'Migros']), {}, { removePlaces: shops }))).toEqual([])
    expect(ids(change(item(['Migros']), {}, { removePlaces: shops }))).toEqual([])
    const both = change(item(['Coop', 'Coop City']), {}, { removePlaces: shops })
    expect(ids(both)).toEqual(['SHOP'])
    expect(after(answer(both, 'SHOP', 'shop-coop'))).toMatchObject({
      shops: [{ shopId: 'shop-coop-city' }],
    })
  })

  it('zurück zur Änderung: die Antwort gilt wieder', () => {
    const lite = { today: FRIDAY, shops: SHOPS, tags: TAGS }
    const c = answer(change(physio, toEight), 'TIME', '20:00')
    const asNew = switchCardKind(c, 'TASK', lite)
    expect(ids(asNew)).toEqual([])
    expect(ids(restoreChangeCard(asNew, lite))).toEqual(['TIME'])
  })

  it('leere Änderung: keine Frage', () => {
    expect(ids(change(physio, {}, EMPTY_CHANGE_VALUES))).toEqual([])
  })
})
