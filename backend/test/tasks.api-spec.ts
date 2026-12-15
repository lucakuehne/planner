import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createFirstUser,
  createShipment,
  createShop,
  createTag,
  inviteUser,
  statusesOf,
  type TestUser,
} from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

let harness: ApiHarness
let luca: TestUser
let status: Record<string, { id: string; name: string }>

beforeAll(async () => {
  harness = await startApiHarness()
}, 180_000)

afterAll(async () => {
  await harness?.stop()
})

beforeEach(async () => {
  await harness.reset()
  luca = await createFirstUser(harness)
  status = await statusesOf(luca)
})

/** Legt eine Aufgabe an und liefert ihr DTO. */
async function newTask(user: TestUser, body: Record<string, unknown> = {}) {
  const response = await user.client.post('/tasks', { title: 'Aufgabe', ...body })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

describe('Anlegen', () => {
  it('legt im eigenen Mandanten im ersten offenen Status an, ohne Farbe', async () => {
    const task = await newTask(luca, { title: 'Coiffeur anrufen' })
    expect(task.statusCategory).toBe('OPEN')
    expect(task.statusId).toBe(status.OPEN!.id)
    // Die Priorität gibt es nicht mehr; die eigene Reihenfolge ersetzt sie.
    expect(task).not.toHaveProperty('priority')
    // Ohne Tag keine Farbe — die Oberflaeche zeigt dann die neutrale.
    expect(task.color).toBeNull()
    expect(task).not.toHaveProperty('projectId')

    const [row] = await harness.dataSource.query<Array<{ workspace_id: string }>>(
      'SELECT workspace_id FROM tasks WHERE id = $1',
      [task.id],
    )
    expect(row!.workspace_id).toBe(luca.workspaceId)
  })

  it('nimmt alle vier Datumsfelder auf', async () => {
    const task = await newTask(luca, {
      title: 'Steuererklärung',
      earliestStartAt: '2026-09-01T00:00:00.000Z',
      latestStartAt: '2026-09-10T00:00:00.000Z',
      latestEndAt: '2026-09-30T00:00:00.000Z',
      estimatedDurationMinutes: 240,
    })
    expect(task.estimatedDurationMinutes).toBe(240)
    expect(task.earliestStartAt).toBeTruthy()
    expect(task.latestStartAt).toBeTruthy()
    expect(task.latestEndAt).toBeTruthy()
  })

  it('normalisiert die Deadline auf die exklusive Tagesgrenze', async () => {
    // 30.09. als Deadline heisst: bis einschliesslich 30.09., also bis
    // 01.10. 00:00 Ortszeit. Nicht 23:59:59 — das laeuft an
    // Zeitumstellungstagen um eine Sekunde daneben.
    const task = await newTask(luca, {
      title: 'Frist',
      latestEndAt: '2026-09-30T14:37:00.000Z',
    })
    expect(task.latestEndAt).toBe('2026-09-30T22:00:00.000Z')
  })

  it('schlaegt „spaetestens beginnen" aus Deadline und Dauer vor, ohne es zu speichern', async () => {
    const task = await newTask(luca, {
      title: 'Vorschlag',
      latestEndAt: '2026-09-30T00:00:00.000Z',
      estimatedDurationMinutes: 120,
    })
    expect(task.latestStartAt).toBeNull()
    // Die Deadline "30.09." ist die exklusive Grenze 01.10. 00:00 Ortszeit
    // (= 30.09. 22:00 UTC). Zwei Stunden davor ist 30.09. 20:00 UTC.
    expect(task.suggestedLatestStartAt).toBe('2026-09-30T20:00:00.000Z')
  })

  it('lehnt eine verdrehte Datumsreihenfolge ab', async () => {
    const response = await luca.client.post('/tasks', {
      title: 'Verdreht',
      earliestStartAt: '2026-10-01T00:00:00.000Z',
      latestEndAt: '2026-09-01T00:00:00.000Z',
    })
    expect(response.status).toBe(400)
  })

  it('erlaubt eine Deadline, die mit der Dauer nicht erreichbar waere', async () => {
    // Eine Machbarkeitsampel wurde ausdruecklich abgelehnt. Zehn Tage Aufwand
    // mit Deadline morgen ist hier voellig gueltig.
    const task = await newTask(luca, {
      title: 'Unmoeglich',
      earliestStartAt: '2026-09-03T00:00:00.000Z',
      latestEndAt: '2026-09-04T00:00:00.000Z',
      estimatedDurationMinutes: 10 * 24 * 60,
    })
    expect(task.id).toBeTruthy()
  })

  it('lehnt eine nicht positive Dauer ab', async () => {
    const response = await luca.client.post('/tasks', {
      title: 'Null',
      estimatedDurationMinutes: 0,
    })
    expect(response.status).toBe(400)
  })
})

describe('Tags', () => {
  it('setzt Tags beim Anlegen und ersetzt sie beim Aendern', async () => {
    const telefon = await luca.client.post('/tags', { name: '@Telefon' })
    const stadt = await luca.client.post('/tags', { name: '@Stadt' })
    expect(telefon.status).toBe(201)

    const task = await newTask(luca, { tagIds: [telefon.body.id] })
    expect(task.tagIds).toEqual([telefon.body.id])

    const updated = await luca.client.patch(`/tasks/${task.id}`, { tagIds: [stadt.body.id] })
    // Ersetzend, nicht additiv: die Oberflaeche schickt den Gesamtzustand.
    expect(updated.body.tagIds).toEqual([stadt.body.id])

    const tags = await luca.client.get('/tags')
    const counts = Object.fromEntries(
      (tags.body as Array<{ name: string; taskCount: number }>).map((t) => [t.name, t.taskCount]),
    )
    expect(counts).toEqual({ '@Telefon': 0, '@Stadt': 1 })
  })

  it('filtert mit mehreren Tags als UND, nicht als ODER', async () => {
    const a = (await luca.client.post('/tags', { name: 'A' })).body
    const b = (await luca.client.post('/tags', { name: 'B' })).body
    await newTask(luca, { title: 'Nur A', tagIds: [a.id] })
    await newTask(luca, { title: 'A und B', tagIds: [a.id, b.id] })

    const filter = encodeURIComponent(JSON.stringify({ tagIds: [a.id, b.id] }))
    const response = await luca.client.get(`/tasks?filter=${filter}`)
    expect(response.body.items).toHaveLength(1)
    expect(response.body.items[0].title).toBe('A und B')
  })

  it('lehnt einen unbekannten Tag ab', async () => {
    const response = await luca.client.post('/tasks', {
      title: 'Falscher Tag',
      tagIds: ['00000000-0000-0000-0000-000000000000'],
    })
    expect(response.status).toBe(404)
  })

  it('lehnt einen Tag aus einem fremden Mandanten mit 404 ab', async () => {
    const partner = await inviteUser(harness, luca)
    const fremd = await createTag(partner, { name: 'Fremd' })

    const created = await luca.client.post('/tasks', { title: 'Mit Fremdtag', tagIds: [fremd] })
    expect(created.status).toBe(404)

    const task = await newTask(luca)
    const updated = await luca.client.patch(`/tasks/${task.id}`, { tagIds: [fremd] })
    expect(updated.status).toBe(404)
  })
})

describe('Farbe', () => {
  it('traegt die Farbe des ersten Tags nach Name — ohne Gross/Klein', async () => {
    // Nach Bytes kaeme „Zebra" vor „apfel"; massgeblich ist lower(name).
    const zebra = await createTag(luca, { name: 'Zebra', color: '#111111' })
    const apfel = await createTag(luca, { name: 'apfel', color: '#222222' })
    const banane = await createTag(luca, { name: 'Banane', color: '#333333' })

    // Die Reihenfolge beim Setzen spielt keine Rolle.
    const task = await newTask(luca, { title: 'Bunt', tagIds: [zebra, banane, apfel] })
    expect(task.color).toBe('#222222')

    const reloaded = await luca.client.get(`/tasks/${task.id}`)
    expect(reloaded.body.color).toBe('#222222')

    const list = await luca.client.get('/tasks')
    expect(list.body.items[0].color).toBe('#222222')
  })

  it('folgt Tag-Aenderungen und faellt ohne Tag auf null zurueck', async () => {
    const haushalt = await createTag(luca, { name: 'Haushalt', color: '#2563EB' })
    const arbeit = await createTag(luca, { name: 'Arbeit', color: '#DC2626' })
    const task = await newTask(luca, { tagIds: [haushalt] })
    expect(task.color).toBe('#2563EB')

    // Ein Tag, der alphabetisch frueher kommt, uebernimmt die Farbe.
    const both = await luca.client.patch(`/tasks/${task.id}`, { tagIds: [haushalt, arbeit] })
    expect(both.body.color).toBe('#DC2626')

    // Die Farbe des Tags selbst aendern faerbt die Aufgabe mit.
    expect((await luca.client.patch(`/tags/${arbeit}`, { color: '#16A34A' })).status).toBe(200)
    expect((await luca.client.get(`/tasks/${task.id}`)).body.color).toBe('#16A34A')

    const none = await luca.client.patch(`/tasks/${task.id}`, { tagIds: [] })
    expect(none.body.color).toBeNull()
  })

  it('verliert die Farbe, wenn der Tag geloescht wird', async () => {
    const tag = await createTag(luca, { name: 'Vergaenglich', color: '#7C3AED' })
    const task = await newTask(luca, { tagIds: [tag] })
    expect(task.color).toBe('#7C3AED')

    expect((await luca.client.delete(`/tags/${tag}`)).status).toBe(204)
    const reloaded = await luca.client.get(`/tasks/${task.id}`)
    expect(reloaded.body.color).toBeNull()
    expect(reloaded.body.tagIds).toEqual([])
  })
})

describe('Unteraufgaben', () => {
  it('legt eine Unteraufgabe an und zaehlt sie am Elternteil', async () => {
    const parent = await newTask(luca, { title: 'Umzug' })
    await newTask(luca, { title: 'Kisten kaufen', parentTaskId: parent.id })

    const reloaded = await luca.client.get(`/tasks/${parent.id}`)
    expect(reloaded.body.subtaskCount).toBe(1)
    expect(reloaded.body.openSubtaskCount).toBe(1)

    const subtasks = await luca.client.get(`/tasks/${parent.id}/subtasks`)
    expect(subtasks.body).toHaveLength(1)
    expect(subtasks.body[0].title).toBe('Kisten kaufen')
  })

  it('erlaubt nur eine Ebene', async () => {
    const parent = await newTask(luca, { title: 'Eltern' })
    const child = await newTask(luca, { title: 'Kind', parentTaskId: parent.id })

    const grandchild = await luca.client.post('/tasks', {
      title: 'Enkel',
      parentTaskId: child.id,
    })
    expect(grandchild.status).toBe(409)
  })

  it('laesst eine Aufgabe mit Kindern nicht selbst zur Unteraufgabe werden', async () => {
    const parent = await newTask(luca, { title: 'Eltern' })
    await newTask(luca, { title: 'Kind', parentTaskId: parent.id })
    const other = await newTask(luca, { title: 'Anderer' })

    const response = await luca.client.patch(`/tasks/${parent.id}`, { parentTaskId: other.id })
    expect(response.status).toBe(409)
  })

  it('findet eine Elternaufgabe aus einem fremden Mandanten nicht', async () => {
    const partner = await inviteUser(harness, luca)
    const fremd = await newTask(partner, { title: 'Fremde Eltern' })

    const response = await luca.client.post('/tasks', {
      title: 'Kind woanders',
      parentTaskId: fremd.id,
    })
    expect(response.status).toBe(404)

    const own = await newTask(luca, { title: 'Eigenes Kind' })
    const moved = await luca.client.patch(`/tasks/${own.id}`, { parentTaskId: fremd.id })
    expect(moved.status).toBe(404)
  })
})

describe('Abschliessen', () => {
  it('setzt den ersten DONE-Status und den Abschlusszeitpunkt', async () => {
    const task = await newTask(luca)
    const response = await luca.client.post(`/tasks/${task.id}/complete`, {})
    expect(response.status).toBe(201)
    expect(response.body.statusCategory).toBe('DONE')
    expect(response.body.completedAt).toBeTruthy()
    expect(response.body.isOverdue).toBe(false)
  })

  it('nimmt die Ist-Dauer entgegen', async () => {
    const task = await newTask(luca, { estimatedDurationMinutes: 60 })
    const response = await luca.client.post(`/tasks/${task.id}/complete`, {
      actualDurationMinutes: 95,
    })
    expect(response.body.actualDurationMinutes).toBe(95)
    // Die Schaetzung bleibt daneben stehen - sonst waere die spaetere
    // Auswertung der Schaetzgenauigkeit unmoeglich.
    expect(response.body.estimatedDurationMinutes).toBe(60)
  })

  it('fragt bei offenen Unteraufgaben nach, statt still mitzuschliessen', async () => {
    const parent = await newTask(luca, { title: 'Eltern' })
    await newTask(luca, { title: 'Kind A', parentTaskId: parent.id })
    await newTask(luca, { title: 'Kind B', parentTaskId: parent.id })

    const refused = await luca.client.post(`/tasks/${parent.id}/complete`, {})
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('OPEN_SUBTASKS')
    expect(refused.body.openSubtaskCount).toBe(2)

    const confirmed = await luca.client.post(`/tasks/${parent.id}/complete`, {
      completeSubtasks: true,
    })
    expect(confirmed.status).toBe(201)
    expect(confirmed.body.openSubtaskCount).toBe(0)

    const subtasks = await luca.client.get(`/tasks/${parent.id}/subtasks`)
    expect(
      (subtasks.body as Array<{ statusCategory: string }>).every(
        (s) => s.statusCategory === 'DONE',
      ),
    ).toBe(true)
  })

  it('protokolliert die Ist-Dauer im Verlauf', async () => {
    const task = await newTask(luca, { estimatedDurationMinutes: 60 })
    await luca.client.post(`/tasks/${task.id}/complete`, { actualDurationMinutes: 95 })

    const activity = await luca.client.get(`/tasks/${task.id}/activity`)
    const entry = (
      activity.body as Array<{ action: string; changes: { field: string; to: unknown }[] | null }>
    ).find((e) => e.action === 'completed')
    expect(entry?.changes).toEqual([{ field: 'actualDurationMinutes', from: null, to: 95 }])
  })

  it('oeffnet eine Aufgabe wieder', async () => {
    const task = await newTask(luca)
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    const reopened = await luca.client.post(`/tasks/${task.id}/reopen`)
    expect(reopened.body.statusCategory).toBe('OPEN')
    expect(reopened.body.completedAt).toBeNull()
  })

  // Wiedereroeffnen loescht die Messung nicht: sie ist der Vorschlag, mit dem
  // das Feld beim naechsten Abhaken vorbelegt wird - so laesst sich ein
  // Vertipper korrigieren, ohne ihn neu zu erraten.
  it('behaelt die Ist-Dauer ueber das Wiedereroeffnen hinweg', async () => {
    const task = await newTask(luca, { estimatedDurationMinutes: 60 })
    await luca.client.post(`/tasks/${task.id}/complete`, { actualDurationMinutes: 95 })

    const reopened = await luca.client.post(`/tasks/${task.id}/reopen`)
    expect(reopened.body.actualDurationMinutes).toBe(95)

    const again = await luca.client.post(`/tasks/${task.id}/complete`, {
      actualDurationMinutes: 80,
    })
    expect(again.body.actualDurationMinutes).toBe(80)
  })
})

describe('Abhaengigkeiten und Statussperre', () => {
  it('kennzeichnet beide Richtungen', async () => {
    const a = await newTask(luca, { title: 'Offerte einholen' })
    const b = await newTask(luca, { title: 'Auftrag erteilen' })

    const response = await luca.client.post(`/tasks/${b.id}/dependencies`, {
      blockedByTaskId: a.id,
    })
    expect(response.status).toBe(201)
    expect(response.body.blockedBy).toHaveLength(1)
    expect(response.body.blockedBy[0].title).toBe('Offerte einholen')

    const blocker = await luca.client.get(`/tasks/${a.id}`)
    expect(blocker.body.blocks).toHaveLength(1)
    expect(blocker.body.blocks[0].title).toBe('Auftrag erteilen')
  })

  it('sperrt den Wechsel auf Aktiv und Erledigt, solange der Blocker offen ist', async () => {
    const a = await newTask(luca, { title: 'Blocker' })
    const b = await newTask(luca, { title: 'Blockiert' })
    await luca.client.post(`/tasks/${b.id}/dependencies`, { blockedByTaskId: a.id })

    const active = await luca.client.patch(`/tasks/${b.id}`, { statusId: status.ACTIVE!.id })
    expect(active.status).toBe(409)
    expect(active.body.code).toBe('BLOCKED_BY_DEPENDENCY')

    const completed = await luca.client.post(`/tasks/${b.id}/complete`, {})
    expect(completed.status).toBe(409)
  })

  it('laesst den Rueckweg in offene Kategorien immer zu', async () => {
    const a = await newTask(luca, { title: 'Blocker' })
    const b = await newTask(luca, { title: 'Blockiert' })
    await luca.client.post(`/tasks/${b.id}/dependencies`, { blockedByTaskId: a.id })

    // Eine blockierte Aufgabe auf "Blockiert" zu setzen darf nie scheitern.
    const blocked = await luca.client.patch(`/tasks/${b.id}`, { statusId: status.BLOCKED!.id })
    expect(blocked.status).toBe(200)
  })

  it('gibt die Sperre frei, sobald der Blocker erledigt ist', async () => {
    const a = await newTask(luca, { title: 'Blocker' })
    const b = await newTask(luca, { title: 'Blockiert' })
    await luca.client.post(`/tasks/${b.id}/dependencies`, { blockedByTaskId: a.id })

    await luca.client.post(`/tasks/${a.id}/complete`, {})
    const completed = await luca.client.post(`/tasks/${b.id}/complete`, {})
    expect(completed.status).toBe(201)
  })

  it('laesst die Sperre bewusst uebergehen', async () => {
    const a = await newTask(luca, { title: 'Blocker' })
    const b = await newTask(luca, { title: 'Blockiert' })
    await luca.client.post(`/tasks/${b.id}/dependencies`, { blockedByTaskId: a.id })

    const forced = await luca.client.post(`/tasks/${b.id}/complete`, {
      overrideDependencyLock: true,
    })
    expect(forced.status).toBe(201)
  })

  it('verhindert einen Kreis und benennt ihn mit Titeln', async () => {
    const a = await newTask(luca, { title: 'Offerte einholen' })
    const b = await newTask(luca, { title: 'Auftrag erteilen' })
    await luca.client.post(`/tasks/${b.id}/dependencies`, { blockedByTaskId: a.id })

    const cycle = await luca.client.post(`/tasks/${a.id}/dependencies`, { blockedByTaskId: b.id })
    expect(cycle.status).toBe(409)
    expect(String(cycle.body.message)).toContain('Offerte einholen')
    expect(String(cycle.body.message)).toContain('Auftrag erteilen')
  })

  it('verhindert einen Kreis ueber drei Aufgaben', async () => {
    const a = await newTask(luca, { title: 'A' })
    const b = await newTask(luca, { title: 'B' })
    const c = await newTask(luca, { title: 'C' })
    await luca.client.post(`/tasks/${a.id}/dependencies`, { blockedByTaskId: b.id })
    await luca.client.post(`/tasks/${b.id}/dependencies`, { blockedByTaskId: c.id })

    const cycle = await luca.client.post(`/tasks/${c.id}/dependencies`, { blockedByTaskId: a.id })
    expect(cycle.status).toBe(409)
  })

  it('entfernt eine Abhaengigkeit wieder', async () => {
    const a = await newTask(luca, { title: 'Blocker' })
    const b = await newTask(luca, { title: 'Blockiert' })
    await luca.client.post(`/tasks/${b.id}/dependencies`, { blockedByTaskId: a.id })

    const removed = await luca.client.delete(`/tasks/${b.id}/dependencies/${a.id}`)
    expect(removed.status).toBe(200)
    expect(removed.body.blockedBy).toHaveLength(0)
  })
})

describe('Status-Set des Mandanten', () => {
  /** Das aktuelle Set, als Eingabe fuer PUT /status-set aufbereitet. */
  async function currentSet() {
    const response = await luca.client.get('/status-set')
    expect(response.status).toBe(200)
    return response.body as {
      name: string
      statuses: Array<{ id: string; name: string; color: string; category: string }>
    }
  }

  it('bildet Aufgaben eines entfernten Status ueber die Kategorie ab', async () => {
    const task = await newTask(luca)
    await luca.client.patch(`/tasks/${task.id}`, { statusId: status.ACTIVE!.id })

    // Der bisherige ACTIVE-Status faellt weg, ein neuer mit anderem Namen kommt.
    const set = await currentSet()
    const replaced = await luca.client.put('/status-set', {
      name: set.name,
      statuses: [
        ...set.statuses
          .filter((s) => s.category !== 'ACTIVE')
          .map(({ id, name, color, category }) => ({ id, name, color, category })),
        { name: 'Laeuft', color: '#3B82F6', category: 'ACTIVE' },
      ],
    })
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200)

    const moved = await luca.client.get(`/tasks/${task.id}`)
    // Der Name unterscheidet sich, die Kategorie bleibt erhalten.
    expect(moved.body.statusName).toBe('Laeuft')
    expect(moved.body.statusCategory).toBe('ACTIVE')
    expect(moved.body.statusId).not.toBe(status.ACTIVE!.id)
  })

  it('faellt auf einen OPEN-Status zurueck, wenn die Kategorie wegfaellt', async () => {
    const task = await newTask(luca)
    await luca.client.patch(`/tasks/${task.id}`, { statusId: status.BLOCKED!.id })

    const replaced = await luca.client.put('/status-set', {
      name: 'Minimal',
      statuses: [
        { name: 'Zu tun', color: '#94A3B8', category: 'OPEN' },
        { name: 'Fertig', color: '#22C55E', category: 'DONE' },
      ],
    })
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200)

    const moved = await luca.client.get(`/tasks/${task.id}`)
    expect(moved.body.statusCategory).toBe('OPEN')
    expect(moved.body.statusName).toBe('Zu tun')
  })

  it('lehnt einen Status aus dem Set eines fremden Mandanten ab', async () => {
    const partner = await inviteUser(harness, luca)
    const fremderStatus = (await statusesOf(partner)).OPEN!.id

    const task = await newTask(luca)
    const response = await luca.client.patch(`/tasks/${task.id}`, { statusId: fremderStatus })
    expect(response.status).toBe(400)

    const created = await luca.client.post('/tasks', { title: 'Fremd', statusId: fremderStatus })
    expect(created.status).toBe(400)
  })
})

describe('Filter und Suche', () => {
  it('blendet erledigte Aufgaben standardmaessig aus', async () => {
    const done = await newTask(luca, { title: 'Erledigt' })
    await newTask(luca, { title: 'Offen' })
    await luca.client.post(`/tasks/${done.id}/complete`, {})

    const standard = await luca.client.get('/tasks')
    expect(standard.body.items.map((t: { title: string }) => t.title)).toEqual(['Offen'])

    const filter = encodeURIComponent(JSON.stringify({ includeCompleted: true }))
    const all = await luca.client.get(`/tasks?filter=${filter}`)
    expect(all.body.items).toHaveLength(2)
  })

  it('findet ueber Umlaut und Wortstamm', async () => {
    await newTask(luca, { title: 'Türgriff für die Küche bestellen' })
    await newTask(luca, { title: 'Etwas anderes' })

    for (const query of ['Turgriff', 'bestellen', 'küche']) {
      const filter = encodeURIComponent(JSON.stringify({ query }))
      const response = await luca.client.get(`/tasks?filter=${filter}`)
      expect(response.body.items, query).toHaveLength(1)
    }
  })

  it('findet Wortanfaenge und Wortteile im Titel', async () => {
    await newTask(luca, { title: 'Paket abholen (Zzprobeladen)' })
    await newTask(luca, { title: '50% Rabatt nutzen' })
    await newTask(luca, { title: '500 Franken einzahlen' })

    const titles = async (query: string): Promise<string[]> => {
      const filter = encodeURIComponent(JSON.stringify({ query }))
      const response = await luca.client.get(`/tasks?filter=${filter}`)
      return response.body.items.map((t: { title: string }) => t.title)
    }
    expect(await titles('zzprobe')).toEqual(['Paket abholen (Zzprobeladen)'])
    expect(await titles('probelad')).toEqual(['Paket abholen (Zzprobeladen)'])
    // Das Prozentzeichen ist ein Zeichen wie jedes andere, kein Platzhalter.
    expect(await titles('50%')).toEqual(['50% Rabatt nutzen'])
  })

  it('findet eine Aufgabe ueber den Text ihres Kommentars', async () => {
    const task = await newTask(luca, { title: 'Unauffaellig' })
    await harness.dataSource.query(
      `INSERT INTO comments (workspace_id, entity_type, entity_id, author_user_id, body_md)
       VALUES ($1, 'TASK', $2, $3, $4)`,
      [luca.workspaceId, task.id, luca.userId, 'Rückruf beim Zahnarzt vereinbaren'],
    )

    const filter = encodeURIComponent(JSON.stringify({ query: 'Zahnarzt' }))
    const response = await luca.client.get(`/tasks?filter=${filter}`)
    expect(response.body.items).toHaveLength(1)
    expect(response.body.items[0].id).toBe(task.id)
  })

  it('sortiert nach Deadline mit Aufgaben ohne Deadline am Ende', async () => {
    await newTask(luca, { title: 'Ohne Deadline' })
    await newTask(luca, { title: 'Spaet', latestEndAt: '2026-12-01T00:00:00.000Z' })
    await newTask(luca, { title: 'Frueh', latestEndAt: '2026-09-05T00:00:00.000Z' })

    const filter = encodeURIComponent(JSON.stringify({ sort: 'dueDate' }))
    const response = await luca.client.get(`/tasks?filter=${filter}`)
    expect(response.body.items.map((t: { title: string }) => t.title)).toEqual([
      'Frueh',
      'Spaet',
      'Ohne Deadline',
    ])
  })

  // Seit dem Aufräumen (A1) gibt es die Spalte nicht mehr: Eine mitgeschickte
  // Priorität (altes Gerät) fällt als unbekanntes Feld weg, ein alter
  // Prioritätsfilter ebenso; die eigene Reihenfolge gilt.
  it('streift eine alte Priorität ab und ordnet in eigener Reihenfolge', async () => {
    await newTask(luca, { title: 'Erste' })
    const urgent = await newTask(luca, { title: 'Zweite', priority: 'URGENT' })
    await newTask(luca, { title: 'Dritte', priority: 'MEDIUM' })
    // Das unbekannte Feld fällt weg: weder Antwort noch Spalte kennen es.
    expect(urgent).not.toHaveProperty('priority')
    const [column] = await harness.dataSource.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'tasks' AND column_name = 'priority'`,
    )
    expect(column).toBeUndefined()

    const filter = encodeURIComponent(JSON.stringify({ sort: 'manual', priorities: ['HIGH'] }))
    const response = await luca.client.get(`/tasks?filter=${filter}`)
    expect(response.body.items.map((t: { title: string }) => t.title)).toEqual([
      'Erste',
      'Zweite',
      'Dritte',
    ])
    // «Nach Priorität» gibt es nicht mehr: ein kaputter Filter gilt als leerer
    // Filter (eigene Reihenfolge); alte Adressen liest das Gerät schon selbst um.
    const old = encodeURIComponent(JSON.stringify({ sort: 'priority', query: 'Zweite' }))
    const legacy = await luca.client.get(`/tasks?filter=${old}`)
    expect(legacy.status).toBe(200)
    expect(legacy.body.total).toBe(3)
  })

  it('markiert ueberfaellige Aufgaben und filtert danach', async () => {
    await newTask(luca, { title: 'Ueberfaellig', latestEndAt: '2020-01-01T00:00:00.000Z' })
    await newTask(luca, { title: 'Kuenftig', latestEndAt: '2099-01-01T00:00:00.000Z' })

    const filter = encodeURIComponent(JSON.stringify({ onlyOverdue: true }))
    const response = await luca.client.get(`/tasks?filter=${filter}`)
    expect(response.body.items).toHaveLength(1)
    expect(response.body.items[0].title).toBe('Ueberfaellig')
    expect(response.body.items[0].isOverdue).toBe(true)
  })

  it('liefert mit onlyUndated genau die Aufgaben ohne jedes Datum', async () => {
    const ohne = await newTask(luca, { title: 'Ohne Datum', estimatedDurationMinutes: 30 })
    await newTask(luca, { title: 'Fruehestens', earliestStartAt: '2026-09-01T00:00:00.000Z' })
    await newTask(luca, { title: 'Spaetestens', latestStartAt: '2026-09-10T00:00:00.000Z' })
    await newTask(luca, { title: 'Deadline', latestEndAt: '2026-09-30T00:00:00.000Z' })

    const filter = encodeURIComponent(JSON.stringify({ onlyUndated: true }))
    const response = await luca.client.get(`/tasks?filter=${filter}`)
    expect(response.status).toBe(200)
    // Die geschaetzte Dauer ist kein Datum — sie sagt nichts ueber das Wann.
    expect(response.body.items.map((t: { id: string }) => t.id)).toEqual([ohne.id])
    expect(response.body.total).toBe(1)

    // Ohne den Schalter sind alle vier da.
    const off = encodeURIComponent(JSON.stringify({ onlyUndated: false }))
    expect((await luca.client.get(`/tasks?filter=${off}`)).body.items).toHaveLength(4)
  })

  it('verbindet onlyUndated mit den uebrigen Filtern', async () => {
    const tag = await createTag(luca, { name: 'Telefon' })
    await newTask(luca, { title: 'Undatiert mit Tag', tagIds: [tag], estimatedDurationMinutes: 20 })
    await newTask(luca, { title: 'Undatiert Garage', estimatedDurationMinutes: 20 })
    await newTask(luca, {
      title: 'Datiert mit Tag',
      tagIds: [tag],
      latestEndAt: '2026-09-30T00:00:00.000Z',
    })
    await newTask(luca, { title: 'Datiert Garage', earliestStartAt: '2026-09-01T00:00:00.000Z' })
    const erledigt = await newTask(luca, { title: 'Undatiert erledigt', tagIds: [tag] })
    await luca.client.post(`/tasks/${erledigt.id}/complete`, {})

    const titles = async (filter: Record<string, unknown>) => {
      const encoded = encodeURIComponent(JSON.stringify({ onlyUndated: true, ...filter }))
      const response = await luca.client.get(`/tasks?filter=${encoded}`)
      expect(response.status).toBe(200)
      return (response.body.items as Array<{ title: string }>).map((t) => t.title).sort()
    }

    expect(await titles({ tagIds: [tag] })).toEqual(['Undatiert mit Tag'])
    expect(await titles({ tagIds: [tag], includeCompleted: true })).toEqual([
      'Undatiert erledigt',
      'Undatiert mit Tag',
    ])
    expect(await titles({ query: 'Garage' })).toEqual(['Undatiert Garage'])
    // Ein Faelligkeitsfenster verlangt eine Deadline — zusammen bleibt nichts.
    expect(await titles({ dueFrom: '2026-01-01T00:00:00.000Z' })).toEqual([])
  })

  it('zaehlt eine Aufgabe nach dem Entfernen ihrer Daten wieder als undatiert', async () => {
    const task = await newTask(luca, {
      title: 'Wird frei',
      latestEndAt: '2026-09-30T00:00:00.000Z',
    })
    const filter = encodeURIComponent(JSON.stringify({ onlyUndated: true }))
    expect((await luca.client.get(`/tasks?filter=${filter}`)).body.items).toHaveLength(0)

    await luca.client.patch(`/tasks/${task.id}`, { latestEndAt: null })
    expect((await luca.client.get(`/tasks?filter=${filter}`)).body.items).toHaveLength(1)
  })

  it('faellt bei kaputtem Filter auf den leeren Filter zurueck', async () => {
    await newTask(luca, { title: 'Da' })
    const response = await luca.client.get('/tasks?filter=%7Bkaputt')
    expect(response.status).toBe(200)
    expect(response.body.items).toHaveLength(1)
  })
})

describe('Mandantentrennung', () => {
  it('zeigt und aendert keine Aufgaben eines fremden Mandanten', async () => {
    const partner = await inviteUser(harness, luca)
    const task = await newTask(luca, { title: 'Lucas Aufgabe' })
    const own = await newTask(partner, { title: 'Eigene' })

    // 404 statt 403: schon die Existenz ist eine Information.
    expect((await partner.client.get(`/tasks/${task.id}`)).status).toBe(404)
    expect((await partner.client.get(`/tasks/${task.id}/subtasks`)).status).toBe(404)
    expect((await partner.client.patch(`/tasks/${task.id}`, { title: 'Geklaut' })).status).toBe(404)
    expect((await partner.client.post(`/tasks/${task.id}/complete`, {})).status).toBe(404)
    expect((await partner.client.post(`/tasks/${task.id}/reopen`)).status).toBe(404)
    expect((await partner.client.delete(`/tasks/${task.id}`)).status).toBe(404)
    expect(
      (await partner.client.post(`/tasks/${own.id}/dependencies`, { blockedByTaskId: task.id }))
        .status,
    ).toBe(404)
    expect(
      (await partner.client.post(`/tasks/${task.id}/dependencies`, { blockedByTaskId: own.id }))
        .status,
    ).toBe(404)

    const reloaded = await luca.client.get(`/tasks/${task.id}`)
    expect(reloaded.body.title).toBe('Lucas Aufgabe')
    expect(reloaded.body.statusCategory).toBe('OPEN')
  })

  it('nimmt fremde Aufgaben nicht in die eigene Liste auf', async () => {
    const partner = await inviteUser(harness, luca)
    await newTask(luca, { title: 'Lucas Aufgabe' })
    await newTask(partner, { title: 'Partners Aufgabe' })

    const response = await partner.client.get('/tasks')
    expect(response.body.items.map((t: { title: string }) => t.title)).toEqual(['Partners Aufgabe'])
    expect(response.body.total).toBe(1)

    // Auch die Volltextsuche schaut nicht ueber den Zaun.
    const filter = encodeURIComponent(JSON.stringify({ query: 'Lucas' }))
    expect((await partner.client.get(`/tasks?filter=${filter}`)).body.items).toHaveLength(0)
  })

  // Zuständig sein kann nur, wer Mitglied des Mandanten ist — sonst verriete
  // die Antwort den Anzeigenamen einer Person aus einem fremden Mandanten.
  it('weist eine zustaendige Person aus einem fremden Mandanten ab', async () => {
    const partner = await inviteUser(harness, luca)

    const created = await luca.client.post('/tasks', {
      title: 'Fremd zugewiesen',
      assigneeUserId: partner.userId,
    })
    expect(created.status).toBe(404)
    expect(JSON.stringify(created.body)).not.toContain(partner.displayName)

    const task = await newTask(luca)
    const updated = await luca.client.patch(`/tasks/${task.id}`, {
      assigneeUserId: partner.userId,
    })
    expect(updated.status).toBe(404)

    // Eine unbekannte Person ist ebenso wenig ein Serverfehler.
    const unknown = await luca.client.post('/tasks', {
      title: 'Niemand',
      assigneeUserId: '00000000-0000-0000-0000-000000000000',
    })
    expect(unknown.status).toBe(404)

    // Sich selbst zuweisen geht natuerlich.
    const self = await luca.client.patch(`/tasks/${task.id}`, { assigneeUserId: luca.userId })
    expect(self.status).toBe(200)
    expect(self.body.assigneeDisplayName).toBe('Luca')
  })

  it('laesst eine Person mit Leserecht lesen, aber nicht schreiben', async () => {
    const task = await newTask(luca, { title: 'Nur lesen' })
    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE workspace_id = $1 AND user_id = $2`,
      [luca.workspaceId, luca.userId],
    )

    expect((await luca.client.get('/tasks')).body.items).toHaveLength(1)
    expect((await luca.client.get(`/tasks/${task.id}`)).status).toBe(200)

    expect((await luca.client.post('/tasks', { title: 'Neu' })).status).toBe(403)
    expect((await luca.client.patch(`/tasks/${task.id}`, { title: 'Anders' })).status).toBe(403)
    expect((await luca.client.post(`/tasks/${task.id}/complete`, {})).status).toBe(403)
    expect((await luca.client.delete(`/tasks/${task.id}`)).status).toBe(403)

    const [row] = await harness.dataSource.query<Array<{ title: string; deleted_at: Date | null }>>(
      'SELECT title, deleted_at FROM tasks WHERE id = $1',
      [task.id],
    )
    expect(row).toEqual({ title: 'Nur lesen', deleted_at: null })
  })
})

describe('Papierkorb', () => {
  it('nimmt Unteraufgaben mit in den Papierkorb', async () => {
    const parent = await newTask(luca, { title: 'Eltern' })
    await newTask(luca, { title: 'Kind', parentTaskId: parent.id })

    expect((await luca.client.delete(`/tasks/${parent.id}`)).status).toBe(204)
    expect((await luca.client.get('/tasks')).body.items).toHaveLength(0)

    const rows = await harness.dataSource.query<Array<{ count: string }>>(
      'SELECT count(*) AS count FROM tasks WHERE deleted_at IS NOT NULL',
    )
    expect(Number(rows[0]!.count)).toBe(2)
  })
})

describe('Laden', () => {
  it('speichert den Laden, zeigt seinen Namen und filtert danach', async () => {
    const coop = await createShop(luca, 'Coop')
    const created = await newTask(luca, { title: 'Einkauf Coop', shopId: coop })
    expect(created).toMatchObject({
      shopId: coop,
      shopName: 'Coop',
      shopOpenItemCount: 0,
      shipmentCount: 0,
      deadlineLocked: false,
      deadlineLockLabel: null,
      planSlot: null,
    })
    const ohne = await newTask(luca, { title: 'Ohne Laden' })
    expect(ohne).toMatchObject({ shopId: null, shopName: null, shopOpenItemCount: null })

    const filtered = await luca.client.get(
      `/tasks?filter=${encodeURIComponent(JSON.stringify({ placeId: coop }))}`,
    )
    expect(filtered.body.items.map((t: { id: string }) => t.id)).toEqual([created.id])
    // Eine kaputte Id ist kein Fehler, nur kein Treffer.
    const kaputt = await luca.client.get(
      `/tasks?filter=${encodeURIComponent(JSON.stringify({ placeId: 'x' }))}`,
    )
    expect(kaputt.status).toBe(200)
    expect(kaputt.body.items).toEqual([])
  })

  it('unbekannter, fremder oder kaputter Laden → 404', async () => {
    const partner = await inviteUser(harness, luca)
    const fremd = await createShop(partner, 'Migros')
    for (const shopId of [fremd, '00000000-0000-4000-8000-000000000000', 'kein-laden']) {
      const response = await luca.client.post('/tasks', { title: 'x', shopId })
      expect(response.status).toBe(404)
      expect(response.body.message).toBe('Diesen Ort gibt es nicht.')
    }
    const task = await newTask(luca, { title: 'x' })
    expect((await luca.client.patch(`/tasks/${task.id}`, { shopId: fremd })).status).toBe(404)
  })

  it('Ladenwechsel steht mit Namen im Verlauf und zieht den Serienprototyp mit', async () => {
    const coop = await createShop(luca, 'Coop')
    const migros = await createShop(luca, 'Migros')
    const created = await newTask(luca, {
      title: 'Wocheneinkauf',
      shopId: coop,
      afterCompletion: { offset: { count: 1, unit: 'WEEK' }, dueOffsetDays: 0 },
    })
    const patched = await luca.client.patch(`/tasks/${created.id}`, { shopId: migros })
    expect(patched.status).toBe(200)
    expect(patched.body.shopName).toBe('Migros')

    const log = await harness.dataSource.query<Array<{ changes: unknown }>>(
      `SELECT changes FROM activity_log WHERE entity_id = $1 AND action = 'updated'`,
      [created.id],
    )
    // Namen statt Ids — sonst stünde eine UUID im Verlauf.
    expect(log[0]!.changes).toEqual([{ field: 'shopId', from: 'Coop', to: 'Migros' }])

    const [series] = await harness.dataSource.query<Array<{ shop: string }>>(
      `SELECT prototype->>'shopId' AS shop FROM recurrence_series WHERE id = $1`,
      [created.seriesId],
    )
    expect(series!.shop).toBe(migros)

    await luca.client.patch(`/tasks/${created.id}`, { shopId: null })
    const [after] = await harness.dataSource.query<Array<{ proto: Record<string, unknown> }>>(
      `SELECT prototype AS proto FROM recurrence_series WHERE id = $1`,
      [created.seriesId],
    )
    expect(after!.proto).toHaveProperty('shopId', null)
  })

  it('gelöschter Laden verschwindet aus DTO und Filter, Wiederherstellen verbindet wieder', async () => {
    const coop = await createShop(luca, 'Coop')
    const task = await newTask(luca, { title: 'Einkauf', shopId: coop })

    expect((await luca.client.delete(`/procurement/shops/${coop}`)).status).toBe(204)
    expect((await luca.client.get(`/tasks/${task.id}`)).body).toMatchObject({
      shopId: null,
      shopName: null,
      shopOpenItemCount: null,
    })
    const leer = await luca.client.get(
      `/tasks?filter=${encodeURIComponent(JSON.stringify({ placeId: coop }))}`,
    )
    expect(leer.body.items).toEqual([])

    expect((await luca.client.post(`/trash/shops/${coop}/restore`)).status).toBe(201)
    expect((await luca.client.get(`/tasks/${task.id}`)).body).toMatchObject({
      shopId: coop,
      shopName: 'Coop',
    })
  })

  it('Abschliessen samt Unteraufgaben erledigt die Pakete aller abgeschlossenen Aufgaben', async () => {
    const parent = await newTask(luca, { title: 'Gänge' })
    const child = await newTask(luca, { title: 'Zur Post', parentTaskId: parent.id })
    const a = await createShipment(luca, { direction: 'OUT', outKind: 'SEND', title: 'A' })
    const b = await createShipment(luca, { direction: 'OUT', outKind: 'SEND', title: 'B' })
    await luca.client.patch(`/procurement/shipments/${a.shipment.id}`, { taskId: parent.id })
    await luca.client.patch(`/procurement/shipments/${b.shipment.id}`, { taskId: child.id })

    const done = await luca.client.post(`/tasks/${parent.id}/complete`, { completeSubtasks: true })
    expect(done.status, JSON.stringify(done.body)).toBe(201)
    for (const id of [a.shipment.id, b.shipment.id]) {
      expect((await luca.client.get(`/procurement/shipments/${id}`)).body).toMatchObject({
        state: 'DONE',
        doneVia: 'TASK',
      })
    }

    expect((await luca.client.post(`/tasks/${parent.id}/reopen`)).status).toBeLessThan(300)
    expect((await luca.client.get(`/procurement/shipments/${a.shipment.id}`)).body.state).toBe(
      'TO_SEND',
    )
  })
})
