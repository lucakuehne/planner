import { describe, expect, it } from 'vitest'
import type { DictationChangeDraft, DictationDraft } from '../contracts/dictation.js'
import {
  dictationSampleDraftSchema,
  dictationSampleRequestSchema,
  dictationSampleWireCardSchema,
  type DictationSampleWireCard,
} from '../contracts/dictation-samples.js'
import { SHOPS, context, modelEntry, said } from './__fixtures__/entwurf.js'
import { chooseTarget, editChangeValues, materializeShift } from './change.js'
import { draftFromModelEntry } from './draft-from-model.js'
import { applyDraftEdit, recheckDraft } from './recheck.js'
import { switchCardKind } from './convert.js'
import {
  EMPTY_MODEL_ENTRY,
  compactModelEntry,
  expandModelEntry,
  sampleCardOf,
  toAdoptedSampleDraft,
  toSampleDraft,
} from './samples.js'

/** Aufbewahrte Diktate: Vorschlag gegen Übernommenes. */

const names = new Map(SHOPS.map((shop) => [shop.id, shop.name]))
const ctx = context()
const edit = { today: ctx.today, shops: ctx.shops }

function card(
  proposed: DictationDraft,
  adopted: DictationDraft | null,
  duplicate = false,
  separate: DictationDraft[] = [],
  answered: string[] = [],
) {
  const wire: DictationSampleWireCard = {
    entryId: '00000000-0000-4000-8000-000000000001',
    modelEntry: {},
    proposed: toSampleDraft(proposed)!,
    adopted: adopted && toAdoptedSampleDraft(adopted, toSampleDraft(proposed)!),
    duplicate,
    separate: separate.map((draft) => toSampleDraft(draft)!),
    answered,
  }
  return sampleCardOf(wire, names)
}

const task = draftFromModelEntry(
  modelEntry({
    kind: 'TASK',
    title: 'Offerte prüfen',
    dueDate: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
  }),
  ctx,
) as Extract<DictationDraft, { kind: 'TASK' }>

const target = (entityId: string, title: string) => ({
  entityKind: 'TASK' as const,
  entityId,
  label: `Aufgabe ${title}`,
  score: 1,
  before: {
    kind: 'TASK' as const,
    title,
    fromDate: null,
    dueDate: null,
    estimatedMinutes: null,
    statusCategory: 'OPEN' as const,
    places: [],
    errand: false,
    openSteps: [],
    parent: null,
  },
})
const change = {
  ...(draftFromModelEntry(
    modelEntry({
      kind: 'CHANGE',
      changeOp: 'UPDATE',
      targetTitle: 'Offerte',
      dueDate: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
    }),
    ctx,
  ) as DictationChangeDraft),
  candidates: [target('a', 'Offerte Maler'), target('b', 'Offerte Dach')],
  targetState: 'FOUND' as const,
  targetId: 'a',
}

describe('Modelleintrag ohne Platzhalter', () => {
  it('ist umkehrbar und lässt Ungesagtes weg', () => {
    const entry = modelEntry({ kind: 'PURCHASE', title: 'Milch', places: ['Coop'] })
    const compact = compactModelEntry(entry)
    expect(Object.keys(compact)).not.toContain('dueDate')
    expect(expandModelEntry(compact)).toEqual(entry)
    expect(expandModelEntry({ kind: 'UNKNOWN' })).toEqual(EMPTY_MODEL_ENTRY)
  })

  it('lehnt Fremdes ab', () => {
    expect(expandModelEntry({ kind: 'TASK', geheim: 1 })).toBeNull()
    expect(expandModelEntry({ kind: 'QUATSCH' })).toBeNull()
  })
})

describe('Korrekturen', () => {
  it('unverändert, verworfen und Duplikat', () => {
    expect(card(task, task)).toMatchObject({ result: 'KEPT', changes: [] })
    expect(card(task, null)).toMatchObject({ result: 'DISCARDED', adopted: null, duplicate: false })
    expect(card(task, null, true).duplicate).toBe(true)
  })

  it('nennt Feld, Vorschlag und übernommenen Wert', () => {
    const edited = applyDraftEdit(task, { title: 'Offerte Maler', dueDate: null }, edit)
    const result = card(task, edited)
    expect(result.result).toBe('EDITED')
    expect(result.changes).toEqual([
      { field: 'title', before: 'Offerte prüfen', after: 'Offerte Maler' },
      { field: 'dueDate', before: task.dueDate, after: null },
    ])
  })

  it('eine andere Art zählt als Korrektur, ohne die Felder der neuen Art aufzuzählen', () => {
    const switched = switchCardKind(
      { draft: task, modelEntry: modelEntry({ kind: 'TASK' }), previousDrafts: {} },
      'ITEM',
      { ...edit, tags: [] },
    )
    const result = card(task, switched.draft)
    expect(result.changes[0]).toEqual({ field: 'kind', before: 'TASK', after: 'ITEM' })
    expect(result.changes.map((c) => c.field)).not.toContain('neededBy')
  })

  it('was die App selbst nachführt, ist keine Korrektur (neuer Ort besteht jetzt)', () => {
    const item = draftFromModelEntry(
      modelEntry({ kind: 'PURCHASE', title: 'Futter', places: ['Landi (online)'] }),
      ctx,
    )
    const shops = [...SHOPS, { id: 'landi', name: 'LANDI' }]
    const rechecked = recheckDraft(item, {
      today: ctx.today,
      shops,
      tagIds: [],
      duplicateCheck: { duplicate: null, relist: true },
    })
    expect(rechecked).toMatchObject({ shops: [{ kind: 'MATCH', shopId: 'landi' }], relist: true })
    names.set('landi', 'LANDI')
    expect(card(item, rechecked).result).toBe('KEPT')
  })
})

describe('Beantwortete Rückfragen', () => {
  const moved = applyDraftEdit(task, { dueDate: '2026-12-11' }, edit)
  const change = { field: 'dueDate', before: '2026-12-04', after: '2026-12-11' }

  it('sind keine Korrektur, stehen aber dabei', () => {
    expect(card(task, moved, false, [], ['dueDate'])).toMatchObject({
      result: 'KEPT',
      changes: [{ ...change, answered: true }],
    })
    // Von einem älteren Gerät: zählt wie bisher.
    expect(card(task, moved)).toMatchObject({ result: 'EDITED', changes: [change] })
    expect(card(task, moved).changes[0]).not.toHaveProperty('answered')
  })

  it('beantwortet und von Hand geändert: bearbeitet', () => {
    const both = applyDraftEdit(moved, { title: 'Offerte Maler' }, edit)
    const result = card(task, both, false, [], ['dueDate', 'fromDate'])
    expect(result.result).toBe('EDITED')
    expect(result.changes).toEqual([
      { field: 'title', before: 'Offerte prüfen', after: 'Offerte Maler' },
      { ...change, answered: true },
    ])
    expect(card(task, moved, false, [task], ['dueDate']).result).toBe('EDITED')
    expect(card(task, null, false, [], ['dueDate'])).toMatchObject({
      result: 'DISCARDED',
      changes: [],
    })
  })

  it('bei anderer Art stehen die beantworteten Felder der neuen Art dabei', () => {
    const entry = modelEntry({ kind: 'UNKNOWN', title: 'Offerte prüfen' })
    const untyped = draftFromModelEntry(entry, ctx)
    const adopted = applyDraftEdit(task, { dueDate: '2026-12-11' }, edit)
    const result = card(untyped, adopted, false, [], ['kind', 'dueDate', 'fromDate'])
    expect(result.result).toBe('KEPT')
    expect(result.changes).toEqual([
      { field: 'kind', before: 'UNTYPED', after: 'TASK', answered: true },
      { field: 'dueDate', before: null, after: '2026-12-11', answered: true },
    ])
  })

  it('fehlt oder ist kaputt: die Probe kommt trotzdem an', () => {
    const wire = { entryId: '00000000-0000-4000-8000-000000000001', modelEntry: {} }
    const sent = { ...wire, proposed: toSampleDraft(task), adopted: null }
    expect(dictationSampleWireCardSchema.parse(sent).answered).toEqual([])
    expect(dictationSampleWireCardSchema.parse({ ...sent, answered: 7 }).answered).toEqual([])
  })
})

describe('Änderungs- und Löschkarten', () => {
  it('unverändert: «vorher» des Eintrags darf sich ändern', () => {
    const fresh = {
      ...change,
      candidates: [{ ...target('a', 'Offerte Maler'), label: 'Aufgabe Offerte Maler, Fr' }],
    }
    expect(card(change, fresh).result).toBe('KEPT')
  })

  it('anderer Eintrag, andere Operation, anderer Wert', () => {
    const other = chooseTarget(change, 'b', edit)
    const edited: DictationChangeDraft = {
      ...other,
      op: 'DELETE',
      changes: editChangeValues(other, { dueDate: '2026-12-24' }),
    }
    expect(card(change, edited).changes).toEqual([
      { field: 'op', before: 'UPDATE', after: 'DELETE' },
      { field: 'target', before: 'Aufgabe Offerte Maler', after: 'Aufgabe Offerte Dach' },
      { field: 'dueDate', before: change.changes.dueDate, after: '2026-12-24' },
    ])
  })

  describe('«eine Stunde später»: die Umrechnung der App ist keine Korrektur', () => {
    const physio = {
      kind: 'EVENT' as const,
      title: 'Physio',
      allDay: false,
      date: '2026-12-08',
      endDate: null,
      startTime: '09:00',
      endTime: '10:00',
      location: null,
      busy: true,
      seriesId: null,
      sourceHint: null,
    }
    const base = draftFromModelEntry(
      modelEntry({
        kind: 'CHANGE',
        changeOp: 'UPDATE',
        targetTitle: 'Physio',
        shiftMinutes: 60,
      }),
      ctx,
    ) as DictationChangeDraft
    const candidate = (entityId: string, startTime: string, endTime: string) => ({
      entityKind: 'EVENT' as const,
      entityId,
      label: 'Termin Physio',
      score: 1,
      before: { ...physio, startTime, endTime } as never,
    })
    const shift: DictationChangeDraft = {
      ...base,
      candidates: [candidate('a', '09:00', '10:00'), candidate('b', '14:00', '15:00')],
      targetState: 'FOUND',
      targetId: 'a',
    }
    const edited = (
      draft: DictationChangeDraft,
      patch: Parameters<typeof editChangeValues>[1],
    ) => ({
      ...draft,
      changes: editChangeValues(draft, patch),
    })

    it('nur der ergänzte Ort zählt', () => {
      const adopted = edited(shift, { location: 'Bern' })
      expect(adopted.changes).toMatchObject({ startTime: '10:00', shiftMinutes: null })
      expect(card(shift, adopted).changes).toEqual([
        { field: 'location', before: null, after: 'Bern' },
      ])
    })

    it('eine wirklich geänderte Zeit bleibt eine Korrektur, der Rest nicht', () => {
      const adopted = edited(shift, { endTime: '11:30' })
      expect(card(shift, adopted).changes).toEqual([
        { field: 'endTime', before: null, after: '11:30' },
        { field: 'shiftMinutes', before: 60, after: null },
      ])
    })

    it('auch wenn zuerst bearbeitet und dann ein anderer Eintrag gewählt wurde', () => {
      const adopted = { ...edited(shift, { location: 'Bern' }), targetId: 'b' }
      expect(adopted.changes.startTime).toBe(
        materializeShift(shift.candidates[0]!.before, shift.changes).startTime,
      )
      expect(card(shift, adopted).changes.map((c) => c.field)).toEqual(['target', 'location'])
    })
  })

  it('Löschkarte: übernommen bzw. nicht übernommen', () => {
    const remove: DictationChangeDraft = { ...change, op: 'DELETE' }
    expect(card(remove, remove).result).toBe('KEPT')
    expect(card(remove, null).result).toBe('DISCARDED')
  })
})

describe('Vertrag', () => {
  it('jede Karte passt in den Vertrag; alte Hinweiskarten fallen weg', () => {
    for (const draft of [task, change]) {
      expect(dictationSampleDraftSchema.safeParse(toSampleDraft(draft)).success).toBe(true)
    }
    expect(toSampleDraft({ kind: 'CHANGE_NOTICE', title: '', fragment: '' })).toBeNull()
  })

  it('30 volle Karten samt langem Text bleiben unter der Grenze von 100 kB', () => {
    const entry = modelEntry({
      kind: 'CHANGE',
      changeOp: 'UPDATE',
      targetTitle: 'Offerte vom Maler für das Treppenhaus',
      fragment: 'ü'.repeat(60),
      dueDate: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
    })
    const draft = toSampleDraft(change)!
    const request = dictationSampleRequestSchema.parse({
      dictationId: '00000000-0000-4000-8000-000000000001',
      parseId: '00000000-0000-4000-8000-000000000002',
      text: 'ü'.repeat(4000),
      dictatedAt: '2026-12-02T08:15:00.000Z',
      cards: Array.from({ length: 30 }, () => ({
        entryId: '00000000-0000-4000-8000-000000000003',
        modelEntry: compactModelEntry(entry),
        proposed: draft,
        adopted: draft,
      })),
    })
    expect(new TextEncoder().encode(JSON.stringify(request)).length).toBeLessThan(100_000)
  })
})
