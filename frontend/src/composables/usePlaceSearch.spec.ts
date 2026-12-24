import type { PlaceSearchResponseDto } from '@planner/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, ref, toValue, type Ref } from 'vue'

/*
 * Die Ortssuche am Feld: entprellt, erst ab drei Zeichen, nach einer Wahl
 * still bis zur nächsten Änderung, abgeschaltet still für die Sitzung.
 * Ohne Netz: die Abfrage ist ersetzt und zeichnet ihre Suchtexte auf.
 */

const asked: string[] = []
type Reply = Omit<PlaceSearchResponseDto, 'more'> & { more?: boolean }
let reply: (q: string, explicit: boolean) => Reply = () => ({
  enabled: true,
  hits: [],
  notice: null,
})

vi.mock('@/api/queries', () => ({
  usePlaceSearchQuery: (query: Ref<string>, explicit: Ref<boolean>) => {
    const data = computed((): PlaceSearchResponseDto | undefined => {
      const q = toValue(query)
      const exact = toValue(explicit) === true
      if (q.length < 3) return undefined
      asked.push(exact ? `${q} (genau)` : q)
      return { more: false, ...reply(q, exact) }
    })
    return {
      data,
      isFetching: ref(false),
      isError: ref(false),
      isSuccess: computed(() => data.value !== undefined),
    }
  },
}))

const coop = {
  name: 'Coop Uster',
  address: 'Bankstrasse 20, 8610 Uster',
  kind: 'STORE' as const,
  lat: null,
  lon: null,
  source: 'PHOTON' as const,
  osmId: 'N1',
}

async function setup(initial = '') {
  const { usePlaceSearch, resetPlaceSearchState } = await import('./usePlaceSearch')
  resetPlaceSearchState()
  const text = ref(initial)
  const active = ref(true)
  const scope = effectScope()
  const search = scope.run(() => usePlaceSearch(text, active))!
  return { text, active, search, scope }
}

beforeEach(() => {
  vi.useFakeTimers()
  asked.length = 0
  reply = () => ({ enabled: true, hits: [coop], notice: null })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('usePlaceSearch', () => {
  it('wartet 350 ms nach dem letzten Zeichen und sucht erst ab drei Zeichen', async () => {
    const { text, search, scope } = await setup()
    text.value = 'Co'
    await nextTick()
    vi.advanceTimersByTime(1000)
    expect(search.hits.value).toEqual([])

    text.value = 'Coo'
    await nextTick()
    text.value = 'Coop'
    await nextTick()
    expect(search.loading.value).toBe(true)
    vi.advanceTimersByTime(349)
    expect(search.hits.value).toEqual([])
    vi.advanceTimersByTime(1)
    await nextTick()
    expect(search.hits.value).toEqual([coop])
    expect(asked).toEqual(['Coop'])
    scope.stop()
  })

  it('bleibt nach einer Wahl still, bis sich der Text ändert', async () => {
    const { text, search, scope } = await setup()
    text.value = 'Coop'
    await nextTick()
    vi.advanceTimersByTime(400)
    await nextTick()
    search.dismiss('Coop Uster')
    text.value = 'Coop Uster'
    await nextTick()
    vi.advanceTimersByTime(400)
    await nextTick()
    expect(search.hits.value).toEqual([])
    expect(asked).not.toContain('Coop Uster')

    text.value = 'Coop Usterstrasse'
    await nextTick()
    vi.advanceTimersByTime(400)
    await nextTick()
    expect(search.hits.value).toEqual([coop])
    scope.stop()
  })

  it('fragt nicht, solange das Feld nicht aktiv ist (Online-Ort)', async () => {
    const { text, active, search, scope } = await setup()
    active.value = false
    text.value = 'Digitec'
    await nextTick()
    vi.advanceTimersByTime(400)
    await nextTick()
    expect(search.hits.value).toEqual([])
    expect(asked).toEqual([])
    scope.stop()
  })

  it('zeigt den Hinweis bei Ausfall und «leer» ohne Treffer', async () => {
    reply = (q) =>
      q === 'Kaputt'
        ? { enabled: true, hits: [], notice: 'Die Ortssuche ist gerade nicht erreichbar.' }
        : { enabled: true, hits: [], notice: null }
    const { text, search, scope } = await setup()
    text.value = 'Kaputt'
    await nextTick()
    vi.advanceTimersByTime(400)
    await nextTick()
    expect(search.notice.value).toMatch(/nicht erreichbar/)
    expect(search.empty.value).toBe(false)
    text.value = 'Nirgendwo'
    await nextTick()
    vi.advanceTimersByTime(400)
    await nextTick()
    expect(search.notice.value).toBeNull()
    expect(search.empty.value).toBe(true)
    scope.stop()
  })

  it('bietet ohne Treffer «Genauer suchen» an, das nur für diesen Text gilt', async () => {
    reply = (_q, explicit) =>
      explicit
        ? { enabled: true, hits: [coop], notice: null }
        : { enabled: true, hits: [], notice: null, more: true }
    const { text, search, scope } = await setup()
    text.value = 'Coop Bankstrasse'
    await nextTick()
    vi.advanceTimersByTime(400)
    await nextTick()
    expect(search.more.value).toBe(true)
    search.searchMore()
    await nextTick()
    expect(search.hits.value).toEqual([coop])
    expect(search.more.value).toBe(false)
    expect(asked).toEqual(['Coop Bankstrasse', 'Coop Bankstrasse (genau)'])

    text.value = 'Coop Bankstrasse 20'
    await nextTick()
    vi.advanceTimersByTime(400)
    await nextTick()
    expect(asked.at(-1)).toBe('Coop Bankstrasse 20')
    scope.stop()
  })

  it('merkt sich «abgeschaltet» und fragt danach nicht mehr', async () => {
    reply = () => ({ enabled: false, hits: [], notice: null })
    const { text, search, scope } = await setup()
    text.value = 'Coop'
    await nextTick()
    vi.advanceTimersByTime(400)
    await nextTick()
    await nextTick()
    expect(search.hits.value).toEqual([])
    asked.length = 0
    text.value = 'Migros'
    await nextTick()
    vi.advanceTimersByTime(400)
    await nextTick()
    expect(asked).toEqual([])
    expect(search.loading.value).toBe(false)
    scope.stop()
  })
})
