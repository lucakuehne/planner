import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  commitOk,
  enableFakeDictation,
  fixDictationClock,
  parse,
  parseBody,
} from './dictation-helpers'
import { changeEntry, entriesReply, type FakeAnthropic } from './fake-anthropic'
import { createFirstUser, createShop, createTask, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * «Antwort sagen» im Durchgang Vervollständigen (Paket V2,
 * `docs/entwurf-orte-reihenfolge-nachfragen.md`, 10.3): Aufteilen mit festem
 * Eintrag, höchstens eine Änderungskarte, der Rest fällt weg; Übernehmen und
 * Rückgängig wie jede Änderung per Diktat. Kein Netz: Antworten der KI kommen
 * aus dem falschen `fetch`.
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

async function ok(response: Promise<{ status: number; body: any }>, status = 200): Promise<any> {
  const result = await response
  expect(result.status, JSON.stringify(result.body)).toBe(status)
  return result.body
}

function answer(text: string, target: { entityType: string; id: string }) {
  return parse(luca, { ...parseBody(text), target } as never)
}

describe('Antwort sagen: fester Eintrag', () => {
  it('baut eine Änderung für genau diesen Eintrag, verwirft den Rest, übernimmt und nimmt zurück', async () => {
    const id = await createTask(luca, { title: 'Auto waschen' })
    await createTask(luca, { title: 'Steuererklärung ausfüllen' })
    const hinwil = await createShop(luca, 'Waschstrasse Hinwil')
    anthropic.reply(
      entriesReply([
        // Die KI beschreibt den Eintrag anders; der feste Eintrag gilt trotzdem.
        changeEntry({
          changeOp: 'UPDATE',
          targetKind: 'NONE',
          targetTitle: 'Autowäsche',
          durationMinutes: 30,
          places: ['Waschstrasse Hinwil', 'Waschstrasse Wetzikon'],
        }),
        { kind: 'EVENT', title: 'Zahnarzt', location: 'Praxis Meier' },
      ]),
    )
    const result = await ok(
      answer('Eine halbe Stunde, in Hinwil oder Wetzikon. Und der Zahnarzt ist bei Meier.', {
        entityType: 'TASK',
        id,
      }),
    )
    expect(result.discarded).toBe(1)
    expect(result.usedToday).toBe(1)
    expect(result.cards).toHaveLength(1)
    const card = result.cards[0]
    expect(card.draft).toMatchObject({
      kind: 'CHANGE',
      op: 'UPDATE',
      targetKind: 'TASK',
      targetState: 'FOUND',
      targetId: id,
      changes: {
        durationMinutes: 30,
        shops: [
          { kind: 'MATCH', shopId: hinwil },
          { kind: 'NEW', newShop: 'Waschstrasse Wetzikon' },
        ],
      },
    })
    expect(card.draft.candidates).toHaveLength(1)
    expect(card.draft.flags.filter((f: any) => f.level === 'INVALID')).toEqual([])

    // An Claude geht nur Art und Titel des festen Eintrags, keine anderen Einträge.
    const body = anthropic.allBodies()
    expect(body).toContain('- Aufgabe «Auto waschen»')
    expect(body).not.toContain('Steuererklärung')

    const [committed] = await commitOk(luca, [{ entryId: card.entryId, draft: card.draft }])
    expect(committed).toMatchObject({ status: 'CHANGED', undoable: true })
    const task = await ok(luca.client.get(`/tasks/${id}`))
    expect(task.estimatedDurationMinutes).toBe(30)
    expect(task.places.map((p: any) => p.name).sort()).toEqual([
      'Waschstrasse Hinwil',
      'Waschstrasse Wetzikon',
    ])
    expect(task.missing).toEqual(['DEADLINE'])

    const undone = await ok(
      luca.client.post('/capture/dictation/undo', { entryIds: [card.entryId] }),
    )
    expect(undone.results[0].status).toBe('UNDONE')
    const back = await ok(luca.client.get(`/tasks/${id}`))
    expect(back.estimatedDurationMinutes).toBeNull()
    expect(back.places).toEqual([])
  })

  it('macht aus einer neu erfassten Besorgung eine Änderung (Orte ersetzen)', async () => {
    const created = await ok(luca.client.post('/procurement/items', { name: 'Kaffeebohnen' }), 201)
    const id = created.item.id
    anthropic.reply(entriesReply([{ kind: 'PURCHASE', title: 'Kaffee', places: ['Coop'] }]))
    const result = await ok(answer('Im Coop.', { entityType: 'ITEM', id }))
    expect(result.discarded).toBe(0)
    expect(result.cards[0].draft).toMatchObject({
      kind: 'CHANGE',
      targetId: id,
      // Kein neuer Name: der Titel des neu erfassten Eintrags benennt nichts um.
      changes: { title: null, shops: [{ kind: 'NEW', newShop: 'Coop' }] },
    })
  })

  it('«erledigt» gehört nicht in den Durchgang: keine Karte, alles verworfen', async () => {
    const id = await createTask(luca, { title: 'Auto waschen' })
    anthropic.reply(
      entriesReply([changeEntry({ changeOp: 'DONE', targetKind: 'TASK', targetTitle: 'Auto' })]),
    )
    const result = await ok(answer('Ist schon erledigt.', { entityType: 'TASK', id }))
    expect(result.cards).toEqual([])
    expect(result.discarded).toBe(1)
  })

  it('ein weggeräumter oder unbekannter Eintrag: 404 vor dem Aufruf, ohne Kosten', async () => {
    const id = await createTask(luca, { title: 'Auto waschen' })
    await luca.client.delete(`/tasks/${id}`)
    const gone = await answer('Eine Stunde.', { entityType: 'TASK', id })
    expect(gone.status).toBe(404)
    expect(gone.body.code).toBe('TARGET_GONE')
    const unknown = await answer('Eine Stunde.', { entityType: 'EVENT', id: randomUUID() })
    expect(unknown.status).toBe(404)
    expect(anthropic.calls).toHaveLength(0)
    const runs = await harness.dataSource.query(`SELECT 1 FROM dictation_runs`)
    expect(runs).toHaveLength(0)
  })

  it('ein Eintrag eines anderen Mandanten: 404 vor dem Aufruf', async () => {
    const partner = await inviteUser(harness, luca)
    const theirs = await createTask(partner, { title: 'Privat' })
    const foreign = await answer('Eine Stunde.', { entityType: 'TASK', id: theirs })
    expect(foreign.status).toBe(404)
    expect(foreign.body.code).toBe('TARGET_GONE')
    expect(anthropic.calls).toHaveLength(0)
  })

  it('ein Vorkommen einer Terminserie: 400 TARGET_SERIES vor dem Aufruf', async () => {
    const series = await ok(
      luca.client.post('/events', {
        title: 'Training',
        startsAt: '2027-01-06T17:00:00.000Z',
        endsAt: '2027-01-06T18:00:00.000Z',
        recurrence: {
          rule: { freq: 'WEEKLY', interval: 1, byDay: [], byMonthDay: [], byMonth: [] },
          end: { kind: 'NEVER' },
        },
      }),
      201,
    )
    // Eine Ausweichzeile («nur dieser») hat eine eigene Zeile (UUID) und gehört zur Serie.
    const moved = await ok(
      luca.client.patch(`/events/${encodeURIComponent(series.id)}?scope=this`, {
        title: 'Ausnahmsweise',
      }),
    )
    expect(moved.seriesId).toBe(series.seriesId)
    const [row] = await harness.dataSource.query(`SELECT id FROM events WHERE series_id = $1`, [
      series.seriesId,
    ])
    const refused = await answer('In der Turnhalle.', { entityType: 'EVENT', id: row.id })
    expect(refused.status).toBe(400)
    expect(refused.body.code).toBe('TARGET_SERIES')
    expect(anthropic.calls).toHaveLength(0)
  })

  it('ein Termin bekommt seinen Ort aus der Liste', async () => {
    const salon = await createShop(luca, 'Salon Meier')
    const created = await ok(
      luca.client.post('/events', {
        title: 'Coiffeur',
        startsAt: '2027-01-06T09:00:00.000Z',
        endsAt: '2027-01-06T10:00:00.000Z',
      }),
      201,
    )
    anthropic.reply(
      entriesReply([
        changeEntry({
          changeOp: 'UPDATE',
          targetKind: 'EVENT',
          targetTitle: 'Coiffeur',
          location: 'Salon Meier',
        }),
      ]),
    )
    const result = await ok(answer('Im Salon Meier.', { entityType: 'EVENT', id: created.id }))
    expect(result.discarded).toBe(0)
    const card = result.cards[0]
    expect(card.draft).toMatchObject({ kind: 'CHANGE', targetKind: 'EVENT', targetId: created.id })
    await commitOk(luca, [{ entryId: card.entryId, draft: card.draft }])
    const after = await ok(luca.client.get(`/events/${created.id}`))
    expect(after).toMatchObject({ location: 'Salon Meier', placeId: salon, missing: [] })
  })

  it('Serienaufgabe: die Dauer geht auch in den Prototyp (E13)', async () => {
    const created = await ok(
      luca.client.post('/tasks', {
        title: 'Blumen giessen',
        afterCompletion: { offset: { count: 1, unit: 'WEEK' }, dueOffsetDays: null },
      }),
      201,
    )
    anthropic.reply(
      entriesReply([
        changeEntry({
          changeOp: 'UPDATE',
          targetKind: 'TASK',
          targetTitle: 'Blumen giessen',
          durationMinutes: 10,
        }),
      ]),
    )
    const result = await ok(answer('Zehn Minuten.', { entityType: 'TASK', id: created.id }))
    const card = result.cards[0]
    await commitOk(luca, [{ entryId: card.entryId, draft: card.draft }])
    const [proto] = await harness.dataSource.query(
      `SELECT prototype FROM recurrence_series WHERE id = $1`,
      [created.seriesId],
    )
    expect(proto.prototype).toMatchObject({ estimatedDurationMinutes: 10 })
    await ok(luca.client.post('/capture/dictation/undo', { entryIds: [card.entryId] }))
    const [back] = await harness.dataSource.query(
      `SELECT prototype FROM recurrence_series WHERE id = $1`,
      [created.seriesId],
    )
    expect(back.prototype.estimatedDurationMinutes ?? null).toBeNull()
  })

  it('nimmt nur Zeilen-UUIDs als festen Eintrag', async () => {
    const bad = await answer('Eine Stunde.', { entityType: 'EVENT', id: 'serie@2026-12-03' })
    expect(bad.status).toBe(400)
    expect(anthropic.calls).toHaveLength(0)
  })
})
