import {
  EMPTY_CHANGE_VALUES,
  EMPTY_MODEL_ENTRY,
  sampleCardOf,
  type DictationModelEntry,
  type DictationSampleDraft,
} from '@planner/shared'
import { describe, expect, it } from 'vitest'
import { evalCaseOf } from './dictation-sample-export'

/** Aufbewahrte Diktate → Fälle der Messreihe. «Heute» ist Mi 02.12.2026. */

const PLACES = { shops: ['Coop'], onlineShops: [], tags: [] }
const FRIDAY = { value: '2026-12-04', basis: 'WEEKDAY' as const, weekday: 5, offset: 0 }

const task: DictationSampleDraft = {
  kind: 'TASK',
  title: 'Offerte prüfen',
  description: null,
  fromDate: null,
  dueDate: '2026-12-04',
  estimatedMinutes: null,
  places: [],
  steps: [],
  stepAfter: [],
}
const item: DictationSampleDraft = {
  kind: 'ITEM',
  title: 'Milch',
  quantity: '2 Liter',
  note: null,
  neededBy: null,
  shops: [{ kind: 'NEW', newShop: 'Coop' }],
}
const { placeId: _placeId, ...changes } = EMPTY_CHANGE_VALUES
void _placeId
const taskEntry = { ...EMPTY_MODEL_ENTRY, kind: 'TASK' as const, dueDate: FRIDAY }

function build(
  cards: Array<{
    model: DictationModelEntry
    proposed: DictationSampleDraft
    adopted: DictationSampleDraft | null
    duplicate?: boolean
    separate?: DictationSampleDraft[]
    answered?: string[]
  }>,
) {
  return evalCaseOf(
    {
      id: 'abcdef12-0000-4000-8000-000000000000',
      text: 'Text',
      note: null,
      referenceAt: new Date('2026-12-02T08:15:00Z'),
      modelOutput: cards.map((card) => card.model),
      outcome: cards.map(({ proposed, adopted, duplicate, separate, answered }, index) =>
        sampleCardOf(
          {
            entryId: `${index}`,
            modelEntry: {},
            proposed,
            adopted,
            duplicate: duplicate ?? false,
            separate: separate ?? [],
            answered: answered ?? [],
          },
          new Map(),
        ),
      ),
    },
    PLACES,
  )
}

describe('evalCaseOf', () => {
  it('Unteraufgaben: bestätigt, entfernt und «als eigene Aufgaben»', () => {
    const steps = ['Schrauben (online)', 'Regal bauen']
    const model = { ...EMPTY_MODEL_ENTRY, kind: 'TASK' as const, title: 'Keller', steps }
    const keller: DictationSampleDraft = { ...task, title: 'Keller', dueDate: null, steps }
    const own: DictationSampleDraft = { ...task, title: 'Regal bauen', dueDate: null }

    const kept = build([{ model, proposed: keller, adopted: keller }])
    expect(kept.expected.entries).toEqual([
      { kind: 'TASK', titleAny: ['Keller'], fields: { steps } },
    ])
    const apart = build([
      { model, proposed: keller, adopted: { ...keller, steps: [] }, separate: [own] },
    ])
    expect(apart.expected.countExact).toBe(true)
    expect(apart.expected.entries).toEqual([
      { kind: 'TASK', titleAny: ['Keller'], fields: {}, mustNotHave: ['steps'] },
      { kind: 'TASK', titleAny: ['Regal bauen'], fields: {} },
    ])
  })

  describe('Reihenfolge und Wartezeiten', () => {
    const steps = ['Füllen', 'Trocknen', 'Falten']
    const model = {
      ...EMPTY_MODEL_ENTRY,
      kind: 'TASK' as const,
      title: 'Wäsche',
      steps,
      stepsInOrder: true,
      stepWaits: [90, 120, 0],
    }
    const said: DictationSampleDraft = {
      ...task,
      title: 'Wäsche',
      dueDate: null,
      steps,
      stepAfter: [null, 90, 120],
    }
    const loose: DictationSampleDraft = { ...said, stepAfter: [] }
    const adopt = (
      proposed: DictationSampleDraft,
      adopted: DictationSampleDraft,
      entry = model,
    ) => {
      const result = build([{ model: entry, proposed, adopted }])
      return { ...result.expected.entries[0], checkByHand: result.checkByHand }
    }
    it('unverändert: die Angaben der KI, soweit sie etwas sagen', () => {
      expect(adopt(said, said)).toMatchObject({
        fields: { steps, stepsInOrder: true, stepWaits: [90, 120, 0] },
        checkByHand: undefined,
      })
      const plain = { ...model, stepsInOrder: false, stepWaits: [] }
      expect(adopt(loose, loose, plain).fields).toEqual({ steps })
    })
    it('korrigiert: eine Kette, lauter lose, Wartezeiten ohne Reihenfolge', () => {
      expect(adopt(said, { ...said, stepAfter: [null, 60, 0] })).toMatchObject({
        fields: { stepsInOrder: true, stepWaits: [60, 0, 0] },
      })
      expect(adopt(said, loose)).toMatchObject({
        fields: { steps },
        mustNotHave: ['stepsInOrder', 'stepWaits'],
      })
      expect(adopt(said, { ...said, stepAfter: [null, null, 45] })).toMatchObject({
        fields: { stepsInOrder: false, stepWaits: [0, 45, 0] },
        checkByHand: undefined,
      })
    })
    it('eine andere Mischung und ganz Ergänztes prüft man von Hand', () => {
      const mixed = adopt(said, { ...said, stepAfter: [null, null, 0] })
      expect(mixed).toMatchObject({ fields: { steps }, checkByHand: ['Wäsche: stepsInOrder'] })
      expect(mixed.fields).not.toHaveProperty('stepsInOrder')
      const plain = { ...model, stepsInOrder: false, stepWaits: [] }
      expect(adopt(loose, said, plain)).toMatchObject({
        fields: { stepsInOrder: true },
        checkByHand: ['Wäsche: stepsInOrder'],
      })
    })
  })

  it('Von der KI neu genannt, daraus wurde eine Änderung: Erwartet wird die Änderung', () => {
    const steps = ['Reiseapotheke']
    const model = { ...EMPTY_MODEL_ENTRY, kind: 'TASK' as const, title: 'Ferien', steps }
    const asTask: DictationSampleDraft = { ...task, title: 'Ferien', dueDate: null, steps }
    const asChange: DictationSampleDraft = {
      kind: 'CHANGE',
      title: 'Ferien',
      op: 'UPDATE',
      target: { entityKind: 'TASK', entityId: 't1', label: 'Aufgabe Ferien' },
      changes: { ...changes, steps },
    }
    const expected = {
      kind: 'CHANGE',
      titleAny: ['Ferien'],
      fields: { changeOp: 'UPDATE', targetKind: 'TASK', steps },
    }
    // Auffangnetz beim Aufteilen bzw. «Zu ‹Ferien› hinzufügen».
    for (const proposed of [asChange, asTask]) {
      expect(build([{ model, proposed, adopted: asChange }]).expected.entries).toEqual([expected])
    }
    // «Stattdessen neu»: Die KI hatte recht.
    const kept = build([{ model, proposed: asChange, adopted: asTask }])
    expect(kept.expected.entries).toEqual([
      { kind: 'TASK', titleAny: ['Ferien'], fields: { steps } },
    ])
    expect(kept.checkByHand).toBeUndefined()
    // Von Hand Ergänztes hat die KI nicht verpasst: von Hand prüfen, wie ohne Umwandlung.
    const more = build([
      { model, proposed: asChange, adopted: { ...asTask, dueDate: '2026-12-10', steps: [] } },
    ])
    expect(more.checkByHand).toEqual(['Ferien: dueDate'])
    expect(more.expected.entries[0]).toMatchObject({ mustNotHave: ['steps'] })
  })

  it('Bestätigtes behält die Angaben der KI; der Fall trägt seinen eigenen Bezugstag', () => {
    const result = build([
      { model: taskEntry, proposed: task, adopted: task },
      {
        model: { ...EMPTY_MODEL_ENTRY, kind: 'PURCHASE', quantity: '2 Liter', places: ['Coop'] },
        proposed: item,
        adopted: item,
      },
    ])
    expect(result).toEqual({
      id: 'local-abcdef12',
      title: 'Eigenes Diktat vom 02.12.2026',
      text: 'Text',
      focus: [],
      context: {
        dictatedAt: '2026-12-02T08:15:00.000Z',
        timezone: 'Europe/Zurich',
        today: '2026-12-02',
        todayWeekday: 'WE',
        ...PLACES,
      },
      expected: {
        countExact: true,
        entries: [
          {
            kind: 'TASK',
            titleAny: ['Offerte prüfen'],
            fields: { dueDate: { value: '2026-12-04', basis: 'WEEKDAY', weekday: 'FR' } },
          },
          {
            kind: 'PURCHASE',
            titleAny: ['Milch'],
            fields: { quantity: 2, unit: 'Liter', places: ['Coop'] },
          },
        ],
      },
    })
  })

  it('Korrigiertes: neuer Wert mit beliebiger Grundlage; Entferntes darf nicht kommen', () => {
    const [moved] = build([
      { model: taskEntry, proposed: task, adopted: { ...task, dueDate: '2026-12-11' } },
    ]).expected.entries
    expect(moved!.fields.dueDate).toMatchObject({ value: '2026-12-11', basis: 'OTHER' })
    const [cleared] = build([
      { model: taskEntry, proposed: task, adopted: { ...task, dueDate: null } },
    ]).expected.entries
    expect(cleared).toMatchObject({ fields: {}, mustNotHave: ['dueDate'] })
  })

  describe('von der Person ergänzt', () => {
    const event: DictationSampleDraft = {
      kind: 'EVENT',
      title: 'Zahnarzt',
      allDay: false,
      date: '2026-12-03',
      endDate: null,
      startTime: '09:00',
      endTime: null,
      location: null,
      description: null,
      busy: true,
    }
    const model = {
      ...EMPTY_MODEL_ENTRY,
      kind: 'EVENT' as const,
      title: 'Zahnarzt',
      date: { value: '2026-12-03', basis: 'TODAY_OFFSET' as const, weekday: 0, offset: 1 },
      startTime: { value: '09:00', basis: 'BARE' as const },
    }

    it('ein nie gesagtes Terminende wird nicht erwartet', () => {
      const result = build([{ model, proposed: event, adopted: { ...event, endTime: '10:00' } }])
      expect(Object.keys(result.expected.entries[0]!.fields).sort()).toEqual(['date', 'startTime'])
      expect(result.expected.entries[0]!.mustNotHave).toBeUndefined()
      expect(result.checkByHand).toBeUndefined()
    })

    it('ein gesagtes und korrigiertes Ende schon', () => {
      const result = build([
        {
          model: { ...model, endTime: { value: '10:00', basis: 'EXACT' } },
          proposed: { ...event, endTime: '10:00' },
          adopted: { ...event, endTime: '10:30' },
        },
      ])
      expect(result.expected.entries[0]!.fields.endTime).toMatchObject({ value: '10:30' })
      expect(result.checkByHand).toBeUndefined()
    })

    it('anderes Ergänzte wird erwartet, aber zum Prüfen von Hand genannt', () => {
      const result = build([{ model, proposed: event, adopted: { ...event, location: 'Bern' } }])
      expect(result.expected.entries[0]!.fields.location).toEqual({ contains: ['Bern'] })
      expect(result.checkByHand).toEqual(['Zahnarzt: location'])
    })
  })

  describe('Antworten auf Rückfragen', () => {
    const event: DictationSampleDraft = {
      kind: 'EVENT',
      title: 'Znacht',
      allDay: false,
      date: '2026-12-11',
      endDate: null,
      startTime: '08:00',
      endTime: null,
      location: null,
      description: null,
      busy: true,
    }
    const model = {
      ...EMPTY_MODEL_ENTRY,
      kind: 'EVENT' as const,
      title: 'Znacht',
      date: { value: '2026-12-11', basis: 'NEXT_WEEKDAY' as const, weekday: 5, offset: 0 },
      startTime: { value: '08:00', basis: 'BARE' as const },
    }
    const said = {
      date: { value: '2026-12-11', basis: 'NEXT_WEEKDAY', weekday: 'FR' },
      startTime: { value: '08:00', basis: 'BARE' },
    }

    it('Tag, Zeit und Ende: erwartet wird, was die KI sagte', () => {
      const adopted = { ...event, date: '2026-12-04', startTime: '20:00', endTime: '22:00' }
      const answered = ['date', 'endDate', 'startTime', 'endTime']
      const result = build([{ model, proposed: event, adopted, answered }])
      expect(result.expected.entries).toEqual([
        { kind: 'EVENT', titleAny: ['Znacht'], fields: said },
      ])
      expect(result.checkByHand).toBeUndefined()
      // Ohne Kennzeichnung (ältere Probe) wie bisher: eine Korrektur.
      const [old] = build([{ model, proposed: event, adopted }]).expected.entries
      expect(old!.fields.startTime).toMatchObject({ value: '20:00', basis: 'EXACT' })
    })

    it('daneben von Hand Geändertes bleibt eine Korrektur', () => {
      const adopted = { ...event, title: 'Znacht mit Sandra', startTime: '20:00', location: 'Bern' }
      const result = build([{ model, proposed: event, adopted, answered: ['startTime'] }])
      expect(result.expected.entries[0]).toMatchObject({
        titleAny: ['Znacht mit Sandra'],
        fields: { startTime: said.startTime, location: { contains: ['Bern'] } },
      })
      expect(result.checkByHand).toEqual(['Znacht mit Sandra: location'])
    })

    it('Sendungsart: weder erwartet noch verboten, das Datum bleibt wie gesagt', () => {
      const shipment: DictationSampleDraft = {
        kind: 'SHIPMENT',
        title: 'Paket',
        shipmentType: null,
        merchant: null,
        pickupPlace: null,
        expectedOn: '2026-12-04',
        pickupUntil: null,
        sendBy: null,
        tracking: null,
        note: null,
        planTask: false,
      }
      const result = build([
        {
          model: { ...EMPTY_MODEL_ENTRY, kind: 'SHIPMENT', title: 'Paket', expectedOn: FRIDAY },
          proposed: shipment,
          adopted: {
            ...shipment,
            shipmentType: 'READY',
            expectedOn: null,
            pickupUntil: '2026-12-04',
            planTask: true,
          },
          answered: ['shipmentType', 'expectedOn', 'pickupUntil', 'planTask'],
        },
      ])
      expect(result.expected.entries).toEqual([
        {
          kind: 'SHIPMENT',
          titleAny: ['Paket'],
          fields: { expectedOn: { value: '2026-12-04', basis: 'WEEKDAY', weekday: 'FR' } },
        },
      ])
      expect(result.checkByHand).toBeUndefined()
    })

    it('Ort: erwartet wird das gehörte Wort', () => {
      const result = build([
        {
          model: { ...EMPTY_MODEL_ENTRY, kind: 'PURCHASE', title: 'Milch', places: ['Coo'] },
          proposed: {
            ...item,
            quantity: null,
            shops: [{ kind: 'AMBIGUOUS', query: 'Coo', shopIds: ['a', 'b'] }],
          },
          adopted: { ...item, quantity: null, shops: [{ kind: 'NEW', newShop: 'Coop City' }] },
          answered: ['shops'],
        },
      ])
      expect(result.expected.entries[0]!.fields).toEqual({ places: ['Coo'] })
    })

    it('Art: erwartet wie gewählt, aber von Hand zu prüfen', () => {
      const result = build([
        {
          model: { ...EMPTY_MODEL_ENTRY, title: 'Offerte prüfen' },
          proposed: { kind: 'UNTYPED', title: 'Offerte prüfen' },
          adopted: { ...task, dueDate: null },
          answered: ['kind'],
        },
      ])
      expect(result.expected.entries).toMatchObject([{ kind: 'TASK' }])
      expect(result.checkByHand).toEqual(['Offerte prüfen: kind'])
    })

    it('Art und danach mehr: Beantwortetes wird nie zum erwarteten KI-Wert', () => {
      const after = (
        entry: Partial<typeof EMPTY_MODEL_ENTRY>,
        adopted: DictationSampleDraft,
        answered: string[],
      ) => {
        const title = adopted.title
        const result = build([
          {
            model: { ...EMPTY_MODEL_ENTRY, title, ...entry },
            proposed: { kind: 'UNTYPED', title },
            adopted,
            answered: ['kind', ...answered],
          },
        ])
        return { ...result.expected.entries[0], checkByHand: result.checkByHand }
      }
      const time = after(
        { startTime: model.startTime },
        { ...event, startTime: '20:00', endTime: '21:00' },
        ['startTime', 'endTime', 'endDate'],
      )
      expect(time.fields).not.toHaveProperty('startTime')
      expect(time.fields).not.toHaveProperty('endTime')
      expect(time).not.toHaveProperty('mustNotHave')
      // Das nie gesagte Ende braucht keine Prüfung, die gehörte Zeit schon.
      expect(time.checkByHand).toEqual(['Znacht: startTime', 'Znacht: kind'])

      const parcel = after(
        {},
        {
          kind: 'SHIPMENT',
          title: 'Paket',
          shipmentType: 'RETURN',
          merchant: null,
          pickupPlace: null,
          expectedOn: null,
          pickupUntil: null,
          sendBy: null,
          tracking: null,
          note: null,
          planTask: false,
        },
        ['shipmentType'],
      )
      expect(parcel).toMatchObject({ fields: {}, checkByHand: ['Paket: kind'] })

      const milk = after(
        { places: ['Migros'] },
        { ...item, quantity: null, shops: [{ kind: 'NEW', newShop: 'Migros City' }] },
        ['shops'],
      )
      expect(milk).toMatchObject({ fields: {}, checkByHand: ['Milch: places', 'Milch: kind'] })
    })
  })

  it('ein damals neuer Online-Ort heisst jetzt wie im Kontext, ohne Zusatz', () => {
    const online: DictationSampleDraft = {
      ...item,
      quantity: null,
      shops: [
        { kind: 'NEW', newShop: 'coop', online: true },
        { kind: 'NEW', newShop: 'Brack', online: true },
      ],
    }
    const model = {
      ...EMPTY_MODEL_ENTRY,
      kind: 'PURCHASE' as const,
      places: ['coop (online)', 'Brack (online)'],
    }
    const [entry] = build([{ model, proposed: online, adopted: online }]).expected.entries
    expect(entry!.fields.places).toEqual(['coop', 'Brack (online)'])
  })

  it('andere Art: erwartet wird die übernommene', () => {
    const [entry] = build([{ model: taskEntry, proposed: task, adopted: item }]).expected.entries
    expect(entry).toMatchObject({ kind: 'PURCHASE', fields: { quantity: 2, places: ['Coop'] } })
  })

  it('Verworfenes fällt weg; ein weggelassenes Duplikat darf vorkommen', () => {
    const discarded = build([
      { model: taskEntry, proposed: task, adopted: task },
      { model: taskEntry, proposed: task, adopted: null },
    ])
    expect(discarded.expected.entries).toHaveLength(1)
    expect(discarded.expected.countExact).toBe(true)
    const duplicate = build([{ model: taskEntry, proposed: task, adopted: null, duplicate: true }])
    expect(duplicate.expected).toEqual({ countExact: false, maxEntries: 1, entries: [] })
  })
})
