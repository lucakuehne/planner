import type {
  DictationModelEntry,
  DictationParseRequest,
  DictationParseResponse,
  DictationTaskDraft,
} from '@planner/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { emptyRecord, type DictationRecord, type DictationSection } from './dictation-drafts'
import {
  BUSY_RETRY_MS,
  checkStored,
  createDictationQueue,
  dictatedAtForSplit,
  draftSection,
  expireQueuedSection,
  failureRoute,
  isQueueExpired,
  listedSections,
  lockRunner,
  mergeTypedDrafts,
  nextQueuedSection,
  nextRetryDelay,
  pendingSections,
  QUEUE_OFFLINE_POLL_MS,
  QUEUED_SAVED_LINE,
  queuedStatusText,
  queueOutcomeNotice,
  sendSection,
  withTimeout,
  type DictationQueueDeps,
  type SendOutcome,
  type SendSectionDeps,
} from './dictation-queue'
import { DICTATION_QUEUE_EXPIRED, parseFailureOf } from './dictation-review'

/**
 * Stufe 2: die Warteschlange des Diktats (`docs/spec-diktat-geraete-stufe2.md`,
 * B.10). Ohne Netz, mit falscher API und falschen Timern. «Jetzt» ist
 * Mi 02.12.2026, 10:00 UTC.
 */

const NOW = new Date('2026-12-02T10:00:00.000Z')
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const SHARP_S = String.fromCharCode(0xdf)

function ago(ms: number): string {
  return new Date(NOW.getTime() - ms).toISOString()
}

function section(overrides: Partial<DictationSection> = {}): DictationSection {
  return {
    sectionId: 's1',
    text: 'morgen Zahnarzt',
    parseId: 'p1',
    parseIdSent: false,
    dictatedAt: ago(HOUR),
    state: 'QUEUED',
    lastError: null,
    ...overrides,
  }
}

function record(sections: DictationSection[], overrides: Partial<DictationRecord> = {}) {
  return { ...emptyRecord('w1', NOW), dictationId: 'd1', sections, ...overrides }
}

const date = { value: '', basis: 'NONE' as const, weekday: 0, offset: 0 }
const time = { value: '', basis: 'NONE' as const }

function modelEntry(): DictationModelEntry {
  return {
    kind: 'TASK',
    title: 'Zahnarzt anrufen',
    fragment: 'Zahnarzt anrufen',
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
  }
}

function taskDraft(): DictationTaskDraft {
  return {
    kind: 'TASK',
    title: 'Zahnarzt anrufen',
    fragment: 'Zahnarzt anrufen',
    flags: [],
    hints: [],
    duplicate: null,
    description: null,
    fromDate: null,
    dueDate: '2026-12-03',
    estimatedMinutes: null,
    places: [],
    steps: [],
    stepAfter: [],
    template: null,
    errands: [],
    tagIds: [],
  }
}

function response(
  parseId: string,
  overrides: Partial<DictationParseResponse> = {},
): DictationParseResponse {
  return {
    parseId,
    dictatedAt: ago(HOUR),
    today: '2026-12-02',
    cards: [
      {
        entryId: '00000000-0000-4000-8000-000000000001',
        draft: taskDraft(),
        modelEntry: modelEntry(),
      },
    ],
    truncated: false,
    discarded: 0,
    usedToday: 1,
    dailyLimit: 50,
    ...overrides,
  }
}

function apiError(status: number, code?: string): ApiError {
  return new ApiError(status, 'Fehler', {}, code)
}

// ── Reine Hilfen ─────────────────────────────────────────────────────────────

describe('failureRoute (B.3)', () => {
  const route = (error: unknown) => failureRoute(parseFailureOf(error, 50))

  it('ungewiss oder besetzt: dieselbe parseId', () => {
    expect(route(new TypeError('Load failed'))).toBe('QUEUE_SAME')
    expect(route(apiError(502))).toBe('QUEUE_SAME')
    expect(route(apiError(504))).toBe('QUEUE_SAME')
    expect(route(apiError(409, 'DICTATION_BUSY'))).toBe('QUEUE_SAME')
  })

  it('401 (Sitzung weg): dieselbe parseId, ein schon bezahltes Ergebnis bleibt abholbar', () => {
    expect(route(apiError(401))).toBe('QUEUE_SAME')
    expect(parseFailureOf(apiError(401), 50)).toMatchObject({ code: 'HTTP_401', keepParseId: true })
  })

  it('DICTATION_UNAVAILABLE vom Server: neue parseId', () => {
    expect(route(apiError(503, 'DICTATION_UNAVAILABLE'))).toBe('QUEUE_NEW')
  })

  it('alles andere zurück ins Feld', () => {
    for (const [status, code] of [
      [504, 'DICTATION_TIMEOUT'],
      [429, 'DICTATION_DAILY_LIMIT'],
      [402, 'DICTATION_BUDGET_EXHAUSTED'],
      [422, 'DICTATION_UNPARSABLE'],
      [422, 'DICTATION_TOO_LONG'],
      [503, 'DICTATION_DISABLED'],
      [500, 'DICTATION_MISCONFIGURED'],
      [410, 'DICTATION_RESULT_EXPIRED'],
    ] as const) {
      expect(route(apiError(status, code))).toBe('DRAFT')
    }
    expect(route(apiError(400))).toBe('DRAFT')
    expect(route(apiError(403))).toBe('DRAFT')
  })
})

describe('nextRetryDelay', () => {
  it('5 s, 15 s, 60 s, dann alle 5 min', () => {
    expect(nextRetryDelay(1)).toBe(5_000)
    expect(nextRetryDelay(2)).toBe(15_000)
    expect(nextRetryDelay(3)).toBe(60_000)
    expect(nextRetryDelay(4)).toBe(300_000)
    expect(nextRetryDelay(9)).toBe(300_000)
  })
})

describe('nextQueuedSection, pendingSections, draftSection', () => {
  const none = new Set<string>()

  it('in der Reihenfolge der Abschnitte; DRAFT und REVIEW nie', () => {
    const rec = record([
      section({ sectionId: 'a', state: 'DRAFT', parseId: null }),
      section({ sectionId: 'b', state: 'REVIEW' }),
      section({ sectionId: 'c', parseId: 'pc' }),
      section({ sectionId: 'd', parseId: 'pd' }),
    ])
    expect(nextQueuedSection(rec, none, none)?.sectionId).toBe('c')
    expect(nextQueuedSection(rec, none, new Set(['c']))?.sectionId).toBe('d')
    expect(nextQueuedSection(rec, none, new Set(['c', 'd']))).toBeNull()
    expect(pendingSections(rec).map((s) => s.sectionId)).toEqual(['c', 'd'])
    expect(draftSection(rec)?.sectionId).toBe('a')
  })

  it('PARSING unterwegs wird übersprungen, verwaistes PARSING genommen', () => {
    const rec = record([
      section({ sectionId: 'a', state: 'PARSING', parseId: 'pa', parseIdSent: true }),
      section({ sectionId: 'b', state: 'PARSING', parseId: 'pb', parseIdSent: true }),
    ])
    expect(nextQueuedSection(rec, new Set(['pa']), none)?.sectionId).toBe('b')
    expect(nextQueuedSection(rec, new Set(), none)?.sectionId).toBe('a')
    expect(nextQueuedSection(rec, new Set(['pa', 'pb']), none)).toBeNull()
    expect(pendingSections(rec)).toHaveLength(2)
  })

  it('ein verworfener Datensatz liefert nichts', () => {
    const rec = record([section()], { discardedAt: NOW.toISOString() })
    expect(nextQueuedSection(rec, none, none)).toBeNull()
    expect(pendingSections(rec)).toEqual([])
    expect(draftSection(rec)).toBeNull()
    expect(listedSections(rec)).toEqual([])
    expect(nextQueuedSection(null, none, none)).toBeNull()
  })

  it('listedSections: wartende, laufende und weitere DRAFT ausser dem im Feld, in Reihenfolge', () => {
    const rec = record([
      section({ sectionId: 'feld', state: 'DRAFT', parseId: null, text: 'mein Text' }),
      section({ sectionId: 'r', state: 'REVIEW' }),
      section({ sectionId: 'q', parseId: 'pq' }),
      section({ sectionId: 'p', state: 'PARSING', parseId: 'pp', parseIdSent: true }),
      section({
        sectionId: 'zurück',
        state: 'DRAFT',
        parseId: null,
        lastError: { code: 'DICTATION_DAILY_LIMIT', message: 'x' },
      }),
    ])
    expect(draftSection(rec)?.sectionId).toBe('feld')
    expect(listedSections(rec).map((s) => s.sectionId)).toEqual(['q', 'p', 'zurück'])
  })
})

describe('Alter (B.7)', () => {
  it('isQueueExpired: 7 Tage minus 1 Stunde', () => {
    expect(isQueueExpired(ago(6 * DAY + 22 * HOUR), NOW)).toBe(false)
    expect(isQueueExpired(ago(6 * DAY + 23.5 * HOUR), NOW)).toBe(true)
    expect(isQueueExpired('kein Datum', NOW)).toBe(true)
    expect(isQueueExpired(null, NOW)).toBe(true)
  })

  it('dictatedAtForSplit behält einen frischen Zeitpunkt und ersetzt einen abgelaufenen', () => {
    const fresh = ago(2 * DAY)
    expect(dictatedAtForSplit(section({ dictatedAt: fresh }), NOW)).toBe(fresh)
    expect(dictatedAtForSplit(section({ dictatedAt: ago(8 * DAY) }), NOW)).toBe(NOW.toISOString())
    expect(dictatedAtForSplit(section({ dictatedAt: null }), NOW)).toBe(NOW.toISOString())
  })

  it('expireQueuedSection: zurück ins Feld, ohne parseId und Zeitpunkt, mit Meldung', () => {
    const other = section({ sectionId: 'b', parseId: 'pb' })
    const rec = record([section({ parseIdSent: true }), other])
    const next = expireQueuedSection(rec, 's1')
    expect(next.sections[0]).toEqual({
      sectionId: 's1',
      text: 'morgen Zahnarzt',
      parseId: null,
      parseIdSent: false,
      dictatedAt: null,
      state: 'DRAFT',
      lastError: {
        code: DICTATION_QUEUE_EXPIRED,
        message:
          'Dieses Diktat ist älter als 7 Tage und wurde nicht automatisch aufgeteilt. Zeitangaben wie ‹morgen› würden jetzt ab heute gerechnet. Bitte prüfe den Text und teile ihn neu auf.',
      },
    })
    expect(next.sections[1]).toBe(other)
  })

  it('expireQueuedSection mit Text im Feld: das Feld bleibt beim Text der Person', () => {
    const typing = section({ sectionId: 'feld', state: 'DRAFT', parseId: null, text: 'neu' })
    const rec = record([section({ dictatedAt: ago(8 * DAY) }), typing])
    const next = expireQueuedSection(rec, 's1')
    expect(next.sections.map((s) => s.sectionId)).toEqual(['feld', 's1'])
    expect(draftSection(next)?.sectionId).toBe('feld')
    expect(listedSections(next).map((s) => s.sectionId)).toEqual(['s1'])
  })

  it('expireQueuedSection mit leerem Feld: der leere Abschnitt fällt weg, der Text steht im Feld', () => {
    const empty = section({ sectionId: 'leer', state: 'DRAFT', parseId: null, text: '  ' })
    const next = expireQueuedSection(record([section({ dictatedAt: ago(8 * DAY) }), empty]), 's1')
    expect(next.sections.map((s) => s.sectionId)).toEqual(['s1'])
    expect(draftSection(next)?.sectionId).toBe('s1')
  })
})

describe('checkStored (B.6, nach dem Review)', () => {
  it('eine andere gespeicherte parseId wird samt Text und Zeitpunkt übernommen', () => {
    const current = record([section()])
    const stored = record([
      section({ parseId: 'p2', parseIdSent: false, text: 'neuer Text', dictatedAt: ago(2 * HOUR) }),
    ])
    const check = checkStored(current, stored, 's1')
    expect(check.kind).toBe('SEND')
    expect(check.record?.sections[0]).toMatchObject({
      parseId: 'p2',
      parseIdSent: false,
      state: 'QUEUED',
      text: 'neuer Text',
      dictatedAt: ago(2 * HOUR),
    })
  })

  it('gleicher Stand: senden, unverändert; nicht lesbar: senden wie bisher', () => {
    const current = record([section()])
    expect(checkStored(current, record([section()]), 's1')).toEqual({
      kind: 'SEND',
      record: current,
    })
    expect(checkStored(current, undefined, 's1')).toEqual({ kind: 'SEND', record: current })
  })

  it('im anderen Tab unterwegs (PARSING): parseId übernommen, gilt als gesendet', () => {
    const current = record([section()])
    const stored = record([section({ parseId: 'p2', state: 'PARSING', parseIdSent: true })])
    const check = checkStored(current, stored, 's1')
    expect(check.kind).toBe('SEND')
    expect(check.record?.sections[0]).toMatchObject({ parseId: 'p2', parseIdSent: true })
  })

  it('bearbeitet, entfernt, verworfen, übernommen, anderes Diktat oder schon aufgeteilt: nicht senden', () => {
    const current = record([section()])
    const cases: Array<DictationRecord | null> = [
      record([section({ parseId: null, state: 'DRAFT', parseIdSent: false })]),
      record([]),
      record([section()], { discardedAt: NOW.toISOString() }),
      null,
      record([section({ parseId: 'p2' })], { dictationId: 'd2' }),
      record([section({ parseId: 'p1', state: 'REVIEW', parseIdSent: true })]),
    ]
    for (const stored of cases) {
      expect(checkStored(current, stored, 's1')).toEqual({ kind: 'RELOAD', record: stored })
    }
  })
})

describe('mergeTypedDrafts', () => {
  const fresh = () => record([], { dictationId: 'neu' })

  it('ohne Getipptes: der gespeicherte Stand, nichts zu speichern', () => {
    const stored = record([section({ state: 'DRAFT', parseId: null })])
    expect(mergeTypedDrafts(stored, record([section()]), fresh)).toEqual({
      record: stored,
      changed: false,
    })
    expect(mergeTypedDrafts(null, null, fresh)).toEqual({ record: null, changed: false })
  })

  it('Getipptes im Feld bleibt und kommt hinten an', () => {
    const typed = section({ sectionId: 'feld', state: 'DRAFT', parseId: null, text: 'Milch' })
    const stored = record([section({ sectionId: 'x', state: 'REVIEW' })])
    const merged = mergeTypedDrafts(stored, record([section(), typed]), fresh)
    expect(merged.changed).toBe(true)
    expect(merged.record?.sections.map((s) => s.sectionId)).toEqual(['x', 'feld'])
    // Ohne gespeicherten Datensatz: ein neuer.
    const alone = mergeTypedDrafts(null, record([typed]), fresh)
    expect(alone.record).toMatchObject({ dictationId: 'neu', sections: [typed] })
  })

  it('derselbe Abschnitt im Feld: die noch nicht gesicherten Zeichen dieses Tabs bleiben', () => {
    const saved = section({ sectionId: 'feld', state: 'DRAFT', parseId: null, text: 'Mil' })
    const stored = record([section({ state: 'DRAFT', parseId: null, text: 'geändert' }), saved])
    const local = record([section(), { ...saved, text: 'Milch' }])
    const merged = mergeTypedDrafts(stored, local, fresh)
    expect(merged.changed).toBe(true)
    expect(merged.record?.sections.map((s) => [s.sectionId, s.text])).toEqual([
      ['s1', 'geändert'],
      ['feld', 'Milch'],
    ])
  })
})

describe('queuedStatusText und queueOutcomeNotice (B.8)', () => {
  it('alle vier Lagen', () => {
    expect(queuedStatusText(section(), { online: false })).toBe(
      'Kein Empfang. Wird aufgeteilt, sobald du wieder Empfang hast.',
    )
    expect(
      queuedStatusText(section({ lastError: { code: null, message: 'x' } }), { online: true }),
    ).toBe('Kein Empfang. Wird aufgeteilt, sobald du wieder Empfang hast.')
    expect(
      queuedStatusText(section({ lastError: { code: 'DICTATION_UNAVAILABLE', message: 'x' } }), {
        online: true,
      }),
    ).toBe('Der Dienst ist gerade nicht erreichbar. Es wird automatisch nochmals versucht.')
    expect(
      queuedStatusText(section({ lastError: { code: 'DICTATION_BUSY', message: 'x' } }), {
        online: true,
      }),
    ).toBe('Ein anderes Diktat wird gerade aufgeteilt. Deins folgt automatisch.')
    expect(queuedStatusText(section(), { online: true })).toBe('Wird gleich aufgeteilt …')
    expect(QUEUED_SAVED_LINE).toBe('Dein Text bleibt gespeichert.')
  })

  it('aufgeteilt, zurück im Feld, noch wartend', () => {
    const before = section()
    expect(
      queueOutcomeNotice({
        kind: 'LEFT_QUEUE',
        before,
        after: section({ state: 'REVIEW' }),
        response: null,
      }),
    ).toEqual({ title: 'Diktat aufgeteilt', body: 'Bereit zur Prüfung.', action: 'REVIEW' })
    expect(
      queueOutcomeNotice({
        kind: 'LEFT_QUEUE',
        before,
        after: section({
          state: 'DRAFT',
          parseId: null,
          lastError: { code: 'DICTATION_TIMEOUT', message: 'Die KI hat nicht rechtzeitig …' },
        }),
        response: null,
      }),
    ).toEqual({
      title: 'Diktat nicht aufgeteilt',
      body: 'Die KI hat nicht rechtzeitig …',
      action: 'SHOW',
    })
    expect(queueOutcomeNotice({ kind: 'STILL_QUEUED', before })).toBeNull()
    expect(queueOutcomeNotice({ kind: 'SKIPPED' })).toBeNull()
    expect(
      queueOutcomeNotice({ kind: 'LEFT_QUEUE', before, after: null, response: null }),
    ).toBeNull()
  })

  it('kein Eszett in den Texten', () => {
    for (const online of [true, false]) {
      for (const code of [null, 'DICTATION_UNAVAILABLE', 'DICTATION_BUSY']) {
        const text = queuedStatusText(section({ lastError: { code, message: '' } }), { online })
        expect(text).not.toContain(SHARP_S)
      }
    }
  })
})

// ── Einen Abschnitt senden ───────────────────────────────────────────────────

/** Speicher als Variablen, `parse` als `vi.fn`, Ereignisse in `log`. */
function fakeSendDeps(start: DictationRecord) {
  let memory: DictationRecord | null = start
  let stored: DictationRecord | null = JSON.parse(JSON.stringify(start)) as DictationRecord
  const inflight = new Set<string>()
  const awaited = new Set<string>()
  const log: string[] = []
  let ids = 0
  const parse = vi.fn<(request: DictationParseRequest) => Promise<DictationParseResponse>>()
  const deps: SendSectionDeps = {
    current: () => (memory && memory.discardedAt === null ? memory : null),
    update: (next) => {
      memory = next
    },
    persist: vi.fn(async () => {
      log.push('persist')
      stored = memory ? (JSON.parse(JSON.stringify(memory)) as DictationRecord) : null
    }),
    loadStored: async () => stored,
    adoptStored: vi.fn((next: DictationRecord | null) => {
      log.push('adoptStored')
      memory = next
    }),
    parse: async (request) => {
      log.push(`parse:${request.parseId}`)
      return parse(request)
    },
    newId: () => {
      ids += 1
      return `neu-${ids}`
    },
    now: () => NOW,
    dailyLimit: () => 50,
    isInflight: (parseId) => inflight.has(parseId),
    markInflight: vi.fn((parseId: string, on: boolean) => {
      log.push(`inflight:${parseId}:${on}`)
      if (on) inflight.add(parseId)
      else inflight.delete(parseId)
    }),
    stillAwaited: (sectionId) => awaited.has(sectionId),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }
  return {
    deps,
    parse,
    log,
    inflight,
    awaited,
    memory: () => memory,
    stored: () => stored,
    setMemory: (next: DictationRecord | null) => {
      memory = next
    },
    setStored: (next: DictationRecord | null) => {
      stored = next
    },
  }
}

describe('sendSection (B.4.2)', () => {
  it('speichert PARSING (gesendet) vor dem Senden', async () => {
    const fake = fakeSendDeps(record([section()]))
    fake.parse.mockImplementation(async () => {
      expect(fake.stored()?.sections[0]).toMatchObject({
        state: 'PARSING',
        parseId: 'p1',
        parseIdSent: true,
        lastError: null,
      })
      return response('p1')
    })
    await sendSection(fake.deps, 's1', { foreground: false })
    expect(fake.log.indexOf('persist')).toBeLessThan(fake.log.indexOf('parse:p1'))
    expect(fake.parse).toHaveBeenCalledWith({
      parseId: 'p1',
      text: 'morgen Zahnarzt',
      dictatedAt: ago(HOUR),
    })
  })

  it('Erfolg mit Karten: REVIEW, Karten da, LEFT_QUEUE', async () => {
    const fake = fakeSendDeps(record([section()]))
    fake.parse.mockResolvedValue(response('p1'))
    const outcome = await sendSection(fake.deps, 's1', { foreground: false })
    expect(outcome.kind).toBe('LEFT_QUEUE')
    expect(outcome.kind === 'LEFT_QUEUE' && outcome.after?.state).toBe('REVIEW')
    expect(fake.memory()?.sections[0]?.state).toBe('REVIEW')
    expect(fake.memory()?.cards).toHaveLength(1)
  })

  it('Netzfehler: QUEUED mit derselben parseId, STILL_QUEUED', async () => {
    const fake = fakeSendDeps(record([section()]))
    fake.parse.mockRejectedValue(new TypeError('Load failed'))
    const outcome = await sendSection(fake.deps, 's1', { foreground: false })
    expect(outcome.kind).toBe('STILL_QUEUED')
    expect(fake.memory()?.sections[0]).toMatchObject({
      state: 'QUEUED',
      parseId: 'p1',
      parseIdSent: true,
      text: 'morgen Zahnarzt',
      lastError: { code: null },
    })
  })

  it('DICTATION_UNAVAILABLE: neue parseId, gespeichert vor der Rückkehr, das nächste Senden nimmt sie', async () => {
    const fake = fakeSendDeps(record([section()]))
    fake.parse.mockRejectedValueOnce(apiError(503, 'DICTATION_UNAVAILABLE'))
    const outcome = await sendSection(fake.deps, 's1', { foreground: false })
    expect(outcome.kind).toBe('STILL_QUEUED')
    expect(fake.memory()?.sections[0]).toMatchObject({
      state: 'QUEUED',
      parseId: 'neu-1',
      parseIdSent: false,
    })
    expect(fake.stored()?.sections[0]).toMatchObject({ parseId: 'neu-1', parseIdSent: false })

    fake.parse.mockResolvedValueOnce(response('neu-1'))
    await sendSection(fake.deps, 's1', { foreground: false })
    expect(fake.parse).toHaveBeenLastCalledWith(expect.objectContaining({ parseId: 'neu-1' }))
    expect(fake.memory()?.sections[0]?.state).toBe('REVIEW')
  })

  describe('besetzt', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('im Hintergrund: QUEUED mit derselben parseId', async () => {
      const fake = fakeSendDeps(record([section()]))
      fake.parse.mockRejectedValue(apiError(409, 'DICTATION_BUSY'))
      const outcome = await sendSection(fake.deps, 's1', { foreground: false })
      expect(outcome.kind).toBe('STILL_QUEUED')
      expect(fake.parse).toHaveBeenCalledTimes(1)
      expect(fake.memory()?.sections[0]).toMatchObject({ state: 'QUEUED', parseId: 'p1' })
    })

    it('im Vordergrund, sichtbar erwartet: nach 3 s nachgefragt, dann Erfolg', async () => {
      const fake = fakeSendDeps(record([section()]))
      fake.awaited.add('s1')
      fake.parse
        .mockRejectedValueOnce(apiError(409, 'DICTATION_BUSY'))
        .mockResolvedValueOnce(response('p1'))
      const sent = sendSection(fake.deps, 's1', { foreground: true })
      await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS - 1)
      expect(fake.parse).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      const outcome = await sent
      expect(fake.parse).toHaveBeenCalledTimes(2)
      expect(fake.parse.mock.calls[1]?.[0].parseId).toBe('p1')
      expect(outcome.kind).toBe('LEFT_QUEUE')
      expect(fake.memory()?.sections[0]?.state).toBe('REVIEW')
    })
  })

  it('504 DICTATION_TIMEOUT: zurück ins Feld, LEFT_QUEUE', async () => {
    const fake = fakeSendDeps(record([section()]))
    fake.parse.mockRejectedValue(apiError(504, 'DICTATION_TIMEOUT'))
    const outcome = await sendSection(fake.deps, 's1', { foreground: false })
    expect(outcome.kind).toBe('LEFT_QUEUE')
    expect(fake.memory()?.sections[0]).toMatchObject({
      state: 'DRAFT',
      parseId: null,
      text: 'morgen Zahnarzt',
      lastError: { code: 'DICTATION_TIMEOUT' },
    })
  })

  it('410: zurück ins Feld mit DICTATION_RESULT_EXPIRED', async () => {
    const fake = fakeSendDeps(record([section()]))
    fake.parse.mockRejectedValue(apiError(410, 'DICTATION_RESULT_EXPIRED'))
    await sendSection(fake.deps, 's1', { foreground: false })
    expect(fake.memory()?.sections[0]).toMatchObject({
      state: 'DRAFT',
      lastError: { code: 'DICTATION_RESULT_EXPIRED' },
    })
  })

  it('älter als 7 Tage: keine Anfrage, zurück ins Feld', async () => {
    const fake = fakeSendDeps(record([section({ dictatedAt: ago(8 * DAY) })]))
    const outcome = await sendSection(fake.deps, 's1', { foreground: false })
    expect(fake.parse).not.toHaveBeenCalled()
    expect(outcome.kind).toBe('LEFT_QUEUE')
    expect(fake.memory()?.sections[0]).toMatchObject({
      state: 'DRAFT',
      parseId: null,
      dictatedAt: null,
      lastError: { code: DICTATION_QUEUE_EXPIRED },
    })
    expect(fake.stored()?.sections[0]?.state).toBe('DRAFT')
    expect(queueOutcomeNotice(outcome)?.title).toBe('Diktat nicht aufgeteilt')
  })

  it('eine andere gespeicherte parseId (zweiter Tab) wird gesendet', async () => {
    const fake = fakeSendDeps(record([section()]))
    fake.setStored(record([section({ parseId: 'p-anderer-tab' })]))
    fake.parse.mockResolvedValue(response('p-anderer-tab'))
    await sendSection(fake.deps, 's1', { foreground: false })
    expect(fake.parse).toHaveBeenCalledWith(expect.objectContaining({ parseId: 'p-anderer-tab' }))
    expect(fake.memory()?.sections[0]?.state).toBe('REVIEW')
  })

  it('fremde parseId mit anderem Text: gesendet wird deren Text, nie der eigene alte', async () => {
    const fake = fakeSendDeps(record([section({ text: 'alter Text' })]))
    fake.setStored(record([section({ parseId: 'p2', text: 'neuer Text' })]))
    fake.parse.mockResolvedValue(response('p2'))
    await sendSection(fake.deps, 's1', { foreground: false })
    expect(fake.parse).toHaveBeenCalledWith(
      expect.objectContaining({ parseId: 'p2', text: 'neuer Text' }),
    )
    expect(fake.memory()?.sections[0]).toMatchObject({ text: 'neuer Text', state: 'REVIEW' })
  })

  describe('veralteter Tab: der andere hat den Text schon aus der Warteschlange genommen', () => {
    const cases: Array<[string, DictationRecord | null]> = [
      [
        'bearbeitet (DRAFT)',
        record([section({ state: 'DRAFT', parseId: null, text: 'geändert' })]),
      ],
      ['entfernt', record([])],
      ['verworfen', record([section()], { discardedAt: NOW.toISOString() })],
      ['übernommen und gelöscht', null],
      ['schon aufgeteilt', record([section({ state: 'REVIEW', parseIdSent: true })])],
    ]
    for (const [name, stored] of cases) {
      it(`${name}: keine Anfrage, der gespeicherte Stand gilt`, async () => {
        const fake = fakeSendDeps(record([section()]))
        fake.setStored(stored)
        const outcome = await sendSection(fake.deps, 's1', { foreground: false })
        expect(outcome).toEqual({ kind: 'SKIPPED' })
        expect(fake.parse).not.toHaveBeenCalled()
        expect(fake.log).not.toContain('persist')
        expect(fake.deps.adoptStored).toHaveBeenCalledWith(stored)
        expect(fake.memory()).toEqual(stored)
      })
    }

    it('Speicher nicht lesbar: senden wie bisher (die parseId schützt)', async () => {
      const fake = fakeSendDeps(record([section()]))
      fake.deps.loadStored = async () => {
        throw new Error('kaputt')
      }
      fake.parse.mockResolvedValue(response('p1'))
      await sendSection(fake.deps, 's1', { foreground: false })
      expect(fake.parse).toHaveBeenCalledWith(expect.objectContaining({ parseId: 'p1' }))
    })
  })

  it('Frist abgelaufen (Abbruch): QUEUED mit derselben parseId, kostenlos nachzusenden', async () => {
    const fake = fakeSendDeps(record([section()]))
    fake.parse.mockRejectedValue(new DOMException('The operation was aborted.', 'AbortError'))
    const outcome = await sendSection(fake.deps, 's1', { foreground: false })
    expect(outcome.kind).toBe('STILL_QUEUED')
    expect(fake.memory()?.sections[0]).toMatchObject({
      state: 'QUEUED',
      parseId: 'p1',
      parseIdSent: true,
    })
  })

  it('Fehler zurück ins Feld, während dort ein anderer Text steht: das Feld bleibt', async () => {
    const typing = section({ sectionId: 'feld', state: 'DRAFT', parseId: null, text: 'Brot' })
    const fake = fakeSendDeps(record([section(), typing]))
    fake.parse.mockRejectedValue(apiError(429, 'DICTATION_DAILY_LIMIT'))
    await sendSection(fake.deps, 's1', { foreground: false })
    const after = fake.memory()!
    expect(after.sections.map((s) => s.sectionId)).toEqual(['feld', 's1'])
    expect(draftSection(after)?.sectionId).toBe('feld')
    expect(listedSections(after)[0]).toMatchObject({
      sectionId: 's1',
      state: 'DRAFT',
      lastError: { code: 'DICTATION_DAILY_LIMIT' },
    })
  })

  it('Antwort, nachdem der Abschnitt inzwischen entfernt wurde: nichts geändert', async () => {
    const other = section({ sectionId: 'b', parseId: 'pb' })
    const fake = fakeSendDeps(record([section(), other]))
    fake.parse.mockImplementation(async () => {
      const now = fake.memory()!
      fake.setMemory({ ...now, sections: now.sections.filter((s) => s.sectionId !== 's1') })
      return response('p1')
    })
    const outcome = await sendSection(fake.deps, 's1', { foreground: false })
    expect(fake.memory()?.sections).toEqual([other])
    expect(fake.memory()?.cards).toEqual([])
    expect(outcome.kind === 'LEFT_QUEUE' && outcome.after).toBeNull()
    expect(queueOutcomeNotice(outcome)).toBeNull()
  })

  it('markInflight an und wieder aus, auch bei Fehler', async () => {
    const fake = fakeSendDeps(record([section()]))
    fake.parse.mockRejectedValue(apiError(504, 'DICTATION_TIMEOUT'))
    await sendSection(fake.deps, 's1', { foreground: false })
    expect(fake.log.filter((entry) => entry.startsWith('inflight'))).toEqual([
      'inflight:p1:true',
      'inflight:p1:false',
    ])
    expect(fake.inflight.size).toBe(0)
  })

  it('verwaistes PARSING wird gesendet, eines unterwegs nicht', async () => {
    const fake = fakeSendDeps(
      record([section({ state: 'PARSING', parseIdSent: true, lastError: null })]),
    )
    fake.inflight.add('p1')
    expect(await sendSection(fake.deps, 's1', { foreground: false })).toEqual({ kind: 'SKIPPED' })
    fake.inflight.clear()
    fake.parse.mockResolvedValue(response('p1'))
    expect((await sendSection(fake.deps, 's1', { foreground: false })).kind).toBe('LEFT_QUEUE')
  })

  it('DRAFT und REVIEW werden nicht gesendet', async () => {
    const fake = fakeSendDeps(
      record([
        section({ sectionId: 'a', state: 'DRAFT', parseId: null }),
        section({ sectionId: 'b', state: 'REVIEW' }),
      ]),
    )
    expect(await sendSection(fake.deps, 'a', { foreground: false })).toEqual({ kind: 'SKIPPED' })
    expect(await sendSection(fake.deps, 'b', { foreground: false })).toEqual({ kind: 'SKIPPED' })
    expect(fake.parse).not.toHaveBeenCalled()
  })
})

// ── Der Läufer ───────────────────────────────────────────────────────────────

interface FakeQueue {
  deps: DictationQueueDeps
  send: ReturnType<typeof vi.fn<DictationQueueDeps['send']>>
  delays: number[]
  queued: Set<string>
  order: string[]
  setOnline(value: boolean): void
  setLock(value: boolean): void
}

/**
 * Ein Läufer mit falschem `send`: `queued` sind die wartenden Abschnitte in
 * Reihenfolge; `outcome` entscheidet, was ein Senden ergibt.
 */
function fakeQueue(
  sections: string[],
  outcome: (sectionId: string) => 'LEFT' | 'STILL' = () => 'LEFT',
): FakeQueue {
  const queued = new Set(sections)
  const order = [...sections]
  const delays: number[] = []
  let isOnline = true
  let lock = true
  const send = vi.fn<DictationQueueDeps['send']>(async (sectionId) => {
    await Promise.resolve()
    const before = section({ sectionId })
    if (outcome(sectionId) === 'STILL') return { kind: 'STILL_QUEUED', before } as SendOutcome
    queued.delete(sectionId)
    return { kind: 'LEFT_QUEUE', before, after: null, response: null } as SendOutcome
  })
  const deps: DictationQueueDeps = {
    next: (skip) => {
      const id = order.find((candidate) => queued.has(candidate) && !skip.has(candidate))
      return id ? section({ sectionId: id }) : null
    },
    send,
    isOnline: () => isOnline,
    withLock: (run) => run(lock),
    setTimer: (run, ms) => {
      delays.push(ms)
      return setTimeout(run, ms)
    },
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  }
  return {
    deps,
    send,
    delays,
    queued,
    order,
    setOnline: (value) => {
      isOnline = value
    },
    setLock: (value) => {
      lock = value
    },
  }
}

describe('createDictationQueue (B.4.3)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('drei wartende Texte: nacheinander, nie zwei offene Anfragen', async () => {
    const fake = fakeQueue(['a', 'b', 'c'])
    let open = 0
    let maxOpen = 0
    const inner = fake.send.getMockImplementation()!
    fake.send.mockImplementation(async (sectionId, options) => {
      open += 1
      maxOpen = Math.max(maxOpen, open)
      try {
        return await inner(sectionId, options)
      } finally {
        open -= 1
      }
    })
    const queue = createDictationQueue(fake.deps)
    queue.kick('START')
    await vi.runAllTimersAsync()
    expect(fake.send.mock.calls.map((call) => call[0])).toEqual(['a', 'b', 'c'])
    expect(maxOpen).toBe(1)
    expect(queue.running).toBe(false)
  })

  it('ein Anstoss während eines Durchgangs: genau ein weiterer Durchgang danach', async () => {
    const fake = fakeQueue(['a'])
    let passes = 0
    const deps: DictationQueueDeps = {
      ...fake.deps,
      next: (skip) => {
        if (skip.size === 0) passes += 1
        return fake.deps.next(skip)
      },
    }
    const queue = createDictationQueue(deps)
    queue.kick('START')
    expect(queue.running).toBe(true)
    queue.kick('VISIBLE')
    queue.kick('ONLINE')
    await vi.runAllTimersAsync()
    expect(passes).toBe(2)
    expect(fake.send).toHaveBeenCalledTimes(1)
  })

  it('Fehlversuche: 5 s, 15 s, 60 s, 300 s, 300 s; ein Erfolg setzt zurück', async () => {
    let still = true
    const fake = fakeQueue(['a'], () => (still ? 'STILL' : 'LEFT'))
    const queue = createDictationQueue(fake.deps)
    queue.kick('START')
    await vi.advanceTimersByTimeAsync(0)
    for (const wait of [5_000, 15_000, 60_000, 300_000]) {
      await vi.advanceTimersByTimeAsync(wait)
    }
    expect(fake.delays).toEqual([5_000, 15_000, 60_000, 300_000, 300_000])
    expect(fake.send).toHaveBeenCalledTimes(5)

    still = false
    await vi.advanceTimersByTimeAsync(300_000)
    expect(fake.send).toHaveBeenCalledTimes(6)
    expect(vi.getTimerCount()).toBe(0)

    // Nach dem Erfolg beginnt die Zählung von vorn.
    fake.queued.add('a')
    still = true
    queue.kick('TIMER')
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.delays.at(-1)).toBe(5_000)
  })

  it('ohne Netz: nichts senden, nach 60 s nachsehen; online sendet sofort; MANUAL auch offline', async () => {
    const fake = fakeQueue(['a', 'b'])
    fake.setOnline(false)
    const queue = createDictationQueue(fake.deps)
    queue.kick('START')
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.send).not.toHaveBeenCalled()
    expect(fake.delays).toEqual([QUEUE_OFFLINE_POLL_MS])

    await vi.advanceTimersByTimeAsync(QUEUE_OFFLINE_POLL_MS)
    expect(fake.send).not.toHaveBeenCalled()
    expect(fake.delays).toEqual([QUEUE_OFFLINE_POLL_MS, QUEUE_OFFLINE_POLL_MS])

    queue.kick('MANUAL', 'a')
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.send).toHaveBeenCalledWith('a', { foreground: true })

    fake.setOnline(true)
    queue.kick('ONLINE')
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.send.mock.calls.map((call) => call[0])).toEqual(['a', 'b'])
  })

  it('ohne Netz zählt kein Fehlversuch; ONLINE setzt den Zähler zurück', async () => {
    const fake = fakeQueue(['a'], () => 'STILL')
    const queue = createDictationQueue(fake.deps)
    queue.kick('START')
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fake.delays).toEqual([5_000, 15_000])
    queue.kick('ONLINE')
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.delays.at(-1)).toBe(5_000)
  })

  it('Sperre besetzt (anderer Tab): nichts senden, in 5 s nochmals', async () => {
    const fake = fakeQueue(['a'])
    fake.setLock(false)
    const queue = createDictationQueue(fake.deps)
    queue.kick('START')
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.send).not.toHaveBeenCalled()
    expect(fake.delays).toEqual([5_000])
    fake.setLock(true)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fake.send).toHaveBeenCalledTimes(1)
  })

  it('foreground nur für den genannten Abschnitt', async () => {
    const fake = fakeQueue(['a', 'b'])
    const queue = createDictationQueue(fake.deps)
    queue.kick('SPLIT', 'b')
    await vi.runAllTimersAsync()
    expect(fake.send.mock.calls).toEqual([
      ['a', { foreground: false }],
      ['b', { foreground: true }],
    ])
  })

  it('next nennt denselben Abschnitt wieder: kein Endlos-Durchgang', async () => {
    const fake = fakeQueue(['a'])
    const queue = createDictationQueue({ ...fake.deps, next: () => section({ sectionId: 'a' }) })
    queue.kick('START')
    await vi.runAllTimersAsync()
    expect(fake.send).toHaveBeenCalledTimes(1)
    expect(queue.running).toBe(false)
  })

  it('send wirft: Durchgang endet, Timer gesetzt', async () => {
    const fake = fakeQueue(['a', 'b'])
    fake.send.mockRejectedValueOnce(new Error('kaputt'))
    const queue = createDictationQueue(fake.deps)
    queue.kick('START')
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.send).toHaveBeenCalledTimes(1)
    expect(fake.delays).toEqual([5_000])
    expect(queue.running).toBe(false)
  })

  it('nach stop() keine Timer und keine Sendungen mehr', async () => {
    const fake = fakeQueue(['a'], () => 'STILL')
    const queue = createDictationQueue(fake.deps)
    queue.kick('START')
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.getTimerCount()).toBe(1)
    queue.stop()
    expect(vi.getTimerCount()).toBe(0)
    queue.kick('MANUAL', 'a')
    await vi.runAllTimersAsync()
    expect(fake.send).toHaveBeenCalledTimes(1)
  })

  it('leere Warteschlange: kein Timer', async () => {
    const fake = fakeQueue([])
    const queue = createDictationQueue(fake.deps)
    queue.kick('START')
    await vi.runAllTimersAsync()
    expect(fake.send).not.toHaveBeenCalled()
    expect(fake.delays).toEqual([])
  })

  it('Sperre besetzt bei «Jetzt versuchen» ohne Netz: der Wunsch gilt beim nächsten Mal noch', async () => {
    const fake = fakeQueue(['a'])
    fake.setOnline(false)
    fake.setLock(false)
    const queue = createDictationQueue(fake.deps)
    queue.kick('MANUAL', 'a')
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.send).not.toHaveBeenCalled()
    fake.setLock(true)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fake.send).toHaveBeenCalledWith('a', { foreground: true })
  })

  it('clearForeground («Abbrechen» vor dem Senden): später nicht mehr sichtbar', async () => {
    const fake = fakeQueue(['a', 'b'])
    const queue = createDictationQueue(fake.deps)
    queue.kick('SPLIT', 'b')
    queue.clearForeground('a')
    queue.clearForeground('b')
    await vi.runAllTimersAsync()
    expect(fake.send.mock.calls).toEqual([
      ['a', { foreground: false }],
      ['b', { foreground: false }],
    ])
  })

  it('stop() während einer Anfrage: keine Rückmeldung danach', async () => {
    const fake = fakeQueue(['a', 'b'])
    const outcomes: string[] = []
    let release: () => void = () => {}
    fake.send.mockImplementationOnce(
      () =>
        new Promise<SendOutcome>((resolve) => {
          release = () =>
            resolve({ kind: 'LEFT_QUEUE', before: section(), after: null, response: null })
        }),
    )
    const queue = createDictationQueue({
      ...fake.deps,
      onOutcome: (outcome) => outcomes.push(outcome.kind),
    })
    queue.kick('START')
    await vi.advanceTimersByTimeAsync(0)
    queue.stop()
    release()
    await vi.runAllTimersAsync()
    expect(outcomes).toEqual([])
    expect(fake.send).toHaveBeenCalledTimes(1)
  })

  it('onOutcome nach jedem Senden, onIdle am Ende', async () => {
    const fake = fakeQueue(['a', 'b'])
    const outcomes: string[] = []
    let idle = 0
    const queue = createDictationQueue({
      ...fake.deps,
      onOutcome: (outcome) => outcomes.push(outcome.kind),
      onIdle: () => {
        idle += 1
      },
    })
    queue.kick('START')
    await vi.runAllTimersAsync()
    expect(outcomes).toEqual(['LEFT_QUEUE', 'LEFT_QUEUE'])
    expect(idle).toBe(1)
  })
})

describe('withTimeout (Frist für parse)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('bricht eine hängende Anfrage nach der Frist ab', async () => {
    const hanging = withTimeout(
      (signal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('abgebrochen')))
        }),
      180_000,
    )
    const settled = vi.fn()
    hanging.then(settled, settled)
    await vi.advanceTimersByTimeAsync(179_999)
    expect(settled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await expect(hanging).rejects.toThrow('abgebrochen')
  })

  it('eine rechtzeitige Antwort räumt die Frist weg', async () => {
    expect(await withTimeout(async () => 'ok', 1_000)).toBe('ok')
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('lockRunner', () => {
  it('ohne navigator.locks: ohne Sperre', async () => {
    expect(await lockRunner(null)(async (acquired) => acquired)).toBe(true)
  })

  it('mit Sperre: Name und ifAvailable; besetzt heisst false', async () => {
    const request = vi.fn(
      async (
        _name: string,
        _options: { ifAvailable: boolean },
        callback: (lock: unknown) => Promise<unknown>,
      ) => callback(null),
    )
    expect(await lockRunner({ request })(async (acquired) => acquired)).toBe(false)
    expect(request).toHaveBeenCalledWith(
      'planner.dictation.queue',
      { ifAvailable: true },
      expect.any(Function),
    )
    request.mockImplementation(async (_name, _options, callback) => callback({ name: 'x' }))
    expect(await lockRunner({ request })(async (acquired) => acquired)).toBe(true)
  })

  it('scheitert die Sperre selbst, läuft der Durchgang ohne', async () => {
    const request = vi.fn(async () => {
      throw new Error('SecurityError')
    })
    expect(await lockRunner({ request })(async (acquired) => acquired)).toBe(true)
  })
})
