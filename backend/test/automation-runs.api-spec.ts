import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AutomationDispatcher } from '../src/automation/automation-dispatcher.service'
import { createFirstUser, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'
import { alleStroemeSchliessen, sitzungVon, strom } from './sse'

/**
 * Protokoll und Rückgängig.
 *
 * Rückgängig muss ehrlich sein: was seit der Regel von Hand geändert wurde,
 * wird nicht still überschrieben; was sich nicht zurückholen lässt, wird so
 * benannt; und ein zweites Rückgängig sagt, dass nichts mehr zu tun ist.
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

const wert = (value: unknown) => ({ kind: 'LITERAL', value })

async function regel(body: Record<string, unknown>): Promise<{ id: string }> {
  const response = await luca.client.post('/automation/rules', {
    name: 'Regel',
    scope: 'GLOBAL',
    entityType: 'TASK',
    conditionTree: null,
    triggerConfig: { type: 'FIELD_CHANGED', fields: ['title'] },
    ...body,
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

async function abarbeiten(): Promise<void> {
  for (let runde = 0; runde < 10; runde += 1) {
    const rows = await harness.dataSource.query<Array<{ id: string }>>(
      'SELECT id FROM automation_outbox WHERE processed_at IS NULL ORDER BY created_at, id',
    )
    if (rows.length === 0) return
    for (const row of rows) await dispatcher.processOutbox(row.id)
  }
}

async function lauf(ruleId: string) {
  const list = await luca.client.get(`/automation/runs?ruleId=${ruleId}`)
  expect(list.status, JSON.stringify(list.body)).toBe(200)
  return list.body.items[0] as {
    id: string
    status: string
    changes: Array<{ id: string; op: string; field: string | null; undoState: string }>
    undoable: boolean
    undoneAt: string | null
    childRunCount: number
    notifyMessages: string[]
  }
}

const dreiFelder = {
  actions: [
    {
      config: {
        type: 'UPDATE_FIELDS',
        target: 'TRIGGER',
        fields: {
          reminderOffsetMinutes: wert(1440),
          estimatedDurationMinutes: wert(90),
          descriptionMd: wert('von der Regel'),
        },
      },
    },
  ],
}

async function aufgabeMitRegellauf(ruleId: string) {
  const task = await luca.client.post('/tasks', {
    title: 'Alt',
    reminderOffsetMinutes: 60,
    estimatedDurationMinutes: 30,
  })
  await luca.client.patch(`/tasks/${task.body.id}`, { title: 'Neu' })
  await abarbeiten()
  return { taskId: task.body.id as string, run: await lauf(ruleId) }
}

describe('Protokoll', () => {
  it('zeigt einen Lauf mit seinen einzelnen Änderungen', async () => {
    const rule = await regel(dreiFelder)
    const { run } = await aufgabeMitRegellauf(rule.id)
    expect(run).toMatchObject({ status: 'SUCCEEDED', undoable: true, undoneAt: null })
    // jsonb ordnet die Schlüssel eines Objekts selbst — die Reihenfolge der
    // Felder einer Aktion ist deshalb nicht die eingegebene.
    expect(run.changes.map((c) => c.field).sort()).toEqual([
      'descriptionMd',
      'estimatedDurationMinutes',
      'reminderOffsetMinutes',
    ])

    const detail = await luca.client.get(`/automation/runs/${run.id}`)
    expect(
      (detail.body.changes as Array<{ field: string }>).find(
        (c) => c.field === 'reminderOffsetMinutes',
      ),
    ).toMatchObject({
      op: 'UPDATE',
      entityTitle: 'Neu',
      before: 60,
      after: 1440,
    })
  })

  it('verweist im Verlauf des Objekts auf Regel und Lauf', async () => {
    const rule = await regel({ ...dreiFelder, name: 'Dringlichkeit' })
    const { taskId, run } = await aufgabeMitRegellauf(rule.id)
    const activity = await luca.client.get(`/tasks/${taskId}/activity`)
    const vonRegel = (
      activity.body as Array<{ automationRunId: string | null; automationRuleName: string | null }>
    ).find((entry) => entry.automationRunId !== null)
    expect(vonRegel).toMatchObject({ automationRunId: run.id, automationRuleName: 'Dringlichkeit' })
  })

  it('blättert neueste zuerst und filtert nach Kaskade', async () => {
    const rule = await regel({ actions: [{ config: { type: 'NOTIFY', message: 'x' } }] })
    const task = await luca.client.post('/tasks', { title: 'A' })
    for (const title of ['B', 'C', 'D']) {
      await luca.client.patch(`/tasks/${task.body.id}`, { title })
    }
    await abarbeiten()

    const erste = await luca.client.get(`/automation/runs?ruleId=${rule.id}&limit=2`)
    expect(erste.body.items).toHaveLength(2)
    expect(erste.body.nextCursor).toBeTruthy()
    const zweite = await luca.client.get(
      `/automation/runs?ruleId=${rule.id}&limit=2&cursor=${encodeURIComponent(erste.body.nextCursor)}`,
    )
    expect(zweite.body.items).toHaveLength(1)
    expect(zweite.body.nextCursor).toBeNull()

    const cascadeId = erste.body.items[0].cascadeId
    const kaskade = await luca.client.get(`/automation/runs?cascadeId=${cascadeId}`)
    expect(kaskade.body.items.map((r: { cascadeId: string }) => r.cascadeId)).toEqual([cascadeId])
  })

  it('zeigt fremde Läufe nicht', async () => {
    const rule = await regel(dreiFelder)
    const { run } = await aufgabeMitRegellauf(rule.id)
    const fremd = await inviteUser(harness, luca)
    expect((await fremd.client.get(`/automation/runs/${run.id}`)).status).toBe(404)
    expect((await fremd.client.post(`/automation/runs/${run.id}/undo`, {})).status).toBe(404)
    expect((await fremd.client.get('/automation/runs')).body.items).toEqual([])
  })
})

describe('Rückgängig', () => {
  it('nimmt drei Feldänderungen einzeln und dann den Rest zurück', async () => {
    const rule = await regel(dreiFelder)
    const { taskId, run } = await aufgabeMitRegellauf(rule.id)
    const erinnerung = run.changes.find((c) => c.field === 'reminderOffsetMinutes')!

    const einzeln = await luca.client.post(`/automation/runs/${run.id}/undo`, {
      changeIds: [erinnerung.id],
    })
    expect(einzeln.status, JSON.stringify(einzeln.body)).toBe(200)
    expect(einzeln.body).toMatchObject({ status: 'UNDONE', revertedFieldCount: 1 })
    let task = (await luca.client.get(`/tasks/${taskId}`)).body
    expect(task).toMatchObject({ reminderOffsetMinutes: 60, estimatedDurationMinutes: 90 })
    expect((await lauf(rule.id)).undoneAt).toBeNull()

    const rest = await luca.client.post(`/automation/runs/${run.id}/undo`, {})
    expect(rest.body).toMatchObject({ status: 'UNDONE', revertedFieldCount: 2 })
    task = (await luca.client.get(`/tasks/${taskId}`)).body
    expect(task).toMatchObject({
      reminderOffsetMinutes: 60,
      estimatedDurationMinutes: 30,
      descriptionMd: null,
    })
    expect((await lauf(rule.id)).undoneAt).not.toBeNull()

    // Ein zweites Mal: nichts mehr zu tun.
    const nochmal = await luca.client.post(`/automation/runs/${run.id}/undo`, {})
    expect(nochmal.body.status).toBe('NOTHING_TO_UNDO')
  })

  // Das Zurücknehmen löst keine Regeln aus — sonst täte die nächste es gleich wieder.
  it('löst beim Zurücknehmen keine Regeln aus', async () => {
    const rule = await regel(dreiFelder)
    const { run } = await aufgabeMitRegellauf(rule.id)
    const vorher = await harness.dataSource.query('SELECT count(*) AS n FROM automation_outbox')
    await luca.client.post(`/automation/runs/${run.id}/undo`, {})
    const nachher = await harness.dataSource.query('SELECT count(*) AS n FROM automation_outbox')
    expect(nachher).toEqual(vorher)
  })

  it('meldet ein von Hand geändertes Feld als Konflikt — force setzt trotzdem zurück', async () => {
    const rule = await regel(dreiFelder)
    const { taskId, run } = await aufgabeMitRegellauf(rule.id)
    await luca.client.patch(`/tasks/${taskId}`, { reminderOffsetMinutes: 120 })

    const konflikt = await luca.client.post(`/automation/runs/${run.id}/undo`, {})
    expect(konflikt.status).toBe(409)
    expect(konflikt.body.status).toBe('CONFLICT')
    expect(konflikt.body.conflicts).toEqual([
      expect.objectContaining({ field: 'reminderOffsetMinutes', expected: 1440, current: 120 }),
    ])
    // Nichts wurde angefasst.
    expect((await luca.client.get(`/tasks/${taskId}`)).body.estimatedDurationMinutes).toBe(90)

    const trotzdem = await luca.client.post(`/automation/runs/${run.id}/undo`, { force: true })
    expect(trotzdem.status).toBe(200)
    expect((await luca.client.get(`/tasks/${taskId}`)).body).toMatchObject({
      reminderOffsetMinutes: 60,
      estimatedDurationMinutes: 30,
    })
  })

  it('legt eine angelegte Aufgabe in den Papierkorb — wiederherstellbar', async () => {
    const rule = await regel({
      actions: [
        {
          config: {
            type: 'CREATE_TASK',
            templateId: null,
            asSubtaskOfTrigger: false,
            fields: { title: wert('Folgeaufgabe') },
          },
        },
      ],
    })
    const { run } = await aufgabeMitRegellauf(rule.id)
    const angelegt = run.changes.find((c) => c.op === 'CREATE')!

    const undo = await luca.client.post(`/automation/runs/${run.id}/undo`, {})
    expect(undo.body).toMatchObject({ status: 'UNDONE', deletedEntityCount: 1 })
    const [entityId] = (
      await harness.dataSource.query<Array<{ entity_id: string }>>(
        'SELECT entity_id FROM automation_run_changes WHERE id = $1',
        [angelegt.id],
      )
    ).map((r) => r.entity_id)
    expect((await luca.client.get(`/tasks/${entityId}`)).status).toBe(404)

    const trash = await luca.client.get('/trash')
    expect(JSON.stringify(trash.body)).toContain('Folgeaufgabe')
    const restored = await luca.client.post(`/trash/tasks/${entityId}/restore`)
    expect([200, 201, 204]).toContain(restored.status)
    expect((await luca.client.get(`/tasks/${entityId}`)).status).toBe(200)
  })

  it('übergeht einen Hinweis und sagt, dass er nicht zurückzuholen ist', async () => {
    const rule = await regel({
      actions: [
        { config: { type: 'NOTIFY', message: 'Titel geändert' } },
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: { estimatedDurationMinutes: wert(60) },
          },
        },
      ],
    })
    const { run } = await aufgabeMitRegellauf(rule.id)
    expect(run.notifyMessages).toEqual(['Titel geändert'])
    const hinweis = run.changes.find((c) => c.op === 'NOTIFY')!
    expect(hinweis.undoState).toBe('NOT_UNDOABLE')

    const undo = await luca.client.post(`/automation/runs/${run.id}/undo`, {})
    expect(undo.body).toMatchObject({ status: 'UNDONE', revertedFieldCount: 1 })
    expect(undo.body.notUndoable).toEqual([
      { changeId: hinweis.id, message: 'Ein Hinweis lässt sich nicht zurückholen.' },
    ])
  })

  it('nennt die Folgeläufe, die dieser Lauf ausgelöst hat', async () => {
    const erste = await regel({
      name: 'Erste',
      actions: [
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: { estimatedDurationMinutes: wert(60) },
          },
        },
      ],
    })
    await regel({
      name: 'Zweite',
      reactToAutomation: true,
      triggerConfig: { type: 'FIELD_CHANGED', fields: ['estimatedDurationMinutes'] },
      actions: [{ config: { type: 'NOTIFY', message: 'Dauer' } }],
    })
    const task = await luca.client.post('/tasks', { title: 'Alt' })
    await luca.client.patch(`/tasks/${task.body.id}`, { title: 'Neu' })
    await abarbeiten()
    expect((await lauf(erste.id)).childRunCount).toBe(1)
  })

  // Der Trigger setzt bei ganztägigen Terminen Beginn und Ende — das darf
  // beim Zurücknehmen keinen Konflikt ergeben.
  it('meldet bei einem ganztägigen Termin keinen Konflikt', async () => {
    const rule = await regel({
      entityType: 'EVENT',
      actions: [
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: { startDate: wert('2026-12-01'), endDate: wert('2026-12-02') },
          },
        },
      ],
    })
    const event = await luca.client.post('/events', {
      title: 'Ferien',
      isAllDay: true,
      startDate: '2026-11-02',
      endDate: '2026-11-03',
    })
    await luca.client.patch(`/events/${event.body.id}`, { title: 'Ferien, verschoben' })
    await abarbeiten()
    const run = await lauf(rule.id)
    expect(run.status).toBe('SUCCEEDED')

    const undo = await luca.client.post(`/automation/runs/${run.id}/undo`, {})
    expect(undo.status, JSON.stringify(undo.body)).toBe(200)
    expect(undo.body).toMatchObject({ status: 'UNDONE', conflicts: [] })
    const nachher = (await luca.client.get(`/events/${event.body.id}`)).body
    expect(nachher).toMatchObject({ startDate: '2026-11-02', endDate: '2026-11-03' })
  })

  /*
   * Wer einmal etwas zurückgenommen hat, darf später verschwinden, ohne dass
   * eine Bedingung bricht. Benutzer lassen sich in der Anwendung heute nicht
   * löschen — geprüft wird
   * deshalb genau, was ein Löschen täte: der Fremdschlüssel nullt, und die
   * einseitige Bedingung lässt „zurückgenommen, von niemandem mehr" zu.
   */
  it('verträgt es, wenn der Zurücknehmende verschwindet', async () => {
    const rule = await regel(dreiFelder)
    const { run } = await aufgabeMitRegellauf(rule.id)
    await luca.client.post(`/automation/runs/${run.id}/undo`, {})

    const [fk] = await harness.dataSource.query<Array<{ confdeltype: string }>>(
      `SELECT confdeltype FROM pg_constraint WHERE conname = 'fk_automation_runs_undone_by_user_id'`,
    )
    expect(fk!.confdeltype).toBe('n') // ON DELETE SET NULL

    await harness.dataSource.query(
      'UPDATE automation_runs SET undone_by_user_id = NULL WHERE id = $1',
      [run.id],
    )
    const [row] = await harness.dataSource.query<Array<{ undone_at: Date | null }>>(
      'SELECT undone_at FROM automation_runs WHERE id = $1',
      [run.id],
    )
    expect(row!.undone_at).not.toBeNull()
  })
})

describe('Hinweise', () => {
  // Nichts wird gesendet — die offenen Tabs erfahren davon.
  it('meldet einen Hinweis an die offenen Tabs, ohne etwas zu versenden', async () => {
    await regel({ actions: [{ config: { type: 'NOTIFY', message: 'Achtung' } }] })
    const tab = await strom(harness, luca)
    await sitzungVon(tab)
    const task = await luca.client.post('/tasks', { title: 'Alt' })
    await luca.client.patch(`/tasks/${task.body.id}`, { title: 'Neu' })
    await abarbeiten()
    const ereignis = await tab.waitFor(
      (event) =>
        event.event === 'change' &&
        (event.data as { entity_type: string; op: string }).entity_type === 'AUTOMATION_RUN' &&
        (event.data as { op: string }).op === 'notify',
    )
    const runId = (ereignis.data as { entity_id: string }).entity_id
    const run = await luca.client.get(`/automation/runs/${runId}`)
    expect(run.body.notifyMessages).toEqual(['Achtung'])
  })
})
