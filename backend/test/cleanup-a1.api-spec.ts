import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { commitOk } from './dictation-helpers'
import { createFirstUser, createShop, createTask, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Aufräumen A1 und offene Punkte aus den Paketen davor
 * (`docs/entwurf-orte-reihenfolge-nachfragen.md`, Abschluss): Ort im
 * Papierkorb mit Angabe, wo er noch steht; eigene Reihenfolge der
 * Unteraufgaben; alte Gänge zu Online-Orten; Besorgungs-Änderung per Diktat
 * mit einem Ort im Papierkorb.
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

async function ok(response: Promise<{ status: number; body: any }>, status = 200): Promise<any> {
  const result = await response
  expect(result.status, JSON.stringify(result.body)).toBe(status)
  return result.body
}

describe('Papierkorb: wo ein Ort noch steht', () => {
  it('zählt offene Aufgaben, künftige Termine, offene Besorgungen und Sendungen', async () => {
    const coop = await createShop(luca, 'Coop')
    const id = await createTask(luca, { title: 'Pfand zurückbringen' })
    await ok(luca.client.patch(`/tasks/${id}`, { placeIds: [coop] }))
    await ok(luca.client.post('/tasks', { title: 'Einkauf Coop', shopId: coop }), 201)
    await ok(
      luca.client.post('/events', {
        title: 'Degustation',
        startsAt: '2099-11-04T13:00:00.000Z',
        endsAt: '2099-11-04T14:00:00.000Z',
        location: 'Coop',
        placeId: coop,
      }),
      201,
    )
    await ok(
      luca.client.post('/procurement/items', { name: 'Milch', shops: [{ shopId: coop }] }),
      201,
    )
    const other = await createShop(luca, 'Migros')
    await luca.client.delete(`/procurement/shops/${coop}`)
    await luca.client.delete(`/procurement/shops/${other}`)

    const trash = await ok(luca.client.get('/trash'))
    const entry = trash.find((e: any) => e.entityId === coop)
    expect(entry.placeUsage).toEqual({ tasks: 2, events: 1, items: 1, shipments: 0, series: 0 })
    const unused = trash.find((e: any) => e.entityId === other)
    expect(unused.placeUsage).toEqual({ tasks: 0, events: 0, items: 0, shipments: 0, series: 0 })
    const task = trash.find((e: any) => e.entityType === 'TASK')
    expect(task).toBeUndefined()
  })

  it('zählt laufende Serien über ihren Prototyp, auch ohne Zeile eines Vorkommens', async () => {
    const halle = await createShop(luca, 'Turnhalle')
    const weekly = {
      rule: { freq: 'WEEKLY', interval: 1, byDay: [], byMonthDay: [], byMonth: [] },
      end: { kind: 'NEVER' },
    }
    await ok(
      luca.client.post('/events', {
        title: 'Training',
        startsAt: '2099-11-04T17:00:00.000Z',
        endsAt: '2099-11-04T18:30:00.000Z',
        location: 'Turnhalle',
        placeId: halle,
        recurrence: weekly,
      }),
      201,
    )
    await luca.client.delete(`/procurement/shops/${halle}`)
    const trash = await ok(luca.client.get('/trash'))
    const entry = trash.find((e: any) => e.entityId === halle)
    expect(entry.placeUsage.series).toBe(1)
  })
})

describe('Unteraufgaben in eigener Reihenfolge', () => {
  it('«eins hoch» und «eins runter» innerhalb der Aufgabe', async () => {
    const parent = await createTask(luca, { title: 'Umzug' })
    const sub = async (title: string) =>
      (await ok(luca.client.post('/tasks', { title, parentTaskId: parent }), 201)).id as string
    const a = await sub('Kisten')
    const b = await sub('Möbelwagen')
    const c = await sub('Adresse ändern')
    const order = async () =>
      (await ok(luca.client.get(`/tasks/${parent}/subtasks`))).map((t: any) => t.id)
    expect(await order()).toEqual([a, b, c])
    await ok(luca.client.patch(`/tasks/${c}`, { sortBeforeTaskId: b }))
    expect(await order()).toEqual([a, c, b])
    await ok(luca.client.patch(`/tasks/${a}`, { sortBeforeTaskId: null }))
    expect(await order()).toEqual([c, b, a])
  })
})

describe('Alte Gänge zu Online-Orten', () => {
  it('die Aufgabe nennt die Art ihres Gang-Orts', async () => {
    const shop = await createShop(luca, 'PrepMyMeal')
    const created = await ok(luca.client.post('/tasks', { title: 'Einkauf', shopId: shop }), 201)
    expect(created.shopKind).toBe('STORE')
    await ok(luca.client.patch(`/procurement/shops/${shop}`, { kind: 'ONLINE' }))
    const task = await ok(luca.client.get(`/tasks/${created.id}`))
    expect(task).toMatchObject({ shopId: shop, shopKind: 'ONLINE' })
  })
})

describe('Besorgung per Diktat ändern, ein Ort im Papierkorb', () => {
  it('ein neuer Ort ersetzt die Liste; die Zeile zum Ort im Papierkorb bleibt (E12)', async () => {
    const coop = await createShop(luca, 'Coop')
    const migros = await createShop(luca, 'Migros')
    const denner = await createShop(luca, 'Denner')
    const created = await ok(
      luca.client.post('/procurement/items', {
        name: 'Milch',
        shops: [{ shopId: coop }, { shopId: migros }],
      }),
      201,
    )
    const id = created.item.id
    await luca.client.delete(`/procurement/shops/${coop}`)

    const targets = await ok(
      luca.client.post('/capture/dictation/targets', {
        entries: [
          {
            entryId: randomUUID(),
            op: 'UPDATE',
            targetKind: 'ITEM',
            query: { title: 'Milch', day: null, dayFlexible: false, time: null, shop: null },
            targetId: null,
            ready: false,
          },
        ],
      }),
    )
    const candidate = targets.results[0].candidates[0]
    // Der Schnappschuss kennt nur Orte ausserhalb des Papierkorbs.
    expect(candidate.before.shops.map((s: any) => s.name)).toEqual(['Migros'])
    const entryId = randomUUID()
    const [result] = await commitOk(luca, [
      {
        entryId,
        draft: {
          kind: 'CHANGE',
          title: 'Milch',
          fragment: 'erfunden',
          flags: [],
          hints: [],
          duplicate: null,
          op: 'UPDATE',
          targetKind: 'ITEM',
          query: { title: 'Milch', day: null, dayFlexible: false, time: null, shop: null },
          candidates: [candidate],
          targetState: 'FOUND',
          targetId: candidate.entityId,
          changes: {
            title: null,
            date: null,
            endDate: null,
            startTime: null,
            endTime: null,
            durationMinutes: null,
            allDay: null,
            location: null,
            placeId: null,
            fromDate: null,
            dueDate: null,
            quantity: null,
            neededBy: null,
            shops: [{ kind: 'MATCH', shopId: denner }],
            removePlaces: null,
            expectedOn: null,
            pickupUntil: null,
            sendBy: null,
            tracking: null,
            merchant: null,
            pickupPlace: null,
            ready: null,
            noteAppend: null,
            shiftMinutes: null,
          },
        },
      },
    ])
    expect(result, JSON.stringify(result)).toMatchObject({ status: 'CHANGED' })
    const rows = await harness.dataSource.query<Array<{ shop_id: string }>>(
      `SELECT shop_id FROM procurement_item_shops WHERE item_id = $1 ORDER BY position`,
      [id],
    )
    expect(rows.map((row) => row.shop_id)).toEqual([denner, coop])

    const undone = await ok(luca.client.post('/capture/dictation/undo', { entryIds: [entryId] }))
    expect(undone.results[0].status).toBe('UNDONE')
    const back = await harness.dataSource.query<Array<{ shop_id: string }>>(
      `SELECT shop_id FROM procurement_item_shops WHERE item_id = $1 ORDER BY position`,
      [id],
    )
    expect(back.map((row) => row.shop_id).sort()).toEqual([coop, migros].sort())
  })
})
