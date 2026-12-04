import { DEFAULT_WORKSPACE_NAME } from '@planner/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createFirstUser,
  createTag,
  createTask,
  inviteUser,
  statusesOf,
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

interface StatusRow {
  id: string
  name: string
  color: string
  category: string
  sortOrder: number
}

/** Das Status-Set des Mandanten, wie es die Oberflaeche laedt. */
async function statusSetOf(
  user: TestUser,
): Promise<{ id: string; name: string; statuses: StatusRow[] }> {
  const response = await user.client.get('/status-set')
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body
}

/** Schreibt das Set als Ganzes zurueck — so wie der Editor es tut. */
async function putStatusSet(
  user: TestUser,
  statuses: Array<{ id?: string; name: string; color?: string; category: string }>,
  name = 'Standard',
) {
  return user.client.put('/status-set', {
    name,
    statuses: statuses.map((status) => ({ color: '#94A3B8', ...status })),
  })
}

/** Die Status ohne Sortierzahl — bequemer Ausgangspunkt fuer eine Aenderung. */
function asInput(statuses: StatusRow[]) {
  return statuses.map(({ id, name, color, category }) => ({ id, name, color, category }))
}

async function makeViewer(user: TestUser): Promise<void> {
  await harness.dataSource.query(
    `UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1 AND workspace_id = $2`,
    [user.userId, user.workspaceId],
  )
}

async function createEvent(user: TestUser, title = 'Termin'): Promise<string> {
  const response = await user.client.post('/events', {
    title,
    startsAt: '2026-12-03T08:00:00.000Z',
    endsAt: '2026-12-03T09:00:00.000Z',
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body.id as string
}

async function createTemplate(user: TestUser, name = 'Einkauf'): Promise<string> {
  const response = await user.client.post('/templates', {
    name,
    entityType: 'TASK',
    payload: { title: 'Einkaufen' },
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body.id as string
}

// ── Mandant ─────────────────────────────────────────────────────────────────

describe('Mandant', () => {
  it('liefert genau einen Mandanten, den der Sitzung, mit Rolle OWNER', async () => {
    const response = await luca.client.get('/workspaces')
    expect(response.status).toBe(200)
    expect(response.body).toHaveLength(1)
    expect(response.body[0]).toMatchObject({
      id: luca.workspaceId,
      name: DEFAULT_WORKSPACE_NAME,
      role: 'OWNER',
      isCurrent: true,
    })
    expect(typeof response.body[0].timezone).toBe('string')
  })

  it('liefert den Mandanten der Sitzung, passend zu /auth/me', async () => {
    const current = await luca.client.get('/workspaces/current')
    expect(current.status).toBe(200)
    expect(current.body).toMatchObject({
      id: luca.workspaceId,
      name: DEFAULT_WORKSPACE_NAME,
      role: 'OWNER',
      isCurrent: true,
    })

    const me = await luca.client.get('/auth/me')
    expect(me.body.workspaceId).toBe(current.body.id)
  })

  it('benennt den Mandanten um und kuerzt Leerraum', async () => {
    const updated = await luca.client.patch('/workspaces/current', { name: '  Familie Kuehne ' })
    expect(updated.status).toBe(200)
    expect(updated.body).toMatchObject({
      id: luca.workspaceId,
      name: 'Familie Kuehne',
      isCurrent: true,
      role: 'OWNER',
    })

    expect((await luca.client.get('/workspaces/current')).body.name).toBe('Familie Kuehne')
    expect((await luca.client.get('/workspaces')).body[0].name).toBe('Familie Kuehne')
  })

  it('lehnt einen leeren oder zu langen Namen ab', async () => {
    expect((await luca.client.patch('/workspaces/current', { name: '' })).status).toBe(400)
    expect((await luca.client.patch('/workspaces/current', { name: '   ' })).status).toBe(400)
    expect((await luca.client.patch('/workspaces/current', {})).status).toBe(400)
    expect((await luca.client.patch('/workspaces/current', { name: 'x'.repeat(101) })).status).toBe(
      400,
    )

    expect((await luca.client.get('/workspaces/current')).body.name).toBe(DEFAULT_WORKSPACE_NAME)
  })

  it('verlangt eine Anmeldung', async () => {
    luca.client.clearCookies()
    expect((await luca.client.get('/workspaces')).status).toBe(401)
    expect((await luca.client.get('/workspaces/current')).status).toBe(401)
    expect((await luca.client.patch('/workspaces/current', { name: 'Fremd' })).status).toBe(401)
  })
})

// ── Nur lesen ───────────────────────────────────────────────────────────────

describe('Rolle VIEWER', () => {
  it('darf lesen, aber den Mandanten nicht umbenennen', async () => {
    await makeViewer(luca)

    const list = await luca.client.get('/workspaces')
    expect(list.status).toBe(200)
    expect(list.body[0]).toMatchObject({ role: 'VIEWER', isCurrent: true })
    expect((await luca.client.get('/workspaces/current')).body.role).toBe('VIEWER')

    const rename = await luca.client.patch('/workspaces/current', { name: 'Uebernommen' })
    expect(rename.status).toBe(403)
    expect((await luca.client.get('/workspaces/current')).body.name).toBe(DEFAULT_WORKSPACE_NAME)
  })

  it('darf das Status-Set lesen, aber nicht ersetzen', async () => {
    const before = await statusSetOf(luca)
    await makeViewer(luca)

    expect((await luca.client.get('/status-set')).status).toBe(200)

    const attempt = await putStatusSet(luca, [
      ...asInput(before.statuses),
      { name: 'Neu', category: 'ACTIVE' },
    ])
    expect(attempt.status).toBe(403)
    expect((await statusSetOf(luca)).statuses).toHaveLength(before.statuses.length)
  })

  it('darf Aufgaben lesen, aber weder anlegen noch aendern', async () => {
    const taskId = await createTask(luca, { title: 'Vorher angelegt' })
    await makeViewer(luca)

    expect((await luca.client.get(`/tasks/${taskId}`)).status).toBe(200)
    expect((await luca.client.post('/tasks', { title: 'Neu' })).status).toBe(403)
    expect((await luca.client.patch(`/tasks/${taskId}`, { title: 'Geaendert' })).status).toBe(403)
    expect((await luca.client.delete(`/tasks/${taskId}`)).status).toBe(403)
  })

  it('darf Tags lesen, aber weder anlegen noch aendern noch loeschen', async () => {
    const tagId = await createTag(luca, { name: 'Haushalt' })
    await makeViewer(luca)

    expect((await luca.client.get('/tags')).status).toBe(200)
    expect((await luca.client.post('/tags', { name: 'Neu' })).status).toBe(403)
    expect((await luca.client.patch(`/tags/${tagId}`, { name: 'Geaendert' })).status).toBe(403)
    expect((await luca.client.delete(`/tags/${tagId}`)).status).toBe(403)

    const tags = (await luca.client.get('/tags')).body as Array<{ name: string }>
    expect(tags.map((tag) => tag.name)).toEqual(['Haushalt'])
  })
})

// ── Trennung der Mandanten ──────────────────────────────────────────────────

describe('Eingeladene Person', () => {
  let partner: TestUser

  beforeEach(async () => {
    partner = await inviteUser(harness, luca)
  })

  it('bekommt einen eigenen Mandanten mit eigenem Status-Set', async () => {
    expect(partner.workspaceId).not.toBe(luca.workspaceId)

    const workspaces = await partner.client.get('/workspaces')
    expect(workspaces.body).toHaveLength(1)
    expect(workspaces.body[0]).toMatchObject({
      id: partner.workspaceId,
      name: DEFAULT_WORKSPACE_NAME,
      role: 'OWNER',
      isCurrent: true,
    })

    const lucasSet = await statusSetOf(luca)
    const partnersSet = await statusSetOf(partner)
    expect(partnersSet.id).not.toBe(lucasSet.id)
    const lucasIds = new Set(lucasSet.statuses.map((status) => status.id))
    expect(partnersSet.statuses.some((status) => lucasIds.has(status.id))).toBe(false)
    expect(partnersSet.statuses.map((status) => status.category)).toEqual(
      lucasSet.statuses.map((status) => status.category),
    )
  })

  it('benennt nur den eigenen Mandanten um', async () => {
    await partner.client.patch('/workspaces/current', { name: 'Partner privat' })

    expect((await partner.client.get('/workspaces/current')).body.name).toBe('Partner privat')
    expect((await luca.client.get('/workspaces/current')).body.name).toBe(DEFAULT_WORKSPACE_NAME)
  })

  it('aendert mit dem eigenen Status-Set nicht das fremde', async () => {
    const before = await statusSetOf(luca)
    const own = await statusSetOf(partner)

    const replaced = await putStatusSet(
      partner,
      [...asInput(own.statuses), { name: 'Wartet', category: 'BLOCKED' }],
      'Meins',
    )
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200)

    expect(await statusSetOf(luca)).toEqual(before)
  })

  it('ueberschreibt mit einer fremden Status-Id nichts', async () => {
    const lucas = await statusSetOf(luca)
    const own = await statusSetOf(partner)
    const foreign = lucas.statuses.find((status) => status.category === 'ACTIVE')!

    // Eine unbekannte Id gilt als neuer Status — im eigenen Set.
    const replaced = await putStatusSet(partner, [
      ...asInput(own.statuses),
      { id: foreign.id, name: 'Gekapert', category: 'ACTIVE' },
    ])
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200)
    const added = (replaced.body.statuses as StatusRow[]).find((s) => s.name === 'Gekapert')!
    expect(added.id).not.toBe(foreign.id)

    expect(await statusSetOf(luca)).toEqual(lucas)
  })

  it('sieht und veraendert keine fremden Aufgaben', async () => {
    const taskId = await createTask(luca, { title: 'Lucas Aufgabe' })
    const ownTaskId = await createTask(partner, { title: 'Eigene Aufgabe' })

    expect((await partner.client.get(`/tasks/${taskId}`)).status).toBe(404)
    expect((await partner.client.get(`/tasks/${taskId}/subtasks`)).status).toBe(404)
    expect((await partner.client.patch(`/tasks/${taskId}`, { title: 'Uebernommen' })).status).toBe(
      404,
    )
    expect((await partner.client.post(`/tasks/${taskId}/complete`, {})).status).toBe(404)
    expect((await partner.client.delete(`/tasks/${taskId}`)).status).toBe(404)

    const list = await partner.client.get('/tasks')
    expect(list.status).toBe(200)
    expect((list.body.items as Array<{ id: string }>).map((task) => task.id)).toEqual([ownTaskId])
    expect(list.body.total).toBe(1)

    const lucas = await luca.client.get(`/tasks/${taskId}`)
    expect(lucas.status).toBe(200)
    expect(lucas.body.title).toBe('Lucas Aufgabe')
    expect(lucas.body.statusCategory).toBe('OPEN')
  })

  it('kann eine fremde Aufgabe weder als Elternaufgabe noch als Abhaengigkeit benutzen', async () => {
    const foreignTaskId = await createTask(luca, { title: 'Fremd' })
    const ownTaskId = await createTask(partner, { title: 'Eigene' })

    const asParent = await partner.client.post('/tasks', {
      title: 'Kind',
      parentTaskId: foreignTaskId,
    })
    expect([400, 404]).toContain(asParent.status)

    const dependency = await partner.client.post(`/tasks/${ownTaskId}/dependencies`, {
      blockedByTaskId: foreignTaskId,
    })
    expect([400, 404]).toContain(dependency.status)
  })

  it('kann weder fremde Status noch fremde Tags verwenden', async () => {
    const foreignTagId = await createTag(luca, { name: 'Haushalt' })
    const foreignStatus = (await statusesOf(luca)).ACTIVE!

    const withStatus = await partner.client.post('/tasks', {
      title: 'Mit fremdem Status',
      statusId: foreignStatus.id,
    })
    expect(withStatus.status).toBe(400)

    const withTag = await partner.client.post('/tasks', {
      title: 'Mit fremdem Tag',
      tagIds: [foreignTagId],
    })
    expect(withTag.status).toBe(404)

    const tags = await luca.client.get('/tags')
    expect(tags.body[0]).toMatchObject({ id: foreignTagId, taskCount: 0 })
  })

  it('sieht und veraendert keine fremden Termine', async () => {
    const eventId = await createEvent(luca, 'Lucas Termin')
    const ownEventId = await createEvent(partner, 'Eigener Termin')

    expect((await partner.client.get(`/events/${eventId}`)).status).toBe(404)
    expect(
      (await partner.client.patch(`/events/${eventId}`, { title: 'Uebernommen' })).status,
    ).toBe(404)
    expect(
      (await partner.client.post(`/events/${eventId}/status`, { status: 'COMPLETED' })).status,
    ).toBe(404)
    expect((await partner.client.delete(`/events/${eventId}`)).status).toBe(404)

    const list = await partner.client.get('/events')
    expect(list.status).toBe(200)
    expect((list.body.items as Array<{ id: string }>).map((event) => event.id)).toEqual([
      ownEventId,
    ])

    const lucas = await luca.client.get(`/events/${eventId}`)
    expect(lucas.status).toBe(200)
    expect(lucas.body.title).toBe('Lucas Termin')
  })

  it('sieht und veraendert keine fremden Tags', async () => {
    const tagId = await createTag(luca, { name: 'Haushalt', color: '#22C55E' })

    expect((await partner.client.get('/tags')).body).toEqual([])
    expect((await partner.client.patch(`/tags/${tagId}`, { name: 'Uebernommen' })).status).toBe(404)
    expect((await partner.client.delete(`/tags/${tagId}`)).status).toBe(404)

    // Derselbe Name ist im eigenen Mandanten frei: eindeutig nur je Mandant.
    const ownTagId = await createTag(partner, { name: 'Haushalt' })
    expect(ownTagId).not.toBe(tagId)
    expect((await partner.client.get('/tags')).body.map((tag: { id: string }) => tag.id)).toEqual([
      ownTagId,
    ])

    const lucas = (await luca.client.get('/tags')).body
    expect(lucas).toEqual([
      { id: tagId, name: 'Haushalt', color: '#22C55E', taskCount: 0, eventCount: 0 },
    ])
  })

  it('sieht und veraendert keine fremden Vorlagen', async () => {
    const templateId = await createTemplate(luca, 'Lucas Vorlage')
    const ownTemplateId = await createTemplate(partner, 'Eigene Vorlage')

    expect((await partner.client.get(`/templates/${templateId}`)).status).toBe(404)
    expect(
      (await partner.client.patch(`/templates/${templateId}`, { name: 'Uebernommen' })).status,
    ).toBe(404)
    expect((await partner.client.delete(`/templates/${templateId}`)).status).toBe(404)

    const list = await partner.client.get('/templates')
    expect(list.status).toBe(200)
    expect((list.body as Array<{ id: string }>).map((template) => template.id)).toEqual([
      ownTemplateId,
    ])

    const lucas = await luca.client.get(`/templates/${templateId}`)
    expect(lucas.status).toBe(200)
    expect(lucas.body.name).toBe('Lucas Vorlage')
  })

  it('kann aus einem fremden Objekt keine Vorlage machen', async () => {
    const foreignTaskId = await createTask(luca, { title: 'Fremd' })
    const response = await partner.client.post('/templates/from-entity', {
      entityType: 'TASK',
      entityId: foreignTaskId,
      name: 'Abgekupfert',
    })
    expect(response.status).toBe(404)
    expect((await partner.client.get('/templates')).body).toEqual([])
  })
})

// ── Tags ────────────────────────────────────────────────────────────────────

describe('Tags', () => {
  it('lehnt einen doppelten Namen ab, auch bei anderer Schreibweise', async () => {
    await createTag(luca, { name: 'Haushalt' })
    expect((await luca.client.post('/tags', { name: 'HAUSHALT' })).status).toBe(409)
  })

  it('lehnt eine ungueltige Farbe ab', async () => {
    expect((await luca.client.post('/tags', { name: 'Bunt', color: 'gruen' })).status).toBe(400)
  })

  it('faerbt eine Aufgabe in der Farbe ihres ersten Tags nach Name', async () => {
    const zebra = await createTag(luca, { name: 'Zebra', color: '#111111' })
    const apfel = await createTag(luca, { name: 'apfel', color: '#222222' })

    const untagged = await luca.client.get(`/tasks/${await createTask(luca, { title: 'Ohne' })}`)
    expect(untagged.body.color).toBeNull()

    const tagged = await luca.client.post('/tasks', { title: 'Mit', tagIds: [zebra, apfel] })
    expect(tagged.status).toBe(201)
    expect(tagged.body.color).toBe('#222222')

    // Die Farbe folgt dem Tag, sie ist nicht an der Aufgabe gespeichert.
    await luca.client.patch(`/tags/${apfel}`, { color: '#333333' })
    expect((await luca.client.get(`/tasks/${tagged.body.id}`)).body.color).toBe('#333333')

    await luca.client.delete(`/tags/${apfel}`)
    expect((await luca.client.get(`/tasks/${tagged.body.id}`)).body.color).toBe('#111111')
  })
})

// ── Status-Set ──────────────────────────────────────────────────────────────

describe('Status-Set', () => {
  it('liefert das eine Set mit allen fuenf Kategorien in Reihenfolge', async () => {
    const set = await statusSetOf(luca)
    expect(set.name).toBe('Standard')
    expect(set.statuses.map((status) => status.category)).toEqual([
      'OPEN',
      'ACTIVE',
      'BLOCKED',
      'DONE',
      'CANCELLED',
    ])
    const orders = set.statuses.map((status) => status.sortOrder)
    expect([...orders].sort((a, b) => a - b)).toEqual(orders)
  })

  it('benennt einen Status um und behaelt seine Id — Aufgaben bleiben darin', async () => {
    const set = await statusSetOf(luca)
    const active = set.statuses.find((status) => status.category === 'ACTIVE')!
    const taskId = await createTask(luca, { title: 'Laeuft' })
    await luca.client.patch(`/tasks/${taskId}`, { statusId: active.id })

    const replaced = await putStatusSet(
      luca,
      asInput(set.statuses).map((status) =>
        status.id === active.id ? { ...status, name: 'Am Laufen', color: '#0EA5E9' } : status,
      ),
      'Mein Ablauf',
    )
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200)
    expect(replaced.body.id).toBe(set.id)
    expect(replaced.body.name).toBe('Mein Ablauf')
    expect(replaced.body.statuses.map((status: StatusRow) => status.id)).toEqual(
      set.statuses.map((status) => status.id),
    )
    expect(replaced.body.statuses[1]).toMatchObject({
      id: active.id,
      name: 'Am Laufen',
      color: '#0EA5E9',
      category: 'ACTIVE',
    })

    const task = await luca.client.get(`/tasks/${taskId}`)
    expect(task.body).toMatchObject({
      statusId: active.id,
      statusName: 'Am Laufen',
      statusColor: '#0EA5E9',
    })
  })

  it('fuegt einen Status an der gewuenschten Stelle hinzu', async () => {
    const set = await statusSetOf(luca)
    const input = asInput(set.statuses)
    const replaced = await putStatusSet(luca, [
      input[0]!,
      input[1]!,
      { name: 'In Pruefung', color: '#A855F7', category: 'ACTIVE' },
      ...input.slice(2),
    ])
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200)

    const statuses = replaced.body.statuses as StatusRow[]
    expect(statuses.map((status) => status.name)).toEqual([
      'Offen',
      'In Arbeit',
      'In Pruefung',
      'Blockiert',
      'Erledigt',
      'Abgebrochen',
    ])
    const added = statuses[2]!
    expect(added.id).toBeTruthy()
    expect(set.statuses.some((status) => status.id === added.id)).toBe(false)
    expect(added).toMatchObject({ color: '#A855F7', category: 'ACTIVE' })
    expect(statuses.map((status) => status.sortOrder)).toEqual(
      [...statuses.map((status) => status.sortOrder)].sort((a, b) => a - b),
    )

    // Der neue Status ist sofort benutzbar.
    const taskId = await createTask(luca, { title: 'Zur Pruefung' })
    const moved = await luca.client.patch(`/tasks/${taskId}`, { statusId: added.id })
    expect(moved.status, JSON.stringify(moved.body)).toBe(200)
    expect(moved.body.statusName).toBe('In Pruefung')
  })

  it('verschiebt Aufgaben eines entfernten Status auf einen der gleichen Kategorie', async () => {
    const set = await statusSetOf(luca)
    const active = set.statuses.find((status) => status.category === 'ACTIVE')!
    const withReview = await putStatusSet(luca, [
      ...asInput(set.statuses),
      { name: 'In Pruefung', category: 'ACTIVE' },
    ])
    const review = (withReview.body.statuses as StatusRow[]).find((s) => s.name === 'In Pruefung')!

    const taskId = await createTask(luca, { title: 'Wird geprueft' })
    const otherId = await createTask(luca, { title: 'Bleibt offen' })
    await luca.client.patch(`/tasks/${taskId}`, { statusId: review.id })
    // Auch eine Aufgabe im Papierkorb braucht danach einen gueltigen Status.
    const trashedId = await createTask(luca, { title: 'Im Papierkorb' })
    await luca.client.patch(`/tasks/${trashedId}`, { statusId: review.id })
    expect((await luca.client.delete(`/tasks/${trashedId}`)).status).toBe(204)

    const without = await putStatusSet(luca, asInput(set.statuses))
    expect(without.status, JSON.stringify(without.body)).toBe(200)
    expect((without.body.statuses as StatusRow[]).map((status) => status.id)).toEqual(
      set.statuses.map((status) => status.id),
    )

    const task = await luca.client.get(`/tasks/${taskId}`)
    expect(task.body).toMatchObject({
      statusId: active.id,
      statusName: 'In Arbeit',
      statusCategory: 'ACTIVE',
    })
    expect((await luca.client.get(`/tasks/${otherId}`)).body.statusCategory).toBe('OPEN')

    const [trashed] = await harness.dataSource.query<Array<{ status_id: string }>>(
      `SELECT status_id FROM tasks WHERE id = $1`,
      [trashedId],
    )
    expect(trashed!.status_id).toBe(active.id)
  })

  it('verschiebt auf einen offenen Status, wenn die Kategorie ganz wegfaellt', async () => {
    const set = await statusSetOf(luca)
    const open = set.statuses.find((status) => status.category === 'OPEN')!
    const blocked = set.statuses.find((status) => status.category === 'BLOCKED')!
    const taskId = await createTask(luca, { title: 'Haengt' })
    await luca.client.patch(`/tasks/${taskId}`, { statusId: blocked.id })

    const replaced = await putStatusSet(
      luca,
      asInput(set.statuses).filter((status) => status.id !== blocked.id),
    )
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200)
    expect(replaced.body.statuses).toHaveLength(4)

    const task = await luca.client.get(`/tasks/${taskId}`)
    expect(task.body).toMatchObject({ statusId: open.id, statusCategory: 'OPEN' })
  })

  it('tauscht die Namen zweier Status in einem Aufruf', async () => {
    const set = await statusSetOf(luca)
    const open = set.statuses.find((status) => status.category === 'OPEN')!
    const active = set.statuses.find((status) => status.category === 'ACTIVE')!

    const replaced = await putStatusSet(
      luca,
      asInput(set.statuses).map((status) =>
        status.id === open.id
          ? { ...status, name: active.name }
          : status.id === active.id
            ? { ...status, name: open.name }
            : status,
      ),
    )
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200)

    const statuses = replaced.body.statuses as StatusRow[]
    expect(statuses.find((status) => status.id === open.id)).toMatchObject({
      name: 'In Arbeit',
      category: 'OPEN',
    })
    expect(statuses.find((status) => status.id === active.id)).toMatchObject({
      name: 'Offen',
      category: 'ACTIVE',
    })
  })

  it('vergibt den Namen eines entfernten Status gleich wieder', async () => {
    const set = await statusSetOf(luca)
    const blocked = set.statuses.find((status) => status.category === 'BLOCKED')!

    const replaced = await putStatusSet(luca, [
      ...asInput(set.statuses).filter((status) => status.id !== blocked.id),
      { name: 'Blockiert', category: 'BLOCKED' },
    ])
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200)
    const reused = (replaced.body.statuses as StatusRow[]).find((s) => s.name === 'Blockiert')!
    expect(reused.id).not.toBe(blocked.id)
  })

  it('setzt das Erledigt-Datum, wenn ein Status zur Kategorie DONE wechselt', async () => {
    const set = await statusSetOf(luca)
    const active = set.statuses.find((status) => status.category === 'ACTIVE')!
    const taskId = await createTask(luca, { title: 'Fast fertig' })
    await luca.client.patch(`/tasks/${taskId}`, { statusId: active.id })
    expect((await luca.client.get(`/tasks/${taskId}`)).body.completedAt).toBeNull()

    const replaced = await putStatusSet(
      luca,
      asInput(set.statuses).map((status) =>
        status.id === active.id ? { ...status, category: 'DONE' } : status,
      ),
    )
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200)

    const task = await luca.client.get(`/tasks/${taskId}`)
    expect(task.body.statusCategory).toBe('DONE')
    expect(task.body.completedAt).not.toBeNull()
  })

  it('lehnt eine doppelte Id im Aufruf ab', async () => {
    const set = await statusSetOf(luca)
    const open = set.statuses.find((status) => status.category === 'OPEN')!

    const response = await putStatusSet(luca, [
      ...asInput(set.statuses),
      { id: open.id, name: 'Nochmals offen', category: 'OPEN' },
    ])
    expect(response.status).toBe(400)
    expect(await statusSetOf(luca)).toEqual(set)
  })

  it('verlangt mindestens je einen Status der Kategorien OPEN und DONE', async () => {
    const set = await statusSetOf(luca)

    const withoutDone = await putStatusSet(
      luca,
      asInput(set.statuses).filter((status) => status.category !== 'DONE'),
    )
    expect(withoutDone.status).toBe(400)
    expect(String(withoutDone.body.message)).toContain('Erledigt')

    const withoutOpen = await putStatusSet(
      luca,
      asInput(set.statuses).filter((status) => status.category !== 'OPEN'),
    )
    expect(withoutOpen.status).toBe(400)
    expect(String(withoutOpen.body.message)).toContain('Offen')

    expect(await statusSetOf(luca)).toEqual(set)
  })

  it('lehnt doppelte Statusnamen ab, auch bei anderer Schreibweise', async () => {
    const set = await statusSetOf(luca)
    const response = await putStatusSet(luca, [
      ...asInput(set.statuses),
      { name: ' offen ', category: 'ACTIVE' },
    ])
    expect(response.status).toBe(400)
  })

  it('lehnt eine leere Liste, eine ungueltige Kategorie und einen leeren Namen ab', async () => {
    expect((await putStatusSet(luca, [])).status).toBe(400)
    expect(
      (
        await putStatusSet(luca, [
          { name: 'Offen', category: 'OPEN' },
          { name: 'Fertig', category: 'FERTIG' },
        ])
      ).status,
    ).toBe(400)
    expect(
      (
        await putStatusSet(
          luca,
          [
            { name: 'Offen', category: 'OPEN' },
            { name: 'Fertig', category: 'DONE' },
          ],
          '',
        )
      ).status,
    ).toBe(400)
  })
})
