import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFirstUser, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Kapazitätsprofile über die API.
 *
 * Der Schwerpunkt liegt auf dem Unterschied, an dem die ganze
 * Überlastungswarnung hängt: **kein Profil** ist etwas anderes als **null
 * Minuten**. Dazu die Mandantengrenze: jeder Mandant hat genau eine
 * Arbeitszeit je Stichtag, und niemand sieht oder ändert die eines anderen.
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

describe('Tagesobergrenze', () => {
  it('liefert ohne hinterlegtes Profil eine leere Woche statt eines Fehlers', async () => {
    // „Noch nichts hinterlegt" ist der Normalfall und keine Ausnahme.
    const response = await luca.client.get('/capacity/global')
    expect(response.status).toBe(200)
    expect(response.body).not.toHaveProperty('scope')
    expect(response.body).not.toHaveProperty('projectId')
    expect(response.body.id).toBe('')
    expect(response.body.validFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(response.body.slots).toEqual([])
  })

  it('speichert eine Woche und gibt sie nach Wochentag sortiert zurueck', async () => {
    const response = await luca.client.put('/capacity/global', {
      slots: [
        { weekday: 3, minutes: 300 },
        { weekday: 1, minutes: 480 },
      ],
    })
    expect(response.status).toBe(200)
    expect(response.body.slots).toEqual([
      { weekday: 1, minutes: 480 },
      { weekday: 3, minutes: 300 },
    ])

    const wieder = await luca.client.get('/capacity/global')
    expect(wieder.body.slots).toHaveLength(2)
  })

  it('ersetzt die Woche vollstaendig statt zu ergaenzen', async () => {
    await luca.client.put('/capacity/global', { slots: [{ weekday: 1, minutes: 480 }] })
    const response = await luca.client.put('/capacity/global', {
      slots: [{ weekday: 2, minutes: 240 }],
    })
    expect(response.body.slots).toEqual([{ weekday: 2, minutes: 240 }])
  })

  it('loescht das Profil bei leerer Woche', async () => {
    await luca.client.put('/capacity/global', { slots: [{ weekday: 1, minutes: 480 }] })
    const response = await luca.client.put('/capacity/global', { slots: [] })
    expect(response.status).toBe(200)
    expect(response.body.slots).toEqual([])
    // „Keine Obergrenze" muss erreichbar bleiben — sonst liesse sich eine
    // einmal gesetzte Warnung nie wieder abstellen.
    expect((await luca.client.get('/capacity/global')).body.slots).toEqual([])
  })

  it('unterscheidet null Minuten von keinem Eintrag', async () => {
    await luca.client.put('/capacity/global', { slots: [{ weekday: 6, minutes: 0 }] })
    const response = await luca.client.get('/capacity/global')
    // Der Samstag ist ausdruecklich auf null gesetzt und steht deshalb drin;
    // die uebrigen Tage fehlen und haben damit gar keine Obergrenze.
    expect(response.body.slots).toEqual([{ weekday: 6, minutes: 0 }])
  })

  it('lehnt unmoegliche Wochentage und Minutenwerte ab', async () => {
    expect(
      (await luca.client.put('/capacity/global', { slots: [{ weekday: 0, minutes: 60 }] })).status,
    ).toBe(400)
    expect(
      (await luca.client.put('/capacity/global', { slots: [{ weekday: 8, minutes: 60 }] })).status,
    ).toBe(400)
    expect(
      (await luca.client.put('/capacity/global', { slots: [{ weekday: 1, minutes: 1441 }] }))
        .status,
    ).toBe(400)
  })
})

describe('Stichtag', () => {
  /** Die Profile des Mandanten direkt aus der Datenbank, juengstes zuerst. */
  async function profileOf(user: TestUser) {
    return harness.dataSource.query<Array<{ id: string; valid_from: string; slots: string }>>(
      `SELECT p.id, p.valid_from::text AS valid_from,
              (SELECT count(*) FROM capacity_slots s WHERE s.profile_id = p.id)::text AS slots
         FROM capacity_profiles p
        WHERE p.workspace_id = $1
        ORDER BY p.valid_from DESC`,
      [user.workspaceId],
    )
  }

  it('gibt dem gespeicherten Profil eine Id und den heutigen Stichtag', async () => {
    const leer = await luca.client.get('/capacity/global')
    const response = await luca.client.put('/capacity/global', {
      slots: [{ weekday: 1, minutes: 480 }],
    })
    expect(response.body.id).toEqual(expect.any(String))
    expect(response.body.id).not.toBe('')
    // Ein reines Kalenderdatum, kein Zeitstempel.
    expect(response.body.validFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(response.body.validFrom).toBe(leer.body.validFrom)
  })

  it('haelt je Mandant und Stichtag genau ein Profil', async () => {
    await luca.client.put('/capacity/global', { slots: [{ weekday: 1, minutes: 480 }] })
    const zweites = await luca.client.put('/capacity/global', {
      slots: [
        { weekday: 2, minutes: 240 },
        { weekday: 3, minutes: 240 },
      ],
    })

    // Zweimal am selben Tag geschrieben ersetzt — es entsteht keine zweite Zeile.
    const profile = await profileOf(luca)
    expect(profile).toHaveLength(1)
    expect(profile[0]).toMatchObject({ id: zweites.body.id, slots: '2' })
  })

  it('verbietet einen zweiten Stichtag gleichen Datums in der Datenbank', async () => {
    await luca.client.put('/capacity/global', { slots: [{ weekday: 1, minutes: 480 }] })
    const [vorhanden] = await profileOf(luca)

    await expect(
      harness.dataSource.query(
        `INSERT INTO capacity_profiles (workspace_id, valid_from) VALUES ($1, $2::date)`,
        [luca.workspaceId, vorhanden!.valid_from],
      ),
    ).rejects.toThrow(/ux_capacity_profiles_valid_from|duplicate key/)
  })

  it('laesst zwei Mandanten denselben Stichtag haben', async () => {
    const mara = await inviteUser(harness, luca, { email: 'mara@example.com' })
    const lucas = await luca.client.put('/capacity/global', {
      slots: [{ weekday: 1, minutes: 480 }],
    })
    const maras = await mara.client.put('/capacity/global', {
      slots: [{ weekday: 1, minutes: 120 }],
    })

    // Die Eindeutigkeit gilt je Mandant, nicht ueber alle.
    expect(maras.status).toBe(200)
    expect(maras.body.validFrom).toBe(lucas.body.validFrom)
    expect(maras.body.id).not.toBe(lucas.body.id)
  })

  it('liest das juengste Profil bis heute und laesst aeltere als Verlauf stehen', async () => {
    // Ein Profil aus der Vergangenheit, wie es eine fruehere Aenderung hinterliesse.
    const [alt] = await harness.dataSource.query<Array<{ id: string }>>(
      `INSERT INTO capacity_profiles (workspace_id, valid_from) VALUES ($1, '2020-01-01')
       RETURNING id`,
      [luca.workspaceId],
    )
    await harness.dataSource.query(
      `INSERT INTO capacity_slots (workspace_id, profile_id, weekday, minutes)
       VALUES ($1, $2, 5, 300)`,
      [luca.workspaceId, alt!.id],
    )

    const vorher = await luca.client.get('/capacity/global')
    expect(vorher.body).toMatchObject({
      id: alt!.id,
      validFrom: '2020-01-01',
      slots: [{ weekday: 5, minutes: 300 }],
    })

    const neu = await luca.client.put('/capacity/global', {
      slots: [{ weekday: 1, minutes: 480 }],
    })
    expect(neu.body.validFrom).not.toBe('2020-01-01')
    expect((await luca.client.get('/capacity/global')).body.slots).toEqual([
      { weekday: 1, minutes: 480 },
    ])
    // Das alte Profil bleibt — eine neue Arbeitszeit deutet die Vergangenheit nicht um.
    expect(await profileOf(luca)).toHaveLength(2)
  })

  it('beachtet ein Profil mit kuenftigem Stichtag noch nicht', async () => {
    await harness.dataSource.query(
      `INSERT INTO capacity_profiles (workspace_id, valid_from) VALUES ($1, '2999-01-01')`,
      [luca.workspaceId],
    )
    const response = await luca.client.get('/capacity/global')
    expect(response.body.id).toBe('')
    expect(response.body.slots).toEqual([])
  })
})

describe('Mandantengrenze', () => {
  it('trennt die Tagesobergrenzen zweier Mandanten', async () => {
    const mara = await inviteUser(harness, luca, { email: 'mara@example.com' })
    await luca.client.put('/capacity/global', { slots: [{ weekday: 1, minutes: 480 }] })

    expect((await mara.client.get('/capacity/global')).body.slots).toEqual([])

    // Und Maras Schreiben laesst Lucas Woche unberuehrt.
    await mara.client.put('/capacity/global', { slots: [] })
    expect((await luca.client.get('/capacity/global')).body.slots).toEqual([
      { weekday: 1, minutes: 480 },
    ])
  })

  it('zeigt die Obergrenze eines Mandanten nicht im Kalender eines anderen', async () => {
    const mara = await inviteUser(harness, luca, { email: 'mara@example.com' })
    // Der 01.09.2026 ist ein Dienstag (ISO-Wochentag 2).
    await luca.client.put('/capacity/global', { slots: [{ weekday: 2, minutes: 480 }] })

    const response = await mara.client.get('/calendar/window?from=2026-09-01&to=2026-09-01')
    expect(response.body.days[0].capacityMinutes).toBeNull()
  })
})

describe('Nur-Lese-Rolle', () => {
  it('laesst eine lesende Person die Obergrenze sehen, aber nicht aendern', async () => {
    await luca.client.put('/capacity/global', { slots: [{ weekday: 1, minutes: 480 }] })
    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`,
      [luca.userId],
    )

    const lesen = await luca.client.get('/capacity/global')
    expect(lesen.status).toBe(200)
    expect(lesen.body.slots).toEqual([{ weekday: 1, minutes: 480 }])

    expect((await luca.client.put('/capacity/global', { slots: [] })).status).toBe(403)
    expect((await luca.client.get('/capacity/global')).body.slots).toEqual([
      { weekday: 1, minutes: 480 },
    ])
  })
})

describe('Wirkung im Kalender', () => {
  it('meldet ohne Profil keine Obergrenze und keine Ueberlastung', async () => {
    const response = await luca.client.get('/calendar/window?from=2026-09-01&to=2026-09-07')
    expect(response.status).toBe(200)
    const tag = response.body.days[0]
    expect(tag.capacityMinutes).toBeNull()
    expect(tag.isOverloaded).toBe(false)
    expect(tag).not.toHaveProperty('projectBudgets')
  })

  it('reicht die hinterlegte Obergrenze in die Kalenderantwort durch', async () => {
    // Der 01.09.2026 ist ein Dienstag (ISO-Wochentag 2).
    await luca.client.put('/capacity/global', { slots: [{ weekday: 2, minutes: 480 }] })
    const response = await luca.client.get('/calendar/window?from=2026-09-01&to=2026-09-02')

    expect(response.body.days[0]).toMatchObject({ date: '2026-09-01', capacityMinutes: 480 })
    // Der Mittwoch hat keinen Eintrag — also gar keine Obergrenze.
    expect(response.body.days[1]).toMatchObject({ date: '2026-09-02', capacityMinutes: null })
  })
})
