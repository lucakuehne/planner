import { randomUUID } from 'node:crypto'
import {
  EMPTY_CHANGE_VALUES,
  type DictationChangeDraft,
  type DictationChangeValues,
  type DictationTargetCandidate,
} from '@planner/shared'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  DICTATION_NOW,
  commit,
  commitOk,
  dictationTablesAsText,
  enableFakeDictation,
  fixDictationClock,
  handCase,
  parseBody,
  parseOk,
  runRows,
} from './dictation-helpers'
import { messageReply, type FakeAnthropic } from './fake-anthropic'
import {
  createFirstUser,
  createItem,
  createShipment,
  createShop,
  createTask,
  inviteUser,
  type TestUser,
} from './fixtures'
import { DictationResultsService } from '../src/dictation/dictation-results.service'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Bestehendes per Diktat ändern (`docs/spec-diktat-aendern.md`, 16.3): Suche,
 * Neuprüfung, Übernehmen je Art und Operation, Konflikt, Idempotenz,
 * Rückgängig, Rechte und Mandant. Kein Netz: Antworten der KI kommen aus dem
 * falschen `fetch` (von Hand geschriebene Fälle, `fixtures/aenderungen-von-hand.json`).
 *
 * «Jetzt» ist Mi 02.12.2026, 09:15 Zürich (wie die Messreihe).
 */
let harness: ApiHarness
let anthropic: FakeAnthropic
let luca: TestUser

beforeAll(async () => {
  anthropic = enableFakeDictation()
  fixDictationClock()
  harness = await startApiHarness()
}, 180_000)

afterAll(async () => {
  await harness?.stop()
})

beforeEach(async () => {
  fixDictationClock()
  await harness.reset()
  anthropic.reset()
  luca = await createFirstUser(harness)
})

afterEach(() => {
  expect(anthropic.unexpectedCalls).toBe(0)
})

// ── Bausteine ────────────────────────────────────────────────────────────────

async function ok(response: Promise<{ status: number; body: any }>, status = 200): Promise<any> {
  const result = await response
  expect(result.status, JSON.stringify(result.body)).toBe(status)
  return result.body
}

/** POST-Handlungen antworten je nach Endpunkt mit 200 oder 201. */
async function done(response: Promise<{ status: number; body: any }>): Promise<any> {
  const result = await response
  expect([200, 201], JSON.stringify(result.body)).toContain(result.status)
  return result.body
}

async function createEvent(user: TestUser, body: Record<string, unknown>): Promise<any> {
  return ok(user.client.post('/events', body), 201)
}

type Kind = 'TASK' | 'EVENT' | 'ITEM' | 'SHIPMENT'

interface TargetsEntry {
  entryId?: string
  op?: 'UPDATE' | 'DONE' | 'DELETE' | null
  targetKind?: Kind | null
  title: string
  day?: string | null
  dayFlexible?: boolean
  time?: string | null
  shop?: string | null
  targetId?: string | null
  ready?: boolean
}

function targets(user: TestUser, entries: TargetsEntry[]) {
  return user.client.post('/capture/dictation/targets', {
    entries: entries.map((e) => ({
      entryId: e.entryId ?? randomUUID(),
      op: e.op ?? 'UPDATE',
      targetKind: e.targetKind ?? null,
      query: {
        title: e.title,
        day: e.day ?? null,
        dayFlexible: e.dayFlexible ?? false,
        time: e.time ?? null,
        shop: e.shop ?? null,
      },
      targetId: e.targetId ?? null,
      ready: e.ready ?? false,
    })),
  })
}

async function targetsOk(user: TestUser, entries: TargetsEntry[]): Promise<any[]> {
  return (await ok(targets(user, entries))).results
}

/** Der eine Kandidat zu einer Suche (FOUND). */
async function found(user: TestUser, entry: TargetsEntry): Promise<DictationTargetCandidate> {
  const [result] = await targetsOk(user, [entry])
  expect(result.targetState, JSON.stringify(result)).toBe('FOUND')
  return result.candidates.find((c: DictationTargetCandidate) => c.entityId === result.targetId)
}

function changeCard(
  candidate: DictationTargetCandidate,
  op: 'UPDATE' | 'DONE' | 'DELETE',
  changes: Partial<DictationChangeValues> = {},
): DictationChangeDraft {
  return {
    kind: 'CHANGE',
    title: candidate.before.title,
    fragment: 'erfunden',
    flags: [],
    hints: [],
    duplicate: null,
    op,
    targetKind: candidate.entityKind,
    query: { title: candidate.before.title, day: null, dayFlexible: false, time: null, shop: null },
    candidates: [candidate],
    targetState: 'FOUND',
    targetId: candidate.entityId,
    changes: { ...EMPTY_CHANGE_VALUES, ...changes },
  }
}

async function commitChange(
  user: TestUser,
  card: DictationChangeDraft,
  entryId: string = randomUUID(),
): Promise<any> {
  const [result] = await commitOk(user, [{ entryId, draft: card }])
  return { ...result, entryId }
}

function undo(user: TestUser, entryIds: string[]) {
  return user.client.post('/capture/dictation/undo', { entryIds })
}
async function undoOk(user: TestUser, entryIds: string[]): Promise<any[]> {
  return (await ok(undo(user, entryIds))).results
}

async function task(user: TestUser, id: string): Promise<any> {
  return ok(user.client.get(`/tasks/${id}`))
}
async function event(user: TestUser, id: string): Promise<any> {
  return ok(user.client.get(`/events/${encodeURIComponent(id)}`))
}

/** Do 03.12.2026, 14:00–15:00 Zürich. */
const PHYSIO = {
  title: 'Physio',
  startsAt: '2026-12-03T14:00:00+01:00',
  endsAt: '2026-12-03T15:00:00+01:00',
}

const WEEKLY_THURSDAY = {
  rule: {
    freq: 'WEEKLY',
    interval: 1,
    byDay: [{ weekday: 'TH', nth: null }],
    byMonthDay: [],
    byMonth: [],
  },
  end: { kind: 'NEVER' },
}

// ── Suche ────────────────────────────────────────────────────────────────────

describe('Suche (targets)', () => {
  it('offene Aufgabe trifft, erledigte und gelöschte nicht', async () => {
    const open = await createTask(luca, { title: 'Offerte Maler einholen' })
    const doneId = await createTask(luca, { title: 'Offerte Gärtner einholen' })
    await done(luca.client.post(`/tasks/${doneId}/complete`, {}))
    const gone = await createTask(luca, { title: 'Offerte Dach einholen' })
    await luca.client.delete(`/tasks/${gone}`)

    const [result] = await targetsOk(luca, [{ title: 'Offerte', targetKind: 'TASK' }])
    expect(result.candidates.map((c: any) => c.entityId)).toEqual([open])
    expect(result).toMatchObject({ targetState: 'FOUND', targetId: open, targetGone: false })
    expect(result.candidates[0].before).toMatchObject({ kind: 'TASK', statusCategory: 'OPEN' })
  })

  it('Termin mit Tageshinweis (auch 23:30 Ortszeit) und ohne Hinweis bis 60 Tage', async () => {
    const late = await createEvent(luca, {
      title: 'Nachtzug',
      startsAt: '2026-12-03T23:30:00+01:00',
      endsAt: '2026-12-04T00:30:00+01:00',
    })
    await createEvent(luca, {
      title: 'Nachtzug',
      startsAt: '2027-03-01T10:00:00+01:00',
      endsAt: '2027-03-01T11:00:00+01:00',
    })
    const [withDay] = await targetsOk(luca, [{ title: 'Nachtzug', day: '2026-12-03' }])
    expect(withDay).toMatchObject({ targetState: 'FOUND', targetId: late.id })
    expect(withDay.candidates[0].before).toMatchObject({
      date: '2026-12-03',
      startTime: '23:30',
      endDate: '2026-12-04',
    })
    // Ohne Tag: nur bis 60 Tage voraus (der März-Termin fehlt).
    const [noDay] = await targetsOk(luca, [{ title: 'Nachtzug' }])
    expect(noDay.candidates.map((c: any) => c.entityId)).toEqual([late.id])
  })

  it('Serienvorkommen mit Instanzschlüssel, mehrere zusammengefasst', async () => {
    await createEvent(luca, {
      title: 'Training',
      startsAt: '2026-12-03T18:00:00+01:00',
      endsAt: '2026-12-03T19:30:00+01:00',
      recurrence: WEEKLY_THURSDAY,
    })
    const [result] = await targetsOk(luca, [{ title: 'Training', targetKind: 'EVENT' }])
    expect(result.candidates).toHaveLength(1)
    expect(result.candidates[0].entityId).toMatch(/@/)
    expect(result.candidates[0].label).toContain('(Serie, nur dieser Termin)')
    expect(result.candidates[0].before).toMatchObject({
      date: '2026-12-03',
      seriesId: expect.any(String),
    })
  })

  it('Artikel mit Laden trifft, gekaufter nicht; Sendung offen ja, erledigte nicht', async () => {
    const coop = await createShop(luca, 'Coop')
    const oil = await createItem(luca, { name: 'Olivenöl', shops: [{ shopId: coop }] })
    const milk = await createItem(luca, { name: 'Olivenöl extra' })
    await ok(luca.client.post(`/procurement/items/${milk.item.id}/acquire`, { acquired: true }))
    const open = await createShipment(luca, { direction: 'IN', title: 'Paket Galaxus' })
    const closed = await createShipment(luca, { direction: 'IN', title: 'Paket Galaxus alt' })
    await ok(luca.client.post(`/procurement/shipments/${closed.shipment.id}/done`, { done: true }))

    const [item, shipment] = await targetsOk(luca, [
      { title: 'Olivenöl', shop: 'Coop', op: 'DONE' },
      { title: 'Paket Galaxus', targetKind: 'SHIPMENT', op: 'DONE' },
    ])
    expect(item).toMatchObject({ targetState: 'FOUND', targetId: oil.item.id })
    expect(item.candidates[0].before.shops).toEqual([{ shopId: coop, name: 'Coop' }])
    expect(shipment.candidates.map((c: any) => c.entityId)).toEqual([open.shipment.id])
  })

  it('«liegt bereit» reiht wie beim Aufteilen: die erwartete Sendung vorn', async () => {
    const expected = await createShipment(luca, { direction: 'IN', title: 'Zalando Paket' })
    await createShipment(luca, { direction: 'OUT', outKind: 'RETURN', title: 'Zalando Paket' })
    const [plain, ready] = await targetsOk(luca, [
      { title: 'Zalando Paket', targetKind: 'SHIPMENT' },
      { title: 'Zalando Paket', targetKind: 'SHIPMENT', ready: true },
    ])
    expect(plain.targetState).toBe('AMBIGUOUS')
    expect(ready).toMatchObject({ targetState: 'FOUND', targetId: expected.shipment.id })
  })

  it('fremder Mandant liefert nichts', async () => {
    await createTask(luca, { title: 'Steuererklärung abschicken' })
    await createEvent(luca, PHYSIO)
    const partner = await inviteUser(harness, luca)
    const results = await targetsOk(partner, [
      { title: 'Steuererklärung' },
      { title: 'Physio', day: '2026-12-03' },
    ])
    for (const result of results)
      expect(result).toMatchObject({ targetState: 'NONE', candidates: [] })
  })

  it('gewählt bleibt gewählt nach Umbenennen; gelöscht → targetGone', async () => {
    const id = await createTask(luca, { title: 'Formular Gemeinde' })
    await ok(luca.client.patch(`/tasks/${id}`, { title: 'Antrag Steueramt' }))
    const [kept] = await targetsOk(luca, [{ title: 'Formular', targetKind: 'TASK', targetId: id }])
    expect(kept).toMatchObject({ targetId: id, targetGone: false })
    expect(kept.candidates[0]).toMatchObject({
      entityId: id,
      before: { title: 'Antrag Steueramt' },
    })

    await luca.client.delete(`/tasks/${id}`)
    const [gone] = await targetsOk(luca, [{ title: 'Formular', targetKind: 'TASK', targetId: id }])
    expect(gone).toMatchObject({ targetId: null, targetGone: true })
  })

  it('zählt nicht zum Tageslimit, ruft Claude nicht; VIEWER → 403; über 60 → 400', async () => {
    await targetsOk(luca, [{ title: 'Etwas' }])
    expect(await runRows(harness)).toHaveLength(0)
    expect(anthropic.calls).toHaveLength(0)
    const tooMany = await targets(
      luca,
      Array.from({ length: 61 }, (_, i) => ({ title: `T${i}` })),
    )
    expect(tooMany.status).toBe(400)
    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`,
      [luca.userId],
    )
    expect((await targets(luca, [{ title: 'Etwas' }])).status).toBe(403)
  })
})

// ── Aufteilen ────────────────────────────────────────────────────────────────

describe('Aufteilen mit Änderungen (von Hand geschriebene Antworten)', () => {
  it('d33: Änderungskarte mit Kandidat und vorher; nichts Bestehendes geht an Claude', async () => {
    const physio = await createEvent(luca, PHYSIO)
    await createEvent(luca, {
      title: 'Geheimprojekt Xylophon',
      startsAt: '2026-12-03T09:00:00+01:00',
      endsAt: '2026-12-03T10:00:00+01:00',
    })
    const { text, entries } = handCase('d33-physio-verschieben')
    anthropic.reply(
      messageReply({ content: [{ type: 'text', text: JSON.stringify({ entries }) }] }),
    )
    const result = await parseOk(luca, parseBody(text))
    expect(result.cards).toHaveLength(1)
    const draft = result.cards[0].draft
    expect(draft).toMatchObject({
      kind: 'CHANGE',
      op: 'UPDATE',
      targetKind: 'EVENT',
      targetState: 'FOUND',
      targetId: physio.id,
      query: { title: 'Physio', day: '2026-12-03', dayFlexible: true },
      changes: { date: '2026-12-07', startTime: '10:00' },
    })
    expect(draft.candidates[0].before).toMatchObject({ startTime: '14:00', endTime: '15:00' })
    expect(anthropic.allBodies()).not.toContain('Xylophon')
    expect(anthropic.allBodies()).not.toContain(physio.id)
    expect(await dictationTablesAsText(harness)).not.toContain(text)
  })

  it('d39 und d42: keiner passt → NONE; neu und Änderung gemischt', async () => {
    const coiffeur = await createEvent(luca, {
      title: 'Coiffeur',
      startsAt: '2026-12-08T16:00:00+01:00',
      endsAt: '2026-12-08T16:45:00+01:00',
    })
    for (const id of ['d39-nachtessen-faellt-aus', 'd42-coiffeur-korrektur']) {
      const { entries } = handCase(id)
      anthropic.reply(
        messageReply({ content: [{ type: 'text', text: JSON.stringify({ entries }) }] }),
      )
    }
    const d39 = await parseOk(luca, parseBody(handCase('d39-nachtessen-faellt-aus').text))
    expect(d39.cards[0].draft).toMatchObject({ kind: 'CHANGE', op: 'DELETE', targetState: 'NONE' })
    expect(d39.cards[0].draft.flags.map((f: any) => f.code)).toContain('TARGET_NOT_FOUND')

    const d42 = await parseOk(luca, parseBody(handCase('d42-coiffeur-korrektur').text))
    expect(d42.cards.map((c: any) => c.draft.kind)).toEqual(['CHANGE', 'EVENT'])
    expect(d42.cards[0].draft).toMatchObject({
      targetId: coiffeur.id,
      changes: { date: '2026-12-09', startTime: '16:30' },
    })
  })

  it('d37 und Idempotenz: dieselbe parseId holt dasselbe Ergebnis samt Kandidaten', async () => {
    const coop = await createShop(luca, 'Coop')
    const oil = await createItem(luca, { name: 'Olivenöl', shops: [{ shopId: coop }] })
    const { text, entries } = handCase('d37-olivenoel-gekauft')
    anthropic.reply(
      messageReply({ content: [{ type: 'text', text: JSON.stringify({ entries }) }] }),
    )
    const body = parseBody(text)
    const first = await parseOk(luca, body)
    expect(first.cards[0].draft).toMatchObject({ op: 'DONE', targetId: oil.item.id })
    const again = await parseOk(luca, body)
    expect(again.cards).toEqual(first.cards)
    expect(anthropic.calls).toHaveLength(1)
  })
})

// ── Übernehmen und Rückgängig je Art ─────────────────────────────────────────

describe('Aufgaben', () => {
  it('verschieben: Frist am richtigen Tag, Rückgängig setzt zurück', async () => {
    const id = await createTask(luca, {
      title: 'Offerte Maler',
      latestEndAt: '2026-12-03T23:00:00.000Z',
    })
    const target = await found(luca, { title: 'Offerte', targetKind: 'TASK' })
    expect(target.before).toMatchObject({ dueDate: '2026-12-04' })
    const result = await commitChange(luca, changeCard(target, 'UPDATE', { dueDate: '2026-12-11' }))
    expect(result).toMatchObject({
      status: 'CHANGED',
      kind: 'TASK',
      id,
      undoable: true,
      noop: false,
    })
    // Exklusive Grenze: Folgetag 00:00 Zürich.
    expect((await task(luca, id)).latestEndAt).toBe('2026-12-11T23:00:00.000Z')

    const log = await harness.dataSource.query<Array<{ action: string }>>(
      `SELECT action FROM activity_log WHERE entity_id = $1 ORDER BY created_at`,
      [id],
    )
    expect(log.map((r) => r.action)).toContain('updated')

    const [undone] = await undoOk(luca, [result.entryId])
    expect(undone).toMatchObject({ status: 'UNDONE', title: 'Offerte Maler' })
    expect((await task(luca, id)).latestEndAt).toBe('2026-12-04T23:00:00.000Z')
    // Zweimal: dasselbe Ergebnis, nichts mehr geändert.
    const [again] = await undoOk(luca, [result.entryId])
    expect(again.status).toBe('UNDONE')
  })

  it('erledigen und wieder öffnen; offene Unteraufgaben → FAILED mit Meldung', async () => {
    const id = await createTask(luca, { title: 'Mietvertrag unterschreiben' })
    const target = await found(luca, { title: 'Mietvertrag', targetKind: 'TASK', op: 'DONE' })
    const done = await commitChange(luca, changeCard(target, 'DONE'))
    expect(done).toMatchObject({ status: 'DONE', undoable: true })
    expect((await task(luca, id)).completedAt).not.toBeNull()
    expect((await undoOk(luca, [done.entryId]))[0].status).toBe('UNDONE')
    expect((await task(luca, id)).completedAt).toBeNull()

    const parent = await createTask(luca, { title: 'Umzug planen' })
    await ok(luca.client.post('/tasks', { title: 'Kisten', parentTaskId: parent }), 201)
    const umzug = await found(luca, { title: 'Umzug planen', targetKind: 'TASK', op: 'DONE' })
    const failed = await commitChange(luca, changeCard(umzug, 'DONE'))
    expect(failed).toMatchObject({ status: 'FAILED' })
    expect(failed.error).toMatchObject({
      code: 'OPEN_SUBTASKS',
      message: 'Die Aufgabe hat noch offene Schritte. Bitte in der Aufgabe abschliessen.',
    })
  })

  it('letzter Schritt eines Ablaufs: erledigen und löschen, je mit Rückgängig', async () => {
    const parent = await createTask(luca, { title: 'Umzug planen' })
    const step = async (title: string) =>
      (await ok(luca.client.post('/tasks', { title, parentTaskId: parent }), 201)).id as string
    const first = await step('Kisten kaufen')
    const last = await step('Möbelwagen reservieren')
    await ok(luca.client.post(`/tasks/${last}/dependencies`, { blockedByTaskId: first }), 201)
    await ok(luca.client.post(`/tasks/${first}/complete`, {}), 201)
    const category = async (id: string) => (await task(luca, id)).statusCategory

    const open = await found(luca, { title: 'Möbelwagen', targetKind: 'TASK', op: 'DONE' })
    const finished = await commitChange(luca, changeCard(open, 'DONE'))
    expect(finished).toMatchObject({ status: 'DONE', undoable: true })
    expect([await category(last), await category(parent)]).toEqual(['DONE', 'DONE'])
    expect((await undoOk(luca, [finished.entryId]))[0].status).toBe('UNDONE')
    expect([await category(last), await category(parent)]).toEqual(['OPEN', 'OPEN'])

    // Löschen schliesst die Eltern nicht.
    const target = await found(luca, { title: 'Möbelwagen', targetKind: 'TASK', op: 'DELETE' })
    const deleted = await commitChange(luca, changeCard(target, 'DELETE'))
    expect(deleted).toMatchObject({ status: 'DELETED', undoable: true })
    expect(await category(parent)).toBe('OPEN')
    expect((await undoOk(luca, [deleted.entryId]))[0].status).toBe('UNDONE')
    expect([await category(last), await category(parent)]).toEqual(['OPEN', 'OPEN'])
  })

  it('«erledigt» auf einen bestellten Artikel hakt ab; Rückgängig: wieder bestellt', async () => {
    const digitec = await createShop(luca, 'Digitec', { kind: 'ONLINE' })
    const { item } = await createItem(luca, { name: 'Tastatur' })
    await ok(
      luca.client.post('/procurement/items/order', {
        itemIds: [item.id],
        ordered: true,
        shopId: digitec,
      }),
    )
    const target = await found(luca, { title: 'Tastatur', op: 'DONE' })
    expect(target.entityId).toBe(item.id)
    const doneResult = await commitChange(luca, changeCard(target, 'DONE'))
    expect(doneResult).toMatchObject({ status: 'DONE', undoable: true })
    const acquired = await ok(luca.client.get(`/procurement/items/${item.id}`))
    expect(acquired.state).toBe('ACQUIRED')

    expect((await undoOk(luca, [doneResult.entryId]))[0].status).toBe('UNDONE')
    const back = await ok(luca.client.get(`/procurement/items/${item.id}`))
    expect(back).toMatchObject({ state: 'ORDERED', acquiredAt: null, orderedShopName: 'Digitec' })
  })

  it('Rückgängig von «erledigt», wenn der Nachfolger schon verplant ist → CONFLICT mit Grund', async () => {
    const created = await ok(
      luca.client.post('/tasks', {
        title: 'Coiffeur-Termin abmachen',
        afterCompletion: { offset: { count: 6, unit: 'WEEK' }, dueOffsetDays: null },
      }),
      201,
    )
    const target = await found(luca, { title: 'Coiffeur', targetKind: 'TASK', op: 'DONE' })
    const doneResult = await commitChange(luca, changeCard(target, 'DONE'))
    expect(doneResult).toMatchObject({ status: 'DONE', undoable: true })
    const [successor] = await harness.dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM tasks WHERE completed_at IS NULL AND deleted_at IS NULL AND id <> $1`,
      [created.id],
    )
    expect(successor).toBeDefined()
    await done(
      luca.client.post('/time-blocks', {
        taskId: successor!.id,
        startsAt: '2026-12-10T09:00:00+01:00',
        endsAt: '2026-12-10T10:00:00+01:00',
      }),
    )
    const [undone] = await undoOk(luca, [doneResult.entryId])
    expect(undone.status).toBe('CONFLICT')
    expect(undone.message).toContain('Folgeaufgabe')
    expect((await task(luca, created.id)).completedAt).not.toBeNull()
  })

  it('löschen: Unteraufgaben mit in den Papierkorb, Rückgängig holt beide zurück', async () => {
    const parent = await createTask(luca, { title: 'Velopumpe zurückbringen' })
    const child = (
      await ok(luca.client.post('/tasks', { title: 'Quittung suchen', parentTaskId: parent }), 201)
    ).id
    const target = await found(luca, { title: 'Velopumpe', targetKind: 'TASK', op: 'DELETE' })
    const deleted = await commitChange(luca, changeCard(target, 'DELETE'))
    expect(deleted).toMatchObject({ status: 'DELETED', undoable: true })
    const trashed = await harness.dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM tasks WHERE deleted_at IS NOT NULL ORDER BY title`,
    )
    expect(trashed.map((r) => r.id).sort()).toEqual([parent, child].sort())
    expect((await undoOk(luca, [deleted.entryId]))[0].status).toBe('UNDONE')
    const alive = await harness.dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM tasks WHERE deleted_at IS NULL`,
    )
    expect(alive).toHaveLength(2)
  })
})

describe('Termine', () => {
  it('Zeile verschieben und zurück; durchgeführt', async () => {
    const physio = await createEvent(luca, PHYSIO)
    const target = await found(luca, { title: 'Physio', targetKind: 'EVENT' })
    const moved = await commitChange(
      luca,
      changeCard(target, 'UPDATE', { date: '2026-12-07', startTime: '10:00' }),
    )
    expect(moved.status).toBe('CHANGED')
    expect(await event(luca, physio.id)).toMatchObject({
      startsAt: '2026-12-07T09:00:00.000Z',
      endsAt: '2026-12-07T10:00:00.000Z',
    })
    expect((await undoOk(luca, [moved.entryId]))[0].status).toBe('UNDONE')
    expect((await event(luca, physio.id)).startsAt).toBe('2026-12-03T13:00:00.000Z')

    const again = await found(luca, { title: 'Physio', targetKind: 'EVENT', op: 'DONE' })
    const done = await commitChange(luca, changeCard(again, 'DONE'))
    expect(done.status).toBe('DONE')
    expect((await event(luca, physio.id)).status).toBe('COMPLETED')
    expect((await undoOk(luca, [done.entryId]))[0].status).toBe('UNDONE')
    expect((await event(luca, physio.id)).status).toBe('PLANNED')
  })

  it('ganztägig mit Uhrzeit, aber ohne Ende: abgelehnt mit Grund, nichts geändert', async () => {
    const ferien = await createEvent(luca, {
      title: 'Ferien',
      isAllDay: true,
      startDate: '2026-12-07',
      endDate: '2026-12-07',
    })
    const before = await event(luca, ferien.id)
    const target = await found(luca, { title: 'Ferien', targetKind: 'EVENT' })
    const failed = await commitChange(luca, changeCard(target, 'UPDATE', { startTime: '14:00' }))
    expect(failed).toMatchObject({
      status: 'FAILED',
      error: { code: 'INVALID', message: 'Ende fehlt', path: 'endTime' },
    })
    expect(await event(luca, ferien.id)).toEqual(before)
    const changed = await commitChange(
      luca,
      changeCard(target, 'UPDATE', { startTime: '14:00', endTime: '15:00' }),
    )
    expect(changed.status).toBe('CHANGED')
    expect(await event(luca, ferien.id)).toMatchObject({
      isAllDay: false,
      startsAt: '2026-12-07T13:00:00.000Z',
      endsAt: '2026-12-07T14:00:00.000Z',
    })
  })

  it('Serienvorkommen verschieben: nur dieses, andere unverändert, Rückgängig', async () => {
    await createEvent(luca, {
      title: 'Training',
      startsAt: '2026-12-03T18:00:00+01:00',
      endsAt: '2026-12-03T19:30:00+01:00',
      recurrence: WEEKLY_THURSDAY,
    })
    const target = await found(luca, { title: 'Training', targetKind: 'EVENT' })
    const key = target.entityId
    const moved = await commitChange(luca, changeCard(target, 'UPDATE', { startTime: '19:00' }))
    // Nach dem Verschieben hat das Vorkommen eine Ausweichzeile; das Ergebnis nennt sie.
    expect(moved).toMatchObject({ status: 'CHANGED' })
    expect(moved.id).not.toBe(key)
    const window = await ok(luca.client.get('/calendar/window?from=2026-12-01&to=2026-12-20'))
    const starts = (window.events as Array<{ title: string; startsAt: string }>)
      .filter((e) => e.title === 'Training')
      .map((e) => e.startsAt)
      .sort()
    expect(starts).toEqual([
      '2026-12-03T18:00:00.000Z',
      '2026-12-10T17:00:00.000Z',
      '2026-12-17T17:00:00.000Z',
    ])
    const [undone] = await undoOk(luca, [moved.entryId])
    expect(undone.status, JSON.stringify(undone)).toBe('UNDONE')
    expect((await event(luca, moved.id)).startsAt).toBe('2026-12-03T17:00:00.000Z')
  })

  it('Serienvorkommen löschen (übersprungen) und zurückholen', async () => {
    await createEvent(luca, {
      title: 'Training',
      startsAt: '2026-12-03T18:00:00+01:00',
      endsAt: '2026-12-03T19:30:00+01:00',
      recurrence: WEEKLY_THURSDAY,
    })
    const target = await found(luca, { title: 'Training', targetKind: 'EVENT', op: 'DELETE' })
    const deleted = await commitChange(luca, changeCard(target, 'DELETE'))
    expect(deleted).toMatchObject({ status: 'DELETED', undoable: true })
    const count = async () =>
      (
        (await ok(luca.client.get('/calendar/window?from=2026-12-01&to=2026-12-20')))
          .events as Array<{
          title: string
        }>
      ).filter((e) => e.title === 'Training').length
    expect(await count()).toBe(2)
    expect((await undoOk(luca, [deleted.entryId]))[0].status).toBe('UNDONE')
    expect(await count()).toBe(3)
  })

  it('verschobenes Serienvorkommen: wieder gefunden, nochmals verschieben, löschen; zweimal löschen → noop', async () => {
    await createEvent(luca, {
      title: 'Training',
      startsAt: '2026-12-03T18:00:00+01:00',
      endsAt: '2026-12-03T19:30:00+01:00',
      recurrence: WEEKLY_THURSDAY,
    })
    const first = await found(luca, { title: 'Training', targetKind: 'EVENT', day: '2026-12-03' })
    const key = first.entityId
    expect(
      await commitChange(luca, changeCard(first, 'UPDATE', { date: '2026-12-04' })),
    ).toMatchObject({ status: 'CHANGED' })
    // Von Hand: der Instanzschlüssel führt auch nach dem Verschieben zum Termin.
    expect((await event(luca, key)).startsAt).toBe('2026-12-04T17:00:00.000Z')

    // Die Neuprüfung findet das verschobene Vorkommen unter seinem Schlüssel …
    const [rechecked] = await targetsOk(luca, [
      { title: 'Training', targetKind: 'EVENT', day: '2026-12-04', targetId: key },
    ])
    expect(rechecked).toMatchObject({ targetGone: false, targetId: key })
    const again = rechecked.candidates.find((c: DictationTargetCandidate) => c.entityId === key)
    expect(again.before).toMatchObject({ date: '2026-12-04', startTime: '18:00' })

    // … und es lässt sich nochmals ändern und dann löschen.
    expect(
      await commitChange(luca, changeCard(again, 'UPDATE', { startTime: '19:00' })),
    ).toMatchObject({ status: 'CHANGED' })
    expect((await event(luca, key)).startsAt).toBe('2026-12-04T18:00:00.000Z')
    const [latest] = await targetsOk(luca, [
      { title: 'Training', targetKind: 'EVENT', op: 'DELETE', targetId: key },
    ])
    const target = latest.candidates.find((c: DictationTargetCandidate) => c.entityId === key)
    const deleted = await commitChange(luca, changeCard(target, 'DELETE'))
    expect(deleted).toMatchObject({ status: 'DELETED', noop: false })
    expect((await luca.client.get(`/events/${encodeURIComponent(key)}`)).status).toBe(404)

    // Ein zweites Diktat sagt dasselbe Vorkommen ab: schon erfüllt, kein Fehler.
    const twice = await commitChange(luca, changeCard(target, 'DELETE'))
    expect(twice).toMatchObject({ status: 'DELETED', noop: true, undoable: false })
  })

  it('Lieferfenster lässt sich nicht löschen', async () => {
    const shipment = await createShipment(luca, { direction: 'IN', title: 'Sofa' })
    const window = await luca.client.post(
      `/procurement/shipments/${shipment.shipment.id}/delivery-window`,
      {
        startsAt: '2026-12-04T08:00:00+01:00',
        endsAt: '2026-12-04T12:00:00+01:00',
        confirmed: true,
      },
    )
    expect([200, 201], JSON.stringify(window.body)).toContain(window.status)
    const [result] = await targetsOk(luca, [
      { title: 'Sofa', targetKind: 'EVENT', day: '2026-12-04', op: 'DELETE' },
    ])
    expect(result.targetState).toBe('FOUND')
    const candidate = result.candidates[0]
    expect(candidate.before.deliveryWindow).toBe(true)
    const failed = await commitChange(luca, changeCard(candidate, 'DELETE'))
    expect(failed).toMatchObject({ status: 'FAILED', error: { path: 'op' } })
  })
})

describe('Besorgungen und Sendungen', () => {
  it('Artikel: Menge und neuer Laden (einmal angelegt), Rückgängig; gekauft; löschen', async () => {
    const coop = await createShop(luca, 'Coop')
    const eggs = await createItem(luca, {
      name: 'Eier',
      quantity: '6 Stück',
      shops: [{ shopId: coop, priceRappen: 450 }],
    })
    const target = await found(luca, { title: 'Eier', targetKind: 'ITEM' })
    const changed = await commitChange(
      luca,
      changeCard(target, 'UPDATE', {
        quantity: '12 Stück',
        shops: [{ kind: 'NEW', newShop: 'Volg' }],
      }),
    )
    expect(changed.status).toBe('CHANGED')
    expect(changed.createdShopIds).toHaveLength(1)
    const item = await ok(luca.client.get(`/procurement/items/${eggs.item.id}`))
    expect(item.quantity).toBe('12 Stück')
    expect((await undoOk(luca, [changed.entryId]))[0].status).toBe('UNDONE')
    const back = await ok(luca.client.get(`/procurement/items/${eggs.item.id}`))
    expect(back.quantity).toBe('6 Stück')
    const prices = await harness.dataSource.query<Array<{ price_rappen: number }>>(
      `SELECT price_rappen FROM procurement_item_shops WHERE item_id = $1`,
      [eggs.item.id],
    )
    expect(prices).toEqual([{ price_rappen: 450 }])

    const again = await found(luca, { title: 'Eier', targetKind: 'ITEM', op: 'DONE' })
    const bought = await commitChange(luca, changeCard(again, 'DONE'))
    expect(bought.status).toBe('DONE')
    expect((await undoOk(luca, [bought.entryId]))[0].status).toBe('UNDONE')

    const third = await found(luca, { title: 'Eier', targetKind: 'ITEM', op: 'DELETE' })
    const deleted = await commitChange(luca, changeCard(third, 'DELETE'))
    expect(deleted.status).toBe('DELETED')
    expect((await undoOk(luca, [deleted.entryId]))[0].status).toBe('UNDONE')
  })

  it('Sendung: Frist ändern; «abgeben bis» bei erwarteter → FAILED; liegt bereit; erledigt; löschen', async () => {
    const paket = await createShipment(luca, {
      direction: 'IN',
      title: 'Paket Galaxus',
      expectedOn: '2026-12-04',
    })
    const id = paket.shipment.id
    const target = await found(luca, { title: 'Paket Galaxus', targetKind: 'SHIPMENT' })
    const later = await commitChange(
      luca,
      changeCard(target, 'UPDATE', { expectedOn: '2026-12-07' }),
    )
    expect(later.status).toBe('CHANGED')
    expect((await ok(luca.client.get(`/procurement/shipments/${id}`))).expectedOn).toBe(
      '2026-12-07',
    )

    const wrong = await commitChange(
      luca,
      changeCard(await found(luca, { title: 'Paket Galaxus', targetKind: 'SHIPMENT' }), 'UPDATE', {
        sendBy: '2026-12-07',
      }),
    )
    expect(wrong).toMatchObject({ status: 'FAILED', error: { code: 'INVALID', path: 'sendBy' } })

    const post = await createShop(luca, 'Post Bahnhof')
    const ready = await commitChange(
      luca,
      changeCard(await found(luca, { title: 'Paket Galaxus', targetKind: 'SHIPMENT' }), 'UPDATE', {
        ready: true,
        pickupPlace: { kind: 'MATCH', shopId: post },
        pickupUntil: '2026-12-09',
      }),
    )
    expect(ready.status).toBe('CHANGED')
    const readyDto = await ok(luca.client.get(`/procurement/shipments/${id}`))
    expect(readyDto.readyAt).not.toBeNull()
    expect((await undoOk(luca, [ready.entryId]))[0].status).toBe('UNDONE')
    expect((await ok(luca.client.get(`/procurement/shipments/${id}`))).readyAt).toBeNull()

    const done = await commitChange(
      luca,
      changeCard(
        await found(luca, { title: 'Paket Galaxus', targetKind: 'SHIPMENT', op: 'DONE' }),
        'DONE',
      ),
    )
    expect(done.status).toBe('DONE')
    expect((await undoOk(luca, [done.entryId]))[0].status).toBe('UNDONE')

    const deleted = await commitChange(
      luca,
      changeCard(
        await found(luca, { title: 'Paket Galaxus', targetKind: 'SHIPMENT', op: 'DELETE' }),
        'DELETE',
      ),
    )
    expect(deleted.status).toBe('DELETED')
    expect((await undoOk(luca, [deleted.entryId]))[0].status).toBe('UNDONE')
  })
})

// ── Konflikt, Idempotenz, Rechte ─────────────────────────────────────────────

describe('Konflikt', () => {
  it('von Hand verschoben → CHANGED_MEANWHILE; nur Beschreibung geändert → geht durch', async () => {
    const physio = await createEvent(luca, PHYSIO)
    const target = await found(luca, { title: 'Physio', targetKind: 'EVENT' })
    await ok(
      luca.client.patch(`/events/${physio.id}`, {
        startsAt: '2026-12-03T16:00:00+01:00',
        endsAt: '2026-12-03T17:00:00+01:00',
      }),
    )
    const conflict = await commitChange(luca, changeCard(target, 'UPDATE', { date: '2026-12-07' }))
    expect(conflict).toMatchObject({ status: 'FAILED', error: { code: 'CHANGED_MEANWHILE' } })

    const fresh = await found(luca, { title: 'Physio', targetKind: 'EVENT' })
    await ok(luca.client.patch(`/events/${physio.id}`, { descriptionMd: 'Badetuch mitnehmen' }))
    const passes = await commitChange(luca, changeCard(fresh, 'UPDATE', { date: '2026-12-07' }))
    expect(passes.status).toBe('CHANGED')
  })

  it('ein Ende gleich «vorher» gilt; inzwischen verschoben → Konflikt statt Überschreiben', async () => {
    await createEvent(luca, PHYSIO)
    const target = await found(luca, { title: 'Physio', targetKind: 'EVENT' })
    if (target.before.kind !== 'EVENT') throw new Error('Termin erwartet')
    const { endTime } = target.before
    const earlier = await commitChange(
      luca,
      changeCard(target, 'UPDATE', { startTime: '07:00', endTime }),
    )
    expect(earlier.status).toBe('CHANGED')
    const fresh = await found(luca, { title: 'Physio', targetKind: 'EVENT' })
    expect(fresh.before).toMatchObject({ startTime: '07:00', endTime })

    await ok(
      luca.client.patch(`/events/${fresh.entityId}`, {
        startsAt: '2026-12-03T05:00:00+01:00',
        endsAt: '2026-12-03T06:00:00+01:00',
      }),
    )
    const conflict = await commitChange(
      luca,
      changeCard(fresh, 'UPDATE', { title: 'Physio Knie', endTime }),
    )
    expect(conflict).toMatchObject({ status: 'FAILED', error: { code: 'CHANGED_MEANWHILE' } })
  })

  it('gelöscht → TARGET_GONE; schon erledigt → DONE mit noop, nicht zurücknehmbar', async () => {
    const id = await createTask(luca, { title: 'Formular Gemeinde' })
    const target = await found(luca, { title: 'Formular', targetKind: 'TASK', op: 'DONE' })
    await done(luca.client.post(`/tasks/${id}/complete`, {}))
    const noop = await commitChange(luca, changeCard(target, 'DONE'))
    expect(noop).toMatchObject({ status: 'DONE', noop: true, undoable: false })
    expect((await undoOk(luca, [noop.entryId]))[0].status).toBe('ALREADY')

    const other = await createTask(luca, { title: 'Abo kündigen' })
    const otherTarget = await found(luca, { title: 'Abo kündigen', targetKind: 'TASK' })
    await luca.client.delete(`/tasks/${other}`)
    const gone = await commitChange(
      luca,
      changeCard(otherTarget, 'UPDATE', { dueDate: '2026-12-10' }),
    )
    expect(gone).toMatchObject({ status: 'FAILED', error: { code: 'TARGET_GONE' } })
  })

  it('Rückgängig nach Änderung von Hand → CONFLICT, nichts geändert', async () => {
    const physio = await createEvent(luca, PHYSIO)
    const target = await found(luca, { title: 'Physio', targetKind: 'EVENT' })
    const moved = await commitChange(luca, changeCard(target, 'UPDATE', { date: '2026-12-07' }))
    await ok(
      luca.client.patch(`/events/${physio.id}`, {
        startsAt: '2026-12-08T10:00:00+01:00',
        endsAt: '2026-12-08T11:00:00+01:00',
      }),
    )
    const [result] = await undoOk(luca, [moved.entryId])
    expect(result).toMatchObject({ status: 'CONFLICT', title: 'Physio' })
    expect((await event(luca, physio.id)).startsAt).toBe('2026-12-08T09:00:00.000Z')
  })
})

describe('Idempotenz und Rechte', () => {
  it('dieselbe entryId zweimal: einmal geändert, gleiches Ergebnis', async () => {
    const id = await createTask(luca, {
      title: 'Offerte Maler',
      latestEndAt: '2026-12-03T23:00:00.000Z',
    })
    const target = await found(luca, { title: 'Offerte', targetKind: 'TASK' })
    const entryId = randomUUID()
    const card = changeCard(target, 'UPDATE', { dueDate: '2026-12-11' })
    const first = await commitChange(luca, card, entryId)
    const again = await commitChange(luca, card, entryId)
    expect(again).toEqual(first)
    const log = await harness.dataSource.query<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM activity_log WHERE entity_id = $1 AND action = 'updated'`,
      [id],
    )
    expect(log[0]!.n).toBe(1)
  })

  it('VIEWER → 403 für commit und undo; fremde targetId → TARGET_GONE, nichts geändert', async () => {
    const id = await createTask(luca, { title: 'Offerte Maler' })
    const target = await found(luca, { title: 'Offerte', targetKind: 'TASK' })
    const partner = await inviteUser(harness, luca)
    const foreign = await commitChange(partner, changeCard(target, 'DELETE'))
    expect(foreign).toMatchObject({ status: 'FAILED', error: { code: 'TARGET_GONE' } })
    expect((await task(luca, id)).title).toBe('Offerte Maler')

    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`,
      [luca.userId],
    )
    const response = await commit(luca, [
      { entryId: randomUUID(), draft: changeCard(target, 'DELETE') },
    ])
    expect(response.status).toBe(403)
    expect((await undo(luca, [randomUUID()])).status).toBe(403)
  })
})

describe('Rückgängig: Frist und Aufräumen', () => {
  it('nach 24 h → EXPIRED; Aufräumen setzt undo auf NULL; fremder Mandant → GONE', async () => {
    await createTask(luca, { title: 'Offerte Maler', latestEndAt: '2026-12-03T23:00:00.000Z' })
    const target = await found(luca, { title: 'Offerte', targetKind: 'TASK' })
    const changed = await commitChange(
      luca,
      changeCard(target, 'UPDATE', { dueDate: '2026-12-11' }),
    )

    const partner = await inviteUser(harness, luca)
    expect((await undoOk(partner, [changed.entryId]))[0]).toMatchObject({
      status: 'GONE',
      title: null,
    })

    fixDictationClock(new Date(DICTATION_NOW.getTime() + 25 * 3_600_000))
    expect((await undoOk(luca, [changed.entryId]))[0].status).toBe('EXPIRED')

    // Der Aufräumauftrag rechnet mit der Datenbankuhr; die Testuhr liegt in der Vergangenheit.
    await harness.dataSource.query(
      `UPDATE dictation_changes SET undo_expires_at = now() - interval '1 minute'`,
    )
    await harness.app.get(DictationResultsService).purgeExpired()
    const rows = await harness.dataSource.query<Array<{ undo: unknown }>>(
      `SELECT undo FROM dictation_changes`,
    )
    expect(rows).toEqual([{ undo: null }])
  })

  it('Rückgängig-Daten enthalten keinen Diktattext', async () => {
    await createTask(luca, { title: 'Offerte Maler' })
    const target = await found(luca, { title: 'Offerte', targetKind: 'TASK' })
    const card = {
      ...changeCard(target, 'UPDATE', { noteAppend: 'Farbe hellgrau' }),
      fragment: 'Geheimer Satzteil',
    }
    await commitChange(luca, card)
    const text = await harness.dataSource.query<Array<{ row: string }>>(
      `SELECT row_to_json(t)::text AS row FROM dictation_changes t`,
    )
    expect(text.map((r) => r.row).join('\n')).not.toContain('Geheimer Satzteil')
  })
})
