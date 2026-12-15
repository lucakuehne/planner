import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AutomationDispatcher } from '../src/automation/automation-dispatcher.service'
import { AutomationSweeper } from '../src/automation/automation-sweeper.service'
import { createFirstUser, statusesOf, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Die Befunde der gegnerischen Prüfung von Stufe 4 — je ein Test, der das
 * Fehlerbild nachstellt und jetzt nicht mehr eintreten darf.
 */
let harness: ApiHarness
let dispatcher: AutomationDispatcher
let sweeper: AutomationSweeper
let luca: TestUser

beforeAll(async () => {
  harness = await startApiHarness()
  dispatcher = harness.app.get(AutomationDispatcher)
  sweeper = harness.app.get(AutomationSweeper)
}, 180_000)

afterAll(async () => {
  await harness?.stop()
})

beforeEach(async () => {
  await harness.reset()
  luca = await createFirstUser(harness)
})

// ── Bausteine ────────────────────────────────────────────────────────────────

const wert = (value: unknown) => ({ kind: 'LITERAL', value })
const ausdruck = (expression: string) => ({ kind: 'EXPRESSION', expression })

async function anlegen(user: TestUser, path: string, body: Record<string, unknown>) {
  const response = await user.client.post(path, body)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body as { id: string } & Record<string, unknown>
}

async function regel(over: Record<string, unknown>, user: TestUser = luca): Promise<string> {
  const body = await anlegen(user, '/automation/rules', {
    name: 'Regel',
    scope: 'GLOBAL',
    entityType: 'TASK',
    conditionTree: null,
    ...over,
  })
  return body.id
}

const folgeaufgabe = (titel: string, fields: Record<string, unknown> = {}) => [
  {
    config: {
      type: 'CREATE_TASK',
      templateId: null,
      asSubtaskOfTrigger: false,
      fields: { title: wert(titel), ...fields },
    },
  },
]

async function abarbeiten(): Promise<void> {
  for (let runde = 0; runde < 10; runde += 1) {
    const rows = await harness.dataSource.query<Array<{ id: string }>>(
      'SELECT id FROM automation_outbox WHERE processed_at IS NULL ORDER BY created_at, id',
    )
    if (rows.length === 0) return
    for (const row of rows) await dispatcher.processOutbox(row.id)
  }
}

async function laeufe(ruleId: string) {
  return harness.dataSource.query<
    Array<{ id: string; status: string; stop_reason: string | null }>
  >('SELECT id, status, stop_reason FROM automation_runs WHERE rule_id = $1 ORDER BY started_at', [
    ruleId,
  ])
}

async function titelMit(titel: string): Promise<number> {
  const [row] = await harness.dataSource.query<Array<{ n: string }>>(
    'SELECT count(*) AS n FROM tasks WHERE title = $1 AND deleted_at IS NULL',
    [titel],
  )
  return Number(row?.n ?? 0)
}

// ── Rückgängig ───────────────────────────────────────────────────────────────

describe('Rückgängig', () => {
  it('stellt eine Deadline auf genau den alten Tag zurück', async () => {
    const task = await anlegen(luca, '/tasks', {
      title: 'Offerte',
      latestEndAt: '2026-10-02T12:00:00.000Z',
    })
    const vorher = (await luca.client.get(`/tasks/${task.id}`)).body.latestEndAt as string

    const ruleId = await regel({
      triggerConfig: { type: 'FIELD_CHANGED', fields: ['estimatedDurationMinutes'] },
      actions: [
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: { latestEndAt: ausdruck('today + 6w') },
          },
        },
      ],
    })
    await luca.client.patch(`/tasks/${task.id}`, { estimatedDurationMinutes: 60 })
    await abarbeiten()
    const [run] = await laeufe(ruleId)
    expect(run?.status).toBe('SUCCEEDED')
    expect((await luca.client.get(`/tasks/${task.id}`)).body.latestEndAt).not.toBe(vorher)

    const undo = await luca.client.post(`/automation/runs/${run!.id}/undo`, {})
    expect(undo.status, JSON.stringify(undo.body)).toBe(200)
    expect((await luca.client.get(`/tasks/${task.id}`)).body.latestEndAt).toBe(vorher)
  })
})

// ── Abhaken genau einmal ─────────────────────────────────────────────────────

describe('Abhaken', () => {
  it('löst bei zweimaligem Abhaken nur einmal aus — auch gleichzeitig', async () => {
    const ruleId = await regel({
      triggerConfig: { type: 'TASK_COMPLETED' },
      actions: folgeaufgabe('Nachfassen'),
    })
    const nacheinander = await anlegen(luca, '/tasks', { title: 'Eins' })
    await luca.client.post(`/tasks/${nacheinander.id}/complete`, {})
    await luca.client.post(`/tasks/${nacheinander.id}/complete`, {})

    const gleichzeitig = await anlegen(luca, '/tasks', { title: 'Zwei' })
    const antworten = await Promise.all([
      luca.client.post(`/tasks/${gleichzeitig.id}/complete`, {}),
      luca.client.post(`/tasks/${gleichzeitig.id}/complete`, {}),
    ])
    expect(antworten.map((antwort) => antwort.status)).toEqual([201, 201])

    await abarbeiten()
    expect(await laeufe(ruleId)).toHaveLength(2)
    expect(await titelMit('Nachfassen')).toBe(2)
  })

  it('meldet „erledigt" nicht noch einmal, wenn im Board danach die Unteraufgaben folgen', async () => {
    const ruleId = await regel({
      triggerConfig: { type: 'TASK_COMPLETED' },
      conditionTree: { kind: 'LEAF', field: 'title', operator: 'eq', value: 'Umzug' },
      actions: folgeaufgabe('Nachfassen'),
    })
    const eltern = await anlegen(luca, '/tasks', { title: 'Umzug' })
    await anlegen(luca, '/tasks', { title: 'Kisten', parentTaskId: eltern.id })

    // Ins „Erledigt" gezogen, dann „Unteraufgaben mit abschliessen?".
    const erledigt = (await statusesOf(luca)).DONE!
    const gezogen = await luca.client.patch(`/tasks/${eltern.id}`, { statusId: erledigt.id })
    expect(gezogen.status, JSON.stringify(gezogen.body)).toBe(200)
    const mit = await luca.client.post(`/tasks/${eltern.id}/complete`, { completeSubtasks: true })
    expect(mit.status, JSON.stringify(mit.body)).toBe(201)

    await abarbeiten()
    expect(await laeufe(ruleId)).toHaveLength(1)
    const [kind] = await harness.dataSource.query<Array<{ category: string }>>(
      `SELECT s.category FROM tasks t JOIN statuses s ON s.id = t.status_id
        WHERE t.parent_task_id = $1`,
      [eltern.id],
    )
    expect(kind?.category).toBe('DONE')
  })
})

// ── Wiederöffnen einer wiederkehrenden Aufgabe ───────────────────────────────

describe('Wiederöffnen', () => {
  async function wiederkehrend(): Promise<{ id: string; nachfolger: string }> {
    const task = await anlegen(luca, '/tasks', {
      title: 'Blumen giessen',
      afterCompletion: { offset: { count: 1, unit: 'WEEK' }, dueOffsetDays: null },
    })
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    const [row] = await harness.dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM tasks WHERE title = 'Blumen giessen' AND completed_at IS NULL`,
    )
    return { id: task.id, nachfolger: row!.id }
  }

  it('lässt einen Nachfolger mit Unteraufgabe stehen', async () => {
    const { id, nachfolger } = await wiederkehrend()
    await anlegen(luca, '/tasks', { title: 'Giesskanne kaufen', parentTaskId: nachfolger })

    const response = await luca.client.post(`/tasks/${id}/reopen`)
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('SUCCESSOR_IN_USE')
    expect(await titelMit('Giesskanne kaufen')).toBe(1)
  })

  it('legt einen unberührten Nachfolger in den Papierkorb, statt ihn zu löschen', async () => {
    const { id, nachfolger } = await wiederkehrend()
    expect((await luca.client.post(`/tasks/${id}/reopen`)).status).toBe(201)

    const papierkorb = await luca.client.get('/trash')
    expect((papierkorb.body as Array<{ entityId: string }>).map((e) => e.entityId)).toContain(
      nachfolger,
    )
    // Zurückgeholt ist er eine gewöhnliche Aufgabe, keine zweite offene Instanz.
    const zurueck = await luca.client.post(`/trash/tasks/${nachfolger}/restore`)
    expect(zurueck.status, JSON.stringify(zurueck.body)).toBe(201)
  })

  it('öffnet eine offene Aufgabe nicht noch einmal', async () => {
    const task = await anlegen(luca, '/tasks', { title: 'Offen' })
    const ruleId = await regel({
      triggerConfig: { type: 'STATUS_CHANGED', match: 'CATEGORY', from: null, to: ['OPEN'] },
      actions: folgeaufgabe('Nie'),
    })
    expect((await luca.client.post(`/tasks/${task.id}/reopen`)).status).toBe(201)
    await abarbeiten()
    expect(await laeufe(ruleId)).toEqual([])
  })
})

// ── Serieninstanz: alles oder nichts ─────────────────────────────────────────

describe('Nur dieser Termin', () => {
  it('hinterlässt keine Ausweichzeile, wenn die Änderung scheitert', async () => {
    const serie = await anlegen(luca, '/events', {
      title: 'Rapport',
      startsAt: '2026-11-02T08:00:00.000Z',
      endsAt: '2026-11-02T09:00:00.000Z',
      recurrence: {
        rule: { freq: 'DAILY', interval: 1, byDay: [], byMonthDay: [], byMonth: [] },
        end: { kind: 'COUNT', count: 5 },
      },
    })
    const seriesId = serie.seriesId as string
    const schluessel = `${seriesId}@${new Date('2026-11-03T08:00:00.000Z').toISOString()}`

    const kaputt = await luca.client.patch(`/events/${encodeURIComponent(schluessel)}?scope=this`, {
      startsAt: '2026-11-03T10:00:00.000Z',
      endsAt: '2026-11-03T09:00:00.000Z',
    })
    expect(kaputt.status).toBe(400)

    const [row] = await harness.dataSource.query<Array<{ n: string }>>(
      'SELECT count(*) AS n FROM events WHERE series_id = $1',
      [seriesId],
    )
    expect(Number(row?.n)).toBe(0)
  })
})

// ── Vorschläge nach verlassenem Mandanten ────────────────────────────────────

describe('Termin-Vorschläge', () => {
  // Der Zugang (JWT) läuft noch, die Mitgliedschaft ist weg — der Vorschlag
  // darf weder in der Liste noch im Zähler noch einzeln auftauchen.
  it('verschwinden, sobald die Person nicht mehr Mitglied des Mandanten ist', async () => {
    await regel({
      triggerConfig: { type: 'TASK_COMPLETED' },
      actions: [{ config: { type: 'CREATE_EVENT', templateId: null, fields: {} } }],
    })
    const task = await anlegen(luca, '/tasks', { title: 'Hecke schneiden' })
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    await abarbeiten()

    const vorher = await luca.client.get('/automation/pending')
    expect(vorher.body).toHaveLength(1)
    const pendingId = (vorher.body as Array<{ id: string }>)[0]!.id

    await harness.dataSource.query(
      'DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
      [luca.workspaceId, luca.userId],
    )

    expect((await luca.client.get('/automation/pending')).body).toEqual([])
    expect((await luca.client.get('/automation/pending/count')).body).toEqual({ open: 0 })
    expect((await luca.client.get(`/automation/pending/${pendingId}`)).status).toBe(404)
    const abschluss = await luca.client.post('/events', {
      title: 'Aus dem Vorschlag',
      startsAt: '2026-11-02T08:00:00.000Z',
      endsAt: '2026-11-02T09:00:00.000Z',
      pendingConfirmationId: pendingId,
    })
    expect(abschluss.status).toBe(404)
  })
})

// ── Regeldefinition ──────────────────────────────────────────────────────────

describe('„Feld ändert sich"', () => {
  it('lehnt berechnete Felder ab, auf die nie ein Schreibvorgang reagiert', async () => {
    const response = await luca.client.post('/automation/rules', {
      name: 'Nie',
      scope: 'GLOBAL',
      entityType: 'TASK',
      triggerConfig: { type: 'FIELD_CHANGED', fields: ['openSubtaskCount'] },
      conditionTree: null,
      actions: [{ config: { type: 'NOTIFY', message: 'Nie' } }],
    })
    expect(response.status).toBe(400)
    expect(JSON.stringify(response.body)).toContain('FIELD_NOT_OBSERVABLE')
  })

  it('meldet doppelt geschickte Tags nicht als Änderung', async () => {
    const tag = await anlegen(luca, '/tags', { name: 'Haushalt' })
    const task = await anlegen(luca, '/tasks', { title: 'Putzen', tagIds: [tag.id] })
    await luca.client.patch(`/tasks/${task.id}`, { tagIds: [tag.id, tag.id] })

    const rows = await harness.dataSource.query<Array<{ signals: Array<{ trigger: string }> }>>(
      `SELECT signals FROM automation_outbox WHERE entity_id = $1 ORDER BY created_at`,
      [task.id],
    )
    // Nur das Anlegen — die zweite Anfrage änderte nichts.
    expect(rows).toHaveLength(1)
  })
})

// ── trigger_date ─────────────────────────────────────────────────────────────

describe('trigger_date einer Aufgabe', () => {
  it('ist der Tag der Deadline, nicht der Folgetag', async () => {
    await regel({
      triggerConfig: { type: 'TASK_COMPLETED' },
      conditionTree: { kind: 'LEAF', field: 'title', operator: 'eq', value: 'Steuern' },
      actions: folgeaufgabe('Gleiche Frist', { latestEndAt: ausdruck('trigger_date') }),
    })
    const task = await anlegen(luca, '/tasks', {
      title: 'Steuern',
      latestEndAt: '2026-10-30T12:00:00.000Z',
    })
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    await abarbeiten()

    const [folge] = await harness.dataSource.query<Array<{ latest_end_at: Date }>>(
      `SELECT latest_end_at FROM tasks WHERE title = 'Gleiche Frist'`,
    )
    const original = (await luca.client.get(`/tasks/${task.id}`)).body.latestEndAt
    expect(folge?.latest_end_at.toISOString()).toBe(original)
  })
})

// ── Dispatcher ───────────────────────────────────────────────────────────────

describe('Dispatcher', () => {
  it('blockiert eine vom Kehrbesen nachgeholte Zeile nicht an der Wanduhr', async () => {
    const ruleId = await regel({
      triggerConfig: { type: 'TASK_COMPLETED' },
      actions: folgeaufgabe('Nachgeholt'),
    })
    const task = await anlegen(luca, '/tasks', { title: 'Vor dem Neustart' })
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    // Der Server stand zwei Minuten — die Zeile wartete länger als die Wanduhr.
    await harness.dataSource.query(
      `UPDATE automation_outbox SET created_at = now() - interval '2 minutes'`,
    )
    await abarbeiten()

    expect(await laeufe(ruleId)).toMatchObject([{ status: 'SUCCEEDED' }])
  })

  it('wertet einen Wiederanlauf gegen den Zustand des ersten Versuchs aus', async () => {
    const ruleId = await regel({
      triggerConfig: { type: 'FIELD_CHANGED', fields: ['title'] },
      conditionTree: { kind: 'LEAF', field: 'estimatedDurationMinutes', operator: 'eq', value: 60 },
      actions: folgeaufgabe('Eilt'),
    })
    const task = await anlegen(luca, '/tasks', { title: 'Alt', estimatedDurationMinutes: 15 })
    await abarbeiten()
    await luca.client.patch(`/tasks/${task.id}`, { title: 'Neu' })

    // Erster Versuch hielt den Zustand fest (Dauer 15 Minuten) und brach ab;
    // inzwischen hat etwas anderes die Dauer geändert.
    const [row] = await harness.dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM automation_outbox WHERE processed_at IS NULL`,
    )
    const zustand = (await luca.client.get(`/tasks/${task.id}`)).body
    await harness.dataSource.query(
      `UPDATE automation_outbox SET entity_snapshot = $2::jsonb, attempts = 1 WHERE id = $1`,
      [row!.id, JSON.stringify(zustand)],
    )
    await harness.dataSource.query(
      `UPDATE tasks SET estimated_duration_minutes = 60 WHERE id = $1`,
      [task.id],
    )

    await dispatcher.processOutbox(row!.id)
    expect(await laeufe(ruleId)).toEqual([])
    expect(await titelMit('Eilt')).toBe(0)
  })

  it('räumt die Zähler einer Kaskade mit offenem Vorschlag nicht weg', async () => {
    await regel({
      triggerConfig: { type: 'TASK_COMPLETED' },
      actions: [{ config: { type: 'CREATE_EVENT', templateId: null, fields: {} } }],
    })
    const task = await anlegen(luca, '/tasks', { title: 'Coiffeur' })
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    await abarbeiten()

    const [pending] = await harness.dataSource.query<Array<{ cascade_id: string }>>(
      `SELECT cascade_id FROM pending_confirmations WHERE status = 'OPEN'`,
    )
    await harness.dataSource.query(
      `UPDATE automation_cascades SET started_at = now() - interval '3 days'`,
    )
    await sweeper.prune()

    const [row] = await harness.dataSource.query<Array<{ n: string }>>(
      'SELECT count(*) AS n FROM automation_cascades WHERE cascade_id = $1',
      [pending!.cascade_id],
    )
    expect(Number(row?.n)).toBe(1)
  })
})

// ── Zweite Runde: bisher ungeprüfte Befunde ──────────────────────────────────

describe('Protokoll', () => {
  it('verliert an der Seitengrenze keine Läufe derselben Millisekunde', async () => {
    const ruleId = await regel({
      triggerConfig: { type: 'TASK_COMPLETED' },
      actions: [{ config: { type: 'NOTIFY', message: 'Erledigt' } }],
    })
    const task = await anlegen(luca, '/tasks', { title: 'Viele' })
    // Fünf Läufe im Abstand von hundert Mikrosekunden — dieselbe Millisekunde.
    for (let i = 0; i < 5; i += 1) {
      await harness.dataSource.query(
        `INSERT INTO automation_runs (workspace_id, rule_id, rule_name, cascade_id,
           trigger_type, entity_type, entity_id, status, stop_reason, finished_at, started_at)
         VALUES ($1, $2, 'Regel', gen_random_uuid(), 'TASK_COMPLETED', 'TASK', $3,
                 'SKIPPED', 'CONDITIONS', now(),
                 '2026-11-01T10:00:00.123000Z'::timestamptz + ($4 || ' microseconds')::interval)`,
        [luca.workspaceId, ruleId, task.id, String(i * 100)],
      )
    }
    const gesehen = new Set<string>()
    let cursor: string | null = null
    for (let seite = 0; seite < 10; seite += 1) {
      const suffix = cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
      const response = await luca.client.get(`/automation/runs?ruleId=${ruleId}&limit=2${suffix}`)
      expect(response.status).toBe(200)
      for (const item of response.body.items as Array<{ id: string }>) gesehen.add(item.id)
      cursor = response.body.nextCursor as string | null
      if (!cursor) break
    }
    expect(gesehen.size).toBe(5)
  })
})

describe('Vorlagen', () => {
  it('antwortet auf unlesbare Kennungen mit 404, nicht mit 500', async () => {
    const mitTag = await luca.client.post('/templates', {
      name: 'B',
      entityType: 'TASK',
      payload: { title: 'X', tagIds: ['x'] },
    })
    expect(mitTag.status).toBe(404)

    const ausObjekt = await luca.client.post('/templates/from-entity', {
      name: 'C',
      entityType: 'TASK',
      entityId: 'x',
    })
    expect(ausObjekt.status).toBe(404)
  })

  it('weist eine Termin-Vorlage ohne Länge ab', async () => {
    const response = await luca.client.post('/templates', {
      name: 'Null',
      entityType: 'EVENT',
      payload: { durationMinutes: 0 },
    })
    expect(response.status).toBe(400)
  })
})

describe('Bedingungsbaum', () => {
  it('antwortet auf einen absurd tief verschachtelten Baum mit 400', async () => {
    let tree: Record<string, unknown> = { kind: 'LEAF', field: 'title', operator: 'eq', value: 'x' }
    for (let i = 0; i < 1500; i += 1) {
      tree = { kind: 'GROUP', combinator: 'AND', negate: false, children: [tree] }
    }
    const response = await luca.client.post('/automation/rules', {
      name: 'Tief',
      scope: 'GLOBAL',
      entityType: 'TASK',
      triggerConfig: { type: 'TASK_COMPLETED' },
      conditionTree: tree,
      actions: [{ config: { type: 'NOTIFY', message: 'x' } }],
    })
    expect(response.status).toBe(400)
  })
})

describe('Regel speichern', () => {
  it('stellt eine Zeitregel nicht neu scharf, wenn sich der Auslöser nicht geändert hat', async () => {
    const trigger = { type: 'BEFORE_DEADLINE', days: 3, atLocalTime: '08:00' }
    const ruleId = await regel({
      triggerConfig: trigger,
      actions: [{ config: { type: 'NOTIFY', message: 'Bald' } }],
    })
    await harness.dataSource.query(
      `UPDATE automation_rules SET armed_at = '2026-01-01T00:00:00Z' WHERE id = $1`,
      [ruleId],
    )
    const saved = await luca.client.patch(`/automation/rules/${ruleId}`, {
      name: 'Umbenannt',
      triggerConfig: trigger,
    })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)

    const [row] = await harness.dataSource.query<Array<{ armed_at: Date }>>(
      'SELECT armed_at FROM automation_rules WHERE id = $1',
      [ruleId],
    )
    expect(row!.armed_at.toISOString()).toBe('2026-01-01T00:00:00.000Z')
    const verlauf = await harness.dataSource.query<Array<{ changes: Array<{ field: string }> }>>(
      `SELECT changes FROM activity_log WHERE entity_id = $1 AND action = 'updated'`,
      [ruleId],
    )
    expect(verlauf.flatMap((entry) => entry.changes.map((c) => c.field))).toEqual(['name'])
  })
})
