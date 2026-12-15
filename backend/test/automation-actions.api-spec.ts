import { addLocalDays, normalizeTaskDate, startOfLocalDayOfInstant } from '@planner/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AutomationDispatcher } from '../src/automation/automation-dispatcher.service'
import { createFirstUser, createTag, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Die serverseitigen Aktionen, Ende zu Ende.
 *
 * Eine Änderung über die API, dann der Dispatcher, dann die Folgen in den
 * Fachdaten: angelegte Aufgaben, geänderte Felder, Kommentare — und die
 * Kaskade, wenn eine Aktion ihrerseits eine Regel auslöst.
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

// ── Bausteine ────────────────────────────────────────────────────────────────

const wert = (value: unknown) => ({ kind: 'LITERAL', value })
const ausdruck = (expression: string) => ({ kind: 'EXPRESSION', expression })

async function regel(over: Record<string, unknown>): Promise<{ id: string }> {
  const response = await luca.client.post('/automation/rules', {
    name: 'Regel',
    scope: 'GLOBAL',
    entityType: 'TASK',
    conditionTree: null,
    ...over,
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

async function aufgabe(
  body: Record<string, unknown>,
): Promise<{ id: string } & Record<string, unknown>> {
  const response = await luca.client.post('/tasks', body)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

/**
 * Arbeitet alles ab, was in der Outbox wartet — auch die Zeilen, die dabei
 * neu entstehen. So läuft eine Kaskade vollständig durch.
 */
async function abarbeiten(): Promise<void> {
  for (let runde = 0; runde < 20; runde += 1) {
    const rows = await harness.dataSource.query<Array<{ id: string }>>(
      'SELECT id FROM automation_outbox WHERE processed_at IS NULL ORDER BY created_at, id',
    )
    if (rows.length === 0) return
    for (const row of rows) await dispatcher.processOutbox(row.id)
  }
  throw new Error('Die Outbox wird nicht leer — eine Kaskade hört nicht auf.')
}

async function laeufe(ruleId: string) {
  return harness.dataSource.query<
    Array<{
      id: string
      status: string
      stop_reason: string | null
      error_message: string | null
      depth: number
      parent_run_id: string | null
    }>
  >(
    `SELECT id, status, stop_reason, error_message, depth, parent_run_id
       FROM automation_runs WHERE rule_id = $1 ORDER BY started_at, id`,
    [ruleId],
  )
}

async function aufgabeHolen(id: string) {
  const response = await luca.client.get(`/tasks/${id}`)
  expect(response.status).toBe(200)
  return response.body
}

// ── Aufgabe anlegen ──────────────────────────────────────────────────────────

describe('Aufgabe anlegen', () => {
  /*
   * „Sechs Wochen später" heisst sechs Wochen auf der Wanduhr: die Frist
   * endet um Mitternacht in Zürich, auch wenn dazwischen die Uhr umgestellt
   * wird. Mit 42 × 24 Stunden stünde sie um 23:00 oder 01:00.
   */
  it('legt nach dem Abhaken eine Folgeaufgabe mit wanduhrrichtiger Frist an', async () => {
    const rule = await regel({
      name: 'Nachfassen',
      triggerConfig: { type: 'TASK_COMPLETED' },
      actions: [
        {
          config: {
            type: 'CREATE_TASK',
            templateId: null,
            asSubtaskOfTrigger: false,
            fields: { title: wert('Nachfassen'), latestEndAt: ausdruck('today + 6w') },
          },
        },
      ],
    })
    const task = await aufgabe({ title: 'Offerte senden' })
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    await abarbeiten()

    const [run] = await laeufe(rule.id)
    expect(run).toMatchObject({ status: 'SUCCEEDED' })

    const list = await luca.client.get('/tasks')
    const folge = (list.body.items as Array<{ title: string; latestEndAt: string }>).find(
      (t) => t.title === 'Nachfassen',
    )!
    expect(folge).toBeTruthy()
    expect(folge).not.toHaveProperty('projectId')

    const heute = startOfLocalDayOfInstant(new Date(), 'Europe/Zurich')
    const erwartet = normalizeTaskDate(addLocalDays(heute, 42, 'Europe/Zurich'), 'exclusive-end')
    expect(folge.latestEndAt).toBe(erwartet.toISOString())
    const uhrzeit = new Intl.DateTimeFormat('de-CH', {
      timeZone: 'Europe/Zurich',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(folge.latestEndAt))
    expect(uhrzeit).toBe('00:00')
  })

  // Die Farbe einer Aufgabe ist die ihres ersten Tags — auch bei einer, die
  // eine Regel angelegt hat.
  it('legt eine Folgeaufgabe mit Tags an und gibt ihr die Farbe des ersten Tags', async () => {
    const zuerst = await createTag(luca, { name: 'Arbeit', color: '#DC2626' })
    const danach = await createTag(luca, { name: 'Zahlungen', color: '#16A34A' })
    const rule = await regel({
      triggerConfig: { type: 'TASK_COMPLETED' },
      actions: [
        {
          config: {
            type: 'CREATE_TASK',
            templateId: null,
            asSubtaskOfTrigger: false,
            fields: { title: wert('Mit Tags'), tagIds: wert([danach, zuerst]) },
          },
        },
      ],
    })
    const task = await aufgabe({ title: 'Rechnung' })
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    await abarbeiten()
    expect(await laeufe(rule.id)).toEqual([expect.objectContaining({ status: 'SUCCEEDED' })])

    const list = await luca.client.get('/tasks')
    const folge = (
      list.body.items as Array<{ title: string; tagIds: string[]; color: string | null }>
    ).find((t) => t.title === 'Mit Tags')!
    expect([...folge.tagIds].sort()).toEqual([zuerst, danach].sort())
    expect(folge.color).toBe('#DC2626')
    // Ohne Tags keine Farbe.
    expect((await aufgabeHolen(task.id)).color).toBeNull()
  })

  it('protokolliert die angelegte Aufgabe und markiert ihren Verlauf als Regeländerung', async () => {
    const rule = await regel({
      triggerConfig: { type: 'TASK_COMPLETED' },
      actions: [
        {
          config: {
            type: 'CREATE_TASK',
            templateId: null,
            asSubtaskOfTrigger: false,
            fields: { title: wert('Folge') },
          },
        },
      ],
    })
    const task = await aufgabe({ title: 'Erst' })
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    await abarbeiten()

    const [run] = await laeufe(rule.id)
    const [change] = await harness.dataSource.query<
      Array<{ op: string; entity_id: string; undo_state: string }>
    >('SELECT op, entity_id, undo_state FROM automation_run_changes WHERE run_id = $1', [run!.id])
    expect(change).toMatchObject({ op: 'CREATE', undo_state: 'UNDOABLE' })

    const [log] = await harness.dataSource.query<
      Array<{ action: string; automation_run_id: string }>
    >(`SELECT action, automation_run_id FROM activity_log WHERE entity_id = $1`, [
      change!.entity_id,
    ])
    expect(log).toMatchObject({ action: 'created', automation_run_id: run!.id })

    // Die neue Aufgabe meldet sich selbst — als Regeländerung, eine Stufe tiefer.
    const [child] = await harness.dataSource.query<
      Array<{
        origin: string
        cascade_depth: number
        cascade_rule_chain: string[]
        parent_run_id: string
      }>
    >(
      `SELECT origin, cascade_depth, cascade_rule_chain, parent_run_id FROM automation_outbox
        WHERE entity_id = $1`,
      [change!.entity_id],
    )
    expect(child).toMatchObject({
      origin: 'RULE',
      cascade_depth: 1,
      cascade_rule_chain: [rule.id],
      parent_run_id: run!.id,
    })
  })

  it('befüllt aus der Vorlage und überschreibt mit den Feldern der Aktion', async () => {
    const vorlage = await luca.client.post('/templates', {
      name: 'Nachbereitung',
      entityType: 'TASK',
      payload: {
        title: 'Aus der Vorlage',
        descriptionMd: 'Vorlagentext',
        estimatedDurationMinutes: 30,
      },
    })
    await regel({
      triggerConfig: { type: 'TASK_COMPLETED' },
      actions: [
        {
          config: {
            type: 'CREATE_TASK',
            templateId: vorlage.body.id,
            asSubtaskOfTrigger: false,
            fields: { estimatedDurationMinutes: wert(90) },
          },
        },
      ],
    })
    const task = await aufgabe({ title: 'Sitzung' })
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    await abarbeiten()

    const list = await luca.client.get('/tasks')
    expect(list.body.items).toContainEqual(
      expect.objectContaining({
        title: 'Aus der Vorlage',
        descriptionMd: 'Vorlagentext',
        estimatedDurationMinutes: 90,
      }),
    )
  })

  it('legt eine Unteraufgabe der auslösenden Aufgabe an', async () => {
    await regel({
      triggerConfig: { type: 'ENTITY_CREATED' },
      conditionTree: { kind: 'LEAF', field: 'title', operator: 'starts_with', value: 'Umzug' },
      actions: [
        {
          config: {
            type: 'CREATE_TASK',
            templateId: null,
            asSubtaskOfTrigger: true,
            fields: { title: wert('Adresse ändern') },
          },
        },
      ],
    })
    const task = await aufgabe({ title: 'Umzug planen' })
    await abarbeiten()

    const sub = await luca.client.get(`/tasks/${task.id}/subtasks`)
    expect((sub.body as Array<{ title: string }>).map((t) => t.title)).toEqual(['Adresse ändern'])
  })
})

// ── Felder ändern, Kommentar ─────────────────────────────────────────────────

describe('Felder ändern und kommentieren', () => {
  it('ändert Felder der auslösenden Aufgabe und hält Vorher und Nachher fest', async () => {
    const rule = await regel({
      triggerConfig: { type: 'FIELD_CHANGED', fields: ['title'] },
      actions: [
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: { descriptionMd: wert('Dringend'), latestEndAt: ausdruck('today + 1w') },
          },
        },
      ],
    })
    const task = await aufgabe({ title: 'Alt', descriptionMd: 'alt' })
    await luca.client.patch(`/tasks/${task.id}`, { title: 'Dringend: Steuern' })
    await abarbeiten()

    const nachher = await aufgabeHolen(task.id)
    expect(nachher.descriptionMd).toBe('Dringend')
    expect(nachher.latestEndAt).not.toBeNull()

    const [run] = await laeufe(rule.id)
    const changes = await harness.dataSource.query<
      Array<{ field: string; before: unknown; after: unknown }>
    >(
      `SELECT field, before, after FROM automation_run_changes WHERE run_id = $1 ORDER BY position`,
      [run!.id],
    )
    expect(changes).toEqual([
      // jsonb ordnet die Schlüssel selbst (kürzere zuerst), nicht in Eingabereihenfolge.
      { field: 'latestEndAt', before: null, after: nachher.latestEndAt },
      { field: 'descriptionMd', before: 'alt', after: 'Dringend' },
    ])

    const log = await harness.dataSource.query<
      Array<{ action: string; automation_run_id: string | null }>
    >(
      `SELECT action, automation_run_id FROM activity_log WHERE entity_id = $1 ORDER BY created_at`,
      [task.id],
    )
    // Die Handänderung ohne Lauf, die Regeländerung mit.
    expect(log.map((l) => [l.action, l.automation_run_id !== null])).toEqual([
      ['created', false],
      ['updated', false],
      ['updated', true],
    ])
  })

  it('ändert die übergeordnete Aufgabe und kommentiert dort', async () => {
    await regel({
      triggerConfig: { type: 'TASK_COMPLETED' },
      actions: [
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'PARENT_TASK',
            fields: { estimatedDurationMinutes: wert(60) },
          },
        },
        {
          config: { type: 'ADD_COMMENT', target: 'PARENT_TASK', bodyMd: 'Ein Teil ist erledigt.' },
        },
      ],
    })
    const parent = await aufgabe({ title: 'Umzug' })
    const sub = await aufgabe({ title: 'Kisten', parentTaskId: parent.id })
    await luca.client.post(`/tasks/${sub.id}/complete`, {})
    await abarbeiten()

    expect((await aufgabeHolen(parent.id)).estimatedDurationMinutes).toBe(60)
    const comments = await luca.client.get(`/tasks/${parent.id}/comments`)
    expect(comments.body).toEqual([
      expect.objectContaining({ bodyMd: 'Ein Teil ist erledigt.', authorDisplayName: 'Luca' }),
    ])
  })

  /*
   * Die dritte von fünf Aktionen scheitert an der Fachprüfung (frühestens
   * nach spätestens) — und keine der fünf hat gewirkt. Die nächste Regel
   * läuft trotzdem.
   */
  it('lässt bei einem Fehlschlag keine Aktion der Regel stehen', async () => {
    const kaputt = await regel({
      name: 'Kaputt',
      triggerConfig: { type: 'FIELD_CHANGED', fields: ['title'] },
      actions: [
        { config: { type: 'ADD_COMMENT', target: 'TRIGGER', bodyMd: 'eins' } },
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: { estimatedDurationMinutes: wert(60) },
          },
        },
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: { earliestStartAt: ausdruck('today + 2w'), latestEndAt: ausdruck('today') },
          },
        },
        { config: { type: 'ADD_COMMENT', target: 'TRIGGER', bodyMd: 'vier' } },
        { config: { type: 'NOTIFY', message: 'fünf' } },
      ],
    })
    const heil = await regel({
      name: 'Heil',
      triggerConfig: { type: 'FIELD_CHANGED', fields: ['title'] },
      actions: [
        { config: { type: 'ADD_COMMENT', target: 'TRIGGER', bodyMd: 'von der heilen Regel' } },
      ],
    })
    const task = await aufgabe({ title: 'Alt', estimatedDurationMinutes: 15 })
    await luca.client.patch(`/tasks/${task.id}`, { title: 'Neu' })
    await abarbeiten()

    const [fehlschlag] = await laeufe(kaputt.id)
    expect(fehlschlag).toMatchObject({ status: 'FAILED' })
    // Die Meldung der Fachprüfung, nicht die einer Datenbankbedingung.
    expect(fehlschlag!.error_message).not.toMatch(/violates|constraint/i)

    expect((await aufgabeHolen(task.id)).estimatedDurationMinutes).toBe(15)
    const comments = await luca.client.get(`/tasks/${task.id}/comments`)
    expect((comments.body as Array<{ bodyMd: string }>).map((c) => c.bodyMd)).toEqual([
      'von der heilen Regel',
    ])
    const [anzahl] = await harness.dataSource.query<Array<{ n: string }>>(
      'SELECT count(*) AS n FROM automation_run_changes WHERE run_id = $1',
      [fehlschlag!.id],
    )
    expect(Number(anzahl!.n)).toBe(0)
    expect(await laeufe(heil.id)).toEqual([expect.objectContaining({ status: 'SUCCEEDED' })])
  })
})

// ── Kaskaden ─────────────────────────────────────────────────────────────────

describe('Kaskaden', () => {
  it('lässt eine Regel auf die Änderung einer anderen reagieren — wenn sie es will', async () => {
    const erste = await regel({
      name: 'Erste',
      triggerConfig: { type: 'FIELD_CHANGED', fields: ['title'] },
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
    const zweite = await regel({
      name: 'Zweite',
      reactToAutomation: true,
      triggerConfig: { type: 'FIELD_CHANGED', fields: ['estimatedDurationMinutes'] },
      actions: [{ config: { type: 'ADD_COMMENT', target: 'TRIGGER', bodyMd: 'Dauer geändert' } }],
    })
    const task = await aufgabe({ title: 'Alt' })
    await luca.client.patch(`/tasks/${task.id}`, { title: 'Neu' })
    await abarbeiten()

    const [lauf1] = await laeufe(erste.id)
    const [lauf2] = await laeufe(zweite.id)
    expect(lauf1).toMatchObject({ status: 'SUCCEEDED', depth: 0 })
    expect(lauf2).toMatchObject({ status: 'SUCCEEDED', depth: 1, parent_run_id: lauf1!.id })
  })

  it('stoppt eine Kette bei Tiefe 3', async () => {
    const kette = [
      { fields: ['title'], set: { latestStartAt: ausdruck('today + 3d') } },
      { fields: ['latestStartAt'], set: { estimatedDurationMinutes: wert(45) } },
      { fields: ['estimatedDurationMinutes'], set: { descriptionMd: wert('automatisch') } },
      { fields: ['descriptionMd'], set: { latestEndAt: ausdruck('today + 1w') } },
    ]
    const rules: Array<{ id: string }> = []
    for (const [index, glied] of kette.entries()) {
      rules.push(
        await regel({
          name: `Glied ${index + 1}`,
          reactToAutomation: true,
          triggerConfig: { type: 'FIELD_CHANGED', fields: glied.fields },
          actions: [{ config: { type: 'UPDATE_FIELDS', target: 'TRIGGER', fields: glied.set } }],
        }),
      )
    }
    const task = await aufgabe({ title: 'Alt' })
    await luca.client.patch(`/tasks/${task.id}`, { title: 'Neu' })
    await abarbeiten()

    expect((await laeufe(rules[0]!.id))[0]).toMatchObject({ status: 'SUCCEEDED', depth: 0 })
    expect((await laeufe(rules[1]!.id))[0]).toMatchObject({ status: 'SUCCEEDED', depth: 1 })
    expect((await laeufe(rules[2]!.id))[0]).toMatchObject({ status: 'SUCCEEDED', depth: 2 })
    expect((await laeufe(rules[3]!.id))[0]).toMatchObject({
      status: 'BLOCKED',
      stop_reason: 'DEPTH',
    })
    expect((await aufgabeHolen(task.id)).latestEndAt).toBeNull()
  })

  // Zwei Regeln, die einander auslösen: die zweite Runde der ersten ist ein Kreis.
  it('bricht den Kreis zweier Regeln ab', async () => {
    const hin = await regel({
      name: 'Hin',
      reactToAutomation: true,
      triggerConfig: { type: 'FIELD_CHANGED', fields: ['descriptionMd'] },
      actions: [
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: { estimatedDurationMinutes: wert(45) },
          },
        },
      ],
    })
    await regel({
      name: 'Her',
      reactToAutomation: true,
      triggerConfig: { type: 'FIELD_CHANGED', fields: ['estimatedDurationMinutes'] },
      actions: [
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: { descriptionMd: wert('von Her') },
          },
        },
      ],
    })
    const task = await aufgabe({ title: 'Kreis', descriptionMd: 'alt' })
    await luca.client.patch(`/tasks/${task.id}`, { descriptionMd: 'neu' })
    await abarbeiten()

    const hinLaeufe = await laeufe(hin.id)
    expect(hinLaeufe.map((r) => r.status)).toEqual(['SUCCEEDED', 'BLOCKED'])
    expect(hinLaeufe[1]).toMatchObject({ stop_reason: 'REENTRY' })
  })

  /*
   * Vier Regeln an derselben Unteraufgabe, jede kommentiert die
   * Elternaufgabe: drei Berührungen sind erlaubt, die vierte stoppt — die
   * Zähler gehören der Kaskade, nicht der Regel.
   */
  it('stoppt die vierte Berührung derselben Elternaufgabe', async () => {
    const rules: Array<{ id: string }> = []
    for (let i = 1; i <= 4; i += 1) {
      rules.push(
        await regel({
          name: `Regel ${i}`,
          triggerConfig: { type: 'TASK_COMPLETED' },
          actions: [
            { config: { type: 'ADD_COMMENT', target: 'PARENT_TASK', bodyMd: `Nummer ${i}` } },
          ],
        }),
      )
    }
    const parent = await aufgabe({ title: 'Elternteil' })
    const sub = await aufgabe({ title: 'Kind', parentTaskId: parent.id })
    await luca.client.post(`/tasks/${sub.id}/complete`, {})
    await abarbeiten()

    const status = await Promise.all(rules.map(async (r) => (await laeufe(r.id))[0]))
    expect(status.map((r) => r!.status)).toEqual(['SUCCEEDED', 'SUCCEEDED', 'SUCCEEDED', 'BLOCKED'])
    expect(status[3]).toMatchObject({ stop_reason: 'OBJECT_TOUCHES' })
    const comments = await luca.client.get(`/tasks/${parent.id}/comments`)
    expect(comments.body).toHaveLength(3)
  })
})
