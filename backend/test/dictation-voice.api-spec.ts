import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { systemDictationClock } from '../src/dictation/dictation-clock'
import { setDictationVoiceTestFetch } from '../src/dictation/voice/deepgram-token-client'
import { createFirstUser, createShop, createTag, inviteUser, type TestUser } from './fixtures'
import { TestClient, startApiHarness, type ApiHarness } from './harness'

/**
 * Diktat mit Mikrofon (`docs/spec-diktat-stimme.md`): Status, Token,
 * Stichwörter, Zählung der Minuten.
 *
 * **Nie das echte Deepgram:** Ohne Schlüssel (von `vitest.api.config.mts`
 * erzwungen) ist das Mikrofon aus; mit einem erfundenen Schlüssel geht jeder
 * Aufruf an einen falschen `fetch` (`setDictationVoiceTestFetch`). Zwei
 * Anwendungen nacheinander, weil die Konfiguration beim Start gelesen wird;
 * die zweite mit 10 Minuten am Tag, damit das Kontingent schnell voll ist.
 */

const FAKE_KEY = 'dg-test-nicht-echt'

describe('ohne DEEPGRAM_API_KEY', () => {
  let harness: ApiHarness
  let luca: TestUser

  beforeAll(async () => {
    harness = await startApiHarness()
    luca = await createFirstUser(harness)
  }, 180_000)

  afterAll(async () => {
    await harness?.stop()
  })

  it('meldet enabled: false mit den Grenzen', async () => {
    const response = await luca.client.get('/capture/dictation/voice/status')
    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      enabled: false,
      maxSeconds: 300,
      dailySeconds: 3600,
      usedSecondsToday: 0,
    })
  })

  it('gibt keinen Token aus (503 DICTATION_VOICE_DISABLED)', async () => {
    const response = await luca.client.post('/capture/dictation/voice/token')
    expect(response.status).toBe(503)
    expect(response.body.code).toBe('DICTATION_VOICE_DISABLED')
    expect(response.body.message).toMatch(/nicht eingerichtet/)
  })

  it('die Tabelle ist migriert (leer)', async () => {
    const rows = await harness.dataSource.query(
      `SELECT count(*)::int AS n FROM dictation_voice_sessions`,
    )
    expect(rows[0].n).toBe(0)
  })
})

describe('mit (erfundenem) DEEPGRAM_API_KEY, 10 Minuten am Tag', () => {
  let harness: ApiHarness
  let luca: TestUser
  const calls: Array<{ url: string; authorization: string | null; body: unknown }> = []
  const okReply = () =>
    new Response(JSON.stringify({ access_token: 'jwt.erfunden', expires_in: 60 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  let reply: () => Response = okReply
  const realNow = systemDictationClock.now

  beforeAll(async () => {
    process.env.DEEPGRAM_API_KEY = FAKE_KEY
    process.env.DICTATION_VOICE_DAILY_MINUTES = '10'
    setDictationVoiceTestFetch(async (input, init) => {
      calls.push({
        url: String(input),
        authorization: new Headers(init?.headers).get('authorization'),
        body: JSON.parse(String(init?.body)),
      })
      return reply()
    })
    harness = await startApiHarness()
  }, 180_000)

  afterAll(async () => {
    setDictationVoiceTestFetch(null)
    process.env.DEEPGRAM_API_KEY = ''
    process.env.DICTATION_VOICE_DAILY_MINUTES = '60'
    systemDictationClock.now = realNow
    await harness?.stop()
  })

  beforeEach(async () => {
    await harness.reset()
    calls.length = 0
    reply = okReply
    systemDictationClock.now = realNow
    luca = await createFirstUser(harness)
  })

  const token = (user: TestUser = luca) => user.client.post('/capture/dictation/voice/token')
  const report = (sessionId: string, seconds: number, user: TestUser = luca) =>
    user.client.post('/capture/dictation/voice/usage', { sessionId, seconds })
  const used = async (user: TestUser = luca): Promise<number> => {
    const response = await user.client.get('/capture/dictation/voice/status')
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    return response.body.usedSecondsToday as number
  }

  it('meldet enabled: true, ohne den Schlüssel', async () => {
    const response = await luca.client.get('/capture/dictation/voice/status')
    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      enabled: true,
      maxSeconds: 300,
      dailySeconds: 600,
      usedSecondsToday: 0,
    })
    expect(JSON.stringify(response.body).includes(FAKE_KEY)).toBe(false)
  })

  it('holt einen Token über /v1/auth/grant, mit Sitzung, Dauer und eigenen Stichwörtern', async () => {
    await createShop(luca, 'Landi')
    await createShop(luca, 'Digitec')
    const gone = await createShop(luca, 'Alter Laden')
    await harness.dataSource.query(`UPDATE shops SET deleted_at = now() WHERE id = $1`, [gone])
    await createTag(luca, { name: 'Garten' })
    const partner = await inviteUser(harness, luca)
    await createShop(partner, 'Fremdladen')

    const response = await token()
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(response.body).toEqual({
      accessToken: 'jwt.erfunden',
      expiresIn: 60,
      sessionId: expect.any(String),
      maxSeconds: 300,
      keyterms: ['Digitec', 'Landi', 'Garten'],
    })
    expect(JSON.stringify(response.body).includes(FAKE_KEY)).toBe(false)

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://api.deepgram.com/v1/auth/grant')
    expect(calls[0]!.authorization).toBe(`Token ${FAKE_KEY}`)
    expect(calls[0]!.body).toEqual({ ttl_seconds: 60 })
    expect(await used()).toBe(300)
  })

  it('verlangt eine Anmeldung (401), für Status, Token und Meldung', async () => {
    const anonymous = new TestClient(harness.baseUrl)
    expect((await anonymous.get('/capture/dictation/voice/status')).status).toBe(401)
    expect((await anonymous.post('/capture/dictation/voice/token')).status).toBe(401)
    expect(
      (
        await anonymous.post('/capture/dictation/voice/usage', {
          sessionId: '00000000-0000-4000-8000-000000000000',
          seconds: 1,
        })
      ).status,
    ).toBe(401)
    expect(calls).toHaveLength(0)
  })

  it('lehnt eine fremde Herkunft ab (403), ohne Deepgram zu fragen', async () => {
    const response = await luca.client.post('/capture/dictation/voice/token', undefined, {
      origin: 'https://boese.example',
    })
    expect(response.status).toBe(403)
    expect(calls).toHaveLength(0)
  })

  it('Leserolle: Status ja, Token 403', async () => {
    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`,
      [luca.userId],
    )
    expect((await luca.client.get('/capture/dictation/voice/status')).status).toBe(200)
    expect((await token()).status).toBe(403)
    expect(calls).toHaveLength(0)
  })

  it('reserviert, sperrt bei vollem Kontingent und gibt nach der Meldung wieder frei', async () => {
    const first = await token()
    const second = await token()
    expect(first.body.maxSeconds).toBe(300)
    expect(second.body.maxSeconds).toBe(300)
    expect(await used()).toBe(600)

    const third = await token()
    expect(third.status).toBe(429)
    expect(third.body.code).toBe('DICTATION_VOICE_DAILY_LIMIT')
    expect(third.body.message).toMatch(/10 Minuten/)
    expect(calls).toHaveLength(2)

    expect((await report(first.body.sessionId, 20)).status).toBe(204)
    expect(await used()).toBe(320)

    const fourth = await token()
    expect(fourth.status, JSON.stringify(fourth.body)).toBe(200)
    expect(fourth.body.maxSeconds).toBe(280)
    expect(await used()).toBe(600)
  })

  it('vergibt den Rest bei zwei gleichzeitigen Starts nur einmal (Riegel)', async () => {
    await harness.dataSource.query(
      `INSERT INTO dictation_voice_sessions (workspace_id, user_id, reserved_seconds)
       VALUES ($1, $2, 300)`,
      [luca.workspaceId, luca.userId],
    )
    const results = await Promise.all([token(), token()])
    const statuses = results.map((r) => r.status).sort()
    expect(statuses).toEqual([200, 429])
    expect(results.find((r) => r.status === 200)!.body.maxSeconds).toBe(300)
    expect(await used()).toBe(600)
  })

  it('nimmt nur die erste Meldung, gekappt auf reserviert + 30', async () => {
    const started = await token()
    const sessionId = started.body.sessionId as string
    expect((await report(sessionId, 999)).status).toBe(204)
    expect(await used()).toBe(330)
    expect((await report(sessionId, 5)).status).toBe(204)
    expect(await used()).toBe(330)
  })

  it('fremde oder unbekannte Sitzung: 404 DICTATION_VOICE_SESSION_UNKNOWN', async () => {
    const started = await token()
    const partner = await inviteUser(harness, luca)
    const foreign = await report(started.body.sessionId, 1, partner)
    expect(foreign.status).toBe(404)
    expect(foreign.body.code).toBe('DICTATION_VOICE_SESSION_UNKNOWN')
    const unknown = await report('00000000-0000-4000-8000-000000000000', 1)
    expect(unknown.status).toBe(404)
    expect(await used()).toBe(300)
  })

  it('lehnt eine ungültige Meldung ab (400)', async () => {
    const started = await token()
    expect((await report(started.body.sessionId, -1)).status).toBe(400)
    expect((await report(started.body.sessionId, 3631)).status).toBe(400)
    expect((await report('keine-uuid', 1)).status).toBe(400)
  })

  it('zählt nach Zürcher Tag: 23:59 von gestern zählt nicht, 00:00 von heute schon', async () => {
    // Mi 02.12.2026, 09:15 Zürich.
    systemDictationClock.now = () => new Date('2026-12-02T08:15:00.000Z')
    await harness.dataSource.query(
      `INSERT INTO dictation_voice_sessions (workspace_id, user_id, created_at, reserved_seconds)
       VALUES ($1, $2, '2026-12-01T22:59:00Z', 500), ($1, $2, '2026-12-01T23:00:00Z', 100)`,
      [luca.workspaceId, luca.userId],
    )
    expect(await used()).toBe(100)
    const started = await token()
    expect(started.body.maxSeconds).toBe(300)
  })

  it('ignoriert eine Meldung zu einer Sitzung, die älter als 24 Stunden ist', async () => {
    const rows = await harness.dataSource.query<Array<{ id: string }>>(
      `INSERT INTO dictation_voice_sessions (workspace_id, user_id, created_at, reserved_seconds)
       VALUES ($1, $2, now() - interval '25 hours', 300) RETURNING id`,
      [luca.workspaceId, luca.userId],
    )
    expect((await report(rows[0]!.id, 5)).status).toBe(204)
    const after = await harness.dataSource.query(
      `SELECT reported_seconds FROM dictation_voice_sessions WHERE id = $1`,
      [rows[0]!.id],
    )
    expect(after[0].reported_seconds).toBeNull()
  })

  it('Grant-Fehler: 502, und die Reservierung zählt 0', async () => {
    reply = () => new Response('{"err_msg":"Insufficient permissions."}', { status: 403 })
    const response = await token()
    expect(response.status).toBe(502)
    expect(response.body.code).toBe('DICTATION_VOICE_UPSTREAM')
    expect(response.body.message).toMatch(/Member/)
    expect(JSON.stringify(response.body).includes(FAKE_KEY)).toBe(false)
    expect(await used()).toBe(0)
    const rows = await harness.dataSource.query(
      `SELECT reserved_seconds, reported_seconds FROM dictation_voice_sessions`,
    )
    expect(rows).toEqual([{ reserved_seconds: 300, reported_seconds: 0 }])
  })
})
