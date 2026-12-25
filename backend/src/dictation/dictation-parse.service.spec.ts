import { randomUUID } from 'node:crypto'
import type Anthropic from '@anthropic-ai/sdk'
import { APIError } from '@anthropic-ai/sdk'
import { ForbiddenException, HttpException, Logger } from '@nestjs/common'
import {
  buildParsedCards,
  draftFromModelEntry as realDraftFromModelEntry,
  probeOf,
  type DictationParsedCard,
  type DictationResultPayload,
  type DuplicateProbe,
  type TargetCandidateInput,
  type WorkspaceRole,
} from '@planner/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Scope } from '../common/access-scope.service'
import { loadConfig } from '../config/env'
import { type DictationClock } from './dictation-clock'
import { changeEntry, wireEntry } from './dictation-fake-anthropic'
import { type DictationModelClient } from './dictation-model-client'
import { toFlatEntry } from './dictation-model-schema'
import { DictationParseService } from './dictation-parse.service'
import { type DictationRunOutcome } from './dictation-run.entity'

/*
 * Ablauf von `parse` (`docs/spec-diktat.md`, 4.6) mit falschen Mitspielern:
 * kein Postgres, kein Netz. Die Karten-Logik aus /shared (S1) wird hier
 * ersetzt, damit der Ablauf unabhängig von ihr geprüft ist; das Zusammenspiel
 * mit Postgres und den echten Karten prüfen die API-Tests (Paket T).
 */

vi.mock('@planner/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@planner/shared')>()
  return { ...actual, buildParsedCards: vi.fn(), probeOf: vi.fn() }
})

const WS = '11111111-1111-4111-8111-111111111111'
const OTHER_WS = '22222222-2222-4222-8222-222222222222'
const USER = '33333333-3333-4333-8333-333333333333'
/** Mi 02.12.2026, 10:00 in Zürich. */
const NOW = new Date('2026-12-02T09:00:00Z')
const DICTATION_TEXT =
  'Morgen Zahnarzt und unbedingt die Steuererklärung von Tante Erika abschicken'

const config = (env: NodeJS.ProcessEnv = {}) =>
  loadConfig({
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    PUBLIC_BASE_URL: 'http://localhost:5173',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    NODE_ENV: 'test',
    ANTHROPIC_API_KEY: 'sk-ant-test-nicht-echt',
    ...env,
  })

interface RunRow {
  parseId: string
  workspaceId: string
  outcome: DictationRunOutcome
  errorCode: string | null
  fresh: boolean
  inputTokens: number | null
}

function modelMessage(text: string, overrides: Record<string, unknown> = {}): Anthropic.Message {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-5',
    content: [{ type: 'text', text, citations: null }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 1700, output_tokens: 210 },
    _request_id: 'req_parse',
    ...overrides,
  } as unknown as Anthropic.Message
}

const ENTRIES_TEXT = JSON.stringify({
  entries: [wireEntry({ kind: 'TASK', title: 'Steuererklärung abschicken' })],
})

function card(title: string): DictationParsedCard {
  return {
    entryId: randomUUID(),
    draft: { kind: 'UNTYPED', title, fragment: title, flags: [], hints: [], duplicate: null },
    modelEntry: toFlatEntry(wireEntry({ kind: 'UNKNOWN', title, fragment: title })),
  }
}

function setup(
  options: {
    role?: WorkspaceRole
    env?: NodeJS.ProcessEnv
    countToday?: number
    otherPending?: boolean
    runs?: RunRow[]
    stored?: DictationResultPayload | null
  } = {},
) {
  const runs: RunRow[] = [...(options.runs ?? [])]
  const saved: Array<{ parseId: string; payload: DictationResultPayload }> = []
  const createMessage = vi.fn<DictationModelClient['createMessage']>(async () =>
    modelMessage(ENTRIES_TEXT),
  )
  const sleeps: number[] = []
  const clock: DictationClock = {
    now: () => NOW,
    sleep: async (ms) => {
      sleeps.push(ms)
    },
  }
  const runsService = {
    find: vi.fn(async (parseId: string) => runs.find((run) => run.parseId === parseId) ?? null),
    otherPending: vi.fn(async () => options.otherPending ?? false),
    countToday: vi.fn(async () => options.countToday ?? 3),
    insertPending: vi.fn(async (_db: unknown, row: { parseId: string; workspaceId: string }) => {
      if (runs.some((run) => run.parseId === row.parseId)) return false
      runs.push({
        parseId: row.parseId,
        workspaceId: row.workspaceId,
        outcome: 'PENDING',
        errorCode: null,
        fresh: true,
        inputTokens: null,
      })
      return true
    }),
    finish: vi.fn(
      async (
        _db: unknown,
        parseId: string,
        result: {
          outcome: DictationRunOutcome
          errorCode: string | null
          info: { inputTokens: number | null } | null
        },
      ) => {
        const run = runs.find((candidate) => candidate.parseId === parseId)
        if (!run || run.outcome !== 'PENDING') return
        Object.assign(run, {
          outcome: result.outcome,
          errorCode: result.errorCode,
          fresh: false,
          inputTokens: result.info?.inputTokens ?? null,
        })
      },
    ),
  }
  const results = {
    save: vi.fn(async (_m: unknown, row: { parseId: string; payload: DictationResultPayload }) => {
      saved.push(row)
    }),
    read: vi.fn(async () => options.stored ?? null),
  }
  const duplicates = {
    candidates: vi.fn(async () => ({
      candidates: [
        {
          entityKind: 'TASK' as const,
          entityId: 'task-1',
          key: 'steuererklaerung abschicken',
          trackingKey: null,
          days: null,
          label: 'Aufgabe Steuererklärung abschicken',
          createdAt: '2026-11-30T10:00:00.000Z',
        },
      ],
      acquiredItemNames: ['milch'],
    })),
  }
  const manager = { query: vi.fn(async () => []) }
  const dataSource = {
    transaction: vi.fn(async (work: (m: typeof manager) => Promise<unknown>) => work(manager)),
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM shops')) return [{ id: 'shop-coop', name: 'Coop' }]
      if (sql.includes('FROM tags')) return [{ id: 'tag-arbeit', name: 'Arbeit' }]
      return []
    }),
  }
  const targets = { candidates: vi.fn(async () => [PHYSIO_TARGET]) }
  const templates = { candidates: vi.fn(async () => []) }
  const scopes = {
    forUser: vi.fn(async () => new Scope(USER, WS, options.role ?? 'OWNER')),
  }
  const service = new DictationParseService(
    config(options.env),
    clock,
    { createMessage },
    dataSource as never,
    scopes as never,
    runsService as never,
    results as never,
    duplicates as never,
    targets as never,
    templates as never,
  )
  return {
    templates,
    service,
    runs,
    saved,
    createMessage,
    sleeps,
    runsService,
    results,
    duplicates,
    targets,
    manager,
  }
}

const ctx = { userId: USER, workspaceId: WS }
const parseRequest = (parseId: string = randomUUID(), dictatedAt = '2026-12-02T08:00:00Z') => ({
  parseId,
  text: DICTATION_TEXT,
  dictatedAt,
})

async function httpError(
  promise: Promise<unknown>,
): Promise<{ status: number; code?: string; message?: string }> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException)
    const http = error as HttpException
    const body = http.getResponse() as { code?: string; message?: string }
    return { status: http.getStatus(), code: body.code, message: body.message }
  }
  throw new Error('Erwartet war ein Fehler.')
}

/** Ein bestehender Termin, wie ihn die Suche liefert (erfunden). */
const PHYSIO_TARGET: TargetCandidateInput = {
  entityKind: 'EVENT',
  entityId: '44444444-4444-4444-8444-444444444444',
  label: 'Termin Physio, Do 03.12., 14:00',
  snapshot: {
    kind: 'EVENT',
    title: 'Physio',
    allDay: false,
    date: '2026-12-03',
    endDate: null,
    startTime: '14:00',
    endTime: '15:00',
    location: null,
    placeId: null,
    status: 'PLANNED',
    seriesId: null,
    deliveryWindow: false,
  },
  days: ['2026-12-03'],
  startTime: '14:00',
  shops: [],
  seriesId: null,
  startsAt: '2026-12-03T13:00:00.000Z',
  createdAt: '2026-11-20T10:00:00.000Z',
}

/** Eine Änderungskarte vor der Suche (wie `buildParsedCards` sie im ersten Durchgang liefert). */
function changeCard(): DictationParsedCard {
  const modelEntry = toFlatEntry(
    changeEntry({
      changeOp: 'UPDATE',
      targetKind: 'EVENT',
      targetTitle: 'Physio',
      fragment: 'Die Physio auf Montag',
      dates: [{ field: 'date', value: '2026-12-07', basis: 'WEEKDAY', weekday: 1, offset: 0 }],
    }),
  )
  return {
    entryId: randomUUID(),
    draft: realDraftFromModelEntry(modelEntry, {
      today: '2026-12-02',
      shops: [],
      tags: [],
      candidates: [],
      acquiredItemNames: [],
    }),
    modelEntry,
  }
}

const firstCards = [card('Steuererklärung abschicken')]
const secondCards = [card('Steuererklärung abschicken')]
const probe: DuplicateProbe = {
  kind: 'TASK',
  key: 'steuererklaerung abschicken',
  trackingKey: null,
  days: [],
}

beforeEach(() => {
  vi.mocked(buildParsedCards).mockReset()
  vi.mocked(probeOf).mockReset()
  vi.mocked(buildParsedCards)
    .mockReturnValueOnce({ cards: firstCards, truncated: false })
    .mockReturnValueOnce({ cards: secondCards, truncated: false })
  vi.mocked(probeOf).mockReturnValue(probe)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('DictationParseService.parse: Änderungskarten', () => {
  it('ohne Änderungskarte wird nicht nach Zielen gesucht', async () => {
    const t = setup()
    await t.service.parse(ctx, parseRequest())
    expect(t.targets.candidates).not.toHaveBeenCalled()
  })

  it('mit Änderungskarte: Suche einmal, zweiter Durchgang bekommt die Ziele', async () => {
    vi.mocked(buildParsedCards).mockReset()
    const change = changeCard()
    vi.mocked(buildParsedCards)
      .mockReturnValueOnce({ cards: [change], truncated: false })
      .mockReturnValueOnce({ cards: [change], truncated: false })
    vi.mocked(probeOf).mockReturnValue(null)
    const t = setup()
    await t.service.parse(ctx, parseRequest())
    expect(t.duplicates.candidates).not.toHaveBeenCalled()
    expect(t.targets.candidates).toHaveBeenCalledTimes(1)
    const searches = t.targets.candidates.mock.calls[0]! as unknown as [unknown, unknown[]]
    expect(searches[1]).toEqual([
      expect.objectContaining({ targetKind: 'EVENT', op: 'UPDATE', ready: false }),
    ])
    const secondCtx = vi.mocked(buildParsedCards).mock.calls[1]![1]
    expect(secondCtx.targets).toEqual([PHYSIO_TARGET])
    expect(secondCtx.todayStart).toBe('2026-12-01T23:00:00.000Z')
  })

  it('der Request an Claude enthält keinen Titel bestehender Einträge', async () => {
    vi.mocked(buildParsedCards).mockReset()
    const change = changeCard()
    vi.mocked(buildParsedCards).mockReturnValue({ cards: [change], truncated: false })
    vi.mocked(probeOf).mockReturnValue(null)
    const t = setup()
    t.targets.candidates.mockResolvedValue([
      { ...PHYSIO_TARGET, snapshot: { ...PHYSIO_TARGET.snapshot, title: 'Geheimtermin Xylophon' } },
    ])
    await t.service.parse(ctx, parseRequest())
    expect(JSON.stringify(t.createMessage.mock.calls)).not.toContain('Xylophon')
  })
})

describe('DictationParseService.parse', () => {
  it('Zählung scheitert nach dem Festschreiben: trotzdem 200, Ersatzwert, Lauf bleibt OK', async () => {
    const t = setup({ countToday: 7 })
    // Die Zählung unter dem Riegel gelingt, die danach nicht (Verbindung weg).
    t.runsService.countToday
      .mockImplementationOnce(async () => 7)
      .mockImplementationOnce(async () => {
        throw new Error('Connection terminated')
      })
    const request = parseRequest()
    const response = await t.service.parse(ctx, request)
    expect(response).toMatchObject({ parseId: request.parseId, usedToday: 8 })
    expect(t.runs.find((run) => run.parseId === request.parseId)?.outcome).toBe('OK')
    expect(t.saved).toHaveLength(1)
  })

  it('Erfolg: Lauf OK, Karten zweistufig, Ergebnis gespeichert, Antwort mit Zählung', async () => {
    const t = setup({ countToday: 4 })
    const request = parseRequest()
    const response = await t.service.parse(ctx, request)

    expect(response).toMatchObject({
      parseId: request.parseId,
      dictatedAt: '2026-12-02T08:00:00.000Z',
      today: '2026-12-02',
      truncated: false,
      usedToday: 4,
      dailyLimit: 50,
    })
    expect(response.cards.map((c) => c.entryId)).toEqual(secondCards.map((c) => c.entryId))

    // Zweistufig: erst ohne Kandidaten, dann mit den geladenen.
    const [firstCall, secondCall] = vi.mocked(buildParsedCards).mock.calls
    expect(firstCall![1]).toMatchObject({
      today: '2026-12-02',
      candidates: [],
      acquiredItemNames: [],
    })
    expect(secondCall![1]).toMatchObject({ acquiredItemNames: ['milch'] })
    expect(secondCall![1].candidates).toHaveLength(1)
    expect(secondCall![1].shops).toEqual([{ id: 'shop-coop', name: 'Coop' }])
    expect(t.duplicates.candidates).toHaveBeenCalledWith(expect.any(Scope), [probe], '2026-12-02')

    expect(t.runs).toEqual([
      expect.objectContaining({ parseId: request.parseId, outcome: 'OK', inputTokens: 1700 }),
    ])
    expect(t.saved).toEqual([
      expect.objectContaining({
        parseId: request.parseId,
        payload: expect.objectContaining({ today: '2026-12-02' }),
      }),
    ])
    // Lock in der kurzen Transaktion.
    expect(t.manager.query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'))

    // Request an Claude: Läden und Tags als Namen, keine bestehenden Einträge.
    const params = t.createMessage.mock.calls[0]![0]
    const body = JSON.stringify(params)
    expect(body).toContain('Coop')
    expect(body).toContain('Arbeit')
    expect(body).not.toContain('Aufgabe Steuererklärung abschicken')
    expect(params.model).toBe('claude-sonnet-5-5')
  })

  it('ohne Kandidaten-Proben wird nur einmal gebaut', async () => {
    vi.mocked(probeOf).mockReturnValue(null)
    const t = setup()
    await t.service.parse(ctx, parseRequest())
    expect(buildParsedCards).toHaveBeenCalledTimes(1)
    expect(t.duplicates.candidates).not.toHaveBeenCalled()
  })

  it('Gerätezeit älter als 7 Tage → Serverzeit', async () => {
    const t = setup()
    const response = await t.service.parse(ctx, parseRequest(undefined, '2026-11-20T08:00:00Z'))
    expect(response.dictatedAt).toBe(NOW.toISOString())
  })

  it('VIEWER → 403, nichts gezählt, kein Aufruf', async () => {
    const t = setup({ role: 'VIEWER' })
    await expect(t.service.parse(ctx, parseRequest())).rejects.toBeInstanceOf(ForbiddenException)
    expect(t.createMessage).not.toHaveBeenCalled()
    expect(t.runs).toEqual([])
  })

  it('ohne Schlüssel → 503 DICTATION_DISABLED, keine Zeile', async () => {
    const t = setup({ env: { ANTHROPIC_API_KEY: '' } })
    expect(await httpError(t.service.parse(ctx, parseRequest()))).toMatchObject({
      status: 503,
      code: 'DICTATION_DISABLED',
    })
    expect(t.runs).toEqual([])
    expect(t.createMessage).not.toHaveBeenCalled()
  })

  it('Tageslimit erreicht → 429 mit Zahl, keine Zeile, kein Aufruf', async () => {
    const t = setup({ countToday: 50 })
    expect(await httpError(t.service.parse(ctx, parseRequest()))).toMatchObject({
      status: 429,
      code: 'DICTATION_DAILY_LIMIT',
      message: expect.stringContaining('50 Diktate'),
    })
    expect(t.runsService.insertPending).not.toHaveBeenCalled()
    expect(t.createMessage).not.toHaveBeenCalled()
  })

  it('Limit 0 sperrt jedes Aufteilen', async () => {
    const t = setup({ countToday: 0, env: { DICTATION_DAILY_LIMIT: '0' } })
    expect(await httpError(t.service.parse(ctx, parseRequest()))).toMatchObject({ status: 429 })
  })

  it('anderer laufender Aufruf → 409 DICTATION_BUSY', async () => {
    const t = setup({ otherPending: true })
    expect(await httpError(t.service.parse(ctx, parseRequest()))).toMatchObject({
      status: 409,
      code: 'DICTATION_BUSY',
    })
    expect(t.createMessage).not.toHaveBeenCalled()
  })

  it('dieselbe parseId gleichzeitig: Claude nur einmal, beide bekommen dasselbe', async () => {
    const t = setup()
    const request = parseRequest()
    const [a, b] = await Promise.all([t.service.parse(ctx, request), t.service.parse(ctx, request)])
    expect(t.createMessage).toHaveBeenCalledTimes(1)
    expect(a).toEqual(b)
  })

  describe('bestehender Lauf derselben parseId', () => {
    const parseId = randomUUID()
    const stored: DictationResultPayload = {
      dictatedAt: '2026-12-02T08:00:00.000Z',
      today: '2026-12-02',
      cards: [card('Milch')],
      truncated: false,
      discarded: 0,
    }

    it('OK → gespeichertes Ergebnis, aktuelle Zählung, kein Aufruf, keine neue Zeile', async () => {
      const t = setup({
        countToday: 9,
        stored,
        runs: [
          {
            parseId,
            workspaceId: WS,
            outcome: 'OK',
            errorCode: null,
            fresh: false,
            inputTokens: 1,
          },
        ],
      })
      expect(await t.service.parse(ctx, parseRequest(parseId))).toEqual({
        ...stored,
        parseId,
        usedToday: 9,
        dailyLimit: 50,
      })
      expect(t.createMessage).not.toHaveBeenCalled()
      expect(t.runsService.insertPending).not.toHaveBeenCalled()
    })

    it('OK, aber das Ergebnis fehlt (abgelaufen) → 410', async () => {
      const t = setup({
        stored: null,
        runs: [
          {
            parseId,
            workspaceId: WS,
            outcome: 'OK',
            errorCode: null,
            fresh: false,
            inputTokens: 1,
          },
        ],
      })
      expect(await httpError(t.service.parse(ctx, parseRequest(parseId)))).toMatchObject({
        status: 410,
        code: 'DICTATION_RESULT_EXPIRED',
      })
    })

    it('fremder Mandant → 410, verrät nichts', async () => {
      const t = setup({
        stored,
        runs: [
          {
            parseId,
            workspaceId: OTHER_WS,
            outcome: 'OK',
            errorCode: null,
            fresh: false,
            inputTokens: 1,
          },
        ],
      })
      expect(await httpError(t.service.parse(ctx, parseRequest(parseId)))).toMatchObject({
        status: 410,
      })
      expect(t.results.read).not.toHaveBeenCalled()
    })

    it.each([
      [true, 409, 'DICTATION_BUSY'],
      [false, 410, 'DICTATION_RESULT_EXPIRED'],
    ])('PENDING (jünger als 5 min: %s) → %i', async (fresh, status, code) => {
      const t = setup({
        runs: [
          {
            parseId,
            workspaceId: WS,
            outcome: 'PENDING',
            errorCode: null,
            fresh,
            inputTokens: null,
          },
        ],
      })
      expect(await httpError(t.service.parse(ctx, parseRequest(parseId)))).toMatchObject({
        status,
        code,
      })
      expect(t.createMessage).not.toHaveBeenCalled()
    })

    it('abgeschlossen ohne Ergebnis → derselbe Fehler, ohne neuen Aufruf (auch ohne Schlüssel)', async () => {
      const t = setup({
        env: { ANTHROPIC_API_KEY: '' },
        runs: [
          {
            parseId,
            workspaceId: WS,
            outcome: 'TIMEOUT',
            errorCode: 'DICTATION_TIMEOUT',
            fresh: false,
            inputTokens: null,
          },
        ],
      })
      expect(await httpError(t.service.parse(ctx, parseRequest(parseId)))).toMatchObject({
        status: 504,
        code: 'DICTATION_TIMEOUT',
      })
      expect(t.createMessage).not.toHaveBeenCalled()
    })
  })

  describe('Misserfolg', () => {
    it('Fehler der API → Lauf mit Ausgang und Code abgeschlossen, Code ans Gerät', async () => {
      const t = setup()
      t.createMessage.mockRejectedValue(
        APIError.generate(
          402,
          { type: 'error', error: { type: 'billing_error', message: 'x' } },
          undefined,
          new Headers(),
        ),
      )
      const request = parseRequest()
      expect(await httpError(t.service.parse(ctx, request))).toMatchObject({
        status: 402,
        code: 'DICTATION_BUDGET_EXHAUSTED',
      })
      expect(t.runs).toEqual([
        expect.objectContaining({
          parseId: request.parseId,
          outcome: 'ERROR',
          errorCode: 'DICTATION_BUDGET_EXHAUSTED',
        }),
      ])
      expect(t.saved).toEqual([])

      // Dieselbe parseId noch einmal: derselbe Fehler, kein neuer Aufruf.
      expect(await httpError(t.service.parse(ctx, request))).toMatchObject({ status: 402 })
      expect(t.createMessage).toHaveBeenCalledTimes(1)
    })

    it('überlastet (529) wird einmal nach 2 s wiederholt', async () => {
      const t = setup()
      t.createMessage.mockRejectedValueOnce(
        APIError.generate(
          529,
          { type: 'error', error: { type: 'overloaded_error', message: 'x' } },
          undefined,
          new Headers(),
        ),
      )
      await t.service.parse(ctx, parseRequest())
      expect(t.createMessage).toHaveBeenCalledTimes(2)
      expect(t.sleeps).toEqual([2000])
    })

    it('Absage → REFUSED, 422 DICTATION_UNPARSABLE', async () => {
      const t = setup()
      t.createMessage.mockResolvedValue(
        modelMessage('', {
          stop_reason: 'refusal',
          content: [],
          stop_details: { type: 'refusal', category: 'cyber' },
        }),
      )
      expect(await httpError(t.service.parse(ctx, parseRequest()))).toMatchObject({
        status: 422,
        code: 'DICTATION_UNPARSABLE',
      })
      expect(t.runs[0]).toMatchObject({ outcome: 'REFUSED', inputTokens: 1700 })
    })

    it('max_tokens → MAX_TOKENS, 422 DICTATION_TOO_LONG', async () => {
      const t = setup()
      t.createMessage.mockResolvedValue(modelMessage('{"entries":[', { stop_reason: 'max_tokens' }))
      expect(await httpError(t.service.parse(ctx, parseRequest()))).toMatchObject({
        status: 422,
        code: 'DICTATION_TOO_LONG',
      })
      expect(t.runs[0]).toMatchObject({ outcome: 'MAX_TOKENS' })
    })

    it('unerwarteter Fehler nach der Antwort → UNPARSABLE (hat gekostet), 422', async () => {
      const t = setup()
      t.duplicates.candidates.mockRejectedValue(new Error('Verbindung zur Datenbank weg'))
      expect(await httpError(t.service.parse(ctx, parseRequest()))).toMatchObject({
        status: 422,
        code: 'DICTATION_UNPARSABLE',
      })
      expect(t.runs[0]).toMatchObject({ outcome: 'UNPARSABLE', errorCode: 'DICTATION_UNPARSABLE' })
      expect(t.saved).toEqual([])
    })

    it('Karten, die den Vertrag verletzen, werden nicht gespeichert → UNPARSABLE', async () => {
      vi.mocked(buildParsedCards).mockReset()
      vi.mocked(probeOf).mockReturnValue(null)
      vi.mocked(buildParsedCards).mockReturnValue({
        cards: [{ ...card('x'), entryId: 'keine-uuid' }],
        truncated: false,
      })
      const t = setup()
      expect(await httpError(t.service.parse(ctx, parseRequest()))).toMatchObject({
        status: 422,
        code: 'DICTATION_UNPARSABLE',
      })
      expect(t.saved).toEqual([])
    })

    it('unerwarteter Fehler vor dem Aufruf → NOT_SENT (zählt nicht), 503', async () => {
      const t = setup()
      const failing = new DictationParseService(
        config(),
        { now: () => NOW, sleep: async () => {} },
        { createMessage: t.createMessage },
        {
          transaction: async (work: (m: unknown) => Promise<unknown>) =>
            work({ query: async () => [] }),
          query: async () => {
            throw new Error('Datenbank weg')
          },
        } as never,
        { forUser: async () => new Scope(USER, WS, 'OWNER') } as never,
        t.runsService as never,
        t.results as never,
        t.duplicates as never,
        t.targets as never,
        t.templates as never,
      )
      expect(await httpError(failing.parse(ctx, parseRequest()))).toMatchObject({
        status: 503,
        code: 'DICTATION_UNAVAILABLE',
      })
      expect(t.runs[0]).toMatchObject({ outcome: 'NOT_SENT' })
      expect(t.createMessage).not.toHaveBeenCalled()
    })
  })

  it('das Protokoll enthält nie den Diktattext, Titel oder Ausgabe', async () => {
    const lines: string[] = []
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((message: unknown) => {
        lines.push(String(message))
      })
    }
    const ok = setup()
    await ok.service.parse(ctx, parseRequest())
    const bad = setup()
    bad.createMessage.mockResolvedValue(
      modelMessage(JSON.stringify({ entries: [{ kind: 'TASK', title: 'Tante Erika' }] })),
    )
    await httpError(bad.service.parse(ctx, parseRequest()))

    expect(lines.length).toBeGreaterThanOrEqual(2)
    expect(
      lines.some((line) => line.includes('Lauf OK') && line.includes('request_id=req_parse')),
    ).toBe(true)
    expect(
      lines.some((line) => line.includes('Lauf UNPARSABLE') && line.includes('antwort=SCHEMA')),
    ).toBe(true)
    const all = lines.join('\n')
    expect(all).not.toContain('Tante Erika')
    expect(all).not.toContain('Steuererklärung')
    expect(all).not.toContain('Zahnarzt')
    expect(all).not.toContain('sk-ant')
  })
})
