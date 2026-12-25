import {
  EMPTY_MODEL_ENTRY,
  draftFromModelEntry,
  restoreChangeCard,
  sampleCardOf,
  switchCardKind,
  taskSnapshot,
  validateChangeDraft,
  type DictationChangeDraft,
  type DictationModelEntry,
  type DictationParseResponse,
  type DictationTargetCandidate,
  type DictationTaskDraft,
} from '@planner/shared'
import { describe, expect, it } from 'vitest'
import {
  emptyRecord,
  parseRecord,
  type DictationCard,
  type DictationRecord,
} from './dictation-drafts'
import { taskDraftToForm, taskFormToDraft } from './dictation-forms'
import {
  applyCommitResults,
  applyDuplicatesResponse,
  applyParseResponse,
  markPendingCommit,
  pruneSections,
} from './dictation-review'
import { finishedSamples, sampleRows, separateEntries, traceOf } from './dictation-samples'
import {
  addRefusal,
  addToTask,
  addableTarget,
  appendRow,
  droppedWaitsText,
  canUndoSplit,
  hasStep,
  losesDetails,
  moveRow,
  orderRow,
  removeRow,
  renameRow,
  splitSteps,
  splitToUndo,
  stepsOf,
  syncRows,
  undoSplit,
} from './dictation-steps'

/** «Als eigene Aufgaben» in der Prüfliste. «Heute» ist Mi 02.12.2026. */

const PARSE = '00000000-0000-4000-8000-0000000000aa'
const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const ctx = { today: '2026-12-02', shops: [] }
const model = (over: Partial<DictationModelEntry>): DictationModelEntry => ({
  ...EMPTY_MODEL_ENTRY,
  ...over,
})
const draftOf = (entry: DictationModelEntry) =>
  draftFromModelEntry(entry, {
    ...ctx,
    tags: [],
    candidates: [],
    acquiredItemNames: [],
    targets: [],
  })

const TASK = model({
  kind: 'TASK',
  title: 'Keller aufräumen',
  steps: ['Velo putzen', 'Post holen'],
})
const CHANGE = model({
  kind: 'CHANGE',
  changeOp: 'UPDATE',
  targetKind: 'TASK',
  targetTitle: 'Umzug',
  steps: ['Kartons'],
})
const MILK = model({ kind: 'PURCHASE', title: 'Milch' })

function reviewed(...entries: DictationModelEntry[]): DictationRecord {
  const response: DictationParseResponse = {
    parseId: PARSE,
    dictatedAt: '2026-12-02T08:15:00.000Z',
    today: ctx.today,
    truncated: false,
    discarded: 0,
    usedToday: 1,
    dailyLimit: 50,
    cards: entries.map((entry, index) => ({
      entryId: id(index + 1),
      draft: draftOf(entry),
      modelEntry: entry,
    })),
  }
  const base = emptyRecord('w1')
  const section = {
    sectionId: 's1',
    text: 'Text',
    parseId: PARSE,
    parseIdSent: true,
    dictatedAt: response.dictatedAt,
    state: 'PARSING' as const,
    lastError: null,
  }
  return applyParseResponse({ ...base, sections: [section] }, 's1', response)
}
function split(record: DictationRecord, entryId = id(1)) {
  let n = 50
  return splitSteps(record, entryId, () => id((n += 1)), ctx)!
}
const created = (entryId: string) => ({
  entryId,
  status: 'CREATED' as const,
  kind: 'TASK' as const,
  id: `t-${entryId}`,
  createdShopIds: [],
  noop: false,
  undoable: false,
  error: null,
})

describe('splitSteps', () => {
  it('macht aus jedem Punkt eine angehakte Aufgabe hinter der Karte', () => {
    const result = split(reviewed(TASK, MILK))
    expect(
      result.record.cards.map((card) => [card.draft.kind, card.draft.title, card.checked]),
    ).toEqual([
      ['TASK', 'Keller aufräumen', true],
      ['TASK', 'Velo putzen', true],
      ['TASK', 'Post holen', true],
      ['ITEM', 'Milch', true],
    ])
    expect(stepsOf(result.record.cards[0]!.draft)).toEqual([])
    // Der Vermerk überlebt das Speichern auf dem Gerät.
    const stored = parseRecord(JSON.parse(JSON.stringify(result.record)))
    expect(stored?.cards.map((card) => card.splitFrom)).toEqual([
      undefined,
      id(1),
      id(1),
      undefined,
    ])
  })

  it('eine Änderung, die nur Punkte anhängt, fällt weg; mit einer Notiz bleibt sie', () => {
    expect(split(reviewed(CHANGE)).record.cards.map((card) => card.draft.title)).toEqual([
      'Kartons',
    ])
    const more = split(reviewed({ ...CHANGE, note: 'eilt' })).record.cards
    expect(more[0]!.draft).toMatchObject({ changes: { steps: null, noteAppend: 'eilt' } })
    expect(more).toHaveLength(2)
  })

  it('ohne Punkte gibt es nichts zu trennen', () => {
    expect(splitSteps(reviewed(MILK), id(1), () => 'x', ctx)).toBeNull()
  })

  it('«Rückgängig» stellt die Karte an ihrem Platz wieder her', () => {
    for (const entries of [
      [TASK, MILK],
      [CHANGE, MILK],
    ]) {
      const before = reviewed(...entries)
      const result = split(before)
      const undone = undoSplit(result.record, result, ctx)!
      expect(undone.cards).toEqual(before.cards)
      expect(undone.splits).toEqual([])
    }
  })

  it('zurück behält, was seither an der Hauptkarte und an den Titeln geändert wurde', () => {
    const { record, ...one } = split(reviewed(TASK, MILK))
    const cards = record.cards.map((card): DictationCard => {
      const draft = card.draft as DictationTaskDraft
      if (card.entryId === id(1)) {
        return { ...card, draft: { ...draft, title: 'Keller räumen', dueDate: '2026-12-10' } }
      }
      return card.entryId === one.added[0]
        ? { ...card, draft: { ...draft, title: 'Velo ölen' } }
        : card
    })
    expect(undoSplit({ ...record, cards }, one, ctx)?.cards[0]?.draft).toMatchObject({
      title: 'Keller räumen',
      dueDate: '2026-12-10',
      steps: ['Velo ölen', 'Post holen'],
    })
    // Eine entfernte Karte kommt nicht wieder, eine andere Art trägt keine Punkte.
    const without = cards.filter((card) => card.entryId !== one.added[0])
    expect(stepsOf(undoSplit({ ...record, cards: without }, one, ctx)!.cards[0]!.draft)).toEqual([
      'Post holen',
    ])
    const milk = cards.map((card) =>
      card.entryId === id(1) ? { ...card, draft: draftOf(MILK) } : card,
    )
    expect(undoSplit({ ...record, cards: milk }, one, ctx)).toBeNull()
  })

  it('zusammenfassen geht auch nach einem Neuladen, angeboten an der ersten Karte', () => {
    const before = reviewed(TASK, MILK)
    const { added, record } = split(before)
    const stored = parseRecord(JSON.parse(JSON.stringify(record)))!
    expect(added.map((entryId) => splitToUndo(stored, entryId) !== null)).toEqual([true, false])
    expect(splitToUndo(stored, id(1))).toBeNull()
    const found = splitToUndo(stored, added[0]!)!
    expect(undoSplit(stored, found, ctx)?.cards.map((card) => card.draft)).toEqual(
      before.cards.map((card) => card.draft),
    )
    expect(losesDetails(stored, found)).toBe(false)
    const dated = stored.cards.map((card) =>
      card.entryId === added[1]
        ? { ...card, draft: { ...(card.draft as DictationTaskDraft), dueDate: '2026-12-10' } }
        : card,
    )
    expect(losesDetails({ ...stored, cards: dated }, found)).toBe(true)
  })

  it('nicht mehr, wenn eine der Karten schon übernommen oder unterwegs ist', () => {
    const result = split(reviewed(TASK))
    const sent = applyCommitResults(result.record, [created(result.added[0]!)]).record
    expect(undoSplit(sent, result, ctx)).toBeNull()
    expect(undoSplit(markPendingCommit(result.record, result.added), result, ctx)).toBeNull()
  })
})

describe('Hinweis «… eigene Aufgaben · Rückgängig»', () => {
  it('gilt nur, solange sich das Trennen zurücknehmen lässt', () => {
    const result = split(reviewed(TASK, MILK))
    const { record } = result
    expect(canUndoSplit(record, result)).toBe(true)
    // Zusammengefasst, danach nochmals getrennt: Der alte Hinweis bleibt ungültig.
    const joined = undoSplit(record, result, ctx)!
    expect(canUndoSplit(joined, result)).toBe(false)
    let n = 70
    const again = splitSteps(joined, id(1), () => id((n += 1)), ctx)!
    expect([canUndoSplit(again.record, result), canUndoSplit(again.record, again)]).toEqual([
      false,
      true,
    ])
    // Unterwegs, übernommen, ausgeblendet, neu aufgeteilt.
    expect(canUndoSplit(markPendingCommit(record, result.added), result)).toBe(false)
    const sent = applyCommitResults(record, result.added.map(created)).record
    expect(canUndoSplit(sent, result)).toBe(false)
    expect(canUndoSplit({ ...record, cards: [] }, result)).toBe(false)
    expect(canUndoSplit({ ...record, sections: [] }, result)).toBe(false)
  })

  it('ein Trennen im Getrennten ist mit dem äusseren erledigt: spätes «Rückgängig» ändert nichts', () => {
    const outer = split(reviewed(TASK))
    const [first] = outer.added
    const cards = outer.record.cards.map((card) =>
      card.entryId === first
        ? { ...card, draft: { ...(card.draft as DictationTaskDraft), steps: ['Kette ölen'] } }
        : card,
    )
    let n = 80
    const inner = splitSteps({ ...outer.record, cards }, first!, () => id((n += 1)), ctx)!
    expect(canUndoSplit(inner.record, inner)).toBe(true)
    const joined = undoSplit(inner.record, outer, ctx)!
    expect(joined.cards.map((card) => card.draft.title)).toEqual(['Keller aufräumen', 'Kette ölen'])
    expect(canUndoSplit(joined, inner)).toBe(false)
    expect(undoSplit(joined, inner, ctx)).toBeNull()
  })
})

describe('«Zu ‹…› hinzufügen»', () => {
  const target: DictationTargetCandidate = {
    entityKind: 'TASK',
    entityId: 'keller',
    label: 'Aufgabe Keller aufräumen',
    score: 1,
    before: taskSnapshot({
      title: 'Keller aufräumen',
      earliestStartAt: null,
      latestEndAt: null,
      estimatedMinutes: null,
      statusCategory: 'OPEN',
    }),
  }
  const doubled = (): DictationCard => {
    const [card] = reviewed(TASK).cards
    return {
      ...card!,
      checked: false,
      draft: {
        ...(card!.draft as DictationTaskDraft),
        dueDate: '2026-12-10',
        duplicate: {
          source: 'EXISTING',
          entityKind: 'TASK',
          entityId: 'keller',
          label: target.label,
          match: 'TITLE',
        },
      },
    }
  }

  it('wird eine angehakte Änderung; der Rückweg stellt die Aufgabe her und bietet nicht zweimal an', () => {
    const card = doubled()
    expect(addableTarget(card)).toBe('keller')
    const added = addToTask(card, 'keller', [target], ctx)!
    expect(added).toMatchObject({
      checked: true,
      draft: { kind: 'CHANGE', targetId: 'keller', changes: { steps: TASK.steps, dueDate: null } },
      modelEntry: { kind: 'TASK' },
    })
    expect(addableTarget(added)).toBeNull()
    expect(addToTask(card, 'keller', [], ctx)).toBeNull()

    // Auch nach einem Neuladen.
    const stored = parseRecord(JSON.parse(JSON.stringify({ ...reviewed(TASK), cards: [added] })))!
      .cards[0]!
    const back = switchCardKind(stored, 'TASK', { ...ctx, tags: [] })
    expect(back.draft).toMatchObject({ kind: 'TASK', dueDate: '2026-12-10', steps: TASK.steps })
    const again = { ...back, draft: card.draft }
    expect(addableTarget(again)).toBeNull()
    expect(restoreChangeCard(again, ctx).draft).toEqual(added.draft)
  })

  it('gibt es nichts zu ergänzen, bleibt die Karte, mit einem Grund', () => {
    const refusal = (draft: Partial<DictationTaskDraft>, before: object) => {
      const card = doubled()
      const added = addToTask(
        { ...card, draft: { ...(card.draft as DictationTaskDraft), ...draft } },
        'keller',
        [{ ...target, before: { ...target.before, ...before } as typeof target.before }],
        { ...ctx, shops: [{ id: 'coop', name: 'Coop' }] },
      )!
      return addRefusal(added.draft)
    }
    const places = [{ kind: 'MATCH' as const, shopId: 'coop' }]
    const all = '«Keller aufräumen» hat das alles schon.'
    expect(refusal({}, {})).toBeNull()
    expect(refusal({}, { openSteps: TASK.steps })).toBe(all)
    expect(refusal({ steps: [], places }, { places: [{ shopId: 'coop', name: 'Coop' }] })).toBe(all)
    expect(refusal({ steps: [], places }, { errand: true })).toContain('Einkaufsgang')
    // Die Punkte gingen: Die Karte zeigt rot, dass der Ort weg muss.
    expect(refusal({ places }, { errand: true })).toBeNull()
  })

  it('aufbewahrt: Vorschlag Aufgabe, übernommen Änderung', () => {
    const record = reviewed(TASK)
    const added = addToTask(doubled(), 'keller', [target], ctx)!
    const { record: done } = applyCommitResults({ ...record, cards: [added] }, [
      { ...created(id(1)), status: 'CHANGED', id: 'keller' },
    ])
    const [request] = finishedSamples(done, pruneSections({ ...done, cards: [] }), {
      flaggedOnly: false,
    })
    expect(request?.cards[0]).toMatchObject({
      modelEntry: { kind: 'TASK' },
      proposed: { kind: 'TASK' },
      adopted: { kind: 'CHANGE', op: 'UPDATE', target: { entityId: 'keller' } },
    })
  })
})

describe('Trennen und Zurück mit Reihenfolge', () => {
  const LAUNDRY = model({
    kind: 'TASK',
    title: 'Wäsche waschen',
    steps: ['Füllen', 'In den Trockner', 'Falten'],
    stepsInOrder: true,
    stepWaits: [90, 120, 0],
  })
  const chain = { steps: LAUNDRY.steps, stepAfter: [null, 90, 120] }
  const taskOf = (record: DictationRecord | null, index = 0) =>
    record!.cards[index]!.draft as DictationTaskDraft
  const patch = (record: DictationRecord, entryId: string, over: Partial<DictationTaskDraft>) => ({
    ...record,
    cards: record.cards.map((card) =>
      card.entryId === entryId
        ? { ...card, draft: { ...(card.draft as DictationTaskDraft), ...over } }
        : card,
    ),
  })

  it('getrennte Karten tragen keine, «Rückgängig» stellt sie wieder her', () => {
    const before = reviewed(LAUNDRY)
    expect(taskOf(before)).toMatchObject(chain)
    const result = split(before)
    expect(taskOf(result.record)).toMatchObject({ steps: [], stepAfter: [] })
    expect(result.added).toHaveLength(3)
    expect(undoSplit(result.record, result, ctx)!.cards).toEqual(before.cards)
    // Auch nach einem Neuladen.
    const stored = parseRecord(JSON.parse(JSON.stringify(result.record)))!
    expect(taskOf(undoSplit(stored, splitToUndo(stored, result.added[0]!)!, ctx))).toMatchObject(
      chain,
    )
  })

  it('umbenannt behält, weggelassen überbrückt, später Ergänztes kommt lose ans Ende', () => {
    const result = split(reviewed(LAUNDRY))
    const [, second, third] = result.added
    const renamed = patch(result.record, third!, { title: 'Zusammenlegen' })
    const without = { ...renamed, cards: renamed.cards.filter((c) => c.entryId !== second) }
    const more = patch(without, id(1), { steps: ['Bügeln'] })
    expect(taskOf(undoSplit(more, result, ctx))).toMatchObject({
      steps: ['Füllen', 'Zusammenlegen', 'Bügeln'],
      stepAfter: [null, 90, null],
    })
  })

  it('Schritte einer getrennten Karte folgen ihrer Zeile, die nächste wird lose', () => {
    const result = split(reviewed(LAUNDRY))
    const own = patch(result.record, result.added[0]!, {
      steps: ['Sortieren', 'Einräumen'],
      stepAfter: [null, 0],
    })
    expect(taskOf(undoSplit(own, result, ctx))).toMatchObject({
      steps: ['Füllen', 'Sortieren', 'Einräumen', 'In den Trockner', 'Falten'],
      stepAfter: [null, null, 0, null, 120],
    })
  })

  it('Hinweise zu Wartezeiten gehen und kommen mit den Schritten', () => {
    const before = reviewed({ ...LAUNDRY, stepWaits: [90, 0, 30] })
    expect(taskOf(before).hints.map((hint) => hint.code)).toEqual(['WAITS_DROPPED'])
    const result = split(before)
    expect(taskOf(result.record).hints).toEqual([])
    expect(taskOf(undoSplit(result.record, result, ctx)).hints).toEqual(taskOf(before).hints)
  })

  it('zurückgeholte Schritte schalten eine inzwischen gewählte Vorlage aus', () => {
    const result = split(reviewed(LAUNDRY))
    const template = { id: 'v', name: 'Wäsche', stepCount: 3, use: true }
    const chosen = patch(result.record, id(1), { template })
    expect(taskOf(undoSplit(chosen, result, ctx)).template).toMatchObject({ use: false })
  })

  it('eine Hauptkarte von vor P4 ist ganz lose', () => {
    const old = JSON.parse(JSON.stringify(split(reviewed(TASK)).record))
    delete old.splits[0].original.draft.stepAfter
    const stored = parseRecord(old)!
    expect(taskOf(undoSplit(stored, stored.splits![0]!, ctx))).toMatchObject({
      steps: TASK.steps,
      stepAfter: [],
    })
  })
})

describe('Zeilen des Felds', () => {
  const linesOf = (...titles: string[]) => titles.map((title) => ({ title, after: null }))
  const rowsOf = (...titles: string[]) => {
    let n = 0
    return syncRows([], linesOf(...titles), () => (n += 1))
  }
  const chained = () => orderRow(orderRow(rowsOf('A', 'B', 'C'), 2, 90), 3, 120)
  it('zweimal dieselbe Zeile entfernen löscht genau einen Punkt', () => {
    const rows = rowsOf('Pass', 'Koffer', 'Katze')
    const once = removeRow(rows, rows[0]!.id)
    expect(removeRow(once, rows[0]!.id).map((row) => row.title)).toEqual(['Koffer', 'Katze'])
  })
  it('behält die Kennungen gleicher Texte und erkennt gleiche Namen', () => {
    const rows = rowsOf('Pass', 'Koffer')
    expect(syncRows(rows, linesOf('Koffer', 'Neu'), () => 9)).toEqual([
      { id: 2, title: 'Koffer', after: null },
      { id: 9, title: 'Neu', after: null },
    ])
    expect(renameRow(rows, 2, 'Tasche').map((row) => row.title)).toEqual(['Pass', 'Tasche'])
    expect(hasStep(rows, 'pass')).toBe(true)
    expect(hasStep(rows, 'pass', 1)).toBe(false)
  })
  it('entfernen überbrückt, umbenennen behält die Abhängigkeit', () => {
    expect(removeRow(chained(), 2)).toEqual([
      { id: 1, title: 'A', after: null },
      { id: 3, title: 'C', after: 90 },
    ])
    expect(removeRow(chained(), 1).map((row) => row.after)).toEqual([null, 120])
    expect(renameRow(chained(), 2, 'Neu')[1]).toEqual({ id: 2, title: 'Neu', after: 90 })
  })
  it('verschieben nimmt die Kennung mit und nennt eine entfallene Wartezeit', () => {
    expect(moveRow(chained(), 2, 'down')).toEqual({
      rows: [
        { id: 1, title: 'A', after: null },
        { id: 3, title: 'C', after: 90 },
        { id: 2, title: 'B', after: 0 },
      ],
      droppedWaitsAfter: ['B'],
    })
    for (const [row, direction] of [
      [1, 'up'],
      [3, 'down'],
      [9, 'up'],
    ] as const) {
      expect(moveRow(chained(), row, direction)).toEqual({
        rows: chained(),
        droppedWaitsAfter: [],
      })
    }
  })
  it('die Meldung nennt jede entfallene Wartezeit', () => {
    expect(droppedWaitsText([])).toBeNull()
    expect(droppedWaitsText(['A'])).toBe('Wartezeit nach «A» entfällt.')
    expect(droppedWaitsText(['A', 'B', 'C'])).toBe('Wartezeiten nach «A», «B» und «C» entfallen.')
  })
  it('ergänzen verlängert eine Kette, sonst kommt der Schritt lose dazu', () => {
    expect(appendRow(chained(), 4, 'D').at(-1)).toEqual({ id: 4, title: 'D', after: 0 })
    expect(appendRow(rowsOf('A', 'B'), 4, 'D').at(-1)).toEqual({ id: 4, title: 'D', after: null })
  })
})

describe('Aus einer Änderung eine neue Aufgabe', () => {
  const found = (entityId: string) => ({
    results: [
      {
        entryId: id(1),
        relist: false,
        template: null,
        duplicate: {
          source: 'EXISTING' as const,
          entityKind: 'TASK' as const,
          entityId,
          label: 'Aufgabe Umzug',
          match: 'TITLE' as const,
        },
      },
    ],
  })
  it('ein schon gezeigter Kandidat nimmt den Haken nicht, ein anderer gleicher Eintrag schon', () => {
    const base = reviewed(CHANGE)
    const [card] = base.cards
    const change = card!.draft as DictationChangeDraft
    const seen = { ...change, candidates: [{ entityId: 'a' }, { entityId: 'b' }] }
    const cards = [
      {
        ...card!,
        draft: draftOf({ ...TASK, title: 'Umzug' }),
        previousDrafts: { CHANGE: seen as DictationChangeDraft },
        checked: true,
      },
    ]
    const after = (entityId: string) =>
      applyDuplicatesResponse({ ...base, cards }, found(entityId), { ...ctx, tagIds: [] }).cards[0]
    expect(after('b')).toMatchObject({ checked: true, lostCheck: false })
    expect(after('c')).toMatchObject({ checked: false, lostCheck: true })
  })
})

describe('Aufbewahren und Anzeigen', () => {
  const finish = (record: DictationRecord) =>
    finishedSamples(record, pruneSections({ ...record, cards: [] }), { flaggedOnly: false })

  it('getrennt Übernommenes zählt zur ursprünglichen Karte, auch wenn diese wegfiel', () => {
    const result = split(reviewed(CHANGE))
    const { record } = applyCommitResults(result.record, result.added.map(created))
    const [request] = finish(record)
    expect(request?.cards[0]).toMatchObject({
      adopted: null,
      separate: [{ kind: 'TASK', title: 'Kartons' }],
    })
    const card = sampleCardOf(request!.cards[0]!, new Map())
    expect(card.result).toBe('EDITED')
    expect(separateEntries(card)).toEqual(['Kartons (Aufgabe)'])
  })

  it('ist ungewiss, ob ein getrennter Punkt angelegt wurde, wird nichts gemeldet', () => {
    const result = split(reviewed(CHANGE))
    expect(finish(markPendingCommit(result.record, result.added))).toEqual([])
  })

  it('weggelassen, weil es die Aufgabe oder die Punkte schon gibt: kein Fehler der KI', () => {
    const base = reviewed(CHANGE)
    const [card] = base.cards
    const change = card!.draft as DictationChangeDraft
    const duplicate = (draft: DictationChangeDraft) =>
      finish({ ...base, cards: [{ ...card!, draft }] })[0]!.cards[0]!.duplicate
    expect(duplicate(change)).toBe(false)
    expect(duplicate({ ...change, hints: [{ code: 'TASK_EXISTS', detail: null }] })).toBe(true)
    const flag = { field: 'steps', level: 'INVALID', code: 'STEPS_EXIST', detail: null } as const
    expect(duplicate({ ...change, flags: [flag] })).toBe(true)
  })

  it('zeigt Unteraufgaben als eigene Zeile', () => {
    const [trace] = traceOf([{ entryId: id(1), draft: draftOf(TASK), modelEntry: TASK }])
    const rows = sampleRows(sampleCardOf(trace!, new Map()), ctx.today)
    expect(rows.find((row) => row.field === 'steps')).toMatchObject({
      label: 'Schritte',
      proposed: 'Velo putzen, Post holen',
    })
  })
})

describe('Details und ältere Karten', () => {
  it('der Dialog «Details …» behält die Unteraufgaben', () => {
    const draft = draftOf(TASK) as DictationTaskDraft
    const back = taskFormToDraft(taskDraftToForm(draft), draft)
    expect(back).toMatchObject({ ok: true, draft: { steps: TASK.steps } })
  })

  it('eine gespeicherte Prüfliste ohne das Feld bleibt lesbar', () => {
    const record = JSON.parse(JSON.stringify(reviewed(TASK, CHANGE)))
    for (const card of record.cards) {
      delete card.draft.steps
      delete card.draft.changes?.steps
      delete card.modelEntry.steps
    }
    for (const card of record.sections[0].trace) delete card.separate
    const read = parseRecord(record)!
    expect(read.cards).toHaveLength(2)
    expect(read.sections[0]!.trace).toHaveLength(2)
    expect(read.cards.map((card) => stepsOf(card.draft))).toEqual([[], []])
    const change = read.cards[1]!.draft as DictationChangeDraft
    expect(validateChangeDraft(change).changes.steps).toBeNull()
  })
})
