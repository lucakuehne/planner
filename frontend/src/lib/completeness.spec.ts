import type { CompletenessEntryDto, CompletenessField } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import {
  SKIP_TTL_MS,
  answeredFields,
  dictationKindOf,
  fieldList,
  keepsParseId,
  voiceAnswerError,
  voiceAnswerOffered,
  voiceAnswerPlaceholder,
  countLabel,
  currentStep,
  emptyPass,
  finishedText,
  freeLocationBody,
  hideHint,
  hintHidden,
  ignoreBody,
  ignoreLabel,
  marksOf,
  orderQueue,
  parseDurationInput,
  placesBody,
  progressOf,
  questionOrder,
  readSkips,
  rememberSkip,
  seriesDeadlineBody,
  skipKey,
  unignoreBody,
  withMarks,
  type PassState,
  type StorageLike,
} from './completeness'

function memory(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  }
}

const entry = (over: Partial<CompletenessEntryDto> = {}): CompletenessEntryDto => ({
  key: 'TASK:a',
  entityType: 'TASK',
  id: 'a',
  seriesId: null,
  title: 'Auto waschen',
  missing: ['DURATION', 'DEADLINE', 'PLACE'],
  notNeeded: [],
  startsAt: null,
  latestEndAt: null,
  estimatedDurationMinutes: null,
  places: [],
  location: null,
  afterCompletion: null,
  deadlineLocked: false,
  createdAt: '2026-12-01T10:00:00Z',
  ...over,
})

describe('Wörter', () => {
  it('ignoriert je Frage mit eigenem Wort', () => {
    expect(ignoreLabel('TASK', 'DURATION')).toBe('Dauer egal')
    expect(ignoreLabel('TASK', 'DEADLINE')).toBe('Keine Frist')
    expect(ignoreLabel('TASK', 'PLACE')).toBe('Kein bestimmter Ort')
    expect(ignoreLabel('PROCUREMENT_ITEM', 'PLACE')).toBe('Kein bestimmter Ort')
    expect(ignoreLabel('EVENT', 'PLACE')).toBe('Kein Ort')
    expect(countLabel(1)).toBe('1 Eintrag unvollständig')
    expect(countLabel(7)).toBe('7 Einträge unvollständig')
  })
})

describe('Übersprungenes auf dem Gerät', () => {
  it('merkt sich Schlüssel mit Zeitpunkt und vergisst nach 30 Tagen', () => {
    const storage = memory()
    rememberSkip(storage, skipKey('TASK:a', 'PLACE'), 1_000)
    expect(readSkips(storage, 2_000)).toEqual({ 'TASK:a:PLACE': 1_000 })
    expect(readSkips(storage, 1_000 + SKIP_TTL_MS)).toEqual({})
  })

  it('übersteht kaputten Speicher', () => {
    const storage = memory()
    storage.setItem('completeness-skipped', '[1,2')
    expect(readSkips(storage)).toEqual({})
    expect(readSkips(null)).toEqual({})
  })

  it('stellt übersprungene Fragen eines Eintrags nach hinten', () => {
    const skips = { 'TASK:a:DURATION': 5 }
    expect(questionOrder(entry(), skips)).toEqual(['DEADLINE', 'PLACE', 'DURATION'])
  })

  it('stellt ganz übersprungene Einträge ans Ende, das älteste Überspringen zuerst', () => {
    const a = entry({ key: 'TASK:a' })
    const b = entry({ key: 'TASK:b', missing: ['PLACE'] })
    const c = entry({ key: 'TASK:c' })
    const d = entry({ key: 'TASK:d', missing: ['PLACE'] })
    const skips = {
      'TASK:a:*': 20,
      'TASK:b:PLACE': 10,
      // Nur eine von drei Fragen übersprungen: der Eintrag bleibt vorne.
      'TASK:c:DURATION': 30,
    }
    expect(orderQueue([a, b, c, d], skips).map((e) => e.key)).toEqual([
      'TASK:c',
      'TASK:d',
      'TASK:b',
      'TASK:a',
    ])
  })
})

describe('Ein Durchgang', () => {
  it('führt Eintrag für Eintrag, Frage für Frage, und zählt «n von m»', () => {
    const a = entry({ key: 'TASK:a', missing: ['DURATION', 'PLACE'] })
    const b = entry({ key: 'EVENT:b', entityType: 'EVENT', missing: ['PLACE'] })
    const pass: PassState = emptyPass()
    expect(currentStep([a, b], {}, pass)).toMatchObject({ entry: a, field: 'DURATION' })
    expect(progressOf([a, b], {}, pass)).toEqual({ position: 1, total: 2 })

    const afterFirst: PassState = { entries: new Set(), fields: new Set(['TASK:a:DURATION']) }
    expect(currentStep([a, b], {}, afterFirst)).toMatchObject({ entry: a, field: 'PLACE' })

    // «Eintrag überspringen»: der ganze Eintrag ist durch.
    const skippedA: PassState = { entries: new Set(['TASK:a']), fields: new Set() }
    expect(currentStep([a, b], {}, skippedA)).toMatchObject({ entry: b, field: 'PLACE' })
    expect(progressOf([a, b], {}, skippedA)).toEqual({ position: 2, total: 2 })

    const done: PassState = { entries: new Set(['TASK:a', 'EVENT:b']), fields: new Set() }
    expect(currentStep([a, b], {}, done)).toBeNull()
  })

  it('zählt einen beantworteten Eintrag, der aus der Liste verschwindet, weiter mit', () => {
    const b = entry({ key: 'TASK:b' })
    const pass: PassState = { entries: new Set(['TASK:a']), fields: new Set() }
    expect(progressOf([b], {}, pass)).toEqual({ position: 2, total: 2 })
  })
})

describe('Die Zeile auf «Aktuell»', () => {
  it('bleibt nach dem × bis morgen weg', () => {
    const storage = memory()
    expect(hintHidden(storage, '2026-12-15')).toBe(false)
    hideHint(storage, '2026-12-15')
    expect(hintHidden(storage, '2026-12-15')).toBe(true)
    expect(hintHidden(storage, '2026-12-16')).toBe(false)
  })
})

describe('Antworten', () => {
  it('Ignorieren ergänzt die Marken', () => {
    expect(ignoreBody({ notNeeded: ['DURATION'] }, 'PLACE')).toEqual({
      notNeeded: ['DURATION', 'PLACE'],
    })
    expect(ignoreBody({ notNeeded: ['PLACE'] }, 'PLACE')).toEqual({ notNeeded: ['PLACE'] })
  })

  it('zwei Ignorieren hintereinander am selben Eintrag behalten beide Marken', () => {
    // Die Warteschlange ist nach dem ersten Ignorieren noch nicht nachgeladen.
    const stale = { key: 'TASK:a', notNeeded: [] as CompletenessField[] }
    let local = new Map<string, readonly CompletenessField[]>()
    const first = ignoreBody(marksOf(stale, local), 'DURATION')
    local = withMarks(local, stale.key, first.notNeeded)
    const second = ignoreBody(marksOf(stale, local), 'DEADLINE')
    expect(second).toEqual({ notNeeded: ['DURATION', 'DEADLINE'] })
    local = withMarks(local, stale.key, second.notNeeded)
    // «Rückgängig» für die Dauer nimmt nur diese Marke heraus.
    expect(unignoreBody(marksOf(stale, local), 'DURATION')).toEqual({ notNeeded: ['DEADLINE'] })
    // Ohne eigenen Stand gilt der der Warteschlange.
    expect(marksOf({ key: 'TASK:b', notNeeded: ['PLACE'] }, local)).toEqual({
      notNeeded: ['PLACE'],
    })
  })

  it('das Ende: «Alles vollständig» nur ohne Übersprungenes', () => {
    expect(finishedText(3, 0).title).toBe('Alles vollständig')
    expect(finishedText(0, 0).detail).toBe('Kein Eintrag braucht gerade etwas.')
    expect(finishedText(5, 1)).toEqual({
      title: 'Für diesmal durch',
      detail: '1 Eintrag übersprungen.',
    })
    expect(finishedText(5, 2).detail).toBe('2 Einträge übersprungen.')
  })

  it('Orte je Art', () => {
    expect(placesBody('TASK', ['x', 'y'])).toEqual({ placeIds: ['x', 'y'] })
    expect(placesBody('PROCUREMENT_ITEM', ['x', 'y'])).toEqual({
      shops: [{ shopId: 'x' }, { shopId: 'y' }],
    })
    expect(placesBody('EVENT', ['x'])).toEqual({ placeId: 'x' })
    expect(freeLocationBody('  bei Anna ')).toEqual({ location: 'bei Anna', placeId: null })
  })

  it('Serienfrist: in den Prototyp, das Vorkommen ohne Frist bekommt sie mit', () => {
    const series = entry({
      seriesId: 's',
      afterCompletion: { count: 1, unit: 'WEEK' },
      startsAt: '2026-12-14T23:00:00Z',
    })
    const body = seriesDeadlineBody(series, 3)
    expect(body.afterCompletion).toEqual({
      offset: { count: 1, unit: 'WEEK' },
      dueOffsetDays: 3,
    })
    // Beginn 15.12. (Ortszeit) + 3 Tage = 18.12.
    expect(body.latestEndAt).toBe(new Date('2026-12-18T12:00:00').toISOString())
    expect(
      seriesDeadlineBody({ ...series, latestEndAt: '2026-12-20T23:00:00Z' }, 3),
    ).not.toHaveProperty('latestEndAt')
    expect(seriesDeadlineBody({ ...series, deadlineLocked: true }, 3)).not.toHaveProperty(
      'latestEndAt',
    )
  })

  it('liest «Andere …» als Minuten', () => {
    expect(parseDurationInput('45')).toBe(45)
    expect(parseDurationInput('1.5 h')).toBe(90)
    expect(parseDurationInput('1,5h')).toBe(90)
    expect(parseDurationInput('1:30')).toBe(90)
    expect(parseDurationInput('90 min')).toBe(90)
    expect(parseDurationInput('2 Stunden')).toBe(120)
    expect(parseDurationInput('')).toBeNull()
    expect(parseDurationInput('bald')).toBeNull()
    expect(parseDurationInput('0')).toBeNull()
  })
})

describe('Antwort sagen (Paket V2)', () => {
  const task = (seriesId: string | null = null) => ({ entityType: 'TASK' as const, seriesId })

  it('gibt es nicht bei Terminserien und nicht bei der Frist einer Serienaufgabe', () => {
    expect(voiceAnswerOffered(task(), 'DEADLINE')).toBe(true)
    expect(voiceAnswerOffered(task('s1'), 'DURATION')).toBe(true)
    expect(voiceAnswerOffered(task('s1'), 'DEADLINE')).toBe(false)
    expect(voiceAnswerOffered({ entityType: 'EVENT', seriesId: 's2' }, 'PLACE')).toBe(false)
    expect(voiceAnswerOffered({ entityType: 'EVENT', seriesId: null }, 'PLACE')).toBe(true)
    expect(dictationKindOf('PROCUREMENT_ITEM')).toBe('ITEM')
  })

  it('erledigt nur Angaben, die die Änderung berührt und danach gesetzt sind', () => {
    const after = {
      kind: 'TASK' as const,
      title: 'Auto waschen',
      fromDate: null,
      dueDate: '2026-12-18',
      estimatedMinutes: 30,
      statusCategory: 'OPEN' as const,
      places: [{ shopId: 's', name: 'Waschstrasse Hinwil' }],
      errand: false,
      openSteps: [],
      parent: null,
    }
    expect(
      answeredFields(task(), { after, touched: ['estimatedMinutes', 'dates', 'places'] }),
    ).toEqual(['DURATION', 'DEADLINE', 'PLACE'])
    // Die Frist einer Serie steht im Prototyp, nicht am Vorkommen.
    expect(answeredFields(task('s1'), { after, touched: ['dates'] })).toEqual([])
    // Ort entfernt: danach keiner mehr, also nicht erledigt.
    expect(
      answeredFields(task(), { after: { ...after, places: [] }, touched: ['places'] }),
    ).toEqual([])
    expect(answeredFields(task(), { after: null, touched: ['title'] })).toEqual([])
    expect(fieldList(['DURATION', 'PLACE'])).toBe('Dauer, Ort')
  })

  it('Termin und Besorgung: der Ort', () => {
    expect(
      answeredFields(
        { seriesId: null },
        {
          after: {
            kind: 'EVENT',
            title: 'Physio',
            allDay: false,
            date: '2026-12-03',
            endDate: null,
            startTime: '14:00',
            endTime: '15:00',
            location: 'Praxis',
            placeId: null,
            status: 'PLANNED',
            seriesId: null,
            deliveryWindow: false,
          },
          touched: ['location'],
        },
      ),
    ).toEqual(['PLACE'])
    expect(
      answeredFields(
        { seriesId: null },
        {
          after: {
            kind: 'ITEM',
            title: 'Milch',
            quantity: null,
            neededBy: null,
            shops: [{ shopId: 'c', name: 'Coop' }],
            acquired: false,
          },
          touched: ['shops'],
        },
      ),
    ).toEqual(['PLACE'])
  })

  it('Meldungen: ohne Empfang, Eintrag weg, Tageslimit', () => {
    expect(voiceAnswerError(null)).toBe('Kein Empfang. Später nochmals versuchen.')
    expect(voiceAnswerError('TARGET_GONE')).toBe('Den Eintrag gibt es nicht mehr.')
    expect(voiceAnswerError('DICTATION_DAILY_LIMIT')).toContain('Tageslimit fürs Aufteilen')
    expect(voiceAnswerError('DICTATION_DISABLED')).toBe('Das Aufteilen ist nicht eingerichtet.')
    expect(voiceAnswerError('DICTATION_BUSY')).toContain('Ein Text wird gerade aufgeteilt')
  })

  it('dieselbe parseId nur, solange der Aufruf noch laufen kann', () => {
    // Netz weg oder Proxy-Zeitüberschreitung ohne Code: Ergebnis evtl. schon gerechnet.
    expect(keepsParseId(null, null)).toBe(true)
    expect(keepsParseId(504, null)).toBe(true)
    expect(keepsParseId(409, 'DICTATION_BUSY')).toBe(true)
    // Vom Server gespeicherte Fehler kämen für dieselbe parseId immer wieder.
    expect(keepsParseId(503, 'DICTATION_UNAVAILABLE')).toBe(false)
    expect(keepsParseId(504, 'DICTATION_TIMEOUT')).toBe(false)
    expect(keepsParseId(404, 'TARGET_GONE')).toBe(false)
    expect(keepsParseId(400, null)).toBe(false)
  })

  it('das Beispiel im Antwortfeld passt zur Frage', () => {
    expect(voiceAnswerPlaceholder('TASK', 'DURATION')).toContain('halbe Stunde')
    expect(voiceAnswerPlaceholder('TASK', 'DEADLINE')).toContain('bis Freitag')
    expect(voiceAnswerPlaceholder('EVENT', 'PLACE')).toContain('bei Anna')
    expect(voiceAnswerPlaceholder('PROCUREMENT_ITEM', 'PLACE')).toContain('Coop')
  })
})
