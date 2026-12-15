import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AutomationDispatcher } from '../src/automation/automation-dispatcher.service'
import { TimeTriggerFinder } from '../src/automation/time-trigger-finder.service'
import { createFirstUser, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Zeitgesteuerte Auslöser: „Datum erreicht", „vor der Deadline", „Termin
 * vorbei".
 *
 * Die Uhr wird nicht gestellt, sondern übergeben: der Sucher und der
 * Dispatcher nehmen „jetzt" als Parameter. Die Tests laufen deshalb in der
 * Zukunft (ab November 2026) — dort ist jede Regel längst scharf, und die
 * Zeitumstellungen 2026/2027 liegen vor uns.
 */
let harness: ApiHarness
let dispatcher: AutomationDispatcher
let finder: TimeTriggerFinder
let luca: TestUser

beforeAll(async () => {
  harness = await startApiHarness()
  dispatcher = harness.app.get(AutomationDispatcher)
  finder = harness.app.get(TimeTriggerFinder)
}, 180_000)

afterAll(async () => {
  await harness?.stop()
})

beforeEach(async () => {
  await harness.reset()
  luca = await createFirstUser(harness)
})

// ── Bausteine ────────────────────────────────────────────────────────────────

const MINUTE = 60_000
const HOUR = 60 * MINUTE

const at = (iso: string) => new Date(iso)
const plus = (instant: Date, ms: number) => new Date(instant.getTime() + ms)

async function anlegen(path: string, body: Record<string, unknown>) {
  const response = await luca.client.post(path, body)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body as { id: string } & Record<string, unknown>
}

async function regel(over: Record<string, unknown>): Promise<string> {
  const body = await anlegen('/automation/rules', {
    name: 'Zeitregel',
    scope: 'GLOBAL',
    entityType: 'TASK',
    conditionTree: null,
    actions: [{ config: { type: 'NOTIFY', message: 'Es ist so weit.' } }],
    ...over,
  })
  // Scharf seit Anfang 2026 — die Tests spielen danach.
  await harness.dataSource.query(`UPDATE automation_rules SET armed_at = $2 WHERE id = $1`, [
    body.id,
    '2026-01-01T00:00:00Z',
  ])
  return body.id
}

/**
 * Ein Durchlauf des minütlichen Suchers — und die Abarbeitung dessen, was er
 * findet, zum selben „jetzt". So läuft es im Betrieb, nur ohne Warteschlange.
 */
async function minute(now: Date): Promise<number> {
  const { fires } = await finder.scan(now)
  for (const fire of fires) await dispatcher.processTimed(fire, now)
  return fires.length
}

/** Jede Minute zwischen `from` und `to` (einschliesslich) ein Durchlauf. */
async function jedeMinute(from: Date, to: Date): Promise<void> {
  for (let t = from.getTime(); t <= to.getTime(); t += MINUTE) await minute(new Date(t))
}

async function laeufe(ruleId?: string) {
  return harness.dataSource.query<
    Array<{
      entity_id: string
      status: string
      stop_reason: string | null
      fire_slot: Date | null
      missed_count: number | null
    }>
  >(
    `SELECT entity_id, status, stop_reason, fire_slot, missed_count
       FROM automation_runs ${ruleId ? 'WHERE rule_id = $1' : ''}
      ORDER BY fire_slot, entity_id`,
    ruleId ? [ruleId] : [],
  )
}

async function termin(title: string, startsAt: Date, endsAt: Date) {
  return anlegen('/events', {
    title,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
  })
}

// ── Genau einmal ─────────────────────────────────────────────────────────────

describe('Vor der Deadline', () => {
  it('feuert drei Tage vorher genau einmal, auch bei sechzig Durchläufen pro Stunde', async () => {
    const ruleId = await regel({
      triggerConfig: { type: 'BEFORE_DEADLINE', days: 3, atLocalTime: '08:00' },
    })
    const task = await anlegen('/tasks', {
      title: 'Steuererklärung',
      latestEndAt: '2026-11-05T12:00:00.000Z',
    })

    // 2. November 08:00 Zürich = 07:00 UTC. Eine Stunde, jede Minute.
    const faellig = at('2026-11-02T07:00:00Z')
    await jedeMinute(plus(faellig, -30 * MINUTE), plus(faellig, 30 * MINUTE))

    const runs = await laeufe(ruleId)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ entity_id: task.id, status: 'SUCCEEDED' })
    expect(runs[0]!.fire_slot!.toISOString()).toBe('2026-11-02T07:00:00.000Z')
  })

  it('feuert vor dem Zeitpunkt nicht', async () => {
    const ruleId = await regel({
      triggerConfig: { type: 'BEFORE_DEADLINE', days: 3, atLocalTime: '08:00' },
    })
    await anlegen('/tasks', { title: 'Steuererklärung', latestEndAt: '2026-11-05T12:00:00.000Z' })
    await minute(at('2026-11-02T06:59:00Z'))
    expect(await laeufe(ruleId)).toEqual([])
  })

  it('feuert nach einer verschobenen Deadline für das neue Datum noch einmal', async () => {
    const ruleId = await regel({
      triggerConfig: { type: 'BEFORE_DEADLINE', days: 3, atLocalTime: '08:00' },
    })
    const task = await anlegen('/tasks', {
      title: 'Steuererklärung',
      latestEndAt: '2026-11-05T12:00:00.000Z',
    })
    await minute(at('2026-11-02T07:01:00Z'))

    const verschoben = await luca.client.patch(`/tasks/${task.id}`, {
      latestEndAt: '2026-11-12T12:00:00.000Z',
    })
    expect(verschoben.status, JSON.stringify(verschoben.body)).toBe(200)
    await minute(at('2026-11-09T07:01:00Z'))
    await minute(at('2026-11-09T07:02:00Z'))

    expect((await laeufe(ruleId)).map((run) => run.fire_slot!.toISOString())).toEqual([
      '2026-11-02T07:00:00.000Z',
      '2026-11-09T07:00:00.000Z',
    ])
  })

  it('verwirft einen Auftrag, dessen Deadline sich inzwischen verschoben hat', async () => {
    const ruleId = await regel({
      triggerConfig: { type: 'BEFORE_DEADLINE', days: 3, atLocalTime: '08:00' },
    })
    const task = await anlegen('/tasks', {
      title: 'Steuererklärung',
      latestEndAt: '2026-11-05T12:00:00.000Z',
    })
    const { fires } = await finder.scan(at('2026-11-02T07:01:00Z'))
    expect(fires).toHaveLength(1)

    // Zwischen Sucher und Dispatcher wird die Deadline verschoben.
    await luca.client.patch(`/tasks/${task.id}`, { latestEndAt: '2026-11-20T12:00:00.000Z' })
    expect(await dispatcher.processTimed(fires[0]!, at('2026-11-02T07:01:00Z'))).toBeNull()
    expect(await laeufe(ruleId)).toEqual([])
  })

  it('belegt den Zeitschlitz auch, wenn die Bedingung nicht zutrifft — und prüft nicht jede Minute neu', async () => {
    const ruleId = await regel({
      triggerConfig: { type: 'BEFORE_DEADLINE', days: 0, atLocalTime: '09:00' },
      conditionTree: {
        kind: 'LEAF',
        field: 'estimatedDurationMinutes',
        operator: 'eq',
        value: 120,
      },
    })
    await anlegen('/tasks', { title: 'Unwichtig', latestEndAt: '2026-11-05T12:00:00.000Z' })
    await jedeMinute(at('2026-11-05T08:00:00Z'), at('2026-11-05T08:10:00Z'))

    const runs = await laeufe(ruleId)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ status: 'SKIPPED', stop_reason: 'CONDITIONS' })
  })
})

// ── Ausfälle ─────────────────────────────────────────────────────────────────

describe('Nach einem Ausfall', () => {
  /*
   * Vier Termine enden im Abstand von 40 Minuten. Die Regel „Termin vorbei"
   * löst an jedem Ende aus. Der Sucher läuft bis kurz vor dem ersten Ende,
   * dann steht der Server.
   */
  async function vierTermine(
    beginn: Date,
    offsets: number[],
  ): Promise<{ ruleId: string; ids: string[] }> {
    const ruleId = await regel({
      entityType: 'EVENT',
      triggerConfig: { type: 'EVENT_ENDED', graceMinutes: 0 },
    })
    const ids: string[] = []
    for (const [index, offset] of offsets.entries()) {
      const end = plus(beginn, offset * MINUTE)
      const event = await termin(`Termin ${index + 1}`, plus(end, -30 * MINUTE), end)
      ids.push(event.id)
    }
    return { ruleId, ids }
  }

  it('holt nach zwei Stunden genau die verpassten Auslösungen nach — keine doppelt', async () => {
    const beginn = at('2026-11-10T08:00:00Z')
    const { ruleId, ids } = await vierTermine(beginn, [10, 50, 90, 130])
    await minute(beginn)

    // Zwei Stunden Stillstand: drei Enden (10, 50, 90 Minuten) verpasst.
    const zurueck = plus(beginn, 2 * HOUR)
    expect(await minute(zurueck)).toBe(3)
    expect(await minute(plus(zurueck, MINUTE))).toBe(0)
    expect((await laeufe(ruleId)).map((run) => run.entity_id)).toEqual(ids.slice(0, 3))

    // Der vierte endet nach der Rückkehr und läuft ganz normal.
    await jedeMinute(plus(beginn, 129 * MINUTE), plus(beginn, 131 * MINUTE))
    const runs = await laeufe(ruleId)
    expect(runs.map((run) => run.entity_id)).toEqual(ids)
    expect(runs.every((run) => run.status === 'SUCCEEDED')).toBe(true)
  })

  it('lässt nach 26 Stunden die ältesten verfallen — mit einem Eintrag, die jüngeren laufen', async () => {
    const beginn = at('2026-11-10T08:00:00Z')
    const { ruleId, ids } = await vierTermine(beginn, [10, 70, 150, 210])
    await minute(beginn)

    // 26 Stunden Stillstand: das Nachholfenster reicht bis 10:00 des Vortags.
    // Die Enden um 08:10 und 09:10 liegen davor, 10:30 und 11:30 danach.
    const zurueck = plus(beginn, 26 * HOUR)
    expect(await minute(zurueck)).toBe(2)

    const runs = await laeufe(ruleId)
    const verfallen = runs.filter((run) => run.stop_reason === 'TOO_LATE')
    expect(verfallen).toHaveLength(1)
    expect(verfallen[0]).toMatchObject({ entity_id: ids[0], status: 'SKIPPED', missed_count: 2 })
    expect(runs.filter((run) => run.status === 'SUCCEEDED').map((run) => run.entity_id)).toEqual(
      ids.slice(2),
    )

    // Und beim nächsten Durchlauf kein zweiter Sammeleintrag.
    await minute(plus(zurueck, MINUTE))
    expect((await laeufe(ruleId)).filter((run) => run.stop_reason === 'TOO_LATE')).toHaveLength(1)

    const protokoll = await luca.client.get(`/automation/runs?ruleId=${ruleId}`)
    const eintrag = (
      protokoll.body.items as Array<{ stopReason: string; missedCount: number }>
    ).find((run) => run.stopReason === 'TOO_LATE')
    expect(eintrag?.missedCount).toBe(2)
  })

  it('löst nicht rückwirkend aus, was vor dem Scharfschalten fällig war', async () => {
    const ruleId = await regel({
      entityType: 'EVENT',
      triggerConfig: { type: 'EVENT_ENDED', graceMinutes: 0 },
    })
    await harness.dataSource.query(`UPDATE automation_rules SET armed_at = $2 WHERE id = $1`, [
      ruleId,
      '2026-11-10T09:00:00Z',
    ])
    await termin('Vorher', at('2026-11-10T08:00:00Z'), at('2026-11-10T08:30:00Z'))
    await termin('Nachher', at('2026-11-10T09:00:00Z'), at('2026-11-10T09:30:00Z'))
    await minute(at('2026-11-10T10:00:00Z'))

    const runs = await laeufe(ruleId)
    expect(runs).toHaveLength(1)
    expect(runs[0]!.fire_slot!.toISOString()).toBe('2026-11-10T09:30:00.000Z')
  })
})

// ── Termin vorbei ≠ Status nachgetragen ──────────────────────────────────────

describe('Termin vorbei', () => {
  it('löst ohne nachgetragenen Status aus — „Terminstatus ändert sich" dagegen nicht', async () => {
    const vorbei = await regel({
      name: 'Termin vorbei',
      entityType: 'EVENT',
      triggerConfig: { type: 'EVENT_ENDED', graceMinutes: 15 },
    })
    const nachgetragen = await regel({
      name: 'Durchgeführt',
      entityType: 'EVENT',
      triggerConfig: { type: 'EVENT_STATUS_CHANGED', from: null, to: ['COMPLETED'] },
    })
    const event = await termin('Coiffeur', at('2026-11-12T13:00:00Z'), at('2026-11-12T14:00:00Z'))

    await minute(at('2026-11-12T14:14:00Z'))
    expect(await laeufe(vorbei)).toEqual([])
    await minute(at('2026-11-12T14:15:00Z'))

    expect(await laeufe(vorbei)).toMatchObject([{ entity_id: event.id, status: 'SUCCEEDED' }])
    expect(await laeufe(nachgetragen)).toEqual([])
  })

  it('überspringt unveränderte Serientermine — sie haben keine eigene Zeile', async () => {
    const ruleId = await regel({
      entityType: 'EVENT',
      triggerConfig: { type: 'EVENT_ENDED', graceMinutes: 0 },
    })
    const serie = await luca.client.post('/events', {
      title: 'Wochenrapport',
      startsAt: '2026-11-02T08:00:00.000Z',
      endsAt: '2026-11-02T09:00:00.000Z',
      recurrence: {
        rule: {
          freq: 'DAILY',
          interval: 1,
          byDay: [],
          byMonthDay: [],
          byMonth: [],
        },
        end: { kind: 'COUNT', count: 5 },
      },
    })
    expect(serie.status, JSON.stringify(serie.body)).toBe(201)

    await minute(at('2026-11-03T10:00:00Z'))
    expect(await laeufe(ruleId)).toEqual([])
  })
})

// ── Zeitumstellung ───────────────────────────────────────────────────────────

describe('Zeitumstellung', () => {
  /*
   * „Am Tag von ‚Frühestens beginnen', um 02:30." Im Frühling gibt es 02:30
   * nicht, im Herbst zweimal. Der Sucher läuft jede Minute durch die ganze
   * Nacht — die Regel darf weder ausfallen noch doppelt feuern.
   */
  async function nacht(
    tag: string,
    von: string,
    bis: string,
  ): Promise<Array<{ fire_slot: Date | null }>> {
    const ruleId = await regel({
      triggerConfig: {
        type: 'DATE_REACHED',
        anchorField: 'earliestStartAt',
        offsetDays: 0,
        atLocalTime: '02:30',
      },
    })
    await anlegen('/tasks', { title: 'Nachtschicht', earliestStartAt: `${tag}T12:00:00.000Z` })
    await jedeMinute(at(von), at(bis))
    return laeufe(ruleId)
  }

  it('feuert im Frühling einmal, zur nächsten gültigen Uhrzeit', async () => {
    // 28. März 2027: 02:00 → 03:00. Aus 02:30 wird 03:30 Sommerzeit = 01:30 UTC.
    const runs = await nacht('2027-03-28', '2027-03-28T00:00:00Z', '2027-03-28T02:30:00Z')
    expect(runs.map((run) => run.fire_slot!.toISOString())).toEqual(['2027-03-28T01:30:00.000Z'])
  })

  it('feuert im Herbst einmal, beim ersten 02:30', async () => {
    // 25. Oktober 2026: 03:00 → 02:00. Das erste 02:30 ist 00:30 UTC, das zweite 01:30 UTC.
    const runs = await nacht('2026-10-25', '2026-10-24T23:30:00Z', '2026-10-25T02:30:00Z')
    expect(runs.map((run) => run.fire_slot!.toISOString())).toEqual(['2026-10-25T00:30:00.000Z'])
  })
})

// ── Mandanten ────────────────────────────────────────────────────────────────

describe('Mandanten', () => {
  // Der Sucher schaut über alle Mandanten — eine Regel darf trotzdem nur
  // Objekte ihres eigenen Mandanten finden.
  it('lässt eine Zeitregel nie für Aufgaben eines anderen Mandanten feuern', async () => {
    const partner = await inviteUser(harness, luca)
    const vonLuca = await regel({
      triggerConfig: { type: 'BEFORE_DEADLINE', days: 3, atLocalTime: '08:00' },
    })
    const fremd = await partner.client.post('/tasks', {
      title: 'Beim Partner',
      latestEndAt: '2026-11-05T12:00:00.000Z',
    })
    expect(fremd.status, JSON.stringify(fremd.body)).toBe(201)

    await jedeMinute(at('2026-11-02T06:58:00Z'), at('2026-11-02T07:02:00Z'))
    expect(await laeufe(vonLuca)).toEqual([])

    const eigen = await anlegen('/tasks', {
      title: 'Bei Luca',
      latestEndAt: '2026-11-06T12:00:00.000Z',
    })
    await jedeMinute(at('2026-11-03T06:58:00Z'), at('2026-11-03T07:02:00Z'))
    const runs = await laeufe(vonLuca)
    expect(runs.map((run) => run.entity_id)).toEqual([eigen.id])
    const [row] = await harness.dataSource.query<Array<{ workspace_id: string }>>(
      'SELECT workspace_id FROM automation_runs WHERE rule_id = $1',
      [vonLuca],
    )
    expect(row?.workspace_id).toBe(luca.workspaceId)
  })
})
