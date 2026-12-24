import type { PlaceSearchHitDto } from '@planner/shared'
import { computed, onScopeDispose, ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { usePlaceSearchQuery } from '@/api/queries'
import { PLACE_SEARCH_DEBOUNCE_MS, placeSearchText, placeSearchWanted } from '@/lib/place-search'

/**
 * Ortssuche zu einem Textfeld (`docs/spec-ortssuche.md`): entprellt, mit
 * Zwischenspeicher (vue-query, zehn Minuten). `active: false` (Online-Ort,
 * Feld zu) fragt nichts. `dismiss(text)` (Treffer gewählt, Liste
 * geschlossen) hält die Treffer weg, solange genau dieser Text im Feld
 * steht; erst eine Änderung sucht wieder.
 *
 * Ist die Suche am Server abgeschaltet (`enabled: false`), merkt sich das
 * die Sitzung und fragt nicht weiter.
 */
const serverDisabled = ref(false)

/** Nur für Tests. */
export function resetPlaceSearchState(): void {
  serverDisabled.value = false
}

export function usePlaceSearch(
  text: MaybeRefOrGetter<string>,
  active: MaybeRefOrGetter<boolean> = true,
) {
  const debounced = ref('')
  const pending = ref(false)
  const dismissedFor = ref<string | null>(null)
  let timer: ReturnType<typeof setTimeout> | null = null

  const cleaned = computed(() => placeSearchText(toValue(text)))
  const wanted = computed(
    () =>
      !serverDisabled.value &&
      toValue(active) &&
      placeSearchWanted(cleaned.value) &&
      dismissedFor.value !== cleaned.value,
  )

  function clearTimer(): void {
    if (timer !== null) clearTimeout(timer)
    timer = null
    pending.value = false
  }

  watch(
    () => [cleaned.value, wanted.value] as const,
    ([value, want]) => {
      clearTimer()
      if (!want) {
        debounced.value = ''
        return
      }
      if (value === debounced.value) return
      pending.value = true
      timer = setTimeout(() => {
        timer = null
        pending.value = false
        debounced.value = value
      }, PLACE_SEARCH_DEBOUNCE_MS)
    },
    { immediate: true },
  )
  onScopeDispose(clearTimer)

  /*
   * «Genauer suchen»: gilt nur für genau den Text, für den man es gewählt
   * hat. Tippt man weiter, sucht es wieder nur beim Tippen (Photon); der
   * Server fragt Nominatim nie beim Tippen.
   */
  const explicitFor = ref<string | null>(null)
  const explicit = computed(
    () => explicitFor.value !== null && explicitFor.value === debounced.value,
  )
  const query = usePlaceSearchQuery(debounced, explicit)

  watch(
    () => query.data.value?.enabled,
    (enabled) => {
      if (enabled === false) serverDisabled.value = true
    },
  )

  const shown = computed(() => wanted.value && debounced.value !== '' && !pending.value)
  const hits = computed<PlaceSearchHitDto[]>(() => {
    const data = shown.value ? query.data.value : undefined
    return data?.enabled ? data.hits : []
  })
  /** Hinweis bei Ausfall; ein Fehler zum eigenen Server zählt genauso. */
  const notice = computed(() => {
    if (!shown.value || query.isFetching.value) return null
    if (query.isError.value) return 'Die Ortssuche ist gerade nicht erreichbar.'
    return query.data.value?.notice ?? null
  })
  const loading = computed(() => wanted.value && (pending.value || query.isFetching.value))
  /** Gesucht, nichts gefunden (und kein Ausfall). */
  const empty = computed(
    () =>
      shown.value &&
      !query.isFetching.value &&
      query.isSuccess.value &&
      query.data.value?.enabled === true &&
      hits.value.length === 0 &&
      !notice.value,
  )

  /** Beim Tippen nichts gefunden: «Genauer suchen» bietet der Server an. */
  const more = computed(
    () =>
      shown.value &&
      !explicit.value &&
      !query.isFetching.value &&
      query.data.value?.enabled === true &&
      query.data.value.more === true &&
      hits.value.length === 0,
  )

  function searchMore(): void {
    if (debounced.value) explicitFor.value = debounced.value
  }

  function dismiss(next?: string): void {
    dismissedFor.value = placeSearchText(next ?? toValue(text))
  }

  return { hits, notice, loading, empty, more, searchMore, dismiss }
}
