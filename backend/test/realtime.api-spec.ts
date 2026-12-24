import { realtimeEventSchema } from '@planner/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AutomationDispatcher } from '../src/automation/automation-dispatcher.service'
import { createFirstUser, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'
import { alleStroemeSchliessen, strom, type SseEvent, type Strom } from './sse'

/**
 * Der Live-Strom (`GET /stream`) über echte HTTP-Verbindungen.
 *
 * Geprüft wird ohne Browser — der Browser-Bereich kann keine Tieflinks, und
 * ein Strom lässt sich mit `fetch` genauer beobachten als in einer Oberfläche.
 */
let harness: ApiHarness
let luca: TestUser

beforeAll(async () => {
  harness = await startApiHarness()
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

const oeffnen = (user: TestUser | null, headers: Record<string, string> = {}) =>
  strom(harness, user, headers)

const aenderung = (entityId: string, op?: string) => (event: SseEvent) =>
  event.event === 'change' &&
  (event.data as { entity_id: string; op: string }).entity_id === entityId &&
  (op === undefined || (event.data as { op: string }).op === op)

/**
 * Macht eine eingeladene Person zum Mitglied in Lucas Mandanten und meldet sie
 * neu an, damit ihre Sitzung dort arbeitet.
 *
 * Über die API entsteht so etwas heute nicht — jede eingeladene Person hat
 * ihren eigenen Mandanten. Der Live-Strom stellt aber an alle Mitglieder des
 * Mandanten zu, und genau das soll geprüft werden. Die Anmeldung nimmt die
 * älteste Mitgliedschaft, deshalb das frühe Datum.
 */
async function mitgliedBeiLuca(user: TestUser): Promise<void> {
  await harness.dataSource.query(
    `INSERT INTO workspace_members (workspace_id, user_id, role, created_at)
     VALUES ($1, $2, 'MEMBER', '2000-01-01T00:00:00Z')`,
    [luca.workspaceId, user.userId],
  )
  const login = await user.client.post('/auth/login', {
    email: user.email,
    password: 'noch-ein-langes-pw',
  })
  expect(login.status, JSON.stringify(login.body)).toBe(200)
  expect(login.body.workspaceId).toBe(luca.workspaceId)
}

/** Wartet kurz und stellt sicher, dass nichts Passendes kam. */
async function nichts(s: Strom, predicate: (event: SseEvent) => boolean): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 400))
  expect(s.events.filter(predicate)).toEqual([])
}

describe('Verbinden', () => {
  it('öffnet einen Ereignisstrom und nennt zuerst die Sitzung', async () => {
    const s = await oeffnen(luca)
    expect(s.status).toBe(200)
    expect(s.contentType).toContain('text/event-stream')

    const hello = await s.waitFor((event) => event.event === 'hello')
    expect(hello.data).toEqual({ sessionId: expect.any(String), bootId: expect.any(String) })
    expect(hello.id).toMatch(/^[0-9a-f-]+:1$/)
    expect(s.raw()).toContain('retry: 3000')
  })

  it('lässt ohne Anmeldung niemanden zu', async () => {
    const s = await oeffnen(null)
    expect(s.status).toBe(401)
  })

  // Ohne Wiedergabepuffer ist jede Wiederverbindung eine mögliche Lücke.
  it('verlangt nach einer Wiederverbindung ein Neuladen', async () => {
    const s = await oeffnen(luca, { 'Last-Event-ID': 'alt:17' })
    await s.waitFor((event) => event.event === 'resync')
  })
})

describe('Zustellen', () => {
  it('bringt eine Änderung in beide Fenster desselben Benutzers — nur als Zeiger', async () => {
    const eins = await oeffnen(luca)
    const zwei = await oeffnen(luca)
    await eins.waitFor((e) => e.event === 'hello')
    await zwei.waitFor((e) => e.event === 'hello')

    const task = await luca.client.post('/tasks', { title: 'Geheimer Titel' })
    const ankunft = await eins.waitFor(aenderung(task.body.id, 'created'))
    await zwei.waitFor(aenderung(task.body.id, 'created'))

    // Nie Inhalte, nur die fünf Felder — ein Feld zu viel ist ein Fehler.
    expect(realtimeEventSchema.safeParse(ankunft.data).success).toBe(true)
    expect(JSON.stringify(ankunft.data)).not.toContain('Geheimer Titel')
    expect(ankunft.data).toEqual({
      entity_type: 'TASK',
      entity_id: task.body.id,
      op: 'created',
      workspace_id: luca.workspaceId,
    })
  })

  it('stellt nur Mitgliedern desselben Mandanten zu', async () => {
    const fremd = await inviteUser(harness, luca, { email: 'fremd@test.local' })
    const mitglied = await inviteUser(harness, luca, { email: 'mitglied@test.local' })
    await mitgliedBeiLuca(mitglied)

    const beiLuca = await oeffnen(luca)
    const beimFremden = await oeffnen(fremd)
    const beimMitglied = await oeffnen(mitglied)
    for (const offen of [beiLuca, beimFremden, beimMitglied])
      await offen.waitFor((e) => e.event === 'hello')

    const task = await luca.client.post('/tasks', { title: 'Im Mandanten' })
    await beiLuca.waitFor(aenderung(task.body.id))
    const ankunft = await beimMitglied.waitFor(aenderung(task.body.id))
    expect(ankunft.data).toMatchObject({ workspace_id: luca.workspaceId })
    await nichts(beimFremden, aenderung(task.body.id))
  })

  it('trägt Änderungen eines fremden Mandanten nicht herüber', async () => {
    const fremd = await inviteUser(harness, luca, { email: 'fremd@test.local' })
    const beiLuca = await oeffnen(luca)
    const beimFremden = await oeffnen(fremd)
    await beiLuca.waitFor((e) => e.event === 'hello')
    await beimFremden.waitFor((e) => e.event === 'hello')

    const task = await fremd.client.post('/tasks', { title: 'Privat' })
    const ankunft = await beimFremden.waitFor(aenderung(task.body.id, 'created'))
    expect(ankunft.data).toMatchObject({ workspace_id: fremd.workspaceId })
    await nichts(beiLuca, aenderung(task.body.id))
    // Auch sonst nichts: kein einziger Zeiger auf den fremden Mandanten.
    expect(
      beiLuca.events.filter(
        (e) =>
          e.event === 'change' &&
          (e.data as { workspace_id: string }).workspace_id === fremd.workspaceId,
      ),
    ).toEqual([])
  })

  it('meldet Termine, Änderungen und Löschungen', async () => {
    const s = await oeffnen(luca)
    await s.waitFor((e) => e.event === 'hello')
    const event = await luca.client.post('/events', {
      title: 'Coiffeur',
      startsAt: '2026-11-04T13:00:00.000Z',
      endsAt: '2026-11-04T14:00:00.000Z',
    })
    await s.waitFor(aenderung(event.body.id, 'created'))
    await luca.client.patch(`/events/${event.body.id}`, { location: 'Salon' })
    await s.waitFor(aenderung(event.body.id, 'updated'))
    await luca.client.delete(`/events/${event.body.id}`)
    await s.waitFor(aenderung(event.body.id, 'deleted'))
  })

  // Die Sitzung reist mit der Änderung: ein Termin-Vorschlag soll später
  // genau in diesem Tab aufgehen.
  it('meldet auch das Zurückholen aus dem Papierkorb', async () => {
    const task = (await luca.client.post('/tasks', { title: 'Wäsche' })).body
    await luca.client.delete(`/tasks/${task.id}`)
    const s = await oeffnen(luca)
    await s.waitFor((e) => e.event === 'hello')

    await luca.client.post(`/trash/tasks/${task.id}/restore`)
    await s.waitFor(aenderung(task.id))
  })

  it('merkt sich an der Änderung, aus welchem Tab sie kam', async () => {
    const s = await oeffnen(luca)
    const hello = await s.waitFor((e) => e.event === 'hello')
    const sessionId = (hello.data as { sessionId: string }).sessionId

    const response = await luca.client.request('POST', '/tasks', {
      body: { title: 'Aus dem Tab' },
      headers: { 'X-Session-Id': sessionId },
    })
    expect(response.status).toBe(201)
    const [row] = await harness.dataSource.query<Array<{ session_id: string | null }>>(
      'SELECT session_id FROM automation_outbox WHERE entity_id = $1',
      [response.body.id],
    )
    expect(row!.session_id).toBe(sessionId)
  })

  /*
   * Eine Regeländerung entsteht im Dispatcher, nicht in einer Anfrage — sie
   * erreicht den Browser über den Postgres-Bus, so wie aus einem eigenen
   * Job-Prozess.
   */
  it('bringt auch Änderungen einer Regel in den Browser', async () => {
    await luca.client.post('/automation/rules', {
      name: 'Dringend',
      scope: 'GLOBAL',
      entityType: 'TASK',
      triggerConfig: { type: 'ENTITY_CREATED' },
      conditionTree: null,
      actions: [
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: { estimatedDurationMinutes: { kind: 'LITERAL', value: 30 } },
          },
        },
      ],
    })
    const s = await oeffnen(luca)
    await s.waitFor((e) => e.event === 'hello')
    const task = await luca.client.post('/tasks', { title: 'Neu' })
    await s.waitFor(aenderung(task.body.id, 'created'))

    const [row] = await harness.dataSource.query<Array<{ id: string }>>(
      'SELECT id FROM automation_outbox WHERE entity_id = $1',
      [task.body.id],
    )
    await harness.app.get(AutomationDispatcher).processOutbox(row!.id)
    await s.waitFor(aenderung(task.body.id, 'updated'))
  })
})
