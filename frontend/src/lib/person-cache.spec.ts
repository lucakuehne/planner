import { QueryClient } from '@tanstack/vue-query'
import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import { clearCacheOnPersonChange } from './person-cache'

const person = (id: string) => ({ id, workspaceId: 'w', displayName: id })

describe('clearCacheOnPersonChange', () => {
  it('leert bei Abmelden, Verlust und Wechsel sofort, nicht bei derselben Person', () => {
    const session = reactive<{ user: ReturnType<typeof person> | null }>({ user: person('a') })
    const client = new QueryClient()
    const stop = clearCacheOnPersonChange(session, client)
    const key = ['dictation', 'samples']

    client.setQueryData(key, 'von A')
    session.user = { ...person('a'), displayName: 'neuer Name' }
    expect(client.getQueryData(key)).toBe('von A')

    session.user = null
    expect(client.getQueryData(key)).toBeUndefined()

    client.setQueryData(key, 'verspätet von A')
    session.user = person('b')
    expect(client.getQueryData(key)).toBeUndefined()
    stop()
  })
})
