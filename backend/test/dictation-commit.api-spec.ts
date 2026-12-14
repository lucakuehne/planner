import { randomUUID } from 'node:crypto'
import { NotFoundException } from '@nestjs/common'
import { endOfLocalDayExclusive } from '@planner/shared'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ItemsService } from '../src/procurement/items.service'
import { ShopsService } from '../src/procurement/shops.service'
import {
  DICTATION_NOW,
  commit,
  commitOk,
  duplicatesOk,
  eventDraft,
  fixDictationClock,
  itemDraft,
  parse,
  parseBody,
  runRows,
  shipmentDraft,
  taskDraft,
} from './dictation-helpers'
import {
  createFirstUser,
  createItem,
  createShop,
  createTask,
  inviteUser,
  type TestUser,
} from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Karten übernehmen (`docs/spec-diktat.md`, 4.8, 7.4): Eintrag für Eintrag,
 * jeder in eigener Transaktion, idempotent über `dictation_entries`.
 *
 * Diese Datei läuft **ohne Schlüssel** (wie die vitest-Konfiguration ihn
 * setzt: leer): `commit` und `duplicates` gehen trotzdem, `parse` meldet
 * `DICTATION_DISABLED`. Kein `fetch` ist gesetzt; ein Netzaufruf liefe in die
 * Falle des Clients.
 */
let harness: ApiHarness
let luca: TestUser

beforeAll(async () => {
  expect(process.env.ANTHROPIC_API_KEY).toBe('')
  fixDictationClock()
  harness = await startApiHarness()
}, 180_000)

afterAll(async () => {
  await harness?.stop()
})

beforeEach(async () => {
  await harness.reset()
  luca = await createFirstUser(harness)
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function get(user: TestUser, path: string): Promise<any> {
  const response = await user.client.get(path)
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body
}

async function count(table: string, workspaceId: string = luca.workspaceId): Promise<number> {
  const [row] = await harness.dataSource.query<Array<{ n: number }>>(
    `SELECT count(*)::int AS n FROM ${table} WHERE workspace_id = $1`,
    [workspaceId],
  )
  return row!.n
}

async function shopsNamed(name: string): Promise<Array<{ id: string }>> {
  return harness.dataSource.query(
    `SELECT id FROM shops WHERE workspace_id = $1 AND lower(name) = lower($2) AND deleted_at IS NULL`,
    [luca.workspaceId, name],
  )
}

async function entryRows(): Promise<Array<{ entry_id: string; entity_id: string | null }>> {
  return harness.dataSource.query(`SELECT entry_id, entity_id FROM dictation_entries`)
}

describe('ohne Schlüssel', () => {
  it('Status meldet deaktiviert; parse → 503 DICTATION_DISABLED ohne Zeile; duplicates und commit gehen', async () => {
    const status = await get(luca, '/capture/dictation/status')
    expect(status).toEqual({
      enabled: false,
      model: 'claude-sonnet-5-5',
      usedToday: 0,
      dailyLimit: 50,
    })

    const parsed = await parse(luca, parseBody('Morgen um halb drei Zahnarzt.'))
    expect(parsed.status).toBe(503)
    expect(parsed.body.code).toBe('DICTATION_DISABLED')
    expect(await runRows(harness)).toHaveLength(0)

    await createTask(luca, { title: 'Steuererklärung abschicken' })
    const dup = await duplicatesOk(luca, [{ kind: 'TASK', title: 'Steuererklärung abschicken' }])
    expect(dup[0].duplicate).toMatchObject({ entityKind: 'TASK' })

    const [result] = await commitOk(luca, [{ entryId: randomUUID(), draft: taskDraft() }])
    expect(result).toMatchObject({ status: 'CREATED', kind: 'TASK', error: null })
  })
})

describe('Eintrag für Eintrag', () => {
  it('gültige werden gespeichert, ungültige und fachlich scheiternde FAILED, ohne Zeile', async () => {
    const deletedShop = await createShop(luca, 'Alter Laden')
    const removed = await luca.client.delete(`/procurement/shops/${deletedShop}`)
    expect([200, 204]).toContain(removed.status)

    const ids = Array.from({ length: 7 }, () => randomUUID())
    const results = await commitOk(luca, [
      { entryId: ids[0]!, draft: taskDraft({ title: 'Steuererklärung abschicken' }) },
      // Ungültig: keine Uhrzeit HH:MM.
      { entryId: ids[1]!, draft: eventDraft({ endTime: '25:00' }) },
      {
        entryId: ids[2]!,
        draft: { kind: 'CHANGE_NOTICE', title: 'Zahnarzt verschieben', fragment: '' },
      },
      {
        entryId: ids[3]!,
        draft: {
          kind: 'UNTYPED',
          title: 'Irgendwas',
          fragment: '',
          flags: [],
          hints: [],
          duplicate: null,
        },
      },
      // Fachlich: der Laden wurde inzwischen gelöscht.
      {
        entryId: ids[4]!,
        draft: itemDraft({ title: 'Kerzen', shops: [{ kind: 'MATCH', shopId: deletedShop }] }),
      },
      {
        entryId: ids[5]!,
        draft: itemDraft({ title: 'Vogelfutter', shops: [{ kind: 'NEW', newShop: 'Landi' }] }),
      },
      // Rote Marke (Ende vor Beginn): hält zurück, mit Feld.
      {
        entryId: ids[6]!,
        draft: eventDraft({ startTime: '15:00', endTime: '14:00', endDate: '2026-12-03' }),
      },
    ])

    expect(results.map((r) => r.entryId)).toEqual(ids)
    expect(results.map((r) => r.status)).toEqual([
      'CREATED',
      'FAILED',
      'FAILED',
      'FAILED',
      'FAILED',
      'CREATED',
      'FAILED',
    ])
    expect(results[1]).toMatchObject({
      kind: 'EVENT',
      id: null,
      createdShopIds: [],
      error: { code: 'INVALID', path: 'endTime' },
    })
    // Alte Hinweiskarten (Entscheid 23, abgelöst) legen nie etwas an und ändern nichts.
    expect(results[2]).toMatchObject({
      id: null,
      error: {
        code: 'INVALID',
        path: 'kind',
        message:
          'Diese alte Hinweiskarte ändert nichts. Bitte das Diktat neu aufteilen oder im Planer ändern.',
      },
    })
    expect(results[3]).toMatchObject({ id: null, error: { code: 'INVALID', path: 'kind' } })
    expect(results[4]).toMatchObject({
      kind: 'ITEM',
      id: null,
      error: { code: 'SHOP_DELETED', path: 'shops', message: 'Laden gelöscht' },
    })
    expect(results[6]).toMatchObject({ kind: 'EVENT', error: { code: 'INVALID' } })
    expect(['endTime', 'endDate']).toContain(results[6].error.path)

    // Gespeichert ist genau, was CREATED meldet.
    const task = await get(luca, `/tasks/${results[0].id}`)
    expect(task.title).toBe('Steuererklärung abschicken')
    const landi = await shopsNamed('Landi')
    expect(landi).toHaveLength(1)
    expect(results[5].createdShopIds).toEqual([landi[0]!.id])
    const item = await get(luca, `/procurement/items/${results[5].id}`)
    expect(item.name ?? item.item?.name).toBe('Vogelfutter')

    expect(await count('events')).toBe(0)
    expect(await count('tasks')).toBe(1)
    expect((await entryRows()).map((row) => row.entry_id).sort()).toEqual([ids[0], ids[5]].sort())
    expect((await entryRows()).every((row) => row.entity_id !== null)).toBe(true)
  })

  it('ein scheiternder Eintrag rollt seinen neuen Laden mit zurück; ein neuer Versuch legt an', async () => {
    const items = harness.app.get(ItemsService)
    vi.spyOn(items, 'createWithin').mockRejectedValueOnce(
      new NotFoundException('Erfundener Fehler mit Inhalt, der nie hinaus darf.'),
    )
    const entryId = randomUUID()
    const draft = itemDraft({ title: 'Blumenerde', shops: [{ kind: 'NEW', newShop: 'Hornbach' }] })
    const other = randomUUID()

    const results = await commitOk(luca, [
      { entryId, draft },
      { entryId: other, draft: taskDraft({ title: 'Balkon wischen' }) },
    ])
    expect(results[0]).toMatchObject({
      status: 'FAILED',
      kind: 'ITEM',
      id: null,
      createdShopIds: [],
      error: { code: 'NOT_FOUND', path: null },
    })
    expect(results[1].status).toBe('CREATED')
    expect(items.createWithin).toHaveBeenCalledTimes(1)
    // Der Laden entstand in der Transaktion des Eintrags und ist mit ihr weg.
    expect(await shopsNamed('Hornbach')).toHaveLength(0)
    expect((await entryRows()).map((row) => row.entry_id)).toEqual([other])

    const [retry] = await commitOk(luca, [{ entryId, draft }])
    expect(retry).toMatchObject({ status: 'CREATED', kind: 'ITEM' })
    const hornbach = await shopsNamed('Hornbach')
    expect(hornbach).toHaveLength(1)
    expect(retry.createdShopIds).toEqual([hornbach[0]!.id])
  })

  it('eine unerwartete Ausnahme meldet nur «Speichern fehlgeschlagen.»', async () => {
    vi.spyOn(harness.app.get(ItemsService), 'createWithin').mockRejectedValueOnce(
      new Error('Geheimer Datenbanktext'),
    )
    const [result] = await commitOk(luca, [{ entryId: randomUUID(), draft: itemDraft() }])
    expect(result).toMatchObject({
      status: 'FAILED',
      error: { code: 'ERROR', message: 'Speichern fehlgeschlagen.', path: null },
    })
    expect(JSON.stringify(result)).not.toContain('Geheim')
  })

  it('400 nur bei kaputtem Rumpf', async () => {
    const id = randomUUID()
    const twice = await commit(luca, [
      { entryId: id, draft: taskDraft() },
      { entryId: id, draft: taskDraft() },
    ])
    expect(twice.status).toBe(400)
    expect((await commit(luca, [])).status).toBe(400)
    const noUuid = await commit(luca, [{ entryId: 'nein', draft: taskDraft() }])
    expect(noUuid.status).toBe(400)
    // Ein kaputter Entwurf ist kein kaputter Rumpf: nur sein Eintrag scheitert.
    const [broken] = await commitOk(luca, [
      { entryId: randomUUID(), draft: { kind: 'TASK', title: 5 } },
    ])
    expect(broken).toMatchObject({ status: 'FAILED', error: { code: 'INVALID', path: 'title' } })
    expect(await count('tasks')).toBe(0)
  })
})

describe('Idempotenz', () => {
  it('zweimal dieselben entryIds: nichts doppelt, gleiche Antwort, auch nach Bearbeiten der Karte', async () => {
    const entries = [
      { entryId: randomUUID(), draft: taskDraft({ title: 'Präsentation überarbeiten' }) },
      { entryId: randomUUID(), draft: eventDraft({ title: 'Theater mit Mama' }) },
      {
        entryId: randomUUID(),
        draft: itemDraft({ title: 'Kerzen', shops: [{ kind: 'NEW', newShop: 'Coop City' }] }),
      },
      {
        entryId: randomUUID(),
        draft: shipmentDraft({
          title: 'Päckli für Grosi',
          shipmentType: 'SEND',
          sendBy: '2026-12-07',
        }),
      },
    ]
    const dictationId = randomUUID()
    const first = await commitOk(luca, entries, dictationId)
    expect(first.map((r) => r.status)).toEqual(['CREATED', 'CREATED', 'CREATED', 'CREATED'])
    expect(first.map((r) => r.kind)).toEqual(['TASK', 'EVENT', 'ITEM', 'SHIPMENT'])
    expect(first[2].createdShopIds).toHaveLength(1)

    const second = await commitOk(luca, entries, dictationId)
    expect(second).toEqual(first)

    // Bearbeitet (sogar in eine andere Art): die gespeicherte Antwort, nichts Neues.
    const edited = [
      { entryId: entries[0]!.entryId, draft: taskDraft({ title: 'Ganz anderer Titel' }) },
      { entryId: entries[1]!.entryId, draft: taskDraft({ title: 'Jetzt eine Aufgabe' }) },
      { entryId: entries[2]!.entryId, draft: itemDraft({ title: '' }) },
      entries[3]!,
    ]
    const third = await commitOk(luca, edited, randomUUID())
    expect(third).toEqual(first)

    expect(await count('tasks')).toBe(1)
    expect(await count('events')).toBe(1)
    expect(await count('procurement_items')).toBe(1)
    expect(await count('shipments')).toBe(1)
    expect(await shopsNamed('Coop City')).toHaveLength(1)
    const task = await get(luca, `/tasks/${first[0].id}`)
    expect(task.title).toBe('Präsentation überarbeiten')
  })

  it('dieselbe entryId gleichzeitig zweimal → ein Eintrag, beide Antworten gleich', async () => {
    const entry = {
      entryId: randomUUID(),
      draft: itemDraft({ title: 'Geschenkpapier', shops: [{ kind: 'NEW', newShop: 'Papeterie' }] }),
    }
    const [a, b] = await Promise.all([commitOk(luca, [entry]), commitOk(luca, [entry])])
    expect(a[0].status).toBe('CREATED')
    expect(b[0]).toEqual(a[0])
    expect(await count('procurement_items')).toBe(1)
    expect(await shopsNamed('Papeterie')).toHaveLength(1)
    expect(await entryRows()).toHaveLength(1)
  })

  it('entryId aus Mandant A in Mandant B → FAILED ohne Angaben, nichts angelegt', async () => {
    const entryId = randomUUID()
    const [mine] = await commitOk(luca, [{ entryId, draft: taskDraft({ title: 'Geheim A' }) }])
    expect(mine.status).toBe('CREATED')

    const partner = await inviteUser(harness, luca)
    const [theirs] = await commitOk(partner, [{ entryId, draft: taskDraft({ title: 'Von B' }) }])
    expect(theirs).toEqual({
      entryId,
      status: 'FAILED',
      kind: null,
      id: null,
      createdShopIds: [],
      noop: false,
      undoable: false,
      error: {
        code: 'ENTRY_TAKEN',
        message: 'Diese Karte lässt sich nicht speichern.',
        path: null,
      },
    })
    expect(JSON.stringify(theirs)).not.toContain(mine.id)
    expect(await count('tasks', partner.workspaceId)).toBe(0)
  })
})

describe('Läden', () => {
  it('zwei Karten mit demselben neuen Laden → ein Laden', async () => {
    const results = await commitOk(luca, [
      {
        entryId: randomUUID(),
        draft: itemDraft({ title: 'Vogelfutter', shops: [{ kind: 'NEW', newShop: 'Landi' }] }),
      },
      {
        entryId: randomUUID(),
        draft: itemDraft({ title: 'Blumenzwiebeln', shops: [{ kind: 'NEW', newShop: 'landi' }] }),
      },
      {
        entryId: randomUUID(),
        draft: shipmentDraft({
          title: 'Rasenmäher',
          shipmentType: 'EXPECTED',
          merchant: { kind: 'NEW', newShop: 'LANDI' },
        }),
      },
    ])
    expect(results.map((r) => r.status)).toEqual(['CREATED', 'CREATED', 'CREATED'])
    const landi = await shopsNamed('Landi')
    expect(landi).toHaveLength(1)
    expect(results[0].createdShopIds).toEqual([landi[0]!.id])
    expect(results[1].createdShopIds).toEqual([])
    expect(results[2].createdShopIds).toEqual([])
    const shipment = await get(luca, `/procurement/shipments/${results[2].id}`)
    expect(shipment.shopId ?? shipment.shipment?.shopId).toBe(landi[0]!.id)
  })

  it('Laden entsteht zwischen Vorprüfung und Anlegen (anderer commit): Eintrag einmal wiederholt, kein Fehler', async () => {
    const shopsService = harness.app.get(ShopsService)
    const original = shopsService.createWithin.bind(shopsService)
    let inner: any[] = []
    // Beim ersten Anlegen schiebt sich ein zweiter commit mit demselben neuen
    // Laden dazwischen und wird festgeschrieben, bevor der erste anlegt.
    const spy = vi
      .spyOn(shopsService, 'createWithin')
      .mockImplementationOnce(async (ctx, wc, request) => {
        inner = await commitOk(luca, [
          {
            entryId: randomUUID(),
            draft: itemDraft({
              title: 'Schrauben',
              shops: [{ kind: 'NEW', newShop: 'Hornbach' }],
            }),
          },
        ])
        return original(ctx, wc, request)
      })

    const [outer] = await commitOk(luca, [
      {
        entryId: randomUUID(),
        draft: itemDraft({ title: 'Blumenerde', shops: [{ kind: 'NEW', newShop: 'hornbach' }] }),
      },
    ])
    const hornbach = await shopsNamed('Hornbach')
    expect(hornbach).toHaveLength(1)
    expect(inner[0]).toMatchObject({ status: 'CREATED', createdShopIds: [hornbach[0]!.id] })
    // Die zweite Runde fand den Laden: angelegt, aber nicht von diesem Eintrag.
    expect(outer).toMatchObject({ status: 'CREATED', kind: 'ITEM', createdShopIds: [] })
    expect(spy).toHaveBeenCalledTimes(2)
    const item = await get(luca, `/procurement/items/${outer.id}`)
    const shops = (item.shops ?? item.item?.shops ?? []) as Array<{ shopId: string }>
    expect(shops.map((shop) => shop.shopId)).toEqual([hornbach[0]!.id])
  })

  it('Namenskonflikt zwischen parallelen commits: kein Fehler, ein Laden', async () => {
    for (const name of ['Hornbach', 'Jumbo', 'Obi', 'Bauhaus', 'Do it']) {
      const commits = Array.from({ length: 3 }, (_, i) =>
        commitOk(luca, [
          {
            entryId: randomUUID(),
            draft: itemDraft({
              title: `${name} Artikel ${i}`,
              shops: [{ kind: 'NEW', newShop: name }],
            }),
          },
        ]),
      )
      const results = (await Promise.all(commits)).flat()
      expect(results.map((r) => r.status)).toEqual(['CREATED', 'CREATED', 'CREATED'])
      const shops = await shopsNamed(name)
      expect(shops).toHaveLength(1)
      // Genau eine Karte hat den Laden angelegt.
      expect(results.flatMap((r) => r.createdShopIds)).toEqual([shops[0]!.id])
    }
  })

  it('besorgter Artikel → RELISTED mit der bestehenden Id', async () => {
    const brot = await createItem(luca, { name: 'Brot' })
    const acquired = await luca.client.post(`/procurement/items/${brot.item.id}/acquire`, {
      acquired: true,
    })
    expect(acquired.status).toBe(200)
    const [result] = await commitOk(luca, [
      { entryId: randomUUID(), draft: itemDraft({ title: 'Brot', relist: true }) },
    ])
    expect(result).toMatchObject({ status: 'RELISTED', kind: 'ITEM', id: brot.item.id })
    const [row] = await harness.dataSource.query<Array<{ relisted: boolean }>>(
      `SELECT relisted FROM dictation_entries WHERE entry_id = $1`,
      [result.entryId],
    )
    expect(row!.relisted).toBe(true)
    expect(await count('procurement_items')).toBe(1)
  })
})

describe('Fachliches', () => {
  it('Sendung READY mit planTask: legt die Gang-Aufgabe an und setzt readyAt auf dictatedAt', async () => {
    const post = await createShop(luca, 'Post Bahnhof')
    const [result] = await commitOk(luca, [
      {
        entryId: randomUUID(),
        draft: shipmentDraft({
          title: 'Mantel von Zalando',
          shipmentType: 'READY',
          merchant: { kind: 'NEW', newShop: 'Zalando' },
          pickupPlace: { kind: 'MATCH', shopId: post },
          pickupUntil: '2026-12-05',
          planTask: true,
        }),
      },
    ])
    expect(result).toMatchObject({ status: 'CREATED', kind: 'SHIPMENT' })
    const body = await get(luca, `/procurement/shipments/${result.id}`)
    const shipment = body.shipment ?? body
    expect(shipment).toMatchObject({
      direction: 'IN',
      title: 'Mantel von Zalando',
      readyAt: DICTATION_NOW.toISOString(),
      pickupShopId: post,
      pickupUntil: '2026-12-05',
      taskGenerated: true,
    })
    expect(shipment.task).not.toBeNull()
    const zalando = await shopsNamed('Zalando')
    expect(result.createdShopIds).toEqual([zalando[0]!.id])
    expect(shipment.shopId).toBe(zalando[0]!.id)
  })

  it('angehakte Duplikat-Karte legt den Eintrag ein zweites Mal an', async () => {
    const existing = await createTask(luca, { title: 'Sanitär anrufen' })
    const [result] = await commitOk(luca, [
      {
        entryId: randomUUID(),
        draft: taskDraft({
          title: 'Sanitär anrufen',
          duplicate: {
            source: 'EXISTING',
            entityKind: 'TASK',
            entityId: existing,
            label: 'Aufgabe Sanitär anrufen',
            match: 'TITLE',
          },
        }),
      },
    ])
    expect(result.status).toBe('CREATED')
    expect(result.id).not.toBe(existing)
    expect(await count('tasks')).toBe(2)
  })

  it('Aufgabenfrist kommt als exklusive Grenze des richtigen Tages zurück', async () => {
    const [result] = await commitOk(luca, [
      {
        entryId: randomUUID(),
        draft: taskDraft({ fromDate: '2026-12-02', dueDate: '2026-12-04', estimatedMinutes: 90 }),
      },
    ])
    const task = await get(luca, `/tasks/${result.id}`)
    // Fr 04.12. inklusiv = bis Sa 05.12. 00:00 Zürich.
    expect(task.latestEndAt).toBe(endOfLocalDayExclusive('2026-12-04').toISOString())
    expect(task.latestEndAt).toBe('2026-12-04T23:00:00.000Z')
    expect(task.earliestStartAt).toBe('2026-12-01T23:00:00.000Z')
    expect(task.estimatedDurationMinutes).toBe(90)
  })

  it('Termin mit Uhrzeit am Tag der Zeitumstellung', async () => {
    const results = await commitOk(luca, [
      // So 28.03.2027: ab 03:00 Sommerzeit (+02:00).
      {
        entryId: randomUUID(),
        draft: eventDraft({
          title: 'Brunch',
          date: '2027-03-28',
          startTime: '10:00',
          endTime: '11:30',
        }),
      },
      // So 31.10.2027: ab 03:00 wieder Winterzeit (+01:00).
      {
        entryId: randomUUID(),
        draft: eventDraft({
          title: 'Wanderung',
          date: '2027-10-31',
          startTime: '10:00',
          endTime: '16:00',
        }),
      },
      // Über die Umstellung hinweg: 01:30 bis 04:00 sind nur 1.5 Stunden.
      {
        entryId: randomUUID(),
        draft: eventDraft({
          title: 'Nachtschicht',
          date: '2027-03-28',
          startTime: '01:30',
          endTime: '04:00',
        }),
      },
    ])
    expect(results.map((r) => r.status)).toEqual(['CREATED', 'CREATED', 'CREATED'])
    const brunch = await get(luca, `/events/${results[0].id}`)
    expect(brunch).toMatchObject({
      startsAt: '2027-03-28T08:00:00.000Z',
      endsAt: '2027-03-28T09:30:00.000Z',
    })
    const hike = await get(luca, `/events/${results[1].id}`)
    expect(hike).toMatchObject({
      startsAt: '2027-10-31T09:00:00.000Z',
      endsAt: '2027-10-31T15:00:00.000Z',
    })
    const night = await get(luca, `/events/${results[2].id}`)
    expect(night).toMatchObject({
      startsAt: '2027-03-28T00:30:00.000Z',
      endsAt: '2027-03-28T02:00:00.000Z',
    })
  })

  it('protokolliert `created` wie beim Anlegen von Hand', async () => {
    const [result] = await commitOk(luca, [{ entryId: randomUUID(), draft: taskDraft() }])
    const log = await harness.dataSource.query<Array<{ action: string }>>(
      `SELECT action FROM activity_log WHERE entity_id = $1`,
      [result.id],
    )
    expect(log.map((row) => row.action)).toContain('created')
  })
})

describe('Rechte', () => {
  it('VIEWER → 403 für die ganze Anfrage, nichts angelegt', async () => {
    await harness.dataSource.query(
      `UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`,
      [luca.userId],
    )
    const response = await commit(luca, [
      { entryId: randomUUID(), draft: taskDraft() },
      { entryId: randomUUID(), draft: itemDraft({ shops: [{ kind: 'NEW', newShop: 'Landi' }] }) },
    ])
    expect(response.status).toBe(403)
    expect(await count('tasks')).toBe(0)
    expect(await count('procurement_items')).toBe(0)
    expect(await shopsNamed('Landi')).toHaveLength(0)
    expect(await entryRows()).toHaveLength(0)
  })
})
