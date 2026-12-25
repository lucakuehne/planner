import { describe, expect, it } from 'vitest'
import {
  dictationTaskDraftSchema,
  type DictationChangeDraft,
  type DictationDraft,
  type DictationTaskDraft,
} from '../contracts/dictation.js'
import { HEUTE, SHOPS, TAGS, context, modelEntry } from './__fixtures__/entwurf.js'
import { convertDraft, switchCardKind } from './convert.js'
import { buildParsedCards, draftFromModelEntry } from './draft-from-model.js'
import { dictationModelEntrySchema, type DictationModelEntry } from './model-entry.js'
import { applyDraftEdit, applyTemplateCheck } from './recheck.js'
import { draftToCreateRequest } from './requests.js'
import { compactModelEntry, sampleCardOf, toSampleDraft } from './samples.js'
import {
  appendLine,
  carryOrder,
  cleanStepLines,
  moveLine,
  orderFromModel,
  removeLine,
  saysSomething,
  stepFieldsOf,
  stepLinesOf,
  type StepLine,
} from './steps.js'
import type { TargetCandidateInput } from './targets.js'

/** Reihenfolge und Wartezeiten der diktierten Schritte (P4). «Heute» ist Mi 02.12.2026. */

const lines = (...parts: Array<[string, number | null]>): StepLine[] =>
  parts.map(([title, after]) => ({ title, after }))
const order = (steps: string[], stepsInOrder: boolean, stepWaits: number[], looseFrom?: number) =>
  orderFromModel({ steps, stepsInOrder, stepWaits }, looseFrom)
const after = (list: readonly StepLine[]) => list.map((line) => line.after)

const waesche = modelEntry({
  kind: 'TASK',
  title: 'Wäsche waschen',
  steps: ['Maschine füllen', 'In den Trockner', 'Zusammenlegen'],
  stepsInOrder: true,
  stepWaits: [90, 120, 0],
})
const taskOf = (draft: DictationDraft) => draft as DictationTaskDraft
const build = (entry: DictationModelEntry, over = {}) =>
  taskOf(draftFromModelEntry(entry, context(over)))
const hints = (draft: DictationDraft) =>
  draft.kind === 'CHANGE_NOTICE' ? [] : draft.hints.map((h) => [h.code, h.detail])
const edit = { today: HEUTE, shops: SHOPS }

describe('orderFromModel', () => {
  it('die Wartezeit nach Schritt i steht vor Schritt i + 1', () => {
    expect(after(order(['a', 'b', 'c'], true, [90, 120, 0]).lines)).toEqual([null, 90, 120])
    expect(after(order(['a', 'b', 'c'], true, []).lines)).toEqual([null, 0, 0])
    expect(after(order(['a', 'b', 'c'], true, [30]).lines)).toEqual([null, 30, 0])
  })
  it('eine Wartezeit ohne Reihenfolge ordnet nur den Schritt nach ihr', () => {
    expect(after(order(['a', 'b', 'c'], false, [0, 60]).lines)).toEqual([null, null, 60])
  })
  it('nach dem letzten, überzählig oder negativ: entfällt und wird genannt; Nullen nicht', () => {
    expect(order(['a', 'b'], true, [0, 45])).toMatchObject({ dropped: 45, capped: false })
    expect(order(['a', 'b'], true, [0, 0, 20])).toMatchObject({ dropped: 20 })
    expect(order(['a', 'b'], true, [-15])).toMatchObject({ dropped: 15 })
    expect(after(order(['a', 'b'], true, [-15]).lines)).toEqual([null, 0])
    expect(order(['a', 'b'], true, [0, 0, 0, 0])).toMatchObject({ dropped: null })
  })
  it('über 7 Tage wird gekürzt', () => {
    const long = order(['a', 'b'], true, [20_000])
    expect([after(long.lines), long.capped]).toEqual([[null, 10_080], true])
  })
})

describe('Zeilen bearbeiten', () => {
  const chain = lines(['a', null], ['b', 90], ['c', 120])
  const mixed = lines(['a', null], ['b', 60], ['c', null], ['d', 0])

  it('stepLinesOf und stepFieldsOf', () => {
    expect(after(stepLinesOf({ steps: ['a', 'b', 'c'], stepAfter: [5, 10] }))).toEqual([
      null,
      10,
      null,
    ])
    expect(stepLinesOf({ steps: ['a'], stepAfter: [null, 3, 4] })).toHaveLength(1)
    expect(stepFieldsOf(chain)).toEqual({ steps: ['a', 'b', 'c'], stepAfter: [null, 90, 120] })
    expect(stepFieldsOf(lines(['a', null], ['b', null])).stepAfter).toEqual([])
  })
  it('entfernen überbrückt', () => {
    expect(removeLine(chain, 0)).toEqual(lines(['b', null], ['c', 120]))
    expect(removeLine(chain, 1)).toEqual(lines(['a', null], ['c', 90]))
    expect(removeLine(chain, 2)).toEqual(lines(['a', null], ['b', 90]))
    expect(removeLine(mixed, 1)).toEqual(lines(['a', null], ['c', null], ['d', 0]))
    expect(removeLine(mixed, 2)).toEqual(lines(['a', null], ['b', 60], ['d', null]))
  })
  it('verschieben in der Kette: die Wartezeit bleibt bei ihrem Schritt', () => {
    expect(moveLine(chain, 0, 'down')).toEqual({
      lines: lines(['b', null], ['a', 120], ['c', 90]),
      droppedWaitsAfter: [],
    })
    expect(moveLine(chain, 2, 'up')).toEqual({
      lines: lines(['a', null], ['c', 90], ['b', 0]),
      droppedWaitsAfter: ['b'],
    })
    expect(moveLine(chain, 0, 'up')).toEqual({ lines: chain, droppedWaitsAfter: [] })
  })
  it('verschieben nennt jede entfallene Wartezeit', () => {
    const partly = lines(['a', null], ['b', 90], ['c', 120], ['d', null])
    expect(moveLine(partly, 0, 'down').droppedWaitsAfter).toEqual(['a', 'b'])
  })
  it('verschieben in einer gemischten Liste erfindet keine Abhängigkeit', () => {
    expect(moveLine(mixed, 1, 'down')).toEqual({
      lines: lines(['a', null], ['c', null], ['b', null], ['d', null]),
      droppedWaitsAfter: ['a'],
    })
    expect(moveLine(mixed, 3, 'up')).toEqual({
      lines: lines(['a', null], ['b', 60], ['d', null], ['c', null]),
      droppedWaitsAfter: [],
    })
  })
  it('anhängen: an eine Kette «nach vorherigem», sonst lose', () => {
    expect(appendLine(chain, 'd').at(-1)).toEqual({ title: 'd', after: 0 })
    expect(appendLine(mixed, 'e').at(-1)).toEqual({ title: 'e', after: null })
    expect(appendLine(lines(['a', null]), 'b').at(-1)).toEqual({ title: 'b', after: null })
  })
  it('neue Titelliste: nur wo der Vorgänger bleibt, bleibt die Abhängigkeit', () => {
    expect(carryOrder(chain, ['a', 'c'])).toEqual(lines(['a', null], ['c', 90]))
    expect(carryOrder(chain, ['a', 'x', 'b', 'c'])).toEqual(
      lines(['a', null], ['x', null], ['b', null], ['c', 120]),
    )
  })
  it('Doppeltes und Leeres wird überbrückt', () => {
    const clean = cleanStepLines(lines(['a', null], ['A', 30], ['', 5], ['b', 60]))
    expect(clean).toMatchObject({ lines: lines(['a', null], ['b', 30]), repeated: ['A'] })
    expect(clean.dropped).toBe(5)
    expect(cleanStepLines(lines(['a', null], ['b', 0], ['A', 90])).dropped).toBe(90)
    expect(cleanStepLines(chain).dropped).toBeNull()
  })
})

describe('Karte mit Reihenfolge', () => {
  it('Entwurf und Request', () => {
    const draft = build(waesche)
    expect(draft).toMatchObject({ stepAfter: [null, 90, 120], flags: [], hints: [] })
    const request = draftToCreateRequest(
      { ...draft, errands: [{ title: 'zusammenlegen', shop: { kind: 'NEW', newShop: 'Coop' } }] },
      { dictatedAt: new Date() },
    )
    expect(request.ok && request.value.request).toMatchObject({
      steps: [
        { title: 'Maschine füllen', afterPrevious: false, waitMinutesAfterPrevious: null },
        { title: 'In den Trockner', afterPrevious: true, waitMinutesAfterPrevious: 90 },
        {
          title: 'Zusammenlegen',
          afterPrevious: true,
          waitMinutesAfterPrevious: 120,
          shop: { newShop: 'Coop' },
        },
      ],
    })
  })
  it('zu lange und überzählige Wartezeiten sind sichtbar und fallen mit der Bearbeitung weg', () => {
    const draft = build({ ...waesche, stepWaits: [20_000, 0, 90] })
    expect(draft.flags).toMatchObject([{ field: 'steps', level: 'UNSURE', code: 'WAIT_CAPPED' }])
    expect(hints(draft)).toEqual([['WAITS_DROPPED', '1 h 30 min']])
    const edited = applyDraftEdit(draft, { stepAfter: [null, 60, 0] }, edit)
    expect([edited.flags, edited.hints]).toEqual([[], []])
  })
  it('eine Wartezeit vor einem doppelt genannten Schritt oder in einer Notiz entfällt nicht still', () => {
    const twice = build({ ...waesche, steps: ['A', 'B', 'A'], stepWaits: [0, 90, 0] })
    expect(twice).toMatchObject({ steps: ['A', 'B'], stepAfter: [null, 0] })
    expect(hints(twice)).toEqual([
      ['STEPS_REPEATED', 'A'],
      ['WAITS_DROPPED', '1 h 30 min'],
    ])
    const event = { ...waesche, kind: 'EVENT' as const, stepWaits: [90, 0, 60] }
    expect(hints(draftFromModelEntry(event, context()))).toEqual([['WAITS_DROPPED', '1 h']])
  })
  it('unsicher gehört zum Feld der Schritte', () => {
    expect(build({ ...waesche, unsure: ['stepWaits'] }).flags).toMatchObject([
      { field: 'steps', code: 'MODEL_UNSURE' },
    ])
  })
  it('nur Titel geändert: die Reihenfolge geht mit', () => {
    const edited = applyDraftEdit(build(waesche), { steps: waesche.steps.slice(0, 2) }, edit)
    expect(edited.stepAfter).toEqual([null, 90])
    // Umbenannt und die Reihenfolge ausdrücklich mitgeschickt: Sie gilt, auch unverändert.
    const draft = build(waesche)
    const lines = stepLinesOf(draft)
    lines[1] = { ...lines[1]!, title: 'Tumblern' }
    const renamed = applyDraftEdit(draft, stepFieldsOf(lines), edit)
    expect(renamed.stepAfter).toEqual([null, 90, 120])
  })
  it('andere Arten nennen die Wartezeit in der Notiz; zurück stellt alles her', () => {
    const ctx = { ...edit, tags: TAGS }
    const card = { draft: build(waesche), modelEntry: waesche, previousDrafts: {} }
    const item = switchCardKind(card, 'ITEM', ctx)
    expect(item.draft).toMatchObject({
      note: '- Maschine füllen\n- In den Trockner · Wartezeit 1 h 30 min\n- Zusammenlegen · Wartezeit 2 h',
    })
    expect(switchCardKind(item, 'TASK', ctx).draft).toMatchObject({ stepAfter: [null, 90, 120] })
    expect(draftFromModelEntry({ ...waesche, kind: 'EVENT' }, context())).toMatchObject({
      description: expect.stringContaining('- In den Trockner · Wartezeit 1 h 30 min'),
    })
  })
  it('nachgereichte Punkte sind lose, auch an einer Kette', () => {
    const dazu = modelEntry({
      kind: 'CHANGE',
      changeOp: 'UPDATE',
      targetKind: 'TASK',
      targetTitle: 'Wäsche waschen',
      steps: ['Bügeln'],
      stepWaits: [0],
    })
    const cards = (first: DictationModelEntry) =>
      buildParsedCards([first, dazu], context({ targets: [] }), () => 'e').cards
    expect(cards(waesche)).toHaveLength(1)
    expect(cards(waesche)[0]!.draft).toMatchObject({ stepAfter: [null, 90, 120, null] })
    // Die Wartezeit nach dem letzten gesagten Schritt rutscht nicht vor den nachgereichten.
    const [card] = cards({ ...waesche, stepWaits: [90, 120, 30] })
    expect(card!.draft).toMatchObject({ stepAfter: [null, 90, 120, null] })
    expect(hints(card!.draft)).toEqual([['WAITS_DROPPED', '30 min']])
  })
  it('lauter Nullen sagen nichts', () => {
    expect([saysSomething([0, 0]), saysSomething([0, 5]), saysSomething([''])]).toEqual([
      false,
      true,
      true,
    ])
  })
})

describe('Reihenfolge und Bestehendes', () => {
  const target: TargetCandidateInput = {
    entityKind: 'TASK',
    entityId: 'task-1',
    label: 'Aufgabe Wäsche waschen',
    snapshot: {
      kind: 'TASK',
      title: 'Wäsche waschen',
      fromDate: null,
      dueDate: null,
      estimatedMinutes: null,
      statusCategory: 'OPEN',
      places: [],
      errand: false,
      openSteps: [],
      parent: null,
    },
    days: [],
    startTime: null,
    shops: [],
    seriesId: null,
    startsAt: null,
    createdAt: '2026-12-01T08:00:00.000Z',
  }
  const change = modelEntry({
    ...waesche,
    kind: 'CHANGE',
    changeOp: 'UPDATE',
    targetKind: 'TASK',
    targetTitle: 'Wäsche waschen',
    title: '',
  })
  it('eine Änderung hängt lose an und nennt, was nicht mitkommt', () => {
    const draft = draftFromModelEntry(change, context({ targets: [target] }))
    expect(draft).toMatchObject({ op: 'UPDATE', changes: { steps: waesche.steps } })
    expect(hints(draft)).toEqual([['LEFT_OUT', 'Reihenfolge und Wartezeiten']])
    const only = draftFromModelEntry({ ...change, stepWaits: [] }, context({ targets: [target] }))
    expect(hints(only)).toEqual([['LEFT_OUT', 'Reihenfolge']])
  })
  it('kein Ziel gefunden: die neue Aufgabe behält die gesagte Reihenfolge', () => {
    const draft = draftFromModelEntry(change, context({ targets: [] })) as DictationChangeDraft
    const ctx = { ...edit, tags: TAGS }
    expect(convertDraft(draft, 'TASK', { modelEntry: change }, ctx)).toMatchObject({
      steps: waesche.steps,
      stepAfter: [null, 90, 120],
    })
  })
  it('eine gesagte Abfolge zu einem bestehenden Titel bleibt eine neue Aufgabe', () => {
    expect(draftFromModelEntry(waesche, context({ targets: [target] })).kind).toBe('TASK')
    const loose = { ...waesche, stepsInOrder: false, stepWaits: [0, 0, 0] }
    expect(draftFromModelEntry(loose, context({ targets: [target] })).kind).toBe('CHANGE')
  })
})

describe('Vorlagenvorschlag auf der Karte', () => {
  const templates = [
    { id: 't1', name: 'Wäsche waschen', stepCount: 3, updatedAt: '2026-12-01T00:00:00.000Z' },
  ]
  const bare = { ...waesche, steps: [], stepsInOrder: false, stepWaits: [] }
  const on = { id: 't1', name: 'Wäsche waschen', stepCount: 3, use: true }
  const match = { id: 't1', name: 'Wäsche', stepCount: 4, exact: true }

  it('nur ohne eigene Schritte; genau → ein, Teiltreffer → aus', () => {
    expect(build(bare, { templates }).template).toEqual(on)
    expect(build({ ...bare, title: 'Wäsche' }, { templates }).template).toEqual({
      ...on,
      use: false,
    })
    expect(build(waesche, { templates }).template).toBeNull()
  })
  it('geht als templateId hinaus, eigene Schritte gehen vor', () => {
    const request = (draft: DictationTaskDraft) => {
      const result = draftToCreateRequest(draft, { dictatedAt: new Date() })
      return result.ok ? result.value.request : null
    }
    const draft = build(bare, { templates })
    expect(request(draft)).toMatchObject({ templateId: 't1' })
    const own = applyDraftEdit(draft, { steps: ['Sortieren'] }, edit)
    expect(own.template).toEqual({ ...on, use: false })
    expect(request(own)).not.toHaveProperty('templateId')
  })
  it('ein anderer Titel lässt den Vorschlag fallen, eine andere Schreibweise nicht', () => {
    const draft = build(bare, { templates })
    expect(applyDraftEdit(draft, { title: 'Die Waesche waschen' }, edit).template).toEqual(on)
    expect(applyDraftEdit(draft, { title: 'Auto waschen' }, edit).template).toBeNull()
  })
  it('Prüfung: gleiche aufgefrischt, neue nur auf Wunsch ein, weg nur mit Hinweis', () => {
    const draft = build(bare, { templates })
    const off = { ...draft, template: { ...on, use: false } }
    const none = { ...draft, template: null }
    const check = (d: DictationTaskDraft, m: typeof match | null, newMatchOn = true) =>
      applyTemplateCheck(d, m, { newMatchOn })
    expect(check(draft, match).draft.template).toEqual({ ...on, name: 'Wäsche', stepCount: 4 })
    expect(check(off, match).draft.template?.use).toBe(false)
    expect(check(none, match).draft.template?.use).toBe(true)
    expect(check(none, match, false).draft.template?.use).toBe(false)
    expect(check(none, { ...match, exact: false }).draft.template?.use).toBe(false)

    const gone = applyTemplateCheck(draft, null, { newMatchOn: true, chosen: null })
    expect(gone).toMatchObject({ lostCheck: true, draft: { template: null } })
    expect(hints(gone.draft)).toEqual([['TEMPLATE_GONE', 'Wäsche waschen']])
    expect(hints(check(gone.draft, null).draft)).toHaveLength(1)
    expect(check(off, null)).toMatchObject({ lostCheck: false, draft: { hints: [] } })
    const better = { ...match, id: 't2' }
    const other = applyTemplateCheck(draft, better, { newMatchOn: true, chosen: null })
    expect(other).toMatchObject({ lostCheck: true, draft: { template: { id: 't2', use: false } } })
  })
  it('Prüfung: eine eingeschaltete bleibt, solange es sie gibt, auch umbenannt oder überholt', () => {
    const draft = build(bare, { templates })
    const chosen = { id: 't1', name: 'Kochwäsche', stepCount: 2 }
    for (const found of [null, { ...match, id: 't2' }]) {
      expect(applyTemplateCheck(draft, found, { newMatchOn: true, chosen })).toEqual({
        draft: { ...draft, template: { ...chosen, use: true } },
        lostCheck: false,
      })
      // Nicht gefragt heisst nicht weg.
      expect(applyTemplateCheck(draft, found, { newMatchOn: true }).draft).toEqual(draft)
    }
  })
})

describe('Aufbewahrte Diktate und ältere Stände', () => {
  const task = build(waesche)
  const sample = (adopted: DictationTaskDraft) =>
    sampleCardOf(
      {
        entryId: 'e',
        modelEntry: compactModelEntry(waesche),
        proposed: toSampleDraft(task)!,
        adopted: toSampleDraft(adopted),
        duplicate: false,
        separate: [],
        answered: [],
      },
      new Map(),
    )
  it('eine geänderte oder entfernte Reihenfolge ist eine Korrektur', () => {
    expect(sample(task).result).toBe('KEPT')
    expect(sample({ ...task, stepAfter: [null, 90, 0] }).changes).toEqual([
      { field: 'stepAfter', before: ['', '90', '120'], after: ['', '90', '0'] },
    ])
    expect(sample({ ...task, stepAfter: [] }).changes).toMatchObject([{ field: 'stepAfter' }])
    expect(toSampleDraft(task)).not.toHaveProperty('template')
    expect(toSampleDraft(task)).not.toHaveProperty('errands')
  })
  it('Karten und Modelleinträge von vor P4 bekommen Vorgaben', () => {
    const { stepAfter: _a, template: _b, errands: _c, ...old } = task
    void [_a, _b, _c]
    expect(dictationTaskDraftSchema.parse(old)).toMatchObject({
      stepAfter: [],
      template: null,
      errands: [],
    })
    const { stepsInOrder: _d, stepWaits: _e, ...entry } = waesche
    void [_d, _e]
    expect(dictationModelEntrySchema.parse(entry)).toMatchObject({
      stepsInOrder: false,
      stepWaits: [],
    })
  })
})
