import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AutomationDispatcher } from '../src/automation/automation-dispatcher.service'
import { BriefingService } from '../src/notifications/briefing.service'
import { ReminderScanner } from '../src/notifications/reminder-scanner.service'
import { createFirstUser, createShipment, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'
import { alleStroemeSchliessen, sitzungVon, strom } from './sse'

/**
 * Stufe 5: Benachrichtigungszentrum, Erinnerungen, Morgen-Briefing.
 *
 * Die Uhr wird übergeben, nicht gestellt: Sucher und Briefing nehmen „jetzt"
 * als Parameter. Die Tests spielen im November 2026 und über die
 * Zeitumstellung am 25. Oktober 2026.
 */
let harness: ApiHarness
let dispatcher: AutomationDispatcher
let scanner: ReminderScanner
let briefing: BriefingService
let luca: TestUser

beforeAll(async () => {
  harness = await startApiHarness()
  dispatcher = harness.app.get(AutomationDispatcher)
  scanner = harness.app.get(ReminderScanner)
  briefing = harness.app.get(BriefingService)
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

const at = (iso: string) => new Date(iso)

async function anlegen(user: TestUser, path: string, body: Record<string, unknown>) {
  const response = await user.client.post(path, body)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body as { id: string } & Record<string, unknown>
}

async function zentrum(user: TestUser) {
  const response = await user.client.get('/notifications')
  expect(response.status).toBe(200)
  return response.body.items as Array<{
    id: string
    kind: string
    title: string
    body: string | null
    link: { entityType: string; entityId: string } | null
    briefing: Record<string, unknown> | null
    readAt: string | null
  }>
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

async function termin(user: TestUser, body: Record<string, unknown>) {
  return anlegen(user, '/events', { title: 'Zahnarzt', ...body })
}

const WOECHENTLICH = {
  rule: { freq: 'WEEKLY', interval: 1, byDay: [], byMonthDay: [], byMonth: [] },
  end: { kind: 'COUNT', count: 4 },
}

// ── Zentrum ──────────────────────────────────────────────────────────────────

describe('Benachrichtigungszentrum', () => {
  it('zeigt jeder Person nur ihre eigenen — gelesen markieren wirkt nur dort', async () => {
    const partner = await inviteUser(harness, luca)
    await termin(luca, {
      startsAt: '2026-11-02T13:00:00.000Z',
      endsAt: '2026-11-02T14:00:00.000Z',
      reminderOffsets: [15],
    })
    await scanner.scan(at('2026-11-02T12:45:30.000Z'))

    const [eigene] = await zentrum(luca)
    expect(eigene).toMatchObject({ kind: 'REMINDER', title: 'Zahnarzt', readAt: null })
    expect(await zentrum(partner)).toEqual([])
    expect((await partner.client.post(`/notifications/${eigene!.id}/read`)).status).toBe(404)
    expect((await partner.client.get(`/notifications/${eigene!.id}`)).status).toBe(404)
    expect((await luca.client.get(`/notifications/${eigene!.id}`)).body).toMatchObject({
      id: eigene!.id,
      title: 'Zahnarzt',
    })

    expect((await luca.client.get('/notifications/unread-count')).body).toEqual({ unread: 1 })
    const gelesen = await luca.client.post(`/notifications/${eigene!.id}/read`)
    expect(gelesen.status).toBe(200)
    expect(gelesen.body.readAt).toBeTruthy()
    expect((await luca.client.get('/notifications/unread-count')).body).toEqual({ unread: 0 })
  })

  it('markiert alle auf einmal als gelesen und filtert Ungelesene', async () => {
    for (const minute of ['13:00', '14:00', '15:00']) {
      await termin(luca, {
        title: `Termin ${minute}`,
        startsAt: `2026-11-02T${minute}:00.000Z`,
        // Alle noch nicht vorbei, wenn der Sucher nachsieht.
        endsAt: '2026-11-02T20:00:00.000Z',
        reminderOffsets: [0],
      })
    }
    await scanner.scan(at('2026-11-02T15:00:30.000Z'))
    expect((await luca.client.get('/notifications?unread=true')).body.items).toHaveLength(3)

    const alle = await luca.client.post('/notifications/read-all')
    expect(alle.body).toEqual({ marked: 3 })
    expect((await luca.client.get('/notifications?unread=true')).body.items).toEqual([])
    expect(await zentrum(luca)).toHaveLength(3)
  })

  it('meldet eine neue Benachrichtigung live — nur der Empfängerin', async () => {
    const partner = await inviteUser(harness, luca)
    const eigenerStrom = await strom(harness, luca)
    const fremderStrom = await strom(harness, partner)
    await sitzungVon(eigenerStrom)
    await sitzungVon(fremderStrom)

    await termin(luca, {
      startsAt: '2026-11-02T13:00:00.000Z',
      endsAt: '2026-11-02T14:00:00.000Z',
      reminderOffsets: [30],
    })
    await scanner.scan(at('2026-11-02T12:30:10.000Z'))

    const event = await eigenerStrom.waitFor(
      (e) =>
        e.event === 'change' && (e.data as { entity_type: string }).entity_type === 'NOTIFICATION',
    )
    expect(event.data).toMatchObject({ entity_type: 'NOTIFICATION', op: 'created' })
    expect(
      fremderStrom.events.some(
        (e) => (e.data as { entity_type?: string } | null)?.entity_type === 'NOTIFICATION',
      ),
    ).toBe(false)
  })
})

// ── Regel-Hinweis ────────────────────────────────────────────────────────────

describe('Regel-Hinweis', () => {
  it('landet im Zentrum des Regelinhabers, mit Verweis auf das Objekt', async () => {
    await anlegen(luca, '/automation/rules', {
      name: 'Nachfassen',
      scope: 'GLOBAL',
      entityType: 'TASK',
      triggerConfig: { type: 'TASK_COMPLETED' },
      conditionTree: null,
      actions: [{ config: { type: 'NOTIFY', message: 'Kunde anrufen' } }],
    })
    const task = await anlegen(luca, '/tasks', { title: 'Offerte' })
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    await abarbeiten()

    const [hinweis] = await zentrum(luca)
    expect(hinweis).toMatchObject({
      kind: 'RULE_NOTICE',
      title: 'Regel »Nachfassen«',
      body: 'Kunde anrufen',
      link: { entityType: 'TASK', entityId: task.id },
    })
  })

  it('bleibt in seinem Mandanten', async () => {
    // Die eingeladene Person hat ihren eigenen Mandanten: Lucas Regel sieht
    // ihre Aufgaben nicht, und ihr Zentrum sieht Lucas Hinweise nicht.
    const partner = await inviteUser(harness, luca)
    await anlegen(luca, '/automation/rules', {
      name: 'Garten erledigt',
      scope: 'GLOBAL',
      entityType: 'TASK',
      triggerConfig: { type: 'TASK_COMPLETED' },
      conditionTree: null,
      actions: [{ config: { type: 'NOTIFY', message: 'Gut gemacht' } }],
    })
    const fremd = await anlegen(partner, '/tasks', { title: 'Hecke' })
    await partner.client.post(`/tasks/${fremd.id}/complete`, {})
    await abarbeiten()

    expect(await zentrum(partner)).toEqual([])
    expect(await zentrum(luca)).toEqual([])

    const eigen = await anlegen(luca, '/tasks', { title: 'Rasen' })
    await luca.client.post(`/tasks/${eigen.id}/complete`, {})
    await abarbeiten()

    expect((await zentrum(luca)).map((n) => n.link?.entityId)).toEqual([eigen.id])
    expect(await zentrum(partner)).toEqual([])
  })

  it('entsteht nicht, wenn die Regel scheitert', async () => {
    await anlegen(luca, '/automation/rules', {
      name: 'Scheitert',
      scope: 'GLOBAL',
      entityType: 'TASK',
      triggerConfig: { type: 'TASK_COMPLETED' },
      conditionTree: null,
      actions: [
        { config: { type: 'NOTIFY', message: 'Das sieht niemand' } },
        // Ein Datum vor dem frühesten Beginn: die Fachprüfung lehnt ab.
        {
          config: {
            type: 'UPDATE_FIELDS',
            target: 'TRIGGER',
            fields: { latestEndAt: { kind: 'EXPRESSION', expression: 'today - 30d' } },
          },
        },
      ],
    })
    const task = await anlegen(luca, '/tasks', {
      title: 'Offerte',
      earliestStartAt: new Date().toISOString(),
    })
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    await abarbeiten()

    const [run] = await harness.dataSource.query<Array<{ status: string }>>(
      `SELECT status FROM automation_runs WHERE rule_name = 'Scheitert'`,
    )
    expect(run?.status).toBe('FAILED')
    expect(await zentrum(luca)).toEqual([])
  })
})

// ── Einstellungen ────────────────────────────────────────────────────────────

describe('Einstellungen', () => {
  it('haben das Briefing standardmässig aus und lassen sich ändern', async () => {
    const vorher = await luca.client.get('/settings')
    expect(vorher.status).toBe(200)
    expect(vorher.body).toMatchObject({ briefingEnabled: false, briefingHour: 7 })

    const nachher = await luca.client.patch('/settings', { briefingEnabled: true, briefingHour: 6 })
    expect(nachher.status, JSON.stringify(nachher.body)).toBe(200)
    expect(nachher.body).toMatchObject({ briefingEnabled: true, briefingHour: 6 })
    expect((await luca.client.patch('/settings', { briefingHour: 24 })).status).toBe(400)
  })
})

// ── Erinnerungen an Terminen ─────────────────────────────────────────────────

describe('Erinnerungen an Terminen', () => {
  it('erinnert genau einmal zur fälligen Zeit — nicht vorher, nicht doppelt', async () => {
    const event = await termin(luca, {
      startsAt: '2026-11-02T13:00:00.000Z',
      endsAt: '2026-11-02T14:00:00.000Z',
      reminderOffsets: [60, 15],
    })
    expect(event.reminderOffsets).toEqual([15, 60])

    await scanner.scan(at('2026-11-02T11:59:00.000Z'))
    expect(await zentrum(luca)).toEqual([])

    for (const minute of ['12:00:20', '12:01:20', '12:45:20', '12:46:20']) {
      await scanner.scan(at(`2026-11-02T${minute}.000Z`))
    }
    const alle = await zentrum(luca)
    expect(alle).toHaveLength(2)
    expect(alle[0]).toMatchObject({
      title: 'Zahnarzt',
      body: 'heute um 14:00',
      link: { entityType: 'EVENT', entityId: event.id },
    })
  })

  it('holt nach einem Ausfall nach — aber nicht mehr, wenn der Termin vorbei ist', async () => {
    await termin(luca, {
      title: 'Noch nicht vorbei',
      startsAt: '2026-11-02T13:00:00.000Z',
      endsAt: '2026-11-02T15:00:00.000Z',
      reminderOffsets: [60],
    })
    await termin(luca, {
      title: 'Schon vorbei',
      startsAt: '2026-11-02T10:00:00.000Z',
      endsAt: '2026-11-02T11:00:00.000Z',
      reminderOffsets: [60],
    })
    await scanner.scan(at('2026-11-02T14:00:00.000Z'))
    expect((await zentrum(luca)).map((n) => n.title)).toEqual(['Noch nicht vorbei'])
  })

  it('rechnet „2 Tage vorher" auf der Wanduhr — über die Zeitumstellung', async () => {
    // Montag, 26. Oktober 2026, 14:00 Winterzeit; zwei Tage vorher ist Samstag 14:00 Sommerzeit.
    await termin(luca, {
      startsAt: '2026-10-26T13:00:00.000Z',
      endsAt: '2026-10-26T14:00:00.000Z',
      reminderOffsets: [2880],
    })
    await scanner.scan(at('2026-10-24T11:59:30.000Z'))
    expect(await zentrum(luca)).toEqual([])
    await scanner.scan(at('2026-10-24T12:00:30.000Z'))
    expect(await zentrum(luca)).toHaveLength(1)
  })

  it('erinnert bei einem ganztägigen Termin am Vortag um 9:00', async () => {
    await termin(luca, {
      title: 'Ferien',
      isAllDay: true,
      startDate: '2026-11-05',
      endDate: '2026-11-06',
      reminderOffsets: [1440],
    })
    await scanner.scan(at('2026-11-04T07:59:00.000Z'))
    expect(await zentrum(luca)).toEqual([])
    await scanner.scan(at('2026-11-04T08:00:30.000Z'))
    expect(await zentrum(luca)).toMatchObject([{ title: 'Ferien', body: 'morgen (ganztägig)' }])
  })

  it('ersetzt die Vorlaufzeiten beim Ändern und erinnert abgesagte Termine nicht', async () => {
    const event = await termin(luca, {
      startsAt: '2026-11-02T13:00:00.000Z',
      endsAt: '2026-11-02T14:00:00.000Z',
      reminderOffsets: [15],
    })
    const geaendert = await luca.client.patch(`/events/${event.id}`, { reminderOffsets: [30] })
    expect(geaendert.body.reminderOffsets).toEqual([30])

    await luca.client.post(`/events/${event.id}/status`, { status: 'NOT_COMPLETED' })
    await scanner.scan(at('2026-11-02T12:45:30.000Z'))
    expect(await zentrum(luca)).toEqual([])
  })

  it('erinnert die zuständige Person und niemanden aus einem anderen Mandanten', async () => {
    const partner = await inviteUser(harness, luca)
    await termin(luca, {
      title: 'Elternabend',
      assigneeUserId: luca.userId,
      startsAt: '2026-11-02T18:00:00.000Z',
      endsAt: '2026-11-02T19:00:00.000Z',
      reminderOffsets: [60],
    })
    await termin(partner, {
      title: 'Probe',
      startsAt: '2026-11-02T18:00:00.000Z',
      endsAt: '2026-11-02T19:00:00.000Z',
      reminderOffsets: [60],
    })
    await scanner.scan(at('2026-11-02T17:00:30.000Z'))
    expect((await zentrum(luca)).map((n) => n.title)).toEqual(['Elternabend'])
    expect((await zentrum(partner)).map((n) => n.title)).toEqual(['Probe'])
  })

  it('erinnert die Mitglieder, wenn die zuständige Person nicht zum Mandanten gehört', async () => {
    const partner = await inviteUser(harness, luca)
    const event = await termin(luca, {
      title: 'Elternabend',
      startsAt: '2026-11-02T18:00:00.000Z',
      endsAt: '2026-11-02T19:00:00.000Z',
      reminderOffsets: [60],
    })
    // Eine Zuständigkeit über die Mandantengrenze hinweg, wie sie ein Altbestand
    // hinterlassen kann — direkt gesetzt, damit nur der Sucher geprüft wird.
    await harness.dataSource.query(`UPDATE events SET assignee_user_id = $2 WHERE id = $1`, [
      event.id,
      partner.userId,
    ])

    await scanner.scan(at('2026-11-02T17:00:30.000Z'))
    expect(await zentrum(partner)).toEqual([])
    expect((await zentrum(luca)).map((n) => n.title)).toEqual(['Elternabend'])
  })
})

// ── Serien ───────────────────────────────────────────────────────────────────

describe('Erinnerungen an Serien', () => {
  async function serie() {
    const first = await termin(luca, {
      title: 'Training',
      startsAt: '2026-11-02T17:00:00.000Z',
      endsAt: '2026-11-02T18:30:00.000Z',
      reminderOffsets: [60],
      recurrence: WOECHENTLICH,
    })
    return first as unknown as { id: string; seriesId: string; reminderOffsets: number[] }
  }

  it('erinnert an jede gerechnete Instanz', async () => {
    const first = await serie()
    expect(first.reminderOffsets).toEqual([60])

    await scanner.scan(at('2026-11-02T16:00:30.000Z'))
    await scanner.scan(at('2026-11-09T16:00:30.000Z'))
    const alle = await zentrum(luca)
    expect(alle).toHaveLength(2)
    expect(alle.map((n) => n.link?.entityId)).toEqual([
      `${first.seriesId}@2026-11-09T17:00:00.000Z`,
      `${first.seriesId}@2026-11-02T17:00:00.000Z`,
    ])
  })

  it('erinnert eine abweichende Instanz nicht ein zweites Mal', async () => {
    const first = await serie()
    const key = `${first.seriesId}@2026-11-09T17:00:00.000Z`
    await scanner.scan(at('2026-11-09T16:00:30.000Z'))
    // Danach weicht die Instanz ab — sie bekommt eine eigene Zeile samt Erinnerungen.
    const abweichend = await luca.client.patch(`/events/${encodeURIComponent(key)}?scope=this`, {
      title: 'Training mit Gast',
    })
    expect(abweichend.status, JSON.stringify(abweichend.body)).toBe(200)
    expect(abweichend.body.reminderOffsets).toEqual([60])

    await scanner.scan(at('2026-11-09T16:01:30.000Z'))
    expect(await zentrum(luca)).toHaveLength(1)
  })

  it('gibt einer einzelnen Instanz eigene Vorlaufzeiten, ohne die Serie zu ändern', async () => {
    const first = await serie()
    const key = `${first.seriesId}@2026-11-16T17:00:00.000Z`
    await luca.client.patch(`/events/${encodeURIComponent(key)}?scope=this`, {
      reminderOffsets: [15],
    })
    await scanner.scan(at('2026-11-16T16:00:30.000Z'))
    expect(await zentrum(luca)).toEqual([])
    await scanner.scan(at('2026-11-16T16:45:30.000Z'))
    expect(await zentrum(luca)).toHaveLength(1)

    const naechste = await luca.client.get(
      `/events/${encodeURIComponent(`${first.seriesId}@2026-11-23T17:00:00.000Z`)}`,
    )
    expect(naechste.body.reminderOffsets).toEqual([60])
  })

  it('übernimmt die Erinnerungen, wenn die Serie ab einer Instanz neu gefasst wird', async () => {
    const first = await serie()
    const key = `${first.seriesId}@2026-11-16T17:00:00.000Z`
    const geteilt = await luca.client.patch(
      `/events/${encodeURIComponent(key)}?scope=this_and_future`,
      { title: 'Training neu' },
    )
    expect(geteilt.status, JSON.stringify(geteilt.body)).toBe(200)
    expect(geteilt.body.reminderOffsets).toEqual([60])
  })
})

// ── Erinnerungen an Aufgaben ─────────────────────────────────────────────────

describe('Erinnerungen an Aufgaben', () => {
  it('erinnert vor der Deadline um 9:00 — und nicht mehr, wenn die Aufgabe erledigt ist', async () => {
    const offen = await anlegen(luca, '/tasks', {
      title: 'Steuererklärung',
      latestEndAt: '2026-11-05T12:00:00.000Z',
      reminderOffsetMinutes: 1440,
    })
    const erledigt = await anlegen(luca, '/tasks', {
      title: 'Schon erledigt',
      latestEndAt: '2026-11-05T12:00:00.000Z',
      reminderOffsetMinutes: 1440,
    })
    await luca.client.post(`/tasks/${erledigt.id}/complete`, {})

    // 4. November 09:00 Ortszeit = 08:00Z.
    await scanner.scan(at('2026-11-04T07:59:00.000Z'))
    expect(await zentrum(luca)).toEqual([])
    await scanner.scan(at('2026-11-04T08:00:30.000Z'))
    expect(await zentrum(luca)).toMatchObject([
      {
        title: 'Steuererklärung',
        body: 'Deadline morgen',
        link: { entityType: 'TASK', entityId: offen.id },
      },
    ])
  })
})

// ── Morgen-Briefing ──────────────────────────────────────────────────────────

describe('Morgen-Briefing', () => {
  it('entsteht nur, wenn es eingeschaltet ist — einmal am Tag, ab der gewählten Stunde', async () => {
    await termin(luca, {
      title: 'Rapport',
      startsAt: '2026-11-02T08:00:00.000Z',
      endsAt: '2026-11-02T09:00:00.000Z',
    })
    await anlegen(luca, '/tasks', { title: 'Offerte', latestEndAt: '2026-11-02T12:00:00.000Z' })

    // 07:00 Ortszeit = 06:00Z, aber ausgeschaltet.
    await briefing.scan(at('2026-11-02T06:00:30.000Z'))
    expect(await zentrum(luca)).toEqual([])

    await luca.client.patch('/settings', { briefingEnabled: true, briefingHour: 7 })
    await briefing.scan(at('2026-11-02T05:59:00.000Z'))
    expect(await zentrum(luca)).toEqual([])
    await briefing.scan(at('2026-11-02T06:00:30.000Z'))
    await briefing.scan(at('2026-11-02T06:01:30.000Z'))

    const [eintrag] = await zentrum(luca)
    expect(await zentrum(luca)).toHaveLength(1)
    expect(eintrag).toMatchObject({
      kind: 'BRIEFING',
      title: 'Dein Tag: Montag, 2. November',
    })
    expect(eintrag!.body).toContain('1 Termin, der erste um 09:00')
    expect(eintrag!.body).toContain('1 Aufgabe fällig')
    expect(eintrag!.briefing).toMatchObject({ date: '2026-11-02', eventCount: 1, dueCount: 1 })
  })

  it('kommt am Vormittag nach, aber nicht mehr am Abend', async () => {
    await luca.client.patch('/settings', { briefingEnabled: true, briefingHour: 7 })
    // 12:30 Ortszeit — innerhalb von sechs Stunden: kommt nach.
    await briefing.scan(at('2026-11-02T11:30:00.000Z'))
    expect(await zentrum(luca)).toHaveLength(1)
    // Am nächsten Tag um 20:00 Ortszeit: zu spät für ein Briefing.
    await briefing.scan(at('2026-11-03T19:00:00.000Z'))
    expect(await zentrum(luca)).toHaveLength(1)
  })
})

describe('Verweise der Benachrichtigungen', () => {
  it('«Sendung überfällig» verweist auf die Sendung', async () => {
    const paket = await createShipment(luca, {
      direction: 'IN',
      title: 'Monitor',
      expectedOn: '2026-11-27',
    })
    await scanner.scan(at('2026-11-30T08:00:30.000Z'))
    await scanner.scan(at('2026-11-30T08:05:30.000Z'))

    const items = await zentrum(luca)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      kind: 'REMINDER',
      title: 'Sendung überfällig: Monitor',
      link: { entityType: 'SHIPMENT', entityId: paket.shipment.id },
    })
    const einzeln = await luca.client.get(`/notifications/${items[0]!.id}`)
    expect(einzeln.body.link).toEqual({ entityType: 'SHIPMENT', entityId: paket.shipment.id })
  })

  it('die Datenbank nimmt nur bekannte Verweis-Typen an', async () => {
    await expect(
      harness.dataSource.query(
        `INSERT INTO notifications (workspace_id, user_id, kind, title, link_entity_type, link_entity_id, dedupe_key)
         VALUES ($1, $2, 'REMINDER', 'x', 'SHOP', gen_random_uuid()::text, 'test')`,
        [luca.workspaceId, luca.userId],
      ),
    ).rejects.toThrow(/ck_notifications_link_type/)
  })
})
