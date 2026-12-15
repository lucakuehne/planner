import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFirstUser, statusesOf, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Die Naht: jede Schreiboperation meldet, was sie getan hat.
 *
 * Noch ohne Dispatcher — geprüft wird, was in `automation_outbox` landet:
 * genau eine Zeile je Vorgang und Objekt, mit den erwarteten Signalen, in
 * derselben Transaktion wie die Änderung selbst.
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

interface OutboxRow {
  entity_type: string
  entity_id: string
  workspace_id: string
  origin: string
  cascade_id: string
  cascade_depth: number
  signals: Array<{
    trigger: string
    op: string
    changes: Array<{ field: string; from: unknown; to: unknown }>
    triggerDate: string | null
  }>
}

async function outbox(entityId?: string): Promise<OutboxRow[]> {
  return harness.dataSource.query<OutboxRow[]>(
    `SELECT entity_type, entity_id, workspace_id, origin, cascade_id, cascade_depth, signals
       FROM automation_outbox
      ${entityId ? 'WHERE entity_id = $1' : ''}
      ORDER BY created_at, id`,
    entityId ? [entityId] : [],
  )
}

const triggers = (row: OutboxRow | undefined) => row?.signals.map((signal) => signal.trigger)

describe('Aufgaben', () => {
  it('meldet das Anlegen mit einer Zeile im Mandanten des Objekts', async () => {
    const task = await luca.client.post('/tasks', { title: 'Coiffeur' })
    const rows = await outbox(task.body.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      entity_type: 'TASK',
      workspace_id: luca.workspaceId,
      origin: 'USER',
      cascade_depth: 0,
    })
    expect(triggers(rows[0])).toEqual(['ENTITY_CREATED'])
  })

  it('meldet eine Feldänderung mit ihren Werten', async () => {
    const task = await luca.client.post('/tasks', {
      title: 'Coiffeur',
      estimatedDurationMinutes: 15,
    })
    await luca.client.patch(`/tasks/${task.body.id}`, { estimatedDurationMinutes: 30 })

    const [, update] = await outbox(task.body.id)
    expect(triggers(update)).toEqual(['FIELD_CHANGED'])
    expect(update!.signals[0]!.changes).toEqual([
      { field: 'estimatedDurationMinutes', from: 15, to: 30 },
    ])
  })

  it('meldet eine reine Tag-Änderung, ohne den Verlauf zu füllen', async () => {
    const tag = await luca.client.post('/tags', { name: 'Haushalt' })
    const task = await luca.client.post('/tasks', { title: 'Staubsaugen' })
    await luca.client.patch(`/tasks/${task.body.id}`, { tagIds: [tag.body.id] })

    const [, update] = await outbox(task.body.id)
    expect(update!.signals[0]!.changes).toEqual([{ field: 'tagIds', from: [], to: [tag.body.id] }])
    const log = await harness.dataSource.query(
      `SELECT action FROM activity_log WHERE entity_id = $1 ORDER BY created_at`,
      [task.body.id],
    )
    expect(log.map((row: { action: string }) => row.action)).toEqual(['created'])
  })

  it('meldet ein Speichern ohne Änderung gar nicht', async () => {
    const task = await luca.client.post('/tasks', { title: 'Coiffeur' })
    await luca.client.patch(`/tasks/${task.body.id}`, { title: 'Coiffeur' })
    expect(await outbox(task.body.id)).toHaveLength(1)
  })

  // Über das Statusfeld auf „Erledigt" ist dasselbe wie das Häkchen.
  it('meldet einen Statuswechsel nach DONE als Erledigung, mit Kategorie', async () => {
    const status = await statusesOf(luca)
    const task = await luca.client.post('/tasks', { title: 'Coiffeur' })
    await luca.client.patch(`/tasks/${task.body.id}`, { statusId: status.DONE!.id })

    const [, update] = await outbox(task.body.id)
    expect(triggers(update)).toEqual(['TASK_COMPLETED', 'STATUS_CHANGED', 'FIELD_CHANGED'])
    expect(update!.signals[0]!.op).toBe('COMPLETED')
    expect(update!.signals[0]!.changes).toContainEqual({
      field: 'statusCategory',
      from: 'OPEN',
      to: 'DONE',
    })
  })

  it('meldet das Abhaken und das Wiederöffnen', async () => {
    const task = await luca.client.post('/tasks', { title: 'Coiffeur' })
    await luca.client.post(`/tasks/${task.body.id}/complete`, { actualDurationMinutes: 45 })
    await luca.client.post(`/tasks/${task.body.id}/reopen`, {})

    const [, completed, reopened] = await outbox(task.body.id)
    expect(triggers(completed)).toEqual(['TASK_COMPLETED', 'STATUS_CHANGED', 'FIELD_CHANGED'])
    expect(completed!.signals[0]!.changes).toContainEqual({
      field: 'actualDurationMinutes',
      from: null,
      to: 45,
    })
    expect(triggers(reopened)).toEqual(['STATUS_CHANGED', 'FIELD_CHANGED'])
    expect(reopened!.signals[0]!.op).toBe('REOPENED')
  })

  /*
   * Drei Unteraufgaben, abgehakt mit der Elternaufgabe: vier Zeilen mit einer
   * gemeinsamen Kaskade. Der Serien-Nachfolger kommt separat — Herkunft
   * SYSTEM, eigene Kaskade.
   */
  it('meldet Unteraufgaben in der Kaskade der Elternaufgabe, den Nachfolger getrennt', async () => {
    const parent = await luca.client.post('/tasks', {
      title: 'Wohnung putzen',
      afterCompletion: { offset: { count: 1, unit: 'WEEK' }, dueOffsetDays: null },
    })
    for (const title of ['Bad', 'Küche', 'Boden']) {
      await luca.client.post('/tasks', { title, parentTaskId: parent.body.id })
    }
    const vorher = (await outbox()).length

    const done = await luca.client.post(`/tasks/${parent.body.id}/complete`, {
      completeSubtasks: true,
    })
    expect(done.status, JSON.stringify(done.body)).toBe(201)

    const neu = (await outbox()).slice(vorher)
    const completed = neu.filter((row) => row.signals[0]!.op === 'COMPLETED')
    const created = neu.filter((row) => row.signals[0]!.op === 'CREATED')

    expect(completed).toHaveLength(4)
    expect(new Set(completed.map((row) => row.cascade_id)).size).toBe(1)
    expect(completed.every((row) => row.origin === 'USER')).toBe(true)

    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ origin: 'SYSTEM' })
    expect(created[0]!.cascade_id).not.toBe(completed[0]!.cascade_id)
    expect(created[0]!.entity_id).not.toBe(parent.body.id)
  })

  it('meldet Löschen und Abhängigkeiten nur im Verlauf', async () => {
    const a = await luca.client.post('/tasks', { title: 'A' })
    const b = await luca.client.post('/tasks', { title: 'B' })
    await luca.client.post(`/tasks/${a.body.id}/dependencies`, { blockedByTaskId: b.body.id })
    await luca.client.delete(`/tasks/${a.body.id}`)

    expect(await outbox(a.body.id)).toHaveLength(1)
    const log = await harness.dataSource.query(
      `SELECT action FROM activity_log WHERE entity_id = $1 ORDER BY created_at`,
      [a.body.id],
    )
    expect(log.map((row: { action: string }) => row.action)).toEqual([
      'created',
      'dependency_added',
      'deleted',
    ])
  })
})

describe('Termine', () => {
  it('meldet das Anlegen mit dem Beginn als Bezugsdatum', async () => {
    const event = await luca.client.post('/events', {
      title: 'Coiffeur',
      startsAt: '2026-11-04T13:00:00.000Z',
      endsAt: '2026-11-04T14:00:00.000Z',
    })
    const [row] = await outbox(event.body.id)
    expect(triggers(row)).toEqual(['ENTITY_CREATED'])
    expect(row!.signals[0]!.triggerDate).toBe('2026-11-04T13:00:00.000Z')
  })

  it('meldet einen Statuswechsel unter dem Katalognamen `status`', async () => {
    const event = await luca.client.post('/events', {
      title: 'Coiffeur',
      startsAt: '2026-09-01T13:00:00.000Z',
      endsAt: '2026-09-01T14:00:00.000Z',
    })
    await luca.client.post(`/events/${event.body.id}/status`, { status: 'COMPLETED' })

    const [, update] = await outbox(event.body.id)
    expect(triggers(update)).toEqual(['EVENT_STATUS_CHANGED', 'FIELD_CHANGED'])
    expect(update!.signals[0]!.changes).toEqual([
      { field: 'status', from: 'PLANNED', to: 'COMPLETED' },
    ])
  })

  // Der Datenbank-Trigger setzt Beginn und Ende eines ganztägigen Termins.
  // Gemeldet wird, was gespeichert ist — nicht, was die Anfrage meinte.
  it('meldet bei einem ganztägigen Termin die vom Trigger gesetzten Zeiten', async () => {
    const event = await luca.client.post('/events', {
      title: 'Ferien',
      isAllDay: true,
      startDate: '2026-11-02',
      endDate: '2026-11-02',
    })
    await luca.client.patch(`/events/${event.body.id}`, {
      startDate: '2026-11-03',
      endDate: '2026-11-03',
    })

    const [, update] = await outbox(event.body.id)
    const changes = update!.signals[0]!.changes
    // Mitternacht Zürich (MEZ) = 23:00 UTC am Vortag.
    expect(changes).toContainEqual({
      field: 'startsAt',
      from: '2026-11-01T23:00:00.000Z',
      to: '2026-11-02T23:00:00.000Z',
    })
    expect(changes).toContainEqual({
      field: 'endsAt',
      from: '2026-11-02T23:00:00.000Z',
      to: '2026-11-03T23:00:00.000Z',
    })
  })

  // Materialisieren und Ändern sind zwei Schritte, aber ein Vorgang.
  it('meldet die Änderung einer Serieninstanz genau einmal', async () => {
    const series = await luca.client.post('/events', {
      title: 'Zivilschutz',
      startsAt: '2026-11-02T07:00:00.000Z',
      endsAt: '2026-11-02T16:00:00.000Z',
      recurrence: {
        rule: {
          freq: 'WEEKLY',
          interval: 1,
          byDay: [{ weekday: 'MO', nth: null }],
          byMonthDay: [],
          byMonth: [],
        },
        end: { kind: 'COUNT', count: 4 },
      },
    })
    expect(series.status, JSON.stringify(series.body)).toBe(201)
    const vorher = (await outbox()).length

    const key = `${series.body.seriesId}@2026-11-09T07:00:00.000Z`
    const changed = await luca.client.patch(`/events/${encodeURIComponent(key)}?scope=this`, {
      location: 'Rüti',
    })
    expect(changed.status, JSON.stringify(changed.body)).toBe(200)

    const neu = (await outbox()).slice(vorher)
    expect(neu).toHaveLength(1)
    expect(neu[0]!.entity_id).toBe(changed.body.entityId)
    expect(neu[0]!.signals[0]!.changes).toEqual([{ field: 'location', from: null, to: 'Rüti' }])
  })

  it('legt keine Serie an, die keinen einzigen Termin ergibt', async () => {
    const response = await luca.client.post('/events', {
      title: 'Nie',
      startsAt: '2026-11-02T07:00:00.000Z',
      endsAt: '2026-11-02T08:00:00.000Z',
      // Endet vor dem ersten Vorkommen.
      recurrence: {
        rule: {
          freq: 'WEEKLY',
          interval: 1,
          byDay: [{ weekday: 'MO', nth: null }],
          byMonthDay: [],
          byMonth: [],
        },
        end: { kind: 'UNTIL', lastDate: '2026-11-01' },
      },
    })
    expect(response.status).toBe(400)
    const [count] = await harness.dataSource.query<Array<{ n: string }>>(
      'SELECT count(*) AS n FROM recurrence_series',
    )
    expect(Number(count!.n)).toBe(0)
  })
})

describe('Atomarität', () => {
  /*
   * Ein künstlicher Fehler beim Schreiben der Outbox-Zeile — dem letzten
   * Schritt der Transaktion. Danach darf nichts übrig sein: weder die
   * Änderung noch der Verlaufseintrag noch eine halbe Meldung.
   */
  it('rollt Änderung, Verlaufseintrag und Outbox-Zeile gemeinsam zurück', async () => {
    const task = await luca.client.post('/tasks', { title: 'Vorher' })
    await harness.dataSource.query(`
      CREATE FUNCTION test_outbox_kaputt() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'künstlicher Fehler'; END $$ LANGUAGE plpgsql`)
    await harness.dataSource.query(`
      CREATE TRIGGER test_outbox_kaputt BEFORE INSERT ON automation_outbox
        FOR EACH ROW EXECUTE FUNCTION test_outbox_kaputt()`)

    try {
      const response = await luca.client.patch(`/tasks/${task.body.id}`, { title: 'Nachher' })
      expect(response.status).toBe(500)
    } finally {
      await harness.dataSource.query('DROP TRIGGER test_outbox_kaputt ON automation_outbox')
      await harness.dataSource.query('DROP FUNCTION test_outbox_kaputt()')
    }

    const [row] = await harness.dataSource.query<Array<{ title: string }>>(
      'SELECT title FROM tasks WHERE id = $1',
      [task.body.id],
    )
    expect(row!.title).toBe('Vorher')
    const log = await harness.dataSource.query(
      `SELECT action FROM activity_log WHERE entity_id = $1`,
      [task.body.id],
    )
    expect(log.map((entry: { action: string }) => entry.action)).toEqual(['created'])
    expect(await outbox(task.body.id)).toHaveLength(1)
  })
})
