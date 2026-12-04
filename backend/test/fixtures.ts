import { expect } from 'vitest'
import { TestClient, type ApiHarness } from './harness'

/** Ein angemeldeter Benutzer samt seinem Mandanten. */
export interface TestUser {
  client: TestClient
  userId: string
  /** Der Mandant der Sitzung — heute hat jede Person genau einen. */
  workspaceId: string
  displayName: string
  email: string
}

/**
 * Legt den ersten Benutzer an (Ersteinrichtung).
 *
 * Danach ist die Registrierung geschlossen — weitere Benutzer entstehen über
 * `inviteUser`, genau wie im Betrieb.
 */
export async function createFirstUser(
  harness: ApiHarness,
  overrides: { email?: string; displayName?: string; password?: string } = {},
): Promise<TestUser> {
  const client = new TestClient(harness.baseUrl)
  const email = overrides.email ?? 'luca@test.local'
  const displayName = overrides.displayName ?? 'Luca'

  const response = await client.post('/auth/setup', {
    email,
    displayName,
    password: overrides.password ?? 'ein-langes-passwort',
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)

  return toTestUser(client, response.body, email, displayName)
}

/**
 * Lädt einen weiteren Benutzer ein und löst die Einladung gleich ein.
 *
 * Die eingeladene Person bekommt ihren **eigenen** Mandanten — sie sieht
 * nichts vom Mandanten der einladenden Person.
 */
export async function inviteUser(
  harness: ApiHarness,
  inviter: TestUser,
  overrides: { email?: string; displayName?: string; password?: string } = {},
): Promise<TestUser> {
  const email = overrides.email ?? 'partner@test.local'
  const displayName = overrides.displayName ?? 'Partner'

  const invitation = await inviter.client.post('/auth/invitations', { email })
  expect(invitation.status, JSON.stringify(invitation.body)).toBe(201)
  const token = String(invitation.body.inviteUrl).split('/').pop()!

  const client = new TestClient(harness.baseUrl)
  const redeemed = await client.post('/auth/invitations/redeem', {
    token,
    email,
    displayName,
    password: overrides.password ?? 'noch-ein-langes-pw',
  })
  expect(redeemed.status, JSON.stringify(redeemed.body)).toBe(201)

  return toTestUser(client, redeemed.body, email, displayName)
}

function toTestUser(
  client: TestClient,
  user: { id: string; workspaceId: string },
  email: string,
  displayName: string,
): TestUser {
  expect(user.workspaceId, 'Jede Person braucht einen Mandanten.').toBeTruthy()
  return { client, userId: user.id, workspaceId: user.workspaceId, email, displayName }
}

/** Die Status des Mandanten, nach Kategorie greifbar (je Kategorie der erste). */
export async function statusesOf(
  user: TestUser,
): Promise<Record<string, { id: string; name: string }>> {
  const response = await user.client.get('/status-set')
  expect(response.status, JSON.stringify(response.body)).toBe(200)

  const byCategory: Record<string, { id: string; name: string }> = {}
  for (const status of response.body.statuses as Array<{
    id: string
    name: string
    category: string
  }>) {
    byCategory[status.category] ??= { id: status.id, name: status.name }
  }
  return byCategory
}

/** Legt einen Tag an und liefert seine Id. */
export async function createTag(
  user: TestUser,
  input: { name: string; color?: string } = { name: 'Haushalt' },
): Promise<string> {
  const response = await user.client.post('/tags', { color: '#2563EB', ...input })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body.id as string
}

/** Legt eine Aufgabe an und liefert ihre Id. */
export async function createTask(
  user: TestUser,
  input: { title: string; latestEndAt?: string; tagIds?: string[] } = { title: 'Aufgabe' },
): Promise<string> {
  const response = await user.client.post('/tasks', input)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body.id as string
}

/** Legt einen Laden an und liefert seine Id. */
export async function createShop(
  user: TestUser,
  name: string,
  extra: { kind?: 'STORE' | 'ONLINE'; defaultMinutes?: number } = {},
): Promise<string> {
  const response = await user.client.post('/procurement/shops', { name, ...extra })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body.id as string
}

/**
 * Legt einen Artikel auf die Einkaufsliste und liefert die ganze Antwort
 * (`{ item, relisted }`) — ein Name, den es besorgt schon gibt, setzt den
 * bestehenden Artikel wieder auf die Liste.
 */
export async function createItem(
  user: TestUser,
  body: Record<string, unknown>,
): Promise<{ item: any; relisted: boolean }> {
  const response = await user.client.post('/procurement/items', body)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

/** Legt eine Sendung an und liefert das Ergebnis samt `undo` und `changedItemIds`. */
export async function createShipment(user: TestUser, body: Record<string, unknown>): Promise<any> {
  const response = await user.client.post('/procurement/shipments', body)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}
