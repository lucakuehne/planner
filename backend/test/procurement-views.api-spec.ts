import { APP_TIMEZONE, localDateOf } from '@planner/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { BriefingService } from '../src/notifications/briefing.service'
import { ReminderScanner } from '../src/notifications/reminder-scanner.service'
import { createFirstUser, createTag, createTask, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Die Lesesichten von Besorgen — Kalendermarken, Zählungen am Gang, Heute,
 * Briefing und die Erinnerung «Sendung überfällig».
 *
 * Läden, Artikel und Sendungen entstehen hier per SQL: so lassen sich auch
 * Zustände herstellen, die über die Schreibwege mehrere Schritte bräuchten
 * (erledigt, im Papierkorb, längst überfällig), und die Lesesichten werden
 * unabhängig von den Schreibwegen geprüft.
 */
let harness: ApiHarness
let scanner: ReminderScanner
let briefing: BriefingService
let luca: TestUser

beforeAll(async () => {
  harness = await startApiHarness()
  scanner = harness.app.get(ReminderScanner)
  briefing = harness.app.get(BriefingService)
}, 180_000)

afterAll(async () => {
  await harness?.stop()
})

beforeEach(async () => {
  await harness.reset()
  luca = await createFirstUser(harness)
})

// ── Bausteine ────────────────────────────────────────────────────────────────

const sql = <T = unknown>(query: string, params: unknown[] = []) =>
  harness.dataSource.query<T>(query, params)

async function shop(name: string, kind: 'STORE' | 'ONLINE' = 'STORE'): Promise<string> {
  const [row] = await sql<Array<{ id: string }>>(
    `INSERT INTO shops (workspace_id, name, kind) VALUES ($1, $2, $3) RETURNING id`,
    [luca.workspaceId, name, kind],
  )
  return row!.id
}

async function item(
  name: string,
  p: { neededBy?: string; shopIds?: string[]; acquired?: boolean } = {},
): Promise<string> {
  const [row] = await sql<Array<{ id: string }>>(
    `INSERT INTO procurement_items (workspace_id, name, needed_by, acquired_at)
     VALUES ($1, $2, $3, CASE WHEN $4 THEN now() END) RETURNING id`,
    [luca.workspaceId, name, p.neededBy ?? null, p.acquired ?? false],
  )
  for (const [position, shopId] of (p.shopIds ?? []).entries()) {
    await sql(
      `INSERT INTO procurement_item_shops (item_id, shop_id, workspace_id, position)
       VALUES ($1, $2, $3, $4)`,
      [row!.id, shopId, luca.workspaceId, position],
    )
  }
  return row!.id
}

interface ShipmentInput {
  title: string
  direction?: 'IN' | 'OUT'
  outKind?: 'RETURN' | 'SEND' | null
  expectedOn?: string | null
  ready?: boolean
  pickupUntil?: string | null
  sendBy?: string | null
  pickupShopId?: string | null
  taskId?: string | null
  eventId?: string | null
  done?: boolean
  deleted?: boolean
  itemIds?: string[]
}

async function shipment(s: ShipmentInput): Promise<string> {
  const direction = s.direction ?? 'IN'
  const [row] = await sql<Array<{ id: string }>>(
    `INSERT INTO shipments (workspace_id, direction, out_kind, title, expected_on, ready_at,
                            pickup_until, send_by, pickup_shop_id, task_id, event_id,
                            done_at, done_via, deleted_at)
     VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN now() END, $7, $8, $9, $10, $11,
             CASE WHEN $12 THEN now() END, CASE WHEN $12 THEN 'MANUAL' END,
             CASE WHEN $13 THEN now() END)
     RETURNING id`,
    [
      luca.workspaceId,
      direction,
      direction === 'OUT' ? (s.outKind ?? 'RETURN') : null,
      s.title,
      s.expectedOn ?? null,
      s.ready ?? false,
      s.pickupUntil ?? null,
      s.sendBy ?? null,
      s.pickupShopId ?? null,
      s.taskId ?? null,
      s.eventId ?? null,
      s.done ?? false,
      s.deleted ?? false,
    ],
  )
  for (const itemId of s.itemIds ?? []) {
    await sql(
      `INSERT INTO shipment_items (shipment_id, item_id, workspace_id) VALUES ($1, $2, $3)`,
      [row!.id, itemId, luca.workspaceId],
    )
  }
  return row!.id
}

/** Ein Gang: eine Aufgabe mit Laden. */
async function trip(title: string, shopId: string, latestEndAt: string): Promise<string> {
  const response = await luca.client.post('/tasks', { title, latestEndAt, shopId })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body.id as string
}

async function event(body: Record<string, unknown>): Promise<string> {
  const response = await luca.client.post('/events', { title: 'Termin', ...body })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body.id as string
}

function plusDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

// ── Kalender ─────────────────────────────────────────────────────────────────

describe('Kalendermarken der Sendungen', () => {
  it('zeigt drei Arten, unterdrückt abgedeckte und markiert verspätete', async () => {
    // Der Kalender rechnet «überfällig» mit dem echten Heute.
    const today = localDateOf(new Date(), APP_TIMEZONE)
    const post = await shop('Post')
    const offen = await createTask(luca, { title: 'Paket annehmen' })
    const geloescht = await createTask(luca, { title: 'Weg' })
    await sql(`UPDATE tasks SET deleted_at = now() WHERE id = $1`, [geloescht])
    const fenster = await event({
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
      endsAt: new Date(Date.now() + 90_000_000).toISOString(),
    })

    const erwartet = await shipment({ title: 'Monitor', expectedOn: plusDays(today, 1) })
    const spaet = await shipment({ title: 'Kabel', expectedOn: plusDays(today, -5) })
    const abholen = await shipment({
      title: 'Abholschein',
      ready: true,
      pickupUntil: plusDays(today, 2),
      pickupShopId: post,
    })
    const aufgeben = await shipment({
      title: 'Geschenk',
      direction: 'OUT',
      outKind: 'SEND',
      sendBy: plusDays(today, -1),
    })
    // Abgedeckt: offene Aufgabe, Termin. Nicht abgedeckt: gelöschte Aufgabe.
    await shipment({ title: 'Mit Gang', expectedOn: plusDays(today, 1), taskId: offen })
    await shipment({ title: 'Mit Fenster', eventId: fenster })
    const ohneGang = await shipment({
      title: 'Gang gelöscht',
      expectedOn: plusDays(today, 3),
      taskId: geloescht,
    })
    // Erledigt, gelöscht, ausserhalb des Fensters: keine Marke.
    await shipment({ title: 'Erhalten', expectedOn: today, done: true })
    await shipment({ title: 'Papierkorb', expectedOn: today, deleted: true })
    await shipment({ title: 'Später', expectedOn: plusDays(today, 30) })

    const response = await luca.client.get(
      `/calendar/window?from=${plusDays(today, -7)}&to=${plusDays(today, 7)}`,
    )
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    const chips = response.body.shipmentChips as Array<Record<string, unknown>>
    expect(chips).toHaveLength(5)
    const byId = new Map(chips.map((chip) => [chip.shipmentId, chip]))
    expect(byId.get(erwartet)).toEqual({
      shipmentId: erwartet,
      title: 'Monitor',
      date: plusDays(today, 1),
      kind: 'EXPECTED',
      direction: 'IN',
      isOverdue: false,
    })
    expect(byId.get(spaet)).toMatchObject({ kind: 'EXPECTED', isOverdue: true })
    expect(byId.get(abholen)).toMatchObject({
      kind: 'PICKUP_UNTIL',
      date: plusDays(today, 2),
      isOverdue: false,
    })
    expect(byId.get(aufgeben)).toMatchObject({
      kind: 'SEND_BY',
      direction: 'OUT',
      date: plusDays(today, -1),
      isOverdue: true,
    })
    expect(byId.get(ohneGang)).toMatchObject({ kind: 'EXPECTED' })
    // Nach Datum sortiert.
    expect(chips.map((chip) => chip.date)).toEqual(
      [...chips.map((chip) => chip.date as string)].sort(),
    )
  })

  it('bleibt leer, sobald nach Tags gefiltert wird', async () => {
    const today = localDateOf(new Date(), APP_TIMEZONE)
    await shipment({ title: 'Monitor', expectedOn: today })
    const tag = await createTag(luca)

    const ohne = await luca.client.get(`/calendar/window?from=${today}&to=${today}`)
    expect(ohne.body.shipmentChips).toHaveLength(1)
    const mit = await luca.client.get(`/calendar/window?from=${today}&to=${today}&tagIds=${tag}`)
    expect(mit.status).toBe(200)
    expect(mit.body.shipmentChips).toEqual([])
  })

  it('zählt Termine mit busy = false nicht zur Auslastung', async () => {
    const id = await event({
      startsAt: '2026-12-01T09:00:00.000Z',
      endsAt: '2026-12-01T11:00:00.000Z',
    })
    const vorher = await luca.client.get('/calendar/window?from=2026-12-01&to=2026-12-01')
    expect(vorher.body.days[0].occupiedMinutes).toBe(120)

    await sql(`UPDATE events SET busy = false WHERE id = $1`, [id])
    const nachher = await luca.client.get('/calendar/window?from=2026-12-01&to=2026-12-01')
    expect(nachher.body.days[0].occupiedMinutes).toBe(0)
    // Der Termin selbst bleibt im Kalender.
    expect(nachher.body.events).toHaveLength(1)
  })
})

// ── Zählungen am Gang ───────────────────────────────────────────────────────

describe('Aufgabe mit Laden', () => {
  it('zählt offene Artikel des Ladens und offene Sendungen am Gang', async () => {
    const coop = await shop('Coop')
    const migros = await shop('Migros')
    const taskId = await trip('Einkauf', coop, '2026-12-05T11:00:00.000Z')
    await item('Milch', { shopIds: [coop] })
    await item('Brot', { shopIds: [migros, coop] }) // Coop an zweiter Stelle zählt auch
    await item('Käse', { shopIds: [migros] })
    await item('Butter', { shopIds: [coop], acquired: true })
    const unterwegs = await item('Monitor', { shopIds: [coop] })
    await shipment({ title: 'Paket', itemIds: [unterwegs] })
    const geschenk = await item('Tasse', { shopIds: [coop] })
    // Ein Geschenk (OUT/SEND) ändert den Artikelzustand nicht.
    await shipment({ title: 'Geschenk', direction: 'OUT', outKind: 'SEND', itemIds: [geschenk] })

    await shipment({ title: 'Offen', taskId })
    await shipment({ title: 'Erledigt', taskId, done: true })
    await shipment({ title: 'Papierkorb', taskId, deleted: true })

    const dto = (await luca.client.get(`/tasks/${taskId}`)).body
    expect(dto.shopOpenItemCount).toBe(3) // Milch, Brot, Tasse
    expect(dto.shipmentCount).toBe(1)

    // Ohne Laden gibt es keine Zählung.
    const ohne = (await luca.client.get(`/tasks/${await createTask(luca, { title: 'x' })}`)).body
    expect(ohne).toMatchObject({ shopId: null, shopName: null, shopOpenItemCount: null })
  })
})

// ── Heute ────────────────────────────────────────────────────────────────────

/** Der 01.12.2026 ist ein Dienstag. */
const HEUTE = '2026-12-01'

async function heuteLage() {
  const coop = await shop('Coop')
  const migros = await shop('Migros')
  const denner = await shop('Denner')
  const post = await shop('Post')

  // Coop: Gang mit Deadline heute → Karte mit Gang.
  const coopGang = await trip('Einkauf Coop', coop, '2026-12-01T11:00:00.000Z')
  // Migros: Gang erst morgen → keine Karte, aber er deckt «Brot» ab.
  await trip('Einkauf Migros', migros, '2026-12-02T11:00:00.000Z')

  await item('Eier', { shopIds: [coop] })
  const butter = await item('Butter', { shopIds: [coop] })
  await item('Brot', { shopIds: [migros], neededBy: '2026-12-02' })
  const milch = await item('Milch', { shopIds: [denner], neededBy: '2026-12-02' })
  const salz = await item('Salz', { shopIds: [denner], neededBy: '2026-12-01' })
  await item('Zucker', { shopIds: [coop], acquired: true })

  const spaet = await shipment({
    title: 'Butterpaket',
    expectedOn: '2026-11-27',
    itemIds: [butter],
  })
  const heute = await shipment({ title: 'Paket heute', expectedOn: HEUTE })
  const annehmen = await createTask(luca, { title: 'Paket annehmen' })
  const abgedeckt = await shipment({ title: 'Mit Gang', expectedOn: HEUTE, taskId: annehmen })
  const abholen = await shipment({
    title: 'Abholschein',
    ready: true,
    pickupUntil: '2026-12-03',
    pickupShopId: post,
  })
  const retoure = await shipment({
    title: 'Retoure Schuhe',
    direction: 'OUT',
    outKind: 'RETURN',
    sendBy: '2026-12-02',
    pickupShopId: post,
  })
  // Zu weit weg für einen Hinweis.
  await shipment({ title: 'Später', direction: 'OUT', outKind: 'SEND', sendBy: '2026-12-20' })

  return { coop, post, coopGang, milch, salz, spaet, heute, abgedeckt, abholen, retoure }
}

describe('Heute: Besorgen', () => {
  it('liefert Ladenkarten, Hinweise und Zusammenfassung', async () => {
    const lage = await heuteLage()

    const response = await luca.client.get(`/calendar/today?date=${HEUTE}`)
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    const { shopCards, hints, summary } = response.body.procurement

    expect(shopCards).toEqual([
      {
        shopId: lage.coop,
        shopName: 'Coop',
        shopKind: 'STORE',
        // Eier offen; Butter ist unterwegs, Zucker besorgt.
        openItems: 1,
        pickups: 0,
        dropoffs: 0,
        taskId: lage.coopGang,
        taskTitle: 'Einkauf Coop',
        tripDate: HEUTE,
      },
      {
        shopId: lage.post,
        shopName: 'Post',
        shopKind: 'STORE',
        openItems: 0,
        pickups: 1,
        dropoffs: 1,
        taskId: null,
        taskTitle: null,
        tripDate: null,
      },
    ])

    expect(
      hints.map((h: Record<string, unknown>) => [h.kind, h.shipmentId ?? h.itemId, h.date]),
    ).toEqual([
      ['OVERDUE', lage.spaet, '2026-11-27'],
      ['EXPECTED_TODAY', lage.heute, HEUTE],
      ['PICKUP_DUE', lage.abholen, '2026-12-03'],
      ['SEND_DUE', lage.retoure, '2026-12-02'],
      ['NEEDED_UNPLANNED', lage.salz, '2026-12-01'],
      ['NEEDED_UNPLANNED', lage.milch, '2026-12-02'],
    ])
    expect(hints.find((h: { kind: string }) => h.kind === 'PICKUP_DUE')).toMatchObject({
      title: 'Abholschein',
      shopName: 'Post',
    })
    expect(hints.find((h: { itemId: string }) => h.itemId === lage.milch)).toMatchObject({
      title: 'Milch',
      shopName: 'Denner',
    })

    // Ohne Unterdrückung: auch das Paket am Gang kommt heute an.
    expect(summary).toEqual({
      dueItems: 1,
      arrivingToday: [
        { id: lage.heute, title: 'Paket heute' },
        { id: lage.abgedeckt, title: 'Mit Gang' },
      ],
      pickups: [{ id: lage.abholen, title: 'Abholschein', place: 'Post', until: '2026-12-03' }],
      sendsDue: [{ id: lage.retoure, title: 'Retoure Schuhe', date: '2026-12-02' }],
      overdue: 1,
    })
  })

  it('lässt gelöschte Läden und Sendungen im Papierkorb weg', async () => {
    const lage = await heuteLage()
    await sql(`UPDATE shops SET deleted_at = now() WHERE id = $1`, [lage.post])
    await sql(`UPDATE shipments SET deleted_at = now() WHERE id = $1`, [lage.spaet])

    const response = await luca.client.get(`/calendar/today?date=${HEUTE}`)
    const { shopCards, hints, summary } = response.body.procurement
    expect(shopCards.map((c: { shopName: string }) => c.shopName)).toEqual(['Coop'])
    // Butter ist ohne (gelöschtes) Paket wieder offen.
    expect(shopCards[0].openItems).toBe(2)
    expect(hints.map((h: { kind: string }) => h.kind)).not.toContain('OVERDUE')
    expect(hints.find((h: { kind: string }) => h.kind === 'PICKUP_DUE').shopName).toBeNull()
    expect(summary.overdue).toBe(0)
  })

  it('ist leer ohne Besorgen', async () => {
    const response = await luca.client.get(`/calendar/today?date=${HEUTE}`)
    expect(response.body.procurement).toEqual({
      shopCards: [],
      onlineCards: [],
      hints: [],
      summary: { dueItems: 0, arrivingToday: [], pickups: [], sendsDue: [], overdue: 0 },
    })
  })
})

// ── Briefing ─────────────────────────────────────────────────────────────────

describe('Briefing', () => {
  it('trägt die Besorgen-Zeile und die Zusammenfassung', async () => {
    await shipment({ title: 'Monitor', expectedOn: HEUTE })
    await shipment({ title: 'Kabel', expectedOn: '2026-11-20' })
    await luca.client.patch('/settings', { briefingEnabled: true, briefingHour: 7 })

    // 07:00 Ortszeit (Winterzeit, +01:00).
    await briefing.scan(new Date('2026-12-01T06:00:30.000Z'))

    const response = await luca.client.get('/notifications')
    const [eintrag] = response.body.items
    expect(eintrag.kind).toBe('BRIEFING')
    expect(eintrag.body).toContain('Besorgen: 1 Paket kommt, 1 überfällig')
    expect(eintrag.briefing.procurement).toMatchObject({
      arrivingToday: [{ title: 'Monitor' }],
      overdue: 1,
    })
  })
})

// ── Erinnerung «Sendung überfällig» ─────────────────────────────────────────

describe('Sendung überfällig', () => {
  it('erinnert einmal, drei Tage nach dem erwarteten Tag um 09:00', async () => {
    const id = await shipment({ title: 'Monitor', expectedOn: '2026-11-27' })
    // Bereit, erledigt, gelöscht oder OUT: nie.
    await shipment({ title: 'Bereit', expectedOn: '2026-11-27', ready: true })
    await shipment({ title: 'Erhalten', expectedOn: '2026-11-27', done: true })
    await shipment({ title: 'Weg', expectedOn: '2026-11-27', deleted: true })

    // 27.11. + 3 = 30.11., 09:00 Ortszeit = 08:00Z.
    expect(await scanner.scan(new Date('2026-11-30T07:59:00.000Z'))).toEqual([])
    const erste = await scanner.scan(new Date('2026-11-30T08:00:30.000Z'))
    const zweite = await scanner.scan(new Date('2026-11-30T08:01:30.000Z'))
    expect(erste).toHaveLength(1)
    expect(zweite).toEqual([])

    const response = await luca.client.get('/notifications')
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(response.body.items).toHaveLength(1)
    expect(response.body.items[0]).toMatchObject({
      kind: 'REMINDER',
      title: 'Sendung überfällig: Monitor',
      body: 'Erwartet am Fr, 27.11. – nachfragen?',
      link: { entityType: 'SHIPMENT', entityId: id },
    })
    const [row] = await sql<Array<{ dedupe_key: string }>>(
      `SELECT dedupe_key FROM notifications WHERE link_entity_id = $1`,
      [id],
    )
    expect(row!.dedupe_key).toBe(`shipment-overdue:${id}:2026-11-27`)
  })

  it('nimmt den Tag des Lieferfensters und erinnert nach Verschieben erneut', async () => {
    // Termin am 26.11. um 23:30 Ortszeit = 22:30Z — lokal ist es der 26.
    const fenster = await event({
      startsAt: '2026-11-26T22:30:00.000Z',
      endsAt: '2026-11-26T22:45:00.000Z',
    })
    const id = await shipment({ title: 'Sofa', eventId: fenster })

    const created = await scanner.scan(new Date('2026-11-29T08:00:30.000Z'))
    expect(created).toHaveLength(1)

    // Verschoben auf den 27.: neuer Tag, neue Nachfrage.
    await sql(`UPDATE shipments SET event_id = NULL, expected_on = '2026-11-27' WHERE id = $1`, [
      id,
    ])
    expect(await scanner.scan(new Date('2026-11-30T08:00:30.000Z'))).toHaveLength(1)
    const response = await luca.client.get('/notifications')
    expect(response.body.items.map((n: { body: string }) => n.body)).toEqual([
      'Erwartet am Fr, 27.11. – nachfragen?',
      'Erwartet am Do, 26.11. – nachfragen?',
    ])
  })

  it('holt nach einem Ausfall höchstens einen Tag nach', async () => {
    await shipment({ title: 'Monitor', expectedOn: '2026-11-27' })
    expect(await scanner.scan(new Date('2026-12-01T08:30:00.000Z'))).toEqual([])
  })
})
