import { MutationObserver, QueryClient, onlineManager } from '@tanstack/vue-query'
import { afterEach, describe, expect, it } from 'vitest'
import { DICTATION_NETWORK_MODE } from './queries'

/**
 * Review Lens 2, Nr. 2: Nach einem `offline`-Ereignis (Tunnel) hielte
 * TanStack Query eine Mutation mit der Vorgabe `networkMode: 'online'` still
 * an. Die Diktat-Mutationen laufen deshalb mit `always`: Der Netzfehler
 * kommt an («Kein Empfang»), und nichts wird später ungefragt nachgeschickt.
 */

afterEach(() => {
  onlineManager.setOnline(true)
})

const loadFailed = () => Promise.reject(new TypeError('Load failed'))

describe('Diktat-Mutationen ohne Empfang', () => {
  it('mit DICTATION_NETWORK_MODE scheitert die Mutation sofort statt zu pausieren', async () => {
    onlineManager.setOnline(false)
    const observer = new MutationObserver(new QueryClient(), {
      mutationFn: loadFailed,
      networkMode: DICTATION_NETWORK_MODE,
    })
    await expect(observer.mutate(undefined)).rejects.toThrow('Load failed')
  })

  it('zum Vergleich: die Vorgabe hielte sie an (darum die Einstellung)', async () => {
    onlineManager.setOnline(false)
    const observer = new MutationObserver(new QueryClient(), { mutationFn: loadFailed })
    const settled = observer.mutate(undefined).then(
      () => 'erledigt',
      () => 'gescheitert',
    )
    const outcome = await Promise.race([
      settled,
      new Promise((resolve) => setTimeout(() => resolve('pausiert'), 50)),
    ])
    expect(outcome).toBe('pausiert')
    expect(observer.getCurrentResult().isPaused).toBe(true)
  })
})
