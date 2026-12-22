import type { ProcurementItemDto, ProcurementItemListDto, ShopModeDto } from '@planner/shared'
import { QueryClient } from '@tanstack/vue-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { qk } from '@/api/queryKeys'

/**
 * Abhaken mit Offline-Warteschlange.
 *
 * Geprüft werden die Regeln aus der Spezifikation (4.4): wann ein Haken
 * wartet und wann er zurückgenommen wird, was beim Nachsenden verworfen wird
 * und was bleibt — und dass wartende Haken über alten Serverdaten liegen.
 *
 * Node hat kein IndexedDB; die Warteschlange läuft also im Speicher. Jeder
 * Test lädt beide Module frisch, damit Zähler und Warteschlange leer sind.
 */
async function load() {
  vi.resetModules()
  const ticks = await import('./useItemTicks')
  const store = await import('@/lib/offline-ticks')
  return { ...ticks, store }
}

function item(id: string, overrides: Partial<ProcurementItemDto> = {}): ProcurementItemDto {
  return {
    id,
    name: id,
    quantity: null,
    note: null,
    neededBy: null,
    acquiredAt: null,
    listedAt: '2026-11-30T10:00:00.000Z',
    orderedAt: null,
    orderedShopId: null,
    orderedShopName: null,
    state: 'OPEN',
    mainShopId: 'coop',
    shops: [],
    shipments: [],
    missing: [],
    notNeeded: [],
    createdAt: '2026-11-30T10:00:00.000Z',
    updatedAt: '2026-11-30T10:00:00.000Z',
    ...overrides,
  }
}

const networkError = () => new TypeError('Failed to fetch')

interface Setup {
  queryClient: QueryClient
  send: ReturnType<typeof vi.fn>
  notify: ReturnType<typeof vi.fn>
  online: { value: boolean }
}

async function setup(sendImpl?: (...args: unknown[]) => Promise<unknown>) {
  const loaded = await load()
  const queryClient = new QueryClient()
  const send = vi.fn(sendImpl ?? (async () => ({})))
  const notify = vi.fn()
  const online = { value: true }
  let clock = Date.parse('2026-12-01T10:00:00.000Z')
  loaded.configureItemTicks({
    queryClient,
    workspaceId: () => 'w1',
    send,
    notify,
    isOnline: () => online.value,
    now: () => new Date((clock += 1000)),
    timeoutMs: 50,
  })
  const env: Setup = { queryClient, send, notify, online }
  return { ...loaded, ...env, pending: loaded.usePendingTicks() }
}

function seedList(queryClient: QueryClient, items: ProcurementItemDto[]): void {
  queryClient.setQueryData<ProcurementItemListDto>(qk.procurement.items({ acquiredLimit: 50 }), {
    items,
    acquiredTotal: 0,
  })
}

function listed(queryClient: QueryClient): ProcurementItemDto[] {
  return (
    queryClient.getQueryData<ProcurementItemListDto>(qk.procurement.items({ acquiredLimit: 50 }))
      ?.items ?? []
  )
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', undefined)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Abhaken im Ladenmodus', () => {
  it('legt einen Haken bei Netzfehler in die Warteschlange und laesst ihn sichtbar', async () => {
    const t = await setup(async () => {
      throw networkError()
    })
    seedList(t.queryClient, [item('milch')])

    expect(await t.tickItem(item('milch'), true, 'coop')).toBe('queued')

    const queue = await t.store.pendingTicks('w1')
    expect(queue).toHaveLength(1)
    expect(queue[0]).toMatchObject({ itemId: 'milch', acquired: true, shopId: 'coop' })
    expect(listed(t.queryClient)[0]!.state).toBe('ACQUIRED')
    expect(t.notify).not.toHaveBeenCalled()
  })

  it('wartet auch bei 5xx, 408, 429 und 401', async () => {
    for (const status of [500, 503, 408, 429, 401]) {
      const t = await setup(async () => {
        throw new ApiError(status, 'x')
      })
      expect(await t.tickItem(item('milch'), true, 'coop'), String(status)).toBe('queued')
    }
  })

  it('wartet bei Zeitueberschreitung', async () => {
    const t = await setup(
      (_id, _body, signal) =>
        new Promise((_resolve, reject) => {
          ;(signal as AbortSignal).addEventListener('abort', () =>
            reject(new DOMException('Abgebrochen', 'AbortError')),
          )
        }),
    )
    expect(await t.tickItem(item('milch'), true, 'coop')).toBe('queued')
  })

  it('schickt offline gar nicht erst, sondern wartet gleich', async () => {
    const t = await setup()
    t.online.value = false
    expect(await t.tickItem(item('milch'), true, 'coop')).toBe('queued')
    expect(t.send).not.toHaveBeenCalled()
  })

  it('verwirft bei anderen 4xx und nimmt den Haken zurueck', async () => {
    const t = await setup(async () => {
      throw new ApiError(404, 'Diesen Artikel gibt es nicht.')
    })
    seedList(t.queryClient, [item('milch')])
    expect(await t.tickItem(item('milch'), true, 'coop')).toBe('failed')
    expect(await t.store.pendingTicks('w1')).toEqual([])
    expect(listed(t.queryClient)[0]!.state).toBe('OPEN')
    expect(t.notify).toHaveBeenCalledWith('Besorgen', 'Diesen Artikel gibt es nicht.')
  })

  it('beginnt zwei Einkaeufe einer Sitzung beide bei tickPosition 0', async () => {
    const t = await setup()
    t.startTrip('coop')
    await t.tickItem(item('a'), true, 'coop')
    await t.tickItem(item('b'), true, 'coop')
    t.startTrip('coop')
    await t.tickItem(item('c'), true, 'coop')

    const positions = t.send.mock.calls.map(([id, body]) => [id, (body as any).tickPosition])
    expect(positions).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 0],
    ])
  })

  it('schickt Laden und Zeitpunkt mit, beim Zuruecknehmen ohne Position', async () => {
    const t = await setup()
    t.startTrip('coop')
    await t.tickItem(item('a'), true, 'coop')
    await t.tickItem(item('a', { acquiredAt: '2026-12-01T10:00:00.000Z' }), false, 'coop')
    expect(t.send.mock.calls[0]![1]).toMatchObject({
      acquired: true,
      shopId: 'coop',
      tickPosition: 0,
    })
    expect(t.send.mock.calls[0]![1].tickedAt).toEqual(expect.any(String))
    expect(t.send.mock.calls[1]![1]).toMatchObject({ acquired: false, tickPosition: null })
  })

  it('raeumt einen ueberholten wartenden Haken weg, wenn der neue durchkommt', async () => {
    let fail = true
    const t = await setup(async () => {
      if (fail) throw networkError()
      return {}
    })
    await t.tickItem(item('milch'), true, 'coop')
    expect(t.pending.value).toHaveLength(1)
    fail = false
    await t.tickItem(item('milch', { acquiredAt: 'x' }), false, 'coop')
    expect(await t.store.pendingTicks('w1')).toEqual([])
    expect(t.pending.value).toEqual([])
  })
})

describe('Abhaken in der Liste', () => {
  it('nimmt den Haken bei Netzfehler zurueck und meldet es', async () => {
    const t = await setup(async () => {
      throw networkError()
    })
    seedList(t.queryClient, [item('milch')])

    expect(await t.tickItem(item('milch'), true, null)).toBe('failed')

    expect(await t.store.pendingTicks('w1')).toEqual([])
    expect(listed(t.queryClient)[0]!.state).toBe('OPEN')
    expect(listed(t.queryClient)[0]!.acquiredAt).toBeNull()
    expect(t.notify).toHaveBeenCalledWith(
      'Besorgen',
      'Kein Empfang – der Haken wurde nicht gespeichert.',
    )
  })

  it('lernt nichts: ohne Laden und ohne Position', async () => {
    const t = await setup()
    await t.tickItem(item('milch'), true, null)
    expect(t.send.mock.calls[0]![1]).toEqual({ acquired: true })
  })

  it('setzt den Haken optimistisch auch im Ladenmodus-Cache', async () => {
    let release: () => void = () => {}
    const t = await setup(() => new Promise((resolve) => (release = () => resolve({}))))
    t.queryClient.setQueryData<ShopModeDto>(qk.procurement.shopMode('coop'), {
      shop: {} as never,
      items: [item('milch')],
      pickups: [],
      dropoffs: [],
      task: null,
      tasks: [],
    })
    const running = t.tickItem(item('milch'), true, null)
    const mode = t.queryClient.getQueryData<ShopModeDto>(qk.procurement.shopMode('coop'))!
    expect(mode.items[0]!.acquiredAt).not.toBeNull()
    release()
    expect(await running).toBe('sent')
  })
})

describe('Nachsenden', () => {
  async function queueThree(t: Awaited<ReturnType<typeof setup>>) {
    for (const [id, at] of [
      ['b', '2026-12-01T09:00:02.000Z'],
      ['a', '2026-12-01T09:00:01.000Z'],
      ['c', '2026-12-01T09:00:03.000Z'],
    ] as const) {
      await t.store.queueTick({
        itemId: id,
        workspaceId: 'w1',
        acquired: true,
        shopId: 'coop',
        tickPosition: 0,
        tickedAt: at,
        queuedAt: at,
        attempts: 0,
      })
    }
  }

  it('schickt in der Reihenfolge des Abhakens und leert die Warteschlange', async () => {
    const t = await setup()
    await queueThree(t)
    await t.flushTicks()
    expect(t.send.mock.calls.map(([id]) => id)).toEqual(['a', 'b', 'c'])
    expect(await t.store.pendingTicks('w1')).toEqual([])
    expect(t.pending.value).toEqual([])
  })

  it('verwirft bei 404 mit Hinweis', async () => {
    const t = await setup(async (id) => {
      if (id === 'b') throw new ApiError(404, 'weg')
      return {}
    })
    await queueThree(t)
    await t.flushTicks()
    expect(await t.store.pendingTicks('w1')).toEqual([])
    expect(t.notify).toHaveBeenCalledWith('Besorgen', 'Ein Haken liess sich nicht nachtragen.')
  })

  it('behaelt bei 401 und bricht ab', async () => {
    const t = await setup(async (id) => {
      if (id === 'b') throw new ApiError(401, 'abgelaufen')
      return {}
    })
    await queueThree(t)
    await t.flushTicks()
    // «a» ist durch, «b» scheitert, «c» wird gar nicht erst versucht.
    expect(t.send.mock.calls.map(([id]) => id)).toEqual(['a', 'b'])
    const left = await t.store.pendingTicks('w1')
    expect(left.map((tick) => tick.itemId)).toEqual(['b', 'c'])
    expect(left[0]!.attempts).toBe(1)
    expect(t.notify).not.toHaveBeenCalled()
  })

  it('behaelt bei Netzfehler', async () => {
    const t = await setup(async () => {
      throw networkError()
    })
    await queueThree(t)
    await t.flushTicks()
    expect(await t.store.pendingTicks('w1')).toHaveLength(3)
  })

  it('schickt offline nichts', async () => {
    const t = await setup()
    await queueThree(t)
    t.online.value = false
    await t.flushTicks()
    expect(t.send).not.toHaveBeenCalled()
    expect(t.pending.value).toHaveLength(3)
  })

  it('haengt einen zweiten Aufruf an den laufenden Durchgang', async () => {
    const t = await setup()
    await queueThree(t)
    await Promise.all([t.flushTicks(), t.flushTicks()])
    expect(t.send).toHaveBeenCalledTimes(3)
  })
})

describe('Ueberlagerung', () => {
  it('laesst einen wartenden Haken nach einer Entwertung mit alten Serverdaten abgehakt', async () => {
    const t = await setup(async () => {
      throw networkError()
    })
    seedList(t.queryClient, [item('milch'), item('brot')])
    await t.tickItem(item('milch'), true, 'coop')

    // Wiederverbunden: die Liste kommt neu — noch ohne den Haken.
    seedList(t.queryClient, [item('milch'), item('brot')])
    const shown = t.overlayPendingTicks(listed(t.queryClient), t.pending.value)

    expect(shown.find((i) => i.id === 'milch')!.state).toBe('ACQUIRED')
    expect(shown.find((i) => i.id === 'milch')!.acquiredAt).not.toBeNull()
    expect(shown.find((i) => i.id === 'brot')!.state).toBe('OPEN')
  })

  it('zeigt ein wartendes Zuruecknehmen als offen', async () => {
    const t = await setup()
    const shown = t.overlayPendingTicks(
      [item('milch', { acquiredAt: '2026-12-01T08:00:00.000Z', state: 'ACQUIRED' })],
      [
        {
          itemId: 'milch',
          workspaceId: 'w1',
          acquired: false,
          shopId: 'coop',
          tickPosition: null,
          tickedAt: '2026-12-01T09:00:00.000Z',
          queuedAt: '2026-12-01T09:00:00.000Z',
          attempts: 0,
        },
      ],
    )
    expect(shown[0]!.state).toBe('OPEN')
    expect(shown[0]!.acquiredAt).toBeNull()
  })

  it('zeigt ein wartendes Zuruecknehmen eines bestellten Artikels als bestellt', async () => {
    const t = await setup()
    const shown = t.overlayPendingTicks(
      [
        item('maus', {
          acquiredAt: '2026-12-01T08:00:00.000Z',
          orderedAt: '2026-11-30T12:00:00.000Z',
          state: 'ACQUIRED',
        }),
      ],
      [
        {
          itemId: 'maus',
          workspaceId: 'w1',
          acquired: false,
          shopId: 'coop',
          tickPosition: null,
          tickedAt: '2026-12-01T09:00:00.000Z',
          queuedAt: '2026-12-01T09:00:00.000Z',
          attempts: 0,
        },
      ],
    )
    expect(shown[0]!.state).toBe('ORDERED')
  })

  it('laesst Serverdaten stehen, die schon dem Zielzustand entsprechen', async () => {
    const t = await setup()
    const server = item('milch', { acquiredAt: '2026-12-01T08:00:00.000Z', state: 'ACQUIRED' })
    const shown = t.overlayPendingTicks(
      [server],
      [
        {
          itemId: 'milch',
          workspaceId: 'w1',
          acquired: true,
          shopId: 'coop',
          tickPosition: 0,
          tickedAt: '2026-12-01T09:00:00.000Z',
          queuedAt: '2026-12-01T09:00:00.000Z',
          attempts: 0,
        },
      ],
    )
    expect(shown[0]).toBe(server)
  })
})

describe('Reihenfolge und Neuladen', () => {
  it('wartet ein laufendes Nachsenden ab, bevor ein neuer Haken geht', async () => {
    const releases: Array<() => void> = []
    const t = await setup(() => new Promise((resolve) => releases.push(() => resolve({}))))
    await t.store.queueTick({
      itemId: 'milch',
      workspaceId: 'w1',
      acquired: true,
      shopId: 'coop',
      tickPosition: 0,
      tickedAt: '2026-12-01T09:00:00.000Z',
      queuedAt: '2026-12-01T09:00:00.000Z',
      attempts: 0,
    })
    const flushing = t.flushTicks()
    await vi.waitFor(() => expect(t.send).toHaveBeenCalledTimes(1))

    // Der Haken wird zurückgenommen, während der alte noch unterwegs ist.
    const untick = t.tickItem(item('milch', { acquiredAt: 'x', state: 'ACQUIRED' }), false, null)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(t.send).toHaveBeenCalledTimes(1)

    releases[0]!()
    await flushing
    await vi.waitFor(() => expect(t.send).toHaveBeenCalledTimes(2))
    releases[1]!()
    expect(await untick).toBe('sent')
    expect(t.send.mock.calls.map(([, body]) => (body as { acquired: boolean }).acquired)).toEqual([
      true,
      false,
    ])
  })

  it('bricht ein laufendes Neuladen ab, damit es den Haken nicht überschreibt', async () => {
    let release: () => void = () => {}
    const t = await setup(() => new Promise((resolve) => (release = () => resolve({}))))
    seedList(t.queryClient, [item('milch'), item('brot')])
    // Ein Neuladen, das vor dem Haken losging und mit altem Stand zurückkäme.
    let answer: (value: ProcurementItemListDto) => void = () => {}
    const refetch = t.queryClient.fetchQuery({
      queryKey: qk.procurement.items({ acquiredLimit: 50 }),
      queryFn: () => new Promise<ProcurementItemListDto>((resolve) => (answer = resolve)),
      staleTime: 0,
    })

    const running = t.tickItem(item('brot'), true, null)
    answer({ items: [item('milch'), item('brot')], acquiredTotal: 0 })
    await refetch.catch(() => undefined)
    expect(listed(t.queryClient).find((i) => i.id === 'brot')!.state).toBe('ACQUIRED')
    release()
    expect(await running).toBe('sent')
  })
})
