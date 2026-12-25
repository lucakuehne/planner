import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner'
import { AutomationDispatcher } from '../src/automation/automation-dispatcher.service'
import { CompletedBySteps1788710000000 } from '../src/database/migrations/1788710000000-CompletedBySteps'
import { createFirstUser, createShipment, createShop, statusesOf, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Schritte-Grundlage (`docs/entwurf-mehrteilige-aufgaben.md`, Paket P1):
 * Selbstabschluss der Elternaufgabe, nächster Schritt, «Zu planen» und
 * «Aktuell».
 */
let harness: ApiHarness
let dispatcher: AutomationDispatcher
let luca: TestUser

beforeAll(async () => {
  harness = await startApiHarness()
  dispatcher = harness.app.get(AutomationDispatcher)
}, 180_000)

afterAll(async () => {
  await harness?.stop()
})

beforeEach(async () => {
  await harness.reset()
  luca = await createFirstUser(harness)
})

const WEEKLY = { afterCompletion: { offset: { count: 1, unit: 'WEEK' }, dueOffsetDays: null } }

async function newTask(title: string, body: Record<string, unknown> = {}): Promise<any> {
  const response = await luca.client.post('/tasks', { title, ...body })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

async function link(taskId: string, blockedByTaskId: string): Promise<void> {
  const response = await luca.client.post(`/tasks/${taskId}/dependencies`, { blockedByTaskId })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
}

/** Eltern mit Schritten; `flow` verbindet jeden mit dem vorherigen. */
async function withSteps(
  title: string,
  steps: string[],
  { flow = true, parent: body = {} }: { flow?: boolean; parent?: Record<string, unknown> } = {},
): Promise<{ parent: string; steps: string[] }> {
  const parent = (await newTask(title, body)).id as string
  const ids: string[] = []
  for (const step of steps) {
    const id = (await newTask(step, { parentTaskId: parent })).id as string
    if (flow && ids.length > 0) await link(id, ids[ids.length - 1]!)
    ids.push(id)
  }
  return { parent, steps: ids }
}

const complete = (id: string, body: Record<string, unknown> = {}) =>
  luca.client.post(`/tasks/${id}/complete`, body)
const reopen = (id: string) => luca.client.post(`/tasks/${id}/reopen`)

async function done(id: string, body: Record<string, unknown> = {}): Promise<void> {
  const response = await complete(id, body)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
}

async function reopened(id: string): Promise<void> {
  const response = await reopen(id)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
}

async function setStatus(id: string, category: string) {
  const statusId = (await statusesOf(luca))[category]!.id
  return luca.client.patch(`/tasks/${id}`, { statusId })
}

async function stateOf(id: string): Promise<{ category: string; bySteps: boolean }> {
  const [row] = await harness.dataSource.query<
    Array<{ category: string; completed_by_steps: boolean; completed_at: Date | null }>
  >(
    `SELECT s.category, t.completed_by_steps, t.completed_at
       FROM tasks t JOIN statuses s ON s.id = t.status_id WHERE t.id = $1`,
    [id],
  )
  expect(row!.completed_at !== null, 'completed_at folgt der Kategorie').toBe(
    row!.category === 'DONE',
  )
  return { category: row!.category, bySteps: row!.completed_by_steps }
}

const AUTO = { category: 'DONE', bySteps: true }
const BY_HAND = { category: 'DONE', bySteps: false }
const OPEN = { category: 'OPEN', bySteps: false }

async function actions(id: string): Promise<string[]> {
  const rows = await harness.dataSource.query<Array<{ action: string }>>(
    `SELECT action FROM activity_log WHERE entity_id = $1 ORDER BY created_at, id`,
    [id],
  )
  return rows.map((row) => row.action)
}

async function signalCount(id: string, op: string): Promise<number> {
  const rows = await harness.dataSource.query<Array<{ signals: unknown }>>(
    `SELECT signals FROM automation_outbox WHERE entity_id = $1`,
    [id],
  )
  return rows.filter((row) => JSON.stringify(row.signals).includes(op)).length
}

async function titles(filter: Record<string, unknown>): Promise<string[]> {
  const response = await luca.client.get(
    `/tasks?filter=${encodeURIComponent(JSON.stringify(filter))}`,
  )
  expect(response.status).toBe(200)
  expect(response.body.total).toBe(response.body.items.length)
  return (response.body.items as Array<{ title: string }>).map((task) => task.title).sort()
}

describe('Selbstabschluss', () => {
  it('der letzte Schritt per Häkchen schliesst die Eltern, genau einmal', async () => {
    const { parent, steps } = await withSteps('Umzug', ['Planen', 'Packen'])
    await done(steps[0]!)
    expect(await stateOf(parent)).toEqual(OPEN)
    await done(steps[1]!)
    expect(await stateOf(parent)).toEqual(AUTO)
    // Nochmals abhaken: kein zweiter Eintrag.
    await done(steps[1]!)
    const log = await actions(parent)
    expect(log.filter((action) => action === 'completed_by_steps')).toHaveLength(1)
    expect(log).not.toContain('completed')
    expect(await signalCount(parent, 'TASK_COMPLETED')).toBe(1)
  })

  it('der letzte Schritt über das Statusfeld schliesst die Eltern', async () => {
    const { parent, steps } = await withSteps('Umzug', ['Planen', 'Packen'])
    await done(steps[0]!)
    expect((await setStatus(steps[1]!, 'DONE')).status).toBe(200)
    expect(await stateOf(parent)).toEqual(AUTO)
    expect((await actions(parent)).filter((a) => a === 'completed_by_steps')).toHaveLength(1)
    expect(await signalCount(parent, 'TASK_COMPLETED')).toBe(1)
  })

  it('eine Checkliste schliesst sich nicht', async () => {
    const { parent, steps } = await withSteps('Einpacken', ['Pass', 'Zelt'], { flow: false })
    for (const step of steps) await done(step)
    expect(await stateOf(parent)).toEqual(OPEN)
  })

  it('Löschen oder Abbrechen des letzten offenen Schritts schliesst nicht', async () => {
    const first = await withSteps('Umzug', ['A', 'B', 'C'])
    await done(first.steps[0]!)
    await done(first.steps[1]!)
    expect((await luca.client.delete(`/tasks/${first.steps[2]}`)).status).toBe(204)
    expect(await stateOf(first.parent)).toEqual(OPEN)

    const second = await withSteps('Garten', ['A', 'B'])
    await done(second.steps[0]!)
    expect((await setStatus(second.steps[1]!, 'CANCELLED')).status).toBe(200)
    expect(await stateOf(second.parent)).toEqual(OPEN)
  })

  it('selbst blockierte Eltern bleiben offen, auch wenn der Schritt die Sperre überging', async () => {
    const { parent, steps } = await withSteps('Umzug', ['Planen', 'Packen'])
    await link(parent, (await newTask('Kündigung')).id)
    await done(steps[1]!, { overrideDependencyLock: true })
    await done(steps[0]!)
    expect(await stateOf(parent)).toEqual(OPEN)
  })

  it('«Alle mit abschliessen» gilt als von Hand und steht einmal im Verlauf', async () => {
    const { parent, steps } = await withSteps('Umzug', ['Planen', 'Packen'])
    const asked = await complete(parent)
    expect(asked.status).toBe(409)
    expect(asked.body).toMatchObject({
      code: 'OPEN_SUBTASKS',
      message: 'Diese Aufgabe hat 2 offene Schritte.',
    })
    await done(parent, { completeSubtasks: true })
    expect(await stateOf(parent)).toEqual(BY_HAND)
    const log = await actions(parent)
    expect(log.filter((action) => action.startsWith('completed'))).toEqual(['completed'])

    // Ein Schritt wieder offen: Die von Hand geschlossene Aufgabe bleibt zu.
    await reopened(steps[1]!)
    expect(await stateOf(parent)).toEqual(BY_HAND)
    expect((await complete(parent)).body.message).toBe('Diese Aufgabe hat 1 offenen Schritt.')
  })

  it('zwei letzte Schritte gleichzeitig: Eltern erledigt, ein Eintrag, keine Verklemmung', async () => {
    for (let round = 0; round < 5; round++) {
      const { parent, steps } = await withSteps(`Runde ${round}`, ['A', 'B', 'C'], { flow: false })
      await link(steps[1]!, steps[0]!)
      await link(steps[2]!, steps[0]!)
      await done(steps[0]!)
      const results = await Promise.all([complete(steps[1]!), complete(steps[2]!)])
      expect(results.map((result) => result.status)).toEqual([201, 201])
      expect(await stateOf(parent)).toEqual(AUTO)
      expect((await actions(parent)).filter((a) => a === 'completed_by_steps')).toHaveLength(1)
    }
  })

  it('letzter Schritt und «Alle mit abschliessen» gleichzeitig verklemmen sich nicht', async () => {
    for (let round = 0; round < 5; round++) {
      const { parent, steps } = await withSteps(`Runde ${round}`, ['A', 'B'])
      await done(steps[0]!)
      const results = await Promise.all([
        complete(steps[1]!),
        complete(parent, { completeSubtasks: true }),
      ])
      expect(results.map((result) => result.status)).toEqual([201, 201])
      expect((await stateOf(parent)).category).toBe('DONE')
      expect((await actions(parent)).filter((a) => a.startsWith('completed'))).toHaveLength(1)
    }
  })
})

describe('Wieder öffnen', () => {
  async function closed(title = 'Umzug') {
    const flow = await withSteps(title, ['Planen', 'Packen'])
    for (const step of flow.steps) await done(step)
    expect(await stateOf(flow.parent)).toEqual(AUTO)
    return flow
  }

  it('ein Schritt wieder offen öffnet selbst abgeschlossene Eltern, per Knopf und Statusfeld', async () => {
    const one = await closed('Eins')
    await reopened(one.steps[1]!)
    expect(await stateOf(one.parent)).toEqual(OPEN)
    expect((await actions(one.parent)).filter((a) => a === 'reopened_by_steps')).toHaveLength(1)
    expect(await signalCount(one.parent, '"op":"REOPENED"')).toBe(1)

    const two = await closed('Zwei')
    expect((await setStatus(two.steps[0]!, 'OPEN')).status).toBe(200)
    expect(await stateOf(two.parent)).toEqual(OPEN)
  })

  it('von Hand wieder geöffnete Eltern schliessen erst mit dem nächsten Abhaken', async () => {
    const { parent, steps } = await closed()
    await reopened(parent)
    expect(await stateOf(parent)).toEqual(OPEN)
    expect(await stateOf(steps[1]!)).toEqual(BY_HAND)
    await reopened(steps[1]!)
    await done(steps[1]!)
    expect(await stateOf(parent)).toEqual(AUTO)
    expect((await setStatus(parent, 'OPEN')).status).toBe(200)
    expect(await stateOf(parent)).toEqual(OPEN)
  })

  it('ein neuer, zurückgeholter oder umgehängter offener Schritt öffnet sie', async () => {
    const added = await closed('Neu')
    await newTask('Putzen', { parentTaskId: added.parent })
    expect(await stateOf(added.parent)).toEqual(OPEN)

    const restored = await withSteps('Papierkorb', ['A', 'B', 'C'])
    expect((await luca.client.delete(`/tasks/${restored.steps[2]}`)).status).toBe(204)
    await done(restored.steps[0]!)
    await done(restored.steps[1]!)
    expect(await stateOf(restored.parent)).toEqual(AUTO)
    expect((await luca.client.post(`/trash/tasks/${restored.steps[2]}/restore`)).status).toBe(201)
    expect(await stateOf(restored.parent)).toEqual(OPEN)

    const moved = await closed('Umhängen')
    const loose = (await newTask('Lose')).id
    const response = await luca.client.patch(`/tasks/${loose}`, { parentTaskId: moved.parent })
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(await stateOf(moved.parent)).toEqual(OPEN)
  })

  it('Eltern zurückgeholt: Ein früher gelöschter Schritt bleibt weg, erst mit ihm öffnen sie', async () => {
    const { parent, steps } = await withSteps('Umzug', ['A', 'B', 'C'])
    await luca.client.delete(`/tasks/${steps[2]}`)
    await done(steps[0]!)
    await done(steps[1]!)
    await luca.client.delete(`/tasks/${parent}`)
    expect((await luca.client.post(`/trash/tasks/${parent}/restore`)).status).toBe(201)
    expect(await stateOf(parent)).toEqual(AUTO)
    expect((await luca.client.get(`/tasks/${parent}/subtasks`)).body).toHaveLength(2)
    expect((await luca.client.post(`/trash/tasks/${steps[2]}/restore`)).status).toBe(201)
    expect(await stateOf(parent)).toEqual(OPEN)
  })
})

describe('Eltern mit Wiederholung', () => {
  const openInstances = async (exceptId: string) =>
    harness.dataSource.query<Array<{ id: string }>>(
      `SELECT t.id FROM tasks t WHERE t.title = 'Wäsche' AND t.completed_at IS NULL
          AND t.deleted_at IS NULL AND t.id <> $1`,
      [exceptId],
    )

  it('ein Nachfolger beim Abschluss, keiner nach dem Öffnen des Schritts', async () => {
    const { parent, steps } = await withSteps('Wäsche', ['Füllen', 'Falten'], { parent: WEEKLY })
    await newTask('Danach')
    for (const step of steps) await done(step)
    expect(await stateOf(parent)).toEqual(AUTO)
    expect(await openInstances(parent)).toHaveLength(1)

    await reopened(steps[1]!)
    expect(await stateOf(parent)).toEqual(OPEN)
    expect(await openInstances(parent)).toHaveLength(0)
    await done(steps[1]!)
    expect(await openInstances(parent)).toHaveLength(1)
  })

  it('Folgeaufgabe mit Schritten schliesst sich am selben Tag: wieder genau eine offene', async () => {
    const { parent, steps } = await withSteps('Wäsche', ['Füllen', 'Falten'], { parent: WEEKLY })
    for (const step of steps) await done(step)
    const second = (await openInstances(parent))[0]!.id

    // Die Folgeaufgabe bekommt ihren eigenen Ablauf und wird noch heute fertig.
    const first = (await newTask('Füllen', { parentTaskId: second })).id as string
    const last = (await newTask('Falten', { parentTaskId: second })).id as string
    await link(last, first)
    await done(first)
    await done(last)
    expect(await stateOf(second)).toEqual(AUTO)
    const open = await openInstances(parent)
    expect(open).toHaveLength(1)
    expect(open[0]!.id).not.toBe(second)

    // Rückgängig am letzten Schritt: Die zweite ist wieder die einzige offene.
    await reopened(last)
    expect(await stateOf(second)).toEqual(OPEN)
    expect((await openInstances(parent)).map((task) => task.id)).toEqual([second])
    await done(last)
    expect(await stateOf(second)).toEqual(AUTO)
    expect(await openInstances(parent)).toHaveLength(1)
  })

  it('Nachfolger in Gebrauch: 409, der Schritt bleibt erledigt bzw. im Papierkorb', async () => {
    const { parent, steps } = await withSteps('Wäsche', ['Füllen', 'Falten', 'Bügeln'], {
      parent: WEEKLY,
    })
    await luca.client.delete(`/tasks/${steps[2]}`)
    await done(steps[0]!)
    await done(steps[1]!)
    const [successor] = await openInstances(parent)
    const comment = await luca.client.post(`/tasks/${successor!.id}/comments`, { bodyMd: 'Hallo' })
    expect(comment.status, JSON.stringify(comment.body)).toBe(201)

    const response = await reopen(steps[1]!)
    expect(response.status).toBe(409)
    expect(response.body).toMatchObject({
      code: 'SUCCESSOR_IN_USE',
      message:
        'Die Folgeaufgabe von «Wäsche» ist schon bearbeitet, verplant oder kommentiert. Schliesse sie ab oder lösche sie zuerst.',
    })
    expect(await stateOf(steps[1]!)).toEqual(BY_HAND)
    expect(await stateOf(parent)).toEqual(AUTO)

    expect((await luca.client.post(`/trash/tasks/${steps[2]}/restore`)).status).toBe(409)
    const [row] = await harness.dataSource.query<Array<{ deleted: boolean }>>(
      `SELECT deleted_at IS NOT NULL AS deleted FROM tasks WHERE id = $1`,
      [steps[2]],
    )
    expect(row!.deleted).toBe(true)
  })

  it('über das Statusfeld wieder geöffnet, räumt sie den Nachfolger weg', async () => {
    const task = await newTask('Wäsche', WEEKLY)
    await newTask('Danach')
    await done(task.id)
    expect(await openInstances(task.id)).toHaveLength(1)
    const response = await setStatus(task.id, 'OPEN')
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(await openInstances(task.id)).toHaveLength(0)
    // Und bekommt ihren Platz zurück.
    const page = await luca.client.get(
      `/tasks?filter=${encodeURIComponent(JSON.stringify({ topLevelOnly: true }))}`,
    )
    expect(page.body.items.map((item: { title: string }) => item.title)).toEqual([
      'Wäsche',
      'Danach',
    ])
  })
})

describe('Statuswechsel einer erledigten Serienaufgabe', () => {
  const rowOf = async (id: string) => {
    const [row] = await harness.dataSource.query<
      Array<{ series_id: string | null; deleted_at: Date | null; completed_at: Date | null }>
    >(`SELECT series_id, deleted_at, completed_at FROM tasks WHERE id = $1`, [id])
    return row!
  }
  const successorOf = async (id: string): Promise<string> => {
    const [row] = await harness.dataSource.query<Array<{ id: string }>>(
      `SELECT b.id FROM tasks a JOIN tasks b ON b.series_id = a.series_id AND b.id <> a.id
        WHERE a.id = $1`,
      [id],
    )
    return row!.id
  }

  it('nachträglich abgebrochen: die Serie läuft mit der Folgeaufgabe weiter', async () => {
    const task = await newTask('Giessen', WEEKLY)
    await done(task.id)
    const successor = await successorOf(task.id)
    const response = await setStatus(task.id, 'CANCELLED')
    expect(response.status, JSON.stringify(response.body)).toBe(200)

    const running = await rowOf(successor)
    expect(running).toMatchObject({ deleted_at: null, completed_at: null })
    expect(running.series_id).not.toBeNull()
    // Die abgebrochene ist ausgetreten und lässt sich öffnen, ohne sie zu stören.
    expect((await rowOf(task.id)).series_id).toBeNull()
    await reopened(task.id)
    expect((await rowOf(successor)).deleted_at).toBeNull()
  })

  it('Folgeaufgabe in Gebrauch: 409 mit eigenem Code, auch mit übergangener Sperre', async () => {
    const task = await newTask('Giessen', WEEKLY)
    await done(task.id)
    const successor = await successorOf(task.id)
    await luca.client.post(`/tasks/${successor}/comments`, { bodyMd: 'Hallo' })
    const statusId = (await statusesOf(luca)).OPEN!.id
    for (const extra of [{}, { overrideDependencyLock: true }]) {
      const response = await luca.client.patch(`/tasks/${task.id}`, { statusId, ...extra })
      expect(response.status).toBe(409)
      expect(response.body.code).toBe('SUCCESSOR_IN_USE')
    }
  })
})

describe('Ein Gang als Schritt', () => {
  /** Ablauf «Umzug» mit einem Abhol-Gang als letztem Schritt. */
  async function errandFlow() {
    const { parent, steps } = await withSteps('Umzug', ['Planen', 'Packen'])
    const created = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: await createShop(luca, 'Post'),
      planTask: true,
    })
    const errand = created.taskId as string
    const moved = await luca.client.patch(`/tasks/${errand}`, { parentTaskId: parent })
    expect(moved.status, JSON.stringify(moved.body)).toBe(200)
    const setShipmentDone = async (value: boolean) => {
      const response = await luca.client.post(
        `/procurement/shipments/${created.shipment.id}/done`,
        { done: value },
      )
      expect(response.status, JSON.stringify(response.body)).toBe(200)
    }
    return { parent, steps, errand, setShipmentDone }
  }

  it('erledigt ihn die Sendung als letzten, schliesst die Aufgabe; zurück öffnet sie', async () => {
    const { parent, steps, errand, setShipmentDone } = await errandFlow()
    for (const step of steps) await done(step)
    expect(await stateOf(parent)).toEqual(OPEN)
    await setShipmentDone(true)
    expect((await stateOf(errand)).category).toBe('DONE')
    expect(await stateOf(parent)).toEqual(AUTO)
    await setShipmentDone(false)
    expect(await stateOf(errand)).toEqual(OPEN)
    expect(await stateOf(parent)).toEqual(OPEN)
  })

  it('«doch nicht erledigt» öffnet auch eine später selbst geschlossene Aufgabe', async () => {
    const { parent, steps, setShipmentDone } = await errandFlow()
    await setShipmentDone(true)
    for (const step of steps) await done(step)
    expect(await stateOf(parent)).toEqual(AUTO)
    await setShipmentDone(false)
    expect(await stateOf(parent)).toEqual(OPEN)
  })

  it('Sendung erledigt und letzter Schritt abgehakt, gleichzeitig: keine Verklemmung', async () => {
    const { parent, steps, setShipmentDone } = await errandFlow()
    await done(steps[0]!)
    for (let round = 0; round < 5; round++) {
      await Promise.all([setShipmentDone(true), done(steps[1]!)])
      expect(await stateOf(parent)).toEqual(AUTO)
      await Promise.all([setShipmentDone(false), reopened(steps[1]!)])
      expect(await stateOf(parent)).toEqual(OPEN)
    }
  })
})

describe('Umsortieren und Statuswechsel gleichzeitig', () => {
  it('verklemmen sich an derselben Aufgabe nicht', async () => {
    const task = (await newTask('A')).id as string
    const other = (await newTask('B')).id as string
    const statuses = await statusesOf(luca)
    for (let round = 0; round < 10; round++) {
      const statusId = statuses[round % 2 === 0 ? 'ACTIVE' : 'OPEN']!.id
      const results = await Promise.all([
        luca.client.patch(`/tasks/${task}`, { statusId, sortAfterTaskId: other }),
        luca.client.patch(`/tasks/${task}`, { sortAfterTaskId: null }),
        luca.client.patch(`/tasks/${task}`, { sortBeforeTaskId: null }),
      ])
      expect(results.map((result) => result.status)).toEqual([200, 200, 200])
    }
  })

  it('auch nicht, wenn sich eine Serien-Aufgabe dabei selbst abschliesst', async () => {
    const { parent, steps } = await withSteps('Wäsche', ['Füllen', 'Falten'], { parent: WEEKLY })
    await done(steps[0]!)
    for (let round = 0; round < 5; round++) {
      const results = await Promise.all([
        complete(steps[1]!),
        luca.client.patch(`/tasks/${parent}`, { sortAfterTaskId: null }),
        luca.client.patch(`/tasks/${parent}`, { sortBeforeTaskId: null }),
      ])
      expect(results.map((result) => result.status)).toEqual([201, 200, 200])
      await reopened(steps[1]!)
    }
  })
})

describe('Regeln', () => {
  async function processAll(): Promise<void> {
    for (let round = 0; round < 10; round++) {
      const rows = await harness.dataSource.query<Array<{ id: string }>>(
        'SELECT id FROM automation_outbox WHERE processed_at IS NULL ORDER BY created_at, id',
      )
      if (rows.length === 0) return
      for (const row of rows) await dispatcher.processOutbox(row.id)
    }
  }

  it('eine Regel erledigt den letzten Schritt; Rückgängig des Laufs öffnet beide', async () => {
    const { parent, steps } = await withSteps('Umzug', ['Planen', 'Packen'])
    await done(steps[0]!)
    const statusId = (await statusesOf(luca)).DONE!.id
    const rule = await luca.client.post('/automation/rules', {
      name: 'Fertig',
      scope: 'GLOBAL',
      entityType: 'TASK',
      conditionTree: null,
      triggerConfig: { type: 'FIELD_CHANGED', fields: ['title'] },
      actions: [
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: { statusId: { kind: 'LITERAL', value: statusId } },
          },
        },
      ],
    })
    expect(rule.status, JSON.stringify(rule.body)).toBe(201)
    await luca.client.patch(`/tasks/${steps[1]}`, { title: 'Alles packen' })
    await processAll()
    expect(await stateOf(steps[1]!)).toEqual(BY_HAND)
    expect(await stateOf(parent)).toEqual(AUTO)

    const runs = await luca.client.get(`/automation/runs?ruleId=${rule.body.id}`)
    const undo = await luca.client.post(`/automation/runs/${runs.body.items[0].id}/undo`, {})
    expect(undo.body, JSON.stringify(undo.body)).toMatchObject({ status: 'UNDONE' })
    expect(await stateOf(steps[1]!)).toEqual(OPEN)
    expect(await stateOf(parent)).toEqual(OPEN)
  })
})

describe('Nächster Schritt im Vertrag', () => {
  it('parent und stepFlow in Liste, Einzelabruf und Schritten', async () => {
    const { parent, steps } = await withSteps('Umzug', ['Planen', 'Packen', 'Putzen'])
    await withSteps('Einpacken', ['Pass'], { flow: false })
    await done(steps[0]!)

    const flow = {
      readyCount: 1,
      next: { id: steps[1], title: 'Packen', position: 2 },
      waiting: [],
    }
    const single = (await luca.client.get(`/tasks/${parent}`)).body
    expect(single).toMatchObject({ parent: null, stepFlow: flow, subtaskCount: 3 })

    const list = (await luca.client.get('/tasks')).body.items as any[]
    const byTitle = new Map(list.map((task) => [task.title, task]))
    expect(byTitle.get('Umzug').stepFlow).toEqual(flow)
    expect(byTitle.get('Einpacken').stepFlow).toBeNull()

    const children = (await luca.client.get(`/tasks/${parent}/subtasks`)).body as any[]
    expect(children).toHaveLength(3)
    for (const child of children) {
      expect(child.parent).toEqual({
        id: parent,
        title: 'Umzug',
        statusCategory: 'OPEN',
        latestEndAt: null,
      })
      expect(child.stepFlow).toBeNull()
    }
  })

  it('braucht bei 20 Abläufen gleich viele Abfragen wie bei einem', async () => {
    const count = async (): Promise<number> => {
      const spy = vi.spyOn(PostgresQueryRunner.prototype, 'query')
      try {
        await titles({ topLevelOnly: true })
        return spy.mock.calls.length
      } finally {
        spy.mockRestore()
      }
    }
    await withSteps('Ablauf 0', ['A', 'B'])
    const one = await count()
    expect(one).toBeGreaterThan(0)
    for (let index = 1; index < 20; index++) await withSteps(`Ablauf ${index}`, ['A', 'B'])
    expect(await count()).toBe(one)
  }, 60_000)
})

describe('Zu planen (forPlanning)', () => {
  it('zeigt bei Abläufen die bereiten Schritte, sonst die Aufgabe selbst', async () => {
    await newTask('Einzeln')
    await withSteps('Checkliste', ['Pass', 'Zelt'], { flow: false })
    const flow = await withSteps('Umzug', ['Planen', 'Packen'])
    await newTask('Lampen', { parentTaskId: flow.parent })
    const finished = await withSteps('Fertig', ['F1', 'F2'])
    for (const step of finished.steps) await done(step)
    await reopened(finished.parent)
    const stuck = await withSteps('Klemmt', ['K1', 'K2'])
    await link(stuck.steps[0]!, (await newTask('Lieferung')).id)

    expect(await titles({ forPlanning: true })).toEqual([
      'Checkliste',
      'Einzeln',
      'Fertig',
      'Lampen',
      'Lieferung',
      'Planen',
    ])
    await done(flow.steps[0]!)
    expect(await titles({ forPlanning: true })).toContain('Packen')
    expect(await titles({ forPlanning: true })).not.toContain('Planen')
    // Mit anderen Filtern verknüpft (UND).
    expect(await titles({ forPlanning: true, query: 'Packen' })).toEqual(['Packen'])
  })

  it('ordnet einen Schritt ohne eigene Frist bei der seiner Aufgabe ein und nennt sie', async () => {
    const due = (day: string) => ({ latestEndAt: `${day}T10:00:00.000Z` })
    await newTask('Spät', due('2026-09-20'))
    await newTask('Ohne Frist')
    const { parent } = await withSteps('Umzug', ['Planen', 'Packen'], { parent: due('2026-09-04') })
    await newTask('Früh', due('2026-09-02'))

    const filter = encodeURIComponent(JSON.stringify({ forPlanning: true, sort: 'dueDate' }))
    const items = (await luca.client.get(`/tasks?filter=${filter}`)).body.items as any[]
    expect(items.map((task) => task.title)).toEqual(['Früh', 'Planen', 'Spät', 'Ohne Frist'])
    const own = (await luca.client.get(`/tasks/${parent}`)).body.latestEndAt
    expect(own).not.toBeNull()
    expect(items[1]).toMatchObject({ latestEndAt: null, parent: { latestEndAt: own } })
  })

  it('unter geschlossenen Eltern steht kein Schritt', async () => {
    const { parent, steps } = await withSteps('Umzug', ['Planen', 'Packen'])
    await done(parent, { completeSubtasks: true })
    await reopened(steps[0]!)
    expect(await titles({ forPlanning: true })).toEqual([])
  })
})

describe('Aktuell', () => {
  it('zeigt bereite Schritte, blockierte nur im Kalender', async () => {
    const parent = (await newTask('Umzug')).id
    const add = async (title: string, day: string) =>
      (await newTask(title, { parentTaskId: parent, latestEndAt: `${day}T10:00:00.000Z` })).id
    await add('Heute bereit', '2026-09-03')
    const first = await add('Später', '2026-09-20')
    for (const [title, day] of [
      ['Heute blockiert', '2026-09-03'],
      ['Morgen blockiert', '2026-09-04'],
      ['Überfällig blockiert', '2026-09-01'],
    ] as const) {
      await link(await add(title, day), first)
    }
    await add('Morgen bereit', '2026-09-04')
    await add('Überfällig bereit', '2026-09-01')
    // Blockierte Aufgaben der obersten Ebene bleiben sichtbar.
    const top = await newTask('Oben blockiert', { latestEndAt: '2026-09-03T10:00:00.000Z' })
    await link(top.id, first)

    const today = async () => {
      const { body } = await luca.client.get('/calendar/today?date=2026-09-03')
      const names = (chips: Array<{ title: string }>) => chips.map((chip) => chip.title).sort()
      return {
        today: names(body.dueTasks),
        tomorrow: names(body.tomorrow.dueTasks),
        overdue: names(body.overdueTasks),
      }
    }
    expect(await today()).toEqual({
      today: ['Heute bereit', 'Oben blockiert'],
      tomorrow: ['Morgen bereit'],
      overdue: ['Überfällig bereit'],
    })

    const window = await luca.client.get('/calendar/window?from=2026-09-01&to=2026-09-07')
    expect(window.body.dueChips.map((chip: { title: string }) => chip.title)).toEqual(
      expect.arrayContaining(['Heute blockiert', 'Morgen blockiert', 'Überfällig blockiert']),
    )

    await done(first)
    expect((await today()).today).toContain('Heute blockiert')
  })

  it('Fälligkeiten und Zeitblöcke nennen die Elternaufgabe', async () => {
    const parent = (await newTask('Umzug')).id
    const step = await newTask('Planen', {
      parentTaskId: parent,
      latestEndAt: '2026-09-03T10:00:00.000Z',
    })
    await newTask('Allein', { latestEndAt: '2026-09-03T10:00:00.000Z' })
    const block = await luca.client.post('/time-blocks', {
      taskId: step.id,
      startsAt: '2026-09-03T08:00:00.000Z',
      endsAt: '2026-09-03T09:00:00.000Z',
    })
    expect(block.status, JSON.stringify(block.body)).toBe(201)
    const { body } = await luca.client.get('/calendar/window?from=2026-09-01&to=2026-09-07')
    const byTitle = (rows: any[]) => rows.map((row) => [row.title, row.parentTitle]).sort()
    expect(byTitle(body.dueChips)).toEqual([
      ['Allein', null],
      ['Planen', 'Umzug'],
    ])
    expect(byTitle(body.timeBlocks)).toEqual([['Planen', 'Umzug']])
  })
})

describe('Meldungen', () => {
  it('sprechen von Schritten', async () => {
    const { parent, steps } = await withSteps('Umzug', ['Planen'], { flow: false })
    const other = (await newTask('Andere')).id
    const patch = async (id: string, parentTaskId: string) =>
      (await luca.client.patch(`/tasks/${id}`, { parentTaskId })).body.message
    expect(await patch(other, other)).toBe('Eine Aufgabe kann nicht ihr eigener Schritt sein.')
    expect(await patch(other, steps[0]!)).toBe('Schritte sind nur eine Ebene tief möglich.')
    expect(await patch(parent, other)).toBe(
      'Diese Aufgabe hat selbst Schritte und kann deshalb keiner werden.',
    )
  })
})

describe('Migration', () => {
  it('geht zurück und wieder hin', async () => {
    const runner = harness.dataSource.createQueryRunner()
    const migration = new CompletedBySteps1788710000000()
    const column = () => runner.hasColumn('tasks', 'completed_by_steps')
    try {
      const { id } = await newTask('Bleibt')
      expect(await column()).toBe(true)
      await migration.down(runner)
      expect(await column()).toBe(false)
      await migration.up(runner)
      expect(await column()).toBe(true)
      expect(await stateOf(id)).toEqual(OPEN)
    } finally {
      await runner.release()
    }
  })
})
