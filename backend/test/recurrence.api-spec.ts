import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFirstUser, createTag, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Wiederholungen über die API.
 *
 * Der Kern ist nicht das Anlegen, sondern die **Adressierung**: eine Instanz,
 * die noch keine Zeile hat, muss sich abrufen, ändern und löschen lassen. Und
 * sie muss nach dem Ändern denselben Namen behalten — sonst zeigt jeder
 * gespeicherte Verweis ins Leere.
 *
 * Die Zeiten stehen mit Zonenversatz, damit sichtbar bleibt, wo die
 * Zeitumstellung mitspielt. Europe/Zurich 2026: Sommerzeit ab 29.03.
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

/** Montag, der 02.03.2026, 09:00 Ortszeit (Winterzeit). */
const MO_02 = '2026-03-02T09:00:00+01:00'
const MO_02_ENDE = '2026-03-02T10:00:00+01:00'

const WOECHENTLICH = {
  rule: {
    freq: 'WEEKLY',
    interval: 1,
    byDay: [{ weekday: 'MO', nth: null }],
    byMonthDay: [],
    byMonth: [],
  },
  end: { kind: 'NEVER' },
}

async function serieAnlegen(user: TestUser, over: Record<string, unknown> = {}) {
  const response = await user.client.post('/events', {
    title: 'Teambesprechung',
    startsAt: MO_02,
    endsAt: MO_02_ENDE,
    recurrence: WOECHENTLICH,
    ...over,
  })
  expect(response.status).toBe(201)
  return response.body
}

/** Die Instanzen eines Fensters, als Start-Zeitstempel. */
async function fenster(user: TestUser, from: string, to: string): Promise<string[]> {
  const response = await user.client.get(`/calendar/window?from=${from}&to=${to}`)
  expect(response.status).toBe(200)
  return (response.body.events as Array<{ startsAt: string }>).map((e) => e.startsAt)
}

describe('Anlegen', () => {
  it('legt eine Serie an und liefert ihre erste Instanz', async () => {
    const first = await serieAnlegen(luca)

    expect(first.id).toMatch(/@/)
    // Noch keine Zeile: alles, was an einer Zeile haengt, ist noch nicht da.
    expect(first.entityId).toBeNull()
    expect(first.seriesId).toBeTruthy()
    expect(first.recurrence.text).toBe('wöchentlich am Montag')
    expect(first.startsAt).toBe(new Date(MO_02).toISOString())
  })

  // Der Anker bekommt KEINE eigene Zeile - sonst staende er neben der
  // gerechneten ersten Instanz, also derselbe Termin zweimal.
  it('erzeugt keine Zeile für den Anker', async () => {
    await serieAnlegen(luca)
    const liste = await luca.client.get('/events')
    expect(liste.body.items).toHaveLength(0)
  })

  it('zeigt die Instanzen im Kalenderfenster', async () => {
    await serieAnlegen(luca)
    expect(await fenster(luca, '2026-03-01', '2026-03-31')).toEqual([
      new Date('2026-03-02T09:00:00+01:00').toISOString(),
      new Date('2026-03-09T09:00:00+01:00').toISOString(),
      new Date('2026-03-16T09:00:00+01:00').toISOString(),
      new Date('2026-03-23T09:00:00+01:00').toISOString(),
      // Nach der Umstellung: dieselbe Ortszeit, anderer UTC-Zeitpunkt.
      new Date('2026-03-30T09:00:00+02:00').toISOString(),
    ])
  })

  it('setzt „endet nach N Terminen" in eine Grenze um', async () => {
    await serieAnlegen(luca, {
      recurrence: { ...WOECHENTLICH, end: { kind: 'COUNT', count: 3 } },
    })
    expect(await fenster(luca, '2026-03-01', '2026-05-31')).toHaveLength(3)
  })

  it('rechnet die Anzahl beim Lesen wieder zurück', async () => {
    const first = await serieAnlegen(luca, {
      recurrence: { ...WOECHENTLICH, end: { kind: 'COUNT', count: 12 } },
    })
    expect(first.recurrence.end).toEqual({ kind: 'COUNT', count: 12 })
  })

  it('beendet eine Serie an einem gewählten Datum', async () => {
    await serieAnlegen(luca, {
      recurrence: { ...WOECHENTLICH, end: { kind: 'UNTIL', lastDate: '2026-03-16' } },
    })
    expect(await fenster(luca, '2026-03-01', '2026-05-31')).toHaveLength(3)
  })

  it('lehnt eine Regel ab, die nichts ergibt', async () => {
    const response = await luca.client.post('/events', {
      title: 'Unmöglich',
      startsAt: MO_02,
      endsAt: MO_02_ENDE,
      recurrence: { ...WOECHENTLICH, end: { kind: 'UNTIL', lastDate: '2026-02-01' } },
    })
    expect(response.status).toBe(400)
  })
})

describe('Eine Instanz abrufen', () => {
  it('liefert eine gerechnete Instanz über ihren Schlüssel', async () => {
    const first = await serieAnlegen(luca)
    const schluessel = `${first.seriesId}@${new Date('2026-03-16T09:00:00+01:00').toISOString()}`

    const response = await luca.client.get(`/events/${encodeURIComponent(schluessel)}`)
    expect(response.status).toBe(200)
    expect(response.body.title).toBe('Teambesprechung')
    expect(response.body.startsAt).toBe(new Date('2026-03-16T09:00:00+01:00').toISOString())
  })

  it('weist einen Schlüssel ohne Vorkommen ab', async () => {
    const first = await serieAnlegen(luca)
    // Ein Dienstag - den erzeugt die Regel nicht.
    const schluessel = `${first.seriesId}@${new Date('2026-03-17T09:00:00+01:00').toISOString()}`
    expect((await luca.client.get(`/events/${encodeURIComponent(schluessel)}`)).status).toBe(404)
  })

  it('weist Unfug als Kennung mit 400 ab', async () => {
    expect((await luca.client.get('/events/keine-kennung')).status).toBe(400)
  })
})

describe('Nur dieser Termin', () => {
  it('verschiebt eine Instanz und lässt die übrigen stehen', async () => {
    const first = await serieAnlegen(luca)
    const schluessel = `${first.seriesId}@${new Date('2026-03-09T09:00:00+01:00').toISOString()}`

    const geaendert = await luca.client.patch(
      `/events/${encodeURIComponent(schluessel)}?scope=this`,
      { startsAt: '2026-03-11T14:00:00+01:00', endsAt: '2026-03-11T15:00:00+01:00' },
    )
    expect(geaendert.status).toBe(200)
    // Die Adresse bleibt dieselbe, obwohl jetzt eine Zeile dahintersteht.
    expect(geaendert.body.id).toBe(schluessel)
    expect(geaendert.body.entityId).toBeTruthy()

    expect(await fenster(luca, '2026-03-01', '2026-03-20')).toEqual([
      new Date('2026-03-02T09:00:00+01:00').toISOString(),
      new Date('2026-03-11T14:00:00+01:00').toISOString(),
      new Date('2026-03-16T09:00:00+01:00').toISOString(),
    ])
  })

  it('ändert den Titel nur an dieser Instanz', async () => {
    const first = await serieAnlegen(luca)
    const schluessel = `${first.seriesId}@${new Date('2026-03-09T09:00:00+01:00').toISOString()}`
    await luca.client.patch(`/events/${encodeURIComponent(schluessel)}?scope=this`, {
      title: 'Ausnahmsweise mit Gast',
    })

    const response = await luca.client.get('/calendar/window?from=2026-03-01&to=2026-03-20')
    const titel = (response.body.events as Array<{ title: string }>).map((e) => e.title)
    expect(titel).toEqual(['Teambesprechung', 'Ausnahmsweise mit Gast', 'Teambesprechung'])
  })

  it('löscht eine Instanz, ohne die Serie anzutasten', async () => {
    const first = await serieAnlegen(luca)
    const schluessel = `${first.seriesId}@${new Date('2026-03-09T09:00:00+01:00').toISOString()}`

    expect(
      (await luca.client.delete(`/events/${encodeURIComponent(schluessel)}?scope=this`)).status,
    ).toBe(204)
    expect(await fenster(luca, '2026-03-01', '2026-03-20')).toEqual([
      new Date('2026-03-02T09:00:00+01:00').toISOString(),
      new Date('2026-03-16T09:00:00+01:00').toISOString(),
    ])
  })

  // Der Ausgang wird von Hand nachgetragen - auch an einer Instanz, die noch
  // keine Zeile hat. Ohne Materialisierung kaeme hier ein 500er aus Postgres.
  it('trägt den Ausgang einer noch nicht materialisierten Instanz nach', async () => {
    const first = await serieAnlegen(luca)
    const schluessel = `${first.seriesId}@${new Date('2026-03-02T09:00:00+01:00').toISOString()}`

    const response = await luca.client.post(`/events/${encodeURIComponent(schluessel)}/status`, {
      status: 'COMPLETED',
    })
    expect(response.status).toBe(201)
    expect(response.body.status).toBe('COMPLETED')
    expect(response.body.entityId).toBeTruthy()
    expect(response.body.id).toBe(schluessel)
  })
})

describe('Dieser und alle folgenden', () => {
  it('schneidet die Serie und lässt den Vorgänger stehen', async () => {
    const first = await serieAnlegen(luca)
    const schluessel = `${first.seriesId}@${new Date('2026-03-16T09:00:00+01:00').toISOString()}`

    const response = await luca.client.patch(
      `/events/${encodeURIComponent(schluessel)}?scope=this_and_future`,
      { title: 'Neue Runde' },
    )
    expect(response.status).toBe(200)

    const window = await luca.client.get('/calendar/window?from=2026-03-01&to=2026-03-31')
    const eintraege = (window.body.events as Array<{ startsAt: string; title: string }>).map(
      (e) => `${e.startsAt.slice(0, 10)} ${e.title}`,
    )
    expect(eintraege).toEqual([
      '2026-03-02 Teambesprechung',
      '2026-03-09 Teambesprechung',
      '2026-03-16 Neue Runde',
      '2026-03-23 Neue Runde',
      '2026-03-30 Neue Runde',
    ])
  })

  // „Ab hier" auf der ersten Instanz ist in Wahrheit „alle" - sonst bliebe
  // eine Serie ohne ein einziges Vorkommen zurueck.
  it('wirkt auf der ersten Instanz wie „alle"', async () => {
    const first = await serieAnlegen(luca)
    const response = await luca.client.patch(
      `/events/${encodeURIComponent(first.id)}?scope=this_and_future`,
      { title: 'Alles neu' },
    )
    expect(response.status).toBe(200)

    const window = await luca.client.get('/calendar/window?from=2026-03-01&to=2026-03-31')
    const titel = (window.body.events as Array<{ title: string }>).map((e) => e.title)
    expect(titel).toEqual(Array(5).fill('Alles neu'))
  })

  it('beendet die Serie ab dem Schnitt beim Löschen', async () => {
    const first = await serieAnlegen(luca)
    const schluessel = `${first.seriesId}@${new Date('2026-03-16T09:00:00+01:00').toISOString()}`

    expect(
      (await luca.client.delete(`/events/${encodeURIComponent(schluessel)}?scope=this_and_future`))
        .status,
    ).toBe(204)
    expect(await fenster(luca, '2026-03-01', '2026-03-31')).toEqual([
      new Date('2026-03-02T09:00:00+01:00').toISOString(),
      new Date('2026-03-09T09:00:00+01:00').toISOString(),
    ])
  })
})

describe('Alle Termine der Serie', () => {
  it('ändert den Titel überall', async () => {
    const first = await serieAnlegen(luca)
    const response = await luca.client.patch(`/events/${encodeURIComponent(first.id)}?scope=all`, {
      title: 'Wochenrunde',
    })
    expect(response.status).toBe(200)

    const window = await luca.client.get('/calendar/window?from=2026-03-01&to=2026-03-31')
    const titel = (window.body.events as Array<{ title: string }>).map((e) => e.title)
    expect(titel).toEqual(Array(5).fill('Wochenrunde'))
  })

  it('ändert die Regel der ganzen Serie', async () => {
    const first = await serieAnlegen(luca)
    const response = await luca.client.patch(`/events/${encodeURIComponent(first.id)}?scope=all`, {
      recurrence: {
        rule: {
          freq: 'WEEKLY',
          interval: 2,
          byDay: [{ weekday: 'MO', nth: null }],
          byMonthDay: [],
          byMonth: [],
        },
        end: { kind: 'NEVER' },
      },
    })
    expect(response.status).toBe(200)
    expect(response.body.recurrence.text).toBe('alle 2 Wochen am Montag')

    expect(await fenster(luca, '2026-03-01', '2026-03-31')).toEqual([
      new Date('2026-03-02T09:00:00+01:00').toISOString(),
      new Date('2026-03-16T09:00:00+01:00').toISOString(),
      new Date('2026-03-30T09:00:00+02:00').toISOString(),
    ])
  })

  // Wandert die Uhrzeit, wandern die Schluessel der Ausnahmen mit. Sonst waere
  // der abgesagte Termin wieder da.
  it('nimmt eine Absage über eine Zeitverschiebung hinweg mit', async () => {
    const first = await serieAnlegen(luca)
    const abgesagt = `${first.seriesId}@${new Date('2026-03-09T09:00:00+01:00').toISOString()}`
    await luca.client.delete(`/events/${encodeURIComponent(abgesagt)}?scope=this`)

    await luca.client.patch(`/events/${encodeURIComponent(first.id)}?scope=all`, {
      startsAt: '2026-03-02T14:00:00+01:00',
      endsAt: '2026-03-02T15:00:00+01:00',
    })

    expect(await fenster(luca, '2026-03-01', '2026-03-20')).toEqual([
      new Date('2026-03-02T14:00:00+01:00').toISOString(),
      new Date('2026-03-16T14:00:00+01:00').toISOString(),
    ])
  })

  it('löst abweichende Termine aus der Serie, wenn die Regel nicht mehr passt', async () => {
    const first = await serieAnlegen(luca)
    const schluessel = `${first.seriesId}@${new Date('2026-03-09T09:00:00+01:00').toISOString()}`
    await luca.client.patch(`/events/${encodeURIComponent(schluessel)}?scope=this`, {
      title: 'Abweichend',
    })

    // Von Montag auf Dienstag: den 09.03. erzeugt die neue Regel nicht mehr.
    await luca.client.patch(`/events/${encodeURIComponent(first.id)}?scope=all`, {
      recurrence: {
        rule: {
          freq: 'WEEKLY',
          interval: 1,
          byDay: [{ weekday: 'TU', nth: null }],
          byMonthDay: [],
          byMonth: [],
        },
        end: { kind: 'NEVER' },
      },
    })

    // Der abweichende Termin bleibt als Einzeltermin bestehen - er ist echter
    // Inhalt und verschwindet nicht stillschweigend.
    const liste = await luca.client.get('/events')
    const einzeln = (liste.body.items as Array<{ title: string; seriesId: string | null }>).filter(
      (e) => e.seriesId === null,
    )
    expect(einzeln.map((e) => e.title)).toEqual(['Abweichend'])
  })

  it('löst die Serie beim Löschen ganz auf', async () => {
    const first = await serieAnlegen(luca)
    const schluessel = `${first.seriesId}@${new Date('2026-03-09T09:00:00+01:00').toISOString()}`
    await luca.client.patch(`/events/${encodeURIComponent(schluessel)}?scope=this`, {
      title: 'Abweichend',
    })

    expect(
      (await luca.client.delete(`/events/${encodeURIComponent(first.id)}?scope=all`)).status,
    ).toBe(204)
    expect(await fenster(luca, '2026-03-01', '2026-03-31')).toEqual([])

    // Die Ausweichzeile ist als Einzeltermin im Papierkorb - wiederherstellbar.
    const papierkorb = await luca.client.get('/trash')
    expect((papierkorb.body as Array<{ title: string }>).map((e) => e.title)).toContain(
      'Abweichend',
    )
  })
})

describe('Mandantengrenze', () => {
  it('lässt einen Fremden keine Instanz sehen', async () => {
    const first = await serieAnlegen(luca)
    const partner = await inviteUser(harness, luca, { email: 'partner@example.test' })
    expect((await partner.client.get(`/events/${encodeURIComponent(first.id)}`)).status).toBe(404)
    expect(await fenster(partner, '2026-03-01', '2026-03-31')).toEqual([])
  })

  it('lässt einen Fremden keine Instanz ändern, nachtragen oder löschen', async () => {
    const first = await serieAnlegen(luca)
    const partner = await inviteUser(harness, luca, { email: 'partner@example.test' })
    const schluessel = encodeURIComponent(
      `${first.seriesId}@${new Date('2026-03-09T09:00:00+01:00').toISOString()}`,
    )

    for (const scope of ['this', 'this_and_future', 'all']) {
      expect(
        (await partner.client.patch(`/events/${schluessel}?scope=${scope}`, { title: 'Fremd' }))
          .status,
      ).toBe(404)
      expect((await partner.client.delete(`/events/${schluessel}?scope=${scope}`)).status).toBe(404)
    }
    expect(
      (await partner.client.post(`/events/${schluessel}/status`, { status: 'COMPLETED' })).status,
    ).toBe(404)
    expect(
      (
        await partner.client.post('/time-blocks', {
          instanceKey: decodeURIComponent(schluessel),
          startsAt: '2026-03-09T13:00:00+01:00',
          endsAt: '2026-03-09T14:00:00+01:00',
        })
      ).status,
    ).toBe(404)

    // Lucas Serie ist unberuehrt — keine Instanz fehlt, keine heisst anders.
    const window = await luca.client.get('/calendar/window?from=2026-03-01&to=2026-03-31')
    const titel = (window.body.events as Array<{ title: string }>).map((e) => e.title)
    expect(titel).toEqual(Array(5).fill('Teambesprechung'))
  })
})

describe('Nur-Lese-Rolle', () => {
  it('zeigt einer lesenden Person alle Instanzen, lässt sie aber nichts ändern', async () => {
    const first = await serieAnlegen(luca)
    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`,
      [luca.userId],
    )

    expect((await luca.client.get(`/events/${encodeURIComponent(first.id)}`)).status).toBe(200)
    expect(await fenster(luca, '2026-03-01', '2026-03-31')).toHaveLength(5)

    const key = encodeURIComponent(first.id)
    expect(
      (await luca.client.patch(`/events/${key}?scope=this`, { title: 'Fremdzugriff' })).status,
    ).toBe(403)
    expect((await luca.client.patch(`/events/${key}?scope=all`, { title: 'X' })).status).toBe(403)
    expect((await luca.client.delete(`/events/${key}?scope=this`)).status).toBe(403)
    expect((await luca.client.post(`/events/${key}/status`, { status: 'COMPLETED' })).status).toBe(
      403,
    )
    expect(
      (
        await luca.client.post('/events', {
          title: 'Neue Serie',
          startsAt: MO_02,
          endsAt: MO_02_ENDE,
          recurrence: WOECHENTLICH,
        })
      ).status,
    ).toBe(403)

    // Kein Schreibversuch hat eine Ausweichzeile hinterlassen.
    expect((await luca.client.get(`/events/${key}`)).body.entityId).toBeNull()
  })
})

describe('Farbe der Instanzen', () => {
  it('färbt gerechnete Instanzen nach dem alphabetisch ersten Tag der Serie', async () => {
    const zuletzt = await createTag(luca, { name: 'Zirkel', color: '#DC2626' })
    const zuerst = await createTag(luca, { name: 'arbeit', color: '#16A34A' })
    const first = await serieAnlegen(luca, { tagIds: [zuletzt, zuerst] })
    expect(first.color).toBe('#16A34A')

    const window = await luca.client.get('/calendar/window?from=2026-03-01&to=2026-03-31')
    const farben = (window.body.events as Array<{ color: string | null; entityId: string | null }>)
      .filter((e) => e.entityId === null)
      .map((e) => e.color)
    expect(farben).toEqual(Array(5).fill('#16A34A'))
  })

  it('ist ohne Tag farblos und folgt einer neuen Tagfarbe', async () => {
    const ohne = await serieAnlegen(luca)
    expect(ohne.color).toBeNull()

    const tag = await createTag(luca, { name: 'Team', color: '#2563EB' })
    await luca.client.patch(`/events/${encodeURIComponent(ohne.id)}?scope=all`, { tagIds: [tag] })
    await luca.client.patch(`/tags/${tag}`, { color: '#9333EA' })

    const window = await luca.client.get('/calendar/window?from=2026-03-01&to=2026-03-31')
    const farben = (window.body.events as Array<{ color: string | null }>).map((e) => e.color)
    expect(farben).toEqual(Array(5).fill('#9333EA'))
  })

  it('färbt einen Block an einer Serieninstanz wie die Serie', async () => {
    const tag = await createTag(luca, { name: 'Team', color: '#2563EB' })
    const first = await serieAnlegen(luca, { tagIds: [tag] })

    const block = await luca.client.post('/time-blocks', {
      instanceKey: first.id,
      startsAt: '2026-03-02T13:00:00+01:00',
      endsAt: '2026-03-02T14:00:00+01:00',
    })
    expect(block.status).toBe(201)
    expect(block.body.color).toBe('#2563EB')

    await luca.client.patch(`/tags/${tag}`, { color: '#9333EA' })
    const window = await luca.client.get('/calendar/window?from=2026-03-02&to=2026-03-02')
    expect(window.body.timeBlocks[0].color).toBe('#9333EA')
  })

  // „Nur dieser" aendert eine Instanz — ihre Tags und damit ihre Farbe muss
  // sie dabei von der Serie mitnehmen, sonst verliert sie beim Umbenennen die Farbe.
  it('behält Tags und Farbe einer materialisierten Instanz', async () => {
    const tag = await createTag(luca, { name: 'Team', color: '#2563EB' })
    const first = await serieAnlegen(luca, { tagIds: [tag] })
    const schluessel = `${first.seriesId}@${new Date('2026-03-09T09:00:00+01:00').toISOString()}`
    const geaendert = await luca.client.patch(
      `/events/${encodeURIComponent(schluessel)}?scope=this`,
      { title: 'Mit Gast' },
    )
    expect(geaendert.body.entityId).toBeTruthy()
    expect(geaendert.body.tagIds).toEqual([tag])
    expect(geaendert.body.color).toBe('#2563EB')

    const window = await luca.client.get('/calendar/window?from=2026-03-01&to=2026-03-10')
    expect((window.body.events as Array<{ color: string | null }>).map((e) => e.color)).toEqual([
      '#2563EB',
      '#2563EB',
    ])
  })
})

describe('Zeitblöcke an einer Serieninstanz', () => {
  // Der ausschliessende Bogen: eine Instanz in den Kalender zu ziehen darf
  // KEINE Ausweichzeile erzeugen - sonst risse ein spaeterer Schnitt sie aus
  // der Serie.
  it('legt einen Block an, ohne die Instanz zu materialisieren', async () => {
    const first = await serieAnlegen(luca)
    const response = await luca.client.post('/time-blocks', {
      instanceKey: first.id,
      startsAt: '2026-03-02T13:00:00+01:00',
      endsAt: '2026-03-02T14:00:00+01:00',
    })
    expect(response.status).toBe(201)
    expect(response.body.instanceKey).toBe(first.id)
    expect(response.body.taskId).toBeNull()
    expect(response.body.title).toBe('Teambesprechung')

    // Nichts materialisiert: die Instanz hat weiterhin keine Zeile.
    const wieder = await luca.client.get(`/events/${encodeURIComponent(first.id)}`)
    expect(wieder.body.entityId).toBeNull()
  })

  it('zeigt den Block im Kalenderfenster', async () => {
    const first = await serieAnlegen(luca)
    await luca.client.post('/time-blocks', {
      instanceKey: first.id,
      startsAt: '2026-03-02T13:00:00+01:00',
      endsAt: '2026-03-02T14:00:00+01:00',
    })
    const window = await luca.client.get('/calendar/window?from=2026-03-02&to=2026-03-02')
    expect(window.body.timeBlocks).toHaveLength(1)
    expect(window.body.days[0].occupiedMinutes).toBe(120)
  })

  it('lehnt einen Block mit Aufgabe UND Instanz ab', async () => {
    const first = await serieAnlegen(luca)
    const response = await luca.client.post('/time-blocks', {
      taskId: '00000000-0000-0000-0000-000000000001',
      instanceKey: first.id,
      startsAt: '2026-03-02T13:00:00+01:00',
      endsAt: '2026-03-02T14:00:00+01:00',
    })
    expect(response.status).toBe(400)
  })

  it('lehnt einen Block ohne beides ab', async () => {
    const response = await luca.client.post('/time-blocks', {
      startsAt: '2026-03-02T13:00:00+01:00',
      endsAt: '2026-03-02T14:00:00+01:00',
    })
    expect(response.status).toBe(400)
  })
})
