import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFirstUser, createTag, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * „X nach Erledigung" über die API.
 *
 * Der Kern ist die **Kette**: abhaken erzeugt genau einen Nachfolger, und
 * zweimal abhaken erzeugt keinen zweiten. Genau daran scheitern solche
 * Funktionen — ein Doppelklick, ein wiederholter Aufruf, und aus einer
 * Aufgabe werden zwei.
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

async function wiederkehrend(over: Record<string, unknown> = {}) {
  const response = await luca.client.post('/tasks', {
    title: 'Coiffeur-Termin abmachen',
    afterCompletion: { offset: { count: 6, unit: 'WEEK' }, dueOffsetDays: null },
    ...over,
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

async function offeneAufgaben(): Promise<
  Array<{ id: string; title: string; earliestStartAt: string | null }>
> {
  const response = await luca.client.get('/tasks')
  return (
    response.body.items as Array<{
      id: string
      title: string
      earliestStartAt: string | null
      completedAt: string | null
    }>
  ).filter((t) => t.completedAt === null)
}

describe('Anlegen', () => {
  it('hängt die Wiederholung an die Aufgabe', async () => {
    const task = await wiederkehrend()
    expect(task.afterCompletion).toEqual({ count: 6, unit: 'WEEK' })
    expect(task.recurrenceText).toBe('6 Wochen nach dem Abhaken')
    expect(task.seriesId).toBeTruthy()
  })

  it('lässt eine gewöhnliche Aufgabe ohne Wiederholung', async () => {
    const response = await luca.client.post('/tasks', { title: 'Einmalig' })
    expect(response.body.afterCompletion).toBeNull()
    expect(response.body.recurrenceText).toBeNull()
  })
})

describe('Abhaken', () => {
  it('erzeugt genau eine Folgeaufgabe', async () => {
    const task = await wiederkehrend()
    await luca.client.post(`/tasks/${task.id}/complete`, {})

    const offen = await offeneAufgaben()
    expect(offen).toHaveLength(1)
    expect(offen[0]!.title).toBe('Coiffeur-Termin abmachen')
    expect(offen[0]!.id).not.toBe(task.id)
    expect(offen[0]!.earliestStartAt).toBeTruthy()
  })

  // Der Eindeutigkeitsindex `ux_tasks_open_series_instance` traegt das:
  // zweimaliges Abhaken erzeugt zwei verschiedene Schluessel und liefe sonst
  // durch.
  it('erzeugt beim zweiten Abhaken keine zweite', async () => {
    const task = await wiederkehrend()
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    await luca.client.post(`/tasks/${task.id}/complete`, {})

    expect(await offeneAufgaben()).toHaveLength(1)
  })

  it('gibt der Folgeaufgabe eine Deadline, wenn eine gewünscht ist', async () => {
    const task = await wiederkehrend({
      afterCompletion: { offset: { count: 1, unit: 'WEEK' }, dueOffsetDays: 3 },
    })
    await luca.client.post(`/tasks/${task.id}/complete`, {})

    const offen = await offeneAufgaben()
    const nachfolger = await luca.client.get(`/tasks/${offen[0]!.id}`)
    expect(nachfolger.body.latestEndAt).toBeTruthy()
    // Vier Tage nach dem Beginn, weil die Grenze exklusiv ist.
    const start = new Date(nachfolger.body.earliestStartAt).getTime()
    const ende = new Date(nachfolger.body.latestEndAt).getTime()
    expect(Math.round((ende - start) / 86_400_000)).toBe(4)
  })

  it('erbt die Schätzung aus der Vorlage', async () => {
    const task = await wiederkehrend({ estimatedDurationMinutes: 30 })
    await luca.client.post(`/tasks/${task.id}/complete`, {})

    const offen = await offeneAufgaben()
    const nachfolger = await luca.client.get(`/tasks/${offen[0]!.id}`)
    expect(nachfolger.body).not.toHaveProperty('priority')
    expect(nachfolger.body.estimatedDurationMinutes).toBe(30)
    expect(nachfolger.body.afterCompletion).toEqual({ count: 6, unit: 'WEEK' })
  })

  // Tags ordnen und färben: ohne sie fiele der Nachfolger aus jeder
  // Tag-Ansicht und stünde grau im Kalender.
  it('übernimmt die Tags des Vorgängers — samt Farbe', async () => {
    const zebra = await createTag(luca, { name: 'Zebra', color: '#111111' })
    const apfel = await createTag(luca, { name: 'apfel', color: '#222222' })
    const task = await wiederkehrend({ tagIds: [zebra] })
    // Massgeblich ist der Stand beim Abhaken, nicht der beim Anlegen.
    await luca.client.patch(`/tasks/${task.id}`, { tagIds: [zebra, apfel] })
    await luca.client.post(`/tasks/${task.id}/complete`, {})

    const offen = await offeneAufgaben()
    expect(offen).toHaveLength(1)
    const nachfolger = await luca.client.get(`/tasks/${offen[0]!.id}`)
    expect([...nachfolger.body.tagIds].sort()).toEqual([zebra, apfel].sort())
    expect(nachfolger.body.color).toBe('#222222')

    // Kopiert, nicht geteilt: der Vorgänger behält seine Tags unverändert.
    const vorgaenger = await luca.client.get(`/tasks/${task.id}`)
    expect([...vorgaenger.body.tagIds].sort()).toEqual([zebra, apfel].sort())

    const tags = await luca.client.get('/tags')
    const counts = Object.fromEntries(
      (tags.body as Array<{ name: string; taskCount: number }>).map((t) => [t.name, t.taskCount]),
    )
    expect(counts).toEqual({ Zebra: 2, apfel: 2 })
  })

  it('lässt einen Nachfolger ohne Tags, wenn der Vorgänger keine hat', async () => {
    const task = await wiederkehrend()
    await luca.client.post(`/tasks/${task.id}/complete`, {})

    const offen = await offeneAufgaben()
    const nachfolger = await luca.client.get(`/tasks/${offen[0]!.id}`)
    expect(nachfolger.body.tagIds).toEqual([])
    expect(nachfolger.body.color).toBeNull()
  })

  it('erzeugt für eine gewöhnliche Aufgabe keinen Nachfolger', async () => {
    const response = await luca.client.post('/tasks', { title: 'Einmalig' })
    await luca.client.post(`/tasks/${response.body.id}/complete`, {})
    expect(await offeneAufgaben()).toHaveLength(0)
  })
})

/*
 * «6 Wochen nach dem Abhaken» ergibt am selben Tag für jede Instanz dasselbe
 * Datum. Das darf weder das Abhaken noch «Rückgängig» stören.
 */
describe('Mehrere Instanzen am selben Tag', () => {
  async function abhaken(id: string): Promise<void> {
    const response = await luca.client.post(`/tasks/${id}/complete`, {})
    expect(response.status, JSON.stringify(response.body)).toBe(201)
  }

  async function oeffnen(id: string): Promise<void> {
    const response = await luca.client.post(`/tasks/${id}/reopen`)
    expect(response.status, JSON.stringify(response.body)).toBe(201)
  }

  async function einzigeOffene() {
    const offen = await offeneAufgaben()
    expect(offen).toHaveLength(1)
    return offen[0]!
  }

  it('jedes Abhaken erzeugt genau eine Folgeaufgabe mit demselben Datum', async () => {
    const erste = await wiederkehrend()
    await abhaken(erste.id)
    const zweite = await einzigeOffene()
    await abhaken(zweite.id)
    const dritte = await einzigeOffene()
    await abhaken(dritte.id)
    const vierte = await einzigeOffene()

    expect(new Set([erste.id, zweite.id, dritte.id, vierte.id]).size).toBe(4)
    // Gezählt wird ab dem Abhaken, und das war jedes Mal heute.
    expect(dritte.earliestStartAt).toBe(zweite.earliestStartAt)
    expect(vierte.earliestStartAt).toBe(zweite.earliestStartAt)
  })

  it('«Rückgängig» an der zweiten Instanz: danach wieder genau eine Folgeaufgabe', async () => {
    const erste = await wiederkehrend()
    await abhaken(erste.id)
    const zweite = await einzigeOffene()
    await abhaken(zweite.id)

    await oeffnen(zweite.id)
    expect((await einzigeOffene()).id).toBe(zweite.id)
    await abhaken(zweite.id)
    expect((await einzigeOffene()).id).not.toBe(zweite.id)
  })

  it('«Rückgängig» an der ersten Instanz: danach wieder genau eine Folgeaufgabe', async () => {
    const erste = await wiederkehrend()
    await abhaken(erste.id)
    const zweite = await einzigeOffene()
    await abhaken(zweite.id)

    await oeffnen(erste.id)
    expect((await einzigeOffene()).id).toBe(erste.id)
    await abhaken(erste.id)
    expect([erste.id, zweite.id]).not.toContain((await einzigeOffene()).id)
  })

  it('eine erledigte Instanz kommt auch danach aus dem Papierkorb zurück', async () => {
    const erste = await wiederkehrend()
    await abhaken(erste.id)
    const zweite = await einzigeOffene()
    await abhaken(zweite.id)
    const dritte = await einzigeOffene()

    // Während die zweite im Papierkorb liegt, entsteht eine weitere.
    expect((await luca.client.delete(`/tasks/${zweite.id}`)).status).toBe(204)
    await abhaken(dritte.id)
    const vierte = await einzigeOffene()
    const zurueck = await luca.client.post(`/trash/tasks/${zweite.id}/restore`)
    expect(zurueck.status, JSON.stringify(zurueck.body)).toBe(201)
    expect((await einzigeOffene()).id).toBe(vierte.id)
  })
})

describe('Wieder öffnen', () => {
  // Der Klick bedeutet „doch noch nicht fertig" und soll nicht nebenbei eine
  // zweite offene Aufgabe hinterlassen.
  it('räumt einen unberührten Nachfolger weg', async () => {
    const task = await wiederkehrend()
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    await luca.client.post(`/tasks/${task.id}/reopen`)

    const offen = await offeneAufgaben()
    expect(offen).toHaveLength(1)
    expect(offen[0]!.id).toBe(task.id)
  })

  it('ergibt nach Abhaken, Öffnen und erneutem Abhaken genau eine Folgeaufgabe', async () => {
    const task = await wiederkehrend()
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    await luca.client.post(`/tasks/${task.id}/reopen`)
    await luca.client.post(`/tasks/${task.id}/complete`, {})

    expect(await offeneAufgaben()).toHaveLength(1)
  })

  /*
   * Der Konflikt, den es hier wirklich gibt.
   *
   * Wer am Nachfolger schon geplant hat, soll ihn nicht durch einen Klick
   * verlieren. Beide offen stehen lassen geht aber auch nicht: eine
   * wiederkehrende Aufgabe hat genau eine offene Instanz, und der
   * Eindeutigkeitsindex haelt das fest. Also die Absage — mit dem Hinweis,
   * was zu tun ist.
   */
  it('verweigert das Öffnen, wenn der Nachfolger schon verplant ist', async () => {
    const task = await wiederkehrend()
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    const offen = await offeneAufgaben()
    const nachfolger = offen[0]!.id

    await luca.client.post('/time-blocks', {
      taskId: nachfolger,
      startsAt: '2026-09-01T09:00:00+02:00',
      endsAt: '2026-09-01T10:00:00+02:00',
    })
    const response = await luca.client.post(`/tasks/${task.id}/reopen`)
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('SUCCESSOR_IN_USE')

    // Beide bleiben, wie sie waren: der Nachfolger offen, das Original erledigt.
    expect((await offeneAufgaben()).map((t) => t.id)).toEqual([nachfolger])
  })

  it('öffnet wieder, sobald der Nachfolger weg ist', async () => {
    const task = await wiederkehrend()
    await luca.client.post(`/tasks/${task.id}/complete`, {})
    const nachfolger = (await offeneAufgaben())[0]!.id

    await luca.client.post('/time-blocks', {
      taskId: nachfolger,
      startsAt: '2026-09-01T09:00:00+02:00',
      endsAt: '2026-09-01T10:00:00+02:00',
    })
    await luca.client.delete(`/tasks/${nachfolger}`)

    expect((await luca.client.post(`/tasks/${task.id}/reopen`)).status).toBe(201)
    expect((await offeneAufgaben()).map((t) => t.id)).toEqual([task.id])
  })
})

describe('Ändern', () => {
  it('schaltet die Wiederholung nachträglich ein', async () => {
    const response = await luca.client.post('/tasks', { title: 'Zuerst einmalig' })
    const geaendert = await luca.client.patch(`/tasks/${response.body.id}`, {
      afterCompletion: { offset: { count: 2, unit: 'MONTH' }, dueOffsetDays: null },
    })
    expect(geaendert.body.afterCompletion).toEqual({ count: 2, unit: 'MONTH' })
    expect(geaendert.body.recurrenceText).toBe('2 Monate nach dem Abhaken')
  })

  it('ändert den Abstand einer bestehenden Wiederholung', async () => {
    const task = await wiederkehrend()
    const geaendert = await luca.client.patch(`/tasks/${task.id}`, {
      afterCompletion: { offset: { count: 3, unit: 'MONTH' }, dueOffsetDays: null },
    })
    expect(geaendert.body.afterCompletion).toEqual({ count: 3, unit: 'MONTH' })
    expect(geaendert.body.seriesId).toBe(task.seriesId)
  })

  it('hebt die Wiederholung wieder auf', async () => {
    const task = await wiederkehrend()
    const geaendert = await luca.client.patch(`/tasks/${task.id}`, { afterCompletion: null })
    expect(geaendert.body.afterCompletion).toBeNull()
    expect(geaendert.body.seriesId).toBeNull()

    await luca.client.post(`/tasks/${task.id}/complete`, {})
    expect(await offeneAufgaben()).toHaveLength(0)
  })

  // Ohne die Unterscheidung „nicht mitgeschickt" gegen „ausdruecklich null"
  // loeschte jedes Speichern des Dialogs die Wiederholung.
  it('lässt die Wiederholung in Ruhe, wenn das Feld fehlt', async () => {
    const task = await wiederkehrend()
    const geaendert = await luca.client.patch(`/tasks/${task.id}`, { title: 'Nur der Titel' })
    expect(geaendert.body.afterCompletion).toEqual({ count: 6, unit: 'WEEK' })
  })
})
