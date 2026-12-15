import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { placeTask } from '../src/common/sort-order'
import { createFirstUser, statusesOf, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'
import { alleStroemeSchliessen, strom, type SseEvent } from './sse'

/**
 * Eigene Reihenfolge der Aufgaben (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * Paket R0): Anlegen unten, Umsortieren hinter/vor eine Aufgabe, Sperre,
 * Neuverteilung bei aufgebrauchter Lücke, Serien-Folgeaufgabe auf dem Platz
 * der Vorgängerin.
 */
let harness: ApiHarness
let luca: TestUser

beforeAll(async () => {
  harness = await startApiHarness()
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

async function newTask(title: string, body: Record<string, unknown> = {}) {
  const response = await luca.client.post('/tasks', { title, ...body })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body as { id: string; sortOrder: number; seriesId: string | null }
}

/** Die Titel der offenen Aufgaben oberster Ebene in eigener Reihenfolge. */
async function order(extra: Record<string, unknown> = {}): Promise<string[]> {
  const filter = JSON.stringify({ topLevelOnly: true, sort: 'manual', ...extra })
  const response = await luca.client.get(`/tasks?filter=${encodeURIComponent(filter)}`)
  expect(response.status).toBe(200)
  return (response.body.items as Array<{ title: string }>).map((task) => task.title)
}

async function move(id: string, body: Record<string, unknown>) {
  return luca.client.patch(`/tasks/${id}`, body)
}

describe('Anlegen', () => {
  it('hängt neue Aufgaben unten an', async () => {
    await newTask('A')
    await newTask('B')
    await newTask('C')
    expect(await order()).toEqual(['A', 'B', 'C'])
  })

  it('ordnet Unteraufgaben getrennt von der obersten Ebene', async () => {
    const parent = await newTask('Eltern')
    const one = await newTask('U1', { parentTaskId: parent.id })
    const two = await newTask('U2', { parentTaskId: parent.id })
    await newTask('Später')
    expect(one.sortOrder).toBeLessThan(two.sortOrder)
    const subtasks = await luca.client.get(`/tasks/${parent.id}/subtasks`)
    expect(subtasks.body.map((task: { title: string }) => task.title)).toEqual(['U1', 'U2'])
  })

  it('vergibt bei gleichzeitigem Anlegen nie denselben Platz', async () => {
    const created = await Promise.all(
      Array.from({ length: 8 }, (_, index) => newTask(`Parallel ${index}`)),
    )
    const orders = created.map((task) => task.sortOrder)
    expect(new Set(orders).size).toBe(orders.length)
  })
})

describe('Umsortieren', () => {
  it('setzt hinter eine Aufgabe, ganz nach oben, vor eine Aufgabe und ganz nach unten', async () => {
    const a = await newTask('A')
    const b = await newTask('B')
    const c = await newTask('C')

    expect((await move(c.id, { sortAfterTaskId: a.id })).status).toBe(200)
    expect(await order()).toEqual(['A', 'C', 'B'])

    await move(b.id, { sortAfterTaskId: null })
    expect(await order()).toEqual(['B', 'A', 'C'])

    await move(c.id, { sortBeforeTaskId: b.id })
    expect(await order()).toEqual(['C', 'B', 'A'])

    await move(c.id, { sortBeforeTaskId: null })
    expect(await order()).toEqual(['B', 'A', 'C'])
  })

  it('lehnt «hinter» und «vor» zugleich ab', async () => {
    const a = await newTask('A')
    const b = await newTask('B')
    const response = await move(a.id, { sortAfterTaskId: b.id, sortBeforeTaskId: b.id })
    expect(response.status).toBe(400)
  })

  it('findet eine Zielaufgabe aus einer anderen Gruppe nicht', async () => {
    const parent = await newTask('Eltern')
    const sub = await newTask('U', { parentTaskId: parent.id })
    const a = await newTask('A')
    expect((await move(a.id, { sortAfterTaskId: sub.id })).status).toBe(404)
    expect((await move(a.id, { sortAfterTaskId: a.id })).status).toBe(404)
    expect((await move(a.id, { sortBeforeTaskId: 'kein-uuid' })).status).toBe(404)
  })

  it('ändert beim Umsortieren weder updated_at noch den Verlauf', async () => {
    const a = await newTask('A')
    const b = await newTask('B')
    const [before] = await harness.dataSource.query<Array<{ updated_at: Date }>>(
      'SELECT updated_at FROM tasks WHERE id = $1',
      [b.id],
    )
    await move(b.id, { sortAfterTaskId: null })
    const [after] = await harness.dataSource.query<Array<{ updated_at: Date }>>(
      'SELECT updated_at FROM tasks WHERE id = $1',
      [b.id],
    )
    expect(after!.updated_at.getTime()).toBe(before!.updated_at.getTime())
    const [log] = await harness.dataSource.query<Array<{ count: string }>>(
      `SELECT count(*) AS count FROM activity_log WHERE entity_id = $1 AND action = 'updated'`,
      [b.id],
    )
    expect(Number(log!.count)).toBe(0)
    expect(await order()).toEqual(['B', 'A'])
    void a
  })

  it('meldet das Umsortieren live an die anderen Fenster', async () => {
    const a = await newTask('A')
    const b = await newTask('B')
    const s = await strom(harness, luca)
    await s.waitFor((event) => event.event === 'hello')
    await move(b.id, { sortAfterTaskId: null })
    await s.waitFor(
      (event: SseEvent) =>
        event.event === 'change' &&
        (event.data as { entity_id: string; op: string }).entity_id === b.id,
    )
    void a
  })

  it('ändert Status und Platz in einem Zug (Board)', async () => {
    const a = await newTask('A')
    const b = await newTask('B')
    const active = (await statusesOf(luca)).ACTIVE!
    const response = await move(b.id, { statusId: active.id, sortAfterTaskId: null })
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(response.body.statusId).toBe(active.id)
    expect(await order()).toEqual(['B', 'A'])
    void a
  })

  it('hängt beim Wechsel der Elternaufgabe ans Ende der neuen Gruppe', async () => {
    const parent = await newTask('Eltern')
    await newTask('U1', { parentTaskId: parent.id })
    const loose = await newTask('Lose')
    await move(loose.id, { parentTaskId: parent.id })
    const subtasks = await luca.client.get(`/tasks/${parent.id}/subtasks`)
    expect(subtasks.body.map((task: { title: string }) => task.title)).toEqual(['U1', 'Lose'])
  })

  it('springt in einer gefilterten Ansicht über die sichtbare Nachbarin', async () => {
    // Sichtbar (Suche «Garten»): G1, G2. Dazwischen unsichtbar: X.
    const g1 = await newTask('Garten 1')
    await newTask('X')
    const g2 = await newTask('Garten 2')
    // «Eins hoch» für G2 = vor die sichtbare Vorgängerin G1.
    await move(g2.id, { sortBeforeTaskId: g1.id })
    expect(await order()).toEqual(['Garten 2', 'Garten 1', 'X'])
    expect(await order({ query: 'Garten' })).toEqual(['Garten 2', 'Garten 1'])
  })
})

describe('Aufgebrauchte Lücke und Gleichstand', () => {
  it('verteilt die Gruppe neu statt mit 500 zu scheitern', async () => {
    const a = await newTask('A')
    const b = await newTask('B')
    const c = await newTask('C')
    await harness.dataSource.query(
      `UPDATE tasks SET sort_order = CASE id WHEN $1::uuid THEN 1000
                                            WHEN $2::uuid THEN 1000.0000001
                                            ELSE 5000 END
        WHERE workspace_id = $3`,
      [a.id, b.id, luca.workspaceId],
    )
    const response = await move(c.id, { sortAfterTaskId: a.id })
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(await order()).toEqual(['A', 'C', 'B'])
    const rows = await harness.dataSource.query<Array<{ sort_order: string }>>(
      `SELECT sort_order FROM tasks WHERE workspace_id = $1 ORDER BY sort_order`,
      [luca.workspaceId],
    )
    // Nach der Neuverteilung wieder grosse Abstände.
    expect(Number(rows[1]!.sort_order) - Number(rows[0]!.sort_order)).toBeGreaterThan(1)
  })

  it('ordnet einen Gleichstand eindeutig nach id und löst ihn beim Einfügen auf', async () => {
    const a = await newTask('A')
    const b = await newTask('B')
    const c = await newTask('C')
    await harness.dataSource.query(
      `UPDATE tasks SET sort_order = 1000 WHERE id = ANY($1::uuid[])`,
      [[a.id, b.id]],
    )
    const first = await order()
    expect(await order()).toEqual(first)
    const [lower] = [a.id, b.id].sort()
    const response = await move(c.id, { sortAfterTaskId: lower })
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    const after = await order()
    expect(after.indexOf('C')).toBe(1)
  })

  it('stellt aus dem Papierkorb an den alten Platz zurück, bei Gleichstand ans Ende', async () => {
    await newTask('A')
    const b = await newTask('B')
    const c = await newTask('C')
    // Ohne Gleichstand: alter Platz.
    expect((await luca.client.delete(`/tasks/${b.id}`)).status).toBeLessThan(300)
    expect((await luca.client.post(`/trash/tasks/${b.id}/restore`)).status).toBe(201)
    expect(await order()).toEqual(['A', 'B', 'C'])

    // Die letzte gelöscht, eine neue bekommt ihren Wert: zurückgeholt kommt
    // sie hinter die neue statt zufällig davor oder dahinter.
    expect((await luca.client.delete(`/tasks/${c.id}`)).status).toBeLessThan(300)
    const d = await newTask('D')
    expect(d.sortOrder).toBe(c.sortOrder)
    expect((await luca.client.post(`/trash/tasks/${c.id}/restore`)).status).toBe(201)
    expect(await order()).toEqual(['A', 'B', 'D', 'C'])
  })

  it('hält wiederholtes Einfügen in dieselbe Lücke aus', async () => {
    const a = await newTask('A')
    const x = await newTask('X')
    const y = await newTask('Y')
    await newTask('C')
    // X und Y abwechselnd direkt hinter A: die Lücke halbiert sich jedes Mal
    // und ist nach etwa 30 Zügen aufgebraucht.
    for (let round = 0; round < 46; round++) {
      const moved = round % 2 === 0 ? y : x
      const response = await move(moved.id, { sortAfterTaskId: a.id })
      expect(response.status, JSON.stringify(response.body)).toBe(200)
    }
    expect(await order()).toEqual(['A', 'X', 'Y', 'C'])
  })

  it('wartet bei gleichzeitigem Platzieren auf die Sperre der Gruppe', async () => {
    await newTask('A')
    const runner = harness.dataSource.createQueryRunner()
    await runner.connect()
    await runner.startTransaction()
    try {
      await placeTask(runner.manager, { workspaceId: luca.workspaceId, parentTaskId: null }, {})
      // Solange diese Transaktion die Sperre hält, wartet ein zweites Anlegen.
      let done = false
      const pending = newTask('B').then(() => {
        done = true
      })
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(done).toBe(false)
      await runner.commitTransaction()
      await pending
      expect(done).toBe(true)
    } finally {
      await runner.release()
    }
  })
})

describe('Serien-Folgeaufgabe', () => {
  const series = { afterCompletion: { offset: { count: 1, unit: 'WEEK' }, dueOffsetDays: null } }

  it('übernimmt den Platz der erledigten; die erledigte rückt ans Ende', async () => {
    await newTask('A')
    const blumen = await newTask('Blumen giessen', series)
    await newTask('C')

    const done = await luca.client.post(`/tasks/${blumen.id}/complete`, {})
    expect(done.status, JSON.stringify(done.body)).toBe(201)

    expect(await order()).toEqual(['A', 'Blumen giessen', 'C'])
    const all = await luca.client.get(
      `/tasks?filter=${encodeURIComponent(JSON.stringify({ topLevelOnly: true, includeCompleted: true }))}`,
    )
    const items = all.body.items as Array<{ id: string; title: string }>
    expect(items.map((task) => task.title)).toEqual(['A', 'Blumen giessen', 'C', 'Blumen giessen'])
    expect(items[3]!.id).toBe(blumen.id)
    expect(items[1]!.id).not.toBe(blumen.id)
  })

  it('gibt der wieder geöffneten Aufgabe ihren Platz zurück', async () => {
    await newTask('A')
    const blumen = await newTask('Blumen giessen', series)
    await newTask('C')
    await luca.client.post(`/tasks/${blumen.id}/complete`, {})
    const reopened = await luca.client.post(`/tasks/${blumen.id}/reopen`, {})
    expect(reopened.status, JSON.stringify(reopened.body)).toBe(201)
    expect(await order()).toEqual(['A', 'Blumen giessen', 'C'])
    const items = (await luca.client.get('/tasks')).body.items as Array<{ id: string }>
    expect(items[1]!.id).toBe(blumen.id)
  })

  it('zählt gelöschte Aufgaben und Unteraufgaben nicht mit', async () => {
    const parent = await newTask('Eltern')
    const blumen = await newTask('Blumen giessen', series)
    // Eine Unteraufgabe mit grossem Wert und eine gelöschte Aufgabe dürfen
    // den Platz am Ende nicht verschieben.
    const sub = await newTask('U', { parentTaskId: parent.id })
    const trashed = await newTask('Weg')
    await harness.dataSource.query(`UPDATE tasks SET sort_order = 999999 WHERE id = $1`, [sub.id])
    await harness.dataSource.query(`UPDATE tasks SET sort_order = 888888 WHERE id = $1`, [
      trashed.id,
    ])
    await luca.client.delete(`/tasks/${trashed.id}`)

    await luca.client.post(`/tasks/${blumen.id}/complete`, {})
    const [old] = await harness.dataSource.query<Array<{ sort_order: string }>>(
      `SELECT sort_order FROM tasks WHERE id = $1`,
      [blumen.id],
    )
    // Ende der obersten Ebene ohne Gelöschte: Eltern (1000) → 2000 wäre Blumen
    // selbst, also 1000 + 1000 = 2000 nach Ausschluss der Vorgängerin.
    expect(Number(old!.sort_order)).toBeLessThan(888888)
    expect(await order()).toEqual(['Eltern', 'Blumen giessen'])
  })

  it('lässt den Nachfolger nach einem Umsortieren unberührt (Wiederöffnen geht)', async () => {
    const blumen = await newTask('Blumen giessen', series)
    await newTask('B')
    await luca.client.post(`/tasks/${blumen.id}/complete`, {})
    const items = (await luca.client.get('/tasks')).body.items as Array<{
      id: string
      title: string
    }>
    const successor = items.find((task) => task.title === 'Blumen giessen')!
    await move(successor.id, { sortBeforeTaskId: null })
    const reopened = await luca.client.post(`/tasks/${blumen.id}/reopen`, {})
    expect(reopened.status, JSON.stringify(reopened.body)).toBe(201)
  })
})
