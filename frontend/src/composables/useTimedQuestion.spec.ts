import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import { useTimedQuestion } from './useTimedQuestion'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-24T10:08:30.000Z'))
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
  vi.stubGlobal('window', new EventTarget())
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useTimedQuestion', () => {
  it('verschwindet, sobald die Zeit um ist, und bleibt ohne Zeit stehen', async () => {
    const scope = effectScope()
    const [timed, open] = scope.run(() => [useTimedQuestion(), useTimedQuestion()])!
    timed!.value = { until: '2026-12-24T10:10:00.000Z' }
    open!.value = { until: null }
    vi.advanceTimersByTime(30_000)
    await nextTick()
    expect(timed!.value).not.toBeNull()
    vi.advanceTimersByTime(60_000)
    await nextTick()
    expect(timed!.value).toBeNull()
    expect(open!.value).not.toBeNull()
    scope.stop()
  })
})
