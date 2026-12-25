import {
  EMPTY_CHANGE_VALUES,
  type DictationModelEntry,
  type DictationTaskDraft,
} from '@planner/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createDictationStore,
  emptyRecord,
  indexedDbBackend,
  memoryBackend,
  migrateSection,
  newUuid,
  parseRecord,
  type DictationCard,
  type DictationRecord,
  type DraftBackend,
} from './dictation-drafts'

/**
 * Der Gerätespeicher. Node kennt kein IndexedDB; «Neuladen» heisst hier: ein
 * neuer Speicher über derselben (beständigen) Test-Ablage.
 */

const date = { value: '', basis: 'NONE' as const, weekday: 0, offset: 0 }
const time = { value: '', basis: 'NONE' as const }

function modelEntry(overrides: Partial<DictationModelEntry> = {}): DictationModelEntry {
  return {
    kind: 'TASK',
    title: 'Steuererklaerung abschicken',
    fragment: 'bis Freitag die Steuererklaerung abschicken',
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

function card(overrides: Partial<DictationCard> = {}): DictationCard {
  return {
    entryId: newUuid(),
    sectionId: 's1',
    draft: taskDraft(),
    modelEntry: modelEntry(),
    previousDrafts: {},
    checked: true,
    duplicateAck: null,
    lostCheck: false,
    lastError: null,
    ...overrides,
  }
}

function record(overrides: Partial<DictationRecord> = {}): DictationRecord {
  return { ...emptyRecord('w1', new Date('2026-12-02T10:00:00.000Z')), ...overrides }
}

/** Eine Ablage, die ein «Neuladen» übersteht, und zählt, was gelöscht wurde. */
function durableBackend(): DraftBackend & { removed: number; raw: () => unknown } {
  const inner = memoryBackend()
  let removed = 0
  return {
    get: () => inner.get(),
    put: (value) => inner.put(value),
    remove: async () => {
      removed += 1
      await inner.remove()
    },
    get removed() {
      return removed
    },
    raw: () => inner.get(),
  }
}

describe('Gerätespeicher', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('der Text im Zustand DRAFT übersteht ein Neuladen', async () => {
    const backend = durableBackend()
    const first = createDictationStore(backend)
    await first.save(
      record({
        sections: [
          {
            sectionId: 's1',
            text: 'Morgen um halb drei Zahnarzt',
            parseId: null,
            parseIdSent: false,
            dictatedAt: null,
            state: 'DRAFT',
            lastError: null,
          },
        ],
      }),
    )

    const reloaded = await createDictationStore(backend).load('w1')
    expect(reloaded?.sections).toHaveLength(1)
    expect(reloaded?.sections[0]?.text).toBe('Morgen um halb drei Zahnarzt')
    expect(reloaded?.sections[0]?.state).toBe('DRAFT')
  })

  it('Kartenänderungen, Haken und duplicateAck überstehen ein Neuladen', async () => {
    const backend = durableBackend()
    const edited = card({
      entryId: 'e1',
      draft: taskDraft({
        title: 'Steuern abschicken',
        duplicate: {
          source: 'EXISTING',
          entityKind: 'TASK',
          entityId: 't1',
          label: 'Aufgabe Steuern abschicken',
          match: 'TITLE',
        },
      }),
      checked: true,
      duplicateAck: { source: 'EXISTING', entityId: 't1' },
      // Ein Art-Wechsel hinterlässt den früheren Stand.
      previousDrafts: {
        UNTYPED: {
          kind: 'UNTYPED',
          title: 'Steuern',
          fragment: 'Steuern',
          flags: [],
          hints: [],
          duplicate: null,
        },
      },
    })
    await createDictationStore(backend).save(record({ cards: [edited] }))

    const reloaded = await createDictationStore(backend).load('w1')
    expect(reloaded?.cards).toEqual([edited])
  })

  it('eine Prüfliste von vor P4 (ohne Reihenfolge, Vorlage und Gang) bleibt ganz erhalten', () => {
    const now = record({
      cards: [card({ entryId: 'e1', draft: taskDraft({ steps: ['Füllen', 'Falten'] }) })],
      committed: { e0: { kind: 'ITEM', id: 'i1' } },
    })
    const old = JSON.parse(JSON.stringify(now))
    for (const field of ['stepAfter', 'template', 'errands']) delete old.cards[0].draft[field]
    for (const field of ['stepsInOrder', 'stepWaits']) delete old.cards[0].modelEntry[field]
    expect(parseRecord(old)).toEqual(now)
    // Unlesbares zum Gang kostet nie die Prüfliste.
    old.committed.e0.errand = 'kaputt'
    expect(parseRecord(old)?.committed.e0).toMatchObject({ kind: 'ITEM', id: 'i1' })
  })

  it('ein Datensatz eines anderen Mandanten wird nicht gezeigt und nicht gelöscht', async () => {
    const backend = durableBackend()
    await createDictationStore(backend).save(record({ workspaceId: 'w2' }))

    expect(await createDictationStore(backend).load('w1')).toBeNull()
    expect(backend.removed).toBe(0)
    expect(await createDictationStore(backend).load('w2')).not.toBeNull()
  })

  it('ein kaputter Datensatz ergibt null', async () => {
    const backend: DraftBackend = {
      get: async () => ({ key: 'open', version: 2, sections: 'kaputt' }),
      put: async () => undefined,
      remove: async () => undefined,
    }
    expect(await createDictationStore(backend).load('w1')).toBeNull()
  })

  it('eine einzelne kaputte Karte fällt weg, Text und übrige Karten bleiben', async () => {
    const good = card({ entryId: 'gut' })
    const broken = { ...card({ entryId: 'kaputt' }), draft: { kind: 'TASK', title: 42 } }
    const backend: DraftBackend = {
      get: async () =>
        JSON.parse(
          JSON.stringify(
            record({
              sections: [
                {
                  sectionId: 's1',
                  text: 'Text',
                  parseId: null,
                  parseIdSent: false,
                  dictatedAt: null,
                  state: 'REVIEW',
                  lastError: null,
                },
              ],
              cards: [good, broken as unknown as DictationCard],
            }),
          ),
        ),
      put: async () => undefined,
      remove: async () => undefined,
    }
    const loaded = await createDictationStore(backend).load('w1')
    expect(loaded?.sections[0]?.text).toBe('Text')
    expect(loaded?.cards.map((c) => c.entryId)).toEqual(['gut'])
  })

  it('eine werfende Ablage ergibt null statt eines Fehlers', async () => {
    const backend: DraftBackend = {
      get: async () => {
        throw new Error('gesperrt')
      },
      put: async () => {
        throw new Error('gesperrt')
      },
      remove: async () => undefined,
    }
    const store = createDictationStore(backend)
    await expect(store.save(record())).resolves.toBeUndefined()
    expect(await store.load('w1')).toBeNull()
  })

  it('ohne IndexedDB gilt der Speicher im Tab', async () => {
    vi.stubGlobal('indexedDB', undefined)
    const backend = indexedDbBackend()
    const store = createDictationStore(backend)
    await store.save(record({ cards: [card({ entryId: 'e1' })] }))
    const loaded = await store.load('w1')
    expect(loaded?.cards.map((c) => c.entryId)).toEqual(['e1'])
    await store.remove()
    expect(await store.load('w1')).toBeNull()
  })

  it('verworfen: innert 10 s bleibt der Datensatz, danach wird er beim Laden gelöscht', async () => {
    const backend = durableBackend()
    const store = createDictationStore(backend)
    await store.save(record({ discardedAt: '2026-12-02T10:00:00.000Z' }))

    const within = await store.load('w1', new Date('2026-12-02T10:00:09.000Z'))
    expect(within?.discardedAt).toBe('2026-12-02T10:00:00.000Z')
    expect(backend.removed).toBe(0)

    expect(await store.load('w1', new Date('2026-12-02T10:00:11.000Z'))).toBeNull()
    expect(backend.removed).toBe(1)
    expect(await backend.raw()).toBeUndefined()
  })

  it('speichert eine Kopie, keine Verweise', async () => {
    const backend = durableBackend()
    const store = createDictationStore(backend)
    const original = record({ cards: [card({ entryId: 'e1' })] })
    await store.save(original)
    original.cards[0]!.checked = false
    expect((await store.load('w1'))?.cards[0]?.checked).toBe(true)
  })
})

describe('newUuid', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('liefert eine UUID v4, auch ohne crypto.randomUUID (http im Heimnetz)', () => {
    const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    expect(newUuid()).toMatch(pattern)
    vi.stubGlobal('crypto', {
      getRandomValues: (bytes: Uint8Array) => bytes.fill(0xff),
    })
    expect(newUuid()).toMatch(pattern)
  })
})

describe('Gerätespeicher: Stufe 2 (QUEUED, parseIdSent)', () => {
  /** Ein Abschnitt in der Form von Stufe 1: ohne `parseIdSent`. */
  function stage1Section(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      sectionId: 's1',
      text: 'morgen Zahnarzt',
      parseId: 'p1',
      dictatedAt: '2026-12-02T09:00:00.000Z',
      state: 'PARSING',
      lastError: null,
      ...overrides,
    }
  }

  function backendWith(sections: Record<string, unknown>[]): DraftBackend {
    const raw = JSON.parse(JSON.stringify(record())) as Record<string, unknown>
    return {
      get: async () => ({ ...raw, sections }),
      put: async () => undefined,
      remove: async () => undefined,
    }
  }

  it('ein Datensatz in der Form von Stufe 1 lädt', async () => {
    const loaded = await createDictationStore(
      backendWith([
        stage1Section({ sectionId: 'a', state: 'DRAFT', parseId: null, dictatedAt: null }),
        stage1Section({ sectionId: 'b', state: 'REVIEW' }),
      ]),
    ).load('w1')
    expect(loaded?.sections).toEqual([
      {
        sectionId: 'a',
        text: 'morgen Zahnarzt',
        parseId: null,
        parseIdSent: false,
        dictatedAt: null,
        state: 'DRAFT',
        lastError: null,
      },
      {
        sectionId: 'b',
        text: 'morgen Zahnarzt',
        parseId: 'p1',
        parseIdSent: false,
        dictatedAt: '2026-12-02T09:00:00.000Z',
        state: 'REVIEW',
        lastError: null,
      },
    ])
  })

  it('PARSING mit Fehler (Stufe 1, ungewiss) wartet jetzt: QUEUED, dieselbe parseId, gesendet', async () => {
    const lastError = { code: null, message: 'Kein Empfang. Dein Text bleibt gespeichert.' }
    const loaded = await createDictationStore(backendWith([stage1Section({ lastError })])).load(
      'w1',
    )
    expect(loaded?.sections[0]).toEqual({
      sectionId: 's1',
      text: 'morgen Zahnarzt',
      parseId: 'p1',
      parseIdSent: true,
      dictatedAt: '2026-12-02T09:00:00.000Z',
      state: 'QUEUED',
      lastError,
    })
  })

  it('PARSING ohne Fehler gilt als gesendet', async () => {
    const loaded = await createDictationStore(backendWith([stage1Section()])).load('w1')
    expect(loaded?.sections[0]).toMatchObject({
      state: 'PARSING',
      parseId: 'p1',
      parseIdSent: true,
    })
  })

  it('QUEUED ohne parseId oder ohne Zeitpunkt (kaputt) geht zurück ins Feld', async () => {
    const loaded = await createDictationStore(
      backendWith([
        stage1Section({ sectionId: 'a', state: 'QUEUED', parseId: null }),
        stage1Section({ sectionId: 'b', state: 'QUEUED', dictatedAt: null, parseIdSent: true }),
      ]),
    ).load('w1')
    expect(loaded?.sections.map((s) => [s.state, s.parseId, s.parseIdSent])).toEqual([
      ['DRAFT', null, false],
      ['DRAFT', null, false],
    ])
    expect(loaded?.sections[0]?.text).toBe('morgen Zahnarzt')
  })

  it('QUEUED übersteht Speichern und Laden', async () => {
    const backend = durableBackend()
    const queued = {
      sectionId: 's1',
      text: 'morgen Zahnarzt',
      parseId: 'p1',
      parseIdSent: false,
      dictatedAt: '2026-12-02T09:00:00.000Z',
      state: 'QUEUED' as const,
      lastError: {
        code: 'DICTATION_UNAVAILABLE',
        message: 'Der Dienst ist gerade nicht erreichbar.',
      },
    }
    await createDictationStore(backend).save(record({ sections: [queued] }))
    const reloaded = await createDictationStore(backend).load('w1')
    expect(reloaded?.sections).toEqual([queued])
  })

  it('migrateSection allein: DRAFT und REVIEW behalten ihre Werte', () => {
    expect(
      migrateSection({
        sectionId: 's1',
        text: 'x',
        parseId: 'p1',
        parseIdSent: true,
        dictatedAt: '2026-12-02T09:00:00.000Z',
        state: 'REVIEW',
        lastError: null,
      }),
    ).toMatchObject({ state: 'REVIEW', parseId: 'p1', parseIdSent: true })
  })
})

describe('Gerätespeicher: Änderungskarten (`docs/spec-diktat-aendern.md`)', () => {
  const before = {
    kind: 'EVENT' as const,
    title: 'Physio',
    allDay: false,
    date: '2026-12-03',
    endDate: null,
    startTime: '14:00',
    endTime: '15:00',
    location: null,
    status: 'PLANNED' as const,
    seriesId: null,
    deliveryWindow: false,
  }

  it('eine Änderungskarte übersteht ein Neuladen', () => {
    const change = {
      ...card({ entryId: 'aenderung' }),
      draft: {
        kind: 'CHANGE',
        title: 'Physio',
        fragment: '',
        flags: [],
        hints: [],
        duplicate: null,
        op: 'UPDATE',
        targetKind: 'EVENT',
        query: { title: 'Physio', day: null, dayFlexible: false, time: null, shop: null },
        candidates: [{ entityKind: 'EVENT', entityId: 'e1', label: 'Physio', score: 1, before }],
        targetState: 'FOUND',
        targetId: 'e1',
        changes: { ...EMPTY_CHANGE_VALUES, date: '2026-12-07' },
      },
    }
    const loaded = parseRecord(JSON.parse(JSON.stringify(record({ cards: [change as never] }))))
    expect(loaded?.cards.map((c) => c.draft.kind)).toEqual(['CHANGE'])
  })

  it('alte Hinweiskarte mit Modelleintrag ohne Änderungsfelder wird gelesen', () => {
    const old = card({ entryId: 'alt' }) as unknown as Record<string, unknown>
    const modelEntry = { ...(old.modelEntry as Record<string, unknown>) }
    for (const key of [
      'changeOp',
      'targetKind',
      'targetTitle',
      'targetShop',
      'shiftMinutes',
      'targetDate',
      'targetTime',
    ]) {
      delete modelEntry[key]
    }
    const notice = {
      ...old,
      modelEntry,
      draft: { kind: 'CHANGE_NOTICE', title: 'Zahnarzt verschieben', fragment: '' },
    }
    const loaded = parseRecord(JSON.parse(JSON.stringify(record({ cards: [notice as never] }))))
    expect(loaded?.cards).toHaveLength(1)
    expect(loaded?.cards[0]?.modelEntry.changeOp).toBe('NONE')
  })
})

describe('Gerätespeicher: Karten von vor dem Wegfall der Priorität', () => {
  it('eine Karte mit Priorität bleibt erhalten, die Priorität fällt überall weg', () => {
    const old = card({ entryId: 'alt' }) as unknown as Record<string, unknown>
    const draft = {
      ...(old.draft as Record<string, unknown>),
      priority: 'URGENT',
      flags: [{ field: 'priority', level: 'UNSURE', code: 'MODEL_UNSURE', detail: null }],
    }
    const legacy = {
      ...old,
      draft,
      modelEntry: {
        ...(old.modelEntry as Record<string, unknown>),
        priority: 'URGENT',
        unsure: ['priority'],
      },
      previousDrafts: { TASK: draft },
    }
    const loaded = parseRecord(JSON.parse(JSON.stringify(record({ cards: [legacy as never] }))))
    expect(loaded?.cards).toHaveLength(1)
    const loadedCard = loaded!.cards[0]!
    expect('priority' in loadedCard.draft).toBe(false)
    expect('flags' in loadedCard.draft && loadedCard.draft.flags).toEqual([])
    expect('priority' in loadedCard.modelEntry).toBe(false)
    expect(loadedCard.modelEntry.unsure).toEqual([])
    const previous = loadedCard.previousDrafts.TASK!
    expect('priority' in previous).toBe(false)
    expect('flags' in previous && previous.flags).toEqual([])
  })
})

describe('Gerätespeicher: Antworten auf Rückfragen', () => {
  const reload = (cards: unknown[]) =>
    parseRecord(JSON.parse(JSON.stringify(record({ cards: cards as never }))))?.cards ?? []
  const answers = [
    {
      id: 'DAY',
      field: 'dueDate',
      value: '2026-12-04',
      options: ['2026-12-04', '2026-12-11'],
      set: { dueDate: '2026-12-04', fromDate: null },
    },
  ]

  it('überstehen ein Neuladen, auch solche einer neueren Fassung', () => {
    const newer = [...answers, { ...answers[0]!, id: 'ETWAS_NEUES' }]
    expect(reload([card({ answers: newer })])[0]?.answers).toEqual(newer)
  })

  it('ein Entwurf von vorher hat keine', () => {
    const [old] = reload([card()])
    expect(old?.draft).toEqual(taskDraft())
    expect(old?.answers).toBeUndefined()
  })

  it('Unlesbares kostet nur die Antworten, nie die Karte', () => {
    for (const broken of ['x', [{ id: 'DAY' }], [null], 3]) {
      const cards = reload([{ ...card(), answers: broken }])
      expect(cards).toHaveLength(1)
      expect(cards[0]?.answers).toBeUndefined()
      expect(cards[0]?.draft).toEqual(taskDraft())
    }
  })

  it('eine Fassung ohne das Feld behält die Karte samt Werten', () => {
    // Wie eine ältere App liest: dasselbe Schema, unbekannte Felder fallen weg.
    const cards = reload([{ ...card({ answers }), etwasNeues: { a: 1 } }])
    expect(cards).toHaveLength(1)
    expect(cards[0]).not.toHaveProperty('etwasNeues')
    expect(cards[0]?.draft).toMatchObject({ dueDate: '2026-12-04' })
  })
})
