import {
  ackOf,
  DICTATION_ERROR_CODES,
  EMPTY_CHANGE_VALUES,
  taskSnapshot,
  validateChangeDraft,
  EMPTY_MODEL_ENTRY,
  type DictationChangeDraft,
  type DictationEventDraft,
  type DictationUndoResultDto,
  type DictationChangeNoticeDraft,
  type DictationDraft,
  type DictationFlag,
  type DictationItemDraft,
  type DictationModelEntry,
  type DictationParseResponse,
  type DictationTaskDraft,
} from '@planner/shared'
import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/client'
import {
  emptyRecord,
  parseRecord,
  type DictationCard,
  type DictationRecord,
} from './dictation-drafts'
import {
  applyCommitResults,
  applyDuplicatesResponse,
  applyParseFailure,
  applyParseResponse,
  applyTargetsResponse,
  answerNotice,
  applyTemplateAnswer,
  askName,
  askOptionName,
  asksOf,
  cardsFromParse,
  checkedCount,
  clearPendingCommit,
  commitBatches,
  commitCount,
  commitNotice,
  commitRequestOf,
  emptyTally,
  errandsOf,
  type CommitTally,
  commitSurelyRejected,
  draftPatch,
  markPendingCommit,
  parseFailureOf,
  pendingCommitCards,
  DICTATION_QUEUE_EXPIRED,
  sectionDayOf,
  dictationErrorMessage,
  duplicatesRequestOf,
  errorAction,
  firstAttentionCard,
  hasOpenQuestion,
  changeHintTexts,
  askedShopIndex,
  DICTATION_KIND_LABELS,
  hintText,
  isRed,
  openNote,
  openNoteText,
  orderBySection,
  pruneSections,
  returnToField,
  sectionHeading,
  sendableCards,
  shouldCloseRecord,
  showUsage,
  targetDetails,
  targetsRequestOf,
  toggleCard,
  undoNotice,
} from './dictation-review'

/**
 * Die reine Prüflisten-Logik mit von Hand gebauten Entwürfen. «Heute» ist
 * Mi 02.12.2026.
 *
 * Ein Teil davon ruft Funktionen aus `/shared`, die Paket S1 baut
 * (`ackOf`, `reconcileReview`, `recheckDraft`, `formatDictationDay`). Solange
 * dort nur die Stubs stehen, laufen diese Fälle nicht (`describe.runIf`);
 * sobald S1 gelandet ist, laufen sie mit.
 */
function isBuilt(probe: () => unknown): boolean {
  try {
    probe()
    return true
  } catch (error) {
    return !(error instanceof Error && error.message === 'Diktat: noch nicht gebaut')
  }
}

const NOW = new Date('2026-12-02T10:00:00.000Z')

const date = { value: '', basis: 'NONE' as const, weekday: 0, offset: 0 }
const time = { value: '', basis: 'NONE' as const }

function modelEntry(overrides: Partial<DictationModelEntry> = {}): DictationModelEntry {
  return {
    kind: 'TASK',
    title: 'Milch',
    fragment: 'Milch',
    unsure: [],
    recognitionFixes: [],
    tags: [],
    note: '',
    recurrence: '',
    dueDate: date,
    onDate: date,
    fromDate: date,
    date,
    endDate: date,
    startTime: time,
    endTime: time,
    durationMinutes: 0,
    allDay: false,
    showAsFree: false,
    location: '',
    quantity: '',
    places: [],
    neededBy: date,
    shipmentType: 'NONE',
    merchant: '',
    pickupPlace: '',
    tracking: '',
    expectedOn: date,
    pickupUntil: date,
    sendBy: date,
    changeOp: 'NONE',
    targetKind: 'NONE',
    targetTitle: '',
    targetPlace: '',
    removePlaces: [],
    steps: [],
    stepsInOrder: false,
    stepWaits: [],
    shiftMinutes: 0,
    targetDate: date,
    targetTime: time,
    ...overrides,
  }
}

function taskDraft(overrides: Partial<DictationTaskDraft> = {}): DictationTaskDraft {
  return {
    kind: 'TASK',
    title: 'Steuererklaerung abschicken',
    fragment: 'bis Freitag die Steuererklaerung abschicken',
    flags: [],
    hints: [],
    duplicate: null,
    description: null,
    fromDate: null,
    dueDate: '2026-12-04',
    estimatedMinutes: null,
    places: [],
    steps: [],
    stepAfter: [],
    template: null,
    errands: [],
    tagIds: [],
    ...overrides,
  }
}

function itemDraft(overrides: Partial<DictationItemDraft> = {}): DictationItemDraft {
  return {
    kind: 'ITEM',
    title: 'Milch',
    fragment: 'Milch beim Coop',
    flags: [],
    hints: [],
    duplicate: null,
    quantity: null,
    note: null,
    neededBy: null,
    shops: [],
    relist: false,
    ...overrides,
  }
}

function notice(): DictationChangeNoticeDraft {
  return {
    kind: 'CHANGE_NOTICE',
    title: 'Zahnarzt verschieben',
    fragment: 'verschieb den Zahnarzt',
  }
}

const red: DictationFlag = { field: 'endTime', level: 'INVALID', code: 'END_MISSING', detail: null }
const past: DictationFlag = { field: 'dueDate', level: 'PAST', code: 'PAST', detail: null }
const yellow: DictationFlag = {
  field: 'date',
  level: 'UNSURE',
  code: 'SAME_WEEKDAY',
  detail: null,
}

let counter = 0
function card(draft: DictationDraft, overrides: Partial<DictationCard> = {}): DictationCard {
  counter += 1
  return {
    entryId: `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`,
    sectionId: 's1',
    draft,
    modelEntry: modelEntry(),
    previousDrafts: {},
    checked: draft.kind !== 'CHANGE_NOTICE',
    duplicateAck: null,
    lostCheck: false,
    lastError: null,
    ...overrides,
  }
}

function record(cards: DictationCard[], overrides: Partial<DictationRecord> = {}): DictationRecord {
  return {
    ...emptyRecord('w1', NOW),
    sections: [
      {
        sectionId: 's1',
        text: 'Diktat eins',
        parseId: 'p1',
        parseIdSent: true,
        dictatedAt: '2026-12-02T09:00:00.000Z',
        state: 'REVIEW',
        lastError: null,
      },
    ],
    cards,
    ...overrides,
  }
}

function parseResponse(overrides: Partial<DictationParseResponse> = {}): DictationParseResponse {
  return {
    parseId: 'p2',
    dictatedAt: '2026-12-02T09:30:00.000Z',
    today: '2026-12-02',
    cards: [],
    truncated: false,
    discarded: 0,
    usedToday: 1,
    dailyLimit: 50,
    ...overrides,
  }
}

// ── Ohne S1 ─────────────────────────────────────────────────────────────────

describe('Prüfliste: Haken und Senden', () => {
  it('eine Duplikat-Karte startet ohne Haken, eine Hinweiskarte ebenso', () => {
    const response = parseResponse({
      cards: [
        { entryId: 'a', draft: taskDraft(), modelEntry: modelEntry() },
        {
          entryId: 'b',
          draft: taskDraft({
            duplicate: {
              source: 'EXISTING',
              entityKind: 'TASK',
              entityId: 't1',
              label: 'Aufgabe Steuererklaerung abschicken, bis Fr 04.12.',
              match: 'TITLE',
            },
          }),
          modelEntry: modelEntry(),
        },
        { entryId: 'c', draft: notice(), modelEntry: modelEntry({ kind: 'CHANGE' }) },
      ],
    })
    const section = record([]).sections[0]!
    const cards = cardsFromParse(section, response)
    expect(cards.map((c) => [c.entryId, c.checked])).toEqual([
      ['a', true],
      ['b', false],
      ['c', false],
    ])
    expect(
      cards.every((c) => c.sectionId === 's1' && !c.lostCheck && c.duplicateAck === null),
    ).toBe(true)
  })

  it('0 angehakt und nur Hinweiskarten ergeben checkedCount 0', () => {
    expect(checkedCount([])).toBe(0)
    expect(checkedCount([card(notice()), card(notice(), { checked: true })])).toBe(0)
    expect(checkedCount([card(taskDraft(), { checked: false }), card(notice())])).toBe(0)
    expect(checkedCount([card(taskDraft()), card(itemDraft())])).toBe(2)
  })

  it('rot ist INVALID oder PAST, gelb nicht', () => {
    expect(isRed(taskDraft({ flags: [red] }))).toBe(true)
    expect(isRed(taskDraft({ flags: [past] }))).toBe(true)
    expect(isRed(taskDraft({ flags: [yellow] }))).toBe(false)
    expect(isRed(notice())).toBe(false)
  })

  it('rote Karten, Karten ohne Haken und Hinweiskarten werden nicht gesendet', () => {
    const ok = card(taskDraft())
    const redCard = card(taskDraft({ flags: [red] }))
    const unchecked = card(itemDraft(), { checked: false })
    const hint = card(notice(), { checked: true })
    const untyped = card({
      kind: 'UNTYPED',
      title: 'Versicherung',
      fragment: 'wegen der Versicherung',
      flags: [],
      hints: [],
      duplicate: null,
    })
    expect(sendableCards([ok, redCard, unchecked, hint, untyped])).toEqual([ok])
  })

  it('der Rumpf für commit trägt die Zeit des Diktats jeder Karte, ohne Hinweiskarten', () => {
    const first = card(taskDraft())
    const second = card(itemDraft(), { sectionId: 's2' })
    const base = record([first, second, card(notice())])
    const rec: DictationRecord = {
      ...base,
      sections: [
        ...base.sections,
        {
          sectionId: 's2',
          text: 'Diktat zwei',
          parseId: 'p2',
          parseIdSent: true,
          dictatedAt: '2026-12-02T09:30:00.000Z',
          state: 'REVIEW',
          lastError: null,
        },
      ],
    }
    const request = commitRequestOf(rec, rec.cards, [])
    expect(request.dictationId).toBe(rec.dictationId)
    expect(request.entries.map((e) => [e.entryId, e.dictatedAt, e.draft.kind])).toEqual([
      [first.entryId, '2026-12-02T09:00:00.000Z', 'TASK'],
      [second.entryId, '2026-12-02T09:30:00.000Z', 'ITEM'],
    ])
  })

  it('duplicates prüft alle übernehmbaren Karten, angehakt oder nicht', () => {
    const shipment = card({
      kind: 'SHIPMENT',
      title: 'Paket',
      fragment: 'das Paket mit der Nummer',
      flags: [],
      hints: [],
      duplicate: null,
      shipmentType: 'EXPECTED',
      merchant: null,
      pickupPlace: null,
      expectedOn: '2026-12-04',
      pickupUntil: null,
      sendBy: null,
      tracking: '99 00 1234 5678',
      note: null,
      planTask: false,
    })
    const unchecked = card(itemDraft(), { checked: false })
    const request = duplicatesRequestOf([shipment, unchecked, card(notice())])
    expect(request?.entries).toEqual([
      {
        entryId: shipment.entryId,
        kind: 'SHIPMENT',
        title: 'Paket',
        tracking: '99 00 1234 5678',
      },
      { entryId: unchecked.entryId, kind: 'ITEM', title: 'Milch' },
    ])
    expect(duplicatesRequestOf([card(notice())])).toBeNull()
  })
})

describe('Prüfliste: nach dem Übernehmen', () => {
  it('gespeicherte Karten verschwinden, gescheiterte bleiben mit dem Grund', () => {
    const saved = card(taskDraft())
    const relisted = card(itemDraft())
    const failed = card(itemDraft({ title: 'Brot' }))
    const untouched = card(itemDraft({ title: 'Eier' }), { checked: false })
    const result = applyCommitResults(record([saved, relisted, failed, untouched]), [
      {
        entryId: saved.entryId,
        status: 'CREATED',
        kind: 'TASK',
        id: 'task-1',
        createdShopIds: [],
        noop: false,
        undoable: false,
        error: null,
      },
      {
        entryId: relisted.entryId,
        status: 'RELISTED',
        kind: 'ITEM',
        id: 'item-1',
        createdShopIds: [],
        noop: false,
        undoable: false,
        error: null,
      },
      {
        entryId: failed.entryId,
        status: 'FAILED',
        kind: null,
        id: null,
        createdShopIds: [],
        noop: false,
        undoable: false,
        error: { code: 'SHOP_DELETED', message: 'Ort gelöscht', path: 'shops' },
      },
    ])
    expect(result.created).toBe(1)
    expect(result.relisted).toBe(1)
    expect(result.failed).toBe(1)
    expect(result.record.cards.map((c) => c.entryId)).toEqual([failed.entryId, untouched.entryId])
    expect(result.record.cards[0]!.lastError).toEqual({ message: 'Ort gelöscht', path: 'shops' })
    expect(result.record.committed).toEqual({
      [saved.entryId]: { kind: 'TASK', id: 'task-1' },
      [relisted.entryId]: { kind: 'ITEM', id: 'item-1' },
    })
  })

  it('der Datensatz geht erst, wenn nichts Angehaktes übrig ist', () => {
    const open = card(taskDraft())
    expect(shouldCloseRecord(record([open]))).toBe(false)
    // Eine angehakte rote Karte wurde nicht gesendet und hält die Liste offen.
    expect(shouldCloseRecord(record([card(taskDraft({ flags: [red] }))]))).toBe(false)
    // Karten ohne Haken und Hinweiskarten fallen beim Schliessen weg.
    expect(shouldCloseRecord(record([card(itemDraft(), { checked: false }), card(notice())]))).toBe(
      true,
    )
    expect(shouldCloseRecord(record([]))).toBe(true)
  })

  it('eine Karte mit verlorenem Haken hält die Prüfliste offen', () => {
    expect(
      shouldCloseRecord(record([card(itemDraft(), { checked: false, lostCheck: true })])),
    ).toBe(false)
  })

  it('ein Diktat, das noch aufgeteilt wird oder noch Text hat, hält die Prüfliste offen', () => {
    const base = record([])
    const section = base.sections[0]!
    expect(shouldCloseRecord({ ...base, sections: [{ ...section, state: 'PARSING' }] })).toBe(false)
    expect(
      shouldCloseRecord({ ...base, sections: [{ ...section, state: 'DRAFT', text: 'Milch' }] }),
    ).toBe(false)
    expect(
      shouldCloseRecord({ ...base, sections: [{ ...section, state: 'DRAFT', text: '  ' }] }),
    ).toBe(true)
  })

  it('Hinweiskarten werden nie gesendet und fallen beim Schliessen weg', () => {
    const hint = card(notice(), { checked: true })
    const task = card(taskDraft())
    const rec = record([hint, task])
    expect(sendableCards(rec.cards)).toEqual([task])
    expect(commitRequestOf(rec, rec.cards, []).entries.map((e) => e.entryId)).toEqual([
      task.entryId,
    ])
    const after = applyCommitResults(rec, [
      {
        entryId: task.entryId,
        status: 'CREATED',
        kind: 'TASK',
        id: 'task-1',
        createdShopIds: [],
        noop: false,
        undoable: false,
        error: null,
      },
    ])
    expect(after.record.cards).toEqual([hint])
    expect(shouldCloseRecord(after.record)).toBe(true)
  })

  it('springt zur ersten Karte mit Fehler, verlorenem Haken oder angehakt und rot', () => {
    const plain = card(taskDraft())
    const uncheckedRed = card(taskDraft({ flags: [red] }), { checked: false })
    const checkedRed = card(taskDraft({ flags: [past] }))
    const lost = card(itemDraft(), { checked: false, lostCheck: true })
    expect(firstAttentionCard([plain, uncheckedRed, checkedRed, lost])).toBe(checkedRed.entryId)
    expect(firstAttentionCard([plain, lost, checkedRed])).toBe(lost.entryId)
    const failed = card(itemDraft(), { lastError: { message: 'kaputt', path: null } })
    expect(firstAttentionCard([plain, failed, lost])).toBe(failed.entryId)
    expect(firstAttentionCard([plain, uncheckedRed])).toBeNull()
  })

  it('entfernt Abschnitte, deren Karten alle weg sind; Text vor dem Aufteilen bleibt', () => {
    const base = record([])
    const draftSection = { ...base.sections[0]!, sectionId: 's2', state: 'DRAFT' as const }
    const pruned = pruneSections({ ...base, sections: [...base.sections, draftSection] })
    expect(pruned.sections.map((s) => s.sectionId)).toEqual(['s2'])
  })

  it('ordnet Karten nach Abschnitten', () => {
    const base = record([])
    const sections = [
      { ...base.sections[0]!, sectionId: 'a' },
      { ...base.sections[0]!, sectionId: 'b' },
    ]
    const cards = [
      { sectionId: 'b', n: 1 },
      { sectionId: 'a', n: 2 },
      { sectionId: 'b', n: 3 },
      { sectionId: 'a', n: 4 },
    ]
    expect(orderBySection(sections, cards).map((c) => c.n)).toEqual([2, 4, 1, 3])
  })
})

describe('Prüfliste: Meldungen', () => {
  it('commitNotice', () => {
    const t = (over: Partial<CommitTally>) => ({ ...emptyTally(), ...over })
    expect(commitNotice(t({ created: 1 }))?.text).toBe('1 angelegt')
    expect(commitNotice(t({ created: 3, relisted: 1 }))?.text).toBe(
      '4 angelegt, davon 1 wieder auf der Liste',
    )
    expect(commitNotice(t({ relisted: 2 }))?.text).toBe('2 angelegt, davon 2 wieder auf der Liste')
    expect(commitNotice(t({}))).toBeNull()
  })

  it('dictationErrorMessage kennt jeden Code und den Netzfehler', () => {
    expect(dictationErrorMessage(null, 50)).toBe('Kein Empfang. Dein Text bleibt gespeichert.')
    const expected: Record<(typeof DICTATION_ERROR_CODES)[number], string> = {
      DICTATION_DISABLED: 'Das Aufteilen ist nicht eingerichtet. Dein Text bleibt gespeichert.',
      DICTATION_BUDGET_EXHAUSTED: 'Das KI-Guthaben ist aufgebraucht. Dein Text bleibt gespeichert.',
      DICTATION_UNAVAILABLE:
        'Der Dienst ist gerade nicht erreichbar. Dein Text bleibt gespeichert.',
      DICTATION_TIMEOUT: 'Die KI hat nicht rechtzeitig geantwortet. Dein Text bleibt gespeichert.',
      DICTATION_MISCONFIGURED:
        'Das Aufteilen ist falsch eingerichtet. Dein Text bleibt gespeichert.',
      DICTATION_DAILY_LIMIT:
        'Heute wurden schon 50 Texte aufgeteilt. Dein Text bleibt gespeichert; ab morgen geht es wieder.',
      DICTATION_BUSY: 'Ein Text wird gerade aufgeteilt, bitte kurz warten.',
      DICTATION_RESULT_EXPIRED: 'Ergebnis nicht mehr vorhanden.',
      DICTATION_UNPARSABLE:
        'Konnte nicht automatisch aufgeteilt werden. Dein Text bleibt gespeichert.',
      DICTATION_TOO_LONG: 'Bitte in zwei Texte aufteilen.',
    }
    for (const code of DICTATION_ERROR_CODES) {
      expect(dictationErrorMessage(code, 50)).toBe(expected[code])
    }
    expect(dictationErrorMessage('EMPTY', 50)).toBe('Im Text wurde nichts zum Erfassen gefunden.')
    expect(dictationErrorMessage('ETWAS_ANDERES', 50)).toBe(
      'Das hat nicht geklappt. Dein Text bleibt gespeichert.',
    )
    // Nie ein Eszett in einer Meldung.
    const sharpS = String.fromCharCode(0xdf)
    for (const code of [...DICTATION_ERROR_CODES, null, 'EMPTY']) {
      expect(dictationErrorMessage(code, 50)).not.toContain(sharpS)
    }
  })

  it('der Knopf unter der Meldung hängt am Code', () => {
    expect(errorAction(null)).toBe('RETRY')
    expect(errorAction('DICTATION_UNAVAILABLE')).toBe('RETRY')
    expect(errorAction('DICTATION_TIMEOUT')).toBe('RETRY')
    expect(errorAction('DICTATION_UNPARSABLE')).toBe('RETRY')
    expect(errorAction('DICTATION_RESULT_EXPIRED')).toBe('REPARSE')
    for (const code of [
      'DICTATION_BUDGET_EXHAUSTED',
      'DICTATION_DAILY_LIMIT',
      'DICTATION_MISCONFIGURED',
      'DICTATION_DISABLED',
      'DICTATION_TOO_LONG',
      'EMPTY',
    ]) {
      expect(errorAction(code)).toBeNull()
    }
  })

  it('showUsage ab drei Vierteln des Tageslimits', () => {
    const status = { enabled: true, model: 'claude-sonnet-5-5' as const, dailyLimit: 50 }
    expect(showUsage({ ...status, usedToday: 37 })).toBe(false)
    expect(showUsage({ ...status, usedToday: 38 })).toBe(true)
    expect(showUsage({ ...status, usedToday: 50 })).toBe(true)
    // Limit 0 sperrt jedes Aufteilen; der Stand soll dann sichtbar sein.
    expect(showUsage({ ...status, dailyLimit: 0, usedToday: 0 })).toBe(true)
  })

  it('sectionHeading ohne Zeitpunkt oder innert 24 Stunden: keine Überschrift', () => {
    const section = record([]).sections[0]!
    expect(sectionHeading({ ...section, dictatedAt: null }, NOW)).toBeNull()
    expect(
      sectionHeading(
        { ...section, dictatedAt: '2026-12-01T10:00:00.000Z' },
        new Date('2026-12-02T10:00:00.000Z'),
      ),
    ).toBeNull()
  })
})

// ── Mit S1 ──────────────────────────────────────────────────────────────────

const s1Ready =
  isBuilt(() => ackOf(taskDraft())) &&
  isBuilt(() =>
    applyDuplicatesResponse(
      record([]),
      { results: [] },
      { today: '2026-12-02', shops: [], tagIds: [] },
    ),
  )
const formatReady = isBuilt(() =>
  sectionHeading({ ...record([]).sections[0]!, dictatedAt: '2026-11-30T10:00:00.000Z' }, NOW),
)

describe.runIf(s1Ready)('Prüfliste mit Duplikaten (braucht S1)', () => {
  const existing = {
    source: 'EXISTING' as const,
    entityKind: 'ITEM' as const,
    entityId: 'item-milch',
    label: 'Besorgung Milch (auf der Liste)',
    match: 'TITLE' as const,
  }
  const ctx = { today: '2026-12-02', shops: [], tagIds: [] }

  it('Anhaken setzt duplicateAck, Abhaken setzt lostCheck zurück', () => {
    const duplicate = card(itemDraft({ duplicate: existing }), { checked: false, lostCheck: true })
    const checked = toggleCard(duplicate)
    expect(checked.checked).toBe(true)
    expect(checked.lostCheck).toBe(false)
    expect(checked.duplicateAck).toEqual({ source: 'EXISTING', entityId: 'item-milch' })
    const plain = toggleCard(card(itemDraft(), { checked: false }))
    expect(plain.duplicateAck).toBeNull()
    expect(toggleCard(card(notice())).checked).toBe(false)
  })

  it('ein neues Duplikat vor commit entfernt den Haken; die Karte wird nicht gesendet und die Liste bleibt offen', () => {
    const milk = card(itemDraft())
    const bread = card(itemDraft({ title: 'Brot' }))
    const before = record([milk, bread])
    const rechecked = applyDuplicatesResponse(
      before,
      {
        results: [
          { entryId: milk.entryId, duplicate: existing, relist: false, template: null },
          { entryId: bread.entryId, duplicate: null, relist: false, template: null },
        ],
      },
      ctx,
    )
    const milkAfter = rechecked.cards.find((c) => c.entryId === milk.entryId)!
    expect(milkAfter.checked).toBe(false)
    expect(milkAfter.lostCheck).toBe(true)
    expect(sendableCards(rechecked.cards).map((c) => c.entryId)).toEqual([bread.entryId])

    const after = applyCommitResults(rechecked, [
      {
        entryId: bread.entryId,
        status: 'CREATED',
        kind: 'ITEM',
        id: 'item-brot',
        createdShopIds: [],
        noop: false,
        undoable: false,
        error: null,
      },
    ])
    expect(after.record.cards.map((c) => c.entryId)).toEqual([milk.entryId])
    expect(shouldCloseRecord(after.record)).toBe(false)
    expect(firstAttentionCard(after.record.cards)).toBe(milk.entryId)
  })

  it('ein schon bestätigtes Duplikat behält den Haken', () => {
    const milk = card(itemDraft({ duplicate: existing }), {
      checked: true,
      duplicateAck: { source: 'EXISTING', entityId: 'item-milch' },
    })
    const rechecked = applyDuplicatesResponse(
      record([milk]),
      { results: [{ entryId: milk.entryId, duplicate: existing, relist: false, template: null }] },
      ctx,
    )
    expect(rechecked.cards[0]!.checked).toBe(true)
    expect(rechecked.cards[0]!.lostCheck).toBe(false)
  })

  it('ein angehängtes Diktat markiert Wiederholungen über alle Abschnitte, ohne lostCheck', () => {
    const milk = card(itemDraft())
    const base = record([milk])
    const rec: DictationRecord = {
      ...base,
      sections: [
        ...base.sections,
        {
          sectionId: 's2',
          text: 'und Milch nicht vergessen',
          parseId: 'p2',
          parseIdSent: true,
          dictatedAt: '2026-12-02T09:30:00.000Z',
          state: 'PARSING',
          lastError: null,
        },
      ],
    }
    const next = applyParseResponse(
      rec,
      's2',
      parseResponse({
        cards: [
          {
            entryId: '00000000-0000-4000-8000-00000000aaaa',
            draft: itemDraft({ fragment: 'Milch nicht vergessen' }),
            modelEntry: modelEntry({ kind: 'PURCHASE' }),
          },
        ],
      }),
    )
    expect(next.sections[1]!.state).toBe('REVIEW')
    const second = next.cards[1]!
    expect(second.sectionId).toBe('s2')
    expect(second.draft.kind === 'ITEM' && second.draft.duplicate).toEqual({
      source: 'IN_DICTATION',
      firstEntryId: milk.entryId,
    })
    expect(second.checked).toBe(false)
    expect(second.lostCheck).toBe(false)
    expect(next.cards[0]!.checked).toBe(true)
  })
})

describe('Antwort von parse', () => {
  it('ohne Karten bleibt der Text zum Bearbeiten, mit Meldung', () => {
    const base = record([])
    const rec: DictationRecord = {
      ...base,
      sections: [{ ...base.sections[0]!, state: 'PARSING', parseId: 'p2' }],
    }
    const next = applyParseResponse(rec, 's1', parseResponse({ parseId: 'p2' }))
    expect(next.sections[0]!.state).toBe('DRAFT')
    expect(next.sections[0]!.parseId).toBeNull()
    expect(next.sections[0]!.lastError).toEqual({
      code: 'EMPTY',
      message: 'Im Text wurde nichts zum Erfassen gefunden.',
    })
  })

  it('eine Antwort auf eine andere parseId ändert nichts', () => {
    const base = record([])
    const rec: DictationRecord = {
      ...base,
      sections: [{ ...base.sections[0]!, state: 'PARSING', parseId: 'neu' }],
    }
    expect(applyParseResponse(rec, 's1', parseResponse({ parseId: 'alt' }))).toBe(rec)
    expect(applyParseResponse(rec, 'fehlt', parseResponse({ parseId: 'neu' }))).toBe(rec)
  })

  it('ohne Karten, während im Feld ein anderer Text steht: das Feld bleibt beim Text der Person', () => {
    const base = record([])
    const typing = {
      ...base.sections[0]!,
      sectionId: 'feld',
      state: 'DRAFT' as const,
      parseId: null,
      text: 'Brot',
    }
    const rec: DictationRecord = {
      ...base,
      sections: [{ ...base.sections[0]!, state: 'PARSING', parseId: 'p2' }, typing],
    }
    const next = applyParseResponse(rec, 's1', parseResponse({ parseId: 'p2' }))
    expect(next.sections.map((s) => s.sectionId)).toEqual(['feld', 's1'])
    expect(next.sections[1]).toMatchObject({ state: 'DRAFT', lastError: { code: 'EMPTY' } })
  })
})

describe('returnToField (höchstens ein Text im Feld)', () => {
  const base = record([])
  const back = { ...base.sections[0]!, state: 'DRAFT' as const, parseId: null, parseIdSent: false }

  it('ohne anderen DRAFT: an Ort und Stelle', () => {
    const rec: DictationRecord = {
      ...base,
      sections: [{ ...back, state: 'QUEUED', parseId: 'p1' }],
    }
    expect(returnToField(rec, back).sections).toEqual([back])
  })

  it('ein leerer anderer DRAFT fällt weg', () => {
    const empty = { ...back, sectionId: 'leer', text: '' }
    const rec: DictationRecord = {
      ...base,
      sections: [empty, { ...back, state: 'PARSING', parseId: 'p1' }],
    }
    expect(returnToField(rec, back).sections).toEqual([back])
  })

  it('ein DRAFT mit Text bleibt vorn, der zurückgekehrte rückt ans Ende', () => {
    const typing = { ...back, sectionId: 'feld', text: 'Brot' }
    const later = { ...back, sectionId: 'q', state: 'QUEUED' as const, parseId: 'pq' }
    const rec: DictationRecord = {
      ...base,
      sections: [{ ...back, state: 'PARSING', parseId: 'p1' }, typing, later],
    }
    expect(returnToField(rec, back).sections.map((s) => s.sectionId)).toEqual(['feld', 'q', 's1'])
  })

  it('applyParseFailure zurück ins Feld nimmt denselben Weg', () => {
    const typing = { ...back, sectionId: 'feld', text: 'Brot' }
    const rec: DictationRecord = {
      ...base,
      sections: [{ ...back, state: 'PARSING', parseId: 'p1' }, typing],
    }
    const failure = parseFailureOf(new ApiError(504, 'x', {}, 'DICTATION_TIMEOUT'), 50)
    const next = applyParseFailure(rec, 's1', 'p1', failure, () => 'neu')
    expect(next.sections.map((s) => s.sectionId)).toEqual(['feld', 's1'])
    expect(next.sections[1]).toMatchObject({
      state: 'DRAFT',
      lastError: { code: 'DICTATION_TIMEOUT' },
    })
  })
})

describe.runIf(formatReady)('sectionHeading (braucht S1)', () => {
  it('über einem Diktat, das älter als 24 Stunden ist', () => {
    const section = record([]).sections[0]!
    expect(
      sectionHeading(
        { ...section, dictatedAt: '2026-11-30T10:00:00.000Z' },
        new Date('2026-12-02T10:00:00.000Z'),
      ),
    ).toBe('Erfasst am Mo 30.11., ‹morgen› = Di 01.12.')
  })
})

// ── Befunde der Reviews (02.12.2026) ─────────────────────────────────────────

describe('Aufteilen: Fehler führen in die Warteschlange oder zurück ins Feld (Stufe 2, B.3)', () => {
  const parsing = (lastError: { code: string | null; message: string } | null = null) =>
    record([], {
      sections: [
        {
          sectionId: 's1',
          text: 'morgen Zahnarzt',
          parseId: 'p1',
          parseIdSent: true,
          dictatedAt: '2026-12-02T09:00:00.000Z',
          state: 'PARSING',
          lastError,
        },
      ],
    })
  const newId = () => 'p-neu'

  it('kein ApiError (iOS «Load failed», Funkloch): wartet mit derselben parseId', () => {
    const failure = parseFailureOf(new TypeError('Load failed'), 50)
    expect(failure).toEqual({
      code: null,
      message: 'Kein Empfang. Dein Text bleibt gespeichert.',
      keepParseId: true,
    })
    const next = applyParseFailure(parsing(), 's1', 'p1', failure, newId)
    expect(next.sections[0]).toMatchObject({
      state: 'QUEUED',
      parseId: 'p1',
      parseIdSent: true,
      text: 'morgen Zahnarzt',
      dictatedAt: '2026-12-02T09:00:00.000Z',
      lastError: { code: null },
    })
  })

  it('5xx ohne Diktat-Code (Proxy 502/504): wartet mit derselben parseId', () => {
    const failure = parseFailureOf(new ApiError(502, 'Bad Gateway'), 50)
    expect(failure).toMatchObject({ code: 'DICTATION_UNAVAILABLE', keepParseId: true })
    expect(applyParseFailure(parsing(), 's1', 'p1', failure, newId).sections[0]).toMatchObject({
      state: 'QUEUED',
      parseId: 'p1',
      parseIdSent: true,
    })
  })

  it('DICTATION_UNAVAILABLE vom Server: wartet mit neuer, noch nie gesendeter parseId', () => {
    const failure = parseFailureOf(new ApiError(503, 'x', {}, 'DICTATION_UNAVAILABLE'), 50)
    expect(applyParseFailure(parsing(), 's1', 'p1', failure, newId).sections[0]).toMatchObject({
      state: 'QUEUED',
      parseId: 'p-neu',
      parseIdSent: false,
      dictatedAt: '2026-12-02T09:00:00.000Z',
      lastError: { code: 'DICTATION_UNAVAILABLE' },
    })
  })

  it('DICTATION_BUSY: wartet mit derselben parseId', () => {
    const failure = parseFailureOf(new ApiError(409, 'x', {}, 'DICTATION_BUSY'), 50)
    expect(applyParseFailure(parsing(), 's1', 'p1', failure, newId).sections[0]).toMatchObject({
      state: 'QUEUED',
      parseId: 'p1',
      parseIdSent: true,
    })
  })

  it('endgültige Fehler: parseId frei, Text bearbeitbar', () => {
    for (const code of ['DICTATION_TIMEOUT', 'DICTATION_DAILY_LIMIT', 'DICTATION_RESULT_EXPIRED']) {
      const failure = parseFailureOf(new ApiError(503, 'x', {}, code), 50)
      expect(failure.keepParseId).toBe(false)
      expect(applyParseFailure(parsing(), 's1', 'p1', failure, newId).sections[0]).toMatchObject({
        state: 'DRAFT',
        parseId: null,
        parseIdSent: false,
        text: 'morgen Zahnarzt',
        dictatedAt: '2026-12-02T09:00:00.000Z',
        lastError: { code },
      })
    }
    expect(parseFailureOf(new ApiError(400, 'kaputt'), 50).keepParseId).toBe(false)
  })

  it('eine Antwort auf eine andere parseId ändert nichts', () => {
    const start = parsing()
    const failure = parseFailureOf(new TypeError('Load failed'), 50)
    expect(applyParseFailure(start, 's1', 'p-alt', failure, newId)).toBe(start)
  })

  it('ein wartender Abschnitt (QUEUED oder PARSING) hält die Prüfliste offen', () => {
    const base = parsing()
    expect(shouldCloseRecord(base)).toBe(false)
    expect(
      shouldCloseRecord({ ...base, sections: [{ ...base.sections[0]!, state: 'QUEUED' }] }),
    ).toBe(false)
  })

  it('zu alt für die Warteschlange: eigene Meldung, kein Knopf', () => {
    expect(dictationErrorMessage(DICTATION_QUEUE_EXPIRED, 50)).toBe(
      'Dieser Text ist älter als 7 Tage und wurde nicht automatisch aufgeteilt. Zeitangaben wie ‹morgen› würden jetzt ab heute gerechnet. Bitte prüfe den Text und teile ihn neu auf.',
    )
    expect(dictationErrorMessage(DICTATION_QUEUE_EXPIRED, 50)).not.toContain(
      String.fromCharCode(0xdf),
    )
    expect(errorAction(DICTATION_QUEUE_EXPIRED)).toBeNull()
    expect(errorAction(null)).toBe('RETRY')
  })
})

describe('Vorlage auf der Karte', () => {
  const ctx = { today: '2026-12-02', shops: [], tagIds: [] }
  const match = { id: 'v1', name: 'Wäsche waschen', stepCount: 3, exact: true }
  const chosen = { id: 'v1', name: 'Wäsche waschen', stepCount: 3, use: true }
  const laundry = (over: Partial<DictationTaskDraft> = {}, card_: Partial<DictationCard> = {}) =>
    card(taskDraft({ title: 'Wäsche waschen', ...over }), card_)
  /** `chosen` nennt der Server, sobald die Karte eine Vorlage trägt. */
  const answer = (
    c: DictationCard,
    template: typeof match | null,
    chosen: { id: string; name: string; stepCount: number } | null = template,
  ) => ({
    results: [{ entryId: c.entryId, duplicate: null, relist: false, template, chosen }],
  })
  const templateOf = (rec: DictationRecord) => (rec.cards[0]!.draft as DictationTaskDraft).template

  it('ein genauer Treffer schaltet sich ein, vor dem Senden aber nie', () => {
    const c = laundry()
    expect(templateOf(applyDuplicatesResponse(record([c]), answer(c, match), ctx))).toEqual(chosen)
    expect(
      templateOf(
        applyDuplicatesResponse(record([c]), answer(c, match), ctx, { newMatchOn: false }),
      ),
    ).toEqual({ ...chosen, use: false })
    // Was die Person sah und stehen liess, bleibt auch vor dem Senden an.
    const seen = laundry({ template: chosen })
    expect(
      templateOf(
        applyDuplicatesResponse(record([seen]), answer(seen, match), ctx, { newMatchOn: false }),
      ),
    ).toEqual(chosen)
  })

  it('weggefallen und eingeschaltet: Haken weg, Prüfliste bleibt offen; ausgeschaltet: still', () => {
    const on = laundry({ template: chosen })
    const gone = applyDuplicatesResponse(record([on]), answer(on, null), ctx)
    expect(gone.cards[0]).toMatchObject({ checked: false, lostCheck: true })
    expect(gone.cards[0]!.draft).toMatchObject({
      template: null,
      hints: [{ code: 'TEMPLATE_GONE', detail: 'Wäsche waschen' }],
    })
    expect(shouldCloseRecord(gone)).toBe(false)
    // Erneut angehakt geht die Aufgabe ohne Schritte hinaus.
    const again = { ...gone, cards: gone.cards.map(toggleCard) }
    const second = applyDuplicatesResponse(again, answer(on, null), ctx, { newMatchOn: false })
    expect(sendableCards(second.cards)).toHaveLength(1)

    const off = laundry({ template: { ...chosen, use: false } })
    const quiet = applyDuplicatesResponse(record([off]), answer(off, null), ctx)
    expect(quiet.cards[0]).toMatchObject({ checked: true, lostCheck: false })
    expect(quiet.cards[0]!.draft).toMatchObject({ template: null, hints: [] })
  })

  it('eine eingeschaltete bleibt, solange es sie gibt; gefragt wird mit ihrer Kennung', () => {
    const on = laundry({ template: chosen })
    expect(duplicatesRequestOf([on])!.entries[0]).toMatchObject({ templateId: 'v1' })
    expect(duplicatesRequestOf([laundry()])!.entries[0]).not.toHaveProperty('templateId')
    const now = { id: 'v1', name: 'Kochwäsche', stepCount: 2 }
    const kept = applyDuplicatesResponse(record([on]), answer(on, null, now), ctx)
    expect(templateOf(kept)).toEqual({ ...now, use: true })
    expect(kept.cards[0]).toMatchObject({ checked: true, lostCheck: false })
  })

  it('nach eigenen Schritten im Diktat schaltet sich keine Vorlage selbst ein', () => {
    const c = laundry({}, { modelEntry: modelEntry({ steps: ['Füllen', 'Falten'] }) })
    const next = applyDuplicatesResponse(record([c]), answer(c, match), ctx)
    expect(templateOf(next)).toEqual({ ...chosen, use: false })
  })

  it('eine verspätete Antwort zum alten Titel bringt keine Vorlage', () => {
    const old = laundry()
    const asked = duplicatesRequestOf([old])!.entries
    const renamed = { ...old, draft: { ...old.draft, title: 'Keller putzen' } } as DictationCard
    const next = applyDuplicatesResponse(record([renamed]), answer(old, match), ctx, { asked })
    expect(templateOf(next)).toBeNull()
  })

  it('ungewisse Karten bleiben unberührt', () => {
    const c = laundry({ template: chosen })
    const rec = markPendingCommit(record([c]), [c.entryId])
    expect(applyDuplicatesResponse(rec, answer(c, null), ctx).cards[0]).toEqual(c)
    const [asked] = duplicatesRequestOf([c])!.entries
    expect(applyTemplateAnswer(rec, asked!, { template: null, chosen: null })).toBe(rec)
  })

  it('nach einem neuen Titel zählt nur die Vorlage, und nur zum heutigen Titel', () => {
    const c = laundry()
    const rec = record([c])
    const [asked] = duplicatesRequestOf([c])!.entries
    const found = { template: match }
    expect(applyTemplateAnswer(rec, { ...asked!, title: 'Wäsche' }, found)).toBe(rec)
    // Nichts Neues: dasselbe Objekt, sonst zeichnete sich die Karte beim Tippen neu.
    expect(applyTemplateAnswer(rec, asked!, { template: null })).toBe(rec)
    const next = applyTemplateAnswer(rec, asked!, found)
    expect(next.cards).toEqual([
      { ...c, draft: { ...(c.draft as DictationTaskDraft), template: chosen } },
    ])
  })
})

describe('Einkaufsgang', () => {
  const HARDWARE = { id: 'bau', name: 'Baumarkt', kind: 'STORE' as const }
  const at = [{ kind: 'MATCH' as const, shopId: 'bau' }]
  const cable = () =>
    card(taskDraft({ title: 'Kabel verlegen', steps: ['Planen', 'Einkauf Baumarkt'] }))
  const errandsSent = (rec: DictationRecord, cards: DictationCard[]) =>
    commitRequestOf(rec, cards, [HARDWARE]).entries.map(({ draft }) =>
      draft.kind === 'TASK' ? draft.errands : null,
    )
  const errand = { title: 'Einkauf Baumarkt', shop: at[0] }
  const saved = (c: DictationCard, kind: 'TASK' | 'ITEM') => ({
    entryId: c.entryId,
    status: 'CREATED' as const,
    kind,
    id: `id-${c.entryId}`,
    createdShopIds: [],
    noop: false,
    undoable: false,
    error: null,
  })

  it('gilt über Paketgrenzen; die Karte selbst bleibt ohne', () => {
    const task = cable()
    const rec = record([task, card(itemDraft({ shops: at }))])
    expect(errandsSent(rec, [task])).toEqual([[errand]])
    expect((rec.cards[0]!.draft as DictationTaskDraft).errands).toEqual([])
  })

  it('nicht bei abgewählter, roter oder anderswo nötiger Besorgung', () => {
    const task = cable()
    for (const other of [
      card(itemDraft({ shops: at }), { checked: false }),
      card(itemDraft({ shops: at, flags: [{ ...red, field: 'title' }] })),
      card(itemDraft({ shops: [{ kind: 'NEW', newShop: 'Coop' }] })),
      card(itemDraft({ shops: at }), { sectionId: 's2' }),
    ]) {
      expect(errandsOf(record([task, other]), [HARDWARE]).size).toBe(0)
    }
  })

  it('bleibt, wenn die Besorgung schon gespeichert ist, auch nach einem Neuladen', () => {
    const task = cable()
    const item = card(itemDraft({ shops: at }))
    const { record: rest } = applyCommitResults(record([task, item]), [saved(item, 'ITEM')])
    expect(rest.cards).toEqual([task])
    expect(errandsSent(rest, [task])).toEqual([[errand]])
    const stored = parseRecord(JSON.parse(JSON.stringify(rest)))!
    expect(errandsSent(stored, stored.cards)).toEqual([[errand]])
  })

  it('eine zweite Aufgabe bekommt denselben Gang nicht nochmals', () => {
    const [first, second, item] = [cable(), cable(), card(itemDraft({ shops: at }))]
    const start = record([first, second, item])
    expect(errandsSent(start, start.cards)).toEqual([[errand], [], null])
    const { record: rest } = applyCommitResults(start, [saved(first, 'TASK'), saved(item, 'ITEM')])
    expect(errandsSent(rest, rest.cards)).toEqual([[]])
  })
})

describe('Übernehmen: verlorene Antwort (Lens 3, Nr. 2)', () => {
  it('ungewisse Karten bekommen bei der Neuprüfung keine Duplikat-Marke ihrer selbst', () => {
    const own = card(taskDraft())
    const marked = markPendingCommit(record([own]), [own.entryId])
    const checked = applyDuplicatesResponse(
      marked,
      {
        results: [
          {
            entryId: own.entryId,
            duplicate: {
              source: 'EXISTING',
              entityKind: 'TASK',
              entityId: 'task-neu',
              label: 'Aufgabe Steuererklaerung abschicken',
              match: 'TITLE',
            },
            relist: false,
            template: null,
          },
        ],
      },
      { today: '2026-12-02', shops: [], tagIds: [] },
    )
    expect(checked.cards[0]).toMatchObject({ checked: true, lostCheck: false })
    expect(checked.cards[0]!.draft).toMatchObject({ duplicate: null })
    expect(pendingCommitCards(checked).map((c) => c.entryId)).toEqual([own.entryId])
  })

  it('die Antwort räumt pendingCommit; eine abgehakte ungewisse Karte wird nicht gesendet', () => {
    const a = card(taskDraft())
    const b = card(taskDraft({ title: 'Zweite' }), { checked: false })
    let rec = markPendingCommit(record([a, b]), [a.entryId, b.entryId])
    expect(pendingCommitCards(rec).map((c) => c.entryId)).toEqual([a.entryId])
    rec = applyCommitResults(rec, [
      {
        entryId: a.entryId,
        status: 'CREATED',
        kind: 'TASK',
        id: 'task-1',
        createdShopIds: [],
        noop: false,
        undoable: false,
        error: null,
      },
    ]).record
    expect(rec.pendingCommit).toEqual([b.entryId])
    expect(clearPendingCommit(rec, [b.entryId]).pendingCommit).toEqual([])
  })

  it('nur eine 4xx-Antwort heisst sicher «nichts angelegt»', () => {
    expect(commitSurelyRejected(new ApiError(400, 'kaputt'))).toBe(true)
    expect(commitSurelyRejected(new ApiError(502, 'Bad Gateway'))).toBe(false)
    expect(commitSurelyRejected(new TypeError('Load failed'))).toBe(false)
  })

  it('pendingCommit übersteht das Speichern (älterer Datensatz ohne Feld: leer)', () => {
    const { pendingCommit: _omit, ...old } = record([])
    expect(parseRecord(old)?.pendingCommit).toEqual([])
    expect(parseRecord({ ...old, pendingCommit: ['e1'] })?.pendingCommit).toEqual(['e1'])
  })
})

describe('Übernehmen in Paketen nach Grösse (Lens 0, Nr. 6)', () => {
  it('höchstens maxCards und, wo möglich, höchstens maxBytes pro Paket', () => {
    const long = 'x'.repeat(40_000)
    const cards = [
      card(taskDraft({ description: long })),
      card(taskDraft({ description: long })),
      card(taskDraft({ description: long })),
      card(taskDraft()),
    ]
    const rec = record(cards)
    expect(commitBatches(rec, cards, 100, 90_000).map((b) => b.length)).toEqual([2, 2])
    expect(commitBatches(rec, cards, 3, 10_000_000).map((b) => b.length)).toEqual([3, 1])
    // Eine übergrosse Karte geht allein.
    const huge = card(taskDraft({ description: 'y'.repeat(200_000) }))
    expect(commitBatches(record([huge]), [huge], 100, 90_000)).toHaveLength(1)
  })
})

describe('Art wählen und Details-Dialog (Lens 1 Nr. 3, Lens 2 Nr. 15)', () => {
  it('sectionDayOf: der Zürcher Tag des Diktats, sonst der Ersatz', () => {
    const rec = record([], {
      sections: [
        {
          sectionId: 's1',
          text: 'x',
          parseId: 'p1',
          parseIdSent: true,
          dictatedAt: '2026-11-30T23:30:00.000Z',
          state: 'REVIEW',
          lastError: null,
        },
      ],
    })
    // 23:30 UTC am 30.11. ist in Zürich schon der 01.12.
    expect(sectionDayOf(rec, 's1', '2026-12-02')).toBe('2026-12-01')
    expect(sectionDayOf(rec, 'fehlt', '2026-12-02')).toBe('2026-12-02')
  })

  it('draftPatch gegen den Stand beim Öffnen: eine Neuprüfung im Hintergrund bleibt', () => {
    const opened = itemDraft({ shops: [{ kind: 'NEW', newShop: 'Landi' }] })
    const fromDialog = itemDraft({ shops: [{ kind: 'NEW', newShop: 'Landi' }], quantity: '2' })
    expect(draftPatch(opened, fromDialog)).toEqual({ quantity: '2' })
  })
})

// ── Änderungskarten (`docs/spec-diktat-aendern.md`, 16.4) ────────────────────

const PHYSIO_BEFORE = {
  kind: 'EVENT' as const,
  title: 'Physio',
  allDay: false,
  date: '2026-12-03',
  endDate: null,
  startTime: '14:00',
  endTime: '15:00',
  location: null,
  placeId: null,
  status: 'PLANNED' as const,
  seriesId: null,
  deliveryWindow: false,
}

function changeDraft(overrides: Partial<DictationChangeDraft> = {}): DictationChangeDraft {
  return validateChangeDraft({
    kind: 'CHANGE',
    title: 'Physio',
    fragment: 'die Physio auf Montag',
    flags: [],
    hints: [],
    duplicate: null,
    op: 'UPDATE',
    targetKind: 'EVENT',
    query: { title: 'Physio', day: null, dayFlexible: false, time: null, shop: null },
    candidates: [
      {
        entityKind: 'EVENT',
        entityId: 'e1',
        label: 'Termin Physio',
        score: 1,
        before: PHYSIO_BEFORE,
      },
    ],
    targetState: 'FOUND',
    targetId: 'e1',
    changes: { ...EMPTY_CHANGE_VALUES, date: '2026-12-07' },
    ...overrides,
  })
}

describe('Änderungskarten in der Prüfliste', () => {
  it('rot ohne Wahl oder ohne Operation; FOUND wird gesendet', () => {
    const found = card(changeDraft())
    const ambiguous = card(changeDraft({ targetId: null, targetState: 'AMBIGUOUS' }))
    const noOp = card(changeDraft({ op: null }))
    expect(isRed(found.draft)).toBe(false)
    expect(isRed(ambiguous.draft)).toBe(true)
    expect(isRed(noOp.draft)).toBe(true)
    expect(sendableCards([found, ambiguous, noOp]).map((c) => c.entryId)).toEqual([found.entryId])
    expect(checkedCount([found, ambiguous, noOp])).toBe(3)
  })

  it('ohne Kandidaten nicht anhakbar und nicht gezählt', () => {
    const none = card(changeDraft({ candidates: [], targetState: 'NONE', targetId: null }), {
      checked: false,
    })
    expect(toggleCard(none)).toBe(none)
    expect(checkedCount([{ ...none, checked: true }])).toBe(0)
  })

  it('commitRequestOf schickt Änderungen mit; duplicatesRequestOf nicht', () => {
    const change = card(changeDraft())
    const r = record([change])
    expect(commitRequestOf(r, [change], []).entries.map((e) => e.draft.kind)).toEqual(['CHANGE'])
    expect(duplicatesRequestOf([change])).toBeNull()
  })

  it('targetsRequestOf und applyTargetsResponse: geändertes «vorher» nimmt den Haken', () => {
    const change = card(changeDraft())
    expect(targetsRequestOf([change])).toEqual({
      entries: [
        {
          entryId: change.entryId,
          op: 'UPDATE',
          targetKind: 'EVENT',
          query: change.draft.kind === 'CHANGE' ? change.draft.query : null,
          targetId: 'e1',
          ready: false,
        },
      ],
    })
    const moved = { ...PHYSIO_BEFORE, startTime: '16:00', endTime: '17:00' }
    const next = applyTargetsResponse(
      record([change]),
      {
        results: [
          {
            entryId: change.entryId,
            candidates: [
              {
                entityKind: 'EVENT',
                entityId: 'e1',
                label: 'Termin Physio',
                score: 1,
                before: moved,
              },
            ],
            targetState: 'FOUND',
            targetId: 'e1',
            targetGone: false,
          },
        ],
      },
      { today: '2026-12-02', shops: [] },
    )
    expect(next.cards[0]).toMatchObject({ checked: false, lostCheck: true })
    expect((next.cards[0]!.draft as DictationChangeDraft).flags.map((f) => f.code)).toContain(
      'TARGET_CHANGED',
    )
  })

  it('applyTargetsResponse wählt bei einer roten Karte nie selbst (auch nicht vor dem Übernehmen)', () => {
    const ambiguous = card(changeDraft({ targetId: null, targetState: 'AMBIGUOUS' }))
    expect(ambiguous.checked).toBe(true)
    const next = applyTargetsResponse(
      record([ambiguous]),
      {
        results: [
          {
            entryId: ambiguous.entryId,
            candidates: [
              {
                entityKind: 'EVENT',
                entityId: 'e1',
                label: 'Termin Physio',
                score: 1,
                before: PHYSIO_BEFORE,
              },
            ],
            // Der zweite Kandidat ist inzwischen weg: der Server fände «klar».
            targetState: 'FOUND',
            targetId: 'e1',
            targetGone: false,
          },
        ],
      },
      { today: '2026-12-02', shops: [] },
    )
    const draft = next.cards[0]!.draft as DictationChangeDraft
    expect(draft.targetId).toBeNull()
    expect(draft.targetState).toBe('AMBIGUOUS')
    expect(isRed(draft)).toBe(true)
    expect(sendableCards(next.cards)).toEqual([])
  })

  it('targetsRequestOf: «liegt bereit» geht mit (gleiche Reihung wie beim Aufteilen)', () => {
    const ready = card(
      changeDraft({ targetKind: 'SHIPMENT', changes: { ...EMPTY_CHANGE_VALUES, ready: true } }),
    )
    expect(targetsRequestOf([ready])?.entries[0]?.ready).toBe(true)
  })

  it('applyCommitResults: Änderungen verschwinden, zurücknehmbare in undoEntryIds', () => {
    const moved = card(changeDraft())
    const loc = card(changeDraft({ changes: { ...EMPTY_CHANGE_VALUES, location: 'Praxis' } }))
    const del = card(changeDraft({ op: 'DELETE' }))
    const result = (entryId: string, status: 'CHANGED' | 'DELETED', undoable: boolean) => ({
      entryId,
      status,
      kind: 'EVENT' as const,
      id: 'e1',
      createdShopIds: [],
      noop: !undoable,
      undoable,
      error: null,
    })
    const applied = applyCommitResults(record([moved, loc, del]), [
      result(moved.entryId, 'CHANGED', true),
      result(loc.entryId, 'CHANGED', true),
      result(del.entryId, 'DELETED', false),
    ])
    expect(applied.record.cards).toEqual([])
    expect(applied).toMatchObject({ moved: 1, changed: 1, deleted: 1 })
    expect(applied.undoEntryIds).toEqual([moved.entryId, loc.entryId])
  })

  it('commitNotice: feste Reihenfolge, Zusatz bei Angelegtem, Fehler', () => {
    const t = (over: Partial<CommitTally>) => ({ ...emptyTally(), ...over })
    expect(
      commitNotice(t({ created: 2, moved: 1, done: 1, deleted: 1, undoEntryIds: ['a'] })),
    ).toEqual({
      text: '2 angelegt, 1 verschoben, 1 erledigt, 1 gelöscht · Rückgängig betrifft nur die Änderungen',
      undo: true,
    })
    expect(commitNotice(t({ moved: 1, changed: 1, undoEntryIds: ['a', 'b'] }))?.text).toBe(
      '2 geändert',
    )
    expect(commitNotice(t({ changed: 1, failed: 1 }))).toEqual({
      text: '1 geändert, 1 nicht gespeichert',
      undo: false,
    })
  })

  it('undoNotice: alles, teilweise, zu spät', () => {
    const r = (status: DictationUndoResultDto['status'], title: string | null = null) => ({
      entryId: 'x',
      status,
      title,
      message: null,
    })
    expect(undoNotice([r('UNDONE'), r('UNDONE'), r('UNDONE')]).text).toBe(
      '3 Änderungen zurückgenommen',
    )
    expect(undoNotice([r('UNDONE'), r('UNDONE'), r('CONFLICT', 'Physio')]).text).toBe(
      '2 zurückgenommen; nicht zurückgenommen: Physio (inzwischen geändert)',
    )
    expect(undoNotice([r('CONFLICT', 'A'), r('GONE', 'B'), r('CONFLICT', 'C')]).text).toBe(
      '0 zurückgenommen; nicht zurückgenommen: A (inzwischen geändert), B (nicht mehr vorhanden) und 1 weitere',
    )
    expect(undoNotice([r('EXPIRED')]).text).toBe(
      'Zu spät: Änderungen lassen sich 24 Stunden lang zurücknehmen.',
    )
  })
})

describe('targetDetails', () => {
  const candidate = (entityId: string, label: string, over: object = {}) => ({
    entityKind: 'TASK' as const,
    entityId,
    label,
    score: 1,
    before: {
      ...taskSnapshot({
        title: 'Ferien vorbereiten',
        earliestStartAt: null,
        latestEndAt: null,
        estimatedMinutes: null,
        statusCategory: 'OPEN',
      }),
      ...over,
    },
  })
  it('unterscheidet gleich lautende Aufgaben, und nur diese', () => {
    const same = 'Aufgabe Ferien vorbereiten'
    const details = targetDetails([
      candidate('a', same, { openSteps: ['Pass', 'Koffer', 'Katze'] }),
      candidate('b', same, { parent: { id: 'p', title: 'Umzug' }, openSteps: ['Kartons'] }),
      candidate('c', same),
      candidate('d', 'Aufgabe Ferien buchen', { openSteps: ['Hotel'] }),
    ])
    expect(Object.fromEntries(details)).toEqual({
      a: 'Schritte: Pass, Koffer und 1 weitere',
      b: 'Schritt von «Umzug»',
      c: 'ohne Orte und Schritte',
    })
  })
})

describe('Rückfragen in der Prüfliste', () => {
  const ctx = { now: NOW, shops: [] }
  /** Termin morgen ab 14:30, ohne Ende: rot, und die Karte fragt «Wie lange?». */
  const event = (over: Partial<DictationEventDraft> = {}): DictationEventDraft => ({
    kind: 'EVENT',
    title: 'Zahnarzt',
    fragment: '',
    flags: [red],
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
    ...over,
  })
  const asking = (over: Partial<DictationCard> = {}) =>
    card(event(), { modelEntry: { ...EMPTY_MODEL_ENTRY, kind: 'EVENT' }, ...over })
  /** Rot ohne Frage: das Datum fehlt. */
  const undated = (over: Partial<DictationCard> = {}) =>
    card(event({ date: null, flags: [{ ...red, field: 'date', code: 'DATE_MISSING' }] }), over)

  it('commitCount zählt nur, was wirklich hinausgeht; checkedCount zählt alle Haken', () => {
    const cards = [
      card(taskDraft()),
      card(itemDraft(), { checked: false }),
      card(taskDraft({ flags: [yellow] })),
      asking(),
      card(notice(), { checked: true }),
    ]
    expect(commitCount(record(cards))).toBe(2)
    expect(checkedCount(cards)).toBe(3)
    expect(commitCount(record([asking()]))).toBe(0)
  })

  it('commitCount: Ungewisse gehen auch rot nochmals hinaus, keine zählt doppelt', () => {
    const cards = [card(taskDraft()), asking(), asking({ checked: false })]
    const pendingCommit = cards.map((c) => c.entryId)
    expect(commitCount(record(cards, { pendingCommit }))).toBe(2)
  })

  it('openNote: zuerst Fragen, dann Rotes, in Anzeigereihenfolge; sonst nichts', () => {
    const [first, second, bad] = [asking(), asking(), undated()]
    expect(openNote(record([card(taskDraft()), bad, first, second]), ctx)).toEqual({
      kind: 'QUESTION',
      count: 2,
      entryId: first.entryId,
    })
    expect(openNote(record([card(taskDraft()), bad]), ctx)).toEqual({
      kind: 'RED',
      count: 1,
      entryId: bad.entryId,
    })
    expect(openNote(record([card(taskDraft())]), ctx)).toBeNull()
  })

  it('openNote: ohne Haken und Ungewisse zählen nicht', () => {
    const cards = [asking({ checked: false }), undated({ checked: false }), asking(), undated()]
    const pendingCommit = cards.map((c) => c.entryId)
    expect(openNote(record(cards, { pendingCommit }), ctx)).toBeNull()
    expect(asksOf(cards[2]!, pendingCommit, ctx)).toEqual([])
    expect(hasOpenQuestion(asksOf(cards[2]!, [], ctx))).toBe(true)
    expect(hasOpenQuestion(asksOf(cards[0]!, [], ctx))).toBe(false)
  })

  it('openNoteText', () => {
    const text = (kind: 'QUESTION' | 'RED', count: number) =>
      openNoteText({ kind, count, entryId: 'x' })
    expect([text('QUESTION', 1), text('QUESTION', 3)]).toEqual(['1 Frage offen', '3 Fragen offen'])
    expect([text('RED', 1), text('RED', 2)]).toEqual([
      '1 Karte unvollständig',
      '2 Karten unvollständig',
    ])
  })

  it('Namen für Vorleser', () => {
    expect(askName('Zahnarzt', { text: 'Wie lange?' })).toBe('Zahnarzt: Wie lange?')
    expect(askName('', { text: 'Was ist das?' })).toBe('Karte: Was ist das?')
    expect(['30', '60', '90', '120'].map((value) => askOptionName({ id: 'END' }, value))).toEqual([
      '30 Minuten',
      '1 Stunde',
      '1½ Stunden',
      '2 Stunden',
    ])
    expect(askOptionName({ id: 'TIME' }, '20:00')).toBeUndefined()
    const [ask] = asksOf(asking(), [], ctx)
    expect(answerNotice('Zahnarzt', ask!, '60')).toBe('Zahnarzt: Wie lange? 1 h.')
    // Ein Datum endet schon mit einem Punkt.
    const days = {
      ...ask!,
      text: 'Tag',
      options: [{ value: 'x', label: 'Fr 04.12.', selected: true }],
    }
    expect(answerNotice('Znacht', days, 'x')).toBe('Znacht: Tag Fr 04.12.')
  })

  it('Änderungskarte: Was gelöscht oder erledigt wird, verspricht keine Wiederholung', () => {
    const hints = [
      { code: 'RECURRENCE' as const, detail: 'jeden Montag' },
      { code: 'TASK_TIME' as const, detail: null },
    ]
    expect(changeHintTexts({ op: 'UPDATE', hints }, 'EVENT')).toHaveLength(2)
    expect(changeHintTexts({ op: null, hints }, 'EVENT')).toHaveLength(2)
    for (const op of ['DELETE', 'DONE'] as const) {
      expect(changeHintTexts({ op, hints }, 'EVENT')).toEqual(['Uhrzeit im Kalender einplanen'])
    }
  })

  it('«andere» führt bei mehreren Orten zum gefragten Ort', () => {
    const match = (shopId: string) => ({ kind: 'MATCH' as const, shopId })
    const unclear = { kind: 'AMBIGUOUS' as const, query: 'Coo', shopIds: ['b', 'c'] }
    const index = (shops: DictationItemDraft['shops'], chosen?: string) =>
      askedShopIndex({
        draft: { kind: 'ITEM', shops } as DictationItemDraft,
        ...(chosen
          ? { answers: [{ id: 'SHOP', field: 'shops', value: chosen, options: [], set: {} }] }
          : {}),
      })
    expect(index([match('a'), unclear])).toBe(1)
    expect(index([match('a'), match('b')], 'b')).toBe(1)
    expect(index([match('a'), match('b')])).toBe(0)
    expect(index([])).toBe(0)
  })

  it('dieselbe Art heisst überall gleich', () => {
    expect(DICTATION_KIND_LABELS.ITEM).toBe('Besorgung')
  })

  it('hintText: Wiederholung nur bei Aufgabe und Termin mit Zusatz', () => {
    const hint = { code: 'RECURRENCE' as const, detail: 'jeden Montag' }
    const long =
      'Wiederholung wird nicht eingerichtet (jeden Montag). Nach dem Übernehmen im Eintrag möglich.'
    const short = 'Wiederholung wird nicht eingerichtet (jeden Montag)'
    expect(hintText(hint, 'EVENT')).toBe(long)
    expect(hintText(hint, 'TASK')).toBe(long)
    expect(hintText(hint, 'ITEM')).toBe(short)
    expect(hintText(hint, 'SHIPMENT')).toBe(short)
    expect(hintText(hint, null)).toBe(short)
    expect(hintText({ code: 'TASK_TIME', detail: null }, 'TASK')).toBe(
      'Uhrzeit im Kalender einplanen',
    )
  })
})
