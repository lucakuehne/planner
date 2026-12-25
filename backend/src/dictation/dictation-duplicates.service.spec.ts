import { ForbiddenException } from '@nestjs/common'
import {
  duplicateKey,
  duplicateLabel,
  eventCandidateDays,
  findDuplicate,
  isRelist,
  trackingKey,
  type EventDto,
  type WorkspaceRole,
} from '@planner/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Scope } from '../common/access-scope.service'
import { DictationDuplicatesService, eventDayWindows } from './dictation-duplicates.service'

/*
 * Kandidaten und `duplicates` (`docs/spec-diktat.md`, 4.7) ohne Postgres:
 * welche Arten geladen werden, die Fenster für den Kalender und die Regeln
 * von `check`. Die Vergleiche selbst (S1) sind hier ersetzt; gegen Postgres
 * prüfen die API-Tests (Paket T).
 */

vi.mock('@planner/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@planner/shared')>()
  return {
    ...actual,
    duplicateKey: vi.fn((text: string) => text.trim().toLowerCase()),
    trackingKey: vi.fn((text: string | null | undefined) =>
      (text ?? '').replace(/[^0-9a-z]/gi, '').toLowerCase(),
    ),
    duplicateLabel: vi.fn(
      (input: { entityKind: string; title: string }) => `${input.entityKind} ${input.title}`,
    ),
    eventCandidateDays: vi.fn((event: { startDate: string | null }) => [
      event.startDate ?? '2026-12-03',
    ]),
    findDuplicate: vi.fn(() => null),
    isRelist: vi.fn(() => false),
  }
})

const WS = '11111111-1111-4111-8111-111111111111'
const USER = '33333333-3333-4333-8333-333333333333'
const NOW = new Date('2026-12-02T09:00:00Z')
const ctx = { userId: USER, workspaceId: WS }

function setup(role: WorkspaceRole = 'OWNER') {
  const sql: string[] = []
  const dataSource = {
    query: vi.fn(async (text: string, params: unknown[]) => {
      sql.push(text)
      expect(params[0]).toBe(WS)
      if (text.includes('FROM tasks')) {
        return [
          {
            id: 'task-1',
            title: 'Steuern erledigen',
            latest_end_at: new Date('2026-12-04T23:00:00Z'),
            created_at: new Date('2026-11-30T10:00:00Z'),
          },
        ]
      }
      if (text.includes('DISTINCT lower(btrim(pi.name))')) return [{ name: 'milch' }]
      if (text.includes('FROM procurement_items')) {
        return [{ id: 'item-1', name: 'Reis', created_at: new Date('2026-11-30T10:00:00Z') }]
      }
      if (text.includes('FROM shipments')) {
        return [
          {
            id: 'ship-1',
            title: 'Galaxus Monitor',
            tracking: '99 00 1234',
            created_at: new Date('2026-11-29T10:00:00Z'),
          },
        ]
      }
      return []
    }),
  }
  const event = {
    id: 'event-1',
    title: 'Zahnarzt',
    isAllDay: false,
    startDate: null,
    endDate: null,
    startsAt: '2026-12-03T13:30:00.000Z',
    endsAt: '2026-12-03T14:30:00.000Z',
    status: 'CONFIRMED',
    createdAt: '2026-11-28T10:00:00.000Z',
  } as unknown as EventDto
  const calendar = { eventsBetween: vi.fn(async () => [event, event]) }
  const templates = {
    candidates: vi.fn(async () => [
      { id: 'tpl', name: 'Wäsche waschen', stepCount: 3, updatedAt: '2026-12-01T00:00:00.000Z' },
    ]),
  }
  const scopes = { forUser: vi.fn(async () => new Scope(USER, WS, role)) }
  const service = new DictationDuplicatesService(
    { now: () => NOW, sleep: async () => {} },
    dataSource as never,
    scopes as never,
    calendar as never,
    templates as never,
  )
  return { service, sql, calendar, templates }
}

beforeEach(() => {
  vi.mocked(findDuplicate).mockClear()
  vi.mocked(isRelist).mockClear()
  vi.mocked(duplicateLabel).mockClear()
  vi.mocked(eventCandidateDays).mockClear()
})

describe('eventDayWindows', () => {
  it('sortiert, entdoppelt und teilt in Läufe von höchstens 31 Tagen', () => {
    expect(eventDayWindows([])).toEqual([])
    expect(eventDayWindows(['2026-12-05', '2026-12-03', '2026-12-05'])).toEqual([
      { first: '2026-12-03', last: '2026-12-05' },
    ])
    expect(eventDayWindows(['2026-12-01', '2026-12-31', '2027-01-01', '2027-03-01'])).toEqual([
      { first: '2026-12-01', last: '2026-12-31' },
      { first: '2027-01-01', last: '2027-01-01' },
      { first: '2027-03-01', last: '2027-03-01' },
    ])
  })
})

describe('Vorlagen', () => {
  const ask = (t: ReturnType<typeof setup>, kind: 'TASK' | 'ITEM', titles: string[]) =>
    t.service.check({ userId: USER, workspaceId: WS }, {
      entries: titles.map((title, index) => ({ entryId: `e${index}`, kind, title })),
    } as never)
  it('nur bei Aufgaben, einmal je Anfrage geladen', async () => {
    const t = setup()
    const { results } = await ask(t, 'TASK', ['Die Wäsche waschen', 'Wäsche', 'Steuern'])
    const match = { id: 'tpl', name: 'Wäsche waschen', stepCount: 3 }
    expect(results.map((r) => r.template)).toEqual([
      { ...match, exact: true },
      { ...match, exact: false },
      null,
    ])
    expect(t.templates.candidates).toHaveBeenCalledTimes(1)

    const items = setup()
    expect((await ask(items, 'ITEM', ['Wäsche waschen'])).results[0]!.template).toBeNull()
    expect(items.templates.candidates).not.toHaveBeenCalled()
  })
})

describe('DictationDuplicatesService.candidates', () => {
  it('lädt nur die Arten, die die Proben brauchen', async () => {
    const t = setup()
    const scope = new Scope(USER, WS, 'OWNER')
    const result = await t.service.candidates(scope, [
      { kind: 'TASK', key: 'steuern erledigen', trackingKey: null, days: [] },
    ])
    expect(t.sql).toHaveLength(1)
    expect(t.sql[0]).toContain('FROM tasks')
    expect(t.sql[0]).toContain(`s.category NOT IN ('DONE', 'CANCELLED')`)
    expect(t.calendar.eventsBetween).not.toHaveBeenCalled()
    expect(result.acquiredItemNames).toEqual([])
    expect(result.candidates).toEqual([
      expect.objectContaining({
        entityKind: 'TASK',
        entityId: 'task-1',
        key: 'steuern erledigen',
        createdAt: '2026-11-30T10:00:00.000Z',
      }),
    ])
    // Frist «bis Fr 04.12.»: exklusive Grenze Sa 00:00 Zürich → Tag davor.
    expect(duplicateLabel).toHaveBeenCalledWith(
      { entityKind: 'TASK', title: 'Steuern erledigen', dueDay: '2026-12-04' },
      '2026-12-02',
    )
  })

  it('Termine über den Kalender, in Fenstern von höchstens 31 Tagen, nach id entdoppelt', async () => {
    const t = setup()
    const scope = new Scope(USER, WS, 'OWNER')
    const result = await t.service.candidates(
      scope,
      [
        { kind: 'EVENT', key: 'zahnarzt', trackingKey: null, days: ['2026-12-03'] },
        { kind: 'EVENT', key: 'ferien', trackingKey: null, days: ['2027-02-10', '2027-02-11'] },
      ],
      '2026-12-02',
    )
    expect(t.sql).toEqual([])
    expect(t.calendar.eventsBetween).toHaveBeenCalledTimes(2)
    expect(t.calendar.eventsBetween).toHaveBeenNthCalledWith(
      1,
      scope,
      new Date('2026-12-02T23:00:00.000Z'),
      new Date('2026-12-03T23:00:00.000Z'),
    )
    expect(t.calendar.eventsBetween).toHaveBeenNthCalledWith(
      2,
      scope,
      new Date('2027-02-09T23:00:00.000Z'),
      new Date('2027-02-11T23:00:00.000Z'),
    )
    expect(result.candidates).toHaveLength(1)
    expect(result.candidates[0]).toMatchObject({ entityKind: 'EVENT', entityId: 'event-1' })
    // Uhrzeit des Labels in Zürcher Zeit.
    expect(duplicateLabel).toHaveBeenCalledWith(
      expect.objectContaining({ entityKind: 'EVENT', startTime: '14:30', isAllDay: false }),
      '2026-12-02',
    )
  })

  it('Artikel: offene als Kandidaten, besorgte als Namen', async () => {
    const t = setup()
    const result = await t.service.candidates(new Scope(USER, WS, 'OWNER'), [
      { kind: 'ITEM', key: 'reis', trackingKey: null, days: [] },
    ])
    expect(t.sql).toHaveLength(2)
    expect(t.sql[0]).toContain('acquired_at IS NULL AND deleted_at IS NULL')
    expect(t.sql[1]).toContain(`sh.out_kind = 'RETURN'`)
    expect(t.sql[1]).not.toContain('FOR UPDATE')
    expect(result.acquiredItemNames).toEqual(['milch'])
    expect(result.candidates).toEqual([
      expect.objectContaining({ entityKind: 'ITEM', key: 'reis' }),
    ])
  })

  it('Sendungen: offen, mit Nummernschlüssel', async () => {
    const t = setup()
    const result = await t.service.candidates(new Scope(USER, WS, 'OWNER'), [
      { kind: 'SHIPMENT', key: '', trackingKey: '99001234', days: [] },
    ])
    expect(t.sql[0]).toContain('done_at IS NULL AND deleted_at IS NULL')
    expect(result.candidates).toEqual([
      expect.objectContaining({ entityKind: 'SHIPMENT', trackingKey: '99001234' }),
    ])
  })
})

describe('DictationDuplicatesService.check', () => {
  it('VIEWER → 403', async () => {
    const t = setup('VIEWER')
    await expect(
      t.service.check(ctx, {
        entries: [{ entryId: crypto.randomUUID(), kind: 'TASK', title: 'Steuern' }],
      }),
    ).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('Proben aus dem Rumpf; relist nur bei Besorgen ohne Treffer; leerer Schlüssel trifft nie', async () => {
    const t = setup()
    const existing = {
      source: 'EXISTING' as const,
      entityKind: 'TASK' as const,
      entityId: 'task-1',
      label: 'TASK Steuern erledigen',
      match: 'TITLE' as const,
    }
    vi.mocked(findDuplicate).mockImplementation((probe) =>
      probe.kind === 'TASK' ? existing : null,
    )
    vi.mocked(isRelist).mockImplementation((title) => title === 'Milch')
    const ids = Array.from({ length: 5 }, () => crypto.randomUUID())

    const response = await t.service.check(ctx, {
      entries: [
        { entryId: ids[0]!, kind: 'TASK', title: ' Steuern erledigen ' },
        { entryId: ids[1]!, kind: 'ITEM', title: 'Milch' },
        { entryId: ids[2]!, kind: 'TASK', title: '   ' },
        { entryId: ids[3]!, kind: 'EVENT', title: 'Zahnarzt' },
        { entryId: ids[4]!, kind: 'SHIPMENT', title: '', tracking: '99.00.1234' },
      ],
    })

    expect(response.results).toEqual([
      { entryId: ids[0], duplicate: existing, relist: false, template: null },
      { entryId: ids[1], duplicate: null, relist: true, template: null },
      { entryId: ids[2], duplicate: null, relist: false, template: null },
      { entryId: ids[3], duplicate: null, relist: false, template: null },
      { entryId: ids[4], duplicate: null, relist: false, template: null },
    ])
    // Leerer Titel und Termin ohne Tage: findDuplicate wird gar nicht gefragt;
    // eine Sendung mit Nummer schon.
    const asked = vi.mocked(findDuplicate).mock.calls.map(([probe]) => probe)
    expect(asked).toEqual([
      { kind: 'TASK', key: 'steuern erledigen', trackingKey: null, days: [] },
      { kind: 'ITEM', key: 'milch', trackingKey: null, days: [] },
      { kind: 'SHIPMENT', key: '', trackingKey: '99001234', days: [] },
    ])
    expect(vi.mocked(isRelist).mock.calls).toEqual([['Milch', ['milch']]])
    expect(duplicateKey).toHaveBeenCalled()
    expect(trackingKey).toHaveBeenCalledWith('99.00.1234')
  })
})
