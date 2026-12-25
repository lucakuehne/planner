import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common'
import {
  EMPTY_CHANGE_VALUES,
  draftToCreateRequest,
  type DictationCommittableDraft,
  type DictationCreateRequest,
} from '@planner/shared'
import { QueryFailedError } from 'typeorm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Scope } from '../common/access-scope.service'
import { DictationChangeFailure } from './dictation-change.service'
import {
  DictationCommitFailure,
  DictationCommitService,
  commitErrorOf,
  draftFieldOf,
  isShopNameConflict,
  isTransactionConflict,
  type DictationCommitRequestBody,
} from './dictation-commit.service'

/*
 * `draftToCreateRequest` gehört S1 (/shared). Hier wird nur geprüft, was der
 * Dienst mit seinem Ergebnis tut; die Übersetzung selbst prüfen die Tests in
 * /shared und die API-Tests (Paket T).
 */
vi.mock('@planner/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@planner/shared')>()
  return { ...actual, draftToCreateRequest: vi.fn() }
})
const toRequest = vi.mocked(draftToCreateRequest)

// ── commitErrorOf: jede Zeile der Tabelle in 4.8 ─────────────────────────────

describe('commitErrorOf', () => {
  it('BadRequestException im Format der Pipe → INVALID mit errors[0].path', () => {
    const error = new BadRequestException({
      message: 'Die übermittelten Daten sind ungültig.',
      errors: [
        { path: 'latestEndAt', code: 'custom', message: 'Die Frist liegt vor dem Beginn.' },
        { path: 'title', code: 'too_small', message: 'Titel fehlt' },
      ],
    })
    expect(commitErrorOf(error)).toEqual({
      code: 'INVALID',
      message: 'Die Frist liegt vor dem Beginn.',
      path: 'latestEndAt',
    })
  })

  it('BadRequestException ohne errors → INVALID, Pfad null, Meldung aus dem Rumpf', () => {
    const error = new BadRequestException('Hier entsteht nur ein einzelner Termin, keine Serie.')
    expect(commitErrorOf(error)).toEqual({
      code: 'INVALID',
      message: 'Hier entsteht nur ein einzelner Termin, keine Serie.',
      path: null,
    })
  })

  it('BadRequestException mit leerem Pfad → Pfad null', () => {
    const error = new BadRequestException({
      message: 'Die übermittelten Daten sind zu tief verschachtelt.',
      errors: [{ path: '', code: 'too_deep', message: 'Zu tief verschachtelt.' }],
    })
    expect(commitErrorOf(error)).toEqual({
      code: 'INVALID',
      message: 'Zu tief verschachtelt.',
      path: null,
    })
  })

  it('NotFoundException → NOT_FOUND, Pfad null', () => {
    expect(commitErrorOf(new NotFoundException('Diesen Ort gibt es nicht.'))).toEqual({
      code: 'NOT_FOUND',
      message: 'Diesen Ort gibt es nicht.',
      path: null,
    })
  })

  it('ConflictException mit code → dieser Code', () => {
    const error = new ConflictException({
      message: 'Einen Laden namens „Coop“ gibt es bereits.',
      code: 'SHOP_NAME_TAKEN',
    })
    expect(commitErrorOf(error)).toEqual({
      code: 'SHOP_NAME_TAKEN',
      message: 'Einen Laden namens „Coop“ gibt es bereits.',
      path: null,
    })
  })

  it('ConflictException ohne code → ERROR', () => {
    expect(commitErrorOf(new ConflictException('Konflikt'))).toEqual({
      code: 'ERROR',
      message: 'Speichern fehlgeschlagen.',
      path: null,
    })
  })

  it('alles andere → ERROR, die Meldung der Ausnahme geht nie hinaus', () => {
    const secret = 'duplicate key value violates unique constraint mit Inhalt'
    for (const error of [
      new Error(secret),
      new QueryFailedError('INSERT …', [], new Error(secret)),
      new ForbiddenException(secret),
      new InternalServerErrorException(secret),
      'Zeichenkette',
      null,
      undefined,
    ]) {
      const mapped = commitErrorOf(error)
      expect(mapped).toEqual({ code: 'ERROR', message: 'Speichern fehlgeschlagen.', path: null })
    }
  })

  it('eigenes Scheitern des Dienstes behält Code, Meldung und Pfad', () => {
    expect(
      commitErrorOf(new DictationCommitFailure('SHOP_DELETED', 'Ort gelöscht', 'merchant')),
    ).toEqual({ code: 'SHOP_DELETED', message: 'Ort gelöscht', path: 'merchant' })
  })
})

describe('isShopNameConflict', () => {
  it('erkennt den Eindeutigkeitsindex der Läden und SHOP_NAME_TAKEN', () => {
    expect(isShopNameConflict({ code: '23505', constraint: 'ux_shops_name' })).toBe(true)
    expect(
      isShopNameConflict(new ConflictException({ message: 'x', code: 'SHOP_NAME_TAKEN' })),
    ).toBe(true)
  })

  it('übergeht andere Eindeutigkeitsverletzungen und andere Konflikte', () => {
    expect(isShopNameConflict({ code: '23505', constraint: 'pk_tasks' })).toBe(false)
    expect(isShopNameConflict({ code: '23505' })).toBe(false)
    expect(isShopNameConflict(new ConflictException({ message: 'x', code: 'ITEM_ACQUIRED' }))).toBe(
      false,
    )
    expect(isShopNameConflict(new Error('ux_shops_name'))).toBe(false)
    expect(isShopNameConflict(null)).toBe(false)
  })
})

describe('isTransactionConflict', () => {
  it('erkennt Deadlock und Serialisierungsfehler, auch im driverError von TypeORM', () => {
    expect(isTransactionConflict({ code: '40P01' })).toBe(true)
    expect(isTransactionConflict({ code: '40001' })).toBe(true)
    const wrapped = new QueryFailedError(
      'INSERT …',
      [],
      Object.assign(new Error('deadlock'), { code: '40P01' }),
    )
    expect(isTransactionConflict(wrapped)).toBe(true)
  })

  it('übergeht andere Fehler', () => {
    expect(isTransactionConflict({ code: '23505' })).toBe(false)
    expect(isTransactionConflict(new Error('40P01'))).toBe(false)
    expect(isTransactionConflict(null)).toBe(false)
  })
})

describe('draftFieldOf', () => {
  it('benennt Felder der Requests nach den Feldern der Karte um', () => {
    expect(draftFieldOf('TASK', 'latestEndAt')).toBe('dueDate')
    expect(draftFieldOf('TASK', 'earliestStartAt')).toBe('fromDate')
    expect(draftFieldOf('TASK', 'tagIds.2')).toBe('tags.2')
    expect(draftFieldOf('EVENT', 'endsAt')).toBe('endTime')
    expect(draftFieldOf('ITEM', 'name')).toBe('title')
    expect(draftFieldOf('SHIPMENT', 'pickupShopId')).toBe('pickupPlace')
    expect(draftFieldOf('SHIPMENT', 'sendBy')).toBe('sendBy')
    expect(draftFieldOf('EVENT', null)).toBeNull()
  })
})

// ── der Dienst mit falschen Abhängigkeiten ───────────────────────────────────

const WS = '11111111-1111-4111-8111-111111111111'
const OTHER_WS = '22222222-2222-4222-8222-222222222222'
const USER = '33333333-3333-4333-8333-333333333333'
const DICTATION = '44444444-4444-4444-8444-444444444444'
const ENTRY_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ENTRY_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ENTRY_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const ctx = { userId: USER, workspaceId: WS }
const NOW = new Date('2026-12-02T09:00:00.000Z')

interface EntryRow {
  workspace_id: string
  kind: string
  entity_id: string | null
  relisted: boolean
  created_shop_ids: string[]
}
interface ShopRow {
  id: string
  workspace_id: string
  name: string
}

/** Gerade genug SQL für den Dienst; Transaktionen rollen über eine Kopie zurück. */
class FakeDb {
  entries = new Map<string, EntryRow>()
  shops: ShopRow[] = []
  transactions = 0
  /** Läden, die ein gleichzeitiger commit festschreibt (überleben das eigene Zurückrollen). */
  committedElsewhere: ShopRow[] = []

  query = async (sql: string, params: unknown[] = []): Promise<unknown> => {
    if (sql.includes('pg_advisory_xact_lock')) return []
    if (sql.includes('INSERT INTO dictation_entries')) {
      const [entryId, , workspaceId, , kind] = params as string[]
      if (this.entries.has(entryId!)) return []
      this.entries.set(entryId!, {
        workspace_id: workspaceId!,
        kind: kind!,
        entity_id: null,
        relisted: false,
        created_shop_ids: [],
      })
      return [{ entry_id: entryId }]
    }
    if (sql.includes('UPDATE dictation_entries')) {
      const [entryId, entityId, relisted, shopIds] = params as [string, string, boolean, string[]]
      const row = this.entries.get(entryId)!
      Object.assign(row, { entity_id: entityId, relisted, created_shop_ids: [...shopIds] })
      return [[], 1]
    }
    if (sql.includes('FROM dictation_entries')) {
      const row = this.entries.get(params[0] as string)
      return row ? [{ ...row }] : []
    }
    if (sql.includes('lower(name) = lower($2)')) {
      const [workspaceId, name] = params as string[]
      return this.shops
        .filter(
          (s) => s.workspace_id === workspaceId && s.name.toLowerCase() === name!.toLowerCase(),
        )
        .map((s) => ({ id: s.id }))
    }
    if (sql.includes('id = ANY($2::uuid[])')) {
      const [workspaceId, ids] = params as [string, string[]]
      return this.shops
        .filter((s) => s.workspace_id === workspaceId && ids.includes(s.id))
        .map((s) => ({ id: s.id }))
    }
    throw new Error(`Unerwartete Abfrage: ${sql}`)
  }

  async inTransaction<T>(work: (wc: { manager: FakeDb }) => Promise<T>): Promise<T> {
    this.transactions++
    const entries = new Map([...this.entries].map(([k, v]) => [k, { ...v }]))
    const shops = [...this.shops]
    try {
      return await work({ manager: this })
    } catch (error) {
      this.entries = entries
      this.shops = shops
      throw error
    } finally {
      this.shops.push(...this.committedElsewhere.splice(0))
    }
  }
}

function setup(role: 'OWNER' | 'VIEWER' = 'OWNER') {
  const db = new FakeDb()
  let nextId = 0
  const newId = (prefix: string) =>
    `${prefix}${String(++nextId).padStart(4, '0')}-0000-4000-8000-000000000000`
  const deps = {
    scopes: { forUser: vi.fn(async () => new Scope(USER, WS, role)) },
    tasks: { createWithin: vi.fn(async () => ({ id: newId('1000') })) },
    events: { createWithin: vi.fn(async () => ({ id: newId('2000') })) },
    items: {
      createWithin: vi.fn(async (_ctx: unknown, _wc: unknown, _request: unknown) => ({
        itemId: newId('3000'),
        relisted: false,
        workspaceId: WS,
      })),
    },
    shipments: { createWithin: vi.fn(async () => ({ shipmentId: newId('4000') })) },
    changes: {
      write: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
      stored: vi.fn(async () => null),
    },
    shops: {
      createWithin: vi.fn(async (_ctx: unknown, _wc: unknown, request: { name: string }) => {
        const shop = { id: newId('5000'), workspace_id: WS, name: request.name }
        db.shops.push(shop)
        return { id: shop.id }
      }),
    },
  }
  const service = new DictationCommitService(
    db as never,
    deps.scopes as never,
    { inTransaction: (work: never) => db.inTransaction(work) } as never,
    deps.tasks as never,
    deps.events as never,
    deps.shops as never,
    deps.items as never,
    deps.shipments as never,
    deps.changes as never,
    { now: () => NOW, sleep: async () => undefined },
  )
  return { db, deps, service }
}

const common = { fragment: 'erfunden', flags: [], hints: [], duplicate: null }
const taskDraft: DictationCommittableDraft = {
  kind: 'TASK',
  title: 'Steuererklärung abschicken',
  ...common,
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
}
const itemDraft: DictationCommittableDraft = {
  kind: 'ITEM',
  title: 'Milch',
  ...common,
  quantity: null,
  note: null,
  neededBy: null,
  shops: [{ kind: 'NEW', newShop: 'Coop Neu' }],
  relist: false,
}

function body(...entries: Array<{ entryId: string; draft: object }>): DictationCommitRequestBody {
  return {
    dictationId: DICTATION,
    entries: entries.map((entry) => ({
      entryId: entry.entryId,
      dictatedAt: '2026-12-02T08:00:00.000Z',
      draft: entry.draft as { kind: string },
    })),
  }
}

function okRequest(value: DictationCreateRequest) {
  return { ok: true as const, value }
}

describe('DictationCommitService.commit', () => {
  beforeEach(() => {
    toRequest.mockReset()
    toRequest.mockImplementation((draft) =>
      draft.kind === 'TASK'
        ? okRequest({
            kind: 'TASK',
            request: { title: draft.title, latestEndAt: '2026-12-03T23:00:00.000Z' },
          })
        : okRequest({
            kind: 'ITEM',
            request: { name: draft.title, shops: [{ newShop: 'Coop Neu' }] },
          }),
    )
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('Deadlock in der Transaktion eines Eintrags: einmal wiederholt, dann CREATED', async () => {
    const { db, deps, service } = setup()
    deps.tasks.createWithin.mockImplementationOnce(async () => {
      throw new QueryFailedError(
        'INSERT …',
        [],
        Object.assign(new Error('deadlock detected'), { code: '40P01' }),
      )
    })
    const response = await service.commit(ctx, body({ entryId: ENTRY_A, draft: taskDraft }))
    expect(response.results[0]).toMatchObject({ status: 'CREATED', error: null })
    expect(db.transactions).toBe(2)
    expect(deps.tasks.createWithin).toHaveBeenCalledTimes(2)
  })

  it('ein zweiter Deadlock in Folge → FAILED, keine Endlosschleife', async () => {
    const { db, deps, service } = setup()
    deps.tasks.createWithin.mockImplementation(async () => {
      throw Object.assign(new Error('could not serialize access'), { code: '40001' })
    })
    const response = await service.commit(ctx, body({ entryId: ENTRY_A, draft: taskDraft }))
    expect(response.results[0]).toMatchObject({ status: 'FAILED', error: { code: 'ERROR' } })
    expect(db.transactions).toBe(2)
    expect(db.entries.has(ENTRY_A)).toBe(false)
  })

  it('dictatedAt wird wie beim Aufteilen begrenzt (Jahr 2999 → jetzt)', async () => {
    const { service } = setup()
    const request = body({ entryId: ENTRY_A, draft: taskDraft })
    request.entries[0]!.dictatedAt = '2999-01-01T00:00:00.000Z'
    await service.commit(ctx, request)
    expect(toRequest.mock.calls[0]![1]).toEqual({ dictatedAt: NOW })
    const plausible = body({ entryId: ENTRY_B, draft: taskDraft })
    await service.commit(ctx, plausible)
    expect(toRequest.mock.calls[1]![1]).toEqual({
      dictatedAt: new Date('2026-12-02T08:00:00.000Z'),
    })
  })

  it('VIEWER → 403 für die ganze Anfrage, nichts versucht', async () => {
    const { db, service } = setup('VIEWER')
    await expect(
      service.commit(ctx, body({ entryId: ENTRY_A, draft: taskDraft })),
    ).rejects.toBeInstanceOf(ForbiddenException)
    expect(db.transactions).toBe(0)
  })

  it('Hinweiskarte und Karte ohne Art → FAILED INVALID an «kind», ohne Transaktion', async () => {
    const { db, deps, service } = setup()
    const response = await service.commit(
      ctx,
      body(
        {
          entryId: ENTRY_A,
          draft: { kind: 'CHANGE_NOTICE', title: 'Zahnarzt verschieben', fragment: 'x' },
        },
        { entryId: ENTRY_B, draft: { kind: 'UNTYPED', title: 'Velo', ...common } },
        { entryId: ENTRY_C, draft: taskDraft },
      ),
    )
    expect(
      response.results.map((r) => [r.entryId, r.status, r.error?.code, r.error?.path]),
    ).toEqual([
      [ENTRY_A, 'FAILED', 'INVALID', 'kind'],
      [ENTRY_B, 'FAILED', 'INVALID', 'kind'],
      [ENTRY_C, 'CREATED', undefined, undefined],
    ])
    expect(response.results[0]!.error!.message).toContain('alte Hinweiskarte')
    expect(response.results[1]!.error!.message).toBe('Art wählen')
    expect(db.transactions).toBe(1)
    expect(deps.tasks.createWithin).toHaveBeenCalledTimes(1)
    expect(db.entries.has(ENTRY_A)).toBe(false)
    expect(db.entries.has(ENTRY_B)).toBe(false)
  })

  it('kaputter Entwurf → FAILED INVALID mit dem Pfad ohne «draft.»', async () => {
    const { db, service } = setup()
    const response = await service.commit(
      ctx,
      body({ entryId: ENTRY_A, draft: { ...taskDraft, estimatedMinutes: -5 } }),
    )
    expect(response.results[0]).toMatchObject({
      status: 'FAILED',
      kind: 'TASK',
      id: null,
      createdShopIds: [],
      error: { code: 'INVALID', path: 'estimatedMinutes' },
    })
    expect(db.transactions).toBe(0)
  })

  it('rote Karte aus draftToCreateRequest → FAILED INVALID mit Pfad und Text', async () => {
    const { service } = setup()
    toRequest.mockReturnValueOnce({
      ok: false,
      issues: [{ path: 'dueDate', message: 'liegt in der Vergangenheit' }],
    })
    const response = await service.commit(ctx, body({ entryId: ENTRY_A, draft: taskDraft }))
    expect(response.results[0]!.error).toEqual({
      code: 'INVALID',
      message: 'liegt in der Vergangenheit',
      path: 'dueDate',
    })
  })

  it('volle Prüfung des Create-Requests: Pfad zeigt auf das Feld der Karte', async () => {
    const { deps, service } = setup()
    toRequest.mockReturnValueOnce(
      okRequest({ kind: 'TASK', request: { title: 'x', latestEndAt: 'kein Datum' } }),
    )
    const response = await service.commit(ctx, body({ entryId: ENTRY_A, draft: taskDraft }))
    expect(response.results[0]!.error).toMatchObject({ code: 'INVALID', path: 'dueDate' })
    expect(deps.tasks.createWithin).not.toHaveBeenCalled()
  })

  it('zweimal dieselbe entryId legt einmal an, auch nach Bearbeiten der Karte', async () => {
    const { deps, service } = setup()
    const first = await service.commit(ctx, body({ entryId: ENTRY_A, draft: taskDraft }))
    const edited = { ...taskDraft, title: 'Steuern erledigen' }
    const again = await service.commit(ctx, body({ entryId: ENTRY_A, draft: edited }))
    // Bearbeitet und inzwischen rot: trotzdem das Gespeicherte, nicht FAILED.
    const broken = await service.commit(
      ctx,
      body({ entryId: ENTRY_A, draft: { ...taskDraft, title: 7 } }),
    )
    expect(first.results[0]).toMatchObject({ status: 'CREATED', kind: 'TASK', error: null })
    expect(again.results).toEqual(first.results)
    expect(broken.results).toEqual(first.results)
    expect(deps.tasks.createWithin).toHaveBeenCalledTimes(1)
  })

  it('Karte eines anderen Mandanten → FAILED ENTRY_TAKEN ohne Angaben', async () => {
    const { db, deps, service } = setup()
    db.entries.set(ENTRY_A, {
      workspace_id: OTHER_WS,
      kind: 'TASK',
      entity_id: '99999999-9999-4999-8999-999999999999',
      relisted: false,
      created_shop_ids: [],
    })
    const response = await service.commit(ctx, body({ entryId: ENTRY_A, draft: taskDraft }))
    expect(response.results[0]).toEqual({
      entryId: ENTRY_A,
      status: 'FAILED',
      kind: null,
      id: null,
      createdShopIds: [],
      noop: false,
      undoable: false,
      error: {
        code: 'ENTRY_TAKEN',
        message: 'Diese Karte lässt sich nicht speichern.',
        path: null,
      },
    })
    expect(deps.tasks.createWithin).not.toHaveBeenCalled()
  })

  it('zwei Karten mit demselben neuen Laden ergeben einen Laden', async () => {
    const { db, deps, service } = setup()
    const response = await service.commit(
      ctx,
      body({ entryId: ENTRY_A, draft: itemDraft }, { entryId: ENTRY_B, draft: itemDraft }),
    )
    expect(deps.shops.createWithin).toHaveBeenCalledTimes(1)
    expect(db.shops).toHaveLength(1)
    const shopId = db.shops[0]!.id
    expect(response.results[0]!.createdShopIds).toEqual([shopId])
    expect(response.results[1]!.createdShopIds).toEqual([])
    expect(deps.items.createWithin.mock.calls[1]![2]).toEqual({
      name: 'Milch',
      shops: [{ shopId }],
    })
    expect(db.entries.get(ENTRY_A)!.created_shop_ids).toEqual([shopId])
  })

  it('Namenskonflikt beim Anlegen des Ladens → Eintrag einmal wiederholt, kein Fehler', async () => {
    const { db, deps, service } = setup()
    deps.shops.createWithin.mockImplementationOnce(async () => {
      // Ein gleichzeitiger commit schreibt den Laden gleichen Namens fest;
      // der Eindeutigkeitsindex lässt dieses INSERT scheitern.
      db.committedElsewhere.push({
        id: '66666666-6666-4666-8666-666666666666',
        workspace_id: WS,
        name: 'coop neu',
      })
      const error = new QueryFailedError('INSERT INTO shops …', [], new Error('23505'))
      Object.assign(error, { code: '23505', constraint: 'ux_shops_name' })
      throw error
    })
    const response = await service.commit(ctx, body({ entryId: ENTRY_A, draft: itemDraft }))
    expect(db.transactions).toBe(2)
    expect(deps.shops.createWithin).toHaveBeenCalledTimes(1)
    expect(response.results[0]).toMatchObject({
      status: 'CREATED',
      createdShopIds: [],
      error: null,
    })
    expect(deps.items.createWithin.mock.calls[0]![2]).toEqual({
      name: 'Milch',
      shops: [{ shopId: '66666666-6666-4666-8666-666666666666' }],
    })
  })

  it('gelöschter Laden → FAILED SHOP_DELETED mit Pfad, Zeile zurückgerollt', async () => {
    const { db, service } = setup()
    toRequest.mockReturnValueOnce(
      okRequest({
        kind: 'SHIPMENT',
        request: {
          direction: 'IN',
          title: 'Monitor',
          shopId: { shopId: '77777777-7777-4777-8777-777777777777' },
        },
      }),
    )
    const response = await service.commit(ctx, body({ entryId: ENTRY_A, draft: taskDraft }))
    expect(response.results[0]!.error).toEqual({
      code: 'SHOP_DELETED',
      message: 'Ort gelöscht',
      path: 'merchant',
    })
    expect(db.entries.has(ENTRY_A)).toBe(false)
  })

  it('besorgter Artikel gleichen Namens → RELISTED', async () => {
    const { deps, service } = setup()
    deps.items.createWithin.mockResolvedValueOnce({
      itemId: '88888888-8888-4888-8888-888888888888',
      relisted: true,
      workspaceId: WS,
    })
    const response = await service.commit(ctx, body({ entryId: ENTRY_A, draft: itemDraft }))
    expect(response.results[0]).toMatchObject({
      status: 'RELISTED',
      kind: 'ITEM',
      id: '88888888-8888-4888-8888-888888888888',
    })
  })

  it('unerwarteter Fehler → FAILED ERROR, geloggt nur mit Kennung, Art und Klasse', async () => {
    const { deps, service } = setup()
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    deps.tasks.createWithin.mockRejectedValueOnce(new TypeError('Steuererklärung kaputt'))
    const response = await service.commit(
      ctx,
      body({ entryId: ENTRY_A, draft: taskDraft }, { entryId: ENTRY_B, draft: taskDraft }),
    )
    expect(response.results.map((r) => r.status)).toEqual(['FAILED', 'CREATED'])
    expect(response.results[0]!.error).toEqual({
      code: 'ERROR',
      message: 'Speichern fehlgeschlagen.',
      path: null,
    })
    expect(warn).toHaveBeenCalledTimes(1)
    const line = String(warn.mock.calls[0]![0])
    expect(line).toContain(ENTRY_A)
    expect(line).toContain('TASK')
    expect(line).toContain('TypeError')
    expect(line).not.toContain('Steuer')
  })
})

// ── Änderungskarten (`docs/spec-diktat-aendern.md`, 11) ──────────────────────

describe('commitErrorOf: Änderungen', () => {
  it('OPEN_SUBTASKS bekommt die handlungsleitende Meldung', () => {
    const error = new ConflictException({
      message: 'Diese Aufgabe hat 2 offene Schritte.',
      code: 'OPEN_SUBTASKS',
    })
    expect(commitErrorOf(error)).toEqual({
      code: 'OPEN_SUBTASKS',
      message: 'Die Aufgabe hat noch offene Schritte. Bitte in der Aufgabe abschliessen.',
      path: 'op',
    })
  })

  it('DictationChangeFailure mit Code und Feld der Karte', () => {
    expect(commitErrorOf(new DictationChangeFailure('TARGET_GONE', 'weg', 'target'))).toEqual({
      code: 'TARGET_GONE',
      message: 'weg',
      path: 'target',
    })
  })
})

describe('DictationCommitService.commit: Vorprüfung der Änderungskarten', () => {
  const before = {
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
  const candidate = {
    entityKind: 'EVENT' as const,
    entityId: '44444444-4444-4444-8444-444444444444',
    label: 'Termin Physio',
    score: 1,
    before,
  }
  const change = (partial: Record<string, unknown>) => ({
    kind: 'CHANGE',
    title: 'Physio',
    fragment: 'erfunden',
    flags: [],
    hints: [],
    duplicate: null,
    op: 'UPDATE',
    targetKind: 'EVENT',
    query: { title: 'Physio', day: null, dayFlexible: false, time: null, shop: null },
    candidates: [candidate],
    targetState: 'FOUND',
    targetId: candidate.entityId,
    changes: { ...EMPTY_CHANGE_VALUES, date: '2026-12-07' },
    ...partial,
  })

  it('ohne Wahl, ohne Operation, rote Marke → FAILED INVALID mit Feld, ohne Transaktion', async () => {
    const { service, db, deps } = setup()
    const response = await service.commit(
      ctx,
      body(
        { entryId: ENTRY_A, draft: change({ targetId: null, targetState: 'AMBIGUOUS' }) },
        { entryId: ENTRY_B, draft: change({ op: null }) },
        {
          entryId: ENTRY_C,
          draft: change({ changes: { ...EMPTY_CHANGE_VALUES, date: '2026-12-03' } }),
        },
      ),
    )
    expect(response.results.map((r) => [r.status, r.error?.code, r.error?.path])).toEqual([
      ['FAILED', 'INVALID', 'target'],
      ['FAILED', 'INVALID', 'op'],
      ['FAILED', 'INVALID', 'card'],
    ])
    expect(db.transactions).toBe(0)
    expect(deps.changes.write).not.toHaveBeenCalled()
  })

  it('gültige Änderung geht an den Änderungsdienst', async () => {
    const { service, deps } = setup()
    deps.changes.write.mockResolvedValue({
      entryId: ENTRY_A,
      status: 'CHANGED',
      kind: 'EVENT',
      id: candidate.entityId,
      createdShopIds: [],
      noop: false,
      undoable: true,
      error: null,
    })
    const response = await service.commit(ctx, body({ entryId: ENTRY_A, draft: change({}) }))
    expect(response.results[0]).toMatchObject({ status: 'CHANGED', undoable: true })
    expect(deps.changes.write).toHaveBeenCalledTimes(1)
  })
})
