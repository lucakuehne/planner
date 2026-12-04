import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QueuedTick } from './offline-ticks'

/**
 * Die Offline-Warteschlange.
 *
 * Node kennt kein IndexedDB — genau der Fall des privaten Fensters, in dem
 * das Modul auf die `Map` im Speicher zurückfällt. Jeder Test lädt das Modul
 * frisch, weil es die geöffnete Datenbank (bzw. deren Fehlen) für die
 * Sitzung merkt.
 */
async function load() {
  vi.resetModules()
  return import('./offline-ticks')
}

function tick(overrides: Partial<QueuedTick> = {}): QueuedTick {
  return {
    itemId: 'milch',
    workspaceId: 'w1',
    acquired: true,
    shopId: 'coop',
    tickPosition: 0,
    tickedAt: '2026-12-01T10:00:00.000Z',
    queuedAt: '2026-12-01T10:00:01.000Z',
    attempts: 0,
    ...overrides,
  }
}

describe('offline-ticks ohne IndexedDB', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', undefined)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('haelt die Haken im Speicher', async () => {
    const ticks = await load()
    await ticks.queueTick(tick())
    expect(await ticks.pendingTicks('w1')).toEqual([tick()])
  })

  it('laesst den letzten Zielzustand je Artikel gewinnen', async () => {
    const ticks = await load()
    await ticks.queueTick(tick({ acquired: true }))
    await ticks.queueTick(tick({ acquired: false, queuedAt: '2026-12-01T10:00:05.000Z' }))
    const pending = await ticks.pendingTicks('w1')
    expect(pending).toHaveLength(1)
    expect(pending[0]!.acquired).toBe(false)
  })

  it('entfernt nur einen unveraenderten Haken', async () => {
    const ticks = await load()
    await ticks.queueTick(tick({ queuedAt: 'a' }))
    // Inzwischen zurueckgenommen: der neuere Zielzustand bleibt stehen.
    await ticks.queueTick(tick({ acquired: false, queuedAt: 'b' }))
    await ticks.removeTick('milch', 'a')
    expect(await ticks.pendingTicks('w1')).toHaveLength(1)
    await ticks.removeTick('milch', 'b')
    expect(await ticks.pendingTicks('w1')).toEqual([])
  })

  it('liefert nur die Haken des Mandanten, nach queuedAt', async () => {
    const ticks = await load()
    await ticks.queueTick(tick({ itemId: 'b', queuedAt: '2026-12-01T10:00:03.000Z' }))
    await ticks.queueTick(tick({ itemId: 'a', queuedAt: '2026-12-01T10:00:02.000Z' }))
    await ticks.queueTick(tick({ itemId: 'fremd', workspaceId: 'w2' }))
    expect((await ticks.pendingTicks('w1')).map((t) => t.itemId)).toEqual(['a', 'b'])
    expect((await ticks.pendingTicks('w2')).map((t) => t.itemId)).toEqual(['fremd'])
  })

  it('gibt Kopien heraus, keine Verweise in die Ablage', async () => {
    const ticks = await load()
    await ticks.queueTick(tick())
    const [first] = await ticks.pendingTicks('w1')
    first!.acquired = false
    expect((await ticks.pendingTicks('w1'))[0]!.acquired).toBe(true)
  })

  it('zaehlt Versuche nur am unveraenderten Haken', async () => {
    const ticks = await load()
    await ticks.queueTick(tick({ queuedAt: 'a' }))
    await ticks.noteTickAttempt('milch', 'a')
    await ticks.noteTickAttempt('milch', 'alt')
    expect((await ticks.pendingTicks('w1'))[0]!.attempts).toBe(1)
  })

  it('leert beim Abmelden alles', async () => {
    const ticks = await load()
    await ticks.queueTick(tick())
    await ticks.queueTick(tick({ itemId: 'x', workspaceId: 'w2' }))
    await ticks.clearTicks()
    expect(await ticks.pendingTicks('w1')).toEqual([])
    expect(await ticks.pendingTicks('w2')).toEqual([])
  })
})

describe('offline-ticks mit kaputtem IndexedDB', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('faellt auf den Speicher zurueck, wenn das Oeffnen wirft', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw new Error('SecurityError')
      },
    })
    const ticks = await load()
    await ticks.queueTick(tick())
    expect(await ticks.pendingTicks('w1')).toHaveLength(1)
  })

  it('faellt auf den Speicher zurueck, wenn das Oeffnen scheitert', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => {
        const request: Record<string, unknown> = {}
        queueMicrotask(() => (request.onerror as () => void)())
        return request
      },
    })
    const ticks = await load()
    await ticks.queueTick(tick())
    await ticks.removeTick('milch', tick().queuedAt)
    expect(await ticks.pendingTicks('w1')).toEqual([])
  })
})
