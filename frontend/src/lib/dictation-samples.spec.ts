import {
  EMPTY_MODEL_ENTRY,
  answerCard,
  dictationSampleWireCardSchema,
  sampleCardOf,
  type DictationEventDraft,
  type DictationItemDraft,
  type DictationParseResponse,
} from '@planner/shared'
import { describe, expect, it } from 'vitest'
import { emptyRecord, parseRecord, type DictationRecord } from './dictation-drafts'
import { applyCommitResults, applyParseResponse, pruneSections } from './dictation-review'
import {
  answerSample,
  finishedSamples,
  resultLabel,
  sampleRows,
  sampleSummary,
} from './dictation-samples'

/** Aufbewahrte Diktate: vom Aufteilen bis zur Meldung am Ende des Durchgangs. */

const PARSE = '00000000-0000-4000-8000-0000000000aa'
const A = '00000000-0000-4000-8000-000000000001'
const B = '00000000-0000-4000-8000-000000000002'

const item = (title: string, over: Partial<DictationItemDraft> = {}): DictationItemDraft => ({
  kind: 'ITEM',
  title,
  fragment: '',
  flags: [],
  hints: [],
  duplicate: null,
  quantity: null,
  note: null,
  neededBy: null,
  shops: [],
  relist: false,
  ...over,
})

const response: DictationParseResponse = {
  parseId: PARSE,
  dictatedAt: '2026-12-02T08:15:00.000Z',
  today: '2026-12-02',
  truncated: false,
  discarded: 0,
  usedToday: 1,
  dailyLimit: 50,
  cards: [
    { entryId: A, draft: item('Milch'), modelEntry: { ...EMPTY_MODEL_ENTRY, title: 'Milch' } },
    { entryId: B, draft: item('Brot'), modelEntry: { ...EMPTY_MODEL_ENTRY, title: 'Brot' } },
  ],
}

function reviewed(): DictationRecord {
  const base = emptyRecord('w1')
  return applyParseResponse(
    {
      ...base,
      sections: [
        {
          sectionId: 's1',
          text: ' Milch und Brot ',
          parseId: PARSE,
          parseIdSent: true,
          dictatedAt: response.dictatedAt,
          state: 'PARSING',
          lastError: null,
        },
      ],
    },
    's1',
    response,
  )
}

const saved = (entryId: string) => ({
  entryId,
  status: 'CREATED' as const,
  kind: 'ITEM' as const,
  id: 'x',
  createdShopIds: [],
  noop: false,
  undoable: false,
  error: null,
})
const ALL = { flaggedOnly: false }

describe('Meldung am Ende des Durchgangs', () => {
  it('erst wenn der Text ganz aus der Prüfliste ist; mit dem übernommenen Stand', () => {
    const start = reviewed()
    // Milch → Vollmilch, übernommen; Brot bleibt offen.
    const edited: DictationRecord = {
      ...start,
      cards: start.cards.map((card) =>
        card.entryId === A ? { ...card, draft: item('Vollmilch') } : card,
      ),
    }
    const { record } = applyCommitResults(edited, [saved(A)])
    expect(finishedSamples(record, pruneSections(record), ALL)).toEqual([])

    const [sample, ...rest] = finishedSamples(record, null, ALL)
    expect(rest).toEqual([])
    expect(sample).toMatchObject({
      dictationId: start.dictationId,
      parseId: PARSE,
      text: 'Milch und Brot',
      dictatedAt: response.dictatedAt,
      flagged: false,
      note: null,
      answer: false,
    })
    const cards = sample!.cards.map((card) => sampleCardOf(card, new Map()))
    expect(cards.map((card) => card.result)).toEqual(['EDITED', 'DISCARDED'])
    expect(cards[0]!.changes).toEqual([{ field: 'title', before: 'Milch', after: 'Vollmilch' }])
  })

  it('alles übernommen: der Abschnitt fällt beim Aufräumen weg und wird gemeldet', () => {
    const { record } = applyCommitResults(reviewed(), [saved(A), saved(B)])
    const samples = finishedSamples(record, pruneSections(record), ALL)
    expect(samples[0]!.cards.every((card) => card.adopted !== null)).toBe(true)
  })

  it('ein gescheiterter Eintrag gilt nicht als übernommen', () => {
    const { record } = applyCommitResults(reviewed(), [
      { ...saved(A), status: 'FAILED', error: { code: 'X', message: 'x', path: null } },
    ])
    expect(finishedSamples(record, null, ALL)[0]!.cards[0]!.adopted).toBeNull()
  })

  it('Antwort auf «Übernehmen» verloren: nur ausdrücklich Gemeldetes', () => {
    const record: DictationRecord = { ...reviewed(), pendingCommit: [A] }
    expect(finishedSamples(record, null, ALL)).toEqual([])
    const flagged: DictationRecord = {
      ...record,
      sections: record.sections.map((s) => ({ ...s, flagged: { note: '  ' } })),
    }
    expect(finishedSamples(flagged, null, ALL)[0]).toMatchObject({ flagged: true, note: null })
  })

  it('als Duplikat weggelassen: vermerkt', () => {
    const start = reviewed()
    const record: DictationRecord = {
      ...start,
      cards: start.cards.map((card) =>
        card.entryId === B
          ? {
              ...card,
              draft: item('Brot', { duplicate: { source: 'IN_DICTATION', firstEntryId: A } }),
            }
          : card,
      ),
    }
    expect(finishedSamples(record, null, ALL)[0]!.cards.map((c) => c.duplicate)).toEqual([
      false,
      true,
    ])
  })

  it('Schalter aus: nur mit «Schlecht erkannt», samt Notiz', () => {
    const record = reviewed()
    expect(finishedSamples(record, null, { flaggedOnly: true })).toEqual([])
    const flagged: DictationRecord = {
      ...record,
      sections: record.sections.map((s) => ({ ...s, flagged: { note: 'Brot fehlte' } })),
    }
    expect(finishedSamples(flagged, null, { flaggedOnly: true })[0]).toMatchObject({
      flagged: true,
      note: 'Brot fehlte',
    })
  })

  it('übersteht das Speichern auf dem Gerät; Älteres ohne Vorschlag wird nicht gemeldet', () => {
    const record = reviewed()
    const loaded = parseRecord(JSON.parse(JSON.stringify(record)))!
    expect(finishedSamples(loaded, null, ALL)).toEqual(finishedSamples(record, null, ALL))

    const old = JSON.parse(JSON.stringify(record))
    delete old.sections[0].trace
    expect(finishedSamples(parseRecord(old)!, null, ALL)).toEqual([])
    // Ein kaputter Vorschlag kostet nie den Text.
    old.sections[0].trace = [{ quatsch: true }]
    expect(parseRecord(old)!.sections[0]).toMatchObject({ text: ' Milch und Brot ' })
  })
})

describe('Rückfragen', () => {
  /** «Morgen um halb drei Zahnarzt», ohne Ende; beantwortet mit «1 h». */
  const dentist: DictationEventDraft = {
    kind: 'EVENT',
    title: 'Zahnarzt',
    fragment: '',
    flags: [{ field: 'endTime', level: 'INVALID', code: 'END_MISSING', detail: null }],
    hints: [],
    duplicate: null,
    description: null,
    allDay: false,
    date: '2026-12-03',
    endDate: null,
    startTime: '14:30',
    endTime: null,
    location: null,
    placeId: null,
    busy: true,
    tagIds: [],
  }
  const ctx = {
    now: new Date('2026-12-02T10:00:00.000Z'),
    shops: [],
    tags: [],
    kindDay: '2026-12-02',
  }
  function asked(): DictationRecord {
    const start = reviewed()
    const parsed = { entryId: A, draft: dentist, modelEntry: response.cards[0]!.modelEntry }
    return applyParseResponse(
      { ...start, cards: [], sections: start.sections.map((s) => ({ ...s, state: 'PARSING' })) },
      's1',
      { ...response, cards: [parsed] },
    )
  }
  const adopt = (record: DictationRecord) =>
    finishedSamples(applyCommitResults(record, [saved(A)]).record, null, ALL)[0]!.cards[0]!
  const answeredRecord = (): DictationRecord => {
    const record = asked()
    return { ...record, cards: record.cards.map((card) => answerCard(card, 'END', '60', ctx)) }
  }

  it('beantwortet ist nicht bearbeitet', () => {
    const wire = adopt(answeredRecord())
    expect(wire.answered).toContain('endTime')
    const card = sampleCardOf(wire, new Map())
    expect(card.result).toBe('KEPT')
    expect(resultLabel(card)).toBe('übernommen, Rückfrage beantwortet')
    expect(sampleRows(card, '2026-12-02').find((row) => row.field === 'endTime')).toMatchObject({
      proposed: '–',
      adopted: '15:30',
      answered: true,
    })
  })

  it('danach von Hand geändert ist bearbeitet', () => {
    const record = answeredRecord()
    const wire = adopt({
      ...record,
      cards: record.cards.map((card) => ({
        ...card,
        draft: { ...(card.draft as DictationEventDraft), endTime: '16:00' },
      })),
    })
    expect(wire.answered).not.toContain('endTime')
    const card = sampleCardOf(wire, new Map())
    expect(card.result).toBe('EDITED')
    expect(resultLabel(card)).toBe('bearbeitet übernommen')
  })

  it('ein Vermerk von vorher kennt keine Antworten', () => {
    const { answered: _none, ...old } = adopt(asked())
    void _none
    expect(dictationSampleWireCardSchema.parse(old).answered).toEqual([])
    const plain = { result: 'KEPT' as const, changes: [] }
    expect(resultLabel(plain)).toBe('unverändert übernommen')
  })
})

describe('Antwort sagen', () => {
  it('übernommen heisst unverändert, verworfen heisst nichts übernommen', () => {
    const base = { dictationId: A, text: 'x', response }
    expect(answerSample({ ...base, adopted: true })).toMatchObject({ answer: true, parseId: PARSE })
    expect(answerSample({ ...base, adopted: false })!.cards.every((c) => !c.adopted)).toBe(true)
    expect(
      answerSample({ ...base, response: { ...response, cards: [] }, adopted: false }),
    ).toBeNull()
  })
})

describe('Anzeige', () => {
  it('fasst zusammen', () => {
    expect(sampleSummary({ kept: 1, edited: 2, discarded: 1 })).toBe('2 bearbeitet, 1 verworfen')
    expect(sampleSummary({ kept: 3, edited: 0, discarded: 0 })).toBe('3 unverändert')
  })

  it('nennt die Reihenfolge ab dem zweiten Schritt', () => {
    const side = (stepAfter?: string[]) => ({
      kind: 'TASK' as const,
      values: { title: 'Wäsche', ...(stepAfter ? { stepAfter } : {}) },
    })
    const row = (proposed?: string[], adopted?: string[]) =>
      sampleRows({
        entryId: A,
        result: 'EDITED',
        duplicate: false,
        separate: [],
        changes: [],
        proposed: side(proposed),
        adopted: side(adopted),
      }).find(({ field }) => field === 'stepAfter')
    expect(row(['', '0', '', '90'], undefined)).toMatchObject({
      label: 'Reihenfolge',
      proposed: 'nach vorherigem, lose, nach vorherigem · Wartezeit 1 h 30 min',
      adopted: '–',
    })
    expect(row()).toBeUndefined()
  })

  it('stellt Vorschlag und Übernommenes gegenüber, ohne leere Felder', () => {
    const rows = sampleRows(
      {
        entryId: A,
        result: 'EDITED',
        duplicate: false,
        separate: [],
        changes: [{ field: 'neededBy', before: null, after: '2026-12-04' }],
        proposed: { kind: 'ITEM', values: { title: 'Milch', neededBy: null, note: null } },
        adopted: { kind: 'ITEM', values: { title: 'Milch', neededBy: '2026-12-04', note: null } },
      },
      '2026-12-02',
    )
    expect(rows).toEqual([
      {
        field: 'kind',
        label: 'Art',
        proposed: 'Besorgung',
        adopted: 'Besorgung',
        changed: false,
        answered: false,
      },
      {
        field: 'title',
        label: 'Titel',
        proposed: 'Milch',
        adopted: 'Milch',
        changed: false,
        answered: false,
      },
      {
        field: 'neededBy',
        label: 'Benötigt bis',
        proposed: '–',
        adopted: 'Fr 04.12.',
        changed: true,
        answered: false,
      },
    ])
  })
})
