import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useNow } from './useNow'

class FakeDocument extends EventTarget {
  visibilityState = 'visible'
}

let page: FakeDocument
let view: EventTarget

beforeEach(() => {
  vi.useFakeTimers()
  page = new FakeDocument()
  view = new EventTarget()
  vi.stubGlobal('document', page)
  vi.stubGlobal('window', view)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const at = (time: string): Date => new Date(`2026-12-24T${time}Z`)

describe('useNow', () => {
  it('springt auf die volle Minute, dazwischen nicht', () => {
    vi.setSystemTime(at('10:09:20.500'))
    const scope = effectScope()
    const now = scope.run(() => useNow())!
    expect(now.value).toEqual(at('10:09:20.500'))
    vi.advanceTimersByTime(39_000)
    expect(now.value).toEqual(at('10:09:20.500'))
    vi.advanceTimersByTime(500)
    expect(now.value).toEqual(at('10:10:00.000'))
    vi.advanceTimersByTime(60_000)
    expect(now.value).toEqual(at('10:11:00.000'))
    scope.stop()
  })

  it.each([
    ['visibilitychange', () => page],
    ['pageshow', () => view],
    ['focus', () => view],
  ] as const)('stellt sich bei %s sofort nach', (name, target) => {
    vi.setSystemTime(at('10:00:00.000'))
    const scope = effectScope()
    const now = scope.run(() => useNow())!
    // Im Hintergrund angehalten: Die Zeit vergeht, der Zeitgeber feuert nicht.
    vi.setSystemTime(at('11:30:15.000'))
    target().dispatchEvent(new Event(name))
    expect(now.value).toEqual(at('11:30:15.000'))
    vi.advanceTimersByTime(45_000)
    expect(now.value).toEqual(at('11:31:00.000'))
    scope.stop()
  })

  it('bleibt stehen, wenn die App nur verschwindet', () => {
    vi.setSystemTime(at('10:00:00.000'))
    const scope = effectScope()
    const now = scope.run(() => useNow())!
    vi.setSystemTime(at('10:00:30.000'))
    page.visibilityState = 'hidden'
    page.dispatchEvent(new Event('visibilitychange'))
    expect(now.value).toEqual(at('10:00:00.000'))
    scope.stop()
  })

  it('teilt einen Zeitgeber und räumt nach dem Letzten auf', () => {
    vi.setSystemTime(at('10:00:00.000'))
    const first = effectScope()
    const second = effectScope()
    first.run(() => useNow())
    second.run(() => useNow())
    expect(vi.getTimerCount()).toBe(1)
    first.stop()
    expect(vi.getTimerCount()).toBe(1)
    second.stop()
    expect(vi.getTimerCount()).toBe(0)
    page.dispatchEvent(new Event('visibilitychange'))
    expect(vi.getTimerCount()).toBe(0)
  })
})
