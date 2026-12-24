import { randomUUID } from 'node:crypto'
import {
  describeReadyAt,
  EMPTY_CHANGE_VALUES,
  toLocal,
  type DictationChangeDraft,
  type DictationTargetCandidate,
} from '@planner/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ChangeFeedService, type ReadyJob } from '../src/activity/change-feed.service'
import { AutomationDispatcher } from '../src/automation/automation-dispatcher.service'
import { DependencyWait1788720000000 } from '../src/database/migrations/1788720000000-DependencyWait'
import { BriefingService } from '../src/notifications/briefing.service'
import { StepReadyService } from '../src/notifications/step-ready.service'
import { lockTaskGraph } from '../src/tasks/task-lock'
import { commitOk, enableFakeDictation, fixDictationClock } from './dictation-helpers'
import {
  createFirstUser,
  createShipment,
  createShop,
  inviteUser,
  statusesOf,
  type TestUser,
} from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Wartezeit nach einem Vorgänger und Überbrücken beim Löschen eines Schritts
 * (`docs/entwurf-mehrteilige-aufgaben.md`, 6.1 bis 6.4 und 18; Paket P2).
 */
let harness: ApiHarness
let dispatcher: AutomationDispatcher
let stepReady: StepReadyService
let luca: TestUser
/** Was nach den Commits als Auftrag eingestellt worden wäre. */
let jobs: ReadyJob[] = []

beforeAll(async () => {
  enableFakeDictation()
  fixDictationClock()
  harness = await startApiHarness()
  dispatcher = harness.app.get(AutomationDispatcher)
  stepReady = harness.app.get(StepReadyService)
  harness.app.get(ChangeFeedService).onReadyJobs((ready) => jobs.push(...ready))
}, 180_000)

afterAll(async () => {
  await harness?.stop()
})

beforeEach(async () => {
  await harness.reset()
  luca = await createFirstUser(harness)
  jobs = []
})

// ── Bausteine ────────────────────────────────────────────────────────────────

const MINUTE = 60_000

async function ok(response: Promise<{ status: number; body: any }>): Promise<any> {
  const result = await response
  expect([200, 201, 204], JSON.stringify(result.body)).toContain(result.status)
  return result.body
}

const sql = <T = any>(text: string, params: unknown[] = []): Promise<T[]> =>
  harness.dataSource.query(text, params)

const newTask = (title: string, body: Record<string, unknown> = {}): Promise<any> =>
  ok(luca.client.post('/tasks', { title, ...body }))

const link = (taskId: string, blockedByTaskId: string, waitMinutes?: number | null) =>
  ok(luca.client.post(`/tasks/${taskId}/dependencies`, { blockedByTaskId, waitMinutes }))

const setWait = (taskId: string, blockedByTaskId: string, waitMinutes: unknown) =>
  luca.client.patch(`/tasks/${taskId}/dependencies/${blockedByTaskId}`, { waitMinutes })

const unlink = (taskId: string, blockedByTaskId: string) =>
  ok(luca.client.delete(`/tasks/${taskId}/dependencies/${blockedByTaskId}`))

const complete = (id: string, body: Record<string, unknown> = {}) =>
  luca.client.post(`/tasks/${id}/complete`, body)
const done = (id: string, body: Record<string, unknown> = {}) => ok(complete(id, body))
const force = (id: string) => done(id, { overrideDependencyLock: true })
const reopened = (id: string) => ok(luca.client.post(`/tasks/${id}/reopen`))
const removed = (id: string) => ok(luca.client.delete(`/tasks/${id}`))
const restored = (id: string) => ok(luca.client.post(`/trash/tasks/${id}/restore`))
const purged = (id: string) => ok(luca.client.delete(`/trash/tasks/${id}`))
const task = (id: string): Promise<any> => ok(luca.client.get(`/tasks/${id}`))

async function setStatus(id: string, category: string, body: Record<string, unknown> = {}) {
  const statusId = (await statusesOf(luca))[category]!.id
  return luca.client.patch(`/tasks/${id}`, { statusId, ...body })
}

/** Ein Ablauf A → B → C …; `waits[i]` ist die Wartezeit nach dem i-ten Schritt. */
async function flow(names: string, waits: Array<number | null> = [], parentBody = {}) {
  const parent = (await newTask('Wäsche waschen', parentBody)).id as string
  const ids: Record<string, string> = {}
  let previous: string | null = null
  for (const [index, name] of [...names].entries()) {
    const id = (await newTask(name, { parentTaskId: parent })).id as string
    if (previous) await link(id, previous, waits[index - 1] ?? null)
    ids[name] = id
    previous = id
  }
  return { parent, ...ids } as { parent: string } & Record<string, string>
}

interface Row {
  ready_at: Date | null
  ready_notice: boolean
  completed_at: Date | null
  updated_at: Date
  version: number
  category: string
}

async function row(id: string): Promise<Row> {
  const [found] = await sql<Row>(
    `SELECT t.ready_at, t.ready_notice, t.completed_at, t.updated_at, t.version, s.category
       FROM tasks t JOIN statuses s ON s.id = t.status_id WHERE t.id = $1`,
    [id],
  )
  return found!
}

/** `id` wartet, und zwar `minutes` ab dem Abschluss von `after`, auf die volle Minute. */
async function expectWaits(id: string, after: string, minutes: number): Promise<Date> {
  const [waiting, blocker] = await Promise.all([row(id), row(after)])
  const end = Math.floor((blocker.completed_at!.getTime() + minutes * MINUTE) / MINUTE) * MINUTE
  expect(waiting.ready_at?.toISOString()).toBe(new Date(end).toISOString())
  expect(waiting.ready_notice).toBe(true)
  return new Date(end)
}

async function expectFree(id: string): Promise<void> {
  expect(await row(id)).toMatchObject({ ready_at: null, ready_notice: false })
}

/** Die Kanten zwischen lebenden Aufgaben als «A>C:50», wie der Vertrag sie zeigt. */
async function edges(parent: string): Promise<string[]> {
  const steps = (await ok(luca.client.get(`/tasks/${parent}/subtasks`))) as any[]
  return steps
    .flatMap((step) =>
      step.blockedBy.map(
        (blocker: any) =>
          `${blocker.title}>${step.title}${blocker.waitMinutes ? `:${blocker.waitMinutes}` : ''}`,
      ),
    )
    .sort()
}

/** Kein Rest vom Überbrücken: nur eigene Kanten, keine Stützen. */
async function expectClean(): Promise<void> {
  expect(await sql(`SELECT 1 FROM task_dependencies WHERE NOT is_own`)).toEqual([])
  expect(await sql(`SELECT 1 FROM task_dependency_bridges`)).toEqual([])
}

const actions = async (id: string): Promise<string[]> =>
  (
    await sql<{ action: string }>(
      `SELECT action FROM activity_log WHERE entity_id = $1 ORDER BY created_at, id`,
      [id],
    )
  ).map((entry) => entry.action)

async function processAll(): Promise<void> {
  for (let round = 0; round < 10; round++) {
    const rows = await sql<{ id: string }>(
      'SELECT id FROM automation_outbox WHERE processed_at IS NULL ORDER BY created_at, id',
    )
    if (rows.length === 0) return
    for (const { id } of rows) await dispatcher.processOutbox(id)
  }
}

/** Eine Regel, die eine umbenannte Aufgabe auf diesen Status setzt; liefert ihren Lauf. */
async function ruleSets(category: string, id: string): Promise<any> {
  const statusId = (await statusesOf(luca))[category]!.id
  const rule = await ok(
    luca.client.post('/automation/rules', {
      name: 'Setzen',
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
    }),
  )
  await ok(luca.client.patch(`/tasks/${id}`, { title: 'Umbenannt' }))
  await processAll()
  const runs = await ok(luca.client.get(`/automation/runs?ruleId=${rule.id}`))
  expect(runs.items).toHaveLength(1)
  return runs.items[0]
}

const undoRun = (id: string) => ok(luca.client.post(`/automation/runs/${id}/undo`, {}))

/** «… erledigt» bzw. «… löschen» per Diktat. */
async function dictate(id: string, title: string, op: 'DONE' | 'DELETE'): Promise<any> {
  const query = { title, day: null, dayFlexible: false, time: null, shop: null }
  const { results } = await ok(
    luca.client.post('/capture/dictation/targets', {
      entries: [
        { entryId: randomUUID(), op, targetKind: 'TASK', query, targetId: id, ready: false },
      ],
    }),
  )
  const chosen = results[0].candidates.find((c: DictationTargetCandidate) => c.entityId === id)
  const draft: DictationChangeDraft = {
    kind: 'CHANGE',
    title,
    fragment: 'erfunden',
    flags: [],
    hints: [],
    duplicate: null,
    op,
    targetKind: 'TASK',
    query,
    candidates: [chosen],
    targetState: 'FOUND',
    targetId: id,
    changes: { ...EMPTY_CHANGE_VALUES },
  }
  const entryId = randomUUID()
  const [result] = await commitOk(luca, [{ entryId, draft }])
  return { ...result, entryId }
}

const undoDictation = async (entryId: string): Promise<any> =>
  (await ok(luca.client.post('/capture/dictation/undo', { entryIds: [entryId] }))).results[0]

// ── ready_at über jeden Weg ──────────────────────────────────────────────────

describe('Bereit ab: jeder Weg rechnet neu', () => {
  it('Häkchen und Wieder öffnen; der Nachfolger gilt nicht als bearbeitet', async () => {
    const f = await flow('ABC', [50])
    const before = await row(f.B!)
    await expectFree(f.B!)
    await done(f.A!)
    const readyAt = await expectWaits(f.B!, f.A!, 50)
    expect(jobs).toEqual([{ taskId: f.B, readyAt }])
    expect(await task(f.B!)).toMatchObject({
      readyAt: readyAt.toISOString(),
      blockedBy: [{ id: f.A, title: 'A', statusCategory: 'DONE', waitMinutes: 50 }],
    })
    // Nur B wartet auf die Uhr; C bleibt wie heute.
    await expectFree(f.C!)
    await reopened(f.A!)
    await expectFree(f.B!)
    expect(await row(f.B!)).toMatchObject({
      updated_at: before.updated_at,
      version: before.version,
    })
    expect(await actions(f.B!)).toEqual(['created', 'dependency_added'])
  })

  it('Statusfeld hin und zurück, Abbrechen des Vorgängers', async () => {
    const f = await flow('AB', [30])
    expect((await setStatus(f.A!, 'DONE')).status).toBe(200)
    await expectWaits(f.B!, f.A!, 30)
    expect((await setStatus(f.A!, 'ACTIVE')).status).toBe(200)
    await expectFree(f.B!)
    await done(f.A!)
    // Was nicht stattfand, läuft nicht. Überbrückt wird beim Abbrechen nichts.
    expect((await setStatus(f.A!, 'CANCELLED')).status).toBe(200)
    await expectFree(f.B!)
    expect(await edges(f.parent)).toEqual(['A>B:30'])
    await done(f.B!)
  })

  it('zwei Vorgänger: das spätere Ende, sobald beide erledigt sind', async () => {
    const f = await flow('ABC', [null, 20])
    await link(f.C!, f.A!, 90)
    await done(f.A!)
    await expectFree(f.C!)
    await done(f.B!)
    await expectWaits(f.C!, f.A!, 90)
  })

  it('«Alle mit abschliessen»: zusammen gerechnet, keine Meldung', async () => {
    const f = await flow('ABC', [50, 60])
    const after = await newTask('Zusammenlegen')
    await link(after.id, f.parent, 15)
    await done(f.parent, { completeSubtasks: true })
    for (const id of [f.B!, f.C!]) expect((await row(id)).ready_notice).toBe(false)
    await expectWaits(after.id, f.parent, 15)
    expect(jobs.map((job) => job.taskId)).toEqual([after.id])
  })

  it('Selbstabschluss zählt wie ein Häkchen; wartende Eltern schliessen sich nicht', async () => {
    const f = await flow('AB')
    const after = await newTask('Danach')
    await link(after.id, f.parent, 10)
    await done(f.A!)
    await done(f.B!)
    expect((await row(f.parent)).category).toBe('DONE')
    await expectWaits(after.id, f.parent, 10)
    await reopened(f.B!)
    await expectFree(after.id)

    const start = await newTask('Zuerst')
    await link(f.parent, start.id, 60)
    await done(start.id)
    await done(f.B!)
    expect((await row(f.parent)).category).toBe('OPEN')
  })

  it('Sendung erledigt und doch nicht: am Nachfolger des Gangs', async () => {
    const f = await flow('AB')
    const { shipment, taskId } = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: await createShop(luca, 'Post'),
      planTask: true,
    })
    await ok(luca.client.patch(`/tasks/${taskId}`, { parentTaskId: f.parent }))
    await link(f.B!, taskId, 25)
    await done(f.A!)
    const setDone = (value: boolean) =>
      ok(luca.client.post(`/procurement/shipments/${shipment.id}/done`, { done: value }))
    await setDone(true)
    await expectWaits(f.B!, taskId, 25)
    await setDone(false)
    await expectFree(f.B!)
    // Der Gang selbst wartet: Die Sendung ist trotzdem da, sie übergeht das.
    const lead = await newTask('Vorher', { parentTaskId: f.parent })
    await link(taskId, lead.id, 600)
    await done(lead.id)
    await setDone(true)
    expect((await row(taskId)).category).toBe('DONE')
  })

  it('Regel und ihr Rückgängig', async () => {
    const f = await flow('AB', [40])
    const run = await ruleSets('DONE', f.A!)
    expect(run.status).toBe('SUCCEEDED')
    await expectWaits(f.B!, f.A!, 40)
    expect(jobs.map((job) => job.taskId)).toEqual([f.B])
    expect((await undoRun(run.id)).status).toBe('UNDONE')
    await expectFree(f.B!)
  })

  it('Diktat «erledigt» und sein Rückgängig', async () => {
    const f = await flow('AB', [40])
    const result = await dictate(f.A!, 'A', 'DONE')
    expect(result).toMatchObject({ status: 'DONE' })
    await expectWaits(f.B!, f.A!, 40)
    expect((await undoDictation(result.entryId)).status).toBe('UNDONE')
    await expectFree(f.B!)
  })

  it('Status-Set ersetzt: ein Status wechselt die Kategorie', async () => {
    const f = await flow('AB', [45])
    expect((await setStatus(f.A!, 'ACTIVE')).status).toBe(200)
    const set = await ok(luca.client.get('/status-set'))
    const replace = (category: string) =>
      ok(
        luca.client.put('/status-set', {
          name: set.name,
          statuses: set.statuses.map((status: any) => ({
            id: status.id,
            name: status.name,
            color: status.color,
            category: status.category === 'ACTIVE' ? category : status.category,
          })),
        }),
      )
    await replace('DONE')
    await expectWaits(f.B!, f.A!, 45)
    await replace('ACTIVE')
    await expectFree(f.B!)
  })

  it('Kante anlegen, ändern, entfernen: zählt ab dem Abschluss von damals', async () => {
    const f = await flow('AB')
    await done(f.A!)
    await sql(
      `UPDATE tasks SET completed_at = completed_at - interval '10 minutes' WHERE id = $1`,
      [f.A],
    )
    expect((await setWait(f.B!, f.A!, 30)).body.readyAt).toBe(
      (await expectWaits(f.B!, f.A!, 30)).toISOString(),
    )
    // Verkürzt und damit schon abgelaufen: bereit, ohne Meldung.
    jobs = []
    await ok(setWait(f.B!, f.A!, 5))
    expect(await row(f.B!)).toMatchObject({ ready_notice: false })
    expect((await row(f.B!)).ready_at!.getTime()).toBeLessThan(Date.now())
    expect(jobs).toEqual([])
    await ok(setWait(f.B!, f.A!, null))
    await expectFree(f.B!)
    await ok(setWait(f.B!, f.A!, 60))
    await unlink(f.B!, f.A!)
    await expectFree(f.B!)
    await link(f.B!, f.A!, 60)
    await expectWaits(f.B!, f.A!, 60)
  })

  it('Vorgänger löschen, zurückholen, endgültig löschen', async () => {
    const f = await flow('AB', [50])
    await done(f.A!)
    await removed(f.A!)
    await expectFree(f.B!)
    await restored(f.A!)
    await expectWaits(f.B!, f.A!, 50)
    await removed(f.A!)
    await purged(f.A!)
    await expectFree(f.B!)
  })

  it('Eltern löschen: ihre Nachfolger und fremde Nachfolger der Schritte', async () => {
    const f = await flow('AB', [50])
    const afterParent = await newTask('Nach der Wäsche')
    const afterStep = await newTask('Nach A')
    await link(afterStep.id, f.A!, 20)
    await done(f.A!)
    await expectWaits(afterStep.id, f.A!, 20)
    await force(f.B!)
    await link(afterParent.id, f.parent, 20)
    await expectWaits(afterParent.id, f.parent, 20)
    await removed(f.parent)
    await expectFree(afterParent.id)
    await expectFree(afterStep.id)
    await expectClean()
    await restored(f.parent)
    await expectWaits(afterParent.id, f.parent, 20)
    await expectWaits(afterStep.id, f.A!, 20)
  })

  it('Umhängen lässt Kante und Wartezeit stehen', async () => {
    const f = await flow('AB', [50])
    await done(f.A!)
    const other = await newTask('Andere')
    await ok(luca.client.patch(`/tasks/${f.B}`, { parentTaskId: other.id }))
    await expectWaits(f.B!, f.A!, 50)
  })

  it('vorzeitig erledigt meldet nichts; vor der Zeit wieder offen wartet erneut', async () => {
    const f = await flow('AB', [50])
    await done(f.A!)
    await force(f.B!)
    expect((await row(f.B!)).ready_notice).toBe(false)
    jobs = []
    await reopened(f.B!)
    const readyAt = await expectWaits(f.B!, f.A!, 50)
    expect(jobs).toEqual([{ taskId: f.B, readyAt }])
  })
})

// ── Vertrag der Abhängigkeit ─────────────────────────────────────────────────

describe('Wartezeit setzen', () => {
  it('1 Minute bis 7 Tage, sonst 400; fehlende Kante 404', async () => {
    const f = await flow('ABC')
    for (const wrong of [0, -5, 10_081, 1.5, '30', undefined]) {
      expect((await setWait(f.B!, f.A!, wrong)).status, String(wrong)).toBe(400)
    }
    const post = await luca.client.post(`/tasks/${f.C}/dependencies`, {
      blockedByTaskId: f.A,
      waitMinutes: 10_081,
    })
    expect(post.status).toBe(400)
    for (const right of [1, 10_080, null]) {
      const response = await setWait(f.B!, f.A!, right)
      expect(response.status).toBe(200)
      expect(response.body.blockedBy[0].waitMinutes).toBe(right)
    }
    expect((await setWait(f.C!, f.A!, 5)).status).toBe(404)
    expect((await setWait(f.B!, randomUUID(), 5)).status).toBe(404)
    await removed(f.A!)
    expect((await setWait(f.B!, f.A!, 5)).status).toBe(404)
  })

  it('steht im Verlauf mit dem Vorgänger; derselbe Wert ändert nichts', async () => {
    const f = await flow('AB')
    await ok(setWait(f.B!, f.A!, 90))
    await ok(setWait(f.B!, f.A!, 90))
    await link(f.B!, f.A!, 90)
    const log = await sql(
      `SELECT changes FROM activity_log WHERE entity_id = $1 AND action = 'dependency_changed'`,
      [f.B],
    )
    expect(log).toEqual([
      {
        changes: [
          { field: 'blockedBy', from: 'A', to: 'A' },
          { field: 'waitMinutes', from: null, to: 90 },
        ],
      },
    ])
  })

  it('fremder Mandant 404, Leserecht 403', async () => {
    const f = await flow('AB', [10])
    const partner = await inviteUser(harness, luca)
    const path = `/tasks/${f.B}/dependencies/${f.A}`
    expect((await partner.client.patch(path, { waitMinutes: 5 })).status).toBe(404)
    await sql(`UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`, [luca.userId])
    expect((await setWait(f.B!, f.A!, 5)).status).toBe(403)
    expect(await sql(`SELECT wait_minutes FROM task_dependencies`)).toEqual([{ wait_minutes: 10 }])
  })
})

// ── WAITING_UNTIL ────────────────────────────────────────────────────────────

describe('Abschliessen vor der Zeit', () => {
  const messageFor = (readyAt: Date) => `Erst ab ${describeReadyAt(readyAt, new Date())} bereit.`

  it('409 beim Häkchen und beim Statusfeld, übersteuerbar; «in Arbeit» geht', async () => {
    const f = await flow('ABC', [50, 50])
    await done(f.A!)
    const readyAt = await expectWaits(f.B!, f.A!, 50)
    const expected = {
      code: 'WAITING_UNTIL',
      message: messageFor(readyAt),
      readyAt: readyAt.toISOString(),
    }
    for (const response of [await complete(f.B!), await setStatus(f.B!, 'DONE')]) {
      expect(response.status).toBe(409)
      expect(response.body).toMatchObject(expected)
    }
    expect((await setStatus(f.B!, 'ACTIVE')).status).toBe(200)
    expect((await setStatus(f.B!, 'DONE', { overrideDependencyLock: true })).status).toBe(200)
    await force(f.C!)
    // Schon erledigt: kein zweites Fragen.
    await done(f.C!)
    // Von erledigt auf abgebrochen und zurück ins Offene fragt auch niemand.
    expect((await setStatus(f.C!, 'CANCELLED')).status).toBe(200)
  })

  it('zuerst der offene Vorgänger, dann die Wartezeit, dann die offenen Schritte', async () => {
    const f = await flow('A')
    const lead = await newTask('Zuerst')
    await link(f.parent, lead.id, 30)
    const codeOf = async () => (await complete(f.parent)).body.code
    expect(await codeOf()).toBe('BLOCKED_BY_DEPENDENCY')
    await done(lead.id)
    expect(await codeOf()).toBe('WAITING_UNTIL')
    expect((await complete(f.parent, { overrideDependencyLock: true })).body.code).toBe(
      'OPEN_SUBTASKS',
    )
  })

  it('eine Regel scheitert mit derselben Meldung', async () => {
    const f = await flow('AB', [50])
    await done(f.A!)
    const readyAt = await expectWaits(f.B!, f.A!, 50)
    const run = await ruleSets('DONE', f.B!)
    expect(run).toMatchObject({ status: 'FAILED', errorMessage: messageFor(readyAt) })
    expect((await row(f.B!)).category).toBe('OPEN')
  })

  it('Rückgängig einer Regel stellt «erledigt» trotz Wartezeit wieder her', async () => {
    const f = await flow('AB', [50])
    await done(f.A!)
    await force(f.B!)
    const run = await ruleSets('OPEN', f.B!)
    expect(run.status).toBe('SUCCEEDED')
    await expectWaits(f.B!, f.A!, 50)
    expect((await undoRun(run.id)).status).toBe('UNDONE')
    expect((await row(f.B!)).category).toBe('DONE')
  })

  it('Rückgängig einer Regel startet eine abgelaufene Wartezeit nicht neu', async () => {
    const f = await flow('AB', [59])
    const after = await newTask('Danach')
    await link(after.id, f.parent, 30)
    await done(f.A!)
    await force(f.B!)
    // Alles ist 70 Minuten her: Die Aufgabe schloss sich damals selbst ab.
    const past = new Date(Date.now() - 70 * MINUTE)
    await sql(`UPDATE tasks SET completed_at = $1 WHERE completed_at IS NOT NULL`, [past])
    await ok(setWait(f.B!, f.A!, 58))
    await ok(setWait(after.id, f.parent, 29))
    const readyAt = (await row(f.B!)).ready_at
    const afterReadyAt = (await row(after.id)).ready_at
    expect(readyAt!.getTime()).toBeLessThan(Date.now())
    jobs = []

    const run = await ruleSets('OPEN', f.A!)
    expect(run.status).toBe('SUCCEEDED')
    await expectFree(f.B!)
    await expectFree(after.id)
    expect((await undoRun(run.id)).status).toBe('UNDONE')
    expect(await row(f.A!)).toMatchObject({ category: 'DONE', completed_at: past })
    expect(await row(f.parent)).toMatchObject({ category: 'DONE', completed_at: past })
    expect(await row(f.B!)).toMatchObject({ ready_at: readyAt, ready_notice: false })
    expect(await row(after.id)).toMatchObject({ ready_at: afterReadyAt, ready_notice: false })
    expect(jobs).toEqual([])
  })

  it('das Diktat verweist auf die Aufgabe', async () => {
    const f = await flow('AB', [50])
    await done(f.A!)
    const readyAt = await expectWaits(f.B!, f.A!, 50)
    expect(await dictate(f.B!, 'B', 'DONE')).toMatchObject({
      status: 'FAILED',
      error: {
        code: 'WAITING_UNTIL',
        message: `${messageFor(readyAt)} Bitte in der Aufgabe abschliessen.`,
        path: 'op',
      },
    })
  })
})

// ── Überbrücken ──────────────────────────────────────────────────────────────

describe('Überbrücken beim Löschen eines Schritts', () => {
  const FULL = ['A>B:50', 'B>C:120', 'C>D']

  it('der Nachfolger wartet auf den Vorgänger; Zurückholen macht es rückgängig', async () => {
    const f = await flow('ABCD', [50, 120])
    await removed(f.B!)
    expect(await edges(f.parent)).toEqual(['A>C:50', 'C>D'])
    await done(f.A!)
    await expectWaits(f.C!, f.A!, 50)
    await removed(f.C!)
    expect(await edges(f.parent)).toEqual(['A>D:50'])
    await expectWaits(f.D!, f.A!, 50)
    await restored(f.B!)
    expect(await edges(f.parent)).toEqual(['A>B:50', 'B>D:120'])
    await expectWaits(f.B!, f.A!, 50)
    await expectFree(f.D!)
    await restored(f.C!)
    expect(await edges(f.parent)).toEqual(FULL)
    await expectClean()
    expect(await actions(f.C!)).toEqual([
      'created',
      'dependency_added',
      'dependency_added',
      'deleted',
      'restored',
    ])
    // Zurückholen von B ergänzt und entfernt in einer Transaktion: gleiche Zeit,
    // zufällige Reihenfolge der Einträge. Deshalb nur, was vorkommt.
    expect((await actions(f.D!)).slice(2).sort()).toEqual([
      'dependency_added',
      'dependency_added',
      'dependency_removed',
      'dependency_removed',
    ])
  })

  it('ein gelöschter erledigter Schritt: der Nachfolger fällt auf dessen Vorgänger zurück', async () => {
    const f = await flow('ABC', [50, 120])
    await done(f.A!)
    await force(f.B!)
    await expectWaits(f.C!, f.B!, 120)
    await removed(f.B!)
    await expectWaits(f.C!, f.A!, 50)
  })

  it('an einer eigenen Kante gilt so lange das Längere', async () => {
    const f = await flow('ABC', [120])
    await link(f.C!, f.A!, 50)
    await removed(f.B!)
    expect(await edges(f.parent)).toEqual(['A>C:120'])
    await restored(f.B!)
    expect(await edges(f.parent)).toEqual(['A>B:120', 'A>C:50', 'B>C'])
    await expectClean()
  })

  it('nur unter Geschwistern', async () => {
    const f = await flow('ABC')
    const outside = await newTask('Fremd')
    await link(f.A!, outside.id, 10)
    await removed(f.A!)
    expect(await edges(f.parent)).toEqual(['B>C'])
    await expectClean()
  })

  it('Diktat löscht und nimmt zurück', async () => {
    const f = await flow('ABCD', [50, 120])
    const result = await dictate(f.B!, 'B', 'DELETE')
    expect(result.status).toBe('DELETED')
    expect(await edges(f.parent)).toEqual(['A>C:50', 'C>D'])
    expect((await undoDictation(result.entryId)).status).toBe('UNDONE')
    expect(await edges(f.parent)).toEqual(FULL)
    await expectClean()
  })

  it('Rückgängig einer Regel nimmt eine angelegte Aufgabe weg und überbrückt sie', async () => {
    const f = await flow('AC')
    await ok(
      luca.client.post('/automation/rules', {
        name: 'Nachfassen',
        scope: 'GLOBAL',
        entityType: 'TASK',
        conditionTree: null,
        triggerConfig: { type: 'FIELD_CHANGED', fields: ['title'] },
        actions: [
          {
            config: {
              type: 'CREATE_TASK',
              templateId: null,
              asSubtaskOfTrigger: false,
              fields: { title: { kind: 'LITERAL', value: 'B' } },
            },
          },
        ],
      }),
    )
    const trigger = await newTask('Auslöser')
    await ok(luca.client.patch(`/tasks/${trigger.id}`, { title: 'Los' }))
    await processAll()
    const [made] = await sql<{ id: string }>(`SELECT id FROM tasks WHERE title = 'B'`)
    await ok(luca.client.patch(`/tasks/${made!.id}`, { parentTaskId: f.parent }))
    await link(made!.id, f.A!, 15)
    await unlink(f.C!, f.A!)
    await link(f.C!, made!.id, 99)
    const { items } = await ok(luca.client.get('/automation/runs'))
    await undoRun(items[0].id)
    expect(await edges(f.parent)).toEqual(['A>C:15'])
    await restored(made!.id)
    expect(await edges(f.parent)).toEqual(['A>B:15', 'B>C:99'])
    await expectClean()
  })

  it('ein erzeugter Gang, der mit seiner Sendung verschwindet', async () => {
    const f = await flow('AC')
    const { shipment, taskId } = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: await createShop(luca, 'Post'),
      planTask: true,
    })
    // Roh umgehängt: Von Hand angefasst bliebe er liegen.
    await sql(`UPDATE tasks SET parent_task_id = $2 WHERE id = $1`, [taskId, f.parent])
    await unlink(f.C!, f.A!)
    await link(taskId, f.A!, 15)
    await link(f.C!, taskId, 99)
    await ok(luca.client.post(`/procurement/shipments/${shipment.id}/unready`))
    expect((await luca.client.get(`/tasks/${taskId}`)).status).toBe(404)
    expect(await edges(f.parent)).toEqual(['A>C:15'])
  })

  it('die Hand dazwischen gewinnt: übernommen, geändert, entfernt', async () => {
    const claimed = await flow('ABC', [50, 120])
    await removed(claimed.B!)
    await link(claimed.C!, claimed.A!)
    await restored(claimed.B!)
    expect(await edges(claimed.parent)).toEqual(['A>B:50', 'A>C:50', 'B>C:120'])

    const changed = await flow('ABC', [50, 120])
    await removed(changed.B!)
    // Dieselbe Zahl nochmals gespeichert ist noch kein Entscheid.
    await ok(setWait(changed.C!, changed.A!, 50))
    expect(await sql(`SELECT 1 FROM task_dependencies WHERE NOT is_own`)).toHaveLength(1)
    await ok(setWait(changed.C!, changed.A!, 20))
    await restored(changed.B!)
    expect(await edges(changed.parent)).toEqual(['A>B:50', 'A>C:20', 'B>C:120'])

    const cut = await flow('ABC', [50, 120])
    await removed(cut.B!)
    await unlink(cut.C!, cut.A!)
    expect(await edges(cut.parent)).toEqual([])
    await restored(cut.B!)
    expect(await edges(cut.parent)).toEqual(['A>B:50', 'B>C:120'])
    await expectClean()
  })

  it('Eltern samt Schritten löschen und zurück: kein Rest, auch nach früherem Löschen', async () => {
    const f = await flow('ABCD', [50, 120])
    await removed(f.parent)
    await expectClean()
    await restored(f.parent)
    expect(await edges(f.parent)).toEqual(FULL)
    await removed(f.B!)
    await removed(f.parent)
    // Ein einzelner Schritt holt die Eltern mit, die Geschwister nicht.
    await restored(f.C!)
    expect(await edges(f.parent)).toEqual([])
    await restored(f.A!)
    expect(await edges(f.parent)).toEqual(['A>C:50'])
    await restored(f.D!)
    await restored(f.B!)
    expect(await edges(f.parent)).toEqual(FULL)
    await expectClean()
  })

  it('mit der Aufgabe kommt nur zurück, was mit ihr ging', async () => {
    const f = await flow('ABC', [50, 120])
    await removed(f.B!)
    await removed(f.parent)
    await restored(f.parent)
    expect(await edges(f.parent)).toEqual(['A>C:50'])
    const { entryId } = await dictate(f.parent, 'Wäsche waschen', 'DELETE')
    expect((await undoDictation(entryId)).status).toBe('UNDONE')
    expect(await edges(f.parent)).toEqual(['A>C:50'])
    await restored(f.B!)
    expect(await edges(f.parent)).toEqual(['A>B:50', 'B>C:120'])
    await expectClean()
  })

  it('endgültig löschen bringt eine entfernte Überbrückung nicht zurück', async () => {
    const f = await flow('ABC', [50, 120])
    await removed(f.B!)
    await unlink(f.C!, f.A!)
    await removed(f.A!)
    await purged(f.B!)
    await restored(f.A!)
    expect(await edges(f.parent)).toEqual([])
  })

  it('endgültig gelöscht bleibt die Überbrückung, auch für einen Nachbarn im Papierkorb', async () => {
    const f = await flow('ABCD', [50, 120])
    await removed(f.B!)
    await purged(f.B!)
    expect(await edges(f.parent)).toEqual(['A>C:50', 'C>D'])
    const g = await flow('ABCD', [50, 120])
    await removed(g.C!)
    await removed(g.B!)
    await purged(g.B!)
    await restored(g.C!)
    expect(await edges(g.parent)).toEqual(expect.arrayContaining(['A>C:50', 'C>D']))
  })

  it('ein umgezogener Schritt verliert seine Überbrückung beim Zurückholen trotzdem', async () => {
    const f = await flow('ABC', [50, 120])
    await removed(f.B!)
    const other = await newTask('Andere')
    await ok(luca.client.patch(`/tasks/${f.C}`, { parentTaskId: other.id }))
    await restored(f.B!)
    expect((await task(f.C!)).blockedBy.map((blocker: any) => blocker.title)).toEqual(['B'])
    await expectClean()
  })

  it('Kanten Gelöschter zählen bei der Prüfung auf Kreise', async () => {
    const f = await flow('ABC')
    await removed(f.B!)
    await unlink(f.C!, f.A!)
    const response = await luca.client.post(`/tasks/${f.A}/dependencies`, { blockedByTaskId: f.C })
    expect(response.status).toBe(409)
  })
})

// ── Ansichten ────────────────────────────────────────────────────────────────

describe('Ansichten', () => {
  const today = () => ok(luca.client.get('/calendar/today'))
  const names = (rows: Array<{ title: string }>) => rows.map((entry) => entry.title).sort()
  const planning = async () =>
    names(
      (await ok(luca.client.get(`/tasks?filter=${encodeURIComponent('{"forPlanning":true}')}`)))
        .items,
    )
  /** Die Wartezeit ist um: der Vorgänger wurde früher fertig. */
  const elapse = (id: string) =>
    sql(`UPDATE tasks SET ready_at = date_trunc('minute', now()) WHERE id = $1`, [id])

  it('stepFlow trennt wartende von bereiten', async () => {
    const f = await flow('ABC', [50])
    await done(f.A!)
    const readyAt = await expectWaits(f.B!, f.A!, 50)
    expect((await task(f.parent)).stepFlow).toEqual({
      readyCount: 0,
      next: null,
      waiting: [{ id: f.B, title: 'B', position: 2, readyAt: readyAt.toISOString() }],
    })
    await elapse(f.B!)
    expect((await task(f.parent)).stepFlow).toEqual({
      readyCount: 1,
      next: { id: f.B, title: 'B', position: 2 },
      waiting: [],
    })
  })

  it('«Zu planen», «Aktuell» und Briefing ohne wartende Schritte, Kalender unverändert', async () => {
    const now = new Date()
    const f = await flow('AB', [600])
    const top = await newTask('Oben', { latestEndAt: now.toISOString() })
    await ok(luca.client.patch(`/tasks/${f.B}`, { latestEndAt: now.toISOString() }))
    const lead = await newTask('Zuerst')
    await link(top.id, lead.id, 600)
    await done(lead.id)
    await done(f.A!)
    expect(await planning()).toEqual(['Oben'])
    expect(names((await today()).dueTasks)).toEqual(['Oben'])
    const day = (offset: number) =>
      new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10)
    const window = await ok(luca.client.get(`/calendar/window?from=${day(-1)}&to=${day(1)}`))
    expect(names(window.dueChips)).toEqual(['B', 'Oben'])

    // Das Briefing entsteht ab der gewählten Stunde: jetzt.
    const briefingHour = toLocal(now).hour
    await ok(luca.client.patch('/settings', { briefingEnabled: true, briefingHour }))
    await harness.app.get(BriefingService).scan(now)
    const [briefing] = await sql(`SELECT briefing FROM notifications WHERE kind = 'BRIEFING'`)
    expect(briefing.briefing).toMatchObject({ dueCount: 1 })

    await elapse(f.B!)
    expect(await planning()).toEqual(['B', 'Oben'])
    expect(names((await today()).dueTasks)).toEqual(['B', 'Oben'])
  })

  it('das Briefing nennt Bereites ohne Datum, Fälliges nicht doppelt', async () => {
    const now = new Date()
    const f = await flow('ABCD', [600])
    for (const id of [f.C!, f.D!]) {
      await unlink(id, id === f.C ? f.B! : f.C!)
      await link(id, f.A!, 600)
    }
    await ok(luca.client.patch(`/tasks/${f.C}`, { latestEndAt: now.toISOString() }))
    await done(f.A!)
    // D wartet noch.
    await elapse(f.B!)
    await elapse(f.C!)
    const briefingHour = toLocal(now).hour
    await ok(luca.client.patch('/settings', { briefingEnabled: true, briefingHour }))
    await harness.app.get(BriefingService).scan(new Date())
    const [{ briefing }] = await sql(`SELECT briefing FROM notifications WHERE kind = 'BRIEFING'`)
    expect(briefing).toMatchObject({ dueCount: 1, readyCount: 1 })
    expect(briefing.readyTasks).toEqual([{ id: f.B, title: 'B', parentTitle: 'Wäsche waschen' }])
  })

  it('überfällig erst, wenn die Wartezeit um ist', async () => {
    const f = await flow('AB', [600])
    await ok(luca.client.patch(`/tasks/${f.B}`, { latestEndAt: '2026-01-05T10:00:00.000Z' }))
    await done(f.A!)
    expect((await today()).overdueTasks).toEqual([])
    await elapse(f.B!)
    expect(names((await today()).overdueTasks)).toEqual(['B'])
  })

  it('im Laden steht auch ein wartender Schritt', async () => {
    const shop = await createShop(luca, 'Waschsalon')
    const f = await flow('AB', [50])
    await ok(luca.client.patch(`/tasks/${f.B}`, { placeIds: [shop] }))
    await done(f.A!)
    expect(names((await ok(luca.client.get(`/procurement/shops/${shop}/mode`))).tasks)).toEqual([
      'B',
    ])
  })

  it('stepWaits: laufende und bereite bis Ende morgen, mit Vorgänger und eigenem Tag', async () => {
    const f = await flow('ABC', [30])
    await link(f.C!, f.A!, 10)
    await done(f.A!)
    const readyAt = await expectWaits(f.B!, f.A!, 30)
    expect((await today()).stepWaits).toEqual([
      {
        taskId: f.B,
        title: 'B',
        parentId: f.parent,
        parentTitle: 'Wäsche waschen',
        afterTitle: 'A',
        readyAt: readyAt.toISOString(),
        plannedFor: null,
      },
    ])
    await elapse(f.B!)
    expect((await today()).stepWaits).toHaveLength(1)

    // Der eigene Tag: frühestens beginnen, sonst der erste Zeitblock.
    await ok(
      luca.client.post('/time-blocks', {
        taskId: f.B,
        startsAt: '2027-01-08T08:00:00.000Z',
        endsAt: '2027-01-08T09:00:00.000Z',
      }),
    )
    expect((await today()).stepWaits[0].plannedFor).toBe('2027-01-08')
    await ok(luca.client.patch(`/tasks/${f.B}`, { earliestStartAt: '2027-01-06T11:00:00.000Z' }))
    expect((await today()).stepWaits[0].plannedFor).toBe('2027-01-06')

    // Zwei Vorgänger: der, dessen Wartezeit zuletzt endet.
    await force(f.B!)
    expect((await today()).stepWaits).toMatchObject([{ taskId: f.C, afterTitle: 'A' }])
    // Weiter weg als morgen: keine Zeile. Geschlossene Eltern: auch nicht.
    await ok(setWait(f.C!, f.A!, 4 * 1440))
    expect((await today()).stepWaits).toEqual([])
    await ok(setWait(f.C!, f.A!, 10))
    expect((await today()).stepWaits).toHaveLength(1)
    await ok(setStatus(f.parent, 'CANCELLED'))
    expect((await today()).stepWaits).toEqual([])
  })

  it('die Liste trägt den Stand mehrerer Abläufe', async () => {
    for (let index = 0; index < 3; index++) await done((await flow('AB', [50])).A!)
    const { items } = await ok(luca.client.get('/tasks'))
    expect(items.filter((item: any) => item.stepFlow?.waiting.length === 1)).toHaveLength(3)
  })
})

// ── Benachrichtigung ─────────────────────────────────────────────────────────

describe('«… ist bereit»', () => {
  const notices = () =>
    sql<{ kind: string; title: string; body: string | null; link_entity_id: string }>(
      `SELECT kind, title, body, link_entity_id FROM notifications ORDER BY created_at`,
    )

  async function waiting() {
    const f = await flow('AB', [50])
    await done(f.A!)
    return { ...f, readyAt: await expectWaits(f.B!, f.A!, 50) } as typeof f & { readyAt: any }
  }

  it('Auftrag und Kontrolle gleichzeitig: genau eine Meldung', async () => {
    const f = await waiting()
    expect(await stepReady.fire(f.B!, f.readyAt, new Date(f.readyAt.getTime() - 1))).toBe(false)
    expect(await stepReady.sweep(new Date(f.readyAt.getTime() - 1))).toBe(0)
    const results = await Promise.all([
      stepReady.fire(f.B!, f.readyAt, f.readyAt),
      stepReady.sweep(f.readyAt),
      stepReady.fire(f.B!, f.readyAt, f.readyAt),
    ])
    expect(results.map(Number).reduce((sum, value) => sum + value, 0)).toBe(1)
    expect(await notices()).toEqual([
      {
        kind: 'REMINDER',
        title: 'Wäsche waschen: «B» ist bereit',
        body: null,
        link_entity_id: f.B,
      },
    ])
    // Keine Bearbeitung und nichts für die Regeln.
    expect(await actions(f.B!)).toEqual(['created', 'dependency_added'])
  })

  it('ohne Eltern nur der eigene Name; zuständige Person statt aller', async () => {
    const lead = await newTask('Grundieren')
    const paint = await newTask('Streichen')
    await link(paint.id, lead.id, 120)
    await done(lead.id)
    const partner = await inviteUser(harness, luca)
    await sql(
      `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'MEMBER')`,
      [luca.workspaceId, partner.userId],
    )
    const { ready_at: readyAt } = await row(paint.id)
    await sql(`UPDATE tasks SET assignee_user_id = $2 WHERE id = $1`, [paint.id, partner.userId])
    expect(await stepReady.sweep(readyAt!)).toBe(1)
    expect(await sql(`SELECT user_id, title FROM notifications`)).toEqual([
      { user_id: partner.userId, title: '«Streichen» ist bereit' },
    ])
  })

  it('abgeschaltet: keine Meldung, aber die Ansichten erfahren es', async () => {
    const f = await waiting()
    expect(await ok(luca.client.get('/settings'))).toMatchObject({ stepReadyEnabled: true })
    expect(await ok(luca.client.patch('/settings', { stepReadyEnabled: false }))).toMatchObject({
      stepReadyEnabled: false,
    })
    const live: unknown[] = []
    harness.app
      .get(ChangeFeedService)
      .onRealtime((sent) => live.push(...sent.map((notice) => notice.event)))
    const outbox = await sql(`SELECT id FROM automation_outbox`)
    expect(await stepReady.fire(f.B!, f.readyAt, f.readyAt)).toBe(true)
    expect(await notices()).toEqual([])
    expect(live).toEqual([
      {
        entity_type: 'TASK',
        entity_id: f.B,
        op: 'updated',
        workspace_id: luca.workspaceId,
      },
    ])
    expect(await sql(`SELECT id FROM automation_outbox`)).toHaveLength(outbox.length)
  })

  it('veraltete Aufträge tun nichts', async () => {
    const f = await waiting()
    await ok(setWait(f.B!, f.A!, 90))
    const later = await expectWaits(f.B!, f.A!, 90)
    expect(await stepReady.fire(f.B!, f.readyAt, later)).toBe(false)
    await reopened(f.A!)
    expect(await stepReady.fire(f.B!, later, later)).toBe(false)
    await done(f.A!)
    const again = await expectWaits(f.B!, f.A!, 90)
    await removed(f.B!)
    expect(await stepReady.fire(f.B!, again, again)).toBe(false)
    expect(await notices()).toEqual([])
    // Zurückgeholt wartet er weiter und wird gemeldet.
    await restored(f.B!)
    expect(await stepReady.fire(f.B!, again, again)).toBe(true)
    expect(await notices()).toHaveLength(1)
  })

  it('unter geschlossenen Eltern keine Meldung, und die Kontrolle räumt auf', async () => {
    const f = await waiting()
    await ok(setStatus(f.parent, 'CANCELLED'))
    expect(await stepReady.sweep(f.readyAt)).toBe(0)
    expect((await row(f.B!)).ready_notice).toBe(false)
    expect(await notices()).toEqual([])
  })

  it('nach mehr als einem Tag kommt keine Meldung mehr', async () => {
    const f = await waiting()
    expect(await stepReady.sweep(new Date(f.readyAt.getTime() + 24 * 60 * MINUTE + 1))).toBe(1)
    expect(await notices()).toEqual([])
    expect((await row(f.B!)).ready_notice).toBe(false)
  })
})

// ── Gleichzeitig ─────────────────────────────────────────────────────────────

describe('Gleichzeitig, ohne Verklemmung', () => {
  const ROUNDS = 6
  const statuses = (results: Array<{ status: number }>) => results.map((result) => result.status)

  it('zwei Abschlüsse über Kreuz in zwei Aufgaben', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const [one, two] = [await flow('AB'), await flow('AB')]
      await link(two.B!, one.B!, 5)
      await link(two.A!, one.A!, 5)
      const extra = await newTask('Extra', { parentTaskId: one.parent })
      await link(extra.id, two.A!, 5)
      const results = await Promise.all([
        complete(one.parent, { completeSubtasks: true }),
        complete(two.parent, { completeSubtasks: true }),
        complete(one.A!),
        complete(two.A!, { overrideDependencyLock: true }),
      ])
      expect(statuses(results)).toEqual([201, 201, 201, 201])
    }
  })

  it('Löschen gegen Abschliessen', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const f = await flow('ABC', [50, 120])
      const [gone, closed] = await Promise.all([
        luca.client.delete(`/tasks/${f.B}`),
        complete(f.A!),
      ])
      expect([gone.status, closed.status]).toEqual([204, 201])
      expect(await edges(f.parent)).toEqual(['A>C:50'])
      await expectWaits(f.C!, f.A!, 50)
    }
  })

  it('Wiederherstellen vor endgültigem Löschen: der Schritt bleibt unversehrt', async () => {
    const f = await flow('ABC', [50, 120])
    await ok(luca.client.post(`/tasks/${f.B}/comments`, { bodyMd: 'Notiz' }))
    await removed(f.A!)
    await removed(f.B!)
    const [{ workspace_id: workspaceId }] = await sql(
      `SELECT workspace_id FROM tasks WHERE id = $1`,
      [f.B],
    )
    // Die Sperre halten, bis beide Anfragen in dieser Reihenfolge anstehen.
    const waitFor = async (count: number) => {
      for (let round = 0; round < 200; round++) {
        const [{ n }] = await sql(
          `SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`,
        )
        if (n >= count) return
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      throw new Error('Die Anfragen stehen nicht an der Sperre an.')
    }
    let restore: Promise<{ status: number }>
    let purge: Promise<{ status: number }>
    await harness.dataSource.transaction(async (manager) => {
      await lockTaskGraph(manager, workspaceId)
      restore = luca.client.post(`/trash/tasks/${f.B}/restore`).then((response) => response)
      await waitFor(1)
      purge = luca.client.delete(`/trash/tasks/${f.B}`).then((response) => response)
      await waitFor(2)
    })
    expect(statuses([await restore!, await purge!])).toEqual([201, 404])
    expect(await sql(`SELECT 1 FROM comments WHERE entity_id = $1`, [f.B])).toHaveLength(1)
    await restored(f.A!)
    expect(await edges(f.parent)).toEqual(['A>B:50', 'B>C:120'])
    await expectClean()
  })

  it('Schritte anlegen gegen Abschliessen', async () => {
    const f = await flow('AB', [5])
    const results = await Promise.all(
      Array.from({ length: ROUNDS }, (_, index) => [
        luca.client.post('/tasks', { title: `Neu ${index}`, parentTaskId: f.parent }),
        index % 2 === 0 ? complete(f.A!) : luca.client.post(`/tasks/${f.A}/reopen`),
      ]).flat(),
    )
    expect(new Set(statuses(results))).toEqual(new Set([201]))
  })

  it('Sendung erledigen gegen Schritt abhaken, mit Wartezeit dazwischen', async () => {
    const f = await flow('AB')
    const { shipment, taskId } = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: await createShop(luca, 'Post'),
      planTask: true,
    })
    await ok(luca.client.patch(`/tasks/${taskId}`, { parentTaskId: f.parent }))
    await link(f.B!, taskId, 5)
    const setDone = (value: boolean) =>
      luca.client.post(`/procurement/shipments/${shipment.id}/done`, { done: value })
    for (let round = 0; round < ROUNDS; round++) {
      const go = await Promise.all([setDone(true), complete(f.A!)])
      expect([go[0].status, go[1].status]).toEqual([200, 201])
      const back = await Promise.all([setDone(false), luca.client.post(`/tasks/${f.A}/reopen`)])
      expect([back[0].status, back[1].status]).toEqual([200, 201])
      await expectFree(f.B!)
    }
  })

  it('zwei gegenläufige Kanten: genau eine gewinnt', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const [one, two] = [(await newTask('Eins')).id, (await newTask('Zwei')).id]
      const results = await Promise.all([
        luca.client.post(`/tasks/${one}/dependencies`, { blockedByTaskId: two }),
        luca.client.post(`/tasks/${two}/dependencies`, { blockedByTaskId: one }),
      ])
      expect(statuses(results).sort()).toEqual([201, 409])
    }
  })
})

// ── Migration ────────────────────────────────────────────────────────────────

describe('Migration', () => {
  it('geht zurück und wieder hin; Überbrückungen gehen, eigene Kanten bleiben', async () => {
    const f = await flow('ABCD', [50, 120])
    await removed(f.B!)
    const migration = new DependencyWait1788720000000()
    const runner = harness.dataSource.createQueryRunner()
    try {
      await migration.down(runner)
      expect(await runner.hasColumn('tasks', 'ready_at')).toBe(false)
      expect(await runner.hasTable('task_dependency_bridges')).toBe(false)
      expect(await runner.query(`SELECT 1 FROM task_dependencies`)).toHaveLength(3)
      await migration.up(runner)
      expect(await runner.hasColumn('tasks', 'ready_at')).toBe(true)
    } finally {
      await runner.release()
    }
    expect(await edges(f.parent)).toEqual(['C>D'])
    expect(await ok(luca.client.get('/settings'))).toMatchObject({ stepReadyEnabled: true })
  })

  it('Entitäten und Schema stimmen überein', async () => {
    const pending = await harness.dataSource.driver.createSchemaBuilder().log()
    expect(
      pending.upQueries
        .map((query) => query.query)
        .filter((query) =>
          /task_dependenc|ready_|own_wait|user_settings|automation_run_changes/.test(query),
        ),
    ).toEqual([])
  })
})
