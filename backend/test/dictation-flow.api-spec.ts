import { randomUUID } from 'node:crypto'
import { errandSteps, type DictationTaskDraft } from '@planner/shared'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  commit,
  commitOk,
  duplicates,
  duplicatesOk,
  enableFakeDictation,
  fixDictationClock,
  itemDraft,
  parseBody,
  parseOk,
  taskDraft,
} from './dictation-helpers'
import { entriesReply, type FakeAnthropic } from './fake-anthropic'
import {
  createFirstUser,
  createShop,
  createTag,
  createTask,
  inviteUser,
  type TestUser,
} from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Diktierte Abläufe (`docs/entwurf-mehrteilige-aufgaben.md`, Abschnitt 20):
 * Reihenfolge und Wartezeiten, Vorlagenvorschlag, Einkauf als Schritt. Kein
 * Netz: Antworten der KI kommen aus dem falschen `fetch`.
 */
let harness: ApiHarness
let anthropic: FakeAnthropic
let luca: TestUser

beforeAll(async () => {
  anthropic = enableFakeDictation()
  fixDictationClock()
  harness = await startApiHarness()
}, 180_000)

afterAll(async () => {
  await harness?.stop()
})

beforeEach(async () => {
  await harness.reset()
  anthropic.reset()
  luca = await createFirstUser(harness)
})

afterEach(() => {
  expect(anthropic.unexpectedCalls).toBe(0)
})

async function ok(response: Promise<{ status: number; body: any }>): Promise<any> {
  const result = await response
  expect([200, 201, 204], JSON.stringify(result.body)).toContain(result.status)
  return result.body
}
const sql = <T = any>(text: string, params: unknown[] = []): Promise<T[]> =>
  harness.dataSource.query(text, params)

const task = (id: string): Promise<any> => ok(luca.client.get(`/tasks/${id}`))
const stepsOf = (id: string): Promise<any[]> => ok(luca.client.get(`/tasks/${id}/subtasks`))
/** Die Schritte als «A», «B<A:50» (wartet auf A, 50 Minuten). */
const shape = async (id: string): Promise<string[]> =>
  (await stepsOf(id)).map((step) =>
    [
      step.title,
      ...step.blockedBy.map(
        (blocker: any) =>
          `<${blocker.title}${blocker.waitMinutes ? `:${blocker.waitMinutes}` : ''}`,
      ),
    ].join(''),
  )
const taskCount = async () => (await sql(`SELECT id FROM tasks`)).length

const flow = (over: Partial<DictationTaskDraft> = {}) =>
  taskDraft({
    title: 'Wäsche waschen',
    steps: ['Füllen', 'Trocknen', 'Falten'],
    stepAfter: [null, 90, 0],
    ...over,
  })
const FLOW = ['Füllen', 'Trocknen<Füllen:90', 'Falten<Trocknen']

/** Eine Karte übernehmen; `created` erwartet, dass sie entsteht. */
async function put(draft: unknown, entryId: string = randomUUID()): Promise<any> {
  const [result] = await commitOk(luca, [{ entryId, draft }])
  return result
}
async function created(draft: unknown): Promise<string> {
  const result = await put(draft)
  expect(result, JSON.stringify(result)).toMatchObject({ status: 'CREATED', kind: 'TASK' })
  return result.id
}

/** Eine Vorlage aus einer Aufgabe mit den Schritten `steps`; die Aufgabe selbst verschwindet. */
async function template(
  name: string,
  steps: string[] = ['Füllen', 'Falten'],
  body: Record<string, unknown> = {},
  owner: TestUser = luca,
): Promise<string> {
  const source = await ok(owner.client.post('/tasks', { title: name, ...body }))
  for (const title of steps) {
    await ok(owner.client.post('/tasks', { title, parentTaskId: source.id }))
  }
  const saved = await ok(
    owner.client.post('/templates/from-entity', { entityType: 'TASK', entityId: source.id, name }),
  )
  await sql(`DELETE FROM tasks WHERE parent_task_id = $1`, [source.id])
  await sql(`DELETE FROM tasks WHERE id = $1`, [source.id])
  return saved.id
}
const using = (id: string, over: Partial<DictationTaskDraft> = {}) =>
  taskDraft({
    title: 'Wäsche waschen',
    template: { id, name: 'Wäsche waschen', stepCount: 2, use: true },
    ...over,
  })

describe('Reihenfolge und Wartezeiten', () => {
  it('aufteilen und übernehmen: Schritte, Kanten und Wartezeiten', async () => {
    anthropic.reply(
      entriesReply([
        {
          kind: 'TASK',
          title: 'Wäsche waschen',
          steps: ['Füllen', 'Trocknen', 'Falten'],
          stepsInOrder: true,
          stepWaits: [90, 0, 0],
        },
      ]),
    )
    const { cards } = await parseOk(luca, parseBody('Wäsche: zuerst füllen, dann …'))
    expect(cards[0].draft).toMatchObject({ stepAfter: [null, 90, 0], template: null })
    const id = await created(cards[0].draft)
    expect(await shape(id)).toEqual(FLOW)

    // Die Wartezeit beginnt erst mit dem Abschluss des Schritts davor.
    const [first, second] = await stepsOf(id)
    expect(second.readyAt).toBeNull()
    await ok(luca.client.post(`/tasks/${first.id}/complete`, {}))
    const { readyAt } = (await stepsOf(id))[1]
    const minutes = (Date.parse(readyAt) - Date.now()) / 60_000
    expect(minutes).toBeGreaterThan(88)
    expect(minutes).toBeLessThanOrEqual(90)
  })

  it('dieselbe Karte zweimal, auch gleichzeitig: eine Aufgabe', async () => {
    const entry = { entryId: randomUUID(), draft: flow() }
    const both = await Promise.all([commitOk(luca, [entry]), commitOk(luca, [entry])])
    expect(both[0][0].id).toBe(both[1][0].id)
    expect((await commitOk(luca, [entry]))[0].id).toBe(both[0][0].id)
    expect(await taskCount()).toBe(4)
    expect(await shape(both[0][0].id)).toEqual(FLOW)
  })

  it('Papierkorb und zurück: Die Schritte kommen mit ihren Abhängigkeiten wieder', async () => {
    const id = await created(flow())
    await ok(luca.client.delete(`/tasks/${id}`))
    expect((await luca.client.get(`/tasks/${id}`)).status).toBe(404)
    await ok(luca.client.post(`/trash/tasks/${id}/restore`))
    expect(await shape(id)).toEqual(FLOW)
  })

  it('je Schritt ein Verlaufseintrag, Tags wie die Aufgabe, keine Vorlage', async () => {
    const tag = await createTag(luca)
    const id = await created(flow({ tagIds: [tag] }))
    for (const step of await stepsOf(id)) {
      expect(step.tagIds).toEqual([tag])
      expect(await sql(`SELECT action FROM activity_log WHERE entity_id = $1`, [step.id])).toEqual([
        { action: 'created' },
      ])
    }
    expect(await sql(`SELECT 1 FROM tasks WHERE template_id IS NOT NULL`)).toEqual([])
  })

  it('eine Karte von vor P4 ergibt lose Schritte', async () => {
    const { stepAfter: _a, template: _b, errands: _c, ...old } = flow()
    void [_a, _b, _c]
    expect(await shape(await created(old))).toEqual(['Füllen', 'Trocknen', 'Falten'])
  })
})

describe('Einkauf als Schritt', () => {
  const steps = ['Planen', 'Einkauf Baumarkt', 'Montieren']
  const baumarkt = { kind: 'NEW' as const, newShop: 'Baumarkt' }

  it('neuer Ort: einmal angelegt, der Schritt ist der Gang, die Besorgungen liegen dort', async () => {
    const entryId = randomUUID()
    const items = ['Kabelkanäle', 'Klebeband'].map((title) => ({
      entryId: randomUUID(),
      draft: itemDraft({ title, shops: [baumarkt] }),
    }))
    const errands = errandSteps(
      [{ entryId, sectionId: 's', steps }],
      items.map(({ draft }) => ({ sectionId: 's', shops: draft.shops })),
      [],
    ).get(entryId)!
    const draft = taskDraft({ title: 'Kabel verlegen', steps, stepAfter: [null, 0, 0], errands })
    const results = await commitOk(luca, [{ entryId, draft }, ...items])
    expect(results.map((r) => r.status)).toEqual(['CREATED', 'CREATED', 'CREATED'])

    const shops = await sql<{ id: string }>(`SELECT id FROM shops`)
    expect(shops).toHaveLength(1)
    expect(results[0].createdShopIds).toEqual([shops[0]!.id])
    const made = await stepsOf(results[0].id)
    expect(made.map((step) => step.shopId)).toEqual([null, shops[0]!.id, null])
    expect(made[1]).toMatchObject({ latestEndAt: null, estimatedDurationMinutes: null })
    expect(await shape(results[0].id)).toEqual([
      'Planen',
      'Einkauf Baumarkt<Planen',
      'Montieren<Einkauf Baumarkt',
    ])
    expect(await sql(`SELECT DISTINCT shop_id FROM procurement_item_shops`)).toEqual([
      { shop_id: shops[0]!.id },
    ])
  })

  it('«Kein Einkauf geplant» entfällt, wenn die Frist der Aufgabe den Gang rechtzeitig deckt', async () => {
    const shopId = await createShop(luca, 'Baumarkt')
    const shop = { kind: 'MATCH' as const, shopId }
    await commitOk(luca, [
      { entryId: randomUUID(), draft: itemDraft({ shops: [shop], neededBy: '2026-12-04' }) },
    ])
    const unplanned = async () => {
      const today = await ok(luca.client.get('/calendar/today?date=2026-12-02'))
      return today.procurement.hints.filter((hint: any) => hint.kind === 'NEEDED_UNPLANNED').length
    }
    expect(await unplanned()).toBe(1)
    const errands = [{ title: steps[1]!, shop }]
    // Bis nach dem Tag, an dem es gebraucht wird: Der Hinweis stimmt weiterhin.
    await created(taskDraft({ title: 'Später', steps, errands, dueDate: '2026-12-20' }))
    expect(await unplanned()).toBe(1)
    await created(taskDraft({ title: 'Kabel verlegen', steps, errands, dueDate: '2026-12-04' }))
    expect(await unplanned()).toBe(0)
  })

  it('scheitert ein Schritt, entsteht nichts, auch kein Ort', async () => {
    const gone = { kind: 'MATCH' as const, shopId: randomUUID() }
    const result = await put(
      taskDraft({ steps, places: [baumarkt], errands: [{ title: steps[1]!, shop: gone }] }),
    )
    expect(result).toMatchObject({ status: 'FAILED', error: { path: 'steps' } })
    expect(await taskCount()).toBe(0)
    expect(await sql(`SELECT id FROM shops`)).toEqual([])
  })

  it('ein Ort eines fremden Mandanten wird nie ein Gang', async () => {
    const partner = await inviteUser(harness, luca)
    const shopId = await createShop(partner, 'Baumarkt')
    const errands = [{ title: steps[1]!, shop: { kind: 'MATCH' as const, shopId } }]
    expect(await put(taskDraft({ steps, errands }))).toMatchObject({ status: 'FAILED' })
    expect(await taskCount()).toBe(0)
  })
})

describe('Vorlagenvorschlag', () => {
  const said = async (title: string, more: Record<string, unknown> = {}) => {
    anthropic.reply(entriesReply([{ kind: 'TASK', title, ...more }]))
    return (await parseOk(luca, parseBody(title))).cards[0].draft
  }

  it('beim Aufteilen: genau, teilweise, mit eigenen Schritten und ohne Schritte in der Vorlage', async () => {
    const id = await template('Wäsche waschen')
    await template('Steuern', [])
    const suggestion = { id, name: 'Wäsche waschen', stepCount: 2 }
    expect((await said('Die Wäsche waschen')).template).toEqual({ ...suggestion, use: true })
    expect((await said('Wäsche')).template).toEqual({ ...suggestion, use: false })
    expect((await said('Wäsche waschen', { steps: ['Sortieren'] })).template).toBeNull()
    expect((await said('Steuern')).template).toBeNull()
    // Die KI erfährt von den Vorlagen nichts.
    expect(JSON.stringify(anthropic.calls)).not.toContain(id)
  })

  it('beim Prüfen: nur Aufgaben, fremde und gelöschte Vorlagen nie, VIEWER 403', async () => {
    const id = await template('Wäsche waschen')
    const partner = await inviteUser(harness, luca)
    const ask = (user: TestUser) =>
      duplicatesOk(user, [
        { kind: 'TASK', title: 'Wäsche waschen' },
        { kind: 'ITEM', title: 'Wäsche waschen' },
      ])
    const match = { id, name: 'Wäsche waschen', stepCount: 2, exact: true }
    expect((await ask(luca)).map((r) => r.template)).toEqual([match, null])
    expect((await ask(partner)).map((r) => r.template)).toEqual([null, null])
    await ok(luca.client.delete(`/templates/${id}`))
    expect((await ask(luca))[0].template).toBeNull()
    expect(anthropic.calls).toHaveLength(0)

    await sql(`UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`, [luca.userId])
    expect((await duplicates(luca, [{ kind: 'TASK', title: 'Wäsche' }])).status).toBe(403)
  })

  it('die Vorlage der Karte: heutiger Stand, auch wenn sie nicht mehr passt; fremd oder leer null', async () => {
    const id = await template('Kochwäsche')
    const empty = await template('Leer', [])
    const partner = await inviteUser(harness, luca)
    const foreign = await template('Fremd', ['Eins'], {}, partner)
    const results = await duplicatesOk(
      luca,
      [id, empty, foreign, undefined].map((templateId) => ({
        kind: 'TASK',
        title: 'Garten',
        ...(templateId ? { templateId } : {}),
      })),
    )
    expect(results.map((r) => r.template)).toEqual([null, null, null, null])
    expect(results.map((r) => r.chosen)).toEqual([
      { id, name: 'Kochwäsche', stepCount: 2 },
      null,
      null,
      undefined,
    ])
  })

  it('übernehmen: Schritte im heutigen Stand, nur die Aufgabe trägt die Vorlage', async () => {
    const id = await template('Wäsche waschen')
    await sql(
      `UPDATE template_items SET payload = payload || '{"title":"Neu gefüllt"}'
        WHERE template_id = $1 AND position = 1`,
      [id],
    )
    const made = await created(using(id))
    expect(await shape(made)).toEqual(['Neu gefüllt', 'Falten'])
    expect(await sql(`SELECT id, template_id FROM tasks WHERE template_id IS NOT NULL`)).toEqual([
      { id: made, template_id: id },
    ])
  })

  it('ausgeschaltet oder mit eigenen Schritten: Die Vorlage spielt keine Rolle', async () => {
    const id = await template('Wäsche waschen')
    const off = using(id)
    off.template!.use = false
    expect(await shape(await created(off))).toEqual([])
    expect(await shape(await created(using(id, { steps: ['Sortieren'] })))).toEqual(['Sortieren'])
    expect(await sql(`SELECT 1 FROM tasks WHERE template_id IS NOT NULL`)).toEqual([])
  })

  it('die Karte geht der Vorlage vor, der Rest kommt aus der Vorlage', async () => {
    const [salon, home, gone] = await Promise.all(
      ['Salon', 'Zuhause', 'Weg'].map((name) => createShop(luca, name)),
    )
    const id = await template('Wäsche waschen', ['Füllen'], {
      descriptionMd: 'Aus der Vorlage',
      estimatedDurationMinutes: 30,
      reminderOffsetMinutes: 60,
      placeIds: [salon, gone],
      notNeeded: ['DEADLINE'],
    })
    await ok(luca.client.delete(`/procurement/shops/${gone}`))

    const filled = await task(await created(using(id)))
    expect(filled).toMatchObject({
      title: 'Wäsche waschen',
      descriptionMd: 'Aus der Vorlage',
      estimatedDurationMinutes: 30,
      reminderOffsetMinutes: 60,
      notNeeded: ['DEADLINE'],
    })
    expect(filled.places.map((place: any) => place.id)).toEqual([salon])

    const own = await task(
      await created(
        using(id, {
          title: 'Bettwäsche',
          description: 'Gesagt',
          estimatedMinutes: 15,
          places: [{ kind: 'MATCH', shopId: home! }],
        }),
      ),
    )
    expect(own).toMatchObject({
      title: 'Bettwäsche',
      descriptionMd: 'Gesagt',
      estimatedDurationMinutes: 15,
      reminderOffsetMinutes: 60,
    })
    expect(own.places.map((place: any) => place.id)).toEqual([home])
  })

  it('gelöscht, ohne Schritte oder fremd: scheitert mit Pfad, nichts entsteht', async () => {
    const gone = await template('Wäsche waschen')
    await ok(luca.client.delete(`/templates/${gone}`))
    const empty = await template('Leer', [])
    const partner = await inviteUser(harness, luca)
    const foreign = await template('Fremd', ['Eins'], {}, partner)
    const before = await taskCount()
    for (const id of [gone, empty, foreign, 'keine-uuid']) {
      expect(await put(using(id)), id).toMatchObject({
        status: 'FAILED',
        error: { code: 'TEMPLATE_GONE', path: 'template' },
      })
    }
    expect(await taskCount()).toBe(before)
    expect(await sql(`SELECT 1 FROM dictation_entries`)).toEqual([])
  })
})

describe('Regel «Aufgabe angelegt»', () => {
  it('feuert für jeden diktierten Schritt, nicht für die Schritte einer Vorlage', async () => {
    const id = await template('Wäsche waschen')
    await ok(
      luca.client.post('/automation/rules', {
        name: 'Angelegt',
        scope: 'GLOBAL',
        entityType: 'TASK',
        conditionTree: null,
        triggerConfig: { type: 'ENTITY_CREATED' },
        actions: [
          {
            config: {
              type: 'UPDATE_FIELDS',
              target: 'TRIGGER',
              fields: { estimatedDurationMinutes: { kind: 'LITERAL', value: 5 } },
            },
          },
        ],
      }),
    )
    const signalled = async (parent: string) => {
      const ids = [parent, ...(await stepsOf(parent)).map((step) => step.id)]
      const rows = await sql(
        `SELECT DISTINCT entity_id FROM automation_outbox WHERE entity_id = ANY($1::uuid[])`,
        [ids],
      )
      return rows.length
    }
    expect(await signalled(await created(flow()))).toBe(4)
    expect(await signalled(await created(using(id)))).toBe(1)
  })
})

describe('Bestehendes', () => {
  it('eine gesagte Abfolge zu einem bestehenden Titel bleibt eine neue Aufgabe mit Duplikat', async () => {
    const id = await createTask(luca, { title: 'Wäsche waschen' })
    anthropic.reply(
      entriesReply([
        { kind: 'TASK', title: 'Wäsche waschen', steps: ['Füllen', 'Falten'], stepsInOrder: true },
      ]),
    )
    const { cards } = await parseOk(luca, parseBody('Wäsche waschen: zuerst füllen, dann falten'))
    expect(cards[0].draft).toMatchObject({
      kind: 'TASK',
      stepAfter: [null, 0],
      duplicate: { source: 'EXISTING', entityId: id },
    })
  })

  it('unbrauchbare Angaben zur Reihenfolge weist die volle Prüfung ab', async () => {
    const response = await commit(luca, [
      { entryId: randomUUID(), draft: { ...flow(), stepAfter: [null, 20_000, 0] } },
    ])
    expect(response.body.results[0]).toMatchObject({ status: 'FAILED' })
    expect(await taskCount()).toBe(0)
  })
})
