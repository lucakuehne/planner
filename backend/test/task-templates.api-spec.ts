import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner'
import { AutomationDispatcher } from '../src/automation/automation-dispatcher.service'
import { TaskTemplate1788730000000 } from '../src/database/migrations/1788730000000-TaskTemplate'
import {
  dictateChange,
  enableFakeDictation,
  fixDictationClock,
  undoDictated,
} from './dictation-helpers'
import {
  createFirstUser,
  createShipment,
  createShop,
  createTag,
  inviteUser,
  statusesOf,
  type TestUser,
} from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Ablaufvorlagen und die Wiederholung eines Ablaufs
 * (`docs/entwurf-mehrteilige-aufgaben.md`, 6.5 und 6.6; Paket P3).
 */
let harness: ApiHarness
let dispatcher: AutomationDispatcher
let luca: TestUser

beforeAll(async () => {
  enableFakeDictation()
  fixDictationClock()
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

// ── Bausteine ────────────────────────────────────────────────────────────────

const WEEKLY = { afterCompletion: { offset: { count: 1, unit: 'WEEK' }, dueOffsetDays: null } }

async function ok(response: Promise<{ status: number; body: any }>): Promise<any> {
  const result = await response
  expect([200, 201, 204], JSON.stringify(result.body)).toContain(result.status)
  return result.body
}

const sql = <T = any>(text: string, params: unknown[] = []): Promise<T[]> =>
  harness.dataSource.query(text, params)

const newTask = (title: string, body: Record<string, unknown> = {}): Promise<any> =>
  ok(luca.client.post('/tasks', { title, ...body }))
const task = (id: string): Promise<any> => ok(luca.client.get(`/tasks/${id}`))
const stepsOf = (id: string): Promise<any[]> => ok(luca.client.get(`/tasks/${id}/subtasks`))
const patch = (id: string, body: Record<string, unknown>) => luca.client.patch(`/tasks/${id}`, body)
const complete = (id: string, body: Record<string, unknown> = {}) =>
  luca.client.post(`/tasks/${id}/complete`, body)
const reopen = (id: string) => luca.client.post(`/tasks/${id}/reopen`)
const link = (taskId: string, blockedByTaskId: string, waitMinutes: number | null = null) =>
  ok(luca.client.post(`/tasks/${taskId}/dependencies`, { blockedByTaskId, waitMinutes }))

async function setStatus(id: string, category: string, extra: Record<string, unknown> = {}) {
  return patch(id, { statusId: (await statusesOf(luca))[category]!.id, ...extra })
}

/** Die Schritte als «A», «B<A:50» (wartet auf A, 50 Minuten), in ihrer Reihenfolge. */
async function shape(id: string): Promise<string[]> {
  return (await stepsOf(id)).map((step) =>
    [
      step.title,
      ...step.blockedBy.map(
        (blocker: any) =>
          `<${blocker.title}${blocker.waitMinutes ? `:${blocker.waitMinutes}` : ''}`,
      ),
    ].join(''),
  )
}

/** Eine Aufgabe mit Schritten aus derselben Schreibweise, jeder Blocker ein früherer. */
async function withSteps(title: string, specs: string[], body: Record<string, unknown> = {}) {
  const parent = (await newTask(title, body)).id as string
  const ids: Record<string, string> = {}
  for (const spec of specs) {
    const [name = '', ...edges] = spec.split('<')
    ids[name] = (await newTask(name, { parentTaskId: parent })).id
    for (const edge of edges) {
      const [blocker = '', wait] = edge.split(':')
      await link(ids[name]!, ids[blocker]!, wait ? Number(wait) : null)
    }
  }
  return { id: parent, step: ids as Record<string, string> }
}

const saveAs = (entityId: string, name: string, replaceTemplateId?: string) =>
  luca.client.post('/templates/from-entity', {
    entityType: 'TASK',
    entityId,
    name,
    replaceTemplateId,
  })

const WASH = ['Waschen', 'Trocknen<Waschen:50', 'Falten<Trocknen']

/** Die Vorlage «Wäsche»; `body` gilt für die Aufgabe, aus der sie entsteht. */
async function washTemplate(specs = WASH, body: Record<string, unknown> = {}) {
  const source = await withSteps('Wäsche', specs, body)
  const template = await ok(saveAs(source.id, 'Wäsche'))
  return { template, templateId: template.id as string, source }
}

/** Eine wöchentliche Aufgabe aus dieser Vorlage. */
const weeklyFrom = (templateId: string, body: Record<string, unknown> = {}) =>
  newTask('Wäsche', { ...WEEKLY, templateId, ...body })

/** Die offenen Instanzen derselben Serie, ohne `exceptId` selbst. */
async function openInstances(exceptId: string): Promise<string[]> {
  const rows = await sql<{ id: string }>(
    `SELECT t.id FROM tasks t
      WHERE t.series_id = (SELECT series_id FROM tasks WHERE id = $1) AND t.id <> $1
        AND t.completed_at IS NULL AND t.deleted_at IS NULL`,
    [exceptId],
  )
  return rows.map((row) => row.id)
}

async function successorOf(id: string): Promise<string> {
  const open = await openInstances(id)
  expect(open).toHaveLength(1)
  return open[0]!
}

const actions = async (id: string): Promise<string[]> =>
  (
    await sql<{ action: string }>(
      `SELECT action FROM activity_log WHERE entity_id = $1 ORDER BY created_at, id`,
      [id],
    )
  ).map((entry) => entry.action)

const outbox = (ids: string[]) =>
  sql<{ entity_id: string }>(
    `SELECT entity_id FROM automation_outbox WHERE entity_id = ANY($1::uuid[])`,
    [ids],
  )

async function processAll(): Promise<void> {
  for (let round = 0; round < 20; round++) {
    const rows = await sql<{ id: string }>(
      'SELECT id FROM automation_outbox WHERE processed_at IS NULL ORDER BY created_at, id',
    )
    if (rows.length === 0) return
    for (const { id } of rows) await dispatcher.processOutbox(id)
  }
  throw new Error('Die Outbox wird nicht leer — eine Kaskade hört nicht auf.')
}

const literal = (value: unknown) => ({ kind: 'LITERAL', value })

const rule = (body: Record<string, unknown>) =>
  luca.client.post('/automation/rules', {
    name: 'Regel',
    scope: 'GLOBAL',
    entityType: 'TASK',
    conditionTree: null,
    triggerConfig: { type: 'FIELD_CHANGED', fields: ['title'] },
    ...body,
  })

const createFromTemplate = (templateId: string, asSubtaskOfTrigger = false) => ({
  actions: [{ config: { type: 'CREATE_TASK', templateId, asSubtaskOfTrigger, fields: {} } }],
})

const setsStatus = async (category: string) => ({
  actions: [
    {
      config: {
        type: 'UPDATE_FIELDS',
        target: 'TRIGGER',
        fields: { statusId: literal((await statusesOf(luca))[category]!.id) },
      },
    },
  ],
})

/**
 * Zählt die Lese-Abfragen von `work`. Ohne die Live-Meldungen: Die gehen je
 * Verlaufseintrag hinaus und werden neben der Anfrage her verteilt.
 */
async function countReads(work: () => Promise<unknown>): Promise<number> {
  const spy = vi.spyOn(PostgresQueryRunner.prototype, 'query')
  try {
    await work()
    return spy.mock.calls
      .map(([text]) => String(text))
      .filter((text) => /^\s*(SELECT|WITH)\b/i.test(text))
      .filter((text) => !/pg_notify|SELECT user_id FROM workspace_members/.test(text)).length
  } finally {
    spy.mockRestore()
  }
}

// ── Speichern und Anwenden ───────────────────────────────────────────────────

describe('Speichern und Anwenden', () => {
  it('die Aufgabe geht hin und zurück: Felder, Orte, Abhängigkeiten, Reihenfolge, Tags', async () => {
    const tag = await createTag(luca)
    const shop = await createShop(luca, 'Waschsalon')
    const source = await withSteps('Wäsche', WASH, { tagIds: [tag], estimatedDurationMinutes: 90 })
    await ok(
      patch(source.step.Waschen!, {
        descriptionMd: '60 Grad',
        estimatedDurationMinutes: 10,
        placeIds: [shop],
        latestEndAt: '2027-01-10T12:00:00.000Z',
        reminderOffsetMinutes: 60,
        assigneeUserId: luca.userId,
      }),
    )
    const template = await ok(saveAs(source.id, 'Wäsche'))
    expect(template.items.map((item: any) => item.position)).toEqual([0, 1, 2, 3])
    const [root, ...items] = template.items
    expect(root).toMatchObject({
      parentItemId: null,
      payload: { title: 'Wäsche', estimatedDurationMinutes: 90, tagIds: [tag] },
    })
    expect(items.every((item: any) => item.parentItemId === root.id)).toBe(true)
    expect(items.map((item: any) => item.payload)).toEqual([
      {
        title: 'Waschen',
        descriptionMd: '60 Grad',
        estimatedDurationMinutes: 10,
        placeIds: [shop],
        afterPrevious: false,
        waitMinutesAfterPrevious: null,
      },
      { title: 'Trocknen', afterPrevious: true, waitMinutesAfterPrevious: 50 },
      { title: 'Falten', afterPrevious: true, waitMinutesAfterPrevious: null },
    ])

    const applied = await newTask('Meine Wäsche', { templateId: template.id, tagIds: [tag] })
    const origin = { id: template.id, name: 'Wäsche', stepCount: 3 }
    expect(applied).toMatchObject({
      title: 'Meine Wäsche',
      subtaskCount: 3,
      template: origin,
      // Die Felder der Aufgabe schickt der Aufrufer, nicht die Vorlage.
      estimatedDurationMinutes: null,
      stepFlow: { readyCount: 1, next: { title: 'Waschen', position: 1 } },
    })
    expect((await task(source.id)).template).toEqual(origin)
    expect(await shape(applied.id)).toEqual(['Waschen', 'Trocknen<Waschen:50', 'Falten<Trocknen'])
    const steps = await stepsOf(applied.id)
    expect(steps[0]).toMatchObject({
      descriptionMd: '60 Grad',
      estimatedDurationMinutes: 10,
      latestEndAt: null,
      reminderOffsetMinutes: null,
      assigneeUserId: null,
      template: null,
    })
    expect(steps[0].places.map((place: any) => place.id)).toEqual([shop])
    for (const step of steps) {
      expect(step).toMatchObject({ tagIds: [tag], statusCategory: 'OPEN', readyAt: null })
    }
    expect(steps.map((step) => step.sortOrder)).toEqual([1000, 2000, 3000])

    await ok(complete(steps[0].id))
    expect((await task(steps[1].id)).readyAt).not.toBeNull()
  })

  it('meldet eine Aufgabe: ein Auslöser für die Eltern, je Schritt ein stiller Eintrag', async () => {
    const { templateId } = await washTemplate()
    const { id } = await newTask('Wäsche', { templateId })
    const ids = (await stepsOf(id)).map((step) => step.id as string)
    expect((await outbox([id, ...ids])).map((row) => row.entity_id)).toEqual([id])
    for (const each of [id, ...ids]) expect(await actions(each)).toEqual(['created'])
  })

  it('scheitert etwas, bleibt nichts zurück', async () => {
    const { templateId } = await washTemplate()
    const count = async () => (await sql(`SELECT count(*)::int AS n FROM tasks`))[0].n
    const before = await count()
    const real = PostgresQueryRunner.prototype.query as (...args: any[]) => Promise<any>
    const spy = vi.spyOn(PostgresQueryRunner.prototype, 'query')
    spy.mockImplementation(function (this: PostgresQueryRunner, ...args: any[]) {
      // Die Abhängigkeiten sind das Letzte, was beim Anwenden entsteht.
      if (/INSERT INTO "task_dependencies"/.test(args[0])) {
        return Promise.reject(new Error('erfunden'))
      }
      return real.apply(this, args)
    })
    try {
      expect((await luca.client.post('/tasks', { title: 'x', templateId })).status).toBe(500)
    } finally {
      spy.mockRestore()
    }
    expect(await count()).toBe(before)
  })

  it('ohne Schritte wie bisher: ein Element, eine Aufgabe', async () => {
    const plain = await newTask('Offerte', { estimatedDurationMinutes: 45 })
    const template = await ok(saveAs(plain.id, 'Offerte'))
    expect(template.items).toHaveLength(1)
    expect(template.items[0].payload).toEqual({ title: 'Offerte', estimatedDurationMinutes: 45 })
    const applied = await newTask('Offerte', { templateId: template.id })
    expect(applied).toMatchObject({
      subtaskCount: 0,
      template: { id: template.id, name: 'Offerte', stepCount: 0 },
    })
    // Ohne Angabe der Vorlage bleibt alles wie vor P3.
    expect((await newTask('Einzeln')).template).toBeNull()
  })

  it('erledigte Schritte gehen mit, abgebrochene werden überbrückt', async () => {
    const source = await withSteps('Wäsche', WASH)
    await ok(complete(source.step.Waschen!))
    await ok(setStatus(source.step.Trocknen!, 'CANCELLED'))
    const template = await ok(saveAs(source.id, 'Wäsche'))
    const applied = await newTask('Wäsche', { templateId: template.id })
    expect(await shape(applied.id)).toEqual(['Waschen', 'Falten<Waschen:50'])
  })

  it('der Ort eines Gangs geht als möglicher Ort mit', async () => {
    const shop = await createShop(luca, 'Migros')
    const source = await withSteps('Fest', ['Einkaufen'])
    await ok(patch(source.step.Einkaufen!, { shopId: shop }))
    const template = await ok(saveAs(source.id, 'Fest'))
    expect(template.items[1].payload.placeIds).toEqual([shop])
    const [step] = await stepsOf((await newTask('Fest', { templateId: template.id })).id)
    expect(step).toMatchObject({ shopId: null, places: [{ id: shop }] })
  })

  it('ein Ort im Papierkorb fällt beim Anwenden weg', async () => {
    const [stays, goes] = [await createShop(luca, 'Bleibt'), await createShop(luca, 'Geht')]
    const source = await withSteps('Wäsche', WASH)
    await ok(patch(source.step.Waschen!, { placeIds: [stays, goes] }))
    const template = await ok(saveAs(source.id, 'Wäsche'))
    await ok(luca.client.delete(`/procurement/shops/${goes}`))
    const applied = await newTask('Wäsche', { templateId: template.id })
    const [first] = await stepsOf(applied.id)
    expect(first.places.map((place: any) => place.id)).toEqual([stays])
  })

  it('höchstens 30 Schritte', async () => {
    const source = await newTask('Lang')
    for (let index = 0; index < 31; index++) {
      await newTask(`S${index}`, { parentTaskId: source.id })
    }
    const refused = await saveAs(source.id, 'Lang')
    expect(refused.status).toBe(400)
    expect(refused.body.message).toBe('Eine Vorlage fasst höchstens 30 Schritte.')
    const [last] = (await stepsOf(source.id)).slice(-1)
    await ok(setStatus(last.id, 'CANCELLED'))
    expect((await ok(saveAs(source.id, 'Lang'))).items).toHaveLength(31)
  }, 60_000)

  it('nur auf oberster Ebene: unter einer Aufgabe 409, beim Umhängen vergisst sie die Vorlage', async () => {
    const { templateId } = await washTemplate()
    const parent = await newTask('Eltern')
    const nested = await luca.client.post('/tasks', {
      title: 'x',
      templateId,
      parentTaskId: parent.id,
    })
    expect(nested.status).toBe(409)
    expect(nested.body.message).toBe('Schritte sind nur eine Ebene tief möglich.')

    const plain = await ok(saveAs((await newTask('Einzeln')).id, 'Einzeln'))
    const step = await newTask('Einzeln', { templateId: plain.id, parentTaskId: parent.id })
    expect(step.template).toBeNull()
    const top = await newTask('Einzeln', { templateId: plain.id })
    expect(top.template).not.toBeNull()
    await ok(patch(top.id, { parentTaskId: parent.id }))
    expect(await sql(`SELECT template_id FROM tasks WHERE id = $1`, [top.id])).toEqual([
      { template_id: null },
    ])
    // Ein Schritt lässt sich speichern, merkt sich aber keine Herkunft.
    await ok(saveAs(step.id, 'Schritt'))
    expect((await task(step.id)).template).toBeNull()
  })

  it('fremde, gelöschte, unlesbare und Termin-Vorlage: 404; Leserecht 403', async () => {
    const { templateId, source } = await washTemplate()
    const partner = await inviteUser(harness, luca)
    const attempt = (user: TestUser, id: string) =>
      user.client.post('/tasks', { title: 'x', templateId: id })
    expect((await attempt(partner, templateId)).status).toBe(404)
    const foreign = await partner.client.post('/tasks', { title: 'Meins' })
    expect(
      (
        await partner.client.post('/templates/from-entity', {
          entityType: 'TASK',
          entityId: foreign.body.id,
          name: 'Meins',
          replaceTemplateId: templateId,
        })
      ).status,
    ).toBe(404)
    const event = await ok(
      luca.client.post('/templates', { name: 'T', entityType: 'EVENT', payload: {} }),
    )
    expect((await attempt(luca, event.id)).status).toBe(404)
    expect((await saveAs(source.id, 'T', event.id)).status).toBe(404)
    expect((await saveAs(source.id, 'T', 'quatsch')).status).toBe(404)
    expect((await attempt(luca, 'quatsch')).status).toBe(404)
    await ok(luca.client.delete(`/templates/${templateId}`))
    const gone = await attempt(luca, templateId)
    expect(gone.status).toBe(404)
    expect(gone.body.message).toBe('Diese Vorlage gibt es nicht mehr.')

    await sql(`UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`, [luca.userId])
    expect((await saveAs(source.id, 'Neu')).status).toBe(403)
  })

  it('gleich viele Lese-Abfragen bei 2 und 20 Schritten, auch in der Liste', async () => {
    const shop = await createShop(luca, 'Ort')
    const tag = await createTag(luca)
    const templateWith = async (count: number) => {
      const source = await newTask(`Vorlage ${count}`)
      let previous: string | null = null
      for (let index = 0; index < count; index++) {
        const { id } = await newTask(`S${index}`, { parentTaskId: source.id, placeIds: [shop] })
        if (previous) await link(id, previous, 5)
        previous = id
      }
      return (await ok(saveAs(source.id, `Vorlage ${count}`))).id as string
    }
    const [short, long] = [await templateWith(2), await templateWith(20)]
    const apply = (templateId: string) => () => newTask('x', { templateId, tagIds: [tag] })
    const list = () => ok(luca.client.get('/tasks'))
    const one = await countReads(apply(short))
    expect(one).toBeGreaterThan(0)
    const listed = await countReads(list)
    expect(await countReads(apply(long))).toBe(one)
    expect(await countReads(list)).toBe(listed)
  }, 60_000)
})

// ── Überschreiben, Ändern, Löschen ───────────────────────────────────────────

describe('Überschreiben, Ändern, Löschen', () => {
  it('ein vergebener Name nennt die Vorlage, Überschreiben behält ihre Id', async () => {
    const { templateId, source } = await washTemplate()
    await ok(luca.client.patch(`/templates/${templateId}`, { description: 'Notiz' }))
    await ok(luca.client.delete(`/tasks/${source.step.Falten}`))
    await ok(patch(source.id, { title: 'Wäsche neu' }))

    const taken = await saveAs(source.id, 'wäsche')
    expect(taken.status).toBe(409)
    expect(taken.body).toMatchObject({
      code: 'TEMPLATE_NAME_TAKEN',
      templateId,
      stepCount: 3,
      message: 'Eine Vorlage namens „wäsche“ gibt es bereits.',
    })

    const replaced = await ok(saveAs(source.id, 'wäsche', templateId))
    expect(replaced).toMatchObject({ id: templateId, name: 'wäsche', description: 'Notiz' })
    expect(replaced.items.map((item: any) => item.payload.title)).toEqual([
      'Wäsche neu',
      'Waschen',
      'Trocknen',
    ])
    expect(await actions(templateId)).toEqual(['created', 'updated', 'updated'])
    const [last] = await sql(
      `SELECT changes FROM activity_log WHERE entity_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [templateId],
    )
    expect(last.changes).toContainEqual({ field: 'steps', from: 3, to: 2 })

    // Und wieder länger, dann ganz ohne Schritte.
    await newTask('Bügeln', { parentTaskId: source.id })
    expect((await ok(saveAs(source.id, 'wäsche', templateId))).items).toHaveLength(4)
    const plain = await newTask('Schlicht')
    expect((await ok(saveAs(plain.id, 'wäsche', templateId))).items).toHaveLength(1)
  })

  it('der Code gilt auch beim Anlegen, beim Umbenennen und für Termine', async () => {
    const body = (name: string) => ({ name, entityType: 'EVENT', payload: {} })
    const first = await ok(luca.client.post('/templates', body('Arzt')))
    const second = await ok(luca.client.post('/templates', body('Zahnarzt')))
    const event = await ok(
      luca.client.post('/events', {
        title: 'Arzt',
        startsAt: '2027-01-04T13:00:00.000Z',
        endsAt: '2027-01-04T14:00:00.000Z',
      }),
    )
    const fromEvent = (replaceTemplateId?: string) =>
      luca.client.post('/templates/from-entity', {
        entityType: 'EVENT',
        entityId: event.id,
        name: 'Arzt',
        replaceTemplateId,
      })
    for (const refused of [
      await luca.client.post('/templates', body('ARZT')),
      await luca.client.patch(`/templates/${second.id}`, { name: 'Arzt' }),
      await fromEvent(),
      // Eine andere Vorlage überschreiben, deren neuer Name schon vergeben ist.
      await fromEvent(second.id),
    ]) {
      expect(refused.status).toBe(409)
      expect(refused.body).toMatchObject({ code: 'TEMPLATE_NAME_TAKEN', templateId: first.id })
    }
    const replaced = await ok(fromEvent(first.id))
    expect(replaced.id).toBe(first.id)
    expect(replaced.items[0].payload).toEqual({ title: 'Arzt', durationMinutes: 60 })
  })

  it('Werte ändern lässt die Schritte stehen', async () => {
    const { templateId, template } = await washTemplate()
    const changed = await ok(
      luca.client.patch(`/templates/${templateId}`, { payload: { title: 'Grosse Wäsche' } }),
    )
    expect(changed.items[0].payload).toEqual({ title: 'Grosse Wäsche' })
    expect(changed.items.slice(1)).toEqual(template.items.slice(1))
  })

  it('Löschen: Aufgaben behalten die Schritte, die nächste Folgeaufgabe kommt ohne', async () => {
    const { templateId } = await washTemplate()
    const weekly = await weeklyFrom(templateId)
    const before = await task(weekly.id)
    await ok(luca.client.delete(`/templates/${templateId}`))
    const after = await task(weekly.id)
    expect(after).toEqual({ ...before, template: null })
    expect(await sql(`SELECT 1 FROM tasks WHERE template_id IS NOT NULL`)).toEqual([])

    await ok(complete(weekly.id, { completeSubtasks: true }))
    expect((await task(await successorOf(weekly.id))).subtaskCount).toBe(0)
  })

  it('hart gelöscht leert der Fremdschlüssel nur die Herkunft', async () => {
    const { templateId } = await washTemplate()
    const applied = await newTask('Wäsche', { templateId })
    await sql(`DELETE FROM templates WHERE id = $1`, [templateId])
    expect(await task(applied.id)).toMatchObject({ template: null, subtaskCount: 3 })
  })
})

// ── Regeln ───────────────────────────────────────────────────────────────────

describe('Regeln', () => {
  it('legt mit Schritten an; Rückgängig nimmt alle, der Papierkorb bringt alle zurück', async () => {
    const { templateId } = await washTemplate()
    const { id: ruleId } = await ok(rule(createFromTemplate(templateId)))
    const trigger = await newTask('Auslöser')
    await ok(patch(trigger.id, { title: 'Umbenannt' }))
    await processAll()
    const [run] = (await ok(luca.client.get(`/automation/runs?ruleId=${ruleId}`))).items
    expect(run.status).toBe('SUCCEEDED')
    expect(run.changes).toHaveLength(1)
    const created = run.changes[0].entityId as string
    expect((await task(created)).template.id).toBe(templateId)
    expect(await shape(created)).toEqual(WASH)

    await ok(luca.client.post(`/automation/runs/${run.id}/undo`, {}))
    const alive = () =>
      sql(`SELECT id FROM tasks WHERE (id = $1 OR parent_task_id = $1) AND deleted_at IS NULL`, [
        created,
      ])
    expect(await alive()).toHaveLength(0)
    await ok(luca.client.post(`/trash/tasks/${created}/restore`))
    expect(await alive()).toHaveLength(4)
    expect(await shape(created)).toEqual(WASH)
  })

  it('eine Vorlage mit Schritten wird nicht selbst ein Schritt', async () => {
    const { templateId, source } = await washTemplate()
    const refused = await rule(createFromTemplate(templateId, true))
    expect(refused.status).toBe(400)
    expect(JSON.stringify(refused.body)).toContain('TEMPLATE_HAS_STEPS')

    // Umgekehrt: Die Regel gibt es schon, die Vorlage bekäme erst jetzt Schritte.
    const plain = await ok(saveAs((await newTask('Einzeln')).id, 'Einzeln'))
    const { id: ruleId } = await ok(rule(createFromTemplate(plain.id, true)))
    const blocked = await saveAs(source.id, 'Einzeln', plain.id)
    expect(blocked.status).toBe(409)
    expect(blocked.body.message).toBe(
      'Die Regel „Regel“ legt aus dieser Vorlage einen Schritt an. Ändere sie dort zuerst.',
    )

    // Und zur Laufzeit, falls beides doch zusammenkommt.
    await sql(
      `UPDATE automation_actions SET template_id = $2::uuid,
                 config = jsonb_set(config, '{templateId}', to_jsonb($2::uuid)) WHERE rule_id = $1`,
      [ruleId, templateId],
    )
    const trigger = await newTask('Auslöser')
    await ok(patch(trigger.id, { title: 'Umbenannt' }))
    await processAll()
    const [run] = (await ok(luca.client.get(`/automation/runs?ruleId=${ruleId}`))).items
    expect(run).toMatchObject({
      status: 'FAILED',
      errorMessage: 'Schritte sind nur eine Ebene tief möglich.',
    })
    expect((await task(trigger.id)).subtaskCount).toBe(0)
  })
})

// ── Wiederholung ─────────────────────────────────────────────────────────────

describe('Folgeaufgabe auf jedem Weg', () => {
  /** Ein Abholgang, der sich wiederholt; `finish` erledigt seine Sendung oder nimmt es zurück. */
  async function errand() {
    const { shipment, taskId } = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: await createShop(luca, 'Post'),
      planTask: true,
    })
    const finish = (done: boolean) =>
      luca.client.post(`/procurement/shipments/${shipment.id}/done`, { done })
    return { taskId: taskId as string, finish }
  }

  type Way = (id: string) => Promise<unknown>
  const WAYS: Array<[string, Way, Way]> = [
    ['Häkchen', (id) => ok(complete(id, { completeSubtasks: true })), (id) => ok(reopen(id))],
    [
      'Statusfeld',
      async (id) => ok(setStatus(id, 'DONE')),
      async (id) => ok(setStatus(id, 'OPEN')),
    ],
    [
      'Regel',
      async (id) => {
        const { id: ruleId } = await ok(rule(await setsStatus('DONE')))
        await ok(patch(id, { title: 'Umbenannt' }))
        await processAll()
        const [run] = (await ok(luca.client.get(`/automation/runs?ruleId=${ruleId}`))).items
        expect(run.status).toBe('SUCCEEDED')
        runId = run.id
      },
      () => ok(luca.client.post(`/automation/runs/${runId}/undo`, {})),
    ],
  ]
  let runId = ''

  it.each(WAYS)('%s: eine, mit Vorlage samt Schritten, sonst ohne', async (_, finish, undo) => {
    const { templateId } = await washTemplate()
    const weekly = await weeklyFrom(templateId)
    await finish(weekly.id)
    expect((await task(weekly.id)).statusCategory).toBe('DONE')
    const successor = await successorOf(weekly.id)
    expect(await shape(successor)).toEqual(WASH)
    expect((await task(successor)).template.id).toBe(templateId)

    await undo(weekly.id)
    expect((await task(weekly.id)).statusCategory).toBe('OPEN')
    expect(await openInstances(weekly.id)).toEqual([])
    expect(
      await sql(`SELECT 1 FROM tasks WHERE parent_task_id = $1 AND deleted_at IS NULL`, [
        successor,
      ]),
    ).toEqual([])
    await ok(complete(weekly.id, { completeSubtasks: true }))
    expect(await successorOf(weekly.id)).not.toBe(successor)
  })

  it.each(WAYS)('%s: ohne Vorlage wie bisher eine Zeile, auch mit Schritten', async (_, finish) => {
    const plain = await withSteps('Wäsche', WASH, WEEKLY)
    await finish(plain.id)
    expect(await task(await successorOf(plain.id))).toMatchObject({
      subtaskCount: 0,
      template: null,
      title: 'Wäsche',
    })
  })

  it('Selbstabschluss und wieder offener Schritt', async () => {
    const { templateId } = await washTemplate(['Waschen', 'Falten<Waschen'])
    const weekly = await weeklyFrom(templateId)
    const [first, last] = await stepsOf(weekly.id)
    await ok(complete(first.id))
    expect(await openInstances(weekly.id)).toEqual([])
    await ok(complete(last.id))
    expect(await shape(await successorOf(weekly.id))).toEqual(['Waschen', 'Falten<Waschen'])
    await ok(reopen(last.id))
    expect(await openInstances(weekly.id)).toEqual([])
    await ok(complete(last.id))
    await successorOf(weekly.id)
  })

  it('Diktat «erledigt» und sein Rückgängig', async () => {
    const { templateId } = await washTemplate(['Waschen', 'Falten'])
    const weekly = await weeklyFrom(templateId, { title: 'Bettwäsche' })
    for (const step of await stepsOf(weekly.id)) await ok(complete(step.id))
    const result = await dictateChange(luca, weekly.id, 'Bettwäsche', 'DONE')
    const successor = await successorOf(weekly.id)
    expect(await shape(successor)).toEqual(['Waschen', 'Falten'])
    expect((await undoDictated(luca, result.entryId)).status).toBe('UNDONE')
    expect(await openInstances(weekly.id)).toEqual([])
    await ok(complete(weekly.id))
    await successorOf(weekly.id)
  })

  it('Sendung erledigt, doch nicht, wieder erledigt', async () => {
    const { templateId } = await washTemplate()
    const { taskId, finish } = await errand()
    await ok(patch(taskId, WEEKLY))
    await sql(`UPDATE tasks SET template_id = $2 WHERE id = $1`, [taskId, templateId])
    for (let round = 0; round < 2; round++) {
      await ok(finish(true))
      const successor = await successorOf(taskId)
      expect(await shape(successor)).toEqual(WASH)
      expect(await actions(successor)).toEqual(['created'])
      await ok(finish(false))
      expect(await openInstances(taskId)).toEqual([])
      expect((await task(taskId)).statusCategory).toBe('OPEN')
    }
    await ok(finish(true))
    await ok(luca.client.post(`/tasks/${await successorOf(taskId)}/comments`, { bodyMd: 'Hallo' }))
    const refused = await finish(false)
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('SUCCESSOR_IN_USE')
    expect(refused.body.message).toMatch(/^Die Folgeaufgabe von «.+» ist schon bearbeitet/)
    expect((await task(taskId)).statusCategory).toBe('DONE')
  })

  it('Sendung ohne Vorlage: auch hier eine Folgeaufgabe; hakt der Gang sie ab, nur eine', async () => {
    const byShipment = await errand()
    await ok(patch(byShipment.taskId, WEEKLY))
    await ok(byShipment.finish(true))
    expect((await task(await successorOf(byShipment.taskId))).subtaskCount).toBe(0)

    const { shipment, taskId } = await createShipment(luca, {
      direction: 'IN',
      readyAt: new Date().toISOString(),
      pickupShopId: await createShop(luca, 'Kiosk'),
      planTask: true,
    })
    await ok(patch(taskId, WEEKLY))
    await ok(complete(taskId))
    await successorOf(taskId)
    expect(shipment.id).toBeTruthy()
  })

  it('Board: Folgeaufgabe am alten Platz, erledigte ans Ende; «alle mit» ergibt keine zweite', async () => {
    const { templateId, source } = await washTemplate()
    await ok(luca.client.delete(`/tasks/${source.id}`))
    const weekly = await weeklyFrom(templateId)
    const [b, c] = [await newTask('B'), await newTask('C')]
    // Zwischen B und C in «Erledigt» gezogen.
    await ok(setStatus(weekly.id, 'DONE', { sortAfterTaskId: b.id }))
    const successor = await successorOf(weekly.id)
    const order = async () =>
      (
        await sql<{ id: string }>(
          `SELECT id FROM tasks WHERE parent_task_id IS NULL AND deleted_at IS NULL
            ORDER BY sort_order, id`,
        )
      ).map((row) => row.id)
    expect(await order()).toEqual([successor, b.id, c.id, weekly.id])
    await ok(complete(weekly.id, { completeSubtasks: true }))
    expect(await successorOf(weekly.id)).toBe(successor)

    // Ohne Wiederholung gilt die gezogene Stelle.
    await ok(setStatus(c.id, 'DONE', { sortBeforeTaskId: successor }))
    expect(await order()).toEqual([c.id, successor, b.id, weekly.id])
  })

  it('dieselbe Anfrage schaltet die Wiederholung ein oder aus', async () => {
    const on = await newTask('An')
    await ok(setStatus(on.id, 'DONE', WEEKLY))
    await successorOf(on.id)
    const off = await newTask('Aus', WEEKLY)
    await ok(setStatus(off.id, 'DONE', { afterCompletion: null }))
    expect(await sql(`SELECT 1 FROM tasks WHERE title = 'Aus'`)).toHaveLength(1)
  })

  it('Rückgängig einer Regel, die geöffnet hat: wieder eine, still und mit altem Datum', async () => {
    const { templateId } = await washTemplate()
    const weekly = await weeklyFrom(templateId)
    await ok(complete(weekly.id, { completeSubtasks: true }))
    await processAll()
    await sql(`UPDATE tasks SET completed_at = completed_at - interval '3 days' WHERE id = $1`, [
      weekly.id,
    ])
    const { id: ruleId } = await ok(rule(await setsStatus('OPEN')))
    await ok(patch(weekly.id, { title: 'Umbenannt' }))
    await processAll()
    expect(await openInstances(weekly.id)).toEqual([])
    const [run] = (await ok(luca.client.get(`/automation/runs?ruleId=${ruleId}`))).items
    await ok(luca.client.post(`/automation/runs/${run.id}/undo`, {}))
    const successor = await successorOf(weekly.id)
    expect(await shape(successor)).toEqual(WASH)
    expect(await outbox([successor])).toEqual([])
    const [{ days }] = await sql(
      `SELECT round(extract(epoch FROM s.earliest_start_at - w.completed_at) / 86400)::int AS days
         FROM tasks s, tasks w WHERE s.id = $1 AND w.id = $2`,
      [successor, weekly.id],
    )
    expect([6, 7]).toContain(days)
  })

  it('Rückgängig einer Regel nennt den Grund, wenn die Folgeaufgabe benutzt ist', async () => {
    const { id: ruleId } = await ok(rule(await setsStatus('DONE')))
    const weekly = await newTask('Giessen', WEEKLY)
    await ok(patch(weekly.id, { title: 'Umbenannt' }))
    await processAll()
    const successor = await successorOf(weekly.id)
    await ok(luca.client.post(`/tasks/${successor}/comments`, { bodyMd: 'Hallo' }))
    const [run] = (await ok(luca.client.get(`/automation/runs?ruleId=${ruleId}`))).items
    const refused = await luca.client.post(`/automation/runs/${run.id}/undo`, { force: true })
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('SUCCESSOR_IN_USE')
    // Kein Feldkonflikt: Daran unterscheidet es die Oberfläche.
    expect(refused.body.status).toBeUndefined()
  })

  it('ein Schritt mit eigener Wiederholung läuft auch bei «alle mit abschliessen» weiter', async () => {
    const parent = await newTask('Eltern')
    const step = await newTask('Giessen', { parentTaskId: parent.id, ...WEEKLY })
    await ok(complete(parent.id, { completeSubtasks: true }))
    await successorOf(step.id)
  })

  it('Umbau des Status-Sets ist kein Abschluss', async () => {
    const weekly = await newTask('Giessen', WEEKLY)
    const set = await ok(luca.client.get('/status-set'))
    const open = set.statuses.find((status: any) => status.category === 'OPEN')
    const statuses = [
      { ...open, category: 'DONE' },
      ...set.statuses.filter((status: any) => status.id !== open.id),
      { name: 'Neu offen', color: '#111111', category: 'OPEN' },
    ].map(({ id, name, color, category }: any) => ({ id, name, color, category }))
    await ok(luca.client.put('/status-set', { name: set.name, statuses }))
    expect((await task(weekly.id)).statusCategory).toBe('DONE')
    expect(await openInstances(weekly.id)).toEqual([])
  })

  it('«Aufgabe angelegt → erledigt» endet an der Kaskade', async () => {
    const { templateId } = await washTemplate()
    await processAll()
    const { id: ruleId } = await ok(
      rule({
        ...(await setsStatus('DONE')),
        triggerConfig: { type: 'ENTITY_CREATED' },
        reactToAutomation: true,
      }),
    )
    const weekly = await weeklyFrom(templateId)
    await processAll()
    const runs = await sql<{ status: string; depth: number }>(
      `SELECT status, depth FROM automation_runs WHERE rule_id = $1 ORDER BY started_at`,
      [ruleId],
    )
    expect(runs.length).toBeLessThanOrEqual(4)
    expect(runs[0]).toMatchObject({ status: 'SUCCEEDED' })
    expect(await openInstances(weekly.id)).toHaveLength(1)
  })
})

describe('Wiederholung aus der Vorlage', () => {
  it('der heutige Stand gilt ab der nächsten; die eigenen Felder bleiben, wie sie sind', async () => {
    const { templateId, source } = await washTemplate()
    const shop = await createShop(luca, 'Waschküche')
    const weekly = await weeklyFrom(templateId, {
      title: 'Meine Wäsche',
      estimatedDurationMinutes: 30,
      placeIds: [shop],
    })
    await newTask('Bügeln', { parentTaskId: source.id })
    await ok(patch(source.id, { title: 'Anders', estimatedDurationMinutes: 999 }))
    await ok(saveAs(source.id, 'Wäsche', templateId))
    expect(await shape(weekly.id)).toEqual(WASH)

    await ok(complete(weekly.id, { completeSubtasks: true }))
    const successor = await successorOf(weekly.id)
    expect(await shape(successor)).toEqual([...WASH, 'Bügeln'])
    const dto = await task(successor)
    expect(dto).toMatchObject({ title: 'Meine Wäsche', estimatedDurationMinutes: 30 })
    expect(dto.places.map((place: any) => place.id)).toEqual([shop])
  })

  it('zwei Abschlüsse am selben Tag', async () => {
    const { templateId } = await washTemplate()
    const first = await weeklyFrom(templateId)
    await ok(complete(first.id, { completeSubtasks: true }))
    const second = await successorOf(first.id)
    await ok(setStatus(second, 'DONE'))
    const third = await successorOf(second)
    expect(await shape(third)).toEqual(WASH)
    await ok(reopen(second))
    expect(await openInstances(second)).toEqual([])
    await ok(complete(second, { completeSubtasks: true }))
    expect(await shape(await successorOf(second))).toEqual(WASH)
  })

  it('nachträglich gespeichert: die offene Folgeaufgabe merkt es sich und bleibt unberührt', async () => {
    const weekly = await withSteps('Wäsche', WASH, WEEKLY)
    await ok(complete(weekly.id, { completeSubtasks: true }))
    const successor = await successorOf(weekly.id)
    const before = await task(successor)
    const template = await ok(saveAs(weekly.id, 'Wäsche'))
    const origin = { id: template.id, name: 'Wäsche', stepCount: 3 }
    expect(await task(successor)).toEqual({ ...before, template: origin })
    expect(await actions(successor)).toEqual(['created'])

    await ok(complete(successor))
    expect(await shape(await successorOf(successor))).toEqual(WASH)
    await ok(reopen(successor))
    await ok(reopen(weekly.id))
    expect(await openInstances(weekly.id)).toEqual([])
  })
})

describe('Unter neuem Namen gespeichert, nachdem die Folgeaufgabe da ist', () => {
  /** Erledigt, mit offener Folgeaufgabe; beide aus derselben Vorlage. */
  async function doneFrom(templateId: string) {
    const weekly = await weeklyFrom(templateId)
    await newTask('Bügeln', { parentTaskId: weekly.id })
    await ok(complete(weekly.id, { completeSubtasks: true }))
    return { weekly: weekly.id as string, successor: await successorOf(weekly.id) }
  }

  it.each([
    ['mit Schritten', WASH],
    ['ohne Schritte', []],
  ])('die Serie zieht um, bisherige Vorlage %s', async (_, specs) => {
    const { templateId } = await washTemplate(specs)
    const { weekly, successor } = await doneFrom(templateId)
    const next = await ok(saveAs(weekly, 'Wäsche neu'))
    expect((await task(successor)).template.id).toBe(next.id)
    // Nachgereicht wird nichts, und unberührt bleibt sie auch.
    expect(await shape(successor)).toEqual(specs)
    expect(await actions(successor)).toEqual(['created'])
    await ok(complete(successor, { completeSubtasks: true }))
    expect(await shape(await successorOf(successor))).toEqual([...specs, 'Bügeln'])
  })

  it('eine an der Folgeaufgabe selbst gespeicherte Vorlage bleibt', async () => {
    const { templateId } = await washTemplate()
    const { weekly, successor } = await doneFrom(templateId)
    const own = await ok(saveAs(successor, 'Eigene'))
    await ok(saveAs(weekly, 'Wäsche neu'))
    expect((await task(successor)).template.id).toBe(own.id)
  })
})

describe('Wieder öffnen: unberührt oder nicht', () => {
  async function running() {
    const { templateId } = await washTemplate()
    const weekly = await weeklyFrom(templateId)
    await ok(complete(weekly.id, { completeSubtasks: true }))
    const successor = await successorOf(weekly.id)
    const steps = (await stepsOf(successor)).map((step) => step.id as string)
    return { weekly: weekly.id as string, successor, steps }
  }

  const TOUCHES: Array<[string, (steps: string[], successor: string) => Promise<unknown>]> = [
    ['Titel', ([a]) => ok(patch(a!, { title: 'Anders' }))],
    ['erledigt', ([a]) => ok(complete(a!))],
    [
      'erledigt und wieder offen',
      async ([a]) => {
        await ok(complete(a!))
        await ok(reopen(a!))
      },
    ],
    ['gelöscht', ([a]) => ok(luca.client.delete(`/tasks/${a}`))],
    ['zusätzlicher Schritt', (_, successor) => newTask('Extra', { parentTaskId: successor })],
    [
      'Zeitblock',
      ([a]) =>
        ok(
          luca.client.post('/time-blocks', {
            taskId: a,
            startsAt: '2027-01-04T09:00:00.000Z',
            endsAt: '2027-01-04T10:00:00.000Z',
          }),
        ),
    ],
    ['Kommentar', ([a]) => ok(luca.client.post(`/tasks/${a}/comments`, { bodyMd: 'Hallo' }))],
    [
      'Wartezeit',
      ([a, b]) => ok(luca.client.patch(`/tasks/${b}/dependencies/${a}`, { waitMinutes: 5 })),
    ],
    ['Kante entfernt', ([a, b]) => ok(luca.client.delete(`/tasks/${b}/dependencies/${a}`))],
    ['Orte', async ([a]) => ok(patch(a!, { placeIds: [await createShop(luca, 'Ort')] }))],
  ]

  it.each(TOUCHES)('%s: 409, und nichts ändert sich', async (_, touch) => {
    const { weekly, successor, steps } = await running()
    await touch(steps, successor)
    for (const response of [await reopen(weekly), await setStatus(weekly, 'OPEN')]) {
      expect(response.status).toBe(409)
      expect(response.body).toMatchObject({
        code: 'SUCCESSOR_IN_USE',
        message:
          'Die Folgeaufgabe ist schon bearbeitet, verplant oder kommentiert. Schliesse sie ab oder lösche sie, bevor du diese Aufgabe wieder öffnest.',
      })
    }
    expect(await openInstances(weekly)).toEqual([successor])
  })

  it('Umsortieren und «Als Vorlage speichern» zählen nicht', async () => {
    const { weekly, successor, steps } = await running()
    await ok(patch(steps[0]!, { sortAfterTaskId: steps[2] }))
    await ok(saveAs(successor, 'Zweite'))
    await ok(reopen(weekly))
    expect(await openInstances(weekly)).toEqual([])
  })

  it('aus dem Papierkorb kommt die Folgeaufgabe samt Schritten, als gewöhnliche', async () => {
    const { weekly, successor } = await running()
    await ok(reopen(weekly))
    expect(await actions(successor)).toEqual(['created', 'deleted'])
    await ok(luca.client.post(`/trash/tasks/${successor}/restore`))
    expect(await shape(successor)).toEqual(WASH)
    expect((await task(successor)).seriesId).toBeNull()
    await ok(luca.client.delete(`/tasks/${successor}`))
    await ok(luca.client.delete(`/trash/tasks/${successor}`))
    expect(await sql(`SELECT 1 FROM tasks WHERE parent_task_id = $1`, [successor])).toEqual([])
    expect(await ok(luca.client.get('/templates'))).toHaveLength(1)
  })

  it('neue Schritte fragen in «Vervollständigen» nichts', async () => {
    const { steps } = await running()
    for (const id of steps) expect((await task(id)).missing).toEqual([])
  })
})

// ── Gleichzeitig ─────────────────────────────────────────────────────────────

describe('Gleichzeitig, ohne Verklemmung', () => {
  const ROUNDS = 6

  it('abschliessen gegen überschreiben: die Schritte sind ganz alt oder ganz neu', async () => {
    const { templateId, source } = await washTemplate()
    const short = await withSteps('Kurz', ['Nur'])
    for (let round = 0; round < ROUNDS; round++) {
      const weekly = await weeklyFrom(templateId)
      const [done, saved] = await Promise.all([
        complete(weekly.id, { completeSubtasks: true }),
        saveAs(round % 2 ? source.id : short.id, 'Wäsche', templateId),
      ])
      expect([done.status, saved.status], JSON.stringify([done.body, saved.body])).toEqual([
        201, 201,
      ])
      expect([WASH, ['Nur']]).toContainEqual(await shape(await successorOf(weekly.id)))
    }
  })

  it('abschliessen gegen löschen; zwei Abschlüsse auf verschiedenen Wegen', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const { templateId } = await washTemplate()
      const weekly = await weeklyFrom(templateId)
      const [one, two, gone] = await Promise.all([
        complete(weekly.id, { completeSubtasks: true }),
        setStatus(weekly.id, 'DONE'),
        luca.client.delete(`/templates/${templateId}`),
      ])
      expect([one.status, two.status, gone.status]).toEqual([201, 200, 204])
      const successor = await task(await successorOf(weekly.id))
      expect(successor.template).toBeNull()
      expect([0, 3]).toContain(successor.subtaskCount)
    }
  })
})

// ── Migration ────────────────────────────────────────────────────────────────

describe('Migration', () => {
  it('geht zurück und wieder hin: Schritte der Vorlagen gehen, Wurzeln und Aufgaben bleiben', async () => {
    const { templateId } = await washTemplate()
    const applied = await newTask('Wäsche', { templateId })
    const runner = harness.dataSource.createQueryRunner()
    const migration = new TaskTemplate1788730000000()
    try {
      await migration.down(runner)
      expect(await runner.hasColumn('tasks', 'template_id')).toBe(false)
      await migration.up(runner)
      expect(await runner.hasColumn('tasks', 'template_id')).toBe(true)
    } finally {
      await runner.release()
    }
    expect((await ok(luca.client.get(`/templates/${templateId}`))).items).toHaveLength(1)
    expect(await task(applied.id)).toMatchObject({ template: null, subtaskCount: 3 })
  })

  it('Entitäten und Schema stimmen überein', async () => {
    const pending = await harness.dataSource.driver.createSchemaBuilder().log()
    const queries = pending.upQueries.map((query) => query.query)
    // Den Fremdschlüssel kennt TypeORM nicht (`SET NULL` mit Spalte), wie bei `shop_id`.
    expect(queries.filter((query) => /template_id|ix_tasks_template/.test(query))).toEqual([
      'ALTER TABLE "tasks" DROP CONSTRAINT "fk_tasks_template_id_workspace_id"',
    ])
  })
})
