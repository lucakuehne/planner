import { describe, expect, it } from 'vitest'
import {
  DICTATION_MAX_STEPS,
  DICTATION_STEP_TITLE_MAX,
  dictationChangeDraftSchema,
  dictationTaskDraftSchema,
  type DictationChangeDraft,
  type DictationDraft,
  type DictationTargetCandidate,
  type DictationTaskDraft,
} from '../contracts/dictation.js'
import { SHARP_S, SHOPS, TAGS, HEUTE, context, modelEntry, said } from './__fixtures__/entwurf.js'
import {
  EMPTY_CHANGE_VALUES,
  applyChange,
  changeInitiallyChecked,
  changeOpLabel,
  changeSummary,
  changeToRequest,
  chooseTarget,
  isRedChange,
  recheckChange,
  revertRequest,
  sameTouched,
} from './change.js'
import { convertDraft, switchCardKind } from './convert.js'
import { buildParsedCards, draftFromModelEntry } from './draft-from-model.js'
import { dictationModelEntrySchema } from './model-entry.js'
import { applyDraftEdit } from './recheck.js'
import { draftToCreateRequest } from './requests.js'
import { compactModelEntry, sampleCardOf, toSampleDraft } from './samples.js'
import { cleanSteps, onlyAddsSteps, splitKnownSteps } from './steps.js'
import { focusOnTarget } from './target-answer.js'
import type { TaskSnapshot } from './target-snapshot.js'
import { markSameTarget, type TargetCandidateInput } from './targets.js'

/** Unteraufgaben aus dem Diktat (`steps`). «Heute» ist Mi 02.12.2026. */

const PUNKTE = ['Pass prüfen', 'Koffer packen', 'Katze organisieren']
const ferien = modelEntry({ kind: 'TASK', title: 'Ferien vorbereiten', steps: PUNKTE })
const dazu = modelEntry({
  kind: 'CHANGE',
  changeOp: 'UPDATE',
  targetKind: 'TASK',
  targetTitle: 'Ferien vorbereiten',
  steps: ['Reiseapotheke', 'Ladekabel'],
})

const before = (over: Partial<TaskSnapshot> = {}): TaskSnapshot => ({
  kind: 'TASK',
  title: 'Ferien vorbereiten',
  fromDate: null,
  dueDate: null,
  estimatedMinutes: null,
  statusCategory: 'OPEN',
  places: [],
  errand: false,
  openSteps: [],
  parent: null,
  ...over,
})
const input = (snapshot: TaskSnapshot, entityId = 'task-1'): TargetCandidateInput => ({
  entityKind: 'TASK',
  entityId,
  label: `Aufgabe ${snapshot.title}`,
  snapshot,
  days: [],
  startTime: null,
  shops: [],
  seriesId: null,
  startsAt: null,
  createdAt: '2026-12-01T08:00:00.000Z',
})
const taskOf = (draft: DictationDraft) => draft as DictationTaskDraft
const changeOf = (draft: DictationDraft) => draft as DictationChangeDraft
const change = (snapshot: TaskSnapshot, entry = dazu) =>
  changeOf(draftFromModelEntry(entry, context({ targets: [input(snapshot)] })))
const codes = (draft: DictationDraft) =>
  draft.kind === 'CHANGE_NOTICE' ? [] : draft.flags.map((f) => f.code)
const hintsOf = (draft: DictationDraft) =>
  draft.kind === 'CHANGE_NOTICE' ? [] : draft.hints.map((h) => [h.code, h.detail])

describe('cleanSteps', () => {
  it('nimmt Leeres und Doppeltes weg, behält die Reihenfolge und schreibt «ss»', () => {
    expect(cleanSteps([' Koffer  packen ', '', `Gro${SHARP_S}e Tasche`, 'koffer packen!'])).toEqual(
      {
        steps: ['Koffer packen', 'Grosse Tasche'],
        repeated: ['koffer packen!'],
        clipped: false,
      },
    )
  })
  it('kürzt auf die Titellänge einer Aufgabe', () => {
    const { steps, clipped } = cleanSteps(['x'.repeat(DICTATION_STEP_TITLE_MAX + 5)])
    expect(steps[0]).toHaveLength(DICTATION_STEP_TITLE_MAX)
    expect(clipped).toBe(true)
  })
  it('trennt Neues von schon Vorhandenem (Schreibweise egal)', () => {
    expect(splitKnownSteps(['Pass prüfen', 'Ladekabel'], ['pass pruefen'])).toEqual({
      added: ['Ladekabel'],
      known: ['Pass prüfen'],
    })
  })
})

describe('Neue Aufgabe mit Unteraufgaben', () => {
  it('eine Karte, ein Request mit allen Punkten', () => {
    const draft = taskOf(draftFromModelEntry(ferien, context()))
    expect(draft).toMatchObject({ kind: 'TASK', title: 'Ferien vorbereiten', steps: PUNKTE })
    const request = draftToCreateRequest(draft, { dictatedAt: new Date() })
    const steps = PUNKTE.map((title) => ({
      title,
      afterPrevious: false,
      waitMinutesAfterPrevious: null,
    }))
    expect(request).toMatchObject({ ok: true, value: { kind: 'TASK', request: { steps } } })
  })
  it('ohne Punkte trägt der Request das Feld nicht', () => {
    const draft = taskOf(draftFromModelEntry({ ...ferien, steps: [] }, context()))
    const request = draftToCreateRequest(draft, { dictatedAt: new Date() })
    expect(request.ok && request.value.request).not.toHaveProperty('steps')
  })
  it('Doppeltes mit Hinweis, Unsicheres gelb, zu viele rot', () => {
    const twice = draftFromModelEntry(
      { ...ferien, steps: ['Pass prüfen', 'pass prüfen'], unsure: ['steps'] },
      context(),
    )
    expect(taskOf(twice).steps).toEqual(['Pass prüfen'])
    expect(hintsOf(twice)).toEqual([['STEPS_REPEATED', 'pass prüfen']])
    expect(taskOf(twice).flags).toMatchObject([{ field: 'steps', code: 'MODEL_UNSURE' }])
    const renamed = applyDraftEdit(
      taskOf(twice),
      { steps: ['Pass erneuern'] },
      { today: HEUTE, shops: SHOPS },
    )
    expect([renamed.hints, renamed.flags]).toEqual([[], []])

    const many = Array.from({ length: DICTATION_MAX_STEPS + 1 }, (_, i) => `Punkt ${i}`)
    const tooMany = taskOf(draftFromModelEntry({ ...ferien, steps: many }, context()))
    expect(codes(tooMany)).toEqual(['STEPS_TOO_MANY'])
    const edited = applyDraftEdit(tooMany, { steps: many.slice(1) }, { today: HEUTE, shops: SHOPS })
    expect(edited.flags).toEqual([])
  })
  it('andere Arten behalten die Punkte als Notiz; der Wechsel zurück stellt sie her', () => {
    const event = draftFromModelEntry({ ...ferien, kind: 'EVENT', note: 'mit Lea' }, context())
    expect(event).toMatchObject({
      description: 'mit Lea\n- Pass prüfen\n- Koffer packen\n- Katze organisieren',
    })
    const card = {
      draft: draftFromModelEntry(ferien, context()),
      modelEntry: ferien,
      previousDrafts: {},
    }
    const ctx = { today: HEUTE, shops: SHOPS, tags: TAGS }
    const asItem = switchCardKind(card, 'ITEM', ctx)
    expect(asItem.draft).toMatchObject({
      note: '- Pass prüfen\n- Koffer packen\n- Katze organisieren',
    })
    expect(switchCardKind(asItem, 'TASK', ctx).draft).toMatchObject({ steps: PUNKTE })
  })
})

describe('Bestehende Aufgabe ergänzen', () => {
  it('Änderungskarte mit Punkten: Zeilen, Wort und Request', () => {
    const draft = change(before({ openSteps: ['Pass prüfen'] }))
    expect(draft).toMatchObject({ op: 'UPDATE', targetId: 'task-1' })
    expect(isRedChange(draft)).toBe(false)
    const applied = applyChange(draft.candidates[0]!.before, 'UPDATE', draft.changes)
    expect(applied).toMatchObject({ touched: ['steps'], steps: ['Reiseapotheke', 'Ladekabel'] })
    expect(changeSummary(draft.candidates[0]!.before, 'UPDATE', applied, HEUTE)).toEqual([
      { label: 'Schritt', from: '', to: '+ Reiseapotheke' },
      { label: 'Schritt', from: '', to: '+ Ladekabel' },
    ])
    expect(changeOpLabel('UPDATE', draft.candidates[0]!.before, applied.touched)).toBe(
      'Schritte ergänzen',
    )
    expect(changeToRequest(draft.candidates[0]!.before, 'UPDATE', draft.changes)).toMatchObject({
      ok: true,
      action: { kind: 'TASK', update: {}, steps: ['Reiseapotheke', 'Ladekabel'] },
    })
  })

  it('schon vorhandene offene Punkte nicht doppelt, mit Hinweis; alle vorhanden → rot', () => {
    const some = change(before({ openSteps: ['ladekabel'] }))
    expect(hintsOf(some)).toEqual([['STEPS_KNOWN', 'Ladekabel']])
    expect(isRedChange(some)).toBe(false)
    const all = change(before({ openSteps: ['Ladekabel', 'Reiseapotheke'] }))
    expect(codes(all)).toEqual(['STEPS_EXIST'])
  })

  it('Ziel ist selbst eine Unteraufgabe: an die Aufgabe darüber, mit Hinweis', () => {
    const draft = change(before({ parent: { id: 'p', title: 'Sommer planen' } }))
    expect(hintsOf(draft)).toEqual([['STEPS_TO_PARENT', 'Sommer planen']])
    expect(isRedChange(draft)).toBe(false)
  })

  it('ohne Operation oder Art gilt «ändern» an einer Aufgabe; «erledigt» hängt nichts an', () => {
    const open = draftFromModelEntry({ ...dazu, changeOp: 'NONE', targetKind: 'NONE' }, context())
    expect(open).toMatchObject({ op: 'UPDATE', targetKind: 'TASK' })
    const done = draftFromModelEntry({ ...dazu, changeOp: 'DONE' }, context())
    expect(done).toMatchObject({ op: 'DONE', changes: { steps: null } })
  })

  it('«löschen» mit genannten Punkten: Marke und kein Haken, bis die Operation gewählt ist', () => {
    const drop = change(before(), { ...dazu, changeOp: 'DELETE', steps: ['Koffer packen'] })
    expect(drop.flags).toMatchObject([
      { field: 'op', level: 'UNSURE', code: 'STEPS_MEANT', detail: 'Koffer packen' },
    ])
    expect(changeInitiallyChecked(drop)).toBe(false)
    expect(codes(chooseTarget(drop, 'task-1'))).toEqual([])
    expect(changeInitiallyChecked(change(before()))).toBe(true)
  })

  it('bei einem Termin werden die Punkte eine Notiz', () => {
    const draft = changeOf(draftFromModelEntry({ ...dazu, targetKind: 'EVENT' }, context()))
    expect(draft).toMatchObject({
      targetKind: 'EVENT',
      changes: { steps: null, noteAppend: '- Reiseapotheke\n- Ladekabel' },
    })
  })

  it('kein Ziel gefunden → neue Aufgabe mit den bearbeiteten Punkten', () => {
    const draft = changeOf(draftFromModelEntry(dazu, context({ targets: [] })))
    expect(codes(draft)).toEqual(['TARGET_NOT_FOUND'])
    const edited = { ...draft, changes: { ...draft.changes, steps: ['Ladekabel'] } }
    const ctx = { today: HEUTE, shops: SHOPS, tags: TAGS }
    expect(convertDraft(edited, 'TASK', { modelEntry: dazu }, ctx)).toMatchObject({
      kind: 'TASK',
      title: 'Ferien vorbereiten',
      steps: ['Ladekabel'],
      flags: [],
    })
  })

  it('andere Unteraufgaben daneben sind kein «inzwischen geändert», eine neue Elternaufgabe schon', () => {
    const draft = change(before())
    const answer = (snapshot: TaskSnapshot) => {
      const candidate: DictationTargetCandidate = { ...draft.candidates[0]!, before: snapshot }
      return recheckChange(draft, {
        candidates: [candidate],
        targetState: 'FOUND',
        targetId: 'task-1',
        targetGone: false,
      })
    }
    const more = answer(before({ openSteps: ['Ladekabel'] }))
    expect(more.lostCheck).toBe(false)
    expect(hintsOf(more.draft)).toEqual([['STEPS_KNOWN', 'Ladekabel']])
    expect(answer(before({ parent: { id: 'p', title: 'P' } })).lostCheck).toBe(true)
    expect(sameTouched(before(), before({ openSteps: ['X'] }), ['steps'])).toBe(true)
    expect(revertRequest(before(), ['steps'])).toMatchObject({ update: {} })
  })

  it('eine Karte, die nur Punkte anhängt, verträgt sich mit einer zweiten zur selben Aufgabe', () => {
    const plus = change(before())
    const due = change(
      before(),
      modelEntry({ ...dazu, steps: [], dueDate: said('2026-12-04', 'WEEKDAY', { weekday: 5 }) }),
    )
    const flagged = (drafts: DictationChangeDraft[]) =>
      markSameTarget(drafts.map((draft) => ({ draft }))).map((c) => codes(c.draft))
    expect(flagged([due, plus])).toEqual([[], []])
    expect(flagged([plus, plus])).toEqual([[], []])
    expect(flagged([due, due])).toEqual([[], ['TARGET_SAME']])
    expect(onlyAddsSteps(EMPTY_CHANGE_VALUES)).toBe(false)
  })

  it('«Antwort sagen»: die Punkte gehen an den festen Eintrag', () => {
    const { entry, discarded } = focusOnTarget([dazu], {
      kind: 'TASK',
      title: 'Ferien vorbereiten',
    })
    expect(entry?.steps).toEqual(dazu.steps)
    expect(discarded).toBe(0)
  })
})

describe('Aufgabe und Ergänzung im selben Diktat', () => {
  const build = (entries: Parameters<typeof buildParsedCards>[0]) => {
    let n = 0
    return buildParsedCards(entries, context({ targets: [] }), () => `e${(n += 1)}`).cards
  }
  it('eine Karte mit allen Punkten', () => {
    const cards = build([ferien, dazu])
    expect(cards).toHaveLength(1)
    expect(cards[0]!.draft).toMatchObject({ steps: [...PUNKTE, 'Reiseapotheke', 'Ladekabel'] })
    expect(cards[0]!.modelEntry.steps).toHaveLength(5)
  })
  it('nicht, wenn die Änderung mehr sagt, etwas anderes meint oder davor steht', () => {
    expect(build([ferien, { ...dazu, note: 'eilt' }])).toHaveLength(2)
    expect(build([ferien, { ...dazu, targetTitle: 'Keller räumen' }])).toHaveLength(2)
    expect(build([dazu, ferien])).toHaveLength(2)
  })
})

describe('Ältere Stände ohne das Feld', () => {
  it('Karten, Schnappschüsse und Modelleinträge bekommen Vorgaben', () => {
    const { steps: _a, ...task } = taskOf(draftFromModelEntry(ferien, context()))
    void _a
    expect(dictationTaskDraftSchema.parse(task).steps).toEqual([])
    const draft = change(before(), { ...dazu, steps: [], note: 'x' })
    const { steps: _b, ...changes } = draft.changes
    const { openSteps: _c, parent: _d, ...old } = draft.candidates[0]!.before as TaskSnapshot
    void [_b, _c, _d]
    const parsed = dictationChangeDraftSchema.parse({
      ...draft,
      changes,
      candidates: [{ ...draft.candidates[0]!, before: old }],
    })
    expect(parsed.changes.steps).toBeNull()
    expect(parsed.candidates[0]!.before).toMatchObject({ openSteps: [], parent: null })
    const { steps: _e, ...entry } = ferien
    void _e
    expect(dictationModelEntrySchema.parse(entry).steps).toEqual([])
    // Eine alte Karte verliert ihren Haken nicht, nur weil die Aufgabe Unteraufgaben hat.
    const fresh = { ...parsed.candidates[0]!, before: before({ openSteps: ['A'] }) }
    const answer = { candidates: [fresh], targetState: 'FOUND', targetId: 'task-1' } as const
    expect(
      recheckChange(parsed, { ...answer, targetGone: false, candidates: [fresh] }).lostCheck,
    ).toBe(false)
  })
})

describe('Aufbewahrte Diktate', () => {
  const task = taskOf(draftFromModelEntry(ferien, context()))
  const sample = (adopted: DictationDraft | null, separate: DictationDraft[] = []) =>
    sampleCardOf(
      {
        entryId: 'e',
        modelEntry: compactModelEntry(ferien),
        proposed: toSampleDraft(task)!,
        adopted: adopted && toSampleDraft(adopted),
        duplicate: false,
        separate: separate.map((draft) => toSampleDraft(draft)!),
        answered: [],
      },
      new Map(),
    )
  it('ein weggelassener Punkt ist eine Korrektur', () => {
    expect(sample(task).result).toBe('KEPT')
    expect(sample({ ...task, steps: PUNKTE.slice(1) })).toMatchObject({
      result: 'EDITED',
      changes: [{ field: 'steps', before: PUNKTE, after: PUNKTE.slice(1) }],
    })
  })
  it('aus einer Änderung eine neue Aufgabe: gleiche Punkte sind keine Korrektur', () => {
    const plus = changeOf(draftFromModelEntry(dazu, context({ targets: [] })))
    const card = sampleCardOf(
      {
        entryId: 'e',
        modelEntry: {},
        proposed: toSampleDraft(plus)!,
        adopted: toSampleDraft({ ...task, steps: [...dazu.steps] }),
        duplicate: false,
        separate: [],
        answered: [],
      },
      new Map(),
    )
    expect(card.changes.map((c) => c.field)).toEqual(['kind'])
  })
  it('als eigene Aufgaben übernommene Punkte stehen bei ihrer Karte', () => {
    const own = draftFromModelEntry(modelEntry({ title: 'Pass prüfen' }), context())
    expect(sample(null, [own])).toMatchObject({
      result: 'EDITED',
      adopted: null,
      separate: [{ kind: 'TASK', values: { title: 'Pass prüfen' } }],
    })
  })
})
