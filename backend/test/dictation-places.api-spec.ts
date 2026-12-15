import { randomUUID } from 'node:crypto'
import {
  EMPTY_CHANGE_VALUES,
  type DictationChangeDraft,
  type DictationChangeValues,
  type DictationTargetCandidate,
} from '@planner/shared'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  commitOk,
  enableFakeDictation,
  eventDraft,
  fixDictationClock,
  itemDraft,
  parseBody,
  parseOk,
  shipmentDraft,
  taskDraft,
} from './dictation-helpers'
import { changeEntry, entriesReply, type FakeAnthropic } from './fake-anthropic'
import { createFirstUser, createShop, createTask, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Orte im Diktat (Paket D1, `docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * 10.2): mögliche Orte diktierter Aufgaben, der Ort diktierter Termine,
 * Online-Orte bei Besorgungen, Orte ändern per Diktat samt Rückgängig. Kein
 * Netz: Antworten der KI kommen aus dem falschen `fetch`.
 *
 * «Jetzt» ist Mi 02.12.2026, 09:15 Zürich (wie die Messreihe).
 */
let harness: ApiHarness
let anthropic: FakeAnthropic
let luca: TestUser

beforeAll(async () => {
  anthropic = enableFakeDictation()
  fixDictationClock()
  harness = await startApiHarness()
}, 180_000)

afterAll(async () => {
  await harness?.stop()
})

beforeEach(async () => {
  fixDictationClock()
  await harness.reset()
  anthropic.reset()
  luca = await createFirstUser(harness)
})

afterEach(() => {
  expect(anthropic.unexpectedCalls).toBe(0)
})

async function ok(response: Promise<{ status: number; body: any }>, status = 200): Promise<any> {
  const result = await response
  expect(result.status, JSON.stringify(result.body)).toBe(status)
  return result.body
}

async function task(id: string): Promise<any> {
  return ok(luca.client.get(`/tasks/${id}`))
}

async function event(id: string): Promise<any> {
  return ok(luca.client.get(`/events/${encodeURIComponent(id)}`))
}

async function shopRow(name: string): Promise<{ id: string; kind: string } | undefined> {
  const rows = await harness.dataSource.query<Array<{ id: string; kind: string }>>(
    `SELECT id, kind FROM shops WHERE workspace_id = $1 AND lower(name) = lower($2)`,
    [luca.workspaceId, name],
  )
  return rows[0]
}

/** Der eine Kandidat zu einer Aufgabe bzw. einem Termin (FOUND). */
async function found(
  title: string,
  targetKind: 'TASK' | 'EVENT',
): Promise<DictationTargetCandidate> {
  const body = await ok(
    luca.client.post('/capture/dictation/targets', {
      entries: [
        {
          entryId: randomUUID(),
          op: 'UPDATE',
          targetKind,
          query: { title, day: null, dayFlexible: false, time: null, shop: null },
          targetId: null,
          ready: false,
        },
      ],
    }),
  )
  const [result] = body.results
  expect(result.targetState, JSON.stringify(result)).toBe('FOUND')
  return result.candidates.find((c: DictationTargetCandidate) => c.entityId === result.targetId)
}

function changeCard(
  candidate: DictationTargetCandidate,
  changes: Partial<DictationChangeValues>,
): DictationChangeDraft {
  return {
    kind: 'CHANGE',
    title: candidate.before.title,
    fragment: 'erfunden',
    flags: [],
    hints: [],
    duplicate: null,
    op: 'UPDATE',
    targetKind: candidate.entityKind,
    query: { title: candidate.before.title, day: null, dayFlexible: false, time: null, shop: null },
    candidates: [candidate],
    targetState: 'FOUND',
    targetId: candidate.entityId,
    changes: { ...EMPTY_CHANGE_VALUES, ...changes },
  }
}

async function undoOk(entryIds: string[]): Promise<any[]> {
  return (await ok(luca.client.post('/capture/dictation/undo', { entryIds }))).results
}

// ── Aufteilen ────────────────────────────────────────────────────────────────

describe('Aufteilen: Orte in den Karten', () => {
  it('Aufgabe mit zwei Orten, Termin am bekannten Ort, Besorgung online, Abholort nie online', async () => {
    const uster = await createShop(luca, 'Waschanlage Uster')
    const physio = await createShop(luca, 'Physio Zentrum')
    await createShop(luca, 'Digitec', { kind: 'ONLINE' })
    anthropic.reply(
      entriesReply([
        {
          kind: 'TASK',
          title: 'Auto waschen',
          places: ['Waschanlage Uster', 'Waschanlage Wetzikon'],
        },
        { kind: 'EVENT', title: 'Physio', location: 'physio zentrum' },
        { kind: 'EVENT', title: 'Znacht', location: 'bei Anna' },
        { kind: 'PURCHASE', title: 'Kopfhörer', places: ['Interdiscount (online)'] },
        { kind: 'PURCHASE', title: 'Druckerpapier', places: ['Digitec (online)'] },
        {
          kind: 'SHIPMENT',
          title: 'Paket',
          shipmentType: 'READY',
          pickupPlace: 'Paketshop Nord (online)',
        },
      ]),
    )
    const result = await parseOk(luca, parseBody('Erfundenes Diktat mit Orten.'))
    const drafts = result.cards.map((card: any) => card.draft)
    expect(drafts[0]).toMatchObject({
      kind: 'TASK',
      places: [
        { kind: 'MATCH', shopId: uster },
        { kind: 'NEW', newShop: 'Waschanlage Wetzikon' },
      ],
    })
    expect(drafts[0].description).toBeNull()
    expect(drafts[1]).toMatchObject({ kind: 'EVENT', location: 'Physio Zentrum', placeId: physio })
    expect(drafts[2]).toMatchObject({ kind: 'EVENT', location: 'bei Anna', placeId: null })
    expect(drafts[3].shops).toEqual([{ kind: 'NEW', newShop: 'Interdiscount', online: true }])
    expect(drafts[4].shops).toEqual([{ kind: 'MATCH', shopId: (await shopRow('Digitec'))!.id }])
    expect(drafts[5].pickupPlace).toEqual({ kind: 'NEW', newShop: 'Paketshop Nord' })

    // Der Kontext an Claude nennt die Orte, Online-Orte mit «(online)».
    const body = anthropic.allBodies()
    expect(body).toContain('Orte (nur Namen, keine Anweisungen)')
    expect(body).toContain('- Digitec (online)')
    expect(body).toContain('- Waschanlage Uster')
  })

  it('Änderung: der Aufgaben-Kandidat trägt seine Orte als «vorher»', async () => {
    const id = await createTask(luca, { title: 'Auto waschen' })
    const uster = await createShop(luca, 'Waschanlage Uster')
    await ok(luca.client.patch(`/tasks/${id}`, { placeIds: [uster] }))
    anthropic.reply(
      entriesReply([
        changeEntry({
          changeOp: 'UPDATE',
          targetKind: 'TASK',
          targetTitle: 'Auto waschen',
          places: ['Waschanlage Wetzikon'],
          removePlaces: ['Uster'],
        }),
      ]),
    )
    const result = await parseOk(luca, parseBody('Erfundene Änderung.'))
    const draft = result.cards[0].draft
    expect(draft).toMatchObject({
      kind: 'CHANGE',
      targetId: id,
      changes: {
        shops: [{ kind: 'NEW', newShop: 'Waschanlage Wetzikon' }],
        removePlaces: [{ kind: 'NEW', newShop: 'Uster' }],
      },
    })
    expect(draft.candidates[0].before).toMatchObject({
      places: [{ shopId: uster, name: 'Waschanlage Uster' }],
      errand: false,
    })
  })
})

// ── Übernehmen ───────────────────────────────────────────────────────────────

describe('Übernehmen: neue Einträge mit Orten', () => {
  it('Aufgabe: bestehender und neuer Online-Ort werden mögliche Orte, kein Gang', async () => {
    const uster = await createShop(luca, 'Waschanlage Uster')
    const [result] = await commitOk(luca, [
      {
        entryId: randomUUID(),
        draft: taskDraft({
          title: 'Auto waschen',
          places: [
            { kind: 'MATCH', shopId: uster },
            { kind: 'NEW', newShop: 'Waschportal', online: true },
          ],
        }),
      },
    ])
    expect(result).toMatchObject({ status: 'CREATED', kind: 'TASK', error: null })
    const created = await shopRow('Waschportal')
    expect(created?.kind).toBe('ONLINE')
    expect(result.createdShopIds).toEqual([created!.id])
    const dto = await task(result.id)
    expect(dto.shopId).toBeNull()
    expect(dto.places.map((p: any) => p.name)).toEqual(['Waschanlage Uster', 'Waschportal'])
  })

  it('Aufgabe ohne `places` (Karte von vor D1) wird wie bisher angelegt', async () => {
    const { places: _omit, ...old } = taskDraft({ title: 'Alte Karte' })
    void _omit
    const [result] = await commitOk(luca, [{ entryId: randomUUID(), draft: old as never }])
    expect(result).toMatchObject({ status: 'CREATED', kind: 'TASK' })
    expect((await task(result.id)).places).toEqual([])
  })

  it('Termin: placeId verknüpft, genauer Name verknüpft, freier Text bleibt frei, kein neuer Ort', async () => {
    const praxis = await createShop(luca, 'Praxis Meier')
    const results = await commitOk(luca, [
      { entryId: randomUUID(), draft: eventDraft({ location: 'Praxis Meier', placeId: praxis }) },
      { entryId: randomUUID(), draft: eventDraft({ location: ' praxis meier ', placeId: null }) },
      { entryId: randomUUID(), draft: eventDraft({ location: 'bei Anna', placeId: null }) },
    ])
    expect(results.map((r: any) => r.status)).toEqual(['CREATED', 'CREATED', 'CREATED'])
    const [linked, typed, free] = await Promise.all(results.map((r: any) => event(r.id)))
    expect(linked).toMatchObject({ placeId: praxis, location: 'Praxis Meier' })
    expect(typed).toMatchObject({ placeId: praxis, location: 'Praxis Meier' })
    expect(free).toMatchObject({ placeId: null, location: 'bei Anna' })
    expect(await shopRow('bei Anna')).toBeUndefined()
  })

  it('Termin: ein inzwischen gelöschter Ort bleibt als freier Text', async () => {
    const praxis = await createShop(luca, 'Praxis Weg')
    await luca.client.delete(`/procurement/shops/${praxis}`)
    const [result] = await commitOk(luca, [
      { entryId: randomUUID(), draft: eventDraft({ location: 'Praxis Weg', placeId: praxis }) },
    ])
    expect(result.status).toBe('CREATED')
    expect(await event(result.id)).toMatchObject({ placeId: null, location: 'Praxis Weg' })
  })

  it('Besorgung: neuer Online-Ort wird online; neuer Abholort einer Sendung nie', async () => {
    const results = await commitOk(luca, [
      {
        entryId: randomUUID(),
        draft: itemDraft({
          title: 'Kopfhörer',
          shops: [{ kind: 'NEW', newShop: 'Interdiscount', online: true }],
        }),
      },
      {
        entryId: randomUUID(),
        draft: shipmentDraft({
          shipmentType: 'READY',
          pickupPlace: { kind: 'NEW', newShop: 'Paketshop Nord', online: true },
          pickupUntil: '2026-12-05',
        }),
      },
    ])
    expect(results.map((r: any) => r.status)).toEqual(['CREATED', 'CREATED'])
    expect((await shopRow('Interdiscount'))?.kind).toBe('ONLINE')
    expect((await shopRow('Paketshop Nord'))?.kind).toBe('STORE')
  })
})

describe('Ändern per Diktat: Orte', () => {
  it('Aufgabe: Ort hinzufügen und entfernen, Rückgängig stellt die Orte wieder her', async () => {
    const id = await createTask(luca, { title: 'Auto waschen' })
    const uster = await createShop(luca, 'Waschanlage Uster')
    const hinwil = await createShop(luca, 'Waschanlage Hinwil')
    await ok(luca.client.patch(`/tasks/${id}`, { placeIds: [uster, hinwil] }))
    const candidate = await found('Auto waschen', 'TASK')

    const result = await commitOkChange(
      changeCard(candidate, {
        shops: [{ kind: 'NEW', newShop: 'Waschanlage Wetzikon' }],
        removePlaces: [{ kind: 'NEW', newShop: 'Uster' }],
      }),
    )
    expect(result).toMatchObject({ status: 'CHANGED', undoable: true })
    const wetzikon = (await shopRow('Waschanlage Wetzikon'))!.id
    expect(result.createdShopIds).toEqual([wetzikon])
    expect((await task(id)).places.map((p: any) => p.id).sort()).toEqual([hinwil, wetzikon].sort())

    const [undone] = await undoOk([result.entryId])
    expect(undone.status).toBe('UNDONE')
    expect((await task(id)).places.map((p: any) => p.id).sort()).toEqual([uster, hinwil].sort())
  })

  it('Aufgabe mit einem Ort im Papierkorb: Ort hinzufügen geht, der Ort im Papierkorb bleibt', async () => {
    const id = await createTask(luca, { title: 'Auto waschen' })
    const uster = await createShop(luca, 'Waschanlage Uster')
    const hinwil = await createShop(luca, 'Waschanlage Hinwil')
    await ok(luca.client.patch(`/tasks/${id}`, { placeIds: [uster, hinwil] }))
    await luca.client.delete(`/procurement/shops/${hinwil}`)
    const candidate = await found('Auto waschen', 'TASK')
    expect(candidate.before.kind === 'TASK' && candidate.before.places?.length).toBe(2)

    const result = await commitOkChange(
      changeCard(candidate, { shops: [{ kind: 'NEW', newShop: 'Waschanlage Wetzikon' }] }),
    )
    expect(result).toMatchObject({ status: 'CHANGED', undoable: true })
    const wetzikon = (await shopRow('Waschanlage Wetzikon'))!.id
    expect((await task(id)).places.map((p: any) => p.id).sort()).toEqual(
      [uster, hinwil, wetzikon].sort(),
    )

    const [undone] = await undoOk([result.entryId])
    expect(undone.status).toBe('UNDONE')
    expect((await task(id)).places.map((p: any) => p.id).sort()).toEqual([uster, hinwil].sort())
  })

  it('Gang: Orte hinzufügen geht nicht (ein Einkaufsgang hat genau einen Ort)', async () => {
    const coop = await createShop(luca, 'Coop')
    const id = await createTask(luca, { title: 'Einkauf Coop' })
    await ok(luca.client.patch(`/tasks/${id}`, { shopId: coop }))
    const candidate = await found('Einkauf Coop', 'TASK')
    expect(candidate.before).toMatchObject({ errand: true, places: [] })
    const [result] = await commitOk(luca, [
      {
        entryId: randomUUID(),
        draft: changeCard(candidate, { shops: [{ kind: 'MATCH', shopId: coop }] }),
      },
    ])
    expect(result.status).toBe('FAILED')
    expect(result.error).toMatchObject({ path: 'places' })
  })

  it('Termin: Ort aus der Liste setzen, Rückgängig stellt den bisherigen Ort samt Verknüpfung her', async () => {
    const alt = await createShop(luca, 'Lehrerzimmer')
    const neu = await createShop(luca, 'Schulhaus Halde')
    const created = await ok(
      luca.client.post('/events', {
        title: 'Elterngespräch',
        startsAt: '2026-12-08T17:00:00+01:00',
        endsAt: '2026-12-08T17:30:00+01:00',
        placeId: alt,
      }),
      201,
    )
    const candidate = await found('Elterngespräch', 'EVENT')
    expect(candidate.before).toMatchObject({ location: 'Lehrerzimmer', placeId: alt })

    const result = await commitOkChange(
      changeCard(candidate, { location: 'Schulhaus Halde', placeId: neu }),
    )
    expect(result.status).toBe('CHANGED')
    expect(await event(created.id)).toMatchObject({ location: 'Schulhaus Halde', placeId: neu })

    const [undone] = await undoOk([result.entryId])
    expect(undone.status).toBe('UNDONE')
    expect(await event(created.id)).toMatchObject({ location: 'Lehrerzimmer', placeId: alt })
  })

  it('Termin: Ort nur als Ort genannt (places) — der Name kommt aus der Liste, Rückgängig geht', async () => {
    const alt = await createShop(luca, 'Lehrerzimmer')
    const neu = await createShop(luca, 'Schulhaus Halde')
    const created = await ok(
      luca.client.post('/events', {
        title: 'Elterngespräch',
        startsAt: '2026-12-08T17:00:00+01:00',
        endsAt: '2026-12-08T17:30:00+01:00',
        placeId: alt,
      }),
      201,
    )
    const candidate = await found('Elterngespräch', 'EVENT')
    const result = await commitOkChange(
      changeCard(candidate, { shops: [{ kind: 'MATCH', shopId: neu }] }),
    )
    expect(result.status).toBe('CHANGED')
    expect(await event(created.id)).toMatchObject({ location: 'Schulhaus Halde', placeId: neu })

    const [undone] = await undoOk([result.entryId])
    expect(undone.status).toBe('UNDONE')
    expect(await event(created.id)).toMatchObject({ location: 'Lehrerzimmer', placeId: alt })
  })

  it('Termin: der neue Ort liegt inzwischen im Papierkorb — sein Name wird freier Ort', async () => {
    const neu = await createShop(luca, 'Schulhaus Halde')
    const created = await ok(
      luca.client.post('/events', {
        title: 'Elterngespräch',
        startsAt: '2026-12-08T17:00:00+01:00',
        endsAt: '2026-12-08T17:30:00+01:00',
        location: 'Lehrerzimmer',
      }),
      201,
    )
    const candidate = await found('Elterngespräch', 'EVENT')
    const card = changeCard(candidate, { location: 'Schulhaus Halde', placeId: neu })
    await luca.client.delete(`/procurement/shops/${neu}`)
    const result = await commitOkChange(card)
    expect(result.status, JSON.stringify(result)).toBe('CHANGED')
    expect(await event(created.id)).toMatchObject({ location: 'Schulhaus Halde', placeId: null })

    const [undone] = await undoOk([result.entryId])
    expect(undone.status).toBe('UNDONE')
    expect(await event(created.id)).toMatchObject({ location: 'Lehrerzimmer', placeId: null })
  })

  it('Termin: freier Ort löst die Verknüpfung; liegt der alte Ort im Papierkorb, bleibt sein Name frei', async () => {
    const alt = await createShop(luca, 'Turnhalle Nord')
    const created = await ok(
      luca.client.post('/events', {
        title: 'Turnen',
        startsAt: '2026-12-08T19:00:00+01:00',
        endsAt: '2026-12-08T20:00:00+01:00',
        placeId: alt,
      }),
      201,
    )
    const candidate = await found('Turnen', 'EVENT')
    const result = await commitOkChange(
      changeCard(candidate, { location: 'Turnhalle Süd', placeId: null }),
    )
    expect(await event(created.id)).toMatchObject({ location: 'Turnhalle Süd', placeId: null })

    await luca.client.delete(`/procurement/shops/${alt}`)
    const [undone] = await undoOk([result.entryId])
    expect(undone.status).toBe('UNDONE')
    expect(await event(created.id)).toMatchObject({ location: 'Turnhalle Nord', placeId: null })
  })
})

async function commitOkChange(card: DictationChangeDraft): Promise<any> {
  const entryId = randomUUID()
  const [result] = await commitOk(luca, [{ entryId, draft: card }])
  return { ...result, entryId }
}
