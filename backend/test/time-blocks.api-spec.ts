import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFirstUser, createTag, createTask, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Zeitblöcke über die API.
 *
 * Der Kern ist nicht das Anlegen, sondern die Wirkung: ein Zeitblock zählt
 * wie ein Termin in die Auslastung. Ohne das wäre ein voller Arbeitstag ohne
 * Termine ein leerer Tag, und die Überlastungswarnung sagte nichts.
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

/** Der 01.09.2026 ist ein Dienstag; Ortszeit ist Sommerzeit (+02:00). */
const DIENSTAG = '2026-09-01'
const at = (time: string): string => new Date(`${DIENSTAG}T${time}:00+02:00`).toISOString()

describe('Anlegen und Ändern', () => {
  it('legt einen Block an und spiegelt die Aufgabe mit', async () => {
    const taskId = await createTask(luca, { title: 'Steuererklärung' })
    const response = await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('09:00'),
      endsAt: at('11:00'),
    })

    expect(response.status).toBe(201)
    expect(response.body).toMatchObject({
      taskId,
      title: 'Steuererklärung',
      instanceKey: null,
      // Ohne Tag an der Aufgabe gibt es keine Farbe — die Oberflaeche zeichnet neutral.
      color: null,
      isDone: false,
    })
    expect(response.body).not.toHaveProperty('projectId')
  })

  it('traegt die Farbe des alphabetisch ersten Tags der Aufgabe', async () => {
    const zuletzt = await createTag(luca, { name: 'Zahlungen', color: '#DC2626' })
    const zuerst = await createTag(luca, { name: 'buero', color: '#16A34A' })
    const taskId = await createTask(luca, { title: 'Steuererklärung', tagIds: [zuletzt, zuerst] })
    const created = await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('09:00'),
      endsAt: at('11:00'),
    })
    expect(created.status).toBe(201)
    expect(created.body.color).toBe('#16A34A')

    // Die Farbe ist gerechnet, nicht kopiert: sie folgt dem Tag.
    await luca.client.patch(`/tags/${zuerst}`, { color: '#9333EA' })
    expect((await luca.client.get(`/time-blocks/${created.body.id}`)).body.color).toBe('#9333EA')

    const response = await luca.client.get(`/calendar/window?from=${DIENSTAG}&to=${DIENSTAG}`)
    expect(response.body.timeBlocks[0].color).toBe('#9333EA')
  })

  // Die Summe der Bloecke ist die Bruecke zur Ist-Dauer: sie belegt nicht nur
  // den Kalender, sie ist auch der Vorschlag im Abhak-Dialog.
  it('summiert die Bloecke an der Aufgabe', async () => {
    const taskId = await createTask(luca, { title: 'Steuererklärung' })
    await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('09:00'),
      endsAt: at('11:00'),
    })
    await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('14:00'),
      endsAt: at('14:30'),
    })

    const task = await luca.client.get(`/tasks/${taskId}`)
    expect(task.body.plannedMinutes).toBe(150)
    expect(task.body.suggestedActualDurationMinutes).toBe(150)

    const completed = await luca.client.post(`/tasks/${taskId}/complete`, {
      actualDurationMinutes: task.body.suggestedActualDurationMinutes,
    })
    expect(completed.body.actualDurationMinutes).toBe(150)
  })

  it('meldet eine Aufgabe ohne Block als ungeplant', async () => {
    const taskId = await createTask(luca, { title: 'Noch nichts geplant' })
    const task = await luca.client.get(`/tasks/${taskId}`)
    expect(task.body.plannedMinutes).toBe(0)
    expect(task.body.suggestedActualDurationMinutes).toBeNull()
  })

  it('verschiebt einen Block', async () => {
    const taskId = await createTask(luca, { title: 'Steuererklärung' })
    const created = await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('09:00'),
      endsAt: at('11:00'),
    })

    const moved = await luca.client.patch(`/time-blocks/${created.body.id}`, {
      startsAt: at('14:00'),
      endsAt: at('16:00'),
    })
    expect(moved.status).toBe(200)
    expect(moved.body.startsAt).toBe(at('14:00'))
  })

  it('ändert nur die Grösse, wenn nur ein Ende gesetzt wird', async () => {
    const taskId = await createTask(luca, { title: 'Steuererklärung' })
    const created = await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('09:00'),
      endsAt: at('11:00'),
    })

    const resized = await luca.client.patch(`/time-blocks/${created.body.id}`, {
      endsAt: at('12:00'),
    })
    expect(resized.body.startsAt).toBe(at('09:00'))
    expect(resized.body.endsAt).toBe(at('12:00'))
  })

  it('lehnt einen Block ab, der vor seinem Beginn endet', async () => {
    const taskId = await createTask(luca, { title: 'Steuererklärung' })
    const response = await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('11:00'),
      endsAt: at('09:00'),
    })
    expect(response.status).toBe(400)
  })

  it('lehnt einen Block ohne Dauer ab', async () => {
    const taskId = await createTask(luca, { title: 'Steuererklärung' })
    const response = await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('09:00'),
      endsAt: at('09:00'),
    })
    expect(response.status).toBe(400)
  })

  it('entfernt einen Block endgültig statt in den Papierkorb', async () => {
    const taskId = await createTask(luca, { title: 'Steuererklärung' })
    const created = await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('09:00'),
      endsAt: at('11:00'),
    })

    expect((await luca.client.delete(`/time-blocks/${created.body.id}`)).status).toBe(204)
    expect((await luca.client.get(`/time-blocks/${created.body.id}`)).status).toBe(404)
    expect((await luca.client.get('/trash')).body).toHaveLength(0)
  })
})

describe('Wirkung im Kalender', () => {
  it('zählt einen Zeitblock wie einen Termin in die Auslastung', async () => {
    const taskId = await createTask(luca, { title: 'Steuererklärung' })
    await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('09:00'),
      endsAt: at('11:00'),
    })

    const response = await luca.client.get(`/calendar/window?from=${DIENSTAG}&to=${DIENSTAG}`)
    expect(response.body.timeBlocks).toHaveLength(1)
    expect(response.body.days[0].occupiedMinutes).toBe(120)
  })

  it('zählt einen Block unter einem Termin nicht doppelt', async () => {
    const taskId = await createTask(luca, { title: 'Steuererklärung' })
    await luca.client.post('/events', {
      title: 'Workshop',
      startsAt: at('09:00'),
      endsAt: at('12:00'),
    })
    await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('10:00'),
      endsAt: at('11:00'),
    })

    const response = await luca.client.get(`/calendar/window?from=${DIENSTAG}&to=${DIENSTAG}`)
    // Vereinigungsmenge: der Block liegt vollstaendig im Termin.
    expect(response.body.days[0].occupiedMinutes).toBe(180)
  })

  it('löst mit hinterlegter Obergrenze eine Überlastung aus', async () => {
    const taskId = await createTask(luca, { title: 'Steuererklärung' })
    // Dienstag ist ISO-Wochentag 2.
    await luca.client.put('/capacity/global', { slots: [{ weekday: 2, minutes: 60 }] })
    await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('09:00'),
      endsAt: at('11:00'),
    })

    const response = await luca.client.get(`/calendar/window?from=${DIENSTAG}&to=${DIENSTAG}`)
    expect(response.body.days[0]).toMatchObject({
      capacityMinutes: 60,
      occupiedMinutes: 120,
      isOverloaded: true,
    })
  })

  it('beachtet den Tagfilter der Fensterabfrage', async () => {
    const haushalt = await createTag(luca, { name: 'Haushalt' })
    const ohneTag = await createTask(luca, { title: 'Steuererklärung' })
    const mitTag = await createTask(luca, { title: 'Putzen', tagIds: [haushalt] })
    await luca.client.post('/time-blocks', {
      taskId: ohneTag,
      startsAt: at('09:00'),
      endsAt: at('11:00'),
    })
    await luca.client.post('/time-blocks', {
      taskId: mitTag,
      startsAt: at('14:00'),
      endsAt: at('15:00'),
    })

    const response = await luca.client.get(
      `/calendar/window?from=${DIENSTAG}&to=${DIENSTAG}&tagIds=${haushalt}`,
    )
    // Gefiltert wird wie bei Terminen und Faelligkeiten: nur der Block der
    // Aufgabe mit dem Tag „Haushalt" bleibt — und nur er zaehlt in die Auslastung.
    expect(response.body.timeBlocks.map((b: { title: string }) => b.title)).toEqual(['Putzen'])
    expect(response.body.days[0].occupiedMinutes).toBe(60)
  })

  it('ignoriert einen unbekannten Parameter projectIds', async () => {
    const taskId = await createTask(luca, { title: 'Steuererklärung' })
    await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('09:00'),
      endsAt: at('11:00'),
    })

    const response = await luca.client.get(
      `/calendar/window?from=${DIENSTAG}&to=${DIENSTAG}&projectIds=00000000-0000-4000-8000-000000000000`,
    )
    // Projekte gibt es nicht mehr; ein alter Parameter filtert nichts weg.
    expect(response.status).toBe(200)
    expect(response.body.timeBlocks).toHaveLength(1)
  })

  it('verschwindet mit der gelöschten Aufgabe', async () => {
    const taskId = await createTask(luca, { title: 'Steuererklärung' })
    await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('09:00'),
      endsAt: at('11:00'),
    })
    await luca.client.delete(`/tasks/${taskId}`)

    const response = await luca.client.get(`/calendar/window?from=${DIENSTAG}&to=${DIENSTAG}`)
    // Die Aufgabe liegt im Papierkorb; ihre geplante Zeit darf nicht weiter
    // gegen die Auslastung zaehlen.
    expect(response.body.timeBlocks).toHaveLength(0)
    expect(response.body.days[0].occupiedMinutes).toBe(0)
  })
})

describe('Mandantengrenze', () => {
  it('lässt keinen Block an einer fremden Aufgabe anlegen', async () => {
    const mara = await inviteUser(harness, luca, { email: 'mara@example.com' })
    const fremd = await createTask(mara, { title: 'Maras Aufgabe' })

    const response = await luca.client.post('/time-blocks', {
      taskId: fremd,
      startsAt: at('09:00'),
      endsAt: at('11:00'),
    })
    expect(response.status).toBe(404)
  })

  it('gibt einen fremden Block als nicht vorhanden aus', async () => {
    const mara = await inviteUser(harness, luca, { email: 'mara@example.com' })
    const taskId = await createTask(luca, { title: 'Steuererklärung' })
    const created = await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('09:00'),
      endsAt: at('11:00'),
    })
    const id = created.body.id as string

    expect((await mara.client.get(`/time-blocks/${id}`)).status).toBe(404)
    expect((await mara.client.patch(`/time-blocks/${id}`, { endsAt: at('12:00') })).status).toBe(
      404,
    )
    expect((await mara.client.delete(`/time-blocks/${id}`)).status).toBe(404)

    const window = await mara.client.get(`/calendar/window?from=${DIENSTAG}&to=${DIENSTAG}`)
    expect(window.body.timeBlocks).toHaveLength(0)
    expect(window.body.days[0].occupiedMinutes).toBe(0)

    // Lucas Block ist unberuehrt.
    expect((await luca.client.get(`/time-blocks/${id}`)).body.endsAt).toBe(at('11:00'))
  })
})

describe('Nur-Lese-Rolle', () => {
  it('lässt eine lesende Person Blöcke sehen, aber nicht planen', async () => {
    const taskId = await createTask(luca, { title: 'Putzen' })
    const created = await luca.client.post('/time-blocks', {
      taskId,
      startsAt: at('09:00'),
      endsAt: at('11:00'),
    })
    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`,
      [luca.userId],
    )

    expect((await luca.client.get(`/time-blocks/${created.body.id}`)).status).toBe(200)
    expect(
      (
        await luca.client.post('/time-blocks', {
          taskId,
          startsAt: at('14:00'),
          endsAt: at('15:00'),
        })
      ).status,
    ).toBe(403)
    expect(
      (await luca.client.patch(`/time-blocks/${created.body.id}`, { endsAt: at('12:00') })).status,
    ).toBe(403)
    expect((await luca.client.delete(`/time-blocks/${created.body.id}`)).status).toBe(403)
  })
})
