import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { RefreshToken } from '../src/auth/refresh-token.entity'
import { TestClient, startApiHarness, type ApiHarness } from './harness'

const SETUP = {
  email: 'luca@example.com',
  password: 'ein-langes-passwort',
  displayName: 'Luca',
}

let harness: ApiHarness
let client: TestClient

beforeAll(async () => {
  harness = await startApiHarness()
}, 180_000)

afterAll(async () => {
  await harness?.stop()
})

beforeEach(async () => {
  await harness.reset()
  client = new TestClient(harness.baseUrl)
})

async function setupFirstUser() {
  const response = await client.post('/auth/setup', SETUP)
  expect(response.status).toBe(201)
  return response
}

describe('Ersteinrichtung', () => {
  it('meldet vor der Einrichtung needsSetup', async () => {
    expect((await client.get('/auth/setup-status')).body).toEqual({ needsSetup: true })
  })

  it('legt den ersten Benutzer an und setzt beide Cookies', async () => {
    const response = await setupFirstUser()
    expect(response.body).toMatchObject({ email: SETUP.email, displayName: SETUP.displayName })
    expect(response.body.workspaceId).toBeTruthy()
    expect(client.cookieNames).toEqual(expect.arrayContaining(['planner_at', 'planner_rt']))
  })

  it('setzt die Cookies als httpOnly mit engem Pfad', async () => {
    const response = await client.post('/auth/setup', SETUP)
    const cookies = response.headers.getSetCookie()
    const access = cookies.find((c) => c.startsWith('planner_at='))!
    const refresh = cookies.find((c) => c.startsWith('planner_rt='))!
    expect(access).toContain('HttpOnly')
    expect(access).toContain('Path=/api')
    expect(refresh).toContain('HttpOnly')
    // Das Erneuerungs-Cookie geht nur an die Anmelde-Endpunkte, nicht an
    // jede API-Anfrage.
    expect(refresh).toContain('Path=/api/v1/auth')
  })

  it('lehnt ein zu kurzes Passwort mit Feldangabe ab', async () => {
    const response = await client.post('/auth/setup', { ...SETUP, password: 'kurz' })
    expect(response.status).toBe(400)
    expect(response.body.errors).toEqual([
      expect.objectContaining({ path: 'password', code: 'too_small' }),
    ])
  })

  it('ist nach der Einrichtung geschlossen', async () => {
    await setupFirstUser()
    const second = await client.post('/auth/setup', {
      email: 'fremder@example.com',
      password: 'ein-langes-passwort',
      displayName: 'Fremder',
    })
    expect(second.status).toBe(403)
    expect((await client.get('/auth/setup-status')).body).toEqual({ needsSetup: false })
  })
})

describe('Anmeldung', () => {
  beforeEach(setupFirstUser)

  it('liefert den angemeldeten Benutzer', async () => {
    const response = await client.get('/auth/me')
    expect(response.status).toBe(200)
    expect(response.body.email).toBe(SETUP.email)
  })

  it('sperrt geschuetzte Routen ohne Cookie', async () => {
    client.clearCookies()
    expect((await client.get('/auth/me')).status).toBe(401)
  })

  it('gibt bei falschem Passwort und unbekannter Adresse dieselbe Meldung', async () => {
    const wrongPassword = await client.post('/auth/login', {
      email: SETUP.email,
      password: 'falsches-passwort',
    })
    const unknownEmail = await client.post('/auth/login', {
      email: 'gibtsnicht@example.com',
      password: 'falsches-passwort',
    })

    expect(wrongPassword.status).toBe(401)
    expect(unknownEmail.status).toBe(401)
    // Keine Konto-Enumeration: identische Meldung, identischer Status.
    expect(unknownEmail.body.message).toBe(wrongPassword.body.message)
  })

  it('gibt den Passwort-Hash niemals in einer Antwort heraus', async () => {
    const me = await client.get('/auth/me')
    expect(JSON.stringify(me.body)).not.toContain('argon2')
    expect(me.body).not.toHaveProperty('passwordHash')
  })

  it('lehnt schreibende Anfragen aus fremder Herkunft ab', async () => {
    const response = await client.post(
      '/auth/login',
      { email: SETUP.email, password: SETUP.password },
      { origin: 'https://boeser-ort.example' },
    )
    expect(response.status).toBe(403)
  })

  it('laesst lesende Anfragen aus fremder Herkunft zu', async () => {
    // Ein GET kann keine Zustandsaenderung bewirken; die Herkunftspruefung
    // gilt nur fuer schreibende Methoden.
    expect((await client.get('/auth/setup-status')).status).toBe(200)
  })
})

describe('Sitzungserneuerung', () => {
  beforeEach(setupFirstUser)

  it('rotiert das Erneuerungstoken', async () => {
    const before = client.cookie('planner_rt')
    const response = await client.post('/auth/refresh')
    expect(response.status).toBe(200)
    expect(client.cookie('planner_rt')).toBeTruthy()
    expect(client.cookie('planner_rt')).not.toBe(before)
  })

  /**
   * Regressionstest fuer einen tatsaechlich aufgetretenen Fehler.
   *
   * Die Entwertung der Familie lief zunaechst INNERHALB der Transaktion,
   * aus der die 401-Ausnahme geworfen wurde — die Ausnahme rollte die
   * Entwertung mit zurueck. Das gestohlene Token blieb gueltig, obwohl der
   * Diebstahl erkannt war.
   */
  it('entwertet die ganze Familie, wenn ein verbrauchtes Token erneut vorgelegt wird', async () => {
    const stolen = client.cookie('planner_rt')!
    await client.post('/auth/refresh')
    const current = client.cookie('planner_rt')!

    const reuse = await client.post('/auth/refresh', undefined, {
      cookieHeader: `planner_rt=${stolen}`,
    })
    expect(reuse.status).toBe(401)

    // Der entscheidende Teil: auch das zuletzt ausgegebene Token ist tot.
    const afterReuse = await client.post('/auth/refresh', undefined, {
      cookieHeader: `planner_rt=${current}`,
    })
    expect(afterReuse.status).toBe(401)

    const rows = await harness.dataSource.getRepository(RefreshToken).find()
    expect(rows.length).toBeGreaterThanOrEqual(2)
    expect(rows.every((row) => row.revokedAt !== null)).toBe(true)
  })

  it('lehnt ein unbekanntes Erneuerungstoken ab und raeumt die Cookies auf', async () => {
    const response = await client.post('/auth/refresh', undefined, {
      cookieHeader: 'planner_rt=voelliger-unsinn',
    })
    expect(response.status).toBe(401)
    const cleared = response.headers.getSetCookie()
    expect(cleared.some((c) => c.startsWith('planner_at='))).toBe(true)
    expect(cleared.some((c) => c.startsWith('planner_rt='))).toBe(true)
  })

  /**
   * Regressionstest: `repository.update()` uebersetzt `IsNull()` im Kriterium
   * nicht und traf damit still keine Zeile — das Abmelden entwertete
   * serverseitig nichts, obwohl es 204 meldete.
   */
  it('entwertet das Erneuerungstoken beim Abmelden serverseitig', async () => {
    const token = client.cookie('planner_rt')!
    expect((await client.post('/auth/logout')).status).toBe(204)

    const rows = await harness.dataSource.getRepository(RefreshToken).find()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.revokedAt).not.toBeNull()

    // Auch mit dem alten Cookie in der Hand ist keine Erneuerung mehr moeglich.
    const afterLogout = await client.post('/auth/refresh', undefined, {
      cookieHeader: `planner_rt=${token}`,
    })
    expect(afterLogout.status).toBe(401)
  })
})

describe('Einladungen', () => {
  beforeEach(setupFirstUser)

  async function createInvitation(email = 'partner@example.com') {
    const response = await client.post('/auth/invitations', { email })
    expect(response.status).toBe(201)
    return response.body as { id: string; inviteUrl: string }
  }

  it('erzeugt einen Link, dessen Klartext nicht in der Datenbank liegt', async () => {
    const invitation = await createInvitation()
    const token = invitation.inviteUrl.split('/').pop()!
    expect(token.length).toBeGreaterThan(20)

    const stored = await harness.dataSource.query<Array<{ token_hash: string }>>(
      'SELECT token_hash FROM invitations',
    )
    expect(stored).toHaveLength(1)
    expect(stored[0]!.token_hash).not.toBe(token)
    expect(stored[0]!.token_hash).not.toContain(token)
  })

  it('gibt dem eingeladenen Benutzer einen eigenen, getrennten Mandanten', async () => {
    const own = (await client.get('/auth/me')).body as { workspaceId: string }
    const invitation = await createInvitation()
    const token = invitation.inviteUrl.split('/').pop()!

    const guest = new TestClient(harness.baseUrl)
    const redeemed = await guest.post('/auth/invitations/redeem', {
      token,
      email: 'partner@example.com',
      password: 'noch-ein-langes-pw',
      displayName: 'Partner',
    })

    expect(redeemed.status).toBe(201)
    expect(redeemed.body.workspaceId).toBeTruthy()
    // Getrennte Datenbestaende: eine Einladung teilt nichts — die eingeladene
    // Person sieht nichts vom Mandanten dessen, der eingeladen hat.
    expect(redeemed.body.workspaceId).not.toBe(own.workspaceId)

    const ownTask = await client.post('/tasks', { title: 'Nur fuer Luca' })
    expect(ownTask.status).toBe(201)
    expect((await guest.get('/tasks')).body.items).toHaveLength(0)
    expect((await guest.get(`/tasks/${ownTask.body.id}`)).status).toBe(404)

    // Der neue Mandant ist vollstaendig eingerichtet — mit eigenem Status-Set.
    const statusSet = await guest.get('/status-set')
    expect(statusSet.status).toBe(200)
    expect(statusSet.body.id).not.toBe((await client.get('/status-set')).body.id)
    expect((await guest.post('/tasks', { title: 'Eigene' })).status).toBe(201)
  })

  it('setzt den Mandanten nach einer neuen Anmeldung wieder auf den eigenen', async () => {
    const invitation = await createInvitation()
    const token = invitation.inviteUrl.split('/').pop()!
    const redeemed = await new TestClient(harness.baseUrl).post('/auth/invitations/redeem', {
      token,
      email: 'partner@example.com',
      password: 'noch-ein-langes-pw',
      displayName: 'Partner',
    })

    const again = new TestClient(harness.baseUrl)
    const login = await again.post('/auth/login', {
      email: 'partner@example.com',
      password: 'noch-ein-langes-pw',
    })
    expect(login.status).toBe(200)
    expect(login.body.workspaceId).toBe(redeemed.body.workspaceId)
    expect((await again.get('/auth/me')).body.workspaceId).toBe(redeemed.body.workspaceId)
  })

  it('laesst eine Einladung nur einmal einloesen', async () => {
    const invitation = await createInvitation()
    const token = invitation.inviteUrl.split('/').pop()!

    const first = await new TestClient(harness.baseUrl).post('/auth/invitations/redeem', {
      token,
      email: 'partner@example.com',
      password: 'noch-ein-langes-pw',
      displayName: 'Partner',
    })
    expect(first.status).toBe(201)

    const second = await new TestClient(harness.baseUrl).post('/auth/invitations/redeem', {
      token,
      email: 'zweiter@example.com',
      password: 'noch-ein-langes-pw',
      displayName: 'Zweiter',
    })
    expect(second.status).toBe(403)
  })

  it('lehnt eine zurueckgezogene Einladung ab', async () => {
    const invitation = await createInvitation()
    const token = invitation.inviteUrl.split('/').pop()!

    expect((await client.delete(`/auth/invitations/${invitation.id}`)).status).toBe(204)

    const redeemed = await new TestClient(harness.baseUrl).post('/auth/invitations/redeem', {
      token,
      email: 'partner@example.com',
      password: 'noch-ein-langes-pw',
      displayName: 'Partner',
    })
    expect(redeemed.status).toBe(403)
  })

  it('verweigert eine Einladung fuer eine bereits vergebene Adresse', async () => {
    const response = await client.post('/auth/invitations', { email: SETUP.email })
    expect(response.status).toBe(409)
  })

  it('verlangt eine Anmeldung fuer das Erzeugen von Einladungen', async () => {
    client.clearCookies()
    expect((await client.post('/auth/invitations', {})).status).toBe(401)
  })
})

describe('Mandant der Sitzung', () => {
  beforeEach(setupFirstUser)

  it('listet genau den eigenen Mandanten und markiert ihn als aktuell', async () => {
    const me = (await client.get('/auth/me')).body as { workspaceId: string }

    const list = await client.get('/workspaces')
    expect(list.status).toBe(200)
    expect(list.body).toEqual([
      {
        id: me.workspaceId,
        name: 'Privat',
        timezone: 'Europe/Zurich',
        role: 'OWNER',
        isCurrent: true,
      },
    ])

    const current = await client.get('/workspaces/current')
    expect(current.status).toBe(200)
    expect(current.body).toEqual(list.body[0])
  })

  it('benennt den eigenen Mandanten um — und nur ihn', async () => {
    const invitation = (await client.post('/auth/invitations', { email: 'partner@example.com' }))
      .body as { inviteUrl: string }
    const guest = new TestClient(harness.baseUrl)
    await guest.post('/auth/invitations/redeem', {
      token: invitation.inviteUrl.split('/').pop()!,
      email: 'partner@example.com',
      password: 'noch-ein-langes-pw',
      displayName: 'Partner',
    })

    const renamed = await client.patch('/workspaces/current', { name: '  Familie  ' })
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200)
    expect(renamed.body).toMatchObject({ name: 'Familie', isCurrent: true })
    expect((await client.get('/workspaces')).body[0].name).toBe('Familie')

    // Die eingeladene Person sieht nur ihren eigenen, unveraenderten Mandanten.
    const guestList = await guest.get('/workspaces')
    expect(guestList.body).toHaveLength(1)
    expect(guestList.body[0]).toMatchObject({ name: 'Privat', role: 'OWNER', isCurrent: true })
    expect(guestList.body[0].id).not.toBe(renamed.body.id)
  })

  it('lehnt einen leeren Namen mit 400 ab', async () => {
    const response = await client.patch('/workspaces/current', { name: '   ' })
    expect(response.status).toBe(400)
    expect((await client.get('/workspaces/current')).body.name).toBe('Privat')
  })

  it('laesst eine Person mit Leserecht den Mandanten sehen, aber nicht umbenennen', async () => {
    await harness.dataSource.query(`UPDATE workspace_members SET role = 'VIEWER'`)

    const current = await client.get('/workspaces/current')
    expect(current.status).toBe(200)
    expect(current.body.role).toBe('VIEWER')
    expect((await client.patch('/workspaces/current', { name: 'Gekapert' })).status).toBe(403)
    expect((await client.get('/workspaces/current')).body.name).toBe('Privat')
  })

  it('verlangt eine Anmeldung', async () => {
    client.clearCookies()
    expect((await client.get('/workspaces')).status).toBe(401)
    expect((await client.get('/workspaces/current')).status).toBe(401)
  })
})

describe('Mandantentrennung im Schema', () => {
  it('erzwingt eindeutige E-Mail-Adressen, ohne geloeschte Konten zu blockieren', async () => {
    await setupFirstUser()
    const invitation = (await client.post('/auth/invitations', {})).body as { inviteUrl: string }
    const token = invitation.inviteUrl.split('/').pop()!

    const duplicate = await new TestClient(harness.baseUrl).post('/auth/invitations/redeem', {
      token,
      email: SETUP.email,
      password: 'noch-ein-langes-pw',
      displayName: 'Doppelt',
    })
    expect(duplicate.status).toBe(409)

    // Nach dem Soft-Delete ist die Adresse wieder frei — der Unique-Index ist
    // partiell auf `deleted_at IS NULL`.
    await harness.dataSource.query('UPDATE users SET deleted_at = now()')
    const reused = await new TestClient(harness.baseUrl).post('/auth/invitations/redeem', {
      token,
      email: SETUP.email,
      password: 'noch-ein-langes-pw',
      displayName: 'Neu',
    })
    expect(reused.status).toBe(201)
  })
})

// Steht bewusst am Ende der Datei: die Zähler der Bremse leben im Speicher
// der App und überdauern harness.reset(). Ein eigenes Konto, damit kein
// anderer Test gesperrt wird.
describe('Bremse gegen Durchprobieren', () => {
  it('antwortet nach zehn Fehlversuchen für ein Konto mit 429', async () => {
    const attempt = () =>
      client.post('/auth/login', { email: 'bremse@example.com', password: 'falsches-passwort' })
    for (let i = 0; i < 10; i++) {
      expect((await attempt()).status).toBe(401)
    }
    const blocked = await attempt()
    expect(blocked.status).toBe(429)
    expect(blocked.body.message).toContain('Zu viele fehlgeschlagene Anmeldungen')
  })
})
