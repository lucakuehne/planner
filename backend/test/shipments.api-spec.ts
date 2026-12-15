import {
  APP_TIMEZONE,
  endOfLocalDayExclusive,
  localDateOf,
  slotStart,
  startOfLocalDay,
  type PlainDate,
} from '@planner/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AutomationDispatcher } from '../src/automation/automation-dispatcher.service'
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
import { alleStroemeSchliessen, strom, type SseEvent } from './sse'

/**
 * Sendungen und ihre Folgen (Spezifikation 3.5): bestellt, aufteilen,
 * erledigt, Lieferfenster, Abholen/Abgeben einplanen, Rücksendung — und wie
 * Aufgaben und Termine darauf zurückwirken.
 */
let harness: ApiHarness
let dispatcher: AutomationDispatcher
let luca: TestUser

beforeAll(async () => {
  harness = await startApiHarness()
  dispatcher = harness.app.get(AutomationDispatcher)
}, 180_000)

afterAll(async () => {
  alleStroemeSchliessen()
  await harness?.stop()
})

beforeEach(async () => {
  alleStroemeSchliessen()
  await harness.reset()
  luca = await createFirstUser(harness)
})

const today = (): PlainDate => localDateOf(new Date(), APP_TIMEZONE)
function addDays(date: PlainDate, days: number): PlainDate {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

const shop = (user: TestUser, name: string) => createShop(user, name)

/** Ein Artikel auf der Liste — oder, mit `acquired`, schon besorgt. */
async function item(
  user: TestUser,
  name: string,
  acquired = false,
  shopIds: string[] = [],
): Promise<string> {
  const { item: created } = await createItem(user, {
    name,
    shops: shopIds.map((shopId) => ({ shopId })),
  })
  if (acquired) {
    const response = await user.client.post(`/procurement/items/${created.id}/acquire`, {
      acquired: true,
    })
    expect(response.status, JSON.stringify(response.body)).toBe(200)
  }
  return created.id as string
}

async function itemRow(id: string): Promise<{ acquired_at: Date | null; listed_at: Date }> {
  const rows = await harness.dataSource.query<Array<{ acquired_at: Date | null; listed_at: Date }>>(
    `SELECT acquired_at, listed_at FROM procurement_items WHERE id = $1`,
    [id],
  )
  return rows[0]!
}

async function taskRow(id: string): Promise<{
  latest_end_at: Date | null
  completed_at: Date | null
  deleted_at: Date | null
  estimated_duration_minutes: number | null
  shop_id: string | null
  title: string
}> {
  const rows = await harness.dataSource.query(
    `SELECT latest_end_at, completed_at, deleted_at, estimated_duration_minutes, shop_id, title
       FROM tasks WHERE id = $1`,
    [id],
  )
  return rows[0]
}

async function stateOf(shipmentId: string): Promise<string> {
  const response = await luca.client.get(`/procurement/shipments/${shipmentId}`)
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body.state
}

async function itemState(itemId: string): Promise<string> {
  const response = await luca.client.get(`/procurement/items/${itemId}`)
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body.state
}

/** Wie viele Automatisierungs-Signale ein Objekt ausgelöst hat. */
async function outboxCount(entityId: string): Promise<number> {
  const [row] = await harness.dataSource.query<Array<{ n: string }>>(
    `SELECT count(*) AS n FROM automation_outbox WHERE entity_id = $1`,
    [entityId],
  )
  return Number(row!.n)
}

async function itemStateIn(shipmentId: string, itemId: string): Promise<string | undefined> {
  const response = await luca.client.get(`/procurement/shipments/${shipmentId}`)
  return response.body.items.find((entry: { itemId: string }) => entry.itemId === itemId)?.state
}

describe('Folge 1: bestellt', () => {
  it('legt eine IN-Sendung an; Artikel unterwegs, Titel aus Laden und Artikeln', async () => {
    const digitec = await shop(luca, 'Digitec')
    const monitor = await item(luca, 'Monitor')
    const kabel = await item(luca, 'Kabel')
    // Künftig, damit der Fall nicht mit dem Kalender kippt (vorher fest 12.12.2026).
    const expectedOn = addDays(today(), 7)
    const result = await createShipment(luca, {
      direction: 'IN',
      shopId: digitec,
      expectedOn,
      items: [{ itemId: monitor }, { itemId: kabel, quantityNote: '2 Stk' }],
    })
    expect(result.shipment).toMatchObject({
      title: 'Digitec: Monitor +1',
      shopName: 'Digitec',
      expectedOn,
      date: expectedOn,
      state: 'EXPECTED',
      siblingCount: 0,
    })
    expect(result.shipment.items.map((entry: { state: string }) => entry.state)).toEqual([
      'ON_THE_WAY',
      'ON_THE_WAY',
    ])
    expect(result.undo).toEqual({ kind: 'DELETE_SHIPMENT', shipmentId: result.shipment.id })
    expect(result.changedItemIds.sort()).toEqual([monitor, kabel].sort())
  })

  it('409 ITEM_ACQUIRED für IN mit besorgtem Artikel; OUT/SEND darf es', async () => {
    const vase = await item(luca, 'Vase', true)
    const bad = await luca.client.post('/procurement/shipments', {
      direction: 'IN',
      items: [{ itemId: vase }],
    })
    expect(bad.status).toBe(409)
    expect(bad.body.code).toBe('ITEM_ACQUIRED')

    const gift = await createShipment(luca, {
      direction: 'OUT',
      outKind: 'SEND',
      items: [{ itemId: vase }],
    })
    expect(gift.shipment.state).toBe('TO_SEND')
    // Ein Geschenk geht weg, kommt aber nicht zurück: kein «zurück».
    expect(gift.shipment.items[0].state).toBe('ACQUIRED')
    expect(await itemState(vase)).toBe('ACQUIRED')
    await luca.client.post(`/procurement/shipments/${gift.shipment.id}/done`, { done: true })
    expect(await itemState(vase)).toBe('ACQUIRED')
  })

  it('unbekannter Artikel bzw. Laden → 404', async () => {
    const missing = await luca.client.post('/procurement/shipments', {
      direction: 'IN',
      items: [{ itemId: '00000000-0000-4000-8000-000000000000' }],
    })
    expect(missing.status).toBe(404)
    const noShop = await luca.client.post('/procurement/shipments', {
      direction: 'IN',
      shopId: '00000000-0000-4000-8000-000000000000',
    })
    expect(noShop.status).toBe(404)
  })
})

describe('Folge 2: aufteilen', () => {
  it('ohne Bestellnummer 400, mit → beide tragen sie; Artikel erst besorgt, wenn beide da sind', async () => {
    const stuhl = await item(luca, 'Stühle')
    const tisch = await item(luca, 'Tisch')
    const source = await createShipment(luca, {
      direction: 'IN',
      items: [{ itemId: stuhl, quantityNote: '4' }, { itemId: tisch }],
    })
    const id = source.shipment.id

    const noRef = await luca.client.post(`/procurement/shipments/${id}/split`, {
      moves: [{ itemId: tisch, mode: 'MOVE' }],
    })
    expect(noRef.status).toBe(400)
    expect(noRef.body.code).toBe('ORDER_REF_REQUIRED')

    const split = await luca.client.post(`/procurement/shipments/${id}/split`, {
      orderRef: 'A-1',
      moves: [
        { itemId: tisch, mode: 'MOVE' },
        { itemId: stuhl, mode: 'SHARE', quantityNote: '2', remainingQuantityNote: '2' },
      ],
    })
    expect(split.status, JSON.stringify(split.body)).toBe(201)
    expect(split.body.shipment.orderRef).toBe('A-1')
    expect(split.body.created.orderRef).toBe('A-1')
    expect(split.body.shipment.siblingCount).toBe(1)
    expect(split.body.created.siblingCount).toBe(1)
    expect(split.body.shipment.items.map((e: { itemId: string }) => e.itemId)).toEqual([stuhl])
    expect(split.body.created.items.map((e: { itemId: string }) => e.itemId).sort()).toEqual(
      [stuhl, tisch].sort(),
    )
    const createdId = split.body.created.id
    expect(split.body.undo).toEqual({
      kind: 'MERGE_SHIPMENT',
      shipmentId: createdId,
      intoShipmentId: id,
    })

    // Paket 1 da: Stühle noch unterwegs (Paket 2 offen).
    await luca.client.post(`/procurement/shipments/${id}/done`, { done: true })
    expect((await itemRow(stuhl)).acquired_at).toBeNull()
    // Paket 2 da: jetzt besorgt.
    const second = await luca.client.post(`/procurement/shipments/${createdId}/done`, {
      done: true,
    })
    expect(second.body.changedItemIds.sort()).toEqual([stuhl, tisch].sort())
    expect((await itemRow(stuhl)).acquired_at).not.toBeNull()
  })

  it('merge (Rückgängig) führt zusammen und legt die neue in den Papierkorb', async () => {
    const tisch = await item(luca, 'Tisch')
    const source = await createShipment(luca, {
      direction: 'IN',
      orderRef: 'B-2',
      items: [{ itemId: tisch }],
    })
    const split = await luca.client.post(`/procurement/shipments/${source.shipment.id}/split`, {
      moves: [{ itemId: tisch, mode: 'MOVE' }],
    })
    const merged = await luca.client.post(
      `/procurement/shipments/${split.body.undo.shipmentId}/merge`,
      { intoShipmentId: split.body.undo.intoShipmentId },
    )
    expect(merged.status, JSON.stringify(merged.body)).toBe(200)
    expect(merged.body.shipment.items.map((e: { itemId: string }) => e.itemId)).toEqual([tisch])
    expect((await luca.client.get(`/procurement/shipments/${split.body.created.id}`)).status).toBe(
      404,
    )
  })
})

describe('Abgleich beim Wegfall von Verknüpfungen', () => {
  async function twoPackages() {
    const sofa = await item(luca, 'Sofa')
    const a = await createShipment(luca, { direction: 'IN', items: [{ itemId: sofa }] })
    const b = await createShipment(luca, { direction: 'IN', items: [{ itemId: sofa }] })
    await luca.client.post(`/procurement/shipments/${a.shipment.id}/done`, { done: true })
    expect((await itemRow(sofa)).acquired_at).toBeNull()
    return { sofa, a: a.shipment.id as string, b: b.shipment.id as string }
  }

  it('Paket B löschen → Artikel besorgt', async () => {
    const { sofa, b } = await twoPackages()
    expect((await luca.client.delete(`/procurement/shipments/${b}`)).status).toBe(204)
    expect((await itemRow(sofa)).acquired_at).not.toBeNull()
  })

  it('Artikel per PATCH aus B entfernen → besorgt; besorgten Artikel hinzufügen → 409', async () => {
    const { sofa, b } = await twoPackages()
    const patched = await luca.client.patch(`/procurement/shipments/${b}`, { items: [] })
    expect(patched.status, JSON.stringify(patched.body)).toBe(200)
    expect((await itemRow(sofa)).acquired_at).not.toBeNull()

    const again = await luca.client.patch(`/procurement/shipments/${b}`, {
      items: [{ itemId: sofa }],
    })
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('ITEM_ACQUIRED')
  })

  it('richtungsfremde Felder → 409 WRONG_DIRECTION', async () => {
    const s = await createShipment(luca, { direction: 'IN' })
    const bad = await luca.client.patch(`/procurement/shipments/${s.shipment.id}`, {
      sendBy: '2026-12-20',
    })
    expect(bad.status).toBe(409)
    expect(bad.body.code).toBe('WRONG_DIRECTION')
  })
})

describe('Folge 3: erledigt', () => {
  it('ist idempotent; zurücknehmen nimmt «besorgt» zurück', async () => {
    const buch = await item(luca, 'Buch')
    const s = await createShipment(luca, { direction: 'IN', items: [{ itemId: buch }] })
    const id = s.shipment.id
    const first = await luca.client.post(`/procurement/shipments/${id}/done`, { done: true })
    expect(first.body.undo).toEqual({ kind: 'SET_SHIPMENT_DONE', shipmentId: id, done: false })
    expect(first.body.shipment).toMatchObject({ state: 'DONE', doneVia: 'MANUAL' })
    expect(first.body.changedItemIds).toEqual([buch])
    const second = await luca.client.post(`/procurement/shipments/${id}/done`, { done: true })
    expect(second.body.undo).toBeNull()

    const undone = await luca.client.post(`/procurement/shipments/${id}/done`, { done: false })
    expect(undone.body.undo).toEqual({ kind: 'SET_SHIPMENT_DONE', shipmentId: id, done: true })
    expect((await itemRow(buch)).acquired_at).toBeNull()
    expect(await itemStateIn(id, buch)).toBe('ON_THE_WAY')

    const activity = await harness.dataSource.query<Array<{ action: string }>>(
      `SELECT action FROM activity_log WHERE entity_id = $1 ORDER BY created_at`,
      [id],
    )
    expect(activity.map((row) => row.action)).toEqual(['created', 'done', 'undone'])
  })
})

describe('Folge 6: bereit und Abholen einplanen', () => {
  it('erzeugt einen Gang mit 15 min und Deadline aus der Abholfrist', async () => {
    const post = await shop(luca, 'Post Bahnhof')
    const s = await createShipment(luca, { direction: 'IN' })
    const id = s.shipment.id
    const until = addDays(today(), 5)
    const ready = await luca.client.post(`/procurement/shipments/${id}/ready`, {
      pickupShopId: post,
      pickupUntil: until,
    })
    expect(ready.status, JSON.stringify(ready.body)).toBe(200)
    expect(ready.body.taskCreated).toBe(true)
    expect(ready.body.undo).toEqual({ kind: 'UNREADY_SHIPMENT', shipmentId: id })
    expect(ready.body.shipment).toMatchObject({ state: 'READY', taskGenerated: true })

    const task = await taskRow(ready.body.taskId)
    expect(task.title).toBe('Paket abholen (Post Bahnhof)')
    expect(task.estimated_duration_minutes).toBe(15)
    expect(task.shop_id).toBe(post)
    expect(task.latest_end_at?.toISOString()).toBe(endOfLocalDayExclusive(until).toISOString())

    // Frist verschieben zieht die Deadline nach, ohne die Aufgabe zu «berühren».
    const later = addDays(today(), 8)
    const patched = await luca.client.patch(`/procurement/shipments/${id}`, { pickupUntil: later })
    expect(patched.status, JSON.stringify(patched.body)).toBe(200)
    expect((await taskRow(ready.body.taskId)).latest_end_at?.toISOString()).toBe(
      endOfLocalDayExclusive(later).toISOString(),
    )

    // Andere Deadline von Hand → 409 (Sperre aus B3).
    const locked = await luca.client.patch(`/tasks/${ready.body.taskId}`, {
      latestEndAt: startOfLocalDay(addDays(today(), 2)).toISOString(),
    })
    expect(locked.status).toBe(409)

    // Doch nicht bereit → die unberührte Aufgabe geht in den Papierkorb.
    const unready = await luca.client.post(`/procurement/shipments/${id}/unready`)
    expect(unready.status, JSON.stringify(unready.body)).toBe(200)
    expect(unready.body.shipment).toMatchObject({ state: 'EXPECTED', task: null })
    expect((await taskRow(ready.body.taskId)).deleted_at).not.toBeNull()
    // Idempotent.
    const twice = await luca.client.post(`/procurement/shipments/${id}/unready`)
    expect(twice.body.undo).toBeNull()
  })

  it('hängt an einen Post-Gang vor der Frist, nicht an einen danach', async () => {
    const post = await shop(luca, 'Post')
    const after = await luca.client.post('/tasks', {
      title: 'Post später',
      shopId: post,
      earliestStartAt: startOfLocalDay(addDays(today(), 10)).toISOString(),
    })
    expect(after.status, JSON.stringify(after.body)).toBe(201)
    const s = await createShipment(luca, { direction: 'IN' })
    const ready = await luca.client.post(`/procurement/shipments/${s.shipment.id}/ready`, {
      pickupShopId: post,
      pickupUntil: addDays(today(), 4),
    })
    expect(ready.body.taskCreated).toBe(true)

    const before = await luca.client.post('/tasks', {
      title: 'Post morgen',
      shopId: post,
      earliestStartAt: startOfLocalDay(addDays(today(), 1)).toISOString(),
    })
    const s2 = await createShipment(luca, { direction: 'IN' })
    const ready2 = await luca.client.post(`/procurement/shipments/${s2.shipment.id}/ready`, {
      pickupShopId: post,
      pickupUntil: addDays(today(), 4),
    })
    expect(ready2.body.taskCreated).toBe(false)
    expect(ready2.body.taskId).toBe(before.body.id)
    expect(ready2.body.shipment.taskGenerated).toBe(false)
  })

  it('Paket von Hand erledigt → erzeugte Aufgabe erledigt; Rückgängig öffnet sie wieder', async () => {
    const post = await shop(luca, 'Post')
    const s = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: post,
      planTask: true,
    })
    expect(s.taskCreated).toBe(true)
    const done = await luca.client.post(`/procurement/shipments/${s.shipment.id}/done`, {
      done: true,
    })
    expect(done.status).toBe(200)
    expect((await taskRow(s.taskId)).completed_at).not.toBeNull()
    await luca.client.post(`/procurement/shipments/${s.shipment.id}/done`, { done: false })
    expect((await taskRow(s.taskId)).completed_at).toBeNull()
  })

  it('System-Abschluss der Aufgabe: Verlauf ja, Automatisierungs-Signal nein', async () => {
    const post = await shop(luca, 'Post')
    const s = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: post,
      planTask: true,
    })
    const before = await outboxCount(s.taskId)
    await luca.client.post(`/procurement/shipments/${s.shipment.id}/done`, { done: true })
    expect(await outboxCount(s.taskId)).toBe(before)
    const log = await harness.dataSource.query<Array<{ action: string }>>(
      `SELECT action FROM activity_log WHERE entity_id = $1 ORDER BY created_at, id`,
      [s.taskId],
    )
    expect(log.map((row) => row.action)).toContain('completed')
  })

  it('Deadline-Sperre: DTO, 409 bei anderer Deadline, 200 beim selben Tag als Mittag', async () => {
    const post = await shop(luca, 'Post')
    const until = addDays(today(), 5)
    const s = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: post,
      pickupUntil: until,
      planTask: true,
    })
    const dto = (await luca.client.get(`/tasks/${s.taskId}`)).body
    expect(dto).toMatchObject({
      deadlineLocked: true,
      deadlineLockLabel: 'aus Abholfrist',
      shipmentCount: 1,
      estimatedDurationMinutes: 15,
      latestEndAt: endOfLocalDayExclusive(until).toISOString(),
    })

    const anders = await luca.client.patch(`/tasks/${s.taskId}`, {
      latestEndAt: slotStart(addDays(until, 2), '12:00').toISOString(),
    })
    expect(anders.status).toBe(409)
    expect(anders.body).toMatchObject({
      code: 'DEADLINE_FROM_SHIPMENT',
      message: 'Die Deadline folgt der Abholfrist der Sendung.',
    })
    expect((await luca.client.patch(`/tasks/${s.taskId}`, { latestEndAt: null })).status).toBe(409)

    // Der Aufgabendialog schickt die Deadline als Mittag des Tages.
    const gleich = await luca.client.patch(`/tasks/${s.taskId}`, {
      latestEndAt: slotStart(until, '12:00').toISOString(),
      title: 'Paket abholen (Post, Schalter 2)',
    })
    expect(gleich.status, JSON.stringify(gleich.body)).toBe(200)
    expect(gleich.body.latestEndAt).toBe(endOfLocalDayExclusive(until).toISOString())

    // Erledigt: die Sperre fällt, die Deadline bleibt stehen.
    await luca.client.post(`/procurement/shipments/${s.shipment.id}/done`, { done: true })
    await luca.client.post(`/tasks/${s.taskId}/reopen`)
    const frei = (await luca.client.get(`/tasks/${s.taskId}`)).body
    expect(frei.deadlineLocked).toBe(false)
    expect(frei.latestEndAt).toBe(endOfLocalDayExclusive(until).toISOString())
  })

  it('eine Regel, die die Deadline setzt, läuft durch — die Deadline bleibt', async () => {
    const post = await shop(luca, 'Post')
    const until = addDays(today(), 5)
    const s = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: post,
      pickupUntil: until,
      planTask: true,
    })
    const rule = await luca.client.post('/automation/rules', {
      name: 'Dringend machen',
      scope: 'GLOBAL',
      entityType: 'TASK',
      conditionTree: null,
      triggerConfig: { type: 'FIELD_CHANGED', fields: ['title'] },
      actions: [
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: {
              estimatedDurationMinutes: { kind: 'LITERAL', value: 20 },
              latestEndAt: { kind: 'EXPRESSION', expression: 'today + 3w' },
            },
          },
        },
      ],
    })
    expect(rule.status, JSON.stringify(rule.body)).toBe(201)
    await luca.client.patch(`/tasks/${s.taskId}`, { title: 'Paket abholen!' })
    for (let round = 0; round < 5; round += 1) {
      const rows = await harness.dataSource.query<Array<{ id: string }>>(
        'SELECT id FROM automation_outbox WHERE processed_at IS NULL ORDER BY created_at, id',
      )
      if (rows.length === 0) break
      for (const row of rows) await dispatcher.processOutbox(row.id)
    }
    const runs = await harness.dataSource.query<Array<{ status: string }>>(
      `SELECT status FROM automation_runs WHERE rule_id = $1`,
      [rule.body.id],
    )
    expect(runs.map((run) => run.status)).toEqual(['SUCCEEDED'])
    const task = (await luca.client.get(`/tasks/${s.taskId}`)).body
    expect(task.estimatedDurationMinutes).toBe(20)
    expect(task.latestEndAt).toBe(endOfLocalDayExclusive(until).toISOString())
  })

  it('Sendung löschen nimmt die unberührte erzeugte Aufgabe mit', async () => {
    const post = await shop(luca, 'Post')
    const s = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: post,
      planTask: true,
    })
    expect((await luca.client.delete(`/procurement/shipments/${s.shipment.id}`)).status).toBe(204)
    expect((await taskRow(s.taskId)).deleted_at).not.toBeNull()

    // Eine berührte Aufgabe (Kommentar) bleibt.
    const t = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: post,
      planTask: true,
    })
    const comment = await luca.client.post(`/tasks/${t.taskId}/comments`, { bodyMd: 'Schein!' })
    expect(comment.status, JSON.stringify(comment.body)).toBe(201)
    await luca.client.delete(`/procurement/shipments/${t.shipment.id}`)
    expect((await taskRow(t.taskId)).deleted_at).toBeNull()
  })
})

describe('Folge 5: Gang abgehakt', () => {
  it('erledigt das Paket; Wieder-Öffnen nimmt es zurück', async () => {
    const post = await shop(luca, 'Post')
    const taskId = await createTask(luca, { title: 'Zur Post' })
    const s = await createShipment(luca, { direction: 'OUT', outKind: 'SEND', pickupShopId: post })
    const linked = await luca.client.patch(`/procurement/shipments/${s.shipment.id}`, { taskId })
    expect(linked.status, JSON.stringify(linked.body)).toBe(200)
    expect(linked.body.taskGenerated).toBe(false)

    const complete = await luca.client.post(`/tasks/${taskId}/complete`, {})
    expect(complete.status, JSON.stringify(complete.body)).toBe(201)
    const after = await luca.client.get(`/procurement/shipments/${s.shipment.id}`)
    expect(after.body).toMatchObject({ state: 'DONE', doneVia: 'TASK' })

    const reopen = await luca.client.post(`/tasks/${taskId}/reopen`)
    expect(reopen.status, JSON.stringify(reopen.body)).toBeLessThan(300)
    expect(await stateOf(s.shipment.id)).toBe('TO_SEND')
  })

  it('ein Einkauf hakt keine Artikel der Einkaufsliste ab; Status-Ziehen wirkt gleich', async () => {
    const coop = await shop(luca, 'Coop')
    const status = await statusesOf(luca)
    const milch = await item(luca, 'Milch', false, [coop])
    const monitor = await item(luca, 'Monitor')
    const gang = await luca.client.post('/tasks', { title: 'Einkauf Coop', shopId: coop })
    expect(gang.status, JSON.stringify(gang.body)).toBe(201)
    expect(gang.body).toMatchObject({ shopOpenItemCount: 1, shipmentCount: 0 })

    // Ein Abholschein, der im Coop wartet, hängt am Einkauf.
    const paket = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: coop,
      items: [{ itemId: monitor }],
    })
    await luca.client.patch(`/procurement/shipments/${paket.shipment.id}`, {
      taskId: gang.body.id,
    })
    expect((await luca.client.get(`/tasks/${gang.body.id}`)).body.shipmentCount).toBe(1)
    // Der Aufgabendialog listet die Pakete am Gang über diesen Filter.
    const amGang = await luca.client.get(
      `/procurement/shipments?filter=${encodeURIComponent(JSON.stringify({ taskId: gang.body.id }))}`,
    )
    expect(amGang.body.items.map((s: { id: string }) => s.id)).toEqual([paket.shipment.id])

    // Im Board in die Spalte «Erledigt» gezogen: dieselbe Folge wie Abhaken.
    const done = await luca.client.patch(`/tasks/${gang.body.id}`, { statusId: status.DONE!.id })
    expect(done.status, JSON.stringify(done.body)).toBe(200)
    expect(
      (await luca.client.get(`/procurement/shipments/${paket.shipment.id}`)).body,
    ).toMatchObject({ state: 'DONE', doneVia: 'TASK' })
    // Das abgeholte Paket bringt seinen Artikel; die Einkaufsliste bleibt offen.
    expect(await itemState(monitor)).toBe('ACQUIRED')
    expect(await itemState(milch)).toBe('OPEN')

    const back = await luca.client.patch(`/tasks/${gang.body.id}`, { statusId: status.OPEN!.id })
    expect(back.status, JSON.stringify(back.body)).toBe(200)
    expect(await stateOf(paket.shipment.id)).toBe('READY')
    expect(await itemState(monitor)).toBe('READY')
    expect(await itemState(milch)).toBe('OPEN')
  })
})

describe('Rücksendung, Folge 7 und plan-errand', () => {
  it('mit Ersatz → Artikel wieder offen; ohne → bleibt besorgt', async () => {
    const schuhe = await item(luca, 'Schuhe')
    const hose = await item(luca, 'Hose')
    const zalando = await shop(luca, 'Zalando')
    const inbound = await createShipment(luca, {
      direction: 'IN',
      shopId: zalando,
      items: [{ itemId: schuhe }, { itemId: hose }],
    })
    await luca.client.post(`/procurement/shipments/${inbound.shipment.id}/done`, { done: true })

    const withReplacement = await luca.client.post(
      `/procurement/shipments/${inbound.shipment.id}/return`,
      { items: [{ itemId: schuhe }], replaceNeeded: true },
    )
    expect(withReplacement.status, JSON.stringify(withReplacement.body)).toBe(201)
    expect(withReplacement.body.created).toMatchObject({
      direction: 'OUT',
      outKind: 'RETURN',
      title: 'Rücksendung Zalando',
      shopId: zalando,
    })
    expect(withReplacement.body.created.items[0].state).toBe('RETURNING')

    const without = await luca.client.post(`/procurement/shipments/${inbound.shipment.id}/return`, {
      items: [{ itemId: hose }],
    })
    await luca.client.post(`/procurement/shipments/${withReplacement.body.created.id}/done`, {
      done: true,
    })
    await luca.client.post(`/procurement/shipments/${without.body.created.id}/done`, {
      done: true,
    })
    expect((await itemRow(schuhe)).acquired_at).toBeNull()
    expect((await itemRow(hose)).acquired_at).not.toBeNull()

    // Rückgängig setzt «besorgt» wieder.
    await luca.client.post(`/procurement/shipments/${withReplacement.body.created.id}/done`, {
      done: false,
    })
    expect((await itemRow(schuhe)).acquired_at).not.toBeNull()
  })

  it('von Hand wieder auf die Liste gesetzt und neu besorgt → bleibt besorgt', async () => {
    const schuhe = await item(luca, 'Schuhe')
    const inbound = await createShipment(luca, { direction: 'IN', items: [{ itemId: schuhe }] })
    await luca.client.post(`/procurement/shipments/${inbound.shipment.id}/done`, { done: true })
    const ret = await luca.client.post(`/procurement/shipments/${inbound.shipment.id}/return`, {
      items: [{ itemId: schuhe }],
      replaceNeeded: true,
    })
    await harness.dataSource.query(
      `UPDATE procurement_items SET listed_at = now() + interval '1 second', acquired_at = now() + interval '2 seconds' WHERE id = $1`,
      [schuhe],
    )
    await luca.client.post(`/procurement/shipments/${ret.body.created.id}/done`, { done: true })
    expect((await itemRow(schuhe)).acquired_at).not.toBeNull()
  })

  it('plan-errand für eine Rücksendung; DELETE errand legt den Gang weg', async () => {
    const post = await shop(luca, 'Post Bahnhof')
    const sendBy = addDays(today(), 6)
    const ret = await createShipment(luca, { direction: 'OUT', outKind: 'RETURN', sendBy })
    const planned = await luca.client.post(
      `/procurement/shipments/${ret.shipment.id}/plan-errand`,
      {
        placeShopId: post,
      },
    )
    expect(planned.status, JSON.stringify(planned.body)).toBe(200)
    expect(planned.body.undo).toEqual({ kind: 'UNPLAN_ERRAND', shipmentId: ret.shipment.id })
    const task = await taskRow(planned.body.taskId)
    expect(task.title).toBe('Rücksendung aufgeben (Post Bahnhof)')
    expect(task.latest_end_at?.toISOString()).toBe(endOfLocalDayExclusive(sendBy).toISOString())

    const again = await luca.client.post(`/procurement/shipments/${ret.shipment.id}/plan-errand`, {
      placeShopId: post,
    })
    expect(again.body.undo).toBeNull()

    const removed = await luca.client.delete(`/procurement/shipments/${ret.shipment.id}/errand`)
    expect(removed.status, JSON.stringify(removed.body)).toBe(200)
    expect(removed.body.shipment.task).toBeNull()
    expect((await taskRow(planned.body.taskId)).deleted_at).not.toBeNull()
  })
})

describe('Lieferfenster und Folge 4', () => {
  it('Termin PROVISIONAL, busy = false; COMPLETED erledigt; zurück öffnet; Löschen schreibt das Datum zurück', async () => {
    const s = await createShipment(luca, { direction: 'IN', expectedOn: '2099-12-09' })
    const id = s.shipment.id
    const startsAt = new Date('2099-12-10T08:00:00+01:00').toISOString()
    const endsAt = new Date('2099-12-10T12:00:00+01:00').toISOString()
    const set = await luca.client.post(`/procurement/shipments/${id}/delivery-window`, {
      startsAt,
      endsAt,
      confirmed: false,
    })
    expect(set.status, JSON.stringify(set.body)).toBe(200)
    expect(set.body.undo).toEqual({ kind: 'REMOVE_DELIVERY_WINDOW', shipmentId: id })
    expect(set.body.shipment).toMatchObject({ expectedOn: null, date: '2099-12-10' })
    const eventId = set.body.shipment.event.id
    const event = await luca.client.get(`/events/${eventId}`)
    expect(event.body).toMatchObject({ status: 'PROVISIONAL', busy: false })

    // Zweiter Aufruf ändert den Termin.
    const moved = await luca.client.post(`/procurement/shipments/${id}/delivery-window`, {
      startsAt: new Date('2099-12-11T08:00:00+01:00').toISOString(),
      endsAt: new Date('2099-12-11T10:00:00+01:00').toISOString(),
      confirmed: true,
    })
    expect(moved.status, JSON.stringify(moved.body)).toBe(200)
    expect(moved.body.undo).toBeNull()
    expect(moved.body.shipment).toMatchObject({ date: '2099-12-11' })
    expect(moved.body.shipment.event).toMatchObject({ id: eventId, status: 'PLANNED' })

    // Folge 4.
    await luca.client.post(`/events/${eventId}/status`, { status: 'COMPLETED' })
    expect((await luca.client.get(`/procurement/shipments/${id}`)).body).toMatchObject({
      state: 'DONE',
      doneVia: 'EVENT',
    })
    await luca.client.post(`/events/${eventId}/status`, { status: 'PLANNED' })
    expect(await stateOf(id)).toBe('EXPECTED')

    // Den Termin im Kalender verschieben: das Datum der Sendung folgt.
    const shifted = await luca.client.patch(`/events/${eventId}`, {
      startsAt: new Date('2099-12-12T08:00:00+01:00').toISOString(),
      endsAt: new Date('2099-12-12T10:00:00+01:00').toISOString(),
    })
    expect(shifted.status, JSON.stringify(shifted.body)).toBe(200)
    expect(shifted.body.shipmentId).toBe(id)
    expect((await luca.client.get(`/procurement/shipments/${id}`)).body.date).toBe('2099-12-12')
    const covered = await luca.client.get('/calendar/window?from=2099-12-08&to=2099-12-14')
    expect(covered.body.shipmentChips).toEqual([])

    // Termin anderswo löschen → Datum zurück nach expected_on, Marke wieder da.
    expect((await luca.client.delete(`/events/${eventId}`)).status).toBe(204)
    expect((await luca.client.get(`/procurement/shipments/${id}`)).body).toMatchObject({
      expectedOn: '2099-12-12',
      event: null,
    })
    const chips = await luca.client.get('/calendar/window?from=2099-12-08&to=2099-12-14')
    expect(chips.body.shipmentChips).toEqual([
      expect.objectContaining({ shipmentId: id, kind: 'EXPECTED', date: '2099-12-12' }),
    ])
  })

  it('Folge 3 mit Lieferfenster: Termin wird «Durchgeführt», ohne Automatisierungs-Signal', async () => {
    const s = await createShipment(luca, { direction: 'IN' })
    const id = s.shipment.id
    const set = await luca.client.post(`/procurement/shipments/${id}/delivery-window`, {
      startsAt: new Date('2099-12-10T08:00:00+01:00').toISOString(),
      endsAt: new Date('2099-12-10T12:00:00+01:00').toISOString(),
      confirmed: true,
    })
    const eventId = set.body.shipment.event.id
    const before = await outboxCount(eventId)
    const done = await luca.client.post(`/procurement/shipments/${id}/done`, { done: true })
    expect(done.status, JSON.stringify(done.body)).toBe(200)
    expect((await luca.client.get(`/events/${eventId}`)).body.status).toBe('COMPLETED')
    expect(await outboxCount(eventId)).toBe(before)
    const log = await harness.dataSource.query<Array<{ action: string }>>(
      `SELECT action FROM activity_log WHERE entity_id = $1 ORDER BY created_at, id`,
      [eventId],
    )
    expect(log.at(-1)).toMatchObject({ action: 'updated' })

    // Zurück: der Termin geht auf seinen alten Status.
    await luca.client.post(`/procurement/shipments/${id}/done`, { done: false })
    expect((await luca.client.get(`/events/${eventId}`)).body.status).toBe('PLANNED')
  })

  it('DELETE delivery-window schreibt den Tag zurück und legt den Termin weg', async () => {
    const s = await createShipment(luca, { direction: 'IN' })
    const id = s.shipment.id
    const set = await luca.client.post(`/procurement/shipments/${id}/delivery-window`, {
      startsAt: new Date('2099-12-14T08:00:00+01:00').toISOString(),
      endsAt: new Date('2099-12-14T09:00:00+01:00').toISOString(),
      confirmed: true,
    })
    const eventId = set.body.shipment.event.id
    const removed = await luca.client.delete(`/procurement/shipments/${id}/delivery-window`)
    expect(removed.status, JSON.stringify(removed.body)).toBe(200)
    expect(removed.body.shipment).toMatchObject({ expectedOn: '2099-12-14', event: null })
    expect((await luca.client.get(`/events/${eventId}`)).status).toBe(404)
    const again = await luca.client.delete(`/procurement/shipments/${id}/delivery-window`)
    expect(again.body.undo).toBeNull()
  })
})

describe('Papierkorb und Live-Zeiger', () => {
  it('Wiederherstellen mit inzwischen vergebenem Termin: ohne Termin, mit Datum', async () => {
    const a = await createShipment(luca, { direction: 'IN', title: 'Sofa' })
    const set = await luca.client.post(`/procurement/shipments/${a.shipment.id}/delivery-window`, {
      startsAt: '2026-12-03T22:30:00.000Z', // 23:30 Ortszeit — der Tag ist der 03.
      endsAt: '2026-12-03T22:45:00.000Z',
      confirmed: true,
    })
    const eventId = set.body.shipment.event.id
    expect((await luca.client.delete(`/procurement/shipments/${a.shipment.id}`)).status).toBe(204)
    // Der Termin bleibt; im Papierkorb zählt die Sendung nicht als sein Paket.
    expect((await luca.client.get(`/events/${eventId}`)).body.shipmentId).toBeNull()

    // Eine andere Sendung bekommt den Termin (über die Oberfläche geht das
    // nicht direkt — der Fall entsteht, wenn sich Bearbeitungen kreuzen).
    const b = await createShipment(luca, { direction: 'IN', title: 'Tisch' })
    await harness.dataSource.query(`UPDATE shipments SET event_id = $2 WHERE id = $1`, [
      b.shipment.id,
      eventId,
    ])

    expect((await luca.client.post(`/trash/shipments/${a.shipment.id}/restore`)).status).toBe(201)
    const restored = (await luca.client.get(`/procurement/shipments/${a.shipment.id}`)).body
    expect(restored).toMatchObject({ event: null, expectedOn: '2026-12-03', date: '2026-12-03' })
    expect((await luca.client.get(`/events/${eventId}`)).body.shipmentId).toBe(b.shipment.id)
  })

  it('Anlegen, Löschen und Wiederherstellen senden einen Zeiger SHIPMENT', async () => {
    const s = await strom(harness, luca)
    await s.waitFor((event) => event.event === 'hello')
    const zeiger = (id: string, op: string) => (event: SseEvent) =>
      event.event === 'change' &&
      (event.data as { entity_id: string; op: string }).entity_id === id &&
      (event.data as { op: string }).op === op

    const created = await createShipment(luca, { direction: 'IN', title: 'Geheim' })
    const id = created.shipment.id
    const ankunft = await s.waitFor(zeiger(id, 'created'))
    expect(ankunft.data).toEqual({
      entity_type: 'SHIPMENT',
      entity_id: id,
      op: 'created',
      workspace_id: luca.workspaceId,
    })

    await luca.client.delete(`/procurement/shipments/${id}`)
    await s.waitFor(zeiger(id, 'deleted'))
    expect((await luca.client.post(`/trash/shipments/${id}/restore`)).status).toBe(201)
    await s.waitFor(zeiger(id, 'updated'))
  })
})

describe('Liste', () => {
  it('Reiter und counts; DONE seitenweise', async () => {
    const t = today()
    await createShipment(luca, { direction: 'IN', expectedOn: addDays(t, -5) }) // überfällig
    await createShipment(luca, { direction: 'IN', expectedOn: addDays(t, 1) })
    await createShipment(luca, { direction: 'IN', readyAt: new Date().toISOString() })
    await createShipment(luca, { direction: 'OUT', outKind: 'SEND' })
    const done: string[] = []
    for (let i = 0; i < 3; i++) {
      const s = await createShipment(luca, { direction: 'IN', title: `Fertig ${i}` })
      await luca.client.post(`/procurement/shipments/${s.shipment.id}/done`, { done: true })
      done.push(s.shipment.id)
    }

    const all = await luca.client.get('/procurement/shipments')
    expect(all.status).toBe(200)
    expect(all.body.counts).toEqual({ READY: 1, EXPECTED: 2, TO_SEND: 1 })
    expect(all.body.items).toHaveLength(4)

    const expected = await luca.client.get(
      `/procurement/shipments?filter=${encodeURIComponent(JSON.stringify({ tab: 'EXPECTED' }))}`,
    )
    expect(expected.body.items.map((s: { state: string }) => s.state)).toEqual([
      'OVERDUE',
      'EXPECTED',
    ])

    const page1 = await luca.client.get(
      `/procurement/shipments?filter=${encodeURIComponent(JSON.stringify({ tab: 'DONE', limit: 2 }))}`,
    )
    expect(page1.body.items).toHaveLength(2)
    expect(page1.body.nextCursor).not.toBeNull()
    const page2 = await luca.client.get(
      `/procurement/shipments?filter=${encodeURIComponent(
        JSON.stringify({ tab: 'DONE', limit: 2, cursor: page1.body.nextCursor }),
      )}`,
    )
    expect(page2.body.items).toHaveLength(1)
    expect(page2.body.nextCursor).toBeNull()
    const seen = [...page1.body.items, ...page2.body.items].map((s: { id: string }) => s.id)
    expect(seen.sort()).toEqual([...done].sort())

    const search = await luca.client.get(
      `/procurement/shipments?filter=${encodeURIComponent(JSON.stringify({ tab: 'DONE', query: 'Fertig' }))}`,
    )
    expect(search.body.items).toHaveLength(3)
  })
})

describe('Zugriff', () => {
  it('fremder Mandant → 404, VIEWER → 403', async () => {
    const s = await createShipment(luca, { direction: 'IN' })
    const partner = await inviteUser(harness, luca)
    expect((await partner.client.get(`/procurement/shipments/${s.shipment.id}`)).status).toBe(404)
    expect(
      (await partner.client.post(`/procurement/shipments/${s.shipment.id}/done`, { done: true }))
        .status,
    ).toBe(404)

    const viewerWrite = await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE workspace_id = $1 AND user_id = $2 RETURNING role`,
      [luca.workspaceId, luca.userId],
    )
    expect(viewerWrite[0]).toHaveLength(1)
    expect(
      (await luca.client.post(`/procurement/shipments/${s.shipment.id}/done`, { done: true }))
        .status,
    ).toBe(403)
    expect((await luca.client.get(`/procurement/shipments/${s.shipment.id}`)).status).toBe(200)
  })
})

describe('Nachbesserungen aus dem Review', () => {
  it('ein angehängtes Paket an einem erzeugten Gang gilt als erzeugt: der Gang schliesst mit dem letzten', async () => {
    const post = await shop(luca, 'Post')
    const s1 = await createShipment(luca, { direction: 'IN' })
    const r1 = await luca.client.post(`/procurement/shipments/${s1.shipment.id}/ready`, {
      pickupShopId: post,
      pickupUntil: addDays(today(), 3),
    })
    expect(r1.body.taskCreated).toBe(true)
    const s2 = await createShipment(luca, { direction: 'IN' })
    const r2 = await luca.client.post(`/procurement/shipments/${s2.shipment.id}/ready`, {
      pickupShopId: post,
      pickupUntil: addDays(today(), 5),
    })
    expect(r2.status, JSON.stringify(r2.body)).toBe(200)
    expect(r2.body.taskCreated).toBe(false)
    expect(r2.body.taskId).toBe(r1.body.taskId)
    expect(r2.body.shipment.taskGenerated).toBe(true)
    // Der Tag des Gangs (für «An den Gang am … angehängt»).
    expect(r2.body.shipment.task.tripDate).toBe(addDays(today(), 3))

    // Zuerst das erzeugende Paket, dann das angehängte: der Gang schliesst mit dem zweiten.
    await luca.client.post(`/procurement/shipments/${s1.shipment.id}/done`, { done: true })
    expect((await taskRow(r1.body.taskId)).completed_at).toBeNull()
    await luca.client.post(`/procurement/shipments/${s2.shipment.id}/done`, { done: true })
    expect((await taskRow(r1.body.taskId)).completed_at).not.toBeNull()
  })

  it('zweimal «doch nicht bereit» legt den gemeinsamen erzeugten Gang weg', async () => {
    const post = await shop(luca, 'Post')
    const s1 = await createShipment(luca, { direction: 'IN' })
    const r1 = await luca.client.post(`/procurement/shipments/${s1.shipment.id}/ready`, {
      pickupShopId: post,
      pickupUntil: addDays(today(), 3),
    })
    const s2 = await createShipment(luca, { direction: 'IN' })
    await luca.client.post(`/procurement/shipments/${s2.shipment.id}/ready`, {
      pickupShopId: post,
      pickupUntil: addDays(today(), 5),
    })
    await luca.client.post(`/procurement/shipments/${s1.shipment.id}/unready`)
    expect((await taskRow(r1.body.taskId)).deleted_at).toBeNull()
    await luca.client.post(`/procurement/shipments/${s2.shipment.id}/unready`)
    expect((await taskRow(r1.body.taskId)).deleted_at).not.toBeNull()
  })

  it('Frist vor einen gesetzten Beginn ziehen: 200, der Beginn wird geleert', async () => {
    const post = await shop(luca, 'Post')
    const s = await createShipment(luca, { direction: 'IN' })
    const ready = await luca.client.post(`/procurement/shipments/${s.shipment.id}/ready`, {
      pickupShopId: post,
      pickupUntil: addDays(today(), 10),
    })
    const taskId = ready.body.taskId as string
    const start = await luca.client.patch(`/tasks/${taskId}`, {
      earliestStartAt: startOfLocalDay(addDays(today(), 8)).toISOString(),
      latestStartAt: startOfLocalDay(addDays(today(), 9)).toISOString(),
    })
    expect(start.status, JSON.stringify(start.body)).toBe(200)

    const patched = await luca.client.patch(`/procurement/shipments/${s.shipment.id}`, {
      pickupUntil: addDays(today(), 3),
    })
    expect(patched.status, JSON.stringify(patched.body)).toBe(200)
    const [row] = await harness.dataSource.query<
      Array<{ earliest_start_at: Date | null; latest_start_at: Date | null; latest_end_at: Date }>
    >(`SELECT earliest_start_at, latest_start_at, latest_end_at FROM tasks WHERE id = $1`, [taskId])
    expect(row!.earliest_start_at).toBeNull()
    expect(row!.latest_start_at).toBeNull()
    expect(row!.latest_end_at.toISOString()).toBe(
      endOfLocalDayExclusive(addDays(today(), 3)).toISOString(),
    )

    // Ein Beginn vor der neuen Frist bleibt stehen; nochmals «bereit» mit früherer Frist geht.
    await luca.client.patch(`/tasks/${taskId}`, {
      earliestStartAt: startOfLocalDay(addDays(today(), 1)).toISOString(),
    })
    const again = await luca.client.post(`/procurement/shipments/${s.shipment.id}/ready`, {
      pickupShopId: post,
      pickupUntil: addDays(today(), 2),
    })
    expect(again.status, JSON.stringify(again.body)).toBe(200)
    const [after] = await harness.dataSource.query<Array<{ earliest_start_at: Date | null }>>(
      `SELECT earliest_start_at FROM tasks WHERE id = $1`,
      [taskId],
    )
    expect(after!.earliest_start_at?.toISOString()).toBe(
      startOfLocalDay(addDays(today(), 1)).toISOString(),
    )
  })

  it('Zurücknehmen lässt einen über ein Ersatzpaket neu besorgten Artikel besorgt', async () => {
    const schuhe = await item(luca, 'Schuhe')
    const first = await createShipment(luca, { direction: 'IN', items: [{ itemId: schuhe }] })
    await luca.client.post(`/procurement/shipments/${first.shipment.id}/done`, { done: true })
    const ret = await luca.client.post(`/procurement/shipments/${first.shipment.id}/return`, {
      items: [{ itemId: schuhe }],
      replaceNeeded: true,
    })
    await luca.client.post(`/procurement/shipments/${ret.body.created.id}/done`, { done: true })
    expect((await itemRow(schuhe)).acquired_at).toBeNull()
    const replacement = await createShipment(luca, {
      direction: 'IN',
      items: [{ itemId: schuhe }],
    })
    await luca.client.post(`/procurement/shipments/${replacement.shipment.id}/done`, {
      done: true,
    })
    const acquiredAt = (await itemRow(schuhe)).acquired_at
    expect(acquiredAt).not.toBeNull()

    // Das erste Paket doch nicht erhalten: der Haken stammt vom Ersatz und bleibt.
    const undo = await luca.client.post(`/procurement/shipments/${first.shipment.id}/done`, {
      done: false,
    })
    expect(undo.status, JSON.stringify(undo.body)).toBe(200)
    expect((await itemRow(schuhe)).acquired_at?.getTime()).toBe(acquiredAt!.getTime())

    // Der eigene Haken wird weiterhin zurückgenommen.
    await luca.client.post(`/procurement/shipments/${replacement.shipment.id}/done`, {
      done: false,
    })
    expect((await itemRow(schuhe)).acquired_at).toBeNull()
  })

  it('merge (Rückgängig des Aufteilens) nimmt den unberührten erzeugten Gang der Quelle mit', async () => {
    const post = await shop(luca, 'Post')
    const tisch = await item(luca, 'Tisch')
    const stuhl = await item(luca, 'Stuhl')
    const source = await createShipment(luca, {
      direction: 'IN',
      orderRef: 'B-9',
      items: [{ itemId: tisch }, { itemId: stuhl }],
    })
    const split = await luca.client.post(`/procurement/shipments/${source.shipment.id}/split`, {
      moves: [{ itemId: tisch, mode: 'MOVE' }],
    })
    const ready = await luca.client.post(`/procurement/shipments/${split.body.created.id}/ready`, {
      pickupShopId: post,
      pickupUntil: addDays(today(), 4),
    })
    expect(ready.body.taskCreated).toBe(true)
    const merged = await luca.client.post(
      `/procurement/shipments/${split.body.undo.shipmentId}/merge`,
      { intoShipmentId: split.body.undo.intoShipmentId },
    )
    expect(merged.status, JSON.stringify(merged.body)).toBe(200)
    expect((await taskRow(ready.body.taskId)).deleted_at).not.toBeNull()
  })

  it('keine UUID als Artikel-Id → 404 statt 500', async () => {
    const created = await luca.client.post('/procurement/shipments', {
      direction: 'IN',
      items: [{ itemId: 'x' }],
    })
    expect(created.status, JSON.stringify(created.body)).toBe(404)
    const s = await createShipment(luca, { direction: 'IN' })
    const patched = await luca.client.patch(`/procurement/shipments/${s.shipment.id}`, {
      items: [{ itemId: 'kein-uuid' }],
    })
    expect(patched.status, JSON.stringify(patched.body)).toBe(404)
  })

  it('ein Kalenderdatum, das es nicht gibt → 400 statt 500', async () => {
    const response = await luca.client.post('/procurement/shipments', {
      direction: 'IN',
      expectedOn: '2026-02-31',
    })
    expect(response.status, JSON.stringify(response.body)).toBe(400)
  })

  it('ein Artikel, der im Papierkorb lag, während sein Paket ankam, kommt besorgt zurück', async () => {
    const lampe = await item(luca, 'Lampe')
    const s = await createShipment(luca, { direction: 'IN', items: [{ itemId: lampe }] })
    expect((await luca.client.delete(`/procurement/items/${lampe}`)).status).toBe(204)
    await luca.client.post(`/procurement/shipments/${s.shipment.id}/done`, { done: true })
    expect((await luca.client.post(`/trash/items/${lampe}/restore`)).status).toBe(201)
    expect(await itemState(lampe)).toBe('ACQUIRED')
  })

  it('Paket von Hand erledigt schliesst einen Gang mit offener Unteraufgabe nicht', async () => {
    const post = await shop(luca, 'Post')
    const s = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: post,
      planTask: true,
    })
    const sub = await luca.client.post('/tasks', {
      title: 'Ausweis mitnehmen',
      parentTaskId: s.taskId,
    })
    expect(sub.status, JSON.stringify(sub.body)).toBe(201)
    const done = await luca.client.post(`/procurement/shipments/${s.shipment.id}/done`, {
      done: true,
    })
    expect(done.status, JSON.stringify(done.body)).toBe(200)
    expect(done.body.shipment.state).toBe('DONE')
    expect((await taskRow(s.taskId)).completed_at).toBeNull()
  })
})
