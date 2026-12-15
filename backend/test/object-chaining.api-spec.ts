import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AutomationDispatcher } from '../src/automation/automation-dispatcher.service'
import { createFirstUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Die Verkettung am Objekt — „Danach" im Aufgaben- und Termin-Dialog.
 *
 * Sie ist **keine zweite Mechanik**: der Abschnitt legt eine gewöhnliche
 * Regel mit dem Geltungsbereich „Objekt" an. Deshalb prüfen diese Tests vor
 * allem Gleichheit — dieselbe Liste, derselbe Editor, dieselbe Ausführung
 * wie bei einer globalen Regel — und was geschieht, wenn das Objekt geht.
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

async function anlegen(path: string, body: Record<string, unknown>) {
  const response = await luca.client.post(path, body)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body as { id: string } & Record<string, unknown>
}

/** Genau das, was der Abschnitt „Danach" an einer Aufgabe abschickt. */
function verkettungAnAufgabe(taskId: string, titel: string) {
  return anlegen('/automation/rules', {
    name: 'Wenn erledigt: Aufgabe anlegen',
    scope: 'OBJECT',
    entityType: 'TASK',
    targetEntityId: taskId,
    triggerConfig: { type: 'TASK_COMPLETED' },
    conditionTree: null,
    actions: [
      {
        config: {
          type: 'CREATE_TASK',
          templateId: null,
          asSubtaskOfTrigger: false,
          fields: { title: wert(titel) },
        },
      },
    ],
  })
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

async function regelnAm(entityId: string) {
  const response = await luca.client.get(`/automation/rules?targetEntityId=${entityId}`)
  expect(response.status).toBe(200)
  return response.body as Array<{
    id: string
    scope: string
    summary: string
    conditionTree: unknown
    targetEntityTitle: string | null
  }>
}

/** Alle nicht gelöschten Aufgaben — auch erledigte, die die Liste ausblendet. */
async function aufgabenTitel(): Promise<string[]> {
  const rows = await harness.dataSource.query<Array<{ title: string }>>(
    'SELECT title FROM tasks WHERE deleted_at IS NULL ORDER BY title',
  )
  return rows.map((row) => row.title)
}

// ── Liste und Editor ─────────────────────────────────────────────────────────

describe('Eine Verkettung ist eine Regel', () => {
  it('erscheint am Objekt und in der Regelliste, mit Objekt als Geltungsbereich', async () => {
    const task = await anlegen('/tasks', { title: 'Offerte senden' })
    const rule = await verkettungAnAufgabe(task.id, 'Nachfassen')

    const amObjekt = await regelnAm(task.id)
    expect(amObjekt.map((r) => r.id)).toEqual([rule.id])
    expect(amObjekt[0]).toMatchObject({
      scope: 'OBJECT',
      conditionTree: null,
      targetEntityTitle: 'Offerte senden',
    })

    const alle = await luca.client.get('/automation/rules')
    expect((alle.body as Array<{ id: string }>).map((r) => r.id)).toContain(rule.id)
  })

  it('lässt sich im Regel-Editor um eine Bedingung erweitern — und bleibt am Objekt', async () => {
    const task = await anlegen('/tasks', { title: 'Offerte senden', estimatedDurationMinutes: 60 })
    const rule = await verkettungAnAufgabe(task.id, 'Nachfassen')

    const erweitert = await luca.client.patch(`/automation/rules/${rule.id}`, {
      conditionTree: {
        kind: 'LEAF',
        field: 'estimatedDurationMinutes',
        operator: 'eq',
        value: 15,
      },
    })
    expect(erweitert.status, JSON.stringify(erweitert.body)).toBe(200)

    const [amObjekt] = await regelnAm(task.id)
    expect(amObjekt!.conditionTree).toMatchObject({
      kind: 'LEAF',
      field: 'estimatedDurationMinutes',
    })

    // Die Bedingung wirkt: eine Stunde statt 15 Minuten, also keine Folgeaufgabe.
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    await abarbeiten()
    expect(await aufgabenTitel()).toEqual(['Offerte senden'])
  })

  it('wirkt nur an ihrem Objekt, nicht an einer gleichnamigen Aufgabe', async () => {
    const gemeint = await anlegen('/tasks', { title: 'Offerte senden' })
    const andere = await anlegen('/tasks', { title: 'Offerte senden' })
    await verkettungAnAufgabe(gemeint.id, 'Nachfassen')

    await luca.client.post(`/tasks/${andere.id}/complete`, {})
    await abarbeiten()
    expect(await aufgabenTitel()).toEqual(['Offerte senden', 'Offerte senden'])

    await luca.client.post(`/tasks/${gemeint.id}/complete`, {})
    await abarbeiten()
    expect(await aufgabenTitel()).toEqual(['Nachfassen', 'Offerte senden', 'Offerte senden'])
  })
})

// ── Wenn das Objekt geht ─────────────────────────────────────────────────────

describe('Wenn das Objekt endgültig gelöscht wird', () => {
  it('verschwindet die Verkettung mit — ihre Läufe bleiben lesbar', async () => {
    const task = await anlegen('/tasks', { title: 'Offerte senden' })
    const rule = await verkettungAnAufgabe(task.id, 'Nachfassen')
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    await abarbeiten()

    // Im Papierkorb lebt die Regel noch: das Objekt kann zurückkommen.
    expect((await luca.client.delete(`/tasks/${task.id}`)).status).toBe(204)
    expect((await luca.client.get(`/automation/rules/${rule.id}`)).status).toBe(200)

    expect((await luca.client.delete(`/trash/tasks/${task.id}`)).status).toBe(204)
    expect((await luca.client.get(`/automation/rules/${rule.id}`)).status).toBe(404)
    expect(await regelnAm(task.id)).toEqual([])

    const runs = await luca.client.get('/automation/runs')
    expect(runs.status).toBe(200)
    const [run] = runs.body.items as Array<{
      ruleId: string | null
      ruleName: string
      status: string
    }>
    expect(run).toMatchObject({
      ruleId: null,
      ruleName: 'Wenn erledigt: Aufgabe anlegen',
      status: 'SUCCEEDED',
    })

    // Und die angelegte Folgeaufgabe bleibt eine gewöhnliche Aufgabe des Mandanten.
    expect(await aufgabenTitel()).toEqual(['Nachfassen'])
  })
})

// ── Das Leitbeispiel ─────────────────────────────────────────────────────────

describe('Coiffeur: global oder am Objekt', () => {
  /*
   * Dieselbe Absicht auf zwei Wegen: eine globale Regel mit Bedingung
   * „Titel enthält Coiffeur" und eine Verkettung an genau diesem Termin.
   * Das Ergebnis muss dasselbe sein — ein offener Vorschlag, vorbefüllt aus
   * derselben Vorlage.
   */
  async function vorlage(): Promise<string> {
    const body = await anlegen('/templates', {
      name: 'Coiffeur',
      entityType: 'EVENT',
      payload: { title: 'Coiffeur', location: 'Salon Meier', durationMinutes: 60 },
    })
    return body.id
  }

  async function termin(): Promise<string> {
    const body = await anlegen('/events', {
      title: 'Coiffeur',
      startsAt: '2026-09-01T13:00:00.000Z',
      endsAt: '2026-09-01T14:00:00.000Z',
    })
    return body.id
  }

  async function nachDemTermin(
    rule: (eventId: string, templateId: string) => Record<string, unknown>,
  ) {
    const templateId = await vorlage()
    const eventId = await termin()
    await anlegen('/automation/rules', rule(eventId, templateId))

    const done = await luca.client.post(`/events/${eventId}/status`, { status: 'COMPLETED' })
    expect(done.status, JSON.stringify(done.body)).toBe(201)
    await abarbeiten()

    const pending = await luca.client.get('/automation/pending')
    expect(pending.status).toBe(200)
    const runs = await harness.dataSource.query<Array<{ status: string }>>(
      'SELECT status FROM automation_runs',
    )
    return {
      runs: runs.map((r) => r.status),
      pending: (
        pending.body as Array<{
          status: string
          prefill: Record<string, unknown>
          sourceEntityTitle: string | null
        }>
      ).map(({ status, prefill, sourceEntityTitle }) => ({ status, prefill, sourceEntityTitle })),
    }
  }

  const aktion = (templateId: string) => [
    { config: { type: 'CREATE_EVENT', templateId, fields: {} } },
  ]
  const ausloeser = {
    type: 'EVENT_STATUS_CHANGED',
    from: null,
    to: ['COMPLETED'],
  }

  it('führt zum selben Vorschlag', async () => {
    const global = await nachDemTermin((_eventId, templateId) => ({
      name: 'Nach dem Coiffeur',
      scope: 'GLOBAL',
      entityType: 'EVENT',
      triggerConfig: ausloeser,
      conditionTree: { kind: 'LEAF', field: 'title', operator: 'contains', value: 'Coiffeur' },
      actions: aktion(templateId),
    }))

    await harness.reset()
    luca = await createFirstUser(harness)

    const amObjekt = await nachDemTermin((eventId, templateId) => ({
      name: 'Wenn durchgeführt: Termin vorschlagen',
      scope: 'OBJECT',
      entityType: 'EVENT',
      targetEntityId: eventId,
      triggerConfig: ausloeser,
      conditionTree: null,
      actions: aktion(templateId),
    }))

    expect(global.pending).toHaveLength(1)
    expect(global.runs).toEqual(['SUCCEEDED'])
    expect(amObjekt).toEqual(global)
  })
})
