import { describe, expect, it } from 'vitest'
import {
  dictationChangeDraftSchema,
  type DictationChangeDraft,
  type DictationDraft,
  type DictationTaskDraft,
} from '../contracts/dictation.js'
import { HEUTE, SHOPS, context, modelEntry, said, saidTime } from './__fixtures__/entwurf.js'
import {
  changeInitiallyChecked,
  changeOpLabel,
  recheckChange,
  validateChangeDraft,
} from './change.js'
import { canRestoreChange, restoreChangeCard, switchCardKind } from './convert.js'
import { buildParsedCards, draftFromModelEntry } from './draft-from-model.js'
import type { DictationModelEntry } from './model-entry.js'
import { recheckDraft } from './recheck.js'
import { asSupplement, supplementFromTask, supplementTargetOf, withLeftOut } from './supplement.js'
import type { TaskSnapshot } from './target-snapshot.js'
import type { TargetCandidateInput } from './targets.js'

/** Auffangnetz: Ergänzungen, die die KI als neue Aufgabe liefert. «Heute» ist Mi 02.12.2026. */

const NEU = ['Reiseapotheke', 'Ladekabel']
const ferien = modelEntry({ kind: 'TASK', title: 'Ferien vorbereiten', steps: NEU })
const auto = modelEntry({
  kind: 'TASK',
  title: 'Auto waschen',
  places: ['Waschanlage Wetzikon'],
  unsure: ['kind'],
})

const target = (over: Partial<TaskSnapshot> = {}, entityId = 'task-1'): TargetCandidateInput => {
  const snapshot: TaskSnapshot = {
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
  }
  return {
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
  }
}
const candidateOf = (from: TargetCandidateInput) => ({
  entityKind: from.entityKind,
  entityId: from.entityId,
  label: from.label,
  score: 1,
  before: from.snapshot,
})
const build = (entry: DictationModelEntry, ...targets: TargetCandidateInput[]): DictationDraft =>
  draftFromModelEntry(entry, context({ targets }))
const change = (draft: DictationDraft): DictationChangeDraft => {
  expect(draft.kind).toBe('CHANGE')
  return draft as DictationChangeDraft
}
const hints = (draft: DictationChangeDraft) => draft.hints.map((hint) => hint.code)

describe('supplementExisting', () => {
  it('Punkte zu einer gleichnamigen offenen Aufgabe: angehakte Änderung mit Hinweis', () => {
    const draft = change(build(ferien, target({ title: 'ferien vorbereiten!' })))
    expect(draft).toMatchObject({
      op: 'UPDATE',
      targetState: 'FOUND',
      targetId: 'task-1',
      flags: [],
      hints: [{ code: 'TASK_EXISTS', detail: null }],
      changes: { steps: NEU, shops: null, title: null },
    })
    expect(changeInitiallyChecked(draft)).toBe(true)
    expect(changeOpLabel(draft.op, draft.candidates[0]!.before, ['steps'])).toBe(
      'Unteraufgaben ergänzen',
    )
    expect(dictationChangeDraftSchema.safeParse(draft).success).toBe(true)
  })

  it('Orte dürfen dabei sein und kommen als weitere dazu', () => {
    const draft = change(build({ ...ferien, places: ['Coop'] }, target()))
    expect(draft.changes).toMatchObject({
      steps: NEU,
      shops: [{ kind: 'MATCH', shopId: 'shop-coop' }],
    })
  })

  it('nur Orte: ergänzt, was fehlt; schon vorhandene bleiben ein Duplikat', () => {
    const draft = change(build(auto, target({ title: 'Auto waschen' })))
    expect(draft.changes.shops).toEqual([{ kind: 'NEW', newShop: 'Waschanlage Wetzikon' }])
    expect(draft.flags).toEqual([])

    const places = [{ shopId: 'shop-coop', name: 'Coop' }]
    const coop = { ...auto, places: ['Coop'] }
    const known = target({ title: 'Auto waschen', places })
    expect(build(coop, known).kind).toBe('TASK')
    // Hat ihn nur eine von zwei gleichnamigen, entscheidet die Person.
    const two = change(build(coop, known, target({ title: 'Auto waschen' }, 'task-2')))
    expect([two.targetState, two.candidates.length]).toEqual(['AMBIGUOUS', 2])
  })

  it('ein Gang hat keine möglichen Orte: bleibt die Aufgabenkarte', () => {
    expect(build(auto, target({ title: 'Auto waschen', errand: true })).kind).toBe('TASK')
  })

  it('mehrere gleichnamige: Auswahl, auch neben einer bloss ähnlichen', () => {
    const similar = target({ title: 'Ferien vorbereiten mit Lea' }, 'task-3')
    const draft = change(build(ferien, target(), target({}, 'task-2'), similar))
    expect(draft).toMatchObject({ targetState: 'AMBIGUOUS', targetId: null })
    expect(draft.candidates.map((c) => c.entityId).sort()).toEqual(['task-1', 'task-2'])
    expect(draft.flags.map((flag) => flag.code)).toEqual(['TARGET_CHOOSE'])
    expect(changeInitiallyChecked(draft)).toBe(true)
    // Eine ähnliche daneben macht das genaue Ziel nicht mehrdeutig.
    expect(change(build(ferien, target(), similar)).targetId).toBe('task-1')
  })

  it('nur ähnlicher Titel, andere Art, keine Aufgaben oder keine Suche: neue Aufgabe', () => {
    expect(build(ferien, target({ title: 'Ferien vorbereiten mit Lea' })).kind).toBe('TASK')
    const item: TargetCandidateInput = {
      ...target(),
      entityKind: 'ITEM',
      snapshot: {
        kind: 'ITEM',
        title: 'Ferien vorbereiten',
        quantity: null,
        neededBy: null,
        shops: [],
        acquired: false,
      },
    }
    expect(build(ferien, item).kind).toBe('TASK')
    expect(build(ferien).kind).toBe('TASK')
    expect(draftFromModelEntry(ferien, context()).kind).toBe('TASK')
  })

  it('Punkte zu einer Unteraufgabe landeten bei deren Elternaufgabe: nicht von selbst', () => {
    const parent = { id: 'p', title: 'Sommer planen' }
    expect(build(ferien, target({ parent })).kind).toBe('TASK')
    // Ein Ort gehört zur Unteraufgabe selbst.
    expect(build(auto, target({ title: 'Auto waschen', parent })).kind).toBe('CHANGE')
  })

  it.each<[string, Partial<DictationModelEntry>]>([
    ['Frist', { dueDate: said('2026-12-10', 'ABSOLUTE') }],
    ['Tag', { onDate: said('2026-12-10', 'ABSOLUTE') }],
    ['Uhrzeit', { startTime: saidTime('07:00', 'EXACT') }],
    ['Dauer', { durationMinutes: 30 }],
    ['Wiederholung', { recurrence: 'jeden Montag' }],
    ['Tags', { tags: ['Familie'] }],
    ['Notiz', { note: 'mit Lea' }],
    ['freier Ort', { location: 'bei Anna' }],
    ['unsichere Frist', { unsure: ['dueDate'] }],
    ['keine Punkte', { steps: [] }],
    ['nur leere Punkte', { steps: [' '] }],
    ['kein Titel', { title: '?' }],
    ['andere Art', { kind: 'EVENT' }],
  ])('%s: bleibt, was die KI sagte', (_, over) => {
    const entry = { ...ferien, ...over }
    expect(asSupplement(entry)).toBeNull()
    expect(build(entry, target()).kind).not.toBe('CHANGE')
  })

  it('unsichere Punkte und ein korrigierter Titel bleiben markiert, «Art unsicher» fällt', () => {
    const draft = change(
      build(
        {
          ...ferien,
          unsure: ['kind', 'title', 'steps'],
          recognitionFixes: [{ heard: 'Fähren', corrected: 'Ferien' }],
        },
        target(),
      ),
    )
    expect(draft.flags.map((flag) => [flag.field, flag.code])).toEqual([
      ['target', 'MODEL_UNSURE'],
      ['steps', 'MODEL_UNSURE'],
      ['target', 'RECOGNITION_FIX'],
    ])
  })

  it('der Modelleintrag der Karte bleibt die Antwort der KI', () => {
    const { cards } = buildParsedCards([ferien], context({ targets: [target()] }), () => 'c1')
    expect(cards[0]!.draft.kind).toBe('CHANGE')
    expect(cards[0]!.modelEntry).toEqual(ferien)
  })

  it('soll die Karte löschen oder erledigen, passt «wird ergänzt» nicht mehr', () => {
    const draft = change(build(ferien, target()))
    expect(hints(validateChangeDraft(draft, { today: HEUTE }))).toEqual(['TASK_EXISTS'])
    expect(hints(validateChangeDraft({ ...draft, op: 'DELETE' }, { today: HEUTE }))).toEqual([])
  })
})

describe('Zurück zu einer neuen Aufgabe', () => {
  const ctx = context()
  const start = () => ({
    draft: build(ferien, target()),
    modelEntry: ferien,
    previousDrafts: {},
  })

  it('wird neu, bleibt es bei der Neuprüfung, und der Rückweg behält Bearbeitetes', () => {
    const asNew = switchCardKind(start(), 'TASK', ctx)
    expect(asNew.draft).toMatchObject({ kind: 'TASK', title: 'Ferien vorbereiten', steps: NEU })
    const rechecked = recheckDraft(asNew.draft, {
      today: HEUTE,
      shops: SHOPS,
      tagIds: [],
      duplicateCheck: {
        relist: false,
        duplicate: {
          source: 'EXISTING',
          entityKind: 'TASK',
          entityId: 'task-1',
          label: 'Aufgabe Ferien vorbereiten',
          match: 'TITLE',
        },
      },
    })
    expect(rechecked.kind).toBe('TASK')

    const edited = {
      ...asNew,
      draft: { ...(asNew.draft as DictationTaskDraft), dueDate: '2026-12-10' },
    }
    const back = restoreChangeCard(edited, ctx)
    const draft = change(back.draft)
    // Die Frist bleibt an der neuen Aufgabe gemerkt; die Karte sagt es.
    expect(draft).toEqual({
      ...start().draft,
      hints: [
        { code: 'TASK_EXISTS', detail: null },
        { code: 'LEFT_OUT', detail: 'Frist bis Do 10.12.' },
      ],
    })
    const fewer = {
      ...back,
      draft: { ...draft, changes: { ...draft.changes, steps: ['Ladekabel'] } },
    }
    expect(switchCardKind(fewer, 'TASK', ctx).draft).toMatchObject({
      kind: 'TASK',
      dueDate: '2026-12-10',
      steps: ['Ladekabel'],
    })
    expect(switchCardKind(fewer, 'EVENT', ctx).draft).toMatchObject({
      kind: 'EVENT',
      description: '- Ladekabel',
    })
  })

  const coop = { kind: 'MATCH' as const, shopId: 'shop-coop' }
  const wetzikon = { kind: 'NEW' as const, newShop: 'Waschanlage Wetzikon' }
  type Card = Parameters<typeof switchCardKind>[0]
  const withTask = (card: Card, over: Partial<DictationTaskDraft>): Card => ({
    ...card,
    draft: { ...(card.draft as DictationTaskDraft), ...over },
  })
  const withChanges = (card: Card, over: Partial<DictationChangeDraft['changes']>): Card => {
    const draft = change(card.draft)
    return { ...card, draft: { ...draft, changes: { ...draft.changes, ...over } } }
  }

  it('was auf der neuen Aufgabe dazukam oder wegfiel, gilt auch in der Änderung', () => {
    const asNew = switchCardKind(start(), 'TASK', ctx)
    const more = restoreChangeCard(withTask(asNew, { steps: ['Pass'], places: [coop] }), ctx)
    expect(change(more.draft).changes).toMatchObject({ steps: ['Pass'], shops: [coop] })
    expect(switchCardKind(more, 'TASK', ctx).draft).toMatchObject({
      steps: ['Pass'],
      places: [coop],
    })
  })

  it('ohne Punkte (etwa als eigene Aufgaben getrennt) gibt es keinen Rückweg mehr', () => {
    const asNew = switchCardKind(start(), 'TASK', ctx)
    expect(canRestoreChange(start(), ctx)).toBe(false)
    expect(canRestoreChange(asNew, ctx)).toBe(true)
    const apart = withTask(asNew, { steps: [] })
    expect(canRestoreChange(apart, ctx)).toBe(false)
    expect(change(restoreChangeCard(apart, ctx).draft).changes.steps).toBeNull()
    // Auch nicht über eine andere Art, auf der die Punkte schon fehlen.
    expect(canRestoreChange(switchCardKind(apart, 'EVENT', ctx), ctx)).toBe(false)
  })

  it('auf dem Umweg über einen Termin gehen Punkte und Orte nicht verloren', () => {
    const entry = { ...ferien, places: ['Waschanlage Wetzikon'] }
    const card = { ...start(), draft: build(entry, target()), modelEntry: entry }
    const event = switchCardKind(card, 'EVENT', ctx)
    expect(change(restoreChangeCard(event, ctx).draft).changes).toMatchObject({ steps: NEU })
    const back = restoreChangeCard(switchCardKind(event, 'TASK', ctx), ctx)
    expect(change(back.draft).changes).toMatchObject({ steps: NEU, shops: [wetzikon] })
  })

  it('auf der Änderungskarte bearbeitete Orte gelten für die neue Aufgabe', () => {
    const entry = { ...ferien, places: ['Waschanlage Wetzikon'] }
    const card = { ...start(), draft: build(entry, target()), modelEntry: entry }
    const places = (over: Partial<DictationChangeDraft['changes']>) =>
      (switchCardKind(withChanges(card, over), 'TASK', ctx).draft as DictationTaskDraft).places
    expect(places({})).toEqual([wetzikon])
    expect(places({ shops: [coop] })).toEqual([coop])
    expect(places({ shops: null })).toEqual([])
    expect(switchCardKind(withChanges(card, { shops: [coop] }), 'EVENT', ctx).draft).toMatchObject({
      location: 'Coop',
    })
  })

  it('nach «Zu ‹…› hinzufügen»: Entferntes bleibt weg, was die Aufgabe schon hat, bleibt', () => {
    const migros = { kind: 'MATCH' as const, shopId: 'shop-migros' }
    const old = target({ places: [{ shopId: 'shop-migros', name: 'Migros' }] })
    const draft = {
      ...(draftFromModelEntry(ferien, ctx) as DictationTaskDraft),
      places: [coop, migros, wetzikon],
    }
    const added = supplementFromTask(draft, 'task-1', [candidateOf(old)], ctx)!
    const card = { draft: added, modelEntry: ferien, previousDrafts: { TASK: draft } }
    const edited = withChanges(card, { shops: [wetzikon] })
    expect(switchCardKind(edited, 'TASK', ctx).draft).toMatchObject({ places: [migros, wetzikon] })
    const without = withChanges(card, { shops: [wetzikon], removePlaces: [migros] })
    expect(switchCardKind(without, 'TASK', ctx).draft).toMatchObject({ places: [wetzikon] })
  })

  it('ein Ort, der nur das Ziel beschreibt, wird beim Rückweg keine Ergänzung', () => {
    const entry = modelEntry({
      kind: 'CHANGE',
      changeOp: 'UPDATE',
      targetKind: 'TASK',
      targetTitle: 'Ferien vorbereiten',
      targetPlace: 'Coop',
      steps: NEU,
    })
    const card = { draft: build(entry, target()), modelEntry: entry, previousDrafts: {} }
    const asNew = switchCardKind(card, 'TASK', ctx)
    expect(asNew.draft).toMatchObject({ places: [coop] })
    const back = restoreChangeCard(asNew, ctx)
    expect(back.draft).toEqual(card.draft)
    expect(switchCardKind(back, 'TASK', ctx).draft).toMatchObject({ places: [coop] })
  })
})

describe('Hinweis «Diese Aufgabe gibt es schon»', () => {
  it('fällt, wenn die Aufgabe inzwischen erledigt oder gelöscht ist', () => {
    const { draft } = recheckChange(
      change(build(ferien, target())),
      { candidates: [], targetState: 'NONE', targetId: null, targetGone: true },
      { today: HEUTE },
    )
    expect(draft.flags.map((flag) => flag.code)).toContain('TARGET_GONE')
    expect(hints(draft)).toEqual([])
  })
})

describe('supplementFromTask («Zu ‹…› hinzufügen»)', () => {
  const task = (over: Partial<DictationTaskDraft> = {}): DictationTaskDraft => ({
    ...(draftFromModelEntry(ferien, context()) as DictationTaskDraft),
    duplicate: {
      source: 'EXISTING',
      entityKind: 'TASK',
      entityId: 'task-1',
      label: 'Aufgabe Ferien vorbereiten',
      match: 'TITLE',
    },
    ...over,
  })
  const one = candidateOf(target())
  const ctx = { today: HEUTE, shops: SHOPS }

  it('nur mit Punkten oder Orten und einer bestehenden Aufgabe als Duplikat', () => {
    expect(supplementTargetOf(task())).toBe('task-1')
    expect(supplementTargetOf(task({ steps: [] }))).toBeNull()
    expect(
      supplementTargetOf(task({ steps: [], places: [{ kind: 'MATCH', shopId: 'shop-coop' }] })),
    ).toBe('task-1')
    expect(supplementTargetOf(task({ duplicate: null }))).toBeNull()
    expect(
      supplementTargetOf(task({ duplicate: { source: 'IN_DICTATION', firstEntryId: 'c1' } })),
    ).toBeNull()
  })

  it('nimmt Punkte und Orte mit und nennt, was wegbleibt', () => {
    const draft = supplementFromTask(
      task({
        dueDate: '2026-12-10',
        estimatedMinutes: 30,
        tagIds: ['tag-haus'],
        places: [{ kind: 'MATCH', shopId: 'shop-coop' }],
        flags: [
          { field: 'places', level: 'UNSURE', code: 'MODEL_UNSURE', detail: null },
          { field: 'dueDate', level: 'UNSURE', code: 'MODEL_UNSURE', detail: null },
        ],
      }),
      'task-1',
      [one],
      ctx,
    )!
    expect(draft).toMatchObject({
      targetState: 'FOUND',
      targetId: 'task-1',
      changes: { steps: NEU, shops: [{ kind: 'MATCH', shopId: 'shop-coop' }], dueDate: null },
      flags: [{ field: 'shops', code: 'MODEL_UNSURE' }],
      hints: [
        { code: 'TASK_EXISTS', detail: null },
        { code: 'LEFT_OUT', detail: 'Frist bis Do 10.12., Dauer 30 Min.' },
      ],
    })
    expect(dictationChangeDraftSchema.safeParse(draft).success).toBe(true)
  })

  it('«Kommt nicht mit» gilt, bis genau das eingetragen ist', () => {
    const source = task({ fromDate: '2026-12-08', dueDate: '2026-12-10', description: 'mit Lea' })
    const draft = supplementFromTask(source, 'task-1', [one], ctx)!
    const left = (over: Partial<DictationChangeDraft['changes']>) =>
      withLeftOut(
        { ...draft, changes: { ...draft.changes, ...over } },
        source,
        ferien,
        ctx,
      ).hints.find((hint) => hint.code === 'LEFT_OUT')?.detail
    expect(left({ title: 'Ferien' })).toBe('Frist Di 08.12. bis Do 10.12., Beschreibung')
    expect(left({ dueDate: '2026-12-10' })).toBe('Beschreibung')
    expect(left({ dueDate: '2026-12-10', noteAppend: 'mit Lea' })).toBeUndefined()
  })

  it('weitere gleichnamige: Auswahl; ähnliche zählen nicht; ohne die Aufgabe nichts', () => {
    const similar = candidateOf(target({ title: 'Ferien vorbereiten mit Lea' }, 'task-3'))
    const twin = candidateOf(target({}, 'task-2'))
    expect(supplementFromTask(task(), 'task-1', [one, similar], ctx)).toMatchObject({
      targetId: 'task-1',
      candidates: [{ entityId: 'task-1' }],
    })
    expect(supplementFromTask(task(), 'task-1', [one, twin], ctx)).toMatchObject({
      targetState: 'AMBIGUOUS',
      targetId: null,
    })
    expect(supplementFromTask(task(), 'task-1', [similar], ctx)).toBeNull()
  })
})
