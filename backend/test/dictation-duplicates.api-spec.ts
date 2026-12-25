import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  duplicates,
  duplicatesOk,
  enableFakeDictation,
  fixDictationClock,
  messreiheCase,
  messreiheContext,
  messreiheReply,
  parse,
  parseBody,
  parseOk,
  runRows,
} from './dictation-helpers'
import { type FakeAnthropic } from './fake-anthropic'
import {
  createFirstUser,
  createItem,
  createShipment,
  createShop,
  createTask,
  inviteUser,
  statusesOf,
  type TestUser,
} from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Duplikat-Kandidaten (`docs/spec-diktat.md`, 4.7, 7.4): was als «schon
 * vorhanden» gilt, nur im eigenen Mandanten, nach Zürcher Tagen. `parse`
 * liefert dieselbe Marke wie `duplicates` und speichert sie im Ergebnis.
 *
 * Nie die echte API: erfundener Schlüssel, falscher `fetch`, Antworten aus
 * der Messreihe.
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
  await harness.reset()
  anthropic.reset()
  luca = await createFirstUser(harness)
})

afterEach(() => {
  expect(anthropic.unexpectedCalls).toBe(0)
})

async function createEvent(user: TestUser, body: Record<string, unknown>): Promise<any> {
  const response = await user.client.post('/events', body)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

async function ok(response: Promise<{ status: number; body: any }>, status = 200): Promise<any> {
  const result = await response
  expect(result.status, JSON.stringify(result.body)).toBe(status)
  return result.body
}

describe('Aufgaben', () => {
  it('offene trifft (gleicher Schlüssel trotz Schreibweise); erledigte, abgebrochene und im Papierkorb nicht', async () => {
    const statuses = await statusesOf(luca)
    const open = await createTask(luca, {
      title: 'Steuererklärung abschicken',
      // Wie das Gerät: Beginn des Fälligkeitstags; der Server macht die exklusive Grenze daraus.
      latestEndAt: '2026-12-03T23:00:00.000Z',
    })
    const done = await createTask(luca, { title: 'Altglas entsorgen' })
    await ok(luca.client.patch(`/tasks/${done}`, { statusId: statuses.DONE!.id }))
    const cancelled = await createTask(luca, { title: 'Velo putzen' })
    await ok(luca.client.patch(`/tasks/${cancelled}`, { statusId: statuses.CANCELLED!.id }))
    const trashed = await createTask(luca, { title: 'Keller räumen' })
    const removed = await luca.client.delete(`/tasks/${trashed}`)
    expect([200, 204]).toContain(removed.status)

    const results = await duplicatesOk(luca, [
      { kind: 'TASK', title: 'steuererklaerung abschicken' },
      { kind: 'TASK', title: 'Altglas entsorgen' },
      { kind: 'TASK', title: 'Velo putzen' },
      { kind: 'TASK', title: 'Keller räumen' },
      { kind: 'TASK', title: 'Steuererklärung' },
    ])
    expect(results[0].duplicate).toEqual({
      source: 'EXISTING',
      entityKind: 'TASK',
      entityId: open,
      label: 'Aufgabe Steuererklärung abschicken, bis Fr 04.12.',
      match: 'TITLE',
    })
    // Ähnlich ist nicht gleich (Entscheid: nur gleiche Dinge).
    expect(results.slice(1).map((r) => r.duplicate)).toEqual([null, null, null, null])
    expect(results.every((r) => r.relist === false)).toBe(true)
  })
})

describe('Termine', () => {
  it('gleicher Zürcher Tag trifft, gelöschter nicht, Serieninstanz trifft', async () => {
    const zahnarzt = await createEvent(luca, {
      title: 'Zahnarzt',
      startsAt: '2026-12-03T14:30:00+01:00',
      endsAt: '2026-12-03T15:30:00+01:00',
    })
    const deleted = await createEvent(luca, {
      title: 'Coiffeur',
      startsAt: '2026-12-04T10:00:00+01:00',
      endsAt: '2026-12-04T11:00:00+01:00',
    })
    const removed = await luca.client.delete(`/events/${deleted.id}`)
    expect([200, 204]).toContain(removed.status)
    await createEvent(luca, {
      title: 'Chorprobe',
      startsAt: '2026-11-30T19:00:00+01:00',
      endsAt: '2026-11-30T21:00:00+01:00',
      recurrence: {
        rule: {
          freq: 'WEEKLY',
          interval: 1,
          byDay: [{ weekday: 'MO', nth: null }],
          byMonthDay: [],
          byMonth: [],
        },
        end: { kind: 'NEVER' },
      },
    })

    const results = await duplicatesOk(luca, [
      { kind: 'EVENT', title: 'Zahnarzt', days: ['2026-12-03'] },
      { kind: 'EVENT', title: 'Zahnarzt', days: ['2026-12-04'] },
      { kind: 'EVENT', title: 'Coiffeur', days: ['2026-12-04'] },
      { kind: 'EVENT', title: 'Chorprobe', days: ['2026-12-14'] },
      { kind: 'EVENT', title: 'Chorprobe', days: ['2026-12-15'] },
      { kind: 'EVENT', title: 'Zahnarzt', days: [] },
    ])
    expect(results[0].duplicate).toEqual({
      source: 'EXISTING',
      entityKind: 'EVENT',
      entityId: zahnarzt.id,
      label: 'Termin Zahnarzt, Do 03.12., 14:30',
      match: 'TITLE',
    })
    expect(results[1].duplicate).toBeNull()
    expect(results[2].duplicate).toBeNull()
    expect(results[3].duplicate).toMatchObject({
      entityKind: 'EVENT',
      label: 'Termin Chorprobe, Mo 14.12., 19:00',
    })
    // Eine gerechnete Instanz: Schlüssel mit «@», keine Zeilen-UUID.
    expect(results[3].duplicate.entityId).toMatch(/@/)
    expect(results[4].duplicate).toBeNull()
    expect(results[5].duplicate).toBeNull()
  })

  it('Tagesgrenze Zürich: 23:30 und 00:30 Ortszeit gehören zu ihrem Zürcher Tag, nicht zum UTC-Tag', async () => {
    // Do 03.12., 23:30 Zürich = 22:30 UTC (gleicher Tag); bis 00:15 am Freitag.
    await createEvent(luca, {
      title: 'Spätfilm',
      startsAt: '2026-12-03T23:30:00+01:00',
      endsAt: '2026-12-03T23:59:00+01:00',
    })
    // Fr 04.12., 00:30 Zürich = Do 03.12., 23:30 UTC: in UTC noch am Vortag.
    await createEvent(luca, {
      title: 'Nachtzug',
      startsAt: '2026-12-04T00:30:00+01:00',
      endsAt: '2026-12-04T01:30:00+01:00',
    })
    // Sommerzeit: So 28.03.2027, 23:30 Zürich (+02:00) = 21:30 UTC.
    await createEvent(luca, {
      title: 'Spätfilm',
      startsAt: '2027-03-28T23:30:00+02:00',
      endsAt: '2027-03-28T23:55:00+02:00',
    })

    const results = await duplicatesOk(luca, [
      { kind: 'EVENT', title: 'Spätfilm', days: ['2026-12-03'] },
      { kind: 'EVENT', title: 'Spätfilm', days: ['2026-12-04'] },
      { kind: 'EVENT', title: 'Nachtzug', days: ['2026-12-04'] },
      { kind: 'EVENT', title: 'Nachtzug', days: ['2026-12-03'] },
      { kind: 'EVENT', title: 'Spätfilm', days: ['2027-03-28'] },
      { kind: 'EVENT', title: 'Spätfilm', days: ['2027-03-29'] },
    ])
    expect(results[0].duplicate?.label).toBe('Termin Spätfilm, Do 03.12., 23:30')
    expect(results[1].duplicate).toBeNull()
    expect(results[2].duplicate?.label).toBe('Termin Nachtzug, Fr 04.12., 00:30')
    expect(results[3].duplicate).toBeNull()
    expect(results[4].duplicate?.label).toBe('Termin Spätfilm, So 28.03.2027, 23:30')
    expect(results[5].duplicate).toBeNull()
  })

  it('ein mehrtägiger ganztägiger Termin trifft an jedem seiner Tage', async () => {
    await createEvent(luca, {
      title: 'Skiferien',
      isAllDay: true,
      startDate: '2026-12-26',
      endDate: '2026-12-30',
    })
    const results = await duplicatesOk(luca, [
      { kind: 'EVENT', title: 'Skiferien', days: ['2026-12-28'] },
      { kind: 'EVENT', title: 'Skiferien', days: ['2026-12-31'] },
    ])
    expect(results[0].duplicate?.label).toBe('Termin Skiferien, Sa 26.12. bis Mi 30.12.')
    expect(results[1].duplicate).toBeNull()
  })
})

describe('Besorgen', () => {
  it('offener Artikel trifft, besorgter ergibt relist, einer in offener Rücksendung keines von beiden', async () => {
    const milch = await createItem(luca, { name: 'Milch' })
    const brot = await createItem(luca, { name: 'Brot' })
    await ok(luca.client.post(`/procurement/items/${brot.item.id}/acquire`, { acquired: true }))
    const schuhe = await createItem(luca, { name: 'Wanderschuhe' })
    await ok(luca.client.post(`/procurement/items/${schuhe.item.id}/acquire`, { acquired: true }))
    await createShipment(luca, {
      direction: 'OUT',
      outKind: 'RETURN',
      items: [{ itemId: schuhe.item.id }],
    })

    const results = await duplicatesOk(luca, [
      { kind: 'ITEM', title: 'milch' },
      { kind: 'ITEM', title: 'Brot' },
      { kind: 'ITEM', title: 'Wanderschuhe' },
      { kind: 'ITEM', title: 'Eier' },
    ])
    expect(results[0]).toMatchObject({
      duplicate: {
        source: 'EXISTING',
        entityKind: 'ITEM',
        entityId: milch.item.id,
        label: 'Besorgung Milch (auf der Liste)',
        match: 'TITLE',
      },
      relist: false,
    })
    expect(results[1]).toMatchObject({ duplicate: null, relist: true })
    expect(results[2]).toMatchObject({ duplicate: null, relist: false })
    expect(results[3]).toMatchObject({ duplicate: null, relist: false })
  })
})

describe('Sendungen', () => {
  it('offene trifft über Nummer und über Titel; erledigte und gelöschte nicht', async () => {
    const open = await createShipment(luca, {
      direction: 'IN',
      title: 'Galaxus Monitor',
      tracking: '99 00 1234 5678',
    })
    const done = await createShipment(luca, { direction: 'IN', title: 'Zalando Schuhe' })
    await ok(luca.client.post(`/procurement/shipments/${done.shipment.id}/done`, { done: true }))
    const deleted = await createShipment(luca, {
      direction: 'IN',
      title: 'Mantel',
      tracking: 'CH-777',
    })
    const removed = await luca.client.delete(`/procurement/shipments/${deleted.shipment.id}`)
    expect([200, 204]).toContain(removed.status)

    const results = await duplicatesOk(luca, [
      { kind: 'SHIPMENT', title: 'Paket', tracking: '9900 12345678' },
      { kind: 'SHIPMENT', title: 'galaxus monitor', tracking: null },
      { kind: 'SHIPMENT', title: 'Zalando Schuhe' },
      { kind: 'SHIPMENT', title: 'Mantel', tracking: 'CH-777' },
      { kind: 'SHIPMENT', title: '', tracking: '990012345678' },
    ])
    expect(results[0].duplicate).toEqual({
      source: 'EXISTING',
      entityKind: 'SHIPMENT',
      entityId: open.shipment.id,
      label: 'Sendung Galaxus Monitor (gleiche Sendungsnummer)',
      match: 'TRACKING',
    })
    expect(results[1].duplicate).toMatchObject({ entityId: open.shipment.id, match: 'TITLE' })
    expect(results[2].duplicate).toBeNull()
    expect(results[3].duplicate).toBeNull()
    expect(results[4].duplicate).toMatchObject({ entityId: open.shipment.id, match: 'TRACKING' })
  })
})

describe('Mandant, Rechte, Rumpf', () => {
  it('fremder Mandant liefert keine Kandidaten', async () => {
    await createTask(luca, { title: 'Steuererklärung abschicken' })
    await createItem(luca, { name: 'Milch' })
    const brot = await createItem(luca, { name: 'Brot' })
    await ok(luca.client.post(`/procurement/items/${brot.item.id}/acquire`, { acquired: true }))
    await createEvent(luca, {
      title: 'Zahnarzt',
      startsAt: '2026-12-03T14:30:00+01:00',
      endsAt: '2026-12-03T15:30:00+01:00',
    })
    await createShipment(luca, { direction: 'IN', title: 'Paket', tracking: 'ABC123' })

    const partner = await inviteUser(harness, luca)
    const results = await duplicatesOk(partner, [
      { kind: 'TASK', title: 'Steuererklärung abschicken' },
      { kind: 'ITEM', title: 'Milch' },
      { kind: 'ITEM', title: 'Brot' },
      { kind: 'EVENT', title: 'Zahnarzt', days: ['2026-12-03'] },
      { kind: 'SHIPMENT', title: 'Paket', tracking: 'ABC123' },
    ])
    for (const result of results) expect(result).toMatchObject({ duplicate: null, relist: false })
  })

  it('zählt nicht zum Tageslimit und schreibt keine Zeile', async () => {
    await duplicatesOk(luca, [{ kind: 'TASK', title: 'Etwas' }])
    expect(await runRows(harness)).toHaveLength(0)
    const status = await luca.client.get('/capture/dictation/status')
    expect(status.body.usedToday).toBe(0)
    expect(anthropic.calls).toHaveLength(0)
  })

  it('VIEWER → 403; mehr als 60 Einträge → 400; CHANGE_NOTICE → 400', async () => {
    const tooMany = await duplicates(
      luca,
      Array.from({ length: 61 }, (_, i) => ({ kind: 'TASK' as const, title: `T${i}` })),
    )
    expect(tooMany.status).toBe(400)
    const sixty = await duplicates(
      luca,
      Array.from({ length: 60 }, (_, i) => ({ kind: 'TASK' as const, title: `T${i}` })),
    )
    expect(sixty.status).toBe(200)
    const notice = await duplicates(luca, [
      { kind: 'CHANGE_NOTICE' as never, title: 'Verschieben' },
    ])
    expect(notice.status).toBe(400)

    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`,
      [luca.userId],
    )
    const viewer = await duplicates(luca, [{ kind: 'TASK', title: 'Etwas' }])
    expect(viewer.status).toBe(403)
  })
})

describe('parse liefert die Marken', () => {
  it('Messreihe d01 und d14: Marke samt Kurzbezeichnung, relist, gespeichert; dasselbe wie duplicates', async () => {
    const coop = await createShop(luca, 'Coop')
    const zahnarzt = await createEvent(luca, {
      title: 'Zahnarzt',
      startsAt: '2026-12-03T14:30:00+01:00',
      endsAt: '2026-12-03T15:30:00+01:00',
    })
    const steuer = await createTask(luca, { title: 'Steuererklärung abschicken' })
    const milch = await createItem(luca, { name: 'Milch', shops: [{ shopId: coop }] })
    const brot = await createItem(luca, { name: 'Brot' })
    await ok(luca.client.post(`/procurement/items/${brot.item.id}/acquire`, { acquired: true }))
    const paket = await createShipment(luca, {
      direction: 'IN',
      title: 'Galaxus Monitor',
      tracking: '990012345678',
    })
    for (const name of messreiheContext().shops) {
      if (name !== 'Coop') await createShop(luca, name)
    }

    anthropic.reply(messreiheReply('d01-gemischt-unterwegs'), messreiheReply('d14-schon-vorhanden'))
    const d01 = parseBody(messreiheCase('d01-gemischt-unterwegs').text)
    const first = await parseOk(luca, d01)
    const byTitle = (cards: any[], title: string) =>
      cards.find((card: any) => card.draft.title === title).draft

    expect(byTitle(first.cards, 'Zahnarzt').duplicate).toEqual({
      source: 'EXISTING',
      entityKind: 'EVENT',
      entityId: zahnarzt.id,
      label: 'Termin Zahnarzt, Do 03.12., 14:30',
      match: 'TITLE',
    })
    expect(byTitle(first.cards, 'Milch').duplicate).toMatchObject({
      entityKind: 'ITEM',
      entityId: milch.item.id,
    })
    expect(byTitle(first.cards, 'Brot')).toMatchObject({ duplicate: null, relist: true })
    expect(byTitle(first.cards, 'Eier')).toMatchObject({ duplicate: null, relist: false })
    expect(byTitle(first.cards, 'Steuererklärung abschicken').duplicate).toMatchObject({
      entityKind: 'TASK',
      entityId: steuer,
    })

    // Gespeichert: dieselbe parseId liefert dieselben Marken ohne neuen Aufruf.
    const again = await parseOk(luca, d01)
    expect(again.cards).toEqual(first.cards)
    const [stored] = await harness.dataSource.query<Array<{ payload: any }>>(
      `SELECT payload FROM dictation_results WHERE parse_id = $1`,
      [d01.parseId],
    )
    expect(stored!.payload.cards).toEqual(first.cards)

    // Sendung über die Nummer (d14: «Paket mit der Nummer 99 00 1234 5678»).
    const d14 = await parseOk(luca, parseBody(messreiheCase('d14-schon-vorhanden').text))
    expect(byTitle(d14.cards, 'Paket').duplicate).toMatchObject({
      entityKind: 'SHIPMENT',
      entityId: paket.shipment.id,
      match: 'TRACKING',
      label: 'Sendung Galaxus Monitor (gleiche Sendungsnummer)',
    })
    // d14 nennt den Zahnarzt am Donnerstag um drei: gleicher Tag, gleicher Titel.
    expect(byTitle(d14.cards, 'Zahnarzt').duplicate).toMatchObject({ entityId: zahnarzt.id })

    // `duplicates` sagt für dieselben Karten dasselbe.
    const checked = await duplicatesOk(luca, [
      { entryId: first.cards[0].entryId, kind: 'EVENT', title: 'Zahnarzt', days: ['2026-12-03'] },
      { kind: 'ITEM', title: 'Milch' },
      { kind: 'ITEM', title: 'Brot' },
      { kind: 'TASK', title: 'Steuererklärung abschicken' },
      { kind: 'SHIPMENT', title: 'Paket', tracking: '99 00 1234 5678' },
    ])
    expect(checked[0]).toEqual({
      entryId: first.cards[0].entryId,
      duplicate: byTitle(first.cards, 'Zahnarzt').duplicate,
      relist: false,
      template: null,
    })
    expect(checked[1].duplicate).toEqual(byTitle(first.cards, 'Milch').duplicate)
    expect(checked[2]).toMatchObject({ duplicate: null, relist: true })
    expect(checked[3].duplicate).toEqual(
      byTitle(first.cards, 'Steuererklärung abschicken').duplicate,
    )
    expect(checked[4].duplicate).toEqual(byTitle(d14.cards, 'Paket').duplicate)
    expect(anthropic.calls).toHaveLength(2)
    // Kein Titel bestehender Einträge ging an die KI.
    const sent = anthropic.allBodies()
    for (const title of ['Galaxus Monitor', '990012345678']) expect(sent).not.toContain(title)
  })

  it('zwei gleiche Dinge im selben Diktat: Marke IN_DICTATION auf der zweiten Karte', async () => {
    anthropic.reply(messreiheReply('d16-zweimal-genannt'))
    const result = await parseOk(luca, parseBody(messreiheCase('d16-zweimal-genannt').text))
    const marked = result.cards.filter((card: any) => card.draft.duplicate)
    expect(marked.length).toBeGreaterThan(0)
    for (const card of marked) {
      expect(card.draft.duplicate.source).toBe('IN_DICTATION')
      expect(result.cards.map((c: any) => c.entryId)).toContain(card.draft.duplicate.firstEntryId)
    }
  })

  it('ohne Proben (nur Änderungen, alte Antwort ohne Änderungsfelder): keine Duplikate, keine Kandidaten', async () => {
    anthropic.reply(messreiheReply('d31-aenderungswunsch'))
    const result = await parse(luca, parseBody(messreiheCase('d31-aenderungswunsch').text))
    expect(result.status).toBe(200)
    expect(result.body.cards.map((card: any) => card.draft.kind)).toEqual(['CHANGE', 'CHANGE'])
    for (const card of result.body.cards) {
      expect(card.draft).toMatchObject({ duplicate: null, targetState: 'NONE', op: null })
    }
  })
})
