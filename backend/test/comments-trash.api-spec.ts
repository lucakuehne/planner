import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createFirstUser,
  createItem,
  createShipment,
  createShop,
  createTag,
  inviteUser,
  type TestUser,
} from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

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

async function newTask(user: TestUser, body: Record<string, unknown> = {}) {
  const response = await user.client.post('/tasks', { title: 'Aufgabe', ...body })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

/**
 * Macht eine eingeladene Person zum Mitglied in einem anderen Mandanten und
 * meldet sie neu an, damit ihre Sitzung dort arbeitet.
 *
 * Über die API entsteht so etwas heute nicht — jede eingeladene Person hat
 * ihren eigenen Mandanten. Die Rechte innerhalb eines Mandanten gelten aber
 * schon für mehrere Mitglieder, und genau das soll geprüft werden. Die
 * Anmeldung nimmt die älteste Mitgliedschaft, deshalb das frühe Datum.
 */
async function joinMandant(user: TestUser, workspaceId: string, role: 'MEMBER' | 'VIEWER') {
  await harness.dataSource.query(
    `INSERT INTO workspace_members (workspace_id, user_id, role, created_at)
     VALUES ($1, $2, $3, '2000-01-01T00:00:00Z')`,
    [workspaceId, user.userId, role],
  )
  const login = await user.client.post('/auth/login', {
    email: user.email,
    password: 'noch-ein-langes-pw',
  })
  expect(login.status, JSON.stringify(login.body)).toBe(200)
  expect(login.body.workspaceId).toBe(workspaceId)
}

describe('Kommentare', () => {
  it('schreibt, liest und zaehlt Kommentare an einer Aufgabe', async () => {
    const task = await newTask(luca)

    const created = await luca.client.post(`/tasks/${task.id}/comments`, {
      bodyMd: 'Beim **Coiffeur** nachfragen',
    })
    expect(created.status).toBe(201)
    expect(created.body.authorDisplayName).toBe('Luca')
    expect(created.body.canEdit).toBe(true)

    const list = await luca.client.get(`/tasks/${task.id}/comments`)
    expect(list.body).toHaveLength(1)

    const reloaded = await luca.client.get(`/tasks/${task.id}`)
    expect(reloaded.body.commentCount).toBe(1)
  })

  it('laesst im selben Mandanten nur den Verfasser seinen Kommentar aendern', async () => {
    const partner = await inviteUser(harness, luca)
    await joinMandant(partner, luca.workspaceId, 'MEMBER')
    const task = await newTask(luca)

    const mine = await luca.client.post(`/tasks/${task.id}/comments`, { bodyMd: 'Von Luca' })
    const theirs = await partner.client.post(`/tasks/${task.id}/comments`, {
      bodyMd: 'Von Partner',
    })
    expect(theirs.status).toBe(201)

    // Beide sehen beide Beitraege, aber jeder bearbeitet nur seinen eigenen.
    const seenByPartner = await partner.client.get(`/tasks/${task.id}/comments`)
    expect(seenByPartner.body).toHaveLength(2)
    const flags = Object.fromEntries(
      (seenByPartner.body as Array<{ bodyMd: string; canEdit: boolean }>).map((c) => [
        c.bodyMd,
        c.canEdit,
      ]),
    )
    expect(flags).toEqual({ 'Von Luca': false, 'Von Partner': true })

    expect(
      (await partner.client.patch(`/comments/${mine.body.id}`, { bodyMd: 'Geklaut' })).status,
    ).toBe(403)
    expect(
      (await partner.client.patch(`/comments/${theirs.body.id}`, { bodyMd: 'Geaendert' })).status,
    ).toBe(200)
  })

  it('verweigert Kommentare mit Leserecht, zeigt sie aber', async () => {
    const task = await newTask(luca)
    await luca.client.post(`/tasks/${task.id}/comments`, { bodyMd: 'Vorher' })
    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE workspace_id = $1 AND user_id = $2`,
      [luca.workspaceId, luca.userId],
    )

    const list = await luca.client.get(`/tasks/${task.id}/comments`)
    expect(list.status).toBe(200)
    expect(list.body).toHaveLength(1)
    expect(
      (await luca.client.post(`/tasks/${task.id}/comments`, { bodyMd: 'Trotzdem' })).status,
    ).toBe(403)
    // Auch den eigenen Kommentar nicht mehr: Leserecht ist Leserecht.
    expect(
      (await luca.client.patch(`/comments/${list.body[0].id}`, { bodyMd: 'Anders' })).status,
    ).toBe(403)
  })

  it('zeigt Kommentare und Verlauf eines fremden Mandanten nicht', async () => {
    const partner = await inviteUser(harness, luca)
    const task = await newTask(luca)
    const comment = await luca.client.post(`/tasks/${task.id}/comments`, { bodyMd: 'Privat' })

    expect((await partner.client.get(`/tasks/${task.id}/comments`)).status).toBe(404)
    expect((await partner.client.get(`/tasks/${task.id}/activity`)).status).toBe(404)
    expect(
      (await partner.client.post(`/tasks/${task.id}/comments`, { bodyMd: 'Hallo' })).status,
    ).toBe(404)
    expect(
      (await partner.client.patch(`/comments/${comment.body.id}`, { bodyMd: 'Geklaut' })).status,
    ).toBe(404)
    expect((await partner.client.delete(`/comments/${comment.body.id}`)).status).toBe(404)

    const list = await luca.client.get(`/tasks/${task.id}/comments`)
    expect((list.body as Array<{ bodyMd: string }>).map((c) => c.bodyMd)).toEqual(['Privat'])
  })

  it('lehnt einen leeren Kommentar ab', async () => {
    const task = await newTask(luca)
    expect((await luca.client.post(`/tasks/${task.id}/comments`, { bodyMd: '   ' })).status).toBe(
      400,
    )
  })
})

describe('Verlauf', () => {
  it('protokolliert Anlegen, Aendern und Abschliessen mit den Feldwerten', async () => {
    const task = await newTask(luca, { title: 'Alt' })
    await luca.client.patch(`/tasks/${task.id}`, { title: 'Neu', estimatedDurationMinutes: 45 })
    await luca.client.post(`/tasks/${task.id}/complete`, {})

    const activity = await luca.client.get(`/tasks/${task.id}/activity`)
    expect(activity.status).toBe(200)
    const actions = (activity.body as Array<{ action: string }>).map((e) => e.action)
    // Neueste zuerst.
    expect(actions).toEqual(['completed', 'updated', 'created'])

    const updated = (activity.body as Array<{ action: string; changes: unknown[] }>).find(
      (e) => e.action === 'updated',
    )!
    expect(updated.changes).toEqual(
      expect.arrayContaining([
        { field: 'title', from: 'Alt', to: 'Neu' },
        { field: 'estimatedDurationMinutes', from: null, to: 45 },
      ]),
    )
  })
})

describe('Papierkorb', () => {
  it('listet geloeschte Aufgaben und Termine mit Verfallsdatum', async () => {
    const task = await newTask(luca, { title: 'Weg damit' })
    const event = await luca.client.post('/events', {
      title: 'Auch weg',
      startsAt: '2026-09-03T08:00:00.000Z',
      endsAt: '2026-09-03T09:00:00.000Z',
    })

    await luca.client.delete(`/tasks/${task.id}`)
    await luca.client.delete(`/events/${event.body.id}`)

    const trash = await luca.client.get('/trash')
    expect(trash.status).toBe(200)
    expect(trash.body).toHaveLength(2)
    const types = (trash.body as Array<{ entityType: string }>).map((e) => e.entityType).sort()
    expect(types).toEqual(['EVENT', 'TASK'])
    // 30 Tage Aufbewahrung, wie konfiguriert.
    const entry = trash.body[0] as { deletedAt: string; purgeAt: string }
    const days =
      (new Date(entry.purgeAt).getTime() - new Date(entry.deletedAt).getTime()) / 86_400_000
    expect(days).toBe(30)
  })

  it('traegt die Farbe des ersten Tags nach Name, ohne Tag null', async () => {
    const zebra = await createTag(luca, { name: 'Zebra', color: '#111111' })
    const apfel = await createTag(luca, { name: 'apfel', color: '#222222' })
    const bunt = await newTask(luca, { title: 'Bunt', tagIds: [zebra, apfel] })
    const grau = await newTask(luca, { title: 'Grau' })
    const termin = await luca.client.post('/events', {
      title: 'Termin',
      startsAt: '2026-09-03T08:00:00.000Z',
      endsAt: '2026-09-03T09:00:00.000Z',
      tagIds: [zebra],
    })
    expect(termin.status, JSON.stringify(termin.body)).toBe(201)

    await luca.client.delete(`/tasks/${bunt.id}`)
    await luca.client.delete(`/tasks/${grau.id}`)
    await luca.client.delete(`/events/${termin.body.id}`)

    const trash = await luca.client.get('/trash')
    const colors = Object.fromEntries(
      (trash.body as Array<{ title: string; color: string | null }>).map((e) => [e.title, e.color]),
    )
    expect(colors).toEqual({ Bunt: '#222222', Grau: null, Termin: '#111111' })
    expect(trash.body[0]).not.toHaveProperty('projectColor')
  })

  it('stellt eine Aufgabe samt ihrer Unteraufgaben wieder her', async () => {
    const parent = await newTask(luca, { title: 'Eltern' })
    await newTask(luca, { title: 'Kind', parentTaskId: parent.id })
    await luca.client.delete(`/tasks/${parent.id}`)

    expect((await luca.client.get('/tasks')).body.items).toHaveLength(0)

    const restored = await luca.client.post(`/trash/tasks/${parent.id}/restore`)
    expect(restored.status).toBe(201)

    const reloaded = await luca.client.get(`/tasks/${parent.id}`)
    expect(reloaded.status).toBe(200)
    expect(reloaded.body.subtaskCount).toBe(1)
  })

  it('holt bei einer Unteraufgabe den Elternteil mit zurueck', async () => {
    const parent = await newTask(luca, { title: 'Eltern' })
    const child = await newTask(luca, { title: 'Kind', parentTaskId: parent.id })
    await luca.client.delete(`/tasks/${parent.id}`)

    // Nur das Kind wiederherstellen: ohne den Elternteil waere es nirgends
    // sichtbar, weil es an einem geloeschten Objekt haengt.
    await luca.client.post(`/trash/tasks/${child.id}/restore`)
    expect((await luca.client.get(`/tasks/${parent.id}`)).status).toBe(200)
    expect((await luca.client.get(`/tasks/${child.id}`)).status).toBe(200)
  })

  it('entfernt einen Eintrag endgueltig samt Tags und Kommentaren', async () => {
    const tag = await luca.client.post('/tags', { name: 'Weg' })
    const task = await newTask(luca, { tagIds: [tag.body.id] })
    await luca.client.post(`/tasks/${task.id}/comments`, { bodyMd: 'Verschwindet mit' })
    await luca.client.delete(`/tasks/${task.id}`)

    expect((await luca.client.delete(`/trash/tasks/${task.id}`)).status).toBe(204)
    expect((await luca.client.get('/trash')).body).toHaveLength(0)

    const leftovers = await harness.dataSource.query<Array<{ count: string }>>(
      `SELECT (SELECT count(*) FROM taggables WHERE entity_id = $1)
            + (SELECT count(*) FROM comments WHERE entity_id = $1) AS count`,
      [task.id],
    )
    expect(Number(leftovers[0]!.count)).toBe(0)
  })

  it('leert den ganzen Papierkorb', async () => {
    for (const title of ['A', 'B', 'C']) {
      const task = await newTask(luca, { title })
      await luca.client.delete(`/tasks/${task.id}`)
    }
    const emptied = await luca.client.post('/trash/empty')
    expect(emptied.body.removed).toBe(3)
    expect((await luca.client.get('/trash')).body).toHaveLength(0)
  })

  it('zeigt fremde Papierkorbeintraege nicht', async () => {
    const partner = await inviteUser(harness, luca)
    const task = await newTask(luca)
    await luca.client.delete(`/tasks/${task.id}`)

    expect((await partner.client.get('/trash')).body).toHaveLength(0)
    expect((await partner.client.post(`/trash/tasks/${task.id}/restore`)).status).toBe(404)
    expect((await partner.client.delete(`/trash/tasks/${task.id}`)).status).toBe(404)
    // Leeren raeumt nur den eigenen Papierkorb.
    expect((await partner.client.post('/trash/empty')).body.removed).toBe(0)
    expect((await luca.client.get('/trash')).body).toHaveLength(1)
  })

  it('laesst mit Leserecht nur hineinschauen', async () => {
    const task = await newTask(luca)
    await luca.client.delete(`/tasks/${task.id}`)
    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE workspace_id = $1 AND user_id = $2`,
      [luca.workspaceId, luca.userId],
    )

    expect((await luca.client.get('/trash')).body).toHaveLength(1)
    expect((await luca.client.post(`/trash/tasks/${task.id}/restore`)).status).toBe(403)
    expect((await luca.client.delete(`/trash/tasks/${task.id}`)).status).toBe(403)
    expect((await luca.client.post('/trash/empty')).status).toBe(403)
    expect((await luca.client.get('/trash')).body).toHaveLength(1)
  })
})

describe('Papierkorb: Besorgen', () => {
  async function geloeschtes() {
    const coop = await createShop(luca, 'Coop')
    const { item } = await createItem(luca, { name: 'Milch', shops: [{ shopId: coop }] })
    const paket = await createShipment(luca, {
      direction: 'IN',
      title: 'Paket Digitec',
      items: [{ itemId: item.id }],
    })
    await luca.client.delete(`/procurement/shipments/${paket.shipment.id}`)
    await luca.client.delete(`/procurement/items/${item.id}`)
    await luca.client.delete(`/procurement/shops/${coop}`)
    return { coop, item: item.id as string, paket: paket.shipment.id as string }
  }

  it('listet Läden, Artikel und Sendungen ohne Farbe; leeren räumt alle', async () => {
    const { paket } = await geloeschtes()
    const list = await luca.client.get('/trash')
    expect(
      (list.body as Array<{ entityType: string; title: string; color: null }>)
        .map((e) => [e.entityType, e.title, e.color])
        .sort(),
    ).toEqual([
      ['PROCUREMENT_ITEM', 'Milch', null],
      ['SHIPMENT', 'Paket Digitec', null],
      ['SHOP', 'Coop', null],
    ])

    // Die Sendung zurück: ihre Verknüpfung mit dem (gelöschten) Artikel bleibt.
    expect((await luca.client.post(`/trash/shipments/${paket}/restore`)).status).toBe(201)
    const restored = await harness.dataSource.query<Array<{ entity_type: string }>>(
      `SELECT entity_type FROM activity_log WHERE action = 'restored'`,
    )
    expect(restored.map((r) => r.entity_type)).toEqual(['SHIPMENT'])

    const emptied = await luca.client.post('/trash/empty')
    expect(emptied.body.removed).toBe(2)
    expect((await luca.client.get('/trash')).body).toEqual([])
    const links = await harness.dataSource.query(
      `SELECT 1 FROM shipment_items WHERE shipment_id = $1`,
      [paket],
    )
    expect(links).toHaveLength(0)
    expect((await luca.client.get(`/procurement/shipments/${paket}`)).status).toBe(200)
  })

  it('unbekannter Pfad 400, fremder Mandant 404, Leserecht 403', async () => {
    const { coop, item } = await geloeschtes()
    expect((await luca.client.post(`/trash/bananen/${coop}/restore`)).status).toBe(400)
    expect((await luca.client.delete(`/trash/bananen/${coop}`)).status).toBe(400)

    const partner = await inviteUser(harness, luca)
    expect((await partner.client.post(`/trash/shops/${coop}/restore`)).status).toBe(404)
    expect((await partner.client.delete(`/trash/items/${item}`)).status).toBe(404)
    expect((await partner.client.get('/trash')).body).toEqual([])

    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE workspace_id = $1 AND user_id = $2`,
      [luca.workspaceId, luca.userId],
    )
    expect((await luca.client.post(`/trash/shops/${coop}/restore`)).status).toBe(403)
    expect((await luca.client.delete(`/trash/items/${item}`)).status).toBe(403)
    expect((await luca.client.get('/trash')).body).toHaveLength(3)
  })
})
