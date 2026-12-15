import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFirstUser, createShipment, createShop, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Vervollständigen (`docs/entwurf-orte-reihenfolge-nachfragen.md`, Paket V1):
 * Ignoriert-Marken mit Löschregel, `missing` in den DTOs, Zahl und
 * Warteschlange, Antworten bei Serien — und der Vergleich der SQL-Zählung mit
 * der Regel aus `/shared` auf denselben Fällen.
 */
let harness: ApiHarness
let luca: TestUser

beforeAll(async () => {
  harness = await startApiHarness()
}, 180_000)

afterAll(async () => {
  await harness?.stop()
})

beforeEach(async () => {
  await harness.reset()
  luca = await createFirstUser(harness)
})

const sql = <T = unknown>(query: string, params: unknown[] = []) =>
  harness.dataSource.query<T>(query, params)

const DAY = 86_400_000
/** Ein Zeitpunkt in `days` Tagen um 09:00 Ortszeit (ungefähr; nur «Zukunft» zählt). */
function inDays(days: number, hour = 9): string {
  const date = new Date(Date.now() + days * DAY)
  date.setUTCHours(hour - 1, 0, 0, 0)
  return date.toISOString()
}

interface Summary {
  count: number
  tasks: number
  events: number
  items: number
}

async function summary(): Promise<Summary> {
  const response = await luca.client.get('/completeness/summary')
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body as Summary
}

async function queue(): Promise<
  Array<{ key: string; entityType: string; id: string; seriesId: string | null; missing: string[] }>
> {
  const response = await luca.client.get('/completeness/queue')
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body.items
}

async function task(body: Record<string, unknown>) {
  const response = await luca.client.post('/tasks', { title: 'Aufgabe', ...body })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

async function patchTask(id: string, body: Record<string, unknown>) {
  const response = await luca.client.patch(`/tasks/${id}`, body)
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body
}

async function event(body: Record<string, unknown>) {
  const response = await luca.client.post('/events', {
    title: 'Termin',
    startsAt: inDays(3),
    endsAt: inDays(3, 10),
    ...body,
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

const WEEKLY = {
  rule: { freq: 'WEEKLY', interval: 1, byDay: [], byMonthDay: [], byMonth: [] },
  end: { kind: 'NEVER' },
}

describe('Migration NotNeeded', () => {
  it('legt die Spalten leer an und lässt nur bekannte Angaben zu', async () => {
    const created = await task({})
    const [row] = await sql<Array<{ not_needed: string[] }>>(
      `SELECT not_needed FROM tasks WHERE id = $1`,
      [created.id],
    )
    expect(row!.not_needed).toEqual([])
    await expect(
      sql(`UPDATE tasks SET not_needed = '{FOO}' WHERE id = $1`, [created.id]),
    ).rejects.toThrow(/ck_tasks_not_needed/)
    const single = await event({})
    await expect(
      sql(`UPDATE events SET not_needed = '{DURATION}' WHERE id = $1`, [single.id]),
    ).rejects.toThrow(/ck_events_not_needed/)
  })
})

describe('Aufgaben', () => {
  it('nennt fehlende Angaben und zählt die Aufgabe einmal', async () => {
    const created = await task({})
    expect(created.missing).toEqual(['DURATION', 'DEADLINE', 'PLACE'])
    expect(created.notNeeded).toEqual([])
    expect(await summary()).toEqual({ count: 1, tasks: 1, events: 0, items: 0 })
  })

  it('«Ignorieren» nimmt die Angabe aus der Zahl; ein Wert löscht die Marke wieder', async () => {
    const hinwil = await createShop(luca, 'Waschstrasse Hinwil')
    const created = await task({ estimatedDurationMinutes: 30, latestEndAt: inDays(5) })
    expect(created.missing).toEqual(['PLACE'])

    const ignored = await patchTask(created.id, { notNeeded: ['PLACE'] })
    expect(ignored).toMatchObject({ missing: [], notNeeded: ['PLACE'] })
    expect((await summary()).count).toBe(0)

    // Wert gesetzt: die Marke fällt weg (Löschregel, E8) …
    const placed = await patchTask(created.id, { placeIds: [hinwil] })
    expect(placed).toMatchObject({ missing: [], notNeeded: [] })
    // … und ohne Wert zählt die Angabe wieder.
    const cleared = await patchTask(created.id, { placeIds: [] })
    expect(cleared.missing).toEqual(['PLACE'])
    expect((await summary()).count).toBe(1)

    const activity = await luca.client.get(`/tasks/${created.id}/activity`)
    const fields = JSON.stringify(activity.body)
    expect(fields).toContain('notNeeded')
  })

  it('verwirft beim Anlegen Marken für Angaben mit Wert', async () => {
    const created = await task({
      estimatedDurationMinutes: 15,
      notNeeded: ['PLACE', 'DURATION', 'DEADLINE'],
    })
    expect(created.notNeeded).toEqual(['DEADLINE', 'PLACE'])
    expect(created.missing).toEqual([])
  })

  it('zählt Unteraufgaben, erledigte und gelöschte Aufgaben nicht', async () => {
    const parent = await task({ notNeeded: ['DURATION', 'DEADLINE', 'PLACE'] })
    const sub = await task({ parentTaskId: parent.id })
    expect(sub.missing).toEqual([])
    const done = await task({})
    await luca.client.post(`/tasks/${done.id}/complete`, {})
    const gone = await task({})
    await luca.client.delete(`/tasks/${gone.id}`)
    expect((await summary()).tasks).toBe(0)
  })

  it('ein Ort im Papierkorb zählt weiter als Ort (E12)', async () => {
    const coop = await createShop(luca, 'Coop')
    const created = await task({
      estimatedDurationMinutes: 15,
      latestEndAt: inDays(4),
      placeIds: [coop],
    })
    await luca.client.delete(`/procurement/shops/${coop}`)
    const fresh = await luca.client.get(`/tasks/${created.id}`)
    expect(fresh.body.missing).toEqual([])
    expect((await summary()).tasks).toBe(0)
  })

  it('Serienaufgaben: Antworten gelten für die Serie (E13)', async () => {
    const created = await task({
      title: 'Blumen giessen',
      afterCompletion: { offset: { count: 1, unit: 'WEEK' }, dueOffsetDays: null },
    })
    expect(created.missing).toEqual(['DURATION', 'DEADLINE', 'PLACE'])

    // Eine Frist am Vorkommen genügt nicht: die Serie braucht «x Tage nach Beginn».
    const dated = await patchTask(created.id, { latestEndAt: inDays(2) })
    expect(dated.missing).toContain('DEADLINE')

    await patchTask(created.id, {
      estimatedDurationMinutes: 10,
      notNeeded: ['PLACE'],
      afterCompletion: { offset: { count: 1, unit: 'WEEK' }, dueOffsetDays: 2 },
    })
    const [proto] = await sql<Array<{ prototype: Record<string, unknown> }>>(
      `SELECT prototype FROM recurrence_series WHERE id = $1`,
      [created.seriesId],
    )
    expect(proto!.prototype).toMatchObject({
      estimatedDurationMinutes: 10,
      notNeeded: ['PLACE'],
      dueOffsetDays: 2,
    })

    await luca.client.post(`/tasks/${created.id}/complete`, {})
    const [next] = await sql<Array<{ id: string }>>(
      `SELECT id FROM tasks WHERE series_id = $1 AND completed_at IS NULL`,
      [created.seriesId],
    )
    const successor = await luca.client.get(`/tasks/${next!.id}`)
    expect(successor.body).toMatchObject({
      estimatedDurationMinutes: 10,
      notNeeded: ['PLACE'],
      missing: [],
    })
    expect((await summary()).tasks).toBe(0)
  })
})

describe('Termine', () => {
  it('zählt künftige Termine ohne Ort; nicht ganztägige, vergangene, freie oder Lieferfenster', async () => {
    const open = await event({})
    expect(open.missing).toEqual(['PLACE'])
    await event({ location: 'bei Anna' })
    await event({ startsAt: inDays(-3), endsAt: inDays(-3, 10) })
    await event({ busy: false })
    await event({
      isAllDay: true,
      startsAt: null,
      endsAt: null,
      startDate: inDays(4).slice(0, 10),
      endDate: inDays(4).slice(0, 10),
    })
    const paket = await createShipment(luca, { direction: 'IN', title: 'Sofa' })
    const window = await luca.client.post(
      `/procurement/shipments/${paket.shipment.id}/delivery-window`,
      { startsAt: inDays(2), endsAt: inDays(2, 12), confirmed: false },
    )
    expect(window.status, JSON.stringify(window.body)).toBe(200)
    await luca.client.patch(`/events/${window.body.shipment.event.id}`, { busy: true })

    expect((await summary()).events).toBe(1)
  })

  it('«Kein Ort» und die Löschregel', async () => {
    const created = await event({})
    const ignored = await luca.client.patch(`/events/${created.id}`, { notNeeded: ['PLACE'] })
    expect(ignored.body).toMatchObject({ missing: [], notNeeded: ['PLACE'] })
    expect((await summary()).events).toBe(0)

    const placed = await luca.client.patch(`/events/${created.id}`, { location: 'Praxis Meier' })
    expect(placed.body.notNeeded).toEqual([])
    const unplaced = await luca.client.patch(`/events/${created.id}`, { location: null })
    expect(unplaced.body.missing).toEqual(['PLACE'])
  })

  it('Serien zählen einmal; «alle» setzt die Marke im Prototyp, Ausweichzeilen erben sie', async () => {
    const series = await event({ startsAt: inDays(1), endsAt: inDays(1, 10), recurrence: WEEKLY })
    expect(series.missing).toEqual(['PLACE'])
    expect((await summary()).events).toBe(1)

    const [entry] = await queue()
    expect(entry).toMatchObject({ entityType: 'EVENT', seriesId: series.seriesId })
    expect(entry!.key).toBe(`EVENT:${series.seriesId}`)

    const answered = await luca.client.patch(`/events/${encodeURIComponent(entry!.id)}?scope=all`, {
      notNeeded: ['PLACE'],
    })
    expect(answered.status, JSON.stringify(answered.body)).toBe(200)
    expect(answered.body.notNeeded).toEqual(['PLACE'])
    expect((await summary()).events).toBe(0)

    // Ausweichzeile («nur dieser»): erbt die Marke beim Anlegen.
    const moved = await luca.client.patch(`/events/${encodeURIComponent(entry!.id)}?scope=this`, {
      title: 'Ausnahmsweise',
    })
    expect(moved.status).toBe(200)
    expect(moved.body).toMatchObject({ notNeeded: ['PLACE'], missing: [] })
    expect((await summary()).events).toBe(0)
  })
})

describe('Besorgungen', () => {
  it('zählt offene Artikel ohne Ort; ein Ort im Papierkorb zählt als Ort', async () => {
    const coop = await createShop(luca, 'Coop')
    const bare = await luca.client.post('/procurement/items', { name: 'Batterien' })
    expect(bare.body.item.missing).toEqual(['PLACE'])
    await luca.client.post('/procurement/items', { name: 'Milch', shops: [{ shopId: coop }] })
    expect((await summary()).items).toBe(1)

    const ignored = await luca.client.patch(`/procurement/items/${bare.body.item.id}`, {
      notNeeded: ['PLACE'],
    })
    expect(ignored.body).toMatchObject({ missing: [], notNeeded: ['PLACE'] })
    expect((await summary()).items).toBe(0)

    const placed = await luca.client.patch(`/procurement/items/${bare.body.item.id}`, {
      shops: [{ shopId: coop }],
    })
    expect(placed.body.notNeeded).toEqual([])

    await luca.client.delete(`/procurement/shops/${coop}`)
    expect((await summary()).items).toBe(0)
  })
})

describe('Vorlagen', () => {
  it('tragen «Nicht nötig» mit', async () => {
    const created = await task({ title: 'Coiffeur anrufen', notNeeded: ['PLACE'] })
    const response = await luca.client.post('/templates/from-entity', {
      entityType: 'TASK',
      entityId: created.id,
      name: 'Coiffeur anrufen',
    })
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    expect(response.body.items[0].payload.notNeeded).toEqual(['PLACE'])
  })
})

describe('Warteschlange', () => {
  it('ordnet: nahe Termine, frische Aufgaben, übrige Aufgaben, Besorgungen, spätere Termine', async () => {
    const later = await event({ title: 'Später', startsAt: inDays(30), endsAt: inDays(30, 10) })
    const soon = await event({ title: 'Bald', startsAt: inDays(2), endsAt: inDays(2, 10) })
    const old = await task({ title: 'Alt' })
    await sql(`UPDATE tasks SET created_at = now() - interval '20 days' WHERE id = $1`, [old.id])
    const fresh = await task({ title: 'Frisch' })
    const item = await luca.client.post('/procurement/items', { name: 'Batterien' })

    const keys = (await queue()).map((entry) => entry.key)
    expect(keys).toEqual([
      `EVENT:${soon.id}`,
      `TASK:${fresh.id}`,
      `TASK:${old.id}`,
      `PROCUREMENT_ITEM:${item.body.item.id}`,
      `EVENT:${later.id}`,
    ])
  })
})

describe('Vergleich: SQL-Zählung und Regel aus /shared', () => {
  it('sind sich auf gemischten Fällen einig (Serien, Ausweichzeilen, Orte im Papierkorb)', async () => {
    const coop = await createShop(luca, 'Coop')
    const trashed = await createShop(luca, 'Alter Laden')
    const taskIds: string[] = []
    const add = async (body: Record<string, unknown>) => taskIds.push((await task(body)).id)
    await add({})
    await add({ estimatedDurationMinutes: 20 })
    await add({ estimatedDurationMinutes: 20, latestEndAt: inDays(3), placeIds: [coop] })
    await add({ placeIds: [trashed], notNeeded: ['DURATION', 'DEADLINE'] })
    await add({ afterCompletion: { offset: { count: 2, unit: 'WEEK' }, dueOffsetDays: 1 } })
    await add({
      estimatedDurationMinutes: 5,
      placeIds: [coop],
      afterCompletion: { offset: { count: 2, unit: 'WEEK' }, dueOffsetDays: null },
      latestEndAt: inDays(1),
    })
    const done = await task({})
    await luca.client.post(`/tasks/${done.id}/complete`, {})
    taskIds.push(done.id)
    // Gang einer Sendung ohne Abholfrist: die Frist ist gesperrt und fehlt
    // deshalb nicht (eine Antwort scheiterte mit 409).
    const post = await createShop(luca, 'Post')
    const paket = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: post,
      planTask: true,
    })
    const errand = (await luca.client.get(`/tasks/${paket.taskId}`)).body
    expect(errand).toMatchObject({ deadlineLocked: true, latestEndAt: null, missing: [] })
    taskIds.push(errand.id)
    await luca.client.delete(`/procurement/shops/${trashed}`)

    const eventIds: string[] = []
    eventIds.push((await event({})).id)
    eventIds.push((await event({ location: 'bei Anna' })).id)
    eventIds.push((await event({ notNeeded: ['PLACE'] })).id)
    eventIds.push((await event({ startsAt: inDays(-2), endsAt: inDays(-2, 10) })).id)
    const series = await event({ startsAt: inDays(1), endsAt: inDays(1, 10), recurrence: WEEKLY })
    eventIds.push(series.id)
    // Ausweichzeile mit eigenem Ort (zweites Vorkommen): die Serie zählt
    // trotzdem, über den Prototyp.
    const second = `${series.seriesId}@${new Date(
      Date.parse(series.seriesOccurrenceStart) + 7 * DAY,
    ).toISOString()}`
    const override = await luca.client.patch(`/events/${encodeURIComponent(second)}?scope=this`, {
      location: 'Sitzungszimmer',
    })
    expect(override.status, JSON.stringify(override.body)).toBe(200)
    const placedSeries = await event({
      startsAt: inDays(2),
      endsAt: inDays(2, 10),
      recurrence: WEEKLY,
      location: 'Turnhalle',
    })
    eventIds.push(placedSeries.id)

    await luca.client.post('/procurement/items', { name: 'Batterien' })
    await luca.client.post('/procurement/items', { name: 'Milch', shops: [{ shopId: coop }] })
    await luca.client.post('/procurement/items', { name: 'Leim', notNeeded: ['PLACE'] })

    // Die Regel aus /shared, wie sie in den DTOs steckt.
    const taskKeys = new Set<string>()
    for (const id of taskIds) {
      const dto = (await luca.client.get(`/tasks/${id}`)).body
      if (dto.missing.length > 0) taskKeys.add(`TASK:${dto.seriesId ?? dto.id}`)
    }
    const eventKeys = new Set<string>()
    for (const id of eventIds) {
      const dto = (await luca.client.get(`/events/${encodeURIComponent(id)}`)).body
      if (dto.missing.length > 0) eventKeys.add(`EVENT:${dto.seriesId ?? dto.id}`)
    }
    const items = (await luca.client.get('/procurement/items')).body.items as Array<{
      id: string
      missing: string[]
    }>
    const itemKeys = new Set(
      items.filter((dto) => dto.missing.length > 0).map((dto) => `PROCUREMENT_ITEM:${dto.id}`),
    )

    const counted = await summary()
    expect(counted).toEqual({
      count: taskKeys.size + eventKeys.size + itemKeys.size,
      tasks: taskKeys.size,
      events: eventKeys.size,
      items: itemKeys.size,
    })
    const queued = new Set((await queue()).map((entry) => entry.key))
    expect(queued).toEqual(new Set([...taskKeys, ...eventKeys, ...itemKeys]))
    // Die erwarteten Zahlen selbst, damit der Vergleich nicht leer aufgeht.
    expect(counted).toEqual({ count: 7, tasks: 4, events: 2, items: 1 })

    // Dieselben fehlenden Angaben je Aufgabe.
    const byKey = new Map((await queue()).map((entry) => [entry.key, entry.missing]))
    for (const id of taskIds) {
      const dto = (await luca.client.get(`/tasks/${id}`)).body
      if (dto.missing.length > 0) {
        expect(byKey.get(`TASK:${dto.seriesId ?? id}`)).toEqual(dto.missing)
      }
    }
  })
})

describe('Kosten der Zählung', () => {
  it('zählt 5000 Aufgaben schnell genug', async () => {
    const [status] = await sql<Array<{ id: string; workspace_id: string }>>(
      `SELECT s.id, ss.workspace_id FROM statuses s
         JOIN status_sets ss ON ss.id = s.status_set_id
        WHERE s.category = 'OPEN' LIMIT 1`,
    )
    await sql(
      `INSERT INTO tasks (workspace_id, title, status_id, sort_order)
       SELECT $1, 'Aufgabe ' || g, $2, g * 1000 FROM generate_series(1, 5000) g`,
      [status!.workspace_id, status!.id],
    )
    await summary()
    const started = performance.now()
    const counted = await summary()
    const elapsed = performance.now() - started
    expect(counted.tasks).toBe(5000)
    expect(elapsed).toBeLessThan(1500)

    const response = await luca.client.get('/completeness/queue?limit=50')
    expect(response.body.items).toHaveLength(50)
    expect(response.body.total).toBe(5000)
  })
})
