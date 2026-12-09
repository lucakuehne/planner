import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFirstUser, createShipment, createTag, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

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

async function newEvent(user: TestUser, body: Record<string, unknown>) {
  const response = await user.client.post('/events', { title: 'Termin', ...body })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

const timed = (start: string, end: string) => ({ startsAt: start, endsAt: end })

describe('Zeitgebundene Termine', () => {
  it('ist ohne Tag farblos und standardmaessig Geplant', async () => {
    const event = await newEvent(luca, {
      title: 'Coiffeur',
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
    })
    expect(event).not.toHaveProperty('projectId')
    expect(event.color).toBeNull()
    expect(event.tagIds).toEqual([])
    expect(event.status).toBe('PLANNED')
    expect(event.isAllDay).toBe(false)
    expect(event.startDate).toBeNull()
  })

  it('rechnet den Reisezeit-Puffer in die belegte Zeit ein', async () => {
    const event = await newEvent(luca, {
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
      travelBeforeMinutes: 30,
      travelAfterMinutes: 15,
    })
    expect(event.occupiesFrom).toBe('2026-09-03T07:30:00.000Z')
    expect(event.occupiesTo).toBe('2026-09-03T09:15:00.000Z')
  })

  it('findet Wortteile im Titel', async () => {
    await newEvent(luca, {
      title: 'Elternabend Primarschule',
      ...timed('2026-09-03T17:00:00.000Z', '2026-09-03T18:00:00.000Z'),
    })
    await newEvent(luca, {
      title: 'Coiffeur',
      ...timed('2026-09-04T08:00:00.000Z', '2026-09-04T09:00:00.000Z'),
    })
    const filter = encodeURIComponent(JSON.stringify({ query: 'primar' }))
    const response = await luca.client.get(`/events?filter=${filter}`)
    expect(response.status).toBe(200)
    expect(response.body.items.map((e: { title: string }) => e.title)).toEqual([
      'Elternabend Primarschule',
    ])
  })

  it('lehnt ein Ende vor dem Beginn ab', async () => {
    const response = await luca.client.post('/events', {
      title: 'Verdreht',
      ...timed('2026-09-03T09:00:00.000Z', '2026-09-03T08:00:00.000Z'),
    })
    expect(response.status).toBe(400)
  })

  it('lehnt Kalenderdaten an einem Termin mit Uhrzeit ab', async () => {
    const response = await luca.client.post('/events', {
      title: 'Gemischt',
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
      startDate: '2026-09-03',
    })
    expect(response.status).toBe(400)
  })

  it('lehnt einen unrealistischen Puffer ab', async () => {
    const response = await luca.client.post('/events', {
      title: 'Weite Anreise',
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
      travelBeforeMinutes: 24 * 60 + 1,
    })
    expect(response.status).toBe(400)
  })
})

describe('Ganztaegige und mehrtaegige Termine', () => {
  it('leitet Beginn und Ende aus den Kalenderdaten ab, Enddatum inklusiv', async () => {
    const event = await newEvent(luca, {
      title: 'Ferien',
      isAllDay: true,
      startDate: '2026-04-03',
      endDate: '2026-04-05',
    })
    expect(event.isAllDay).toBe(true)
    // Drei Tage, also 72 Stunden - das Enddatum gehoert dazu.
    const hours =
      (new Date(event.occupiesTo).getTime() - new Date(event.occupiesFrom).getTime()) / 3_600_000
    expect(hours).toBe(72)
  })

  it('rechnet ueber die Zeitumstellung mit echter verstrichener Zeit', async () => {
    // 29.03.2026 ist der Umstellungstag: dieser Tag hat nur 23 Stunden.
    const event = await newEvent(luca, {
      title: 'Umstellungstag',
      isAllDay: true,
      startDate: '2026-03-29',
    })
    const hours =
      (new Date(event.occupiesTo).getTime() - new Date(event.occupiesFrom).getTime()) / 3_600_000
    expect(hours).toBe(23)
  })

  it('nimmt bei fehlendem Enddatum den Starttag', async () => {
    const event = await newEvent(luca, {
      title: 'Geburtstag',
      isAllDay: true,
      startDate: '2026-09-03',
    })
    expect(event.endDate).toBe('2026-09-03')
  })

  it('ignoriert den Reisezeit-Puffer bei ganztaegigen Terminen', async () => {
    const event = await newEvent(luca, {
      title: 'Ganztags mit Anfahrt',
      isAllDay: true,
      startDate: '2026-09-03',
      travelBeforeMinutes: 60,
    })
    expect(event.travelBeforeMinutes).toBe(0)
  })

  it('lehnt ganztaegig ohne Startdatum ab', async () => {
    const response = await luca.client.post('/events', { title: 'Kaputt', isAllDay: true })
    expect(response.status).toBe(400)
  })

  it('lehnt ein Enddatum vor dem Startdatum ab', async () => {
    const response = await luca.client.post('/events', {
      title: 'Verdreht',
      isAllDay: true,
      startDate: '2026-09-05',
      endDate: '2026-09-03',
    })
    expect(response.status).toBe(400)
  })

  it('wechselt von ganztaegig zu zeitgebunden und leert dabei die Kalenderdaten', async () => {
    const event = await newEvent(luca, {
      title: 'Wechsel',
      isAllDay: true,
      startDate: '2026-09-03',
    })
    const updated = await luca.client.patch(`/events/${event.id}`, {
      isAllDay: false,
      startsAt: '2026-09-03T08:00:00.000Z',
      endsAt: '2026-09-03T09:00:00.000Z',
    })
    expect(updated.status).toBe(200)
    expect(updated.body.isAllDay).toBe(false)
    expect(updated.body.startDate).toBeNull()
  })
})

describe('Lebenszyklus', () => {
  it('kennt die vier Zustaende und haelt fest, wann der Endzustand gesetzt wurde', async () => {
    const event = await newEvent(luca, {
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
      status: 'PROVISIONAL',
    })
    expect(event.status).toBe('PROVISIONAL')
    expect(event.statusSetAt).toBeNull()

    const done = await luca.client.post(`/events/${event.id}/status`, { status: 'COMPLETED' })
    expect(done.body.status).toBe('COMPLETED')
    expect(done.body.statusSetAt).toBeTruthy()
  })

  it('erlaubt jeden Uebergang — auch direkt auf Durchgefuehrt', async () => {
    // Ein Termin muss direkt nacherfassbar sein, ohne vorher Geplant gewesen zu sein.
    const event = await newEvent(luca, {
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
      status: 'COMPLETED',
    })
    expect(event.status).toBe('COMPLETED')

    const back = await luca.client.post(`/events/${event.id}/status`, { status: 'PROVISIONAL' })
    expect(back.body.status).toBe('PROVISIONAL')
    expect(back.body.statusSetAt).toBeNull()
  })

  it('markiert vergangene Termine ohne nachgetragenen Ausgang', async () => {
    const past = await newEvent(luca, {
      title: 'Vergangen',
      ...timed('2020-01-01T08:00:00.000Z', '2020-01-01T09:00:00.000Z'),
    })
    expect(past.needsFollowUp).toBe(true)

    const done = await luca.client.post(`/events/${past.id}/status`, { status: 'COMPLETED' })
    expect(done.body.needsFollowUp).toBe(false)
  })
})

describe('Kalenderfenster', () => {
  it('liefert Termine, Faelligkeits-Chips und Tageskennzahlen in einer Antwort', async () => {
    await newEvent(luca, {
      title: 'Im Fenster',
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
    })
    await luca.client.post('/tasks', {
      title: 'Faellig am 3.',
      latestEndAt: '2026-09-03T00:00:00.000Z',
    })

    const response = await luca.client.get('/calendar/window?from=2026-09-01&to=2026-09-07')
    expect(response.status).toBe(200)
    expect(response.body.days).toHaveLength(7)
    expect(response.body.events).toHaveLength(1)
    expect(response.body.dueChips).toHaveLength(1)
    // Die Deadline ist die exklusive Grenze - der Chip gehoert auf den 3.,
    // den letzten Tag, an dem die Aufgabe zu erledigen ist.
    expect(response.body.dueChips[0].date).toBe('2026-09-03')
  })

  it('schliesst Termine ausserhalb des Fensters aus', async () => {
    await newEvent(luca, { ...timed('2026-10-01T08:00:00.000Z', '2026-10-01T09:00:00.000Z') })
    const response = await luca.client.get('/calendar/window?from=2026-09-01&to=2026-09-07')
    expect(response.body.events).toHaveLength(0)
  })

  it('zieht einen Termin ueber den Reisezeit-Puffer ins Fenster', async () => {
    // Der Termin selbst endet vor dem Fenster, sein Nachlauf ragt hinein.
    await newEvent(luca, {
      title: 'Knapp davor',
      ...timed('2026-08-31T21:00:00.000Z', '2026-08-31T21:50:00.000Z'),
      travelAfterMinutes: 30,
    })
    const response = await luca.client.get('/calendar/window?from=2026-09-01&to=2026-09-02')
    expect(response.body.events).toHaveLength(1)
  })

  it('rechnet die Belegung als Vereinigungsmenge, nicht als Summe', async () => {
    // Zwei Termine je 90 Minuten mit 30 Minuten Ueberschneidung: 150, nicht 180.
    await newEvent(luca, { ...timed('2026-09-03T07:00:00.000Z', '2026-09-03T08:30:00.000Z') })
    await newEvent(luca, { ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:30:00.000Z') })

    const response = await luca.client.get('/calendar/window?from=2026-09-03&to=2026-09-03')
    expect(response.body.days[0].occupiedMinutes).toBe(150)
  })

  it('schneidet mehrtaegige Termine an den Tagesgrenzen zu', async () => {
    // Di 22:00 bis Do 03:00 Ortszeit.
    await newEvent(luca, {
      title: 'Ueber Nacht',
      ...timed('2026-09-01T20:00:00.000Z', '2026-09-03T01:00:00.000Z'),
    })
    const response = await luca.client.get('/calendar/window?from=2026-09-01&to=2026-09-03')
    const minutes = (response.body.days as Array<{ occupiedMinutes: number }>).map(
      (day) => day.occupiedMinutes,
    )
    // Ein voller Tag belegt hoechstens 1440 Minuten - nicht die Gesamtdauer.
    expect(minutes).toEqual([120, 1440, 180])
  })

  it('zaehlt nicht durchgefuehrte Termine nicht in die Belegung', async () => {
    const event = await newEvent(luca, {
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T10:00:00.000Z'),
    })
    let response = await luca.client.get('/calendar/window?from=2026-09-03&to=2026-09-03')
    expect(response.body.days[0].occupiedMinutes).toBe(120)

    await luca.client.post(`/events/${event.id}/status`, { status: 'NOT_COMPLETED' })
    response = await luca.client.get('/calendar/window?from=2026-09-03&to=2026-09-03')
    expect(response.body.days[0].occupiedMinutes).toBe(0)
  })

  it('lehnt ein verdrehtes oder zu grosses Fenster ab', async () => {
    expect((await luca.client.get('/calendar/window?from=2026-09-30&to=2026-09-01')).status).toBe(
      400,
    )
    expect((await luca.client.get('/calendar/window?from=2026-01-01&to=2026-12-31')).status).toBe(
      400,
    )
    expect((await luca.client.get('/calendar/window?from=nonsens&to=2026-09-01')).status).toBe(400)
  })
})

describe('Heute-Ansicht', () => {
  it('sammelt Termine, faellige und ueberfaellige Aufgaben sowie Nachzutragendes', async () => {
    await newEvent(luca, {
      title: 'Heute',
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
    })
    await newEvent(luca, {
      title: 'Nachzutragen',
      ...timed('2020-01-01T08:00:00.000Z', '2020-01-01T09:00:00.000Z'),
    })
    await luca.client.post('/tasks', {
      title: 'Heute faellig',
      latestEndAt: '2026-09-03T00:00:00.000Z',
    })
    await luca.client.post('/tasks', {
      title: 'Laengst faellig',
      latestEndAt: '2020-01-01T00:00:00.000Z',
    })

    const response = await luca.client.get('/calendar/today?date=2026-09-03')
    expect(response.status).toBe(200)
    expect(response.body.date).toBe('2026-09-03')
    expect(response.body.events.map((e: { title: string }) => e.title)).toEqual(['Heute'])
    expect(response.body.dueTasks.map((t: { title: string }) => t.title)).toEqual(['Heute faellig'])
    expect(response.body.overdueTasks.map((t: { title: string }) => t.title)).toEqual([
      'Laengst faellig',
    ])
    expect(response.body.capacity.occupiedMinutes).toBe(60)
    // Der Folgetag ist leer, traegt aber kein Ueberfaelliges.
    expect(response.body.tomorrow.date).toBe('2026-09-04')
    expect(response.body.tomorrow.events).toEqual([])
    expect(response.body.tomorrow.dueTasks).toEqual([])
    expect(response.body.tomorrow).not.toHaveProperty('overdueTasks')
  })

  it('liefert morgen mit Terminen und Faelligem, auch ueber die Zeitumstellung', async () => {
    // 24.10.2026 (Sa), morgen ist der Umstellungssonntag 25.10. mit 25 Stunden.
    await newEvent(luca, {
      title: 'Samstag',
      ...timed('2026-10-24T08:00:00.000Z', '2026-10-24T09:00:00.000Z'),
    })
    await newEvent(luca, {
      title: 'Sonntag spaet',
      // 23:30 Ortszeit (Winterzeit, UTC+1) — noch Sonntag, nicht Montag.
      ...timed('2026-10-25T22:30:00.000Z', '2026-10-25T22:45:00.000Z'),
    })
    await newEvent(luca, {
      title: 'Montag',
      ...timed('2026-10-26T08:00:00.000Z', '2026-10-26T09:00:00.000Z'),
    })
    await luca.client.post('/tasks', {
      title: 'Sonntag faellig',
      // Der Server rundet die Frist auf das Ende des Ortstages: Sonntag 24:00
      // ist nach der Umstellung 23:00 UTC, nicht 22:00.
      latestEndAt: '2026-10-25T10:00:00.000Z',
    })
    await luca.client.post('/tasks', {
      title: 'Samstag faellig',
      latestEndAt: '2026-10-24T10:00:00.000Z',
    })

    const response = await luca.client.get('/calendar/today?date=2026-10-24')
    expect(response.status).toBe(200)
    const titles = (list: Array<{ title: string }>) => list.map((entry) => entry.title)
    expect(titles(response.body.events)).toEqual(['Samstag'])
    expect(titles(response.body.dueTasks)).toEqual(['Samstag faellig'])
    expect(response.body.tomorrow.date).toBe('2026-10-25')
    expect(titles(response.body.tomorrow.events)).toEqual(['Sonntag spaet'])
    expect(titles(response.body.tomorrow.dueTasks)).toEqual(['Sonntag faellig'])
    expect(response.body.tomorrow.capacity.date).toBe('2026-10-25')
    expect(response.body.tomorrow.capacity.occupiedMinutes).toBe(15)
  })

  it('springt am Monatsende in den naechsten Monat', async () => {
    const response = await luca.client.get('/calendar/today?date=2026-12-31')
    expect(response.status).toBe(200)
    expect(response.body.tomorrow.date).toBe('2027-01-01')
  })

  it('begrenzt das Nachzutragende auf sieben Tage', async () => {
    // Ein sehr alter Termin soll die Liste nicht dauerhaft verstopfen.
    await newEvent(luca, {
      title: 'Uralt',
      ...timed('2020-01-01T08:00:00.000Z', '2020-01-01T09:00:00.000Z'),
    })
    const response = await luca.client.get('/calendar/today')
    expect(response.body.needsFollowUp).toHaveLength(0)
  })
})

describe('Farbe', () => {
  it('nimmt die Farbe des alphabetisch ersten Tags, unabhaengig von der Reihenfolge', async () => {
    const zuerst = await createTag(luca, { name: 'zahnarzt', color: '#DC2626' })
    const alpha = await createTag(luca, { name: 'Arzt', color: '#16A34A' })
    const event = await newEvent(luca, {
      title: 'Kontrolle',
      tagIds: [zuerst, alpha],
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
    })
    // Gross-/Kleinschreibung zaehlt nicht: „Arzt" kommt vor „zahnarzt".
    expect(event.color).toBe('#16A34A')

    const window = await luca.client.get('/calendar/window?from=2026-09-01&to=2026-09-07')
    expect(window.body.events[0].color).toBe('#16A34A')
  })

  it('folgt einer Aenderung der Tags und wird ohne Tag wieder farblos', async () => {
    const arzt = await createTag(luca, { name: 'Arzt', color: '#16A34A' })
    const event = await newEvent(luca, {
      tagIds: [arzt],
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
    })
    expect(event.color).toBe('#16A34A')

    await luca.client.patch(`/tags/${arzt}`, { color: '#9333EA' })
    expect((await luca.client.get(`/events/${event.id}`)).body.color).toBe('#9333EA')

    const ohne = await luca.client.patch(`/events/${event.id}`, { tagIds: [] })
    expect(ohne.status).toBe(200)
    expect(ohne.body.color).toBeNull()
  })

  it('faerbt Faelligkeits-Chips nach dem ersten Tag der Aufgabe', async () => {
    const tag = await createTag(luca, { name: 'Steuern', color: '#EA580C' })
    await luca.client.post('/tasks', {
      title: 'Steuererklaerung',
      latestEndAt: '2026-09-03T00:00:00.000Z',
      tagIds: [tag],
    })
    await luca.client.post('/tasks', {
      title: 'Ohne Tag',
      latestEndAt: '2026-09-03T00:00:00.000Z',
    })

    const response = await luca.client.get('/calendar/window?from=2026-09-01&to=2026-09-07')
    const colors = Object.fromEntries(
      (response.body.dueChips as Array<{ title: string; color: string | null }>).map((chip) => [
        chip.title,
        chip.color,
      ]),
    )
    expect(colors).toEqual({ Steuererklaerung: '#EA580C', 'Ohne Tag': null })
  })
})

describe('Mandantengrenze', () => {
  it('zeigt Termine eines anderen Mandanten weder im Kalender noch in der Liste', async () => {
    const partner = await inviteUser(harness, luca)
    await newEvent(luca, {
      title: 'Lucas Termin',
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
    })

    const window = await partner.client.get('/calendar/window?from=2026-09-01&to=2026-09-07')
    expect(window.status).toBe(200)
    expect(window.body.events).toHaveLength(0)
    expect(window.body.days[2].occupiedMinutes).toBe(0)

    const list = await partner.client.get('/events')
    expect(list.status).toBe(200)
    expect(list.body.items).toHaveLength(0)
    expect(list.body.total).toBe(0)
  })

  it('gibt einen fremden Termin als nicht vorhanden aus', async () => {
    const partner = await inviteUser(harness, luca)
    const event = await newEvent(luca, {
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
    })

    // 404 statt 403: die blosse Existenz eines fremden Termins geht niemanden etwas an.
    expect((await partner.client.get(`/events/${event.id}`)).status).toBe(404)
    expect((await partner.client.patch(`/events/${event.id}`, { title: 'Gekapert' })).status).toBe(
      404,
    )
    expect(
      (await partner.client.post(`/events/${event.id}/status`, { status: 'COMPLETED' })).status,
    ).toBe(404)
    expect((await partner.client.delete(`/events/${event.id}`)).status).toBe(404)

    // Und der Termin ist unveraendert noch da.
    const original = await luca.client.get(`/events/${event.id}`)
    expect(original.status).toBe(200)
    expect(original.body.title).toBe('Termin')
    expect(original.body.status).toBe('PLANNED')
  })

  it('lehnt einen fremden Tag an einem Termin ab', async () => {
    const partner = await inviteUser(harness, luca)
    const fremderTag = await createTag(partner, { name: 'Fremd' })
    const response = await luca.client.post('/events', {
      title: 'Mit fremdem Tag',
      tagIds: [fremderTag],
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
    })
    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(response.status).toBeLessThan(500)
  })

  it('lehnt eine zuständige Person aus einem anderen Mandanten ab', async () => {
    // Zuständig sein kann nur, wer zum Mandanten gehört. Sonst verriete die
    // Antwort über `assigneeDisplayName` den Namen einer fremden Person.
    const partner = await inviteUser(harness, luca)
    const response = await luca.client.post('/events', {
      title: 'Fremd zugewiesen',
      assigneeUserId: partner.userId,
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
    })
    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(response.status).toBeLessThan(500)
    expect(response.body.assigneeDisplayName).toBeUndefined()
  })
})

describe('Nur-Lese-Rolle', () => {
  it('laesst eine lesende Person Termine sehen, aber nicht aendern', async () => {
    const event = await newEvent(luca, {
      ...timed('2026-09-03T08:00:00.000Z', '2026-09-03T09:00:00.000Z'),
    })
    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`,
      [luca.userId],
    )

    expect((await luca.client.get(`/events/${event.id}`)).status).toBe(200)
    const window = await luca.client.get('/calendar/window?from=2026-09-01&to=2026-09-07')
    expect(window.body.events).toHaveLength(1)

    expect(
      (
        await luca.client.post('/events', {
          title: 'Neu',
          ...timed('2026-09-04T08:00:00.000Z', '2026-09-04T09:00:00.000Z'),
        })
      ).status,
    ).toBe(403)
    expect((await luca.client.patch(`/events/${event.id}`, { title: 'Neu' })).status).toBe(403)
    expect(
      (await luca.client.post(`/events/${event.id}/status`, { status: 'COMPLETED' })).status,
    ).toBe(403)
    expect((await luca.client.delete(`/events/${event.id}`)).status).toBe(403)
  })
})

describe('Belegt und Lieferfenster', () => {
  it('busy: Vorgabe true, anlegen und ändern mit Verlauf', async () => {
    const plain = await newEvent(luca, {
      title: 'Zahnarzt',
      ...timed('2026-12-03T09:00:00+01:00', '2026-12-03T10:00:00+01:00'),
    })
    expect(plain).toMatchObject({ busy: true, shipmentId: null })

    const frei = await newEvent(luca, {
      title: 'Handwerker irgendwann',
      ...timed('2026-12-03T09:00:00+01:00', '2026-12-03T12:00:00+01:00'),
      busy: false,
    })
    expect(frei.busy).toBe(false)
    const patched = await luca.client.patch(`/events/${plain.id}`, { busy: false })
    expect(patched.body.busy).toBe(false)
    const log = await harness.dataSource.query<Array<{ changes: unknown }>>(
      `SELECT changes FROM activity_log WHERE entity_id = $1 AND action = 'updated'`,
      [plain.id],
    )
    expect(log[0]!.changes).toEqual([{ field: 'busy', from: true, to: false }])
  })

  it('Serie: busy im Prototyp, in gerechneten Instanzen und in der Ausweichzeile', async () => {
    const series = await newEvent(luca, {
      title: 'Abholdienst',
      ...timed('2026-12-07T09:00:00+01:00', '2026-12-07T10:00:00+01:00'),
      busy: false,
      recurrence: {
        rule: {
          freq: 'WEEKLY',
          interval: 1,
          byDay: [{ weekday: 'MO', nth: null }],
          byMonthDay: [],
          byMonth: [],
        },
        end: { kind: 'NEVER' },
      },
    })
    expect(series.busy).toBe(false)
    expect(series.shipmentId).toBeNull()
    const key = encodeURIComponent(series.id)
    const moved = await luca.client.patch(`/events/${key}?scope=this`, { title: 'Verschoben' })
    expect(moved.status).toBe(200)
    expect(moved.body.busy).toBe(false)

    const all = await luca.client.patch(`/events/${key}?scope=all`, { busy: true })
    expect(all.status).toBe(200)
    const [proto] = await harness.dataSource.query<Array<{ busy: boolean }>>(
      `SELECT (prototype->>'busy')::boolean AS busy FROM recurrence_series`,
    )
    expect(proto!.busy).toBe(true)
  })

  it('shipmentId zeigt die Sendung des Lieferfensters, nicht aus dem Papierkorb', async () => {
    const paket = await createShipment(luca, { direction: 'IN', title: 'Sofa' })
    const window = await luca.client.post(
      `/procurement/shipments/${paket.shipment.id}/delivery-window`,
      {
        startsAt: '2026-12-03T08:00:00+01:00',
        endsAt: '2026-12-03T12:00:00+01:00',
        confirmed: false,
      },
    )
    expect(window.status, JSON.stringify(window.body)).toBe(200)
    const eventId = window.body.shipment.event.id
    expect((await luca.client.get(`/events/${eventId}`)).body).toMatchObject({
      title: 'Lieferung: Sofa',
      status: 'PROVISIONAL',
      busy: false,
      shipmentId: paket.shipment.id,
    })

    await luca.client.delete(`/procurement/shipments/${paket.shipment.id}`)
    const after = await luca.client.get(`/events/${eventId}`)
    expect(after.status).toBe(200)
    expect(after.body.shipmentId).toBeNull()
  })
})
