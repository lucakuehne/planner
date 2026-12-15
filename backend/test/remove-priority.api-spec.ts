import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { RemovePriority1788630000000 } from '../src/database/migrations/1788630000000-RemovePriority'
import { DropPriority1788680000000 } from '../src/database/migrations/1788680000000-DropPriority'
import { createFirstUser, statusesOf, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Die Migration «Priorität weg» (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * R1a; 5.5, 8, 11) im Testcontainer: zurück (`down`), Altbestand mit
 * Priorität anlegen, wieder vorwärts — und prüfen, was mit den Daten
 * geschieht. Am Ende steht die Datenbank wieder im migrierten Zustand.
 *
 * Seit dem Aufräumen (A1, `1788680000000-DropPriority`) gibt es die Spalte
 * nicht mehr, die Sicherungen bleiben: `back()` nimmt zuerst A1 zurück,
 * `again()` führt am Ende beides wieder vorwärts.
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

const migration = new RemovePriority1788630000000()
const dropPriority = new DropPriority1788680000000()
const PRIORITY_RULE_NOTICE = RemovePriority1788630000000.RULE_NOTICE

/** Vor R1a: zuerst A1 zurück, dann «Priorität weg». */
async function back(runner: Parameters<typeof migration.down>[0]) {
  await dropPriority.down(runner)
  await migration.down(runner)
}

/** Wieder im migrierten Zustand: «Priorität weg», dann A1. */
async function again(runner: Parameters<typeof migration.up>[0]) {
  await migration.up(runner)
  await dropPriority.up(runner)
}

/** Vorwärts und die Zahlen des Laufs. */
async function forward(runner: Parameters<typeof migration.up>[0]) {
  await migration.up(runner)
  return migration.report!
}

async function withRunner<T>(
  work: (runner: ReturnType<ApiHarness['dataSource']['createQueryRunner']>) => Promise<T>,
): Promise<T> {
  const runner = harness.dataSource.createQueryRunner()
  await runner.connect()
  await runner.startTransaction()
  try {
    const result = await work(runner)
    await runner.commitTransaction()
    return result
  } catch (error) {
    await runner.rollbackTransaction()
    throw error
  } finally {
    await runner.release()
  }
}

async function task(title: string, body: Record<string, unknown> = {}) {
  const response = await luca.client.post('/tasks', { title, ...body })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body as { id: string; seriesId: string | null }
}

async function rule(body: Record<string, unknown>): Promise<string> {
  const response = await luca.client.post('/automation/rules', {
    name: 'Regel',
    scope: 'GLOBAL',
    entityType: 'TASK',
    conditionTree: null,
    triggerConfig: { type: 'TASK_COMPLETED' },
    ...body,
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body.id as string
}

const literal = (value: unknown) => ({ kind: 'LITERAL', value })

/** Setzt eine Aktion von Hand auf einen Stand mit Priorität (so lag sie vor R1a in der Datenbank). */
async function actionFields(ruleId: string, position: number, fields: Record<string, unknown>) {
  await harness.dataSource.query(
    `UPDATE automation_actions SET config = jsonb_set(config, '{fields}', $3::jsonb)
      WHERE rule_id = $1 AND position = $2`,
    [ruleId, position, JSON.stringify(fields)],
  )
}

async function ruleRow(id: string) {
  const [row] = await harness.dataSource.query<
    Array<{ enabled: boolean; last_error: string | null }>
  >(`SELECT enabled, last_error FROM automation_rules WHERE id = $1`, [id])
  return row!
}

async function actionsOf(id: string) {
  return harness.dataSource.query<Array<{ position: number; config: { fields?: object } }>>(
    `SELECT position, config FROM automation_actions WHERE rule_id = $1 ORDER BY position`,
    [id],
  )
}

describe('Migration «Priorität weg»', () => {
  it('ordnet um, räumt Vorlagen, Prototypen und Regeln auf und sichert alles', async () => {
    await withRunner((runner) => back(runner))

    // ── Aufgaben: offene nach Priorität, dann Frist, dann Erstellung ──
    const status = await statusesOf(luca)
    const ohne = await task('Ohne')
    const niedrig = await task('Niedrig')
    const dringendSpaet = await task('Dringend spät', { latestEndAt: '2026-12-30T12:00:00Z' })
    const dringendFrueh = await task('Dringend früh', { latestEndAt: '2026-12-20T12:00:00Z' })
    const hoch = await task('Hoch')
    const erledigt = await task('Erledigt')
    const parent = await task('Eltern')
    const sub1 = await task('U1', { parentTaskId: parent.id })
    const sub2 = await task('U2', { parentTaskId: parent.id })
    const set = (id: string, priority: string) =>
      harness.dataSource.query(`UPDATE tasks SET priority = $2 WHERE id = $1`, [id, priority])
    await set(niedrig.id, 'LOW')
    await set(dringendSpaet.id, 'URGENT')
    await set(dringendFrueh.id, 'URGENT')
    await set(hoch.id, 'HIGH')
    await set(erledigt.id, 'URGENT')
    await luca.client.post(`/tasks/${erledigt.id}/complete`, {})
    await set(sub1.id, 'URGENT')
    const [subBefore] = await harness.dataSource.query<Array<{ a: string; b: string }>>(
      `SELECT (SELECT sort_order FROM tasks WHERE id = $1) AS a,
              (SELECT sort_order FROM tasks WHERE id = $2) AS b`,
      [sub1.id, sub2.id],
    )
    const [updatedBefore] = await harness.dataSource.query<Array<{ updated_at: Date }>>(
      `SELECT updated_at FROM tasks WHERE id = $1`,
      [hoch.id],
    )

    // ── Vorlage und Serienprototyp mit Priorität ──
    const template = await luca.client.post('/templates', {
      name: 'Steuern',
      entityType: 'TASK',
      payload: { title: 'Steuern', estimatedDurationMinutes: 60 },
    })
    expect(template.status, JSON.stringify(template.body)).toBe(201)
    await harness.dataSource.query(
      `UPDATE template_items SET payload = payload || '{"priority":"HIGH"}'::jsonb`,
    )
    const series = await task('Blumen giessen', {
      afterCompletion: { offset: { count: 1, unit: 'WEEK' }, dueOffsetDays: null },
    })
    await harness.dataSource.query(
      `UPDATE recurrence_series SET prototype = prototype || '{"priority":"URGENT"}'::jsonb
        WHERE id = $1`,
      [series.seriesId],
    )

    // ── Regeln, je eine pro Fall ──
    const mixed = await rule({
      actions: [
        { config: { type: 'UPDATE_FIELDS', target: 'TRIGGER', fields: { title: literal('x') } } },
      ],
    })
    await actionFields(mixed, 0, { priority: literal('HIGH'), title: literal('x') })

    const onlyPriority = await rule({
      actions: [
        { config: { type: 'NOTIFY', message: 'eins' } },
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: { estimatedDurationMinutes: literal(30) },
          },
        },
        { config: { type: 'NOTIFY', message: 'drei' } },
      ],
    })
    await actionFields(onlyPriority, 1, { priority: literal('URGENT') })

    const lonely = await rule({
      actions: [
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: { estimatedDurationMinutes: literal(30) },
          },
        },
      ],
    })
    await actionFields(lonely, 0, { priority: literal('LOW') })

    const createTask = await rule({
      actions: [
        {
          config: {
            type: 'CREATE_TASK',
            templateId: null,
            asSubtaskOfTrigger: false,
            fields: { title: literal('Folge') },
          },
        },
      ],
    })
    await actionFields(createTask, 0, { title: literal('Folge'), priority: literal('HIGH') })

    const nested = await rule({
      conditionTree: {
        kind: 'GROUP',
        combinator: 'AND',
        negate: false,
        children: [
          { kind: 'LEAF', field: 'title', operator: 'contains', value: 'a' },
          {
            kind: 'GROUP',
            combinator: 'OR',
            negate: false,
            children: [{ kind: 'LEAF', field: 'title', operator: 'contains', value: 'b' }],
          },
        ],
      },
      actions: [{ config: { type: 'NOTIFY', message: 'x' } }],
    })
    await harness.dataSource.query(
      `UPDATE automation_rules
          SET condition_tree = jsonb_set(condition_tree, '{children,1,children,0,field}', '"priority"')
        WHERE id = $1`,
      [nested],
    )

    const trigger = await rule({
      triggerConfig: { type: 'FIELD_CHANGED', fields: ['title'] },
      actions: [{ config: { type: 'NOTIFY', message: 'x' } }],
    })
    await harness.dataSource.query(
      `UPDATE automation_rules SET trigger_config = '{"type":"FIELD_CHANGED","fields":["title","priority"]}'
        WHERE id = $1`,
      [trigger],
    )
    const untouched = await rule({ actions: [{ config: { type: 'NOTIFY', message: 'x' } }] })

    // ── Vorwärts ──
    const report = await withRunner((runner) => forward(runner))
    expect(report).toMatchObject({
      templateItems: 1,
      seriesPrototypes: 1,
      actionsChanged: 4,
      actionsDeleted: 2,
      rulesWithoutActions: 1,
      rulesWithCondition: 1,
      rulesWithTrigger: 1,
    })

    // Aufgaben
    const top = await harness.dataSource.query<Array<{ title: string; sort_order: string }>>(
      `SELECT title, sort_order FROM tasks
        WHERE workspace_id = $1 AND parent_task_id IS NULL ORDER BY sort_order, id`,
      [luca.workspaceId],
    )
    expect(top.map((row) => row.title)).toEqual([
      'Dringend früh',
      'Dringend spät',
      'Hoch',
      'Niedrig',
      'Ohne',
      'Eltern',
      'Blumen giessen',
      'Erledigt',
    ])
    expect(top.map((row) => Number(row.sort_order))).toEqual([
      1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000,
    ])
    const [subAfter] = await harness.dataSource.query<Array<{ a: string; b: string }>>(
      `SELECT (SELECT sort_order FROM tasks WHERE id = $1) AS a,
              (SELECT sort_order FROM tasks WHERE id = $2) AS b`,
      [sub1.id, sub2.id],
    )
    expect(subAfter).toEqual(subBefore)
    const [updatedAfter] = await harness.dataSource.query<Array<{ updated_at: Date }>>(
      `SELECT updated_at FROM tasks WHERE id = $1`,
      [hoch.id],
    )
    expect(updatedAfter!.updated_at.getTime()).toBe(updatedBefore!.updated_at.getTime())
    void ohne
    void status

    // Sicherung der Reihenfolge
    const [backup] = await harness.dataSource.query<Array<{ priority: string }>>(
      `SELECT priority FROM _backup_task_order WHERE task_id = $1`,
      [hoch.id],
    )
    expect(backup!.priority).toBe('HIGH')

    // Vorlage und Prototyp
    const [item] = await harness.dataSource.query<Array<{ payload: Record<string, unknown> }>>(
      `SELECT payload FROM template_items`,
    )
    expect(item!.payload).toEqual({ title: 'Steuern', estimatedDurationMinutes: 60 })
    const [proto] = await harness.dataSource.query<Array<{ prototype: Record<string, unknown> }>>(
      `SELECT prototype FROM recurrence_series WHERE id = $1`,
      [series.seriesId],
    )
    expect(proto!.prototype).not.toHaveProperty('priority')
    expect(proto!.prototype.title).toBe('Blumen giessen')

    // Regeln
    expect(await ruleRow(mixed)).toEqual({ enabled: true, last_error: null })
    expect((await actionsOf(mixed))[0]!.config.fields).toEqual({ title: literal('x') })

    expect(await ruleRow(onlyPriority)).toEqual({ enabled: true, last_error: null })
    expect((await actionsOf(onlyPriority)).map((a) => a.position)).toEqual([0, 1])

    expect(await ruleRow(lonely)).toEqual({ enabled: false, last_error: PRIORITY_RULE_NOTICE })
    expect(await actionsOf(lonely)).toEqual([])

    expect(await ruleRow(createTask)).toEqual({ enabled: true, last_error: null })
    expect((await actionsOf(createTask))[0]!.config.fields).toEqual({ title: literal('Folge') })

    expect(await ruleRow(nested)).toEqual({ enabled: false, last_error: PRIORITY_RULE_NOTICE })
    expect(await ruleRow(trigger)).toEqual({ enabled: false, last_error: PRIORITY_RULE_NOTICE })
    expect(await ruleRow(untouched)).toEqual({ enabled: true, last_error: null })

    // Die Regelseite lädt weiter (ausgeschaltete Regeln mit Hinweis).
    const list = await luca.client.get('/automation/rules')
    expect(list.status).toBe(200)

    // ── Zurück und wieder vorwärts: die Sicherung stellt alles her ──
    await withRunner((runner) => migration.down(runner))
    const [restored] = await harness.dataSource.query<Array<{ priority: string }>>(
      `SELECT priority FROM tasks WHERE id = $1`,
      [hoch.id],
    )
    expect(restored!.priority).toBe('HIGH')
    expect(await ruleRow(lonely)).toEqual({ enabled: true, last_error: null })
    expect((await actionsOf(lonely))[0]!.config.fields).toEqual({ priority: literal('LOW') })
    expect((await actionsOf(onlyPriority)).map((a) => a.position)).toEqual([0, 1, 2])
    const [itemBack] = await harness.dataSource.query<Array<{ payload: Record<string, unknown> }>>(
      `SELECT payload FROM template_items`,
    )
    expect(itemBack!.payload).toHaveProperty('priority', 'HIGH')

    await withRunner((runner) => again(runner))
  })

  it('läuft auf einem leeren Mandanten ohne Fehler und lässt Unteraufgaben in Ruhe', async () => {
    await withRunner((runner) => back(runner))
    const report = await withRunner((runner) => forward(runner))
    expect(report.actionsDeleted).toBe(0)
    expect(report.rulesWithoutActions).toBe(0)
    await withRunner((runner) => dropPriority.up(runner))
  })
})

describe('Aufräumen A1: Priorität ganz weg', () => {
  const exists = async (sql: string) =>
    (await harness.dataSource.query<Array<{ n: number }>>(sql))[0]!.n > 0

  it('ohne Spalte, Sicherungen bleiben; Aufgaben gehen weiter, eine alte Priorität verfällt still', async () => {
    expect(
      await exists(
        `SELECT count(*)::int AS n FROM information_schema.columns
          WHERE table_name = 'tasks' AND column_name = 'priority'`,
      ),
    ).toBe(false)
    for (const table of ['_backup_task_order', '_backup_priority_payloads']) {
      expect(
        await exists(`SELECT count(*)::int AS n FROM pg_tables WHERE tablename = '${table}'`),
      ).toBe(true)
    }
    // Ein altes Gerät, das noch eine Priorität schickt, stört nicht.
    const created = await task('Altes Gerät', { priority: 'HIGH' })
    const patched = await luca.client.patch(`/tasks/${created.id}`, { priority: 'URGENT' })
    expect(patched.status, JSON.stringify(patched.body)).toBe(200)
    expect(patched.body).not.toHaveProperty('priority')
  })

  it('zurück und wieder vorwärts', async () => {
    const created = await task('Bleibt')
    await withRunner((runner) => dropPriority.down(runner))
    const [row] = await harness.dataSource.query<Array<{ priority: string }>>(
      `SELECT priority FROM tasks WHERE id = $1`,
      [created.id],
    )
    expect(row!.priority).toBe('NONE')
    await withRunner((runner) => dropPriority.up(runner))
    const list = await luca.client.get('/tasks')
    expect(list.status).toBe(200)
  })
})
