import { localDateOf } from '@planner/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { OrderedItems1788690000000 } from '../src/database/migrations/1788690000000-OrderedItems'
import {
  createFirstUser,
  createItem,
  createShipment,
  createShop,
  inviteUser,
  type TestUser,
} from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Eigener Zustand «bestellt» (Entscheid 22.12.2026): «Bestellt bei …» ohne
 * Sendung setzt die Artikel auf ORDERED statt sie abzuhaken.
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

function order(user: TestUser, body: Record<string, unknown>) {
  return user.client.post('/procurement/items/order', body)
}

async function item(id: string): Promise<any> {
  return ok(luca.client.get(`/procurement/items/${id}`))
}

async function activity(entityId: string): Promise<string[]> {
  const rows = await harness.dataSource.query<Array<{ action: string }>>(
    `SELECT action FROM activity_log WHERE entity_id = $1 ORDER BY created_at, id`,
    [entityId],
  )
  return rows.map((row) => row.action)
}

describe('Bestellt ohne Sendung', () => {
  it('setzt offene Artikel auf bestellt, idempotent, mit Ort und «seit»', async () => {
    const digitec = await createShop(luca, 'Digitec', { kind: 'ONLINE' })
    const maus = (await createItem(luca, { name: 'Maus', shops: [{ shopId: digitec }] })).item
    const kabel = (await createItem(luca, { name: 'Kabel' })).item

    const first = await ok(
      order(luca, { itemIds: [maus.id, kabel.id], ordered: true, shopId: digitec }),
    )
    expect(first.changedItemIds).toEqual([maus.id, kabel.id])
    expect(first.items.map((i: any) => i.id)).toEqual([maus.id, kabel.id])
    expect(first.items[0]).toMatchObject({
      state: 'ORDERED',
      acquiredAt: null,
      orderedShopId: digitec,
      orderedShopName: 'Digitec',
    })
    expect(first.items[0].orderedAt).not.toBeNull()

    // Zweimal: nichts ändert sich, auch nicht Ort oder «seit».
    const again = await ok(order(luca, { itemIds: [maus.id], ordered: true, shopId: null }))
    expect(again.changedItemIds).toEqual([])
    expect(again.items[0]).toMatchObject({
      orderedShopId: digitec,
      orderedAt: first.items[0].orderedAt,
    })

    // Bleibt auf der Liste (nicht unter «Besorgt»).
    const list = await ok(luca.client.get('/procurement/items'))
    expect(list.acquiredTotal).toBe(0)
    expect(list.items.map((i: any) => i.state)).toEqual(['ORDERED', 'ORDERED'])
    const filtered = await ok(
      luca.client.get(
        `/procurement/items?filter=${encodeURIComponent(JSON.stringify({ states: ['ORDERED'] }))}`,
      ),
    )
    expect(filtered.items).toHaveLength(2)
    expect(await activity(maus.id)).toEqual(['created', 'ordered'])
  })

  it('zählt nicht als zu kaufen: Orte, Ladenmodus, Vervollständigen, Heute', async () => {
    const coop = await createShop(luca, 'Coop')
    const today = localDateOf(new Date())
    const milch = (
      await createItem(luca, { name: 'Milch', shops: [{ shopId: coop }], neededBy: today })
    ).item
    const ohneOrt = (await createItem(luca, { name: 'Geschenk' })).item

    const shopsBefore = await ok(luca.client.get('/procurement/shops'))
    expect(shopsBefore[0].openItemCount).toBe(1)
    const completenessBefore = await ok(luca.client.get('/completeness/summary'))
    expect(completenessBefore.items).toBe(1)
    const todayBefore = await ok(luca.client.get(`/calendar/today?date=${today}`))
    expect(todayBefore.procurement.summary.dueItems).toBe(1)

    await ok(order(luca, { itemIds: [milch.id, ohneOrt.id], ordered: true }))

    expect((await ok(luca.client.get('/procurement/shops')))[0].openItemCount).toBe(0)
    const mode = await ok(luca.client.get(`/procurement/shops/${coop}/mode`))
    expect(mode.items).toEqual([])
    expect((await ok(luca.client.get('/completeness/summary'))).items).toBe(0)
    expect((await item(ohneOrt.id)).missing).toEqual([])
    const todayAfter = await ok(luca.client.get(`/calendar/today?date=${today}`))
    expect(todayAfter.procurement.summary.dueItems).toBe(0)
  })

  it('abhaken aus bestellt, Haken zurück: wieder bestellt; «Wieder offen» und Rückgängig', async () => {
    const digitec = await createShop(luca, 'Digitec', { kind: 'ONLINE' })
    const maus = (await createItem(luca, { name: 'Maus' })).item
    const ordered = await ok(order(luca, { itemIds: [maus.id], ordered: true, shopId: digitec }))
    const since = ordered.items[0].orderedAt as string

    const ticked = await ok(
      luca.client.post(`/procurement/items/${maus.id}/acquire`, { acquired: true }),
    )
    expect(ticked.state).toBe('ACQUIRED')
    // Abgehakt zählt die Bestellung nicht mehr als offen.
    expect((await ok(order(luca, { itemIds: [maus.id], ordered: false }))).changedItemIds).toEqual(
      [],
    )
    const unticked = await ok(
      luca.client.post(`/procurement/items/${maus.id}/acquire`, { acquired: false }),
    )
    expect(unticked).toMatchObject({ state: 'ORDERED', orderedAt: since })

    const reopened = await ok(order(luca, { itemIds: [maus.id], ordered: false }))
    expect(reopened.changedItemIds).toEqual([maus.id])
    expect(reopened.items[0]).toMatchObject({
      state: 'OPEN',
      orderedAt: null,
      orderedShopId: null,
      orderedShopName: null,
    })

    // Rückgängig von «Wieder offen»: das alte «seit» und der Ort.
    const restored = await ok(
      order(luca, { itemIds: [maus.id], ordered: true, shopId: digitec, orderedAt: since }),
    )
    expect(restored.items[0]).toMatchObject({ state: 'ORDERED', orderedAt: since })

    // Ein «seit» in der Zukunft gilt als jetzt.
    await ok(order(luca, { itemIds: [maus.id], ordered: false }))
    const future = new Date(Date.now() + 86_400_000).toISOString()
    const now = await ok(order(luca, { itemIds: [maus.id], ordered: true, orderedAt: future }))
    // Die Uhr der Datenbank im Container geht der des Rechners leicht vor.
    expect(Date.parse(now.items[0].orderedAt)).toBeLessThanOrEqual(Date.now() + 5_000)

    expect(await activity(maus.id)).toEqual([
      'created',
      'ordered',
      'acquired',
      'unacquired',
      'unordered',
      'ordered',
      'unordered',
      'ordered',
    ])
  })

  it('wieder auf die Liste: eine alte Bestellung zählt nicht mehr', async () => {
    const maus = (await createItem(luca, { name: 'Maus' })).item
    await ok(order(luca, { itemIds: [maus.id], ordered: true }))
    await ok(luca.client.post(`/procurement/items/${maus.id}/acquire`, { acquired: true }))
    const relisted = await ok(luca.client.post(`/procurement/items/${maus.id}/relist`))
    expect(relisted).toMatchObject({ state: 'OPEN', orderedAt: null })

    // Ebenso über «gleicher Name auf die Liste».
    await ok(order(luca, { itemIds: [maus.id], ordered: true }))
    await ok(luca.client.post(`/procurement/items/${maus.id}/acquire`, { acquired: true }))
    const again = await createItem(luca, { name: 'maus' })
    expect(again.relisted).toBe(true)
    expect(again.item).toMatchObject({ id: maus.id, state: 'OPEN', orderedAt: null })
  })

  it('lässt Besorgtes und Unterwegs unberührt; eine Sendung geht vor', async () => {
    const brot = (await createItem(luca, { name: 'Brot' })).item
    const stuhl = (await createItem(luca, { name: 'Stuhl' })).item
    const lampe = (await createItem(luca, { name: 'Lampe' })).item
    await ok(luca.client.post(`/procurement/items/${brot.id}/acquire`, { acquired: true }))
    await createShipment(luca, { direction: 'IN', title: 'Paket', items: [{ itemId: stuhl.id }] })

    const result = await ok(order(luca, { itemIds: [brot.id, stuhl.id, lampe.id], ordered: true }))
    expect(result.changedItemIds).toEqual([lampe.id])
    expect(result.items.map((i: any) => i.state)).toEqual(['ACQUIRED', 'ON_THE_WAY', 'ORDERED'])

    // Ein bestelltes Teil später doch als Sendung verfolgen: unterwegs.
    const paket = await createShipment(luca, {
      direction: 'IN',
      title: 'Lampe',
      items: [{ itemId: lampe.id }],
    })
    expect((await item(lampe.id)).state).toBe('ON_THE_WAY')
    expect((await luca.client.delete(`/procurement/shipments/${paket.shipment.id}`)).status).toBe(
      204,
    )
    // Sendung gelöscht: wieder bestellt.
    expect((await item(lampe.id)).state).toBe('ORDERED')
  })

  it('Ort im Papierkorb: Name fällt weg, Bestellung bleibt', async () => {
    const digitec = await createShop(luca, 'Digitec', { kind: 'ONLINE' })
    const maus = (await createItem(luca, { name: 'Maus' })).item
    await ok(order(luca, { itemIds: [maus.id], ordered: true, shopId: digitec }))
    expect((await luca.client.delete(`/procurement/shops/${digitec}`)).status).toBe(204)
    expect(await item(maus.id)).toMatchObject({
      state: 'ORDERED',
      orderedShopId: null,
      orderedShopName: null,
    })
    // Der Papierkorb nennt die Bestellung als «noch gebraucht», obwohl
    // Digitec nicht unter den Orten des Artikels steht.
    const trash = await ok(luca.client.get('/trash'))
    expect(trash.find((e: any) => e.entityId === digitec).placeUsage.items).toBe(1)
  })

  it('Rückgängig mit ifOrderedAt nimmt nur die eigene Bestellung zurück', async () => {
    const digitec = await createShop(luca, 'Digitec', { kind: 'ONLINE' })
    const galaxus = await createShop(luca, 'Galaxus', { kind: 'ONLINE' })
    const maus = (await createItem(luca, { name: 'Maus' })).item
    const first = await ok(order(luca, { itemIds: [maus.id], ordered: true, shopId: digitec }))
    const since = first.items[0].orderedAt as string
    // Anderes Gerät: wieder offen, dann bei Galaxus bestellt.
    await ok(order(luca, { itemIds: [maus.id], ordered: false }))
    await new Promise((resolve) => setTimeout(resolve, 5))
    await ok(order(luca, { itemIds: [maus.id], ordered: true, shopId: galaxus }))

    const stale = await ok(order(luca, { itemIds: [maus.id], ordered: false, ifOrderedAt: since }))
    expect(stale.changedItemIds).toEqual([])
    expect(await item(maus.id)).toMatchObject({ state: 'ORDERED', orderedShopId: galaxus })

    const current = (await item(maus.id)).orderedAt as string
    const undone = await ok(
      order(luca, { itemIds: [maus.id], ordered: false, ifOrderedAt: current }),
    )
    expect(undone.changedItemIds).toEqual([maus.id])
    expect((await item(maus.id)).state).toBe('OPEN')
  })

  it('Fehler: doppelt, unbekannt, fremd, Ort ohne «bestellt», VIEWER', async () => {
    const maus = (await createItem(luca, { name: 'Maus' })).item
    expect((await order(luca, { itemIds: [maus.id, maus.id], ordered: true })).status).toBe(400)
    expect((await order(luca, { itemIds: [], ordered: true })).status).toBe(400)
    expect((await order(luca, { itemIds: ['kaputt'], ordered: true })).status).toBe(404)
    expect(
      (await order(luca, { itemIds: ['00000000-0000-4000-8000-000000000000'], ordered: true }))
        .status,
    ).toBe(404)
    const shop = await createShop(luca, 'Coop')
    expect((await order(luca, { itemIds: [maus.id], ordered: false, shopId: shop })).status).toBe(
      400,
    )
    // Leerer Ort: Vertragsfehler statt Datenbankfehler.
    expect((await order(luca, { itemIds: [maus.id], ordered: true, shopId: '' })).status).toBe(400)
    expect((await order(luca, { itemIds: [maus.id], ordered: false, shopId: '' })).status).toBe(400)
    expect(
      (
        await order(luca, {
          itemIds: [maus.id],
          ordered: true,
          ifOrderedAt: new Date().toISOString(),
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await order(luca, {
          itemIds: [maus.id],
          ordered: true,
          shopId: '00000000-0000-4000-8000-000000000000',
        })
      ).status,
    ).toBe(404)

    const partner = await inviteUser(harness, luca)
    expect((await order(partner, { itemIds: [maus.id], ordered: true })).status).toBe(404)
    expect((await item(maus.id)).state).toBe('OPEN')

    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`,
      [luca.userId],
    )
    expect((await order(luca, { itemIds: [maus.id], ordered: true })).status).toBe(403)
  })
})

describe('Migration OrderedItems', () => {
  it('down entfernt die Spalten, up legt sie mit CHECK und Fremdschlüssel wieder an', async () => {
    const migration = new OrderedItems1788690000000()
    const runner = harness.dataSource.createQueryRunner()
    await runner.connect()
    try {
      await migration.down(runner)
      const gone = await runner.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = 'procurement_items' AND column_name LIKE 'ordered%'`,
      )
      expect(gone).toEqual([])
      await migration.up(runner)
      const columns = await runner.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = 'procurement_items' AND column_name LIKE 'ordered%'
          ORDER BY column_name`,
      )
      expect(columns.map((c: { column_name: string }) => c.column_name)).toEqual([
        'ordered_at',
        'ordered_shop_id',
      ])
      const constraints = await runner.query(
        `SELECT conname FROM pg_constraint
          WHERE conrelid = 'procurement_items'::regclass AND conname LIKE '%ordered%'
          ORDER BY conname`,
      )
      expect(constraints.map((c: { conname: string }) => c.conname)).toEqual([
        'ck_procurement_items_ordered',
        'fk_procurement_items_ordered_shop_id_workspace_id',
      ])
    } finally {
      await runner.release()
    }

    // Der CHECK greift: ein Ort ohne «seit» geht nicht.
    const maus = (await createItem(luca, { name: 'Maus' })).item
    const shop = await createShop(luca, 'Coop')
    await expect(
      harness.dataSource.query(`UPDATE procurement_items SET ordered_shop_id = $2 WHERE id = $1`, [
        maus.id,
        shop,
      ]),
    ).rejects.toThrow(/ck_procurement_items_ordered/)
  })
})
