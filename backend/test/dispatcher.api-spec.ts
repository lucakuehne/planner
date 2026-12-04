import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AutomationDispatcher } from '../src/automation/automation-dispatcher.service'
import { AutomationSweeper } from '../src/automation/automation-sweeper.service'
import { createFirstUser, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Der Dispatcher, ohne Warteschlange: die Tests rufen ihn direkt auf.
 *
 * In diesem Paket führen Aktionen noch nichts aus — sie zählen nur. Geprüft
 * werden die Tore, die Läufe im Protokoll und die Kaskadengrenzen.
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

const kommentar = { config: { type: 'ADD_COMMENT', target: 'TRIGGER', bodyMd: 'Notiz' } }
const hinweis = { config: { type: 'NOTIFY', message: 'Erledigt' } }

async function regel(user: TestUser, over: Record<string, unknown> = {}): Promise<{ id: string }> {
  const response = await user.client.post('/automation/rules', {
    name: 'Regel',
    scope: 'GLOBAL',
    entityType: 'TASK',
    triggerConfig: { type: 'FIELD_CHANGED', fields: ['title'] },
    conditionTree: null,
    actions: [hinweis],
    ...over,
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

async function aufgabe(user: TestUser, title = 'Aufgabe'): Promise<string> {
  const response = await user.client.post('/tasks', { title })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body.id
}

/** Ändert den Titel — eine Outbox-Zeile mit FIELD_CHANGED — und liefert ihre Id. */
async function titelAendern(user: TestUser, taskId: string, title: string): Promise<string> {
  const response = await user.client.patch(`/tasks/${taskId}`, { title })
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return letzteZeile(taskId)
}

async function letzteZeile(entityId: string): Promise<string> {
  const [row] = await harness.dataSource.query<Array<{ id: string }>>(
    `SELECT id FROM automation_outbox WHERE entity_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
    [entityId],
  )
  return row!.id
}

async function laeufe(ruleId?: string) {
  return harness.dataSource.query<
    Array<{
      rule_id: string
      status: string
      stop_reason: string | null
      error_message: string | null
      workspace_id: string
      actor_user_id: string | null
      run_as_user_id: string | null
    }>
  >(
    `SELECT rule_id, status, stop_reason, error_message, workspace_id, actor_user_id, run_as_user_id
       FROM automation_runs ${ruleId ? 'WHERE rule_id = $1' : ''} ORDER BY started_at, id`,
    ruleId ? [ruleId] : [],
  )
}

// ── Grundlauf ────────────────────────────────────────────────────────────────

describe('Grundlauf', () => {
  it('lässt eine passende Regel laufen und hakt die Zeile ab', async () => {
    const rule = await regel(luca)
    const task = await aufgabe(luca)
    const zeile = await titelAendern(luca, task, 'Neu')

    const outcomes = await dispatcher.processOutbox(zeile)
    expect(outcomes).toEqual([expect.objectContaining({ ruleId: rule.id, status: 'SUCCEEDED' })])

    const [run] = await laeufe(rule.id)
    expect(run).toMatchObject({
      status: 'SUCCEEDED',
      workspace_id: luca.workspaceId,
      actor_user_id: luca.userId,
      run_as_user_id: luca.userId,
    })
    const [row] = await harness.dataSource.query<Array<{ processed_at: Date | null }>>(
      'SELECT processed_at FROM automation_outbox WHERE id = $1',
      [zeile],
    )
    expect(row!.processed_at).not.toBeNull()

    // Ein zweiter Aufruf findet nichts mehr zu tun.
    expect(await dispatcher.processOutbox(zeile)).toBeNull()
    expect(await laeufe(rule.id)).toHaveLength(1)
  })

  // Nicht passende Regeln und nicht erfüllte Bedingungen hinterlassen nichts:
  // sonst stünde nach einer Woche jeder Tastendruck im Protokoll.
  it('protokolliert weder fremde Auslöser noch unerfüllte Bedingungen', async () => {
    await regel(luca, { triggerConfig: { type: 'TASK_COMPLETED' } })
    await regel(luca, {
      conditionTree: { kind: 'LEAF', field: 'title', operator: 'contains', value: 'Coiffeur' },
    })
    const task = await aufgabe(luca)
    await dispatcher.processOutbox(await titelAendern(luca, task, 'Steuern'))
    expect(await laeufe()).toEqual([])
  })

  // Geschwister sind keine Tiefe: vier Regeln auf derselben Zeile laufen alle.
  it('lässt vier unabhängige Regeln auf derselben Zeile alle laufen', async () => {
    const rules = [
      await regel(luca, { name: 'Eins' }),
      await regel(luca, { name: 'Zwei' }),
      await regel(luca, { name: 'Drei' }),
      await regel(luca, { name: 'Vier' }),
    ]
    const task = await aufgabe(luca)
    const outcomes = await dispatcher.processOutbox(await titelAendern(luca, task, 'Neu'))
    expect(outcomes!.map((o) => o.status)).toEqual([
      'SUCCEEDED',
      'SUCCEEDED',
      'SUCCEEDED',
      'SUCCEEDED',
    ])
    expect(outcomes!.map((o) => o.ruleId)).toEqual(rules.map((r) => r.id))
  })

  it('protokolliert ein verschwundenes Objekt, statt es still zu übergehen', async () => {
    const rule = await regel(luca)
    const task = await aufgabe(luca)
    const zeile = await titelAendern(luca, task, 'Neu')
    await luca.client.delete(`/tasks/${task}`)

    await dispatcher.processOutbox(zeile)
    expect(await laeufe(rule.id)).toEqual([
      expect.objectContaining({ status: 'SKIPPED', stop_reason: 'ENTITY_GONE' }),
    ])
  })
})

// ── Tore ─────────────────────────────────────────────────────────────────────

describe('Tore', () => {
  it('unterdrückt Regeländerungen, ausser die Regel will sie sehen', async () => {
    const taub = await regel(luca, { name: 'Taub' })
    const hellhoerig = await regel(luca, { name: 'Hellhörig', reactToAutomation: true })
    const task = await aufgabe(luca)
    const zeile = await titelAendern(luca, task, 'Neu')
    await harness.dataSource.query(
      `UPDATE automation_outbox SET origin = 'RULE', cascade_depth = 1 WHERE id = $1`,
      [zeile],
    )

    await dispatcher.processOutbox(zeile)
    expect(await laeufe(taub.id)).toEqual([
      expect.objectContaining({ status: 'SKIPPED', stop_reason: 'SUPPRESSED' }),
    ])
    expect(await laeufe(hellhoerig.id)).toEqual([expect.objectContaining({ status: 'SUCCEEDED' })])
  })

  it('stoppt bei Tiefe 3', async () => {
    const rule = await regel(luca, { reactToAutomation: true })
    const task = await aufgabe(luca)
    const zeile = await titelAendern(luca, task, 'Neu')
    await harness.dataSource.query(
      `UPDATE automation_outbox SET origin = 'RULE', cascade_depth = 3 WHERE id = $1`,
      [zeile],
    )
    await dispatcher.processOutbox(zeile)
    expect(await laeufe(rule.id)).toEqual([
      expect.objectContaining({ status: 'BLOCKED', stop_reason: 'DEPTH' }),
    ])
  })

  // Zwei Regeln, die einander auslösen: die zweite Runde der ersten ist ein Kreis.
  it('erkennt einen Kreis, bevor die Tiefe greift', async () => {
    const rule = await regel(luca, { reactToAutomation: true })
    const andere = await regel(luca, { name: 'Andere', reactToAutomation: true })
    const task = await aufgabe(luca)
    const zeile = await titelAendern(luca, task, 'Neu')
    await harness.dataSource.query(
      `UPDATE automation_outbox SET origin = 'RULE', cascade_depth = 2,
              cascade_rule_chain = ARRAY[$2::uuid, $3::uuid] WHERE id = $1`,
      [zeile, rule.id, andere.id],
    )
    await dispatcher.processOutbox(zeile)
    expect(await laeufe(rule.id)).toEqual([
      expect.objectContaining({ status: 'BLOCKED', stop_reason: 'REENTRY' }),
    ])
  })

  it('läuft nicht ohne Regelinhaber — und fällt nicht auf den Auslöser zurück', async () => {
    const rule = await regel(luca)
    await harness.dataSource.query(
      'UPDATE automation_rules SET owner_user_id = NULL WHERE id = $1',
      [rule.id],
    )
    const task = await aufgabe(luca)
    await dispatcher.processOutbox(await titelAendern(luca, task, 'Neu'))
    expect(await laeufe(rule.id)).toEqual([
      expect.objectContaining({ status: 'BLOCKED', stop_reason: 'NO_ACTOR' }),
    ])
  })

  /*
   * Elf Änderungen in einer Stunde: zehn Läufe, die elfte wird gedrosselt.
   * Die Blockade zählt nicht mit — sonst verstärkte sich die Drosselung
   * selbst, und die Regel käme nie wieder unter die Grenze.
   */
  it('drosselt die elfte Änderung, ohne die Blockade mitzuzählen', async () => {
    const rule = await regel(luca)
    const task = await aufgabe(luca)
    for (let i = 1; i <= 11; i += 1) {
      await dispatcher.processOutbox(await titelAendern(luca, task, `Titel ${i}`))
    }
    const runs = await laeufe(rule.id)
    expect(runs.filter((r) => r.status === 'SUCCEEDED')).toHaveLength(10)
    expect(runs.at(-1)).toMatchObject({ status: 'BLOCKED', stop_reason: 'THROTTLE' })

    // Ein Lauf „altert" aus dem Fenster: jetzt sind es neun ausgeführte —
    // die Blockade daneben darf die zwölfte nicht aufhalten.
    await harness.dataSource.query(
      `UPDATE automation_runs SET started_at = now() - interval '2 hours'
        WHERE id = (SELECT id FROM automation_runs WHERE rule_id = $1 AND status = 'SUCCEEDED'
                     ORDER BY started_at LIMIT 1)`,
      [rule.id],
    )
    await dispatcher.processOutbox(await titelAendern(luca, task, 'Titel 12'))
    expect((await laeufe(rule.id)).at(-1)).toMatchObject({ status: 'SUCCEEDED' })
  })
})

// ── Wiederanlauf ─────────────────────────────────────────────────────────────

describe('Wiederanlauf', () => {
  // Neustart nach Regel 3 von 7: die ersten drei werden nicht wiederholt.
  it('wiederholt schon gelaufene Regeln einer Zeile nicht', async () => {
    const rules: Array<{ id: string }> = []
    for (let i = 1; i <= 7; i += 1) rules.push(await regel(luca, { name: `Regel ${i}` }))
    const task = await aufgabe(luca)
    const zeile = await titelAendern(luca, task, 'Neu')

    // So hinterlässt es ein Absturz nach Regel 3: drei fertige Läufe, die
    // Zeile nicht abgehakt und wieder frei.
    for (const rule of rules.slice(0, 3)) {
      await harness.dataSource.query(
        `INSERT INTO automation_runs (workspace_id, rule_id, rule_name, cascade_id,
           outbox_id, trigger_type, entity_type, entity_id, status, finished_at)
         SELECT o.workspace_id, $2, 'Regel', o.cascade_id, o.id, 'FIELD_CHANGED',
                'TASK', o.entity_id, 'SUCCEEDED', now()
           FROM automation_outbox o WHERE o.id = $1`,
        [zeile, rule.id],
      )
    }

    const outcomes = await dispatcher.processOutbox(zeile)
    expect(outcomes!.map((o) => o.status)).toEqual([
      'ALREADY_DONE',
      'ALREADY_DONE',
      'ALREADY_DONE',
      'SUCCEEDED',
      'SUCCEEDED',
      'SUCCEEDED',
      'SUCCEEDED',
    ])
    for (const rule of rules) expect(await laeufe(rule.id)).toHaveLength(1)
  })

  it('lässt einen Wiederholungsversuch nicht an der Wanduhr scheitern', async () => {
    const rule = await regel(luca)
    const task = await aufgabe(luca)
    const zeile = await titelAendern(luca, task, 'Neu')
    await harness.dataSource.query(
      `UPDATE automation_outbox SET created_at = now() - interval '2 minutes', attempts = 1
        WHERE id = $1`,
      [zeile],
    )
    await dispatcher.processOutbox(zeile)
    expect(await laeufe(rule.id)).toEqual([expect.objectContaining({ status: 'SUCCEEDED' })])
  })

  /*
   * Die Wanduhr misst, wie lange eine Kaskade schon **arbeitet** — nicht,
   * wie lange eine Zeile in der Warteschlange lag. Eine nach einem Neustart
   * nachgeholte Zeile läuft (siehe automation-robustness); eine Kaskade, die
   * seit zwei Minuten Zeilen erzeugt, wird gestoppt.
   */
  it('stoppt eine Kaskade, die schon länger arbeitet, als die Wanduhr erlaubt', async () => {
    const rule = await regel(luca)
    const task = await aufgabe(luca)
    const zeile = await titelAendern(luca, task, 'Neu')
    await harness.dataSource.query(
      `INSERT INTO automation_cascades (cascade_id, workspace_id, started_at)
       SELECT cascade_id, workspace_id, now() - interval '2 minutes'
         FROM automation_outbox WHERE id = $1
       ON CONFLICT (cascade_id) DO UPDATE SET started_at = EXCLUDED.started_at`,
      [zeile],
    )
    await dispatcher.processOutbox(zeile)
    expect(await laeufe(rule.id)).toEqual([
      expect.objectContaining({ status: 'BLOCKED', stop_reason: 'WALLCLOCK' }),
    ])
  })

  it('schliesst hängende Läufe ab, ohne die Regel zu wiederholen', async () => {
    const rule = await regel(luca)
    const task = await aufgabe(luca)
    const zeile = await titelAendern(luca, task, 'Neu')
    await harness.dataSource.query(
      `INSERT INTO automation_runs (workspace_id, rule_id, rule_name, cascade_id,
         outbox_id, trigger_type, entity_type, entity_id, status, started_at)
       SELECT o.workspace_id, $2, 'Regel', o.cascade_id, o.id, 'FIELD_CHANGED',
              'TASK', o.entity_id, 'RUNNING', now() - interval '5 minutes'
         FROM automation_outbox o WHERE o.id = $1`,
      [zeile, rule.id],
    )
    expect(await sweeper.closeStuckRuns()).toBe(1)
    const [run] = await laeufe(rule.id)
    expect(run).toMatchObject({ status: 'FAILED' })
    expect(run!.error_message).toContain('unterbrochen')

    await dispatcher.processOutbox(zeile)
    expect(await laeufe(rule.id)).toHaveLength(1)
  })

  it('findet Zeilen, deren Anstoss verloren ging', async () => {
    const task = await aufgabe(luca)
    const zeile = await letzteZeile(task)
    expect(await sweeper.staleOutboxIds()).not.toContain(zeile)
    await harness.dataSource.query(
      `UPDATE automation_outbox SET created_at = now() - interval '1 minute' WHERE id = $1`,
      [zeile],
    )
    expect(await sweeper.staleOutboxIds()).toContain(zeile)
  })
})

// ── Aktionen: Budget und Berührungen ─────────────────────────────────────────

describe('Kaskadenbudget', () => {
  // Dasselbe Objekt höchstens dreimal je Auslösung: die vierte Berührung
  // stoppt die Regel, und keine ihrer Aktionen zählt.
  it('stoppt die vierte Berührung desselben Objekts und rollt die Regel zurück', async () => {
    const rule = await regel(luca, { actions: [kommentar, kommentar, kommentar, kommentar] })
    const task = await aufgabe(luca)
    const zeile = await titelAendern(luca, task, 'Neu')

    await dispatcher.processOutbox(zeile)
    expect(await laeufe(rule.id)).toEqual([
      expect.objectContaining({ status: 'BLOCKED', stop_reason: 'OBJECT_TOUCHES' }),
    ])
    const [cascade] = await harness.dataSource.query<Array<{ actions_used: number }>>(
      `SELECT c.actions_used FROM automation_cascades c
         JOIN automation_outbox o ON o.cascade_id = c.cascade_id WHERE o.id = $1`,
      [zeile],
    )
    expect(cascade!.actions_used).toBe(0)
  })

  // Die Zähler gehören der Kaskade, nicht der Zeile: ein zweiter Zweig
  // derselben Kaskade bekommt kein frisches Budget.
  it('teilt das Aktionsbudget über alle Zeilen einer Kaskade', async () => {
    const rule = await regel(luca, { reactToAutomation: true })
    const task = await aufgabe(luca)
    const zeile = await titelAendern(luca, task, 'Neu')
    await harness.dataSource.query(
      `INSERT INTO automation_cascades (cascade_id, workspace_id, actions_used)
       SELECT cascade_id, workspace_id, 200 FROM automation_outbox WHERE id = $1`,
      [zeile],
    )
    await dispatcher.processOutbox(zeile)
    expect(await laeufe(rule.id)).toEqual([
      expect.objectContaining({ status: 'BLOCKED', stop_reason: 'ACTIONS' }),
    ])
  })

  it('zählt Aktionen einer erfolgreichen Regel in die Kaskade', async () => {
    await regel(luca, { actions: [kommentar, hinweis] })
    const task = await aufgabe(luca)
    const zeile = await titelAendern(luca, task, 'Neu')
    await dispatcher.processOutbox(zeile)
    const [cascade] = await harness.dataSource.query<
      Array<{ actions_used: number; object_touches: Record<string, number> }>
    >(
      `SELECT c.actions_used, c.object_touches FROM automation_cascades c
         JOIN automation_outbox o ON o.cascade_id = c.cascade_id WHERE o.id = $1`,
      [zeile],
    )
    expect(cascade).toEqual({ actions_used: 2, object_touches: { [`TASK:${task}`]: 1 } })
  })
})

// ── Fehlschläge ──────────────────────────────────────────────────────────────

describe('Fehlschläge', () => {
  const anDerElternaufgabe = {
    config: { type: 'ADD_COMMENT', target: 'PARENT_TASK', bodyMd: 'x' },
  }

  it('lässt die Regel scheitern, die nächste aber laufen', async () => {
    const kaputt = await regel(luca, { name: 'Kaputt', actions: [anDerElternaufgabe] })
    const heil = await regel(luca, { name: 'Heil' })
    const task = await aufgabe(luca)

    await dispatcher.processOutbox(await titelAendern(luca, task, 'Neu'))
    const [fehlschlag] = await laeufe(kaputt.id)
    expect(fehlschlag).toMatchObject({ status: 'FAILED' })
    expect(fehlschlag!.error_message).toContain('übergeordnete Aufgabe')
    expect(await laeufe(heil.id)).toEqual([expect.objectContaining({ status: 'SUCCEEDED' })])

    const detail = await luca.client.get(`/automation/rules/${kaputt.id}`)
    expect(detail.body).toMatchObject({ consecutiveFailures: 1, enabled: true })
    expect(detail.body.lastError).toContain('übergeordnete Aufgabe')
  })

  // Entscheidung D: nach fünf Fehlschlägen in Folge sichtbar abgeschaltet.
  it('schaltet eine Regel nach fünf Fehlschlägen in Folge ab', async () => {
    const kaputt = await regel(luca, { actions: [anDerElternaufgabe] })
    const task = await aufgabe(luca)
    for (let i = 1; i <= 5; i += 1) {
      await dispatcher.processOutbox(await titelAendern(luca, task, `Titel ${i}`))
    }
    const detail = await luca.client.get(`/automation/rules/${kaputt.id}`)
    expect(detail.body).toMatchObject({ enabled: false, consecutiveFailures: 5 })

    // Abgeschaltet heisst: sie wird gar nicht mehr ausgewählt.
    await dispatcher.processOutbox(await titelAendern(luca, task, 'Titel 6'))
    expect(await laeufe(kaputt.id)).toHaveLength(5)
  })
})

// ── Mandanten ────────────────────────────────────────────────────────────────

describe('Mandanten', () => {
  /*
   * Zwei Mandanten, je eine gleichlautende Regel: eine Änderung im einen
   * Mandanten weckt nur dessen Regel. Die Regel des anderen dürfte in fremden
   * Daten nichts tun — und der Lauf steht im Mandanten des Objekts.
   */
  it('lässt nur die Regeln des eigenen Mandanten laufen', async () => {
    const partner = await inviteUser(harness, luca)
    expect(partner.workspaceId).not.toBe(luca.workspaceId)

    const vonLuca = await regel(luca, { name: 'Luca' })
    const vomPartner = await regel(partner, { name: 'Partner' })

    const beimPartner = await aufgabe(partner, 'Beim Partner')
    await dispatcher.processOutbox(await titelAendern(partner, beimPartner, 'Geändert'))
    expect(await laeufe(vonLuca.id)).toEqual([])
    expect(await laeufe(vomPartner.id)).toEqual([
      expect.objectContaining({
        status: 'SUCCEEDED',
        workspace_id: partner.workspaceId,
        actor_user_id: partner.userId,
        run_as_user_id: partner.userId,
      }),
    ])

    const beiLuca = await aufgabe(luca, 'Bei Luca')
    await dispatcher.processOutbox(await titelAendern(luca, beiLuca, 'Geändert'))
    expect(await laeufe(vonLuca.id)).toEqual([
      expect.objectContaining({ status: 'SUCCEEDED', workspace_id: luca.workspaceId }),
    ])
    expect(await laeufe(vomPartner.id)).toHaveLength(1)
  })

  // Eine fremde Aufgabe lässt sich gar nicht erst ändern — also entsteht auch
  // keine Zeile, auf die eine Regel anspringen könnte.
  it('erzeugt aus einem Zugriff auf fremde Objekte keine Auslösung', async () => {
    const partner = await inviteUser(harness, luca)
    const rule = await regel(luca)
    const task = await aufgabe(luca)
    await dispatcher.processOutbox(await letzteZeile(task))

    const fremd = await partner.client.patch(`/tasks/${task}`, { title: 'Vom Partner' })
    expect(fremd.status).toBe(404)
    const offen = await harness.dataSource.query<Array<{ id: string }>>(
      'SELECT id FROM automation_outbox WHERE processed_at IS NULL',
    )
    expect(offen).toEqual([])
    expect(await laeufe(rule.id)).toEqual([])
  })
})
