import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { EventPlace1788660000000 } from '../src/database/migrations/1788660000000-EventPlace'
import { Places1788640000000 } from '../src/database/migrations/1788640000000-Places'
import { createFirstUser, createShop, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Orte (`docs/entwurf-orte-reihenfolge-nachfragen.md`, Pakete O1–O3):
 * Orte mit Art, Adresse und Website; mögliche Orte an Aufgaben; der Ort eines
 * Termins als Liste oder freier Text — und die Datenübernahmen.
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

async function task(title: string, body: Record<string, unknown> = {}) {
  const response = await luca.client.post('/tasks', { title, ...body })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body as {
    id: string
    seriesId: string | null
    shopId: string | null
    places: Array<{ id: string; name: string; kind: string; deleted: boolean }>
  }
}

/** Die Aufgabenliste mit Filter (JSON im Parameter `filter`). */
function tasksWhere(filter: Record<string, unknown>): string {
  return `/tasks?filter=${encodeURIComponent(JSON.stringify(filter))}`
}

async function patchTask(id: string, body: Record<string, unknown>) {
  return luca.client.patch(`/tasks/${id}`, body)
}

async function place(id: string) {
  const response = await luca.client.get('/procurement/shops')
  return (response.body as Array<Record<string, unknown> & { id: string }>).find((s) => s.id === id)
}

async function withRunner<T>(
  work: (runner: ReturnType<ApiHarness['dataSource']['createQueryRunner']>) => Promise<T>,
): Promise<T> {
  const runner = harness.dataSource.createQueryRunner()
  await runner.connect()
  await runner.startTransaction()
  try {
    const result = await work(runner)
    await runner.commitTransaction()
    return result
  } catch (error) {
    await runner.rollbackTransaction()
    throw error
  } finally {
    await runner.release()
  }
}

// ── O1: Orte ─────────────────────────────────────────────────────────────────

describe('Orte (O1)', () => {
  it('legt Orte mit Art, Adresse und Website an und ändert sie', async () => {
    const created = await luca.client.post('/procurement/shops', {
      name: 'Waschstrasse Hinwil',
      address: '  Bahnhofstrasse 1, 8340 Hinwil ',
      websiteUrl: 'https://waschstrasse.example',
    })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    expect(created.body).toMatchObject({
      name: 'Waschstrasse Hinwil',
      kind: 'STORE',
      address: 'Bahnhofstrasse 1, 8340 Hinwil',
      websiteUrl: 'https://waschstrasse.example',
      openTaskCount: 0,
      pickupShipmentCount: 0,
    })

    // Leer heisst «keine Angabe».
    const cleared = await luca.client.patch(`/procurement/shops/${created.body.id}`, {
      address: '   ',
      kind: 'ONLINE',
    })
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200)
    expect(cleared.body).toMatchObject({ address: null, kind: 'ONLINE' })
  })

  it('lehnt eine Website ohne http(s) ab', async () => {
    const response = await luca.client.post('/procurement/shops', {
      name: 'PrepMyMeal',
      websiteUrl: 'prepmymeal.ch',
    })
    expect(response.status).toBe(400)
  })

  it('zählt offene Sendungen am Abholort auch vor «liegt bereit»', async () => {
    const post = await createShop(luca, 'Post Bahnhof')
    await luca.client.post('/procurement/shipments', {
      direction: 'IN',
      title: 'Velohelm',
      pickupShopId: post,
    })
    const dto = await place(post)
    expect(dto).toMatchObject({ pickupCount: 0, pickupShipmentCount: 1 })
  })

  it('Heute: Ladenkarten nur vor Ort, Online-Orte mit bald gebrauchten Artikeln', async () => {
    const coop = await createShop(luca, 'Coop')
    const prep = await luca.client.post('/procurement/shops', {
      name: 'PrepMyMeal',
      kind: 'ONLINE',
      websiteUrl: 'https://prepmymeal.ch',
    })
    const online = prep.body.id as string
    // Ein Gang zu beiden: nur Coop bekommt eine Karte.
    for (const shopId of [coop, online]) {
      await sql(`UPDATE tasks SET shop_id = $1 WHERE id = $2`, [
        shopId,
        (await task(`Gang ${shopId}`, { latestEndAt: '2026-12-01T10:00:00Z' })).id,
      ])
    }
    await luca.client.post('/procurement/items', {
      name: 'Menüboxen',
      neededBy: '2026-12-02',
      shops: [{ shopId: online }],
    })
    await luca.client.post('/procurement/items', { name: 'Vorrat', shops: [{ shopId: online }] })

    const response = await luca.client.get('/calendar/today?date=2026-12-01')
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    const { shopCards, onlineCards, hints } = response.body.procurement
    expect(shopCards.map((card: { shopName: string }) => card.shopName)).toEqual(['Coop'])
    expect(onlineCards).toEqual([
      {
        shopId: online,
        shopName: 'PrepMyMeal',
        websiteUrl: 'https://prepmymeal.ch',
        openItems: 2,
        dueItems: 1,
      },
    ])
    // Online gibt es keinen Einkauf zu planen.
    expect(hints.filter((hint: { kind: string }) => hint.kind === 'NEEDED_UNPLANNED')).toEqual([])
  })

  it('Migration: PrepMyMeal wird online, alles andere bleibt vor Ort', async () => {
    const migration = new Places1788640000000()
    // Vor `down` anlegen: ohne die neuen Spalten liest die API keine Orte.
    const trip = await task('Einkauf PrepMyMeal')
    await withRunner((runner) => migration.down(runner))
    try {
      await sql(
        `INSERT INTO shops (workspace_id, name, kind) VALUES
           ($1, 'PrepMyMeal.ch', 'STORE'), ($1, 'Prep My Meal Bern', 'STORE'),
           ($1, 'PrepMyMeal Abholpunkt', 'STORE'),
           ($1, 'Coop', 'STORE'), ($1, 'Digitec', 'ONLINE')`,
        [luca.workspaceId],
      )
      await sql(
        `INSERT INTO shops (workspace_id, name, kind, deleted_at)
         VALUES ($1, 'prepmymeal alt', 'STORE', now())`,
        [luca.workspaceId],
      )
      // Ein offener Gang bleibt Gang; ein Abholort einer offenen Sendung bleibt vor Ort.
      await sql(
        `UPDATE tasks SET shop_id = (SELECT id FROM shops WHERE workspace_id = $1
                                       AND name = 'PrepMyMeal.ch')
          WHERE id = $2`,
        [luca.workspaceId, trip.id],
      )
      await sql(
        `INSERT INTO shipments (workspace_id, direction, title, pickup_shop_id)
         SELECT $1, 'IN', 'Kühlbox', id FROM shops
          WHERE workspace_id = $1 AND name = 'PrepMyMeal Abholpunkt'`,
        [luca.workspaceId],
      )
    } finally {
      await withRunner((runner) => migration.up(runner))
    }
    expect(migration.report).toEqual({ onlinePlaces: 2, keptForShipments: 1, openTrips: 1 })
    const rows = await sql<Array<{ name: string; kind: string; address: string | null }>>(
      `SELECT name, kind, address FROM shops WHERE workspace_id = $1 ORDER BY name`,
      [luca.workspaceId],
    )
    expect(Object.fromEntries(rows.map((row) => [row.name, row.kind]))).toEqual({
      Coop: 'STORE',
      Digitec: 'ONLINE',
      'Prep My Meal Bern': 'ONLINE',
      'PrepMyMeal Abholpunkt': 'STORE',
      'PrepMyMeal.ch': 'ONLINE',
      // Im Papierkorb: bleibt, wie er ist.
      'prepmymeal alt': 'STORE',
    })
    expect(rows.every((row) => row.address === null)).toBe(true)
  })
})

// ── O2: Orte an Aufgaben ─────────────────────────────────────────────────────

describe('Mögliche Orte einer Aufgabe (O2)', () => {
  it('trägt Orte nach Name, ohne Gang und ohne Termin', async () => {
    const wetzikon = await createShop(luca, 'Waschstrasse Wetzikon')
    const hinwil = await createShop(luca, 'Waschstrasse Hinwil')
    const created = await task('Auto waschen', { placeIds: [wetzikon, hinwil, hinwil] })
    expect(created.shopId).toBeNull()
    expect(created.places.map((p) => p.name)).toEqual([
      'Waschstrasse Hinwil',
      'Waschstrasse Wetzikon',
    ])
    expect(created.places[0]).toMatchObject({ kind: 'STORE', deleted: false })
  })

  it('ersetzt die Liste, protokolliert den Unterschied und meldet keine Regelfelder', async () => {
    const hinwil = await createShop(luca, 'Waschstrasse Hinwil')
    const wetzikon = await createShop(luca, 'Waschstrasse Wetzikon')
    const created = await task('Auto waschen', { placeIds: [hinwil] })
    const updated = await patchTask(created.id, { placeIds: [hinwil, wetzikon] })
    expect(updated.status, JSON.stringify(updated.body)).toBe(200)
    expect(updated.body.places).toHaveLength(2)

    // Dieselbe Liste in anderer Reihenfolge ist keine Änderung.
    await patchTask(created.id, { placeIds: [wetzikon, hinwil] })

    const activity = await luca.client.get(`/tasks/${created.id}/activity`)
    const changes = (activity.body as Array<{ changes: Array<{ field: string }> | null }>)
      .flatMap((entry) => entry.changes ?? [])
      .filter((change) => change.field === 'places')
    expect(changes).toEqual([
      {
        field: 'places',
        from: ['Waschstrasse Hinwil'],
        to: ['Waschstrasse Hinwil', 'Waschstrasse Wetzikon'],
      },
    ])
  })

  it('prüft die Orte: fremd, im Papierkorb, zu viele', async () => {
    const partner = await inviteUser(harness, luca)
    const foreign = await createShop(partner, 'Fremder Laden')
    expect((await luca.client.post('/tasks', { title: 'x', placeIds: [foreign] })).status).toBe(404)
    expect((await luca.client.post('/tasks', { title: 'x', placeIds: ['kaputt'] })).status).toBe(
      404,
    )

    const ids: string[] = []
    for (let i = 0; i < 11; i++) ids.push(await createShop(luca, `Ort ${i}`))
    expect((await luca.client.post('/tasks', { title: 'x', placeIds: ids })).status).toBe(400)

    // Ein Ort im Papierkorb lässt sich nicht neu verknüpfen …
    const coop = ids[0]!
    const kept = await task('Pfand zurückbringen', { placeIds: [coop] })
    await luca.client.delete(`/procurement/shops/${coop}`)
    expect((await luca.client.post('/tasks', { title: 'y', placeIds: [coop] })).status).toBe(404)
    // … bleibt aber verknüpft, grau, und darf beim Speichern mitkommen (E12).
    const again = await patchTask(kept.id, { placeIds: [coop, ids[1]] })
    expect(again.status, JSON.stringify(again.body)).toBe(200)
    // Nach Name: «Ort 0» (Papierkorb), dann «Ort 1».
    expect(again.body.places.map((p: { deleted: boolean }) => p.deleted)).toEqual([true, false])
  })

  it('ein Gang hat genau einen Ort; «Kein Gang mehr» macht ihn zum möglichen Ort', async () => {
    const coop = await createShop(luca, 'Coop')
    const migros = await createShop(luca, 'Migros')
    const gang = await task('Einkauf Coop', { shopId: coop })
    expect((await patchTask(gang.id, { placeIds: [migros] })).status).toBe(400)
    expect(
      (await luca.client.post('/tasks', { title: 'x', shopId: coop, placeIds: [migros] })).status,
    ).toBe(400)

    const freed = await patchTask(gang.id, { shopId: null, placeIds: [coop] })
    expect(freed.status, JSON.stringify(freed.body)).toBe(200)
    expect(freed.body.shopId).toBeNull()
    expect(freed.body.places.map((p: { name: string }) => p.name)).toEqual(['Coop'])
  })

  it('ein Gang zu einem Ort im Papierkorb wird gelöst, wenn er Orte bekommt', async () => {
    const alt = await createShop(luca, 'Alter Laden')
    const hinwil = await createShop(luca, 'Waschstrasse Hinwil')
    const gang = await task('Einkauf Alt', { shopId: alt })
    await luca.client.delete(`/procurement/shops/${alt}`)

    const response = await patchTask(gang.id, { placeIds: [hinwil] })
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(response.body.places.map((p: { name: string }) => p.name)).toEqual([
      'Waschstrasse Hinwil',
    ])
    const [row] = await sql<Array<{ shop_id: string | null }>>(
      `SELECT shop_id FROM tasks WHERE id = $1`,
      [gang.id],
    )
    expect(row!.shop_id).toBeNull()
  })

  it('filtert und sucht über Orte und Gang-Ort', async () => {
    const coop = await createShop(luca, 'Coop Pronto')
    const possible = await task('Pfand zurückbringen', { placeIds: [coop] })
    const gang = await task('Einkauf', { shopId: coop })
    await task('Anderes')

    const byPlace = await luca.client.get(tasksWhere({ placeId: coop }))
    expect(byPlace.body.items.map((t: { id: string }) => t.id).sort()).toEqual(
      [possible.id, gang.id].sort(),
    )
    // Der alte Name `shopId` ist seit dem Aufräumen (A1) weg: er filtert nicht mehr.
    const byShop = await luca.client.get(tasksWhere({ shopId: coop }))
    expect(byShop.body.total).toBe(3)

    const search = await luca.client.get(tasksWhere({ query: 'pronto' }))
    expect(search.body.total).toBe(2)
  })

  it('Ladenmodus «Aufgaben hier» und Zähler für «Ich bin bei …»', async () => {
    const hinwil = await createShop(luca, 'Waschstrasse Hinwil')
    const auto = await task('Auto waschen', { placeIds: [hinwil] })
    const parent = await task('Velo')
    const sub = await task('Pneu pumpen', { parentTaskId: parent.id, placeIds: [hinwil] })
    // Ein ungeplanter Gang hierhin zählt mit, ein geplanter nicht.
    const unplanned = await task('Pfand', { shopId: hinwil })
    await task('Einkauf nächste Woche', { shopId: hinwil, latestEndAt: '2099-01-10T10:00:00Z' })
    const done = await task('Schon gewaschen', { placeIds: [hinwil] })
    await luca.client.post(`/tasks/${done.id}/complete`, {})

    const mode = await luca.client.get(`/procurement/shops/${hinwil}/mode`)
    expect(mode.status, JSON.stringify(mode.body)).toBe(200)
    expect(mode.body.tasks.map((t: { id: string }) => t.id)).toEqual([
      auto.id,
      sub.id,
      unplanned.id,
    ])
    expect((await place(hinwil))?.openTaskCount).toBe(3)
  })

  it('Serie: Orte gehen in den Prototyp und an die Folgeaufgabe', async () => {
    const hinwil = await createShop(luca, 'Waschstrasse Hinwil')
    const wetzikon = await createShop(luca, 'Waschstrasse Wetzikon')
    const created = await task('Auto waschen', {
      placeIds: [hinwil],
      afterCompletion: { offset: { count: 4, unit: 'WEEK' }, dueOffsetDays: null },
    })
    await patchTask(created.id, { placeIds: [hinwil, wetzikon] })
    const [series] = await sql<Array<{ prototype: { placeIds: string[] } }>>(
      `SELECT prototype FROM recurrence_series WHERE id = $1`,
      [created.seriesId],
    )
    expect([...series!.prototype.placeIds].sort()).toEqual([hinwil, wetzikon].sort())

    await luca.client.post(`/tasks/${created.id}/complete`, {})
    const next = await luca.client.get(tasksWhere({ placeId: wetzikon }))
    expect(next.body.items).toHaveLength(1)
    expect(next.body.items[0].id).not.toBe(created.id)
    expect(next.body.items[0].places).toHaveLength(2)
  })

  it('endgültiges Löschen des Orts nimmt Verknüpfung und Prototyp-Eintrag mit', async () => {
    const hinwil = await createShop(luca, 'Waschstrasse Hinwil')
    const created = await task('Auto waschen', {
      placeIds: [hinwil],
      afterCompletion: { offset: { count: 4, unit: 'WEEK' }, dueOffsetDays: null },
    })
    await luca.client.delete(`/procurement/shops/${hinwil}`)
    expect((await luca.client.delete(`/trash/shops/${hinwil}`)).status).toBe(204)

    const dto = await luca.client.get(`/tasks/${created.id}`)
    expect(dto.body.places).toEqual([])
    const [series] = await sql<Array<{ prototype: { placeIds: string[] } }>>(
      `SELECT prototype FROM recurrence_series WHERE id = $1`,
      [created.seriesId],
    )
    expect(series!.prototype.placeIds).toEqual([])
    // Abhaken scheitert nicht am fehlenden Ort.
    expect((await luca.client.post(`/tasks/${created.id}/complete`, {})).status).toBe(201)
  })

  it('Vorlage aus einer Aufgabe nimmt die Orte mit', async () => {
    const hinwil = await createShop(luca, 'Waschstrasse Hinwil')
    const created = await task('Auto waschen', { placeIds: [hinwil] })
    const response = await luca.client.post('/templates/from-entity', {
      entityType: 'TASK',
      entityId: created.id,
      name: 'Auto waschen',
    })
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    expect(response.body.items[0].payload.placeIds).toEqual([hinwil])
  })
})

// ── O3: Ort eines Termins ────────────────────────────────────────────────────

/** Mittwoch, 04.11.2026. */
const BEGINN = '2026-11-04T13:00:00.000Z'
const WEEKLY_WE = {
  freq: 'WEEKLY',
  interval: 1,
  byDay: [{ weekday: 'WE', nth: null }],
  byMonthDay: [],
  byMonth: [],
}
const ENDE = '2026-11-04T14:00:00.000Z'

async function event(body: Record<string, unknown>) {
  const response = await luca.client.post('/events', {
    title: 'Coiffeur',
    startsAt: BEGINN,
    endsAt: ENDE,
    ...body,
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body as {
    id: string
    entityId: string | null
    location: string | null
    placeId: string | null
    placeDeleted: boolean
  }
}

describe('Ort eines Termins (O3)', () => {
  it('mit Ort trägt location den Namen; freier Text löst die Verknüpfung', async () => {
    const salon = await createShop(luca, 'Salon Meier')
    const created = await event({ placeId: salon, location: 'egal' })
    expect(created).toMatchObject({ location: 'Salon Meier', placeId: salon, placeDeleted: false })

    // Derselbe Text (ältere Geräte schicken ihn mit) lässt die Verknüpfung.
    const same = await luca.client.patch(`/events/${created.id}`, { location: 'Salon Meier ' })
    expect(same.body).toMatchObject({ location: 'Salon Meier', placeId: salon })

    const free = await luca.client.patch(`/events/${created.id}`, { location: 'bei Anna' })
    expect(free.body).toMatchObject({ location: 'bei Anna', placeId: null })

    const relinked = await luca.client.patch(`/events/${created.id}`, { placeId: salon })
    expect(relinked.body).toMatchObject({ location: 'Salon Meier', placeId: salon })

    const unlinked = await luca.client.patch(`/events/${created.id}`, { placeId: null })
    expect(unlinked.body).toMatchObject({ location: 'Salon Meier', placeId: null })
  })

  it('Umbenennen des Orts führt Termine und Serien nach', async () => {
    const salon = await createShop(luca, 'Salon Meier')
    const single = await event({ placeId: salon })
    const series = await event({
      placeId: salon,
      recurrence: {
        rule: WEEKLY_WE,
        end: { kind: 'COUNT', count: 3 },
      },
    })
    expect(series.placeId).toBe(salon)

    const renamed = await luca.client.patch(`/procurement/shops/${salon}`, {
      name: 'Coiffeur Meier',
    })
    expect(renamed.status).toBe(200)

    expect((await luca.client.get(`/events/${single.id}`)).body.location).toBe('Coiffeur Meier')
    const instance = await luca.client.get(`/events/${encodeURIComponent(series.id)}`)
    expect(instance.body).toMatchObject({ location: 'Coiffeur Meier', placeId: salon })
  })

  it('Ausweichzeilen übernehmen den Ort der Serie', async () => {
    const salon = await createShop(luca, 'Salon Meier')
    const series = await event({
      placeId: salon,
      recurrence: {
        rule: WEEKLY_WE,
        end: { kind: 'COUNT', count: 3 },
      },
    })
    const moved = await luca.client.patch(`/events/${encodeURIComponent(series.id)}?scope=this`, {
      title: 'Coiffeur (verschoben)',
    })
    expect(moved.status, JSON.stringify(moved.body)).toBe(200)
    expect(moved.body).toMatchObject({ entityId: expect.any(String), placeId: salon })
  })

  it('Ort im Papierkorb bleibt (grau), endgültig gelöscht bleibt der Text', async () => {
    const salon = await createShop(luca, 'Salon Meier')
    const created = await event({ placeId: salon })
    await luca.client.delete(`/procurement/shops/${salon}`)
    const trashed = await luca.client.get(`/events/${created.id}`)
    expect(trashed.body).toMatchObject({ placeId: salon, placeDeleted: true })
    // Speichern mit dem bisherigen Ort geht weiter.
    expect((await luca.client.patch(`/events/${created.id}`, { placeId: salon })).status).toBe(200)

    expect((await luca.client.delete(`/trash/shops/${salon}`)).status).toBe(204)
    const purged = await luca.client.get(`/events/${created.id}`)
    expect(purged.body).toMatchObject({ location: 'Salon Meier', placeId: null })
  })

  it('Vorlage aus einem Termin nimmt den Ort mit', async () => {
    const salon = await createShop(luca, 'Salon Meier')
    const created = await event({ placeId: salon })
    const response = await luca.client.post('/templates/from-entity', {
      entityType: 'EVENT',
      entityId: created.id,
      name: 'Coiffeur',
    })
    expect(response.body.items[0].payload).toMatchObject({
      location: 'Salon Meier',
      placeId: salon,
    })
  })

  it('Migration: genauer Namensvergleich verknüpft Termine und Serien', async () => {
    const migration = new EventPlace1788660000000()
    await withRunner((runner) => migration.down(runner))
    try {
      await sql(
        `INSERT INTO shops (workspace_id, name) VALUES ($1, 'Praxis Meier'), ($1, 'Coop')`,
        [luca.workspaceId],
      )
      await sql(`INSERT INTO shops (workspace_id, name, deleted_at) VALUES ($1, 'Alt', now())`, [
        luca.workspaceId,
      ])
      for (const location of [' praxis meier ', 'bei Anna', 'Coop Bahnhof', 'alt', null]) {
        await sql(
          `INSERT INTO events (workspace_id, title, location, starts_at, ends_at)
           VALUES ($1, 'T', $2, $3, $4)`,
          [luca.workspaceId, location, BEGINN, ENDE],
        )
      }
      await sql(
        `INSERT INTO recurrence_series (workspace_id, entity_type, mode, rrule, anchor_start_at,
                                        anchor_end_at, anchor_timezone, prototype)
         VALUES ($1, 'EVENT', 'RRULE', 'FREQ=WEEKLY', $2, $3, 'Europe/Zurich', $4::jsonb)`,
        [
          luca.workspaceId,
          BEGINN,
          ENDE,
          JSON.stringify({
            title: 'Serie',
            descriptionMd: null,
            location: 'COOP',
            isAllDay: false,
            allDayDays: 1,
            travelBeforeMinutes: 0,
            travelAfterMinutes: 0,
            eventStatus: 'PLANNED',
            blocksCapacity: false,
            assigneeUserId: null,
            tagIds: [],
          }),
        ],
      )
    } finally {
      await withRunner((runner) => migration.up(runner))
    }
    expect(migration.report).toEqual({ events: 1, series: 1 })

    const rows = await sql<Array<{ location: string | null; linked: boolean }>>(
      `SELECT location, (place_id IS NOT NULL) AS linked FROM events
        WHERE workspace_id = $1`,
      [luca.workspaceId],
    )
    const sorted = rows
      .map((row) => [row.location, row.linked] as const)
      .sort((a, b) => (a[0] === null ? 1 : b[0] === null ? -1 : a[0].localeCompare(b[0], 'en')))
    expect(sorted).toEqual([
      ['alt', false],
      ['bei Anna', false],
      ['Coop Bahnhof', false],
      ['Praxis Meier', true],
      [null, false],
    ])
    const [proto] = await sql<Array<{ location: string; placeId: string }>>(
      `SELECT prototype->>'location' AS location, prototype->>'placeId' AS "placeId"
         FROM recurrence_series WHERE workspace_id = $1`,
      [luca.workspaceId],
    )
    expect(proto!.location).toBe('Coop')
    expect(proto!.placeId).toEqual(expect.any(String))
  })
})
