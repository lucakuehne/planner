import { endOfLocalDayExclusive, localDateOf, slotStart, startOfLocalDay } from '@planner/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFirstUser, createItem, createShop, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Besorgen: Läden, Einkaufsliste, Abhaken, Gangreihenfolge, Einkauf
 * einplanen und der Papierkorb für Artikel und Läden.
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

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Der nächste Donnerstag nach heute (mindestens morgen). */
function nextThursday(): string {
  let day = addDays(localDateOf(new Date()), 1)
  while (new Date(`${day}T00:00:00Z`).getUTCDay() !== 4) day = addDays(day, 1)
  return day
}

async function activity(entityId: string): Promise<string[]> {
  const rows = await harness.dataSource.query<Array<{ action: string }>>(
    `SELECT action FROM activity_log WHERE entity_id = $1 ORDER BY created_at, id`,
    [entityId],
  )
  return rows.map((row) => row.action)
}

describe('Läden', () => {
  it('legt an, benennt um, lehnt doppelte Namen ab', async () => {
    const coop = await createShop(luca, 'Coop')
    const dup = await luca.client.post('/procurement/shops', { name: 'coop' })
    expect(dup.status).toBe(409)
    expect(dup.body.code).toBe('SHOP_NAME_TAKEN')

    const migros = await createShop(luca, 'Migros', { kind: 'STORE', defaultMinutes: 30 })
    const rename = await luca.client.patch(`/procurement/shops/${migros}`, { name: 'COOP' })
    expect(rename.status).toBe(409)
    expect(rename.body.code).toBe('SHOP_NAME_TAKEN')

    const ok = await luca.client.patch(`/procurement/shops/${coop}`, { name: 'Coop City' })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ name: 'Coop City', kind: 'STORE', openItemCount: 0 })

    const list = await luca.client.get('/procurement/shops')
    expect(list.body.map((s: { name: string }) => s.name)).toEqual(['Coop City', 'Migros'])
    expect(await activity(coop)).toEqual(['created', 'updated'])
  })

  it('löschen: Artikel rücken auf den nächsten Laden', async () => {
    const coop = await createShop(luca, 'Coop')
    const migros = await createShop(luca, 'Migros')
    const { item } = await createItem(luca, {
      name: 'Milch',
      shops: [{ shopId: coop, priceRappen: 165 }, { shopId: migros }],
    })
    expect(item.mainShopId).toBe(coop)
    expect((await luca.client.get('/procurement/shops')).body[0].openItemCount).toBe(1)

    expect((await luca.client.delete(`/procurement/shops/${coop}`)).status).toBe(204)
    const after = await luca.client.get(`/procurement/items/${item.id}`)
    expect(after.body.mainShopId).toBe(migros)
    expect(after.body.shops).toEqual([expect.objectContaining({ shopId: migros, position: 0 })])
    expect((await luca.client.get('/procurement/shops')).body).toHaveLength(1)
    expect((await luca.client.get(`/procurement/shops/${coop}/mode`)).status).toBe(404)
    // Name wieder frei
    await createShop(luca, 'Coop')
  })
})

describe('Artikel', () => {
  it('legt mit Läden, Preis, Link und Datum an', async () => {
    const digitec = await createShop(luca, 'Digitec', { kind: 'ONLINE' })
    const result = await createItem(luca, {
      name: '  Monitor ',
      quantity: '2',
      neededBy: '2026-12-12',
      shops: [{ shopId: digitec, priceRappen: 29900, url: 'https://digitec.ch/x' }],
    })
    expect(result.relisted).toBe(false)
    expect(result.item).toMatchObject({
      name: 'Monitor',
      quantity: '2',
      neededBy: '2026-12-12',
      state: 'OPEN',
      acquiredAt: null,
      mainShopId: digitec,
      shipments: [],
    })
    expect(result.item.shops[0]).toMatchObject({
      shopName: 'Digitec',
      shopKind: 'ONLINE',
      priceRappen: 29900,
      url: 'https://digitec.ch/x',
      walkRank: null,
    })
  })

  it('unbekannter oder doppelter Laden', async () => {
    const coop = await createShop(luca, 'Coop')
    const missing = await luca.client.post('/procurement/items', {
      name: 'Brot',
      shops: [{ shopId: '00000000-0000-4000-8000-000000000000' }],
    })
    expect(missing.status).toBe(404)
    const dup = await luca.client.post('/procurement/items', {
      name: 'Brot',
      shops: [{ shopId: coop }, { shopId: coop }],
    })
    expect(dup.status).toBe(400)
  })

  it('setzt einen besorgten Artikel gleichen Namens wieder auf die Liste, samt Läden', async () => {
    const coop = await createShop(luca, 'Coop')
    const { item } = await createItem(luca, {
      name: 'Milch',
      quantity: '2l',
      shops: [{ shopId: coop, priceRappen: 165 }],
    })
    await luca.client.post(`/procurement/items/${item.id}/acquire`, {
      acquired: true,
      shopId: coop,
      tickPosition: 4,
    })

    const again = await createItem(luca, { name: 'milch' })
    expect(again.relisted).toBe(true)
    expect(again.item.id).toBe(item.id)
    expect(again.item).toMatchObject({ state: 'OPEN', acquiredAt: null, quantity: '2l' })
    expect(again.item.shops).toEqual([
      expect.objectContaining({ shopId: coop, priceRappen: 165, walkRank: 4 }),
    ])
    expect(Date.parse(again.item.listedAt)).toBeGreaterThan(Date.parse(item.listedAt))

    // Mit [] ebenso
    await luca.client.post(`/procurement/items/${item.id}/acquire`, { acquired: true })
    const third = await createItem(luca, { name: 'Milch', shops: [], quantity: '1l' })
    expect(third.relisted).toBe(true)
    expect(third.item.quantity).toBe('1l')
    expect(third.item.shops).toHaveLength(1)

    // Offener Artikel gleichen Namens: neue Zeile
    const fourth = await createItem(luca, { name: 'Milch' })
    expect(fourth.relisted).toBe(false)
    expect(fourth.item.id).not.toBe(item.id)
  })

  it('acquire ist idempotent, untick, relist', async () => {
    const { item } = await createItem(luca, { name: 'Brot' })
    const first = await luca.client.post(`/procurement/items/${item.id}/acquire`, {
      acquired: true,
    })
    expect(first.status).toBe(200)
    expect(first.body.state).toBe('ACQUIRED')
    await luca.client.post(`/procurement/items/${item.id}/acquire`, { acquired: true })
    expect(await activity(item.id)).toEqual(['created', 'acquired'])

    const untick = await luca.client.post(`/procurement/items/${item.id}/acquire`, {
      acquired: false,
    })
    expect(untick.body).toMatchObject({ state: 'OPEN', acquiredAt: null, listedAt: item.listedAt })

    await luca.client.post(`/procurement/items/${item.id}/acquire`, { acquired: true })
    const relisted = await luca.client.post(`/procurement/items/${item.id}/relist`)
    expect(relisted.status).toBe(200)
    expect(relisted.body.state).toBe('OPEN')
    await luca.client.post(`/procurement/items/${item.id}/relist`)
    expect(await activity(item.id)).toEqual([
      'created',
      'acquired',
      'unacquired',
      'acquired',
      'relisted',
    ])
  })

  it('tickedAt: jung zählt, älter als 7 Tage gilt jetzt', async () => {
    const { item: a } = await createItem(luca, { name: 'A' })
    const { item: b } = await createItem(luca, { name: 'B' })
    const twoHoursAgo = new Date(Date.now() - 2 * 3600_000).toISOString()
    const tenDaysAgo = new Date(Date.now() - 10 * 86400_000).toISOString()
    const ra = await luca.client.post(`/procurement/items/${a.id}/acquire`, {
      acquired: true,
      tickedAt: twoHoursAgo,
    })
    expect(ra.body.acquiredAt).toBe(twoHoursAgo)
    const rb = await luca.client.post(`/procurement/items/${b.id}/acquire`, {
      acquired: true,
      tickedAt: tenDaysAgo,
    })
    expect(Date.now() - Date.parse(rb.body.acquiredAt)).toBeLessThan(60_000)
  })

  it('lernt die Gangreihenfolge im Ladenmodus', async () => {
    const coop = await createShop(luca, 'Coop')
    const ids: Record<string, string> = {}
    for (const name of ['Apfel', 'Brot', 'Chips']) {
      ids[name] = (await createItem(luca, { name, shops: [{ shopId: coop }] })).item.id
    }
    const mode0 = await luca.client.get(`/procurement/shops/${coop}/mode`)
    expect(mode0.status).toBe(200)
    expect(mode0.body.items.map((i: { name: string }) => i.name)).toEqual([
      'Apfel',
      'Brot',
      'Chips',
    ])
    expect(mode0.body).toMatchObject({ pickups: [], dropoffs: [], task: null })
    expect(mode0.body.shop.openItemCount).toBe(3)

    // Durchgang 1: Chips, Apfel, Brot
    const tick = async (name: string, position: number) =>
      luca.client.post(`/procurement/items/${ids[name]}/acquire`, {
        acquired: true,
        shopId: coop,
        tickPosition: position,
      })
    await tick('Chips', 0)
    await tick('Apfel', 1)
    await tick('Brot', 2)
    for (const name of ['Apfel', 'Brot', 'Chips']) {
      await luca.client.post(`/procurement/items/${ids[name]}/relist`)
    }
    const mode1 = await luca.client.get(`/procurement/shops/${coop}/mode`)
    expect(mode1.body.items.map((i: { name: string }) => i.name)).toEqual([
      'Chips',
      'Apfel',
      'Brot',
    ])

    // Durchgang 2: Brot zuerst → Mittelwert aus 2 und 0
    await tick('Brot', 0)
    const brot = await luca.client.get(`/procurement/items/${ids.Brot}`)
    expect(brot.body.shops[0].walkRank).toBe(1)

    // Ohne Laden: nichts gelernt
    await luca.client.post(`/procurement/items/${ids.Chips}/acquire`, {
      acquired: true,
      tickPosition: 9,
    })
    const chips = await luca.client.get(`/procurement/items/${ids.Chips}`)
    expect(chips.body.shops[0].walkRank).toBe(0)
  })

  it('PATCH ersetzt die Läden und behält walk_rank', async () => {
    const coop = await createShop(luca, 'Coop')
    const migros = await createShop(luca, 'Migros')
    const { item } = await createItem(luca, { name: 'Käse', shops: [{ shopId: coop }] })
    await luca.client.post(`/procurement/items/${item.id}/acquire`, {
      acquired: true,
      shopId: coop,
      tickPosition: 3,
    })
    await luca.client.post(`/procurement/items/${item.id}/relist`)
    const patched = await luca.client.patch(`/procurement/items/${item.id}`, {
      note: 'Gruyère',
      shops: [{ shopId: migros }, { shopId: coop, priceRappen: 500 }],
    })
    expect(patched.status).toBe(200)
    expect(patched.body.note).toBe('Gruyère')
    expect(patched.body.shops).toEqual([
      expect.objectContaining({ shopId: migros, position: 0, walkRank: null }),
      expect.objectContaining({ shopId: coop, position: 1, walkRank: 3, priceRappen: 500 }),
    ])
    const cleared = await luca.client.patch(`/procurement/items/${item.id}`, { shops: [] })
    expect(cleared.body.shops).toEqual([])
    expect(cleared.body.mainShopId).toBeNull()
  })

  it('suggest, query und Filter', async () => {
    const coop = await createShop(luca, 'Coop')
    const { item: milch } = await createItem(luca, { name: 'Milch', shops: [{ shopId: coop }] })
    await createItem(luca, { name: 'Mandelmilch' })
    await createItem(luca, { name: 'Brot', note: 'Vollkorn' })
    await luca.client.post(`/procurement/items/${milch.id}/acquire`, { acquired: true })

    const suggest = await luca.client.get('/procurement/items/suggest?q=milch')
    expect(suggest.status).toBe(200)
    expect(suggest.body.map((s: { name: string }) => s.name)).toEqual(['Milch', 'Mandelmilch'])
    expect(suggest.body[0]).toMatchObject({ state: 'ACQUIRED', shopIds: [coop] })
    expect((await luca.client.get('/procurement/items/suggest?q=')).status).toBe(400)
    expect((await luca.client.get('/procurement/items/suggest?q=%25')).body).toEqual([])

    const byQuery = await luca.client.get(
      `/procurement/items?filter=${encodeURIComponent(JSON.stringify({ query: 'vollkorn' }))}`,
    )
    expect(byQuery.body.items.map((i: { name: string }) => i.name)).toEqual(['Brot'])
    const byPrefix = await luca.client.get(
      `/procurement/items?filter=${encodeURIComponent(JSON.stringify({ query: 'Man' }))}`,
    )
    expect(byPrefix.body.items.map((i: { name: string }) => i.name)).toEqual(['Mandelmilch'])
    const byShop = await luca.client.get(
      `/procurement/items?filter=${encodeURIComponent(JSON.stringify({ shopId: coop }))}`,
    )
    expect(byShop.body.items.map((i: { name: string }) => i.name)).toEqual(['Milch'])
    const byState = await luca.client.get(
      `/procurement/items?filter=${encodeURIComponent(JSON.stringify({ states: ['OPEN'] }))}`,
    )
    expect(byState.body.items).toHaveLength(2)
    expect(byState.body.acquiredTotal).toBe(1)
  })

  it('Liste: höchstens 50 Besorgte als Vorgabe, acquiredTotal stimmt', async () => {
    await harness.dataSource.query(
      `INSERT INTO procurement_items (workspace_id, name, acquired_at)
       SELECT $1, 'Ding ' || g, now() - g * interval '1 minute' FROM generate_series(1, 55) g`,
      [luca.workspaceId],
    )
    await createItem(luca, { name: 'Offen' })
    const list = await luca.client.get('/procurement/items')
    expect(list.body.acquiredTotal).toBe(55)
    expect(list.body.items).toHaveLength(51)
    expect(list.body.items[0].name).toBe('Offen')
    expect(list.body.items[1].name).toBe('Ding 1')
    const more = await luca.client.get(
      `/procurement/items?filter=${encodeURIComponent(JSON.stringify({ acquiredLimit: 100 }))}`,
    )
    expect(more.body.items).toHaveLength(56)
  })

  it('Papierkorb: DELETE versteckt den Artikel', async () => {
    const { item } = await createItem(luca, { name: 'Weg' })
    expect((await luca.client.delete(`/procurement/items/${item.id}`)).status).toBe(204)
    expect((await luca.client.get(`/procurement/items/${item.id}`)).status).toBe(404)
    expect((await luca.client.get('/procurement/items')).body.items).toEqual([])
  })
})

describe('Papierkorb: Artikel und Läden', () => {
  it('listet beide, stellt wieder her und schreibt «restored» in den Verlauf', async () => {
    const coop = await createShop(luca, 'Coop')
    const { item } = await createItem(luca, {
      name: 'Milch',
      shops: [{ shopId: coop, priceRappen: 165 }],
    })
    expect((await luca.client.delete(`/procurement/items/${item.id}`)).status).toBe(204)
    expect((await luca.client.delete(`/procurement/shops/${coop}`)).status).toBe(204)

    const trash = await luca.client.get('/trash')
    expect(trash.status).toBe(200)
    expect(
      (trash.body as Array<{ entityType: string; title: string; color: string | null }>)
        .map((entry) => [entry.entityType, entry.title, entry.color])
        .sort(),
    ).toEqual([
      ['PROCUREMENT_ITEM', 'Milch', null],
      ['SHOP', 'Coop', null],
    ])

    expect((await luca.client.post(`/trash/items/${item.id}/restore`)).status).toBe(201)
    expect((await luca.client.post(`/trash/shops/${coop}/restore`)).status).toBe(201)
    // Der Laden kommt mit seiner Verknüpfung samt Preis zurück.
    const back = await luca.client.get(`/procurement/items/${item.id}`)
    expect(back.status).toBe(200)
    expect(back.body.shops).toEqual([
      expect.objectContaining({ shopId: coop, priceRappen: 165, position: 0 }),
    ])
    expect(await activity(item.id)).toEqual(['created', 'deleted', 'restored'])
    expect(await activity(coop)).toEqual(['created', 'deleted', 'restored'])
    expect((await luca.client.get('/trash')).body).toEqual([])
  })

  it('Laden mit inzwischen belegtem Namen → 409 SHOP_NAME_TAKEN', async () => {
    const alt = await createShop(luca, 'Coop')
    await luca.client.delete(`/procurement/shops/${alt}`)
    await createShop(luca, 'coop')
    const response = await luca.client.post(`/trash/shops/${alt}/restore`)
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('SHOP_NAME_TAKEN')
  })

  it('endgültig löschen entfernt die Verknüpfungen, nicht den Artikel', async () => {
    const coop = await createShop(luca, 'Coop')
    const migros = await createShop(luca, 'Migros')
    const { item } = await createItem(luca, {
      name: 'Käse',
      shops: [{ shopId: coop }, { shopId: migros }],
    })
    const taskId = (await luca.client.post('/tasks', { title: 'Einkauf', shopId: coop })).body.id

    await luca.client.delete(`/procurement/shops/${coop}`)
    expect((await luca.client.delete(`/trash/shops/${coop}`)).status).toBe(204)
    const links = await harness.dataSource.query<Array<{ shop_id: string }>>(
      `SELECT shop_id FROM procurement_item_shops WHERE item_id = $1`,
      [item.id],
    )
    expect(links.map((row) => row.shop_id)).toEqual([migros])
    // Die Aufgabe bleibt, verliert nur den Laden.
    const task = await luca.client.get(`/tasks/${taskId}`)
    expect(task.status).toBe(200)
    expect(task.body).toMatchObject({ shopId: null, shopName: null })

    await luca.client.delete(`/procurement/items/${item.id}`)
    expect((await luca.client.delete(`/trash/items/${item.id}`)).status).toBe(204)
    expect(
      await harness.dataSource.query(`SELECT 1 FROM procurement_item_shops WHERE item_id = $1`, [
        item.id,
      ]),
    ).toHaveLength(0)
    expect((await luca.client.post(`/trash/items/${item.id}/restore`)).status).toBe(404)
  })
})

describe('Einkauf einplanen', () => {
  it('einmalig mit Uhrzeit: Zeitblock, Laden, Deadline am selben Tag', async () => {
    const coop = await createShop(luca, 'Coop', { defaultMinutes: 45 })
    const day = nextThursday()
    const response = await luca.client.post(`/procurement/shops/${coop}/plan`, {
      date: day,
      startTime: '17:30',
    })
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    expect(response.body).toMatchObject({
      title: 'Einkauf Coop',
      shopId: coop,
      estimatedDurationMinutes: 45,
      earliestStartAt: startOfLocalDay(day).toISOString(),
      latestEndAt: endOfLocalDayExclusive(day).toISOString(),
    })
    const blocks = await harness.dataSource.query<Array<{ starts_at: Date; ends_at: Date }>>(
      `SELECT starts_at, ends_at FROM time_blocks WHERE task_id = $1`,
      [response.body.id],
    )
    expect(blocks).toHaveLength(1)
    expect(blocks[0]!.starts_at.toISOString()).toBe(slotStart(day, '17:30').toISOString())
    expect(blocks[0]!.ends_at.getTime() - blocks[0]!.starts_at.getTime()).toBe(45 * 60_000)

    const mode = await luca.client.get(`/procurement/shops/${coop}/mode`)
    // Der Gang liegt in der Zukunft: noch nicht «der Gang, den man gerade macht»
    expect(mode.body.task).toBeNull()
  })

  it('ohne Uhrzeit kein Zeitblock; heute geplant erscheint im Ladenmodus', async () => {
    const coop = await createShop(luca, 'Coop')
    const today = localDateOf(new Date())
    const response = await luca.client.post(`/procurement/shops/${coop}/plan`, {
      date: today,
      title: 'Wocheneinkauf',
    })
    expect(response.status).toBe(201)
    expect(response.body).toMatchObject({ title: 'Wocheneinkauf', estimatedDurationMinutes: 60 })
    const blocks = await harness.dataSource.query(`SELECT 1 FROM time_blocks WHERE task_id = $1`, [
      response.body.id,
    ])
    expect(blocks).toHaveLength(0)
    // Ohne Zeitblock: steht in «Zu planen» (die Oberfläche filtert auf 0 Minuten).
    expect(response.body.plannedMinutes).toBe(0)
    const mode = await luca.client.get(`/procurement/shops/${coop}/mode`)
    expect(mode.body.task).toMatchObject({ id: response.body.id, statusCategory: 'OPEN' })
  })

  describe('ein Einkaufsschritt ohne Datum', () => {
    async function flow(shopId: string): Promise<{ parent: string; step: string }> {
      const parent = await luca.client.post('/tasks', { title: 'Kabel verlegen' })
      const step = await luca.client.post('/tasks', {
        title: 'Einkauf Baumarkt',
        parentTaskId: parent.body.id,
        shopId,
      })
      expect(step.status, JSON.stringify(step.body)).toBe(201)
      return { parent: parent.body.id, step: step.body.id }
    }
    const openTrips = (shopId: string) =>
      harness.dataSource.query<Array<{ id: string }>>(
        `SELECT id FROM tasks WHERE shop_id = $1 AND deleted_at IS NULL AND completed_at IS NULL`,
        [shopId],
      )

    it('bekommt mit stepId Tag, Uhrzeit und Dauer, ohne zweiten Gang', async () => {
      const shop = await createShop(luca, 'Baumarkt')
      const { parent, step } = await flow(shop)
      const day = nextThursday()
      const response = await luca.client.post(`/procurement/shops/${shop}/plan`, {
        date: day,
        startTime: '17:30',
        durationMinutes: 40,
        stepId: step,
      })
      expect(response.status, JSON.stringify(response.body)).toBe(201)
      expect(response.body).toMatchObject({
        id: step,
        parentTaskId: parent,
        title: 'Einkauf Baumarkt',
        shopId: shop,
        earliestStartAt: startOfLocalDay(day).toISOString(),
        latestEndAt: endOfLocalDayExclusive(day).toISOString(),
        estimatedDurationMinutes: 40,
        plannedMinutes: 40,
      })
      expect(await openTrips(shop)).toEqual([{ id: step }])
      expect(await activity(step)).toEqual(['created', 'updated'])
    })

    it('ohne stepId entsteht wie bisher ein eigener Gang', async () => {
      const shop = await createShop(luca, 'Baumarkt')
      const { step } = await flow(shop)
      const response = await luca.client.post(`/procurement/shops/${shop}/plan`, {
        date: nextThursday(),
      })
      expect(response.body).toMatchObject({ parentTaskId: null, title: 'Einkauf Baumarkt' })
      expect(await openTrips(shop)).toHaveLength(2)
      const untouched = await luca.client.get(`/tasks/${step}`)
      expect(untouched.body).toMatchObject({ earliestStartAt: null, latestEndAt: null })
    })

    it('409, wenn er schon geplant, erledigt oder an einem anderen Ort ist', async () => {
      const shop = await createShop(luca, 'Baumarkt')
      const other = await createShop(luca, 'Coop')
      const body = { date: nextThursday() }
      const plan = (shopId: string, stepId: string) =>
        luca.client.post(`/procurement/shops/${shopId}/plan`, { ...body, stepId })

      const { parent, step } = await flow(shop)
      const wrongShop = await plan(other, step)
      expect(wrongShop.status).toBe(409)
      expect(wrongShop.body.code).toBe('STEP_NOT_PLANNABLE')
      // Die Aufgabe selbst ist kein Schritt.
      expect((await plan(shop, parent)).status).toBe(409)

      expect((await plan(shop, step)).status).toBe(201)
      const twice = await plan(shop, step)
      expect(twice.status).toBe(409)
      expect(twice.body.code).toBe('STEP_NOT_PLANNABLE')

      const done = await flow(shop)
      await luca.client.post(`/tasks/${done.step}/complete`, {})
      expect((await plan(shop, done.step)).status).toBe(409)
      expect(await openTrips(shop)).toEqual([{ id: step }])
    })

    it('ein Schritt lässt sich nicht wiederholen: 400', async () => {
      const shop = await createShop(luca, 'Baumarkt')
      const { step } = await flow(shop)
      const response = await luca.client.post(`/procurement/shops/${shop}/plan`, {
        date: nextThursday(),
        stepId: step,
        repeat: { weekdays: [4], intervalWeeks: 1 },
      })
      expect(response.status).toBe(400)
      expect(response.body.code).toBe('STEP_CANNOT_REPEAT')
    })
  })

  it('wiederholt: falscher Wochentag → 400', async () => {
    const coop = await createShop(luca, 'Coop')
    const response = await luca.client.post(`/procurement/shops/${coop}/plan`, {
      date: addDays(nextThursday(), 1),
      repeat: { weekdays: [4], intervalWeeks: 1 },
    })
    expect(response.status).toBe(400)
    expect(response.body.code).toBe('WEEKDAY_MISMATCH')
  })

  it('wiederholt: Abhaken rastet auf den nächsten Do ein, Wieder-Öffnen räumt auf', async () => {
    const coop = await createShop(luca, 'Coop')
    const day = nextThursday()
    const planned = await luca.client.post(`/procurement/shops/${coop}/plan`, {
      date: day,
      startTime: '17:30',
      repeat: { weekdays: [4], intervalWeeks: 1 },
    })
    expect(planned.status, JSON.stringify(planned.body)).toBe(201)
    const series = await harness.dataSource.query<Array<{ prototype: any; series_id: string }>>(
      `SELECT rs.prototype, t.series_id FROM tasks t
         JOIN recurrence_series rs ON rs.id = t.series_id WHERE t.id = $1`,
      [planned.body.id],
    )
    expect(series[0]!.prototype).toMatchObject({
      shopId: coop,
      planSlot: { weekdays: [4], startTime: '17:30', durationMinutes: 60 },
      dueOffsetDays: 0,
    })

    // Zu früh abgehakt (heute < Do): der Nachfolger kommt am Do danach
    const done = await luca.client.post(`/tasks/${planned.body.id}/complete`, {})
    expect(done.status, JSON.stringify(done.body)).toBeLessThan(300)
    const next = addDays(day, 7)
    const successors = await harness.dataSource.query<
      Array<{ id: string; shop_id: string; earliest_start_at: Date; latest_end_at: Date }>
    >(
      `SELECT id, shop_id, earliest_start_at, latest_end_at FROM tasks
        WHERE series_id = $1 AND completed_at IS NULL AND deleted_at IS NULL`,
      [series[0]!.series_id],
    )
    expect(successors).toHaveLength(1)
    const successor = successors[0]!
    expect(successor.shop_id).toBe(coop)
    expect(successor.earliest_start_at.toISOString()).toBe(startOfLocalDay(next).toISOString())
    expect(successor.latest_end_at.toISOString()).toBe(endOfLocalDayExclusive(next).toISOString())
    const blocks = await harness.dataSource.query<Array<{ starts_at: Date }>>(
      `SELECT starts_at FROM time_blocks WHERE task_id = $1`,
      [successor.id],
    )
    expect(blocks.map((b) => b.starts_at.toISOString())).toEqual([
      slotStart(next, '17:30').toISOString(),
    ])
    const dto = await luca.client.get(`/tasks/${successor.id}`)
    expect(dto.body).toMatchObject({ recurrenceText: 'jeden Do, 17:30', shopName: 'Coop' })

    // Wieder öffnen: kein SUCCESSOR_IN_USE, Nachfolger samt Block weg
    const reopened = await luca.client.post(`/tasks/${planned.body.id}/reopen`)
    expect(reopened.status, JSON.stringify(reopened.body)).toBeLessThan(300)
    expect((await luca.client.get(`/tasks/${successor.id}`)).status).toBe(404)
    const left = await harness.dataSource.query(`SELECT 1 FROM time_blocks WHERE task_id = $1`, [
      successor.id,
    ])
    expect(left).toHaveLength(0)
  })

  it('Laden einer Serien-Aufgabe ändern: der Nachfolger geht zum neuen Laden', async () => {
    const coop = await createShop(luca, 'Coop')
    const migros = await createShop(luca, 'Migros')
    const planned = await luca.client.post(`/procurement/shops/${coop}/plan`, {
      date: nextThursday(),
      repeat: { weekdays: [4], intervalWeeks: 2 },
    })
    expect((await luca.client.patch(`/tasks/${planned.body.id}`, { shopId: migros })).status).toBe(
      200,
    )
    await luca.client.post(`/tasks/${planned.body.id}/complete`, {})
    const rows = await harness.dataSource.query<Array<{ shop_id: string; earliest: Date }>>(
      `SELECT shop_id, earliest_start_at AS earliest FROM tasks
        WHERE workspace_id = $1 AND completed_at IS NULL AND deleted_at IS NULL`,
      [luca.workspaceId],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]!.shop_id).toBe(migros)
    expect(rows[0]!.earliest.toISOString()).toBe(
      startOfLocalDay(addDays(nextThursday(), 14)).toISOString(),
    )
  })

  it('endgültig gelöschter Laden bricht das Abhaken nicht', async () => {
    const coop = await createShop(luca, 'Coop')
    const planned = await luca.client.post(`/procurement/shops/${coop}/plan`, {
      date: nextThursday(),
      repeat: { weekdays: [4], intervalWeeks: 1 },
    })
    await harness.dataSource.query(`DELETE FROM shops WHERE id = $1`, [coop])
    const done = await luca.client.post(`/tasks/${planned.body.id}/complete`, {})
    expect(done.status, JSON.stringify(done.body)).toBeLessThan(300)
    const rows = await harness.dataSource.query<Array<{ shop_id: string | null }>>(
      `SELECT shop_id FROM tasks WHERE workspace_id = $1 AND completed_at IS NULL`,
      [luca.workspaceId],
    )
    expect(rows).toEqual([{ shop_id: null }])
  })

  it('verschobener System-Block zählt als Arbeit am Nachfolger', async () => {
    const coop = await createShop(luca, 'Coop')
    const day = nextThursday()
    const planned = await luca.client.post(`/procurement/shops/${coop}/plan`, {
      date: day,
      startTime: '09:00',
      repeat: { weekdays: [4], intervalWeeks: 1 },
    })
    await luca.client.post(`/tasks/${planned.body.id}/complete`, {})
    await harness.dataSource.query(
      `UPDATE time_blocks SET updated_at = now() + interval '1 minute'
        WHERE task_id IN (SELECT id FROM tasks WHERE completed_at IS NULL)`,
    )
    const reopened = await luca.client.post(`/tasks/${planned.body.id}/reopen`)
    expect(reopened.status).toBe(409)
    expect(reopened.body.code).toBe('SUCCESSOR_IN_USE')
  })
})

describe('Rechte', () => {
  it('VIEWER 403 auf jedem Schreibweg, fremder Mandant 404', async () => {
    const coop = await createShop(luca, 'Coop')
    const { item } = await createItem(luca, { name: 'Milch', shops: [{ shopId: coop }] })

    const partner = await inviteUser(harness, luca)
    // Fremd: der Partner hat seinen eigenen Mandanten
    expect((await partner.client.get(`/procurement/items/${item.id}`)).status).toBe(404)
    expect((await partner.client.get(`/procurement/shops/${coop}/mode`)).status).toBe(404)
    expect((await partner.client.patch(`/procurement/shops/${coop}`, { name: 'X' })).status).toBe(
      404,
    )
    expect(
      (await partner.client.post(`/procurement/items/${item.id}/acquire`, { acquired: true }))
        .status,
    ).toBe(404)
    expect((await partner.client.post(`/procurement/items/${item.id}/relist`)).status).toBe(404)
    expect((await partner.client.delete(`/procurement/items/${item.id}`)).status).toBe(404)
    expect((await partner.client.delete(`/procurement/shops/${coop}`)).status).toBe(404)
    expect(
      (await partner.client.post(`/procurement/shops/${coop}/plan`, { date: '2026-12-10' })).status,
    ).toBe(404)
    // Laden eines fremden Mandanten am eigenen Artikel
    expect(
      (await partner.client.post('/procurement/items', { name: 'A', shops: [{ shopId: coop }] }))
        .status,
    ).toBe(404)
    expect((await partner.client.get('/procurement/items')).body.items).toEqual([])
    expect((await partner.client.get('/procurement/shops')).body).toEqual([])

    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`,
      [luca.userId],
    )
    expect((await luca.client.get('/procurement/items')).status).toBe(200)
    expect((await luca.client.get(`/procurement/shops/${coop}/mode`)).status).toBe(200)
    const writes = [
      luca.client.post('/procurement/shops', { name: 'Neu' }),
      luca.client.patch(`/procurement/shops/${coop}`, { name: 'X' }),
      luca.client.delete(`/procurement/shops/${coop}`),
      luca.client.post(`/procurement/shops/${coop}/plan`, { date: '2026-12-10' }),
      luca.client.post('/procurement/items', { name: 'Neu' }),
      luca.client.patch(`/procurement/items/${item.id}`, { note: 'x' }),
      luca.client.delete(`/procurement/items/${item.id}`),
      luca.client.post(`/procurement/items/${item.id}/acquire`, { acquired: true }),
      luca.client.post(`/procurement/items/${item.id}/relist`),
    ]
    for (const response of await Promise.all(writes)) expect(response.status).toBe(403)
  })
})
