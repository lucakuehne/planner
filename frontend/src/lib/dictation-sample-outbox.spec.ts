import type { DictationSampleRequest } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/client'
import {
  OUTBOX_MAX_AGE_MS,
  createSampleOutbox,
  isFinalRejection,
  memoryOutbox,
} from './dictation-sample-outbox'

/** Der Postausgang der aufbewahrten Diktate: im Hintergrund, ohne Verlust, ohne Fehler. */

const request = (parseId: string, flagged = false) =>
  ({ parseId, flagged }) as DictationSampleRequest

function setup(fail: () => unknown = () => null) {
  const backend = memoryOutbox()
  const sent: string[] = []
  const timers: Array<{ run: () => void; ms: number }> = []
  const state = {
    now: 1_000,
    person: { workspaceId: 'w', userId: 'u' } as { workspaceId: string; userId: string } | null,
  }
  const outbox = createSampleOutbox({
    backend,
    send: async (r) => {
      const error = fail()
      if (error) throw error
      sent.push(r.parseId)
    },
    person: () => state.person,
    now: () => state.now,
    setTimer: (run, ms) => void timers.push({ run, ms }),
  })
  return { outbox, backend, sent, timers, state }
}

describe('Postausgang', () => {
  it('sendet und leert sich', async () => {
    const t = setup()
    await t.outbox.add([request('a'), request('b')])
    expect(t.sent).toEqual(['a', 'b'])
    expect(await t.backend.list()).toEqual([])
  })

  it('ohne Empfang bleibt alles liegen und geht beim nächsten Anstoss', async () => {
    let offline = true
    const t = setup(() => (offline ? new TypeError('Failed to fetch') : null))
    await t.outbox.add([request('a')])
    expect(await t.backend.list()).toHaveLength(1)
    offline = false
    await t.outbox.flush()
    expect(t.sent).toEqual(['a'])
  })

  it('endgültig abgelehnt: weg; Störung und abgemeldet: später nochmals', async () => {
    const t = setup(() => new ApiError(400, 'nein'))
    await t.outbox.add([request('a')])
    expect(await t.backend.list()).toEqual([])
    expect([401, 408, 429, 500, 503].some((s) => isFinalRejection(new ApiError(s, '')))).toBe(false)
  })

  it('wartet «Rückgängig» ab; danach zurückgenommen geht nichts hinaus', async () => {
    const t = setup()
    await t.outbox.add([request('a')], 11_000)
    expect(t.sent).toEqual([])
    expect(t.timers[0]!.ms).toBe(11_000)
    await t.outbox.drop(['a'])
    t.state.now += 11_000
    await t.outbox.flush()
    expect(t.sent).toEqual([])
  })

  it('schickt nie unter einer anderen Person und verfällt nach 7 Tagen', async () => {
    const t = setup(() => new TypeError('offline'))
    await t.outbox.add([request('a')])
    t.state.person = { workspaceId: 'w2', userId: 'u2' }
    await t.outbox.flush()
    expect(await t.backend.list()).toHaveLength(1)
    t.state.now += OUTBOX_MAX_AGE_MS + 1
    await t.outbox.flush()
    expect(await t.backend.list()).toEqual([])
  })

  it('Schalter aus: nur ausdrücklich Gemeldetes bleibt', async () => {
    const t = setup(() => new TypeError('offline'))
    await t.outbox.add([request('a'), request('b', true)])
    await t.outbox.dropUnflagged()
    expect((await t.backend.list()).map((i) => i.request.parseId)).toEqual(['b'])
  })

  it('vor «Alle löschen»: alles Eigene weg, auch Gemeldetes und noch Wartendes', async () => {
    const t = setup()
    await t.outbox.add([request('a'), request('b', true)], 11_000)
    t.state.person = { workspaceId: 'w2', userId: 'u2' }
    await t.outbox.add([request('fremd')], 11_000)
    t.state.person = { workspaceId: 'w', userId: 'u' }
    await t.outbox.dropAll()
    expect((await t.backend.list()).map((i) => i.request.parseId)).toEqual(['fremd'])
    t.state.now += 11_000
    await t.outbox.flush()
    expect(t.sent).toEqual([])
  })

  it('«Alle löschen» wartet eine laufende Sendung ab; danach geht nichts mehr hinaus', async () => {
    const sent: string[] = []
    let release = () => {}
    const outbox = createSampleOutbox({
      backend: memoryOutbox(),
      send: async (r) => {
        await new Promise<void>((resolve) => (release = resolve))
        sent.push(r.parseId)
      },
      person: () => ({ workspaceId: 'w', userId: 'u' }),
      now: () => 0,
      setTimer: () => undefined,
    })
    const adding = outbox.add([request('a'), request('b')])
    await new Promise((resolve) => setTimeout(resolve))
    let done = false
    const dropping = outbox.dropAll().then(() => (done = true))
    await new Promise((resolve) => setTimeout(resolve))
    expect(done).toBe(false)
    release()
    await Promise.all([adding, dropping])
    expect(sent).toEqual(['a'])
  })

  it('nach «Rückgängig» erneut verworfen: geht wieder hinaus', async () => {
    const t = setup()
    await t.outbox.add([request('a')], 11_000)
    await t.outbox.drop(['a'])
    await t.outbox.add([request('a')])
    expect(t.sent).toEqual(['a'])
  })

  it('ein kaputter Speicher wirft nie', async () => {
    const broken = () => Promise.reject(new Error('kaputt'))
    const outbox = createSampleOutbox({
      backend: { list: broken, put: broken, remove: broken },
      send: async () => undefined,
      person: () => ({ workspaceId: 'w', userId: 'u' }),
      now: () => 0,
      setTimer: () => undefined,
    })
    await expect(outbox.add([request('a')])).resolves.toBeUndefined()
    await expect(outbox.dropUnflagged()).resolves.toBeUndefined()
    await expect(outbox.dropAll()).resolves.toBeUndefined()
  })
})
