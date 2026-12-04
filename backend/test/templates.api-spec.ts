import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFirstUser, createTag, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Vorlagen über die API.
 *
 * Eine Vorlage ist ein halb ausgefülltes Formular für **ein** Objekt. Geprüft
 * wird der ganze Weg: anlegen, als Grundlage eines neuen Objekts benutzen,
 * und dass das gespeicherte Objekt die Werte trägt — dazu die Grenzen:
 * Mandantentrennung, Leserecht und was eine Vorlage nicht tragen darf.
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

async function vorlage(user: TestUser, body: Record<string, unknown>) {
  const response = await user.client.post('/templates', body)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body as {
    id: string
    name: string
    entityType: 'TASK' | 'EVENT'
    items: Array<{ position: number; entityType: string; payload: Record<string, unknown> }>
  }
}

describe('Anlegen und Benutzen', () => {
  it('legt eine Termin-Vorlage an und liefert genau ein Element', async () => {
    const coiffeur = await vorlage(luca, {
      name: 'Coiffeur',
      entityType: 'EVENT',
      payload: {
        title: 'Coiffeur',
        location: 'Salon Meier',
        travelBeforeMinutes: 15,
        durationMinutes: 60,
      },
    })

    expect(coiffeur).toMatchObject({ name: 'Coiffeur', entityType: 'EVENT' })
    expect(coiffeur).not.toHaveProperty('projectId')
    expect(coiffeur.items).toHaveLength(1)
    expect(coiffeur.items[0]).toMatchObject({
      position: 0,
      entityType: 'EVENT',
      payload: {
        title: 'Coiffeur',
        location: 'Salon Meier',
        travelBeforeMinutes: 15,
        durationMinutes: 60,
      },
    })
  })

  // Der eigentliche Zweck: das gespeicherte Objekt trägt die Werte der Vorlage.
  it('ergibt, als Grundlage benutzt, ein Objekt mit den Werten der Vorlage', async () => {
    const tag = await luca.client.post('/tags', { name: 'Haushalt' })
    const steuer = await vorlage(luca, {
      name: 'Steuererklärung',
      entityType: 'TASK',
      payload: {
        title: 'Steuererklärung ausfüllen',
        priority: 'HIGH',
        estimatedDurationMinutes: 180,
        tagIds: [tag.body.id],
      },
    })

    const task = await luca.client.post('/tasks', { ...steuer.items[0]!.payload })
    expect(task.status, JSON.stringify(task.body)).toBe(201)
    expect(task.body).toMatchObject({
      title: 'Steuererklärung ausfüllen',
      priority: 'HIGH',
      estimatedDurationMinutes: 180,
      tagIds: [tag.body.id],
    })
  })

  it('lässt feste Daten und den Status aus einer Aufgaben-Vorlage weg', async () => {
    const t = await vorlage(luca, {
      name: 'Ablesen',
      entityType: 'TASK',
      payload: { title: 'Zähler ablesen', latestEndAt: '2026-12-31T12:00:00.000Z' },
    })
    expect(t.items[0]!.payload).toEqual({ title: 'Zähler ablesen' })
  })

  it('weist einen Namen, den es für diese Art schon gibt, mit 409 ab — ohne Gross/Klein', async () => {
    await vorlage(luca, { name: 'Arzt', entityType: 'EVENT', payload: {} })
    const zweite = await luca.client.post('/templates', {
      name: 'ARZT',
      entityType: 'EVENT',
      payload: {},
    })
    expect(zweite.status).toBe(409)
    expect(zweite.body.message).toContain('Arzt'.toUpperCase())
  })

  it('erlaubt denselben Namen für Aufgabe und Termin', async () => {
    await vorlage(luca, { name: 'Arzt', entityType: 'EVENT', payload: {} })
    await vorlage(luca, { name: 'Arzt', entityType: 'TASK', payload: {} })
  })

  // Genau ein Element ist eine Grenze der ersten Fassung — ein Rumpf, der
  // mehrere Elemente mitschickt, hat keine `payload` und scheitert lesbar.
  it('weist zwei Elemente mit 400 und deutscher Meldung ab', async () => {
    const response = await luca.client.post('/templates', {
      name: 'Ablauf',
      entityType: 'TASK',
      items: [{ payload: { title: 'Eins' } }, { payload: { title: 'Zwei' } }],
    })
    expect(response.status).toBe(400)
    expect(response.body.message).toBe('Die übermittelten Daten sind ungültig.')
  })

  it('weist einen Tag aus einem fremden Mandanten ab', async () => {
    const partner = await inviteUser(harness, luca)
    const fremd = await partner.client.post('/tags', { name: 'Fremd' })
    const response = await luca.client.post('/templates', {
      name: 'Mit Fremdtag',
      entityType: 'TASK',
      payload: { tagIds: [fremd.body.id] },
    })
    expect(response.status).toBe(404)
  })
})

describe('Liste und Sichtbarkeit', () => {
  it('liefert alle Vorlagen des Mandanten, nach Art filterbar', async () => {
    await vorlage(luca, { name: 'Überall', entityType: 'TASK', payload: {} })
    await vorlage(luca, { name: 'Haushalt', entityType: 'TASK', payload: {} })
    await vorlage(luca, { name: 'Termin', entityType: 'EVENT', payload: {} })

    const aufgaben = await luca.client.get('/templates?entityType=TASK')
    expect(aufgaben.status).toBe(200)
    expect((aufgaben.body as Array<{ name: string }>).map((t) => t.name).sort()).toEqual([
      'Haushalt',
      'Überall',
    ])

    const termine = await luca.client.get('/templates?entityType=EVENT')
    expect((termine.body as Array<{ name: string }>).map((t) => t.name)).toEqual(['Termin'])

    const alle = await luca.client.get('/templates')
    expect(alle.body).toHaveLength(3)
  })

  // 404 statt 403: die blosse Existenz fremder Daten ist schon eine Information.
  it('zeigt fremde Vorlagen weder in der Liste noch einzeln', async () => {
    const partner = await inviteUser(harness, luca)
    const fremd = await vorlage(partner, { name: 'Geheim', entityType: 'TASK', payload: {} })

    expect((await luca.client.get('/templates')).body).toEqual([])
    expect((await luca.client.get(`/templates/${fremd.id}`)).status).toBe(404)
    expect((await luca.client.patch(`/templates/${fremd.id}`, { name: 'Meins' })).status).toBe(404)
    expect((await luca.client.delete(`/templates/${fremd.id}`)).status).toBe(404)
  })

  it('laesst eine Person mit Leserecht Vorlagen sehen, aber nicht anlegen oder aendern', async () => {
    const t = await vorlage(luca, { name: 'Bestehend', entityType: 'TASK', payload: {} })
    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE workspace_id = $1 AND user_id = $2`,
      [luca.workspaceId, luca.userId],
    )

    expect((await luca.client.get('/templates')).body).toHaveLength(1)
    expect((await luca.client.get(`/templates/${t.id}`)).status).toBe(200)
    expect(
      (await luca.client.post('/templates', { name: 'Neu', entityType: 'TASK', payload: {} }))
        .status,
    ).toBe(403)
    expect((await luca.client.patch(`/templates/${t.id}`, { name: 'Anders' })).status).toBe(403)
    expect((await luca.client.delete(`/templates/${t.id}`)).status).toBe(403)
  })
})

describe('Ändern und Löschen', () => {
  it('ersetzt die Werte als Ganzes und prüft sie gegen die Objektart', async () => {
    const t = await vorlage(luca, {
      name: 'Arzt',
      entityType: 'EVENT',
      payload: { title: 'Arzt', travelBeforeMinutes: 30 },
    })

    const geaendert = await luca.client.patch(`/templates/${t.id}`, {
      payload: { title: 'Hausarzt', durationMinutes: 30 },
    })
    expect(geaendert.status, JSON.stringify(geaendert.body)).toBe(200)
    expect(geaendert.body.items[0].payload).toEqual({ title: 'Hausarzt', durationMinutes: 30 })

    const falsch = await luca.client.patch(`/templates/${t.id}`, {
      payload: { status: 'COMPLETED' },
    })
    expect(falsch.status).toBe(400)
    expect(falsch.body.errors[0].path).toBe('payload.status')
  })

  it('schreibt Änderungen in den Verlauf', async () => {
    const t = await vorlage(luca, { name: 'Alt', entityType: 'TASK', payload: {} })
    await luca.client.patch(`/templates/${t.id}`, { name: 'Neu', payload: { title: 'x' } })

    const rows = await harness.dataSource.query<
      Array<{ action: string; changes: Array<{ field: string }> }>
    >(
      `SELECT action, changes FROM activity_log WHERE entity_type = 'TEMPLATE' AND entity_id = $1
        ORDER BY created_at`,
      [t.id],
    )
    expect(rows.map((r) => r.action)).toEqual(['created', 'updated'])
    expect(rows[1]!.changes.map((c) => c.field).sort()).toEqual(['name', 'payload'])
  })

  it('löscht weich — der Name wird wieder frei, die Zeile bleibt', async () => {
    const t = await vorlage(luca, { name: 'Weg', entityType: 'TASK', payload: {} })
    const deleted = await luca.client.delete(`/templates/${t.id}`)
    expect(deleted.status).toBe(204)

    expect((await luca.client.get(`/templates/${t.id}`)).status).toBe(404)
    expect((await luca.client.get('/templates')).body).toEqual([])
    await vorlage(luca, { name: 'Weg', entityType: 'TASK', payload: {} })

    const row = await harness.dataSource.query<Array<{ deleted_at: Date | null }>>(
      'SELECT deleted_at FROM templates WHERE id = $1',
      [t.id],
    )
    expect(row[0]!.deleted_at).not.toBeNull()
  })
})

describe('Aus bestehendem Objekt', () => {
  it('übernimmt aus einem Termin die Länge statt der Zeiten', async () => {
    const event = await luca.client.post('/events', {
      title: 'Coiffeur',
      location: 'Salon Meier',
      startsAt: '2026-11-04T13:00:00.000Z',
      endsAt: '2026-11-04T14:30:00.000Z',
      travelBeforeMinutes: 15,
    })
    expect(event.status, JSON.stringify(event.body)).toBe(201)

    const response = await luca.client.post('/templates/from-entity', {
      entityType: 'EVENT',
      entityId: event.body.id,
      name: 'Coiffeur',
    })
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    const payload = response.body.items[0].payload
    // Genau das — ohne Zeiten, und ohne Vorgaben wie „geplant" oder „nicht
    // ganztägig", die beim Anwenden nur Gewähltes zurücksetzen würden.
    expect(payload).toEqual({
      title: 'Coiffeur',
      location: 'Salon Meier',
      travelBeforeMinutes: 15,
      durationMinutes: 90,
    })
  })

  it('übernimmt aus einer Aufgabe keine Daten', async () => {
    const task = await luca.client.post('/tasks', {
      title: 'Offerte schreiben',
      priority: 'MEDIUM',
      estimatedDurationMinutes: 45,
      latestEndAt: '2026-10-01T10:00:00.000Z',
    })
    const response = await luca.client.post('/templates/from-entity', {
      entityType: 'TASK',
      entityId: task.body.id,
      name: 'Offerte',
    })
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    // Ohne Daten und ohne leere Werte (Beschreibung, Zuständig, Tags).
    expect(response.body.items[0].payload).toEqual({
      title: 'Offerte schreiben',
      priority: 'MEDIUM',
      estimatedDurationMinutes: 45,
    })
  })

  it('meldet ein fremdes Objekt mit 404', async () => {
    const partner = await inviteUser(harness, luca)
    const fremd = await partner.client.post('/tasks', { title: 'Privat' })
    const response = await luca.client.post('/templates/from-entity', {
      entityType: 'TASK',
      entityId: fremd.body.id,
      name: 'Geklaut',
    })
    expect(response.status).toBe(404)
  })

  it('übernimmt aus einer Aufgabe ihre Tags', async () => {
    const tag = await createTag(luca, { name: 'Büro' })
    const task = await luca.client.post('/tasks', { title: 'Ablage', tagIds: [tag] })
    const response = await luca.client.post('/templates/from-entity', {
      entityType: 'TASK',
      entityId: task.body.id,
      name: 'Ablage',
    })
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    expect(response.body.items[0].payload).toEqual({ title: 'Ablage', tagIds: [tag] })
  })
})
