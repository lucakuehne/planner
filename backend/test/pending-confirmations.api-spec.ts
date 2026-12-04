import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AutomationDispatcher } from '../src/automation/automation-dispatcher.service'
import { AutomationSweeper } from '../src/automation/automation-sweeper.service'
import { createFirstUser, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'
import { alleStroemeSchliessen, nachKurzemWarten, sitzungVon, strom, type SseEvent } from './sse'

/**
 * Das Leitbeispiel: Coiffeur-Aufgabe abhaken → Termin-Vorschlag.
 *
 * Eine Regel schlägt beim Abhaken einen Termin vor. Er öffnet sich im Tab,
 * in dem abgehakt wurde, als ganz normaler Termin-Dialog, vorbefüllt aus
 * der Vorlage. Ist niemand da, wartet er unter „Zu bestätigen". Gespeichert
 * wird über `POST /events` mit dem Vorschlag — in einer Transaktion.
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

// ── Bausteine ────────────────────────────────────────────────────────────────

async function coiffeurRegel(
  user: TestUser = luca,
): Promise<{ ruleId: string; templateId: string }> {
  const vorlage = await user.client.post('/templates', {
    name: 'Coiffeur',
    entityType: 'EVENT',
    payload: {
      title: 'Coiffeur',
      location: 'Salon Meier',
      durationMinutes: 60,
      travelBeforeMinutes: 15,
    },
  })
  expect(vorlage.status, JSON.stringify(vorlage.body)).toBe(201)
  const rule = await user.client.post('/automation/rules', {
    name: 'Termin nach dem Coiffeur',
    scope: 'GLOBAL',
    entityType: 'TASK',
    triggerConfig: { type: 'TASK_COMPLETED' },
    conditionTree: { kind: 'LEAF', field: 'title', operator: 'contains', value: 'Coiffeur' },
    actions: [{ config: { type: 'CREATE_EVENT', templateId: vorlage.body.id, fields: {} } }],
  })
  expect(rule.status, JSON.stringify(rule.body)).toBe(201)
  return { ruleId: rule.body.id, templateId: vorlage.body.id }
}

/** Hakt eine Aufgabe ab — mit der Sitzung eines Tabs, wenn es einen gibt. */
async function abhaken(user: TestUser, taskId: string, sessionId?: string): Promise<void> {
  const response = await user.client.request('POST', `/tasks/${taskId}/complete`, {
    body: {},
    headers: sessionId ? { 'X-Session-Id': sessionId } : {},
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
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

async function vorschlaege(user: TestUser) {
  const response = await user.client.get('/automation/pending')
  expect(response.status).toBe(200)
  return response.body as Array<{
    id: string
    status: string
    prefill: Record<string, unknown>
    ruleName: string
    sourceEntityTitle: string | null
  }>
}

async function zeile(id: string) {
  const [row] = await harness.dataSource.query<
    Array<{
      status: string
      offered_session_id: string | null
      completed_entity_id: string | null
      user_id: string
    }>
  >(
    'SELECT status, offered_session_id, completed_entity_id, user_id FROM pending_confirmations WHERE id = $1',
    [id],
  )
  return row!
}

const angeboten = (event: SseEvent) =>
  event.event === 'change' &&
  (event.data as { entity_type: string; op: string; session_id?: string }).entity_type ===
    'PENDING_CONFIRMATION' &&
  (event.data as { op: string }).op === 'offered' &&
  Boolean((event.data as { session_id?: string }).session_id)

// ── Der Weg ──────────────────────────────────────────────────────────────────

describe('Das Leitbeispiel', () => {
  it('schlägt beim Abhaken einen Termin vor — im Tab, in dem abgehakt wurde', async () => {
    const { ruleId } = await coiffeurRegel()
    const tab = await strom(harness, luca)
    const anderer = await strom(harness, luca)
    const sessionId = await sitzungVon(tab)
    await sitzungVon(anderer)

    const task = await luca.client.post('/tasks', { title: 'Coiffeur-Termin abmachen' })
    await abhaken(luca, task.body.id, sessionId)
    await abarbeiten()

    const angebot = await tab.waitFor(angeboten)
    const data = angebot.data as { entity_id: string; session_id: string }
    expect(data.session_id).toBe(sessionId)
    // Der andere Tab erfährt davon (Liste, Abzeichen), bekommt aber keinen Dialog.
    expect(await nachKurzemWarten(anderer, angeboten)).toEqual([])

    const row = await zeile(data.entity_id)
    expect(row).toMatchObject({
      status: 'OFFERED',
      offered_session_id: sessionId,
      user_id: luca.userId,
    })

    const [run] = await harness.dataSource.query<Array<{ status: string }>>(
      'SELECT status FROM automation_runs WHERE rule_id = $1',
      [ruleId],
    )
    // Die Aktion hat getan, was sie soll: einen Auftrag, keinen Termin.
    expect(run).toMatchObject({ status: 'SUCCEEDED' })
    const [termine] = await harness.dataSource.query<Array<{ n: string }>>(
      'SELECT count(*) AS n FROM events',
    )
    expect(Number(termine!.n)).toBe(0)
  })

  it('bringt die Werte der Vorlage mit und zeigt ihn unter „Zu bestätigen"', async () => {
    await coiffeurRegel()
    const task = await luca.client.post('/tasks', { title: 'Coiffeur-Termin abmachen' })
    await abhaken(luca, task.body.id)
    await abarbeiten()

    const [vorschlag] = await vorschlaege(luca)
    expect(vorschlag).toMatchObject({
      status: 'OPEN',
      ruleName: 'Termin nach dem Coiffeur',
      sourceEntityTitle: 'Coiffeur-Termin abmachen',
      prefill: {
        title: 'Coiffeur',
        location: 'Salon Meier',
        durationMinutes: 60,
        travelBeforeMinutes: 15,
      },
    })
    expect(vorschlag).not.toHaveProperty('projectName')
    expect(vorschlag!.prefill).not.toHaveProperty('projectId')
    expect((await luca.client.get('/automation/pending/count')).body).toEqual({ open: 1 })
  })

  // Ohne offenen Tab: nichts ausser dem Auftrag. Er wartet.
  it('bleibt offen, wenn niemand da ist', async () => {
    await coiffeurRegel()
    const task = await luca.client.post('/tasks', { title: 'Coiffeur' })
    await abhaken(luca, task.body.id)
    await abarbeiten()
    const [vorschlag] = await vorschlaege(luca)
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect((await zeile(vorschlag!.id)).status).toBe('OPEN')
  })

  /*
   * Speichern schliesst den Auftrag in derselben Transaktion ab. Der Termin
   * trägt Tiefe und Regelkette des Auftrags — sonst wäre jeder Vorschlag ein
   * Schlupfloch durch den Schleifenschutz.
   */
  it('legt den Termin an und schliesst den Vorschlag in einem Schritt ab', async () => {
    const { ruleId } = await coiffeurRegel()
    const task = await luca.client.post('/tasks', { title: 'Coiffeur' })
    await abhaken(luca, task.body.id)
    await abarbeiten()
    const [vorschlag] = await vorschlaege(luca)

    const event = await luca.client.post('/events', {
      title: 'Coiffeur',
      location: 'Salon Meier',
      startsAt: '2026-11-04T13:00:00.000Z',
      endsAt: '2026-11-04T14:00:00.000Z',
      pendingConfirmationId: vorschlag!.id,
    })
    expect(event.status, JSON.stringify(event.body)).toBe(201)

    expect(await zeile(vorschlag!.id)).toMatchObject({
      status: 'COMPLETED',
      completed_entity_id: event.body.id,
    })
    expect(await vorschlaege(luca)).toEqual([])
    expect((await luca.client.get('/automation/pending/count')).body).toEqual({ open: 0 })

    const [outbox] = await harness.dataSource.query<
      Array<{ origin: string; cascade_depth: number; cascade_rule_chain: string[] }>
    >(
      'SELECT origin, cascade_depth, cascade_rule_chain FROM automation_outbox WHERE entity_id = $1',
      [event.body.id],
    )
    expect(outbox).toEqual({ origin: 'USER', cascade_depth: 1, cascade_rule_chain: [ruleId] })

    // Ein zweites Mal geht nicht — der Vorschlag ist erledigt.
    const nochmal = await luca.client.post('/events', {
      title: 'Coiffeur',
      startsAt: '2026-11-05T13:00:00.000Z',
      endsAt: '2026-11-05T14:00:00.000Z',
      pendingConfirmationId: vorschlag!.id,
    })
    expect(nochmal.status).toBe(409)
  })

  it('stoppt eine am Termin hängende Folgeregel bei Tiefe 3', async () => {
    await coiffeurRegel()
    const folge = await luca.client.post('/automation/rules', {
      name: 'Folge am Termin',
      scope: 'GLOBAL',
      entityType: 'EVENT',
      triggerConfig: { type: 'ENTITY_CREATED' },
      conditionTree: null,
      actions: [{ config: { type: 'NOTIFY', message: 'Termin angelegt' } }],
    })
    const task = await luca.client.post('/tasks', { title: 'Coiffeur' })
    await abhaken(luca, task.body.id)
    await abarbeiten()
    const [vorschlag] = await vorschlaege(luca)
    await harness.dataSource.query(
      'UPDATE pending_confirmations SET cascade_depth = 3 WHERE id = $1',
      [vorschlag!.id],
    )

    await luca.client.post('/events', {
      title: 'Coiffeur',
      startsAt: '2026-11-04T13:00:00.000Z',
      endsAt: '2026-11-04T14:00:00.000Z',
      pendingConfirmationId: vorschlag!.id,
    })
    await abarbeiten()
    const [run] = await harness.dataSource.query<Array<{ status: string; stop_reason: string }>>(
      'SELECT status, stop_reason FROM automation_runs WHERE rule_id = $1',
      [folge.body.id],
    )
    expect(run).toEqual({ status: 'BLOCKED', stop_reason: 'DEPTH' })
  })
})

// ── Übergänge ────────────────────────────────────────────────────────────────

describe('Übergänge', () => {
  async function vorschlagAngeboten(): Promise<{ id: string; sessionId: string }> {
    await coiffeurRegel()
    const tab = await strom(harness, luca)
    const sessionId = await sitzungVon(tab)
    const task = await luca.client.post('/tasks', { title: 'Coiffeur' })
    await abhaken(luca, task.body.id, sessionId)
    await abarbeiten()
    const angebot = await tab.waitFor(angeboten)
    return { id: (angebot.data as { entity_id: string }).entity_id, sessionId }
  }

  // Abbrechen heisst „nicht jetzt", nicht „nie".
  it('gibt den Vorschlag beim Schliessen ohne Speichern wieder frei', async () => {
    const { id } = await vorschlagAngeboten()
    const response = await luca.client.post(`/automation/pending/${id}/release`)
    expect(response.status).toBe(200)
    expect(response.body.status).toBe('OPEN')
    expect(await vorschlaege(luca)).toHaveLength(1)
  })

  it('verwirft einen Vorschlag endgültig', async () => {
    const { id } = await vorschlagAngeboten()
    const response = await luca.client.post(`/automation/pending/${id}/dismiss`)
    expect(response.body.status).toBe('DISMISSED')
    expect(await vorschlaege(luca)).toEqual([])
    expect((await luca.client.post(`/automation/pending/${id}/dismiss`)).status).toBe(409)
  })

  // Zwei Tabs, kein bevorzugter: genau einer gewinnt.
  it('legt den Vorschlag genau einem von zwei Tabs vor', async () => {
    await coiffeurRegel()
    const eins = await strom(harness, luca)
    const zwei = await strom(harness, luca)
    await sitzungVon(eins)
    await sitzungVon(zwei)
    const task = await luca.client.post('/tasks', { title: 'Coiffeur' })
    await abhaken(luca, task.body.id)
    await abarbeiten()

    const [a, b] = await Promise.all([
      nachKurzemWarten(eins, angeboten, 1_000),
      nachKurzemWarten(zwei, angeboten, 1_000),
    ])
    expect(a.length + b.length).toBe(1)
  })

  it('legt einen wiederholten Versuch nicht doppelt an', async () => {
    await coiffeurRegel()
    const task = await luca.client.post('/tasks', { title: 'Coiffeur' })
    await abhaken(luca, task.body.id)
    await abarbeiten()
    await harness.dataSource.query(
      'UPDATE automation_outbox SET processed_at = NULL, claimed_at = NULL',
    )
    await abarbeiten()
    expect(await vorschlaege(luca)).toHaveLength(1)
  })

  it('setzt verwaiste Angebote zurück und lässt alte verfallen', async () => {
    const { id } = await vorschlagAngeboten()
    const sweeper = harness.app.get(AutomationSweeper)
    await harness.dataSource.query(
      `UPDATE pending_confirmations SET offered_at = now() - interval '11 minutes' WHERE id = $1`,
      [id],
    )
    await sweeper.tidyPending()
    expect((await zeile(id)).status).toBe('OPEN')

    await harness.dataSource.query(
      `UPDATE pending_confirmations SET expires_at = now() - interval '1 minute' WHERE id = $1`,
      [id],
    )
    await sweeper.tidyPending()
    expect((await zeile(id)).status).toBe('EXPIRED')
  })

  // Der Papierkorb löscht Termine endgültig; der Vorschlag bleibt erledigt.
  it('bleibt erledigt, wenn der Termin endgültig gelöscht wird', async () => {
    await coiffeurRegel()
    const task = await luca.client.post('/tasks', { title: 'Coiffeur' })
    await abhaken(luca, task.body.id)
    await abarbeiten()
    const [vorschlag] = await vorschlaege(luca)
    const event = await luca.client.post('/events', {
      title: 'Coiffeur',
      startsAt: '2026-11-04T13:00:00.000Z',
      endsAt: '2026-11-04T14:00:00.000Z',
      pendingConfirmationId: vorschlag!.id,
    })
    await luca.client.delete(`/events/${event.body.id}`)
    const purged = await luca.client.delete(`/trash/events/${event.body.id}`)
    expect(purged.status).toBe(204)

    expect(await zeile(vorschlag!.id)).toMatchObject({
      status: 'COMPLETED',
      completed_entity_id: null,
    })
  })
})

// ── Rechte ───────────────────────────────────────────────────────────────────

describe('Rechte', () => {
  it('kennt fremde Vorschläge nicht', async () => {
    await coiffeurRegel()
    const task = await luca.client.post('/tasks', { title: 'Coiffeur' })
    await abhaken(luca, task.body.id)
    await abarbeiten()
    const [vorschlag] = await vorschlaege(luca)

    const fremd = await inviteUser(harness, luca)
    expect((await fremd.client.get(`/automation/pending/${vorschlag!.id}`)).status).toBe(404)
    expect((await fremd.client.post(`/automation/pending/${vorschlag!.id}/dismiss`)).status).toBe(
      404,
    )
    const event = await fremd.client.post('/events', {
      title: 'Geklaut',
      startsAt: '2026-11-04T13:00:00.000Z',
      endsAt: '2026-11-04T14:00:00.000Z',
      pendingConfirmationId: vorschlag!.id,
    })
    expect(event.status).toBe(404)
    expect((await zeile(vorschlag!.id)).status).toBe('OPEN')
  })

  /*
   * Die eingeladene Person hat ihren eigenen Mandanten. Hakt sie dort ab,
   * greift nur ihre eigene Regel, und der Vorschlag landet nur bei ihr — die
   * Regel der einladenden Person sieht fremde Aufgaben nie.
   */
  it('stellt Vorschläge nur aus Regeln des eigenen Mandanten zu', async () => {
    const partner = await inviteUser(harness, luca)
    const vonLuca = await coiffeurRegel(luca)
    const vomPartner = await coiffeurRegel(partner)

    const task = await partner.client.post('/tasks', { title: 'Coiffeur beim Partner' })
    expect(task.status, JSON.stringify(task.body)).toBe(201)
    // Luca kann die fremde Aufgabe nicht einmal abhaken.
    expect((await luca.client.post(`/tasks/${task.body.id}/complete`, {})).status).toBe(404)
    await abhaken(partner, task.body.id)
    await abarbeiten()

    const beimPartner = await vorschlaege(partner)
    expect(beimPartner).toHaveLength(1)
    expect(beimPartner[0]).toMatchObject({
      ruleName: 'Termin nach dem Coiffeur',
      sourceEntityTitle: 'Coiffeur beim Partner',
    })
    expect(await vorschlaege(luca)).toEqual([])
    expect((await luca.client.get('/automation/pending/count')).body).toEqual({ open: 0 })

    const laeufe = await harness.dataSource.query<Array<{ rule_id: string; workspace_id: string }>>(
      'SELECT rule_id, workspace_id FROM automation_runs',
    )
    expect(laeufe).toEqual([{ rule_id: vomPartner.ruleId, workspace_id: partner.workspaceId }])
    expect(laeufe.map((lauf) => lauf.rule_id)).not.toContain(vonLuca.ruleId)
  })
})
