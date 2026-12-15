import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFirstUser, inviteUser, statusesOf, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Regeln über die API: anlegen, ändern, löschen, Vorschau.
 *
 * Der Schwerpunkt liegt auf dem **Speichern**: alles, was sich dort prüfen
 * lässt, muss dort auffliegen — mit deutscher Meldung und Feldbezug. Eine
 * Regel, die sich speichern lässt und erst beim Auslösen scheitert, bemerkt
 * niemand.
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

// ── Bausteine ────────────────────────────────────────────────────────────────

const blatt = (field = 'title', operator = 'contains', value: unknown = 'Coiffeur') => ({
  kind: 'LEAF',
  field,
  operator,
  value,
})

const gruppe = (children: unknown[], combinator: 'AND' | 'OR' = 'AND', negate = false) => ({
  kind: 'GROUP',
  combinator,
  negate,
  children,
})

/** Ein Baum mit `tiefe` Ebenen: Gruppe in Gruppe … bis zum Blatt. */
function baumDerTiefe(tiefe: number): unknown {
  let knoten: unknown = blatt()
  for (let i = 1; i < tiefe; i += 1) knoten = gruppe([knoten])
  return knoten
}

const terminVorschlag = { config: { type: 'CREATE_EVENT', templateId: null, fields: {} } }

function regel(over: Record<string, unknown> = {}) {
  return {
    name: 'Nach dem Coiffeur',
    scope: 'GLOBAL',
    entityType: 'TASK',
    triggerConfig: { type: 'TASK_COMPLETED' },
    conditionTree: blatt(),
    actions: [terminVorschlag],
    ...over,
  }
}

async function anlegen(user: TestUser, body: Record<string, unknown>) {
  const response = await user.client.post('/automation/rules', body)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

// ── Isolation ────────────────────────────────────────────────────────────────

describe('Testaufbau', () => {
  // Der Harness bricht schon beim Start ab, wenn er an der falschen Datenbank
  // hängt. Hier steht es noch einmal ausdrücklich, weil genau dieser Fehler
  // einmal die Entwicklungsdaten gelöscht hat.
  it('läuft gegen die Container-Datenbank, nicht gegen die Entwicklungsdatenbank', async () => {
    const [row] = await harness.dataSource.query<Array<{ db: string; port: number }>>(
      'SELECT current_database() AS db, inet_server_port() AS port',
    )
    expect(row).toEqual({ db: 'planner_test', port: 5432 })
    expect(process.env.DATABASE_URL).not.toContain(':5433/')
  })
})

// ── Anlegen ──────────────────────────────────────────────────────────────────

describe('Anlegen', () => {
  it('legt eine globale Regel an und beschreibt sie in einem Satz', async () => {
    const created = await anlegen(luca, regel())

    expect(created).toMatchObject({
      scope: 'GLOBAL',
      targetEntityId: null,
      entityType: 'TASK',
      name: 'Nach dem Coiffeur',
      enabled: true,
      reactToAutomation: false,
      consecutiveFailures: 0,
      runCount24h: 0,
      summary: 'Wenn: Aufgabe wird erledigt und die Bedingung zutrifft — dann: Termin vorschlagen',
    })
    expect(created.actions).toHaveLength(1)
    expect(created.actions[0]).toMatchObject({ position: 0, config: terminVorschlag.config })
  })

  it('schreibt Anlegen, Ändern und Löschen in den Verlauf', async () => {
    const created = await anlegen(luca, regel())
    await luca.client.patch(`/automation/rules/${created.id}`, { name: 'Umbenannt' })
    await luca.client.delete(`/automation/rules/${created.id}`)

    const rows = await harness.dataSource.query<Array<{ action: string }>>(
      `SELECT action FROM activity_log WHERE entity_type = 'AUTOMATION_RULE' AND entity_id = $1
        ORDER BY created_at`,
      [created.id],
    )
    expect(rows.map((row) => row.action)).toEqual(['created', 'updated', 'deleted'])
  })

  // Die Grenze steht in der Konfiguration: vier Ebenen.
  it('weist einen fünfstufigen Baum mit deutscher Meldung ab', async () => {
    expect(
      (await luca.client.post('/automation/rules', regel({ conditionTree: baumDerTiefe(4) })))
        .status,
    ).toBe(201)

    const response = await luca.client.post(
      '/automation/rules',
      regel({ conditionTree: baumDerTiefe(5) }),
    )
    expect(response.status).toBe(400)
    expect(response.body.message).toBe('Der Bedingungsbaum darf höchstens 4 Ebenen tief sein.')
    expect(response.body.errors[0]).toMatchObject({ path: 'conditionTree', code: 'TOO_DEEP' })
  })

  it('weist den 33. Knoten ab', async () => {
    // Eine Gruppe mit 31 Blättern = 32 Knoten: genau an der Grenze.
    const zweiUndDreissig = gruppe(Array.from({ length: 31 }, () => blatt()))
    expect(
      (await luca.client.post('/automation/rules', regel({ conditionTree: zweiUndDreissig })))
        .status,
    ).toBe(201)

    // Über zwei Gruppen verteilt, damit nicht schon die Längengrenze einer
    // einzelnen Gruppe greift, sondern die Zählung über den ganzen Baum.
    const dreiUndDreissig = gruppe([
      gruppe(Array.from({ length: 15 }, () => blatt())),
      gruppe(Array.from({ length: 15 }, () => blatt())),
    ])
    // 1 + (1 + 15) + (1 + 15) = 33
    const response = await luca.client.post(
      '/automation/rules',
      regel({ conditionTree: dreiUndDreissig }),
    )
    expect(response.status).toBe(400)
    expect(response.body.errors[0]).toMatchObject({ path: 'conditionTree', code: 'TOO_MANY_NODES' })
    expect(response.body.message).toContain('32 Knoten')
  })

  // Projekte gibt es nicht mehr — der alte Geltungsbereich kommt als 400 mit
  // Feldbezug zurück, nicht als 500 aus dem CHECK.
  it('kennt keinen Geltungsbereich „Projekt" mehr', async () => {
    const response = await luca.client.post('/automation/rules', regel({ scope: 'PROJECT' }))
    expect(response.status).toBe(400)
    expect(response.body.errors[0]).toMatchObject({ path: 'scope' })

    const vorschau = await luca.client.post('/automation/rules/preview', {
      entityType: 'TASK',
      scope: 'PROJECT',
      conditionTree: null,
    })
    expect(vorschau.status).toBe(400)
    expect((await luca.client.get('/automation/rules')).body).toEqual([])
  })

  // Als 400 mit Feldbezug aus dem Vertrag — nicht als 500 aus dem CHECK.
  it('verlangt bei einer Verkettung ein Objekt, bevor die Datenbank es merkt', async () => {
    const response = await luca.client.post('/automation/rules', regel({ scope: 'OBJECT' }))
    expect(response.status).toBe(400)
    expect(response.body.errors[0]).toMatchObject({ path: 'targetEntityId' })
  })

  it('weist ein unbekanntes Feld im Baum ab', async () => {
    const response = await luca.client.post(
      '/automation/rules',
      regel({ conditionTree: blatt('farbe', 'eq', 'rot') }),
    )
    expect(response.status).toBe(400)
    expect(response.body.errors[0]).toMatchObject({ path: 'conditionTree', code: 'UNKNOWN_FIELD' })
  })

  it('weist einen Termin-Vorschlag unter einem zeitgesteuerten Auslöser ab', async () => {
    const response = await luca.client.post(
      '/automation/rules',
      regel({ triggerConfig: { type: 'BEFORE_DEADLINE', days: 2, atLocalTime: '08:00' } }),
    )
    expect(response.status).toBe(400)
    expect(response.body.errors[0]).toMatchObject({
      path: 'actions.0.config',
      code: 'INTERACTIVE_WITH_TIME_TRIGGER',
    })
  })

  it('weist einen ungültigen Wert in einer Aktion mit Feldbezug ab', async () => {
    const response = await luca.client.post(
      '/automation/rules',
      regel({
        actions: [
          {
            config: {
              type: 'UPDATE_FIELDS',
              target: 'TRIGGER',
              fields: { estimatedDurationMinutes: { kind: 'LITERAL', value: -5 } },
            },
          },
        ],
      }),
    )
    expect(response.status).toBe(400)
    expect(response.body.errors[0]).toMatchObject({
      path: 'actions.0.config.fields.estimatedDurationMinutes',
      code: 'INVALID_VALUE',
    })
  })

  it('meldet mehrere Fehler auf einmal', async () => {
    const response = await luca.client.post(
      '/automation/rules',
      regel({
        conditionTree: blatt('farbe', 'eq', 'rot'),
        triggerConfig: { type: 'EVENT_ENDED', graceMinutes: 0 },
      }),
    )
    expect(response.status).toBe(400)
    const codes = (response.body.errors as Array<{ code: string }>).map((e) => e.code)
    expect(codes).toEqual(
      expect.arrayContaining([
        'UNKNOWN_FIELD',
        'TRIGGER_NOT_FOR_ENTITY',
        'INTERACTIVE_WITH_TIME_TRIGGER',
      ]),
    )
  })

  it('verlangt für eine neue Aufgabe einen Titel — aus Vorlage oder Aktion', async () => {
    const ohne = await luca.client.post(
      '/automation/rules',
      regel({
        actions: [
          {
            config: {
              type: 'CREATE_TASK',
              templateId: null,
              asSubtaskOfTrigger: false,
              fields: {},
            },
          },
        ],
      }),
    )
    expect(ohne.status).toBe(400)
    expect(ohne.body.errors[0]).toMatchObject({
      path: 'actions.0.config.fields.title',
      code: 'TITLE_MISSING',
    })

    const vorlage = await luca.client.post('/templates', {
      name: 'Nachfassen',
      entityType: 'TASK',
      payload: { title: 'Nachfassen' },
    })
    await anlegen(
      luca,
      regel({
        actions: [
          {
            config: {
              type: 'CREATE_TASK',
              templateId: vorlage.body.id,
              asSubtaskOfTrigger: false,
              fields: { latestEndAt: { kind: 'EXPRESSION', expression: 'today + 1w' } },
            },
          },
        ],
      }),
    )
  })

  it('passt die Vorlage zur Aktion — eine Termin-Vorlage legt keine Aufgabe an', async () => {
    const termin = await luca.client.post('/templates', {
      name: 'Coiffeur',
      entityType: 'EVENT',
      payload: { title: 'Coiffeur' },
    })
    const response = await luca.client.post(
      '/automation/rules',
      regel({
        actions: [
          {
            config: {
              type: 'CREATE_TASK',
              templateId: termin.body.id,
              asSubtaskOfTrigger: false,
              fields: {},
            },
          },
        ],
      }),
    )
    expect(response.status).toBe(400)
    expect(response.body.errors[0]).toMatchObject({ code: 'TEMPLATE_MISMATCH' })
  })
})

// ── Status kommen aus dem Status-Set des Mandanten ───────────────────────────

describe('Status in Regeln', () => {
  const setzeStatus = (statusId: string) => ({
    config: {
      type: 'UPDATE_FIELDS',
      target: 'TRIGGER',
      fields: { statusId: { kind: 'LITERAL', value: statusId } },
    },
  })

  it('nimmt in einer globalen Regel einen Status aus dem Set des Mandanten an', async () => {
    const status = await statusesOf(luca)
    await anlegen(
      luca,
      regel({
        triggerConfig: { type: 'ENTITY_CREATED' },
        actions: [setzeStatus(status.ACTIVE!.id)],
      }),
    )
  })

  it('weist einen Status aus einem fremden Mandanten ab', async () => {
    const partner = await inviteUser(harness, luca)
    const fremd = await statusesOf(partner)
    const response = await luca.client.post(
      '/automation/rules',
      regel({
        triggerConfig: { type: 'ENTITY_CREATED' },
        actions: [setzeStatus(fremd.ACTIVE!.id)],
      }),
    )
    expect(response.status).toBe(400)
    expect(response.body.errors[0]).toMatchObject({
      path: 'actions.0.config.fields.statusId',
      code: 'UNKNOWN_STATUS',
    })
  })

  it('weist einen Status-Auslöser mit unbekanntem Status ab', async () => {
    const response = await luca.client.post(
      '/automation/rules',
      regel({
        triggerConfig: {
          type: 'STATUS_CHANGED',
          match: 'STATUS',
          from: null,
          to: ['00000000-0000-4000-8000-000000000000'],
        },
      }),
    )
    expect(response.status).toBe(400)
    expect(response.body.errors[0]).toMatchObject({ path: 'triggerConfig', code: 'UNKNOWN_STATUS' })
  })
})

// ── Geltungsbereich ──────────────────────────────────────────────────────────

describe('Geltungsbereich', () => {
  it('hängt eine Verkettung an eine Aufgabe', async () => {
    const task = await luca.client.post('/tasks', { title: 'Coiffeur-Termin abmachen' })

    const created = await anlegen(
      luca,
      regel({ scope: 'OBJECT', targetEntityId: task.body.id, conditionTree: null }),
    )
    expect(created).toMatchObject({
      scope: 'OBJECT',
      targetEntityId: task.body.id,
      targetEntityTitle: 'Coiffeur-Termin abmachen',
    })

    const amObjekt = await luca.client.get(`/automation/rules?targetEntityId=${task.body.id}`)
    expect((amObjekt.body as Array<{ id: string }>).map((r) => r.id)).toEqual([created.id])
  })

  it('hängt keine Verkettung an ein nur gerechnetes Serienvorkommen', async () => {
    const response = await luca.client.post(
      '/automation/rules',
      regel({
        scope: 'OBJECT',
        entityType: 'EVENT',
        triggerConfig: { type: 'ENTITY_CREATED' },
        conditionTree: null,
        targetEntityId: '00000000-0000-4000-8000-000000000000@2026-11-04T13:00:00.000Z',
      }),
    )
    expect(response.status).toBe(400)
    expect(response.body.errors[0]).toMatchObject({ code: 'VIRTUAL_INSTANCE' })
  })

  it('meldet fremde Objekte mit 404', async () => {
    const partner = await inviteUser(harness, luca)
    const fremdeAufgabe = await partner.client.post('/tasks', { title: 'Privat' })
    const fremderTermin = await partner.client.post('/events', {
      title: 'Privat',
      startsAt: '2026-11-04T13:00:00.000Z',
      endsAt: '2026-11-04T14:00:00.000Z',
    })
    expect(fremderTermin.status, JSON.stringify(fremderTermin.body)).toBe(201)

    expect(
      (
        await luca.client.post(
          '/automation/rules',
          regel({ scope: 'OBJECT', targetEntityId: fremdeAufgabe.body.id }),
        )
      ).status,
    ).toBe(404)
    expect(
      (
        await luca.client.post(
          '/automation/rules',
          regel({
            scope: 'OBJECT',
            entityType: 'EVENT',
            triggerConfig: { type: 'ENTITY_CREATED' },
            conditionTree: null,
            targetEntityId: fremderTermin.body.id,
          }),
        )
      ).status,
    ).toBe(404)
    expect(
      (
        await luca.client.post('/automation/rules/preview', {
          entityType: 'TASK',
          scope: 'OBJECT',
          targetEntityId: fremdeAufgabe.body.id,
          conditionTree: null,
        })
      ).status,
    ).toBe(404)
  })

  it('zeigt fremde Regeln weder in der Liste noch einzeln', async () => {
    const partner = await inviteUser(harness, luca)
    const fremd = await anlegen(partner, regel({ name: 'Geheim' }))

    expect((await luca.client.get('/automation/rules')).body).toEqual([])
    expect((await luca.client.get(`/automation/rules/${fremd.id}`)).status).toBe(404)
    expect(
      (await luca.client.patch(`/automation/rules/${fremd.id}`, { name: 'Meins' })).status,
    ).toBe(404)
    expect((await luca.client.post(`/automation/rules/${fremd.id}/preview`, {})).status).toBe(404)
    expect((await luca.client.delete(`/automation/rules/${fremd.id}`)).status).toBe(404)
  })

  // Lesen darf, wer im Mandanten ist — schreiben nur, wer nicht bloss zuschaut.
  it('lässt eine Betrachterin Regeln lesen, aber nicht anlegen, ändern oder löschen', async () => {
    const created = await anlegen(luca, regel())
    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE workspace_id = $1 AND user_id = $2`,
      [luca.workspaceId, luca.userId],
    )

    const liste = await luca.client.get('/automation/rules')
    expect(liste.status).toBe(200)
    expect((liste.body as Array<{ id: string }>).map((r) => r.id)).toEqual([created.id])

    expect((await luca.client.post('/automation/rules', regel({ name: 'Neu' }))).status).toBe(403)
    expect(
      (await luca.client.patch(`/automation/rules/${created.id}`, { name: 'Umbenannt' })).status,
    ).toBe(403)
    expect((await luca.client.delete(`/automation/rules/${created.id}`)).status).toBe(403)

    const danach = await luca.client.get(`/automation/rules/${created.id}`)
    expect(danach.status).toBe(200)
    expect(danach.body.name).toBe('Nach dem Coiffeur')
  })
})

// ── Ändern ───────────────────────────────────────────────────────────────────

describe('Ändern', () => {
  const kommentar = (text: string) => ({
    config: { type: 'ADD_COMMENT', target: 'TRIGGER', bodyMd: text },
  })

  // Die Aktionen werden per Id gepatcht: Umsortieren, Ergänzen und Entfernen
  // lassen die übrigen Zeilen dieselben.
  it('lässt vorhandene Aktions-Ids beim Umsortieren, Ergänzen und Entfernen unverändert', async () => {
    const created = await anlegen(
      luca,
      regel({ actions: [kommentar('eins'), kommentar('zwei'), kommentar('drei')] }),
    )
    const [eins, zwei, drei] = created.actions as Array<{ id: string }>

    const response = await luca.client.patch(`/automation/rules/${created.id}`, {
      actions: [
        { id: drei!.id, config: kommentar('drei').config },
        { config: kommentar('neu').config },
        { id: eins!.id, config: kommentar('eins, geändert').config },
      ],
    })
    expect(response.status, JSON.stringify(response.body)).toBe(200)

    const actions = response.body.actions as Array<{
      id: string
      position: number
      config: { bodyMd: string }
    }>
    expect(actions.map((a) => a.config.bodyMd)).toEqual(['drei', 'neu', 'eins, geändert'])
    expect(actions[0]!.id).toBe(drei!.id)
    expect(actions[2]!.id).toBe(eins!.id)
    expect(actions[1]!.id).not.toBe(zwei!.id)
    expect(actions.map((a) => a.position)).toEqual([0, 1, 2])

    const rows = await harness.dataSource.query<Array<{ id: string }>>(
      'SELECT id FROM automation_actions WHERE rule_id = $1',
      [created.id],
    )
    expect(rows.map((r) => r.id)).not.toContain(zwei!.id)
  })

  it('weist eine Aktions-Id einer anderen Regel ab', async () => {
    const eine = await anlegen(luca, regel())
    const andere = await anlegen(luca, regel({ name: 'Andere' }))
    const response = await luca.client.patch(`/automation/rules/${eine.id}`, {
      actions: [{ id: andere.actions[0].id, config: terminVorschlag.config }],
    })
    expect(response.status).toBe(400)
    expect(response.body.errors[0]).toMatchObject({ path: 'actions.0.id', code: 'UNKNOWN_ACTION' })
  })

  // Geprüft wird der Endzustand: der neue Auslöser verträgt sich nicht mit
  // der bestehenden Aktion.
  it('prüft beim Ändern die ganze Regel, nicht nur die Änderung', async () => {
    const created = await anlegen(luca, regel())
    const response = await luca.client.patch(`/automation/rules/${created.id}`, {
      triggerConfig: { type: 'BEFORE_DEADLINE', days: 1, atLocalTime: '08:00' },
    })
    expect(response.status).toBe(400)
    expect(response.body.errors[0]).toMatchObject({ code: 'INTERACTIVE_WITH_TIME_TRIGGER' })
  })

  it('hebt die Bedingung mit null auf und lässt sie ohne Angabe stehen', async () => {
    const created = await anlegen(luca, regel())
    const unveraendert = await luca.client.patch(`/automation/rules/${created.id}`, { name: 'x' })
    expect(unveraendert.body.conditionTree).toEqual(blatt())

    const ohne = await luca.client.patch(`/automation/rules/${created.id}`, { conditionTree: null })
    expect(ohne.body.conditionTree).toBeNull()
    expect(ohne.body.summary).toBe('Wenn: Aufgabe wird erledigt — dann: Termin vorschlagen')
  })

  // Entscheidung D: nach fünf Fehlschlägen schaltet sich eine Regel ab;
  // wer sie wieder einschaltet, beginnt bei null.
  it('setzt beim Wiedereinschalten die Fehlerserie zurück', async () => {
    const created = await anlegen(luca, regel())
    await harness.dataSource.query(
      `UPDATE automation_rules SET enabled = false, consecutive_failures = 5, last_error = 'kaputt'
        WHERE id = $1`,
      [created.id],
    )
    const response = await luca.client.patch(`/automation/rules/${created.id}`, { enabled: true })
    expect(response.body).toMatchObject({ enabled: true, consecutiveFailures: 0, lastError: null })
  })
})

// ── Vorlagen und Regeln ──────────────────────────────────────────────────────

describe('Vorlagen in Regeln', () => {
  it('zählt die Regeln einer Vorlage und schützt sie vor dem Löschen', async () => {
    const vorlage = await luca.client.post('/templates', {
      name: 'Coiffeur',
      entityType: 'EVENT',
      payload: { title: 'Coiffeur', durationMinutes: 60 },
    })
    const created = await anlegen(
      luca,
      regel({
        name: 'Coiffeur nachbuchen',
        actions: [{ config: { type: 'CREATE_EVENT', templateId: vorlage.body.id, fields: {} } }],
      }),
    )

    const gezaehlt = await luca.client.get(`/templates/${vorlage.body.id}`)
    expect(gezaehlt.body.usedByRuleCount).toBe(1)

    const blockiert = await luca.client.delete(`/templates/${vorlage.body.id}`)
    expect(blockiert.status).toBe(409)
    expect(blockiert.body.message).toContain('„Coiffeur nachbuchen“')

    await luca.client.delete(`/automation/rules/${created.id}`)
    expect((await luca.client.get(`/templates/${vorlage.body.id}`)).body.usedByRuleCount).toBe(0)
    expect((await luca.client.delete(`/templates/${vorlage.body.id}`)).status).toBe(204)
  })

  it('kennt keine gelöschte Vorlage', async () => {
    const vorlage = await luca.client.post('/templates', {
      name: 'Weg',
      entityType: 'EVENT',
      payload: {},
    })
    await luca.client.delete(`/templates/${vorlage.body.id}`)
    const response = await luca.client.post(
      '/automation/rules',
      regel({
        actions: [{ config: { type: 'CREATE_EVENT', templateId: vorlage.body.id, fields: {} } }],
      }),
    )
    expect(response.status).toBe(400)
    expect(response.body.errors[0]).toMatchObject({
      path: 'actions.0.config.templateId',
      code: 'UNKNOWN_TEMPLATE',
    })
  })
})

// ── Vorschau ─────────────────────────────────────────────────────────────────

describe('Vorschau', () => {
  async function aufgaben(...titel: string[]) {
    for (const title of titel) await luca.client.post('/tasks', { title })
  }

  it('zählt, worauf die Bedingung heute zutrifft', async () => {
    await aufgaben('Coiffeur anrufen', 'Coiffeur bezahlen', 'Steuern')
    const response = await luca.client.post('/automation/rules/preview', {
      entityType: 'TASK',
      scope: 'GLOBAL',
      conditionTree: blatt(),
    })
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(response.body).toMatchObject({
      matchCount: 2,
      scannedCount: 3,
      truncated: false,
      scopeNote: null,
      problems: [],
    })
    expect((response.body.samples as Array<{ title: string }>).map((s) => s.title).sort()).toEqual([
      'Coiffeur anrufen',
      'Coiffeur bezahlen',
    ])
  })

  it('ändert die Zahl beim Umschalten von UND auf ODER', async () => {
    await aufgaben('Coiffeur anrufen', 'Coiffeur bezahlen', 'Steuern bezahlen')
    const baum = (combinator: 'AND' | 'OR') =>
      gruppe(
        [blatt('title', 'contains', 'Coiffeur'), blatt('title', 'contains', 'bezahlen')],
        combinator,
      )

    const und = await luca.client.post('/automation/rules/preview', {
      entityType: 'TASK',
      scope: 'GLOBAL',
      conditionTree: baum('AND'),
    })
    const oder = await luca.client.post('/automation/rules/preview', {
      entityType: 'TASK',
      scope: 'GLOBAL',
      conditionTree: baum('OR'),
    })
    expect(und.body.matchCount).toBe(1)
    expect(oder.body.matchCount).toBe(3)
  })

  it('wertet eine verneinte Gruppe aus', async () => {
    await aufgaben('Coiffeur anrufen', 'Steuern')
    const response = await luca.client.post('/automation/rules/preview', {
      entityType: 'TASK',
      scope: 'GLOBAL',
      conditionTree: gruppe([blatt()], 'AND', true),
    })
    expect(response.body.matchCount).toBe(1)
    expect(response.body.samples[0].title).toBe('Steuern')
  })

  it('beschränkt sich auf den Geltungsbereich', async () => {
    const eine = await luca.client.post('/tasks', { title: 'Coiffeur am Objekt' })
    await aufgaben('Coiffeur allgemein')

    const amObjekt = await luca.client.post('/automation/rules/preview', {
      entityType: 'TASK',
      scope: 'OBJECT',
      targetEntityId: eine.body.id,
      conditionTree: null,
    })
    expect(amObjekt.status, JSON.stringify(amObjekt.body)).toBe(200)
    expect(amObjekt.body).toMatchObject({ matchCount: 1, scannedCount: 1 })
    // Die Muster tragen nur noch Id und Titel.
    expect(amObjekt.body.samples).toEqual([{ id: eine.body.id, title: 'Coiffeur am Objekt' }])
  })

  // Die Vorschau läuft beim Tippen — ein halber Baum ist dort normal und
  // kein Fehler der Anfrage.
  it('meldet einen ungültigen Baum als Problem, nicht als 400', async () => {
    const response = await luca.client.post('/automation/rules/preview', {
      entityType: 'TASK',
      scope: 'GLOBAL',
      conditionTree: baumDerTiefe(5),
    })
    expect(response.status).toBe(200)
    expect(response.body.matchCount).toBe(0)
    expect(response.body.problems[0]).toMatchObject({ code: 'TOO_DEEP' })
  })

  it('erklärt die Zahl bei einem zeitgesteuerten Auslöser', async () => {
    const response = await luca.client.post('/automation/rules/preview', {
      entityType: 'TASK',
      triggerType: 'BEFORE_DEADLINE',
      scope: 'GLOBAL',
      conditionTree: null,
    })
    expect(response.body.scopeNote).toContain('nicht, wann')
  })

  it('zeigt dieselbe Zahl für die gespeicherte Regel', async () => {
    await aufgaben('Coiffeur anrufen', 'Steuern')
    const created = await anlegen(luca, regel())
    const response = await luca.client.post(`/automation/rules/${created.id}/preview`, {})
    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ matchCount: 1, scannedCount: 2 })
  })

  it('sieht keine Objekte aus fremden Arbeitsbereichen', async () => {
    const partner = await inviteUser(harness, luca)
    await partner.client.post('/tasks', { title: 'Coiffeur beim Partner' })
    const response = await luca.client.post('/automation/rules/preview', {
      entityType: 'TASK',
      scope: 'GLOBAL',
      conditionTree: blatt(),
    })
    expect(response.body).toMatchObject({ matchCount: 0, scannedCount: 0 })
  })
})
