<script setup lang="ts">
import type { PlaceSearchHitDto } from '@planner/shared'
import { MapPin, Search, X } from 'lucide-vue-next'
import { computed, ref, useId, watch } from 'vue'
import { usePlaceSearch } from '@/composables/usePlaceSearch'
import {
  OSM_COPYRIGHT_URL,
  PLACE_SEARCH_ATTRIBUTION,
  fieldsFromHit,
  hitKey,
} from '@/lib/place-search'

/**
 * Treffer der Ortssuche unter einem Feld (`docs/spec-ortssuche.md`, 2).
 *
 * Bekommt den getippten Text (Name oder Adresse) und zeigt entprellt Treffer
 * mit Name und Adresse aus OpenStreetMap. Ein Tipp oder Klick auf einen
 * Treffer meldet `pick`; die Eltern füllen damit Name und Adresse. Danach
 * bleibt die Liste zu, bis sich der Text wieder ändert. Ohne Treffer, bei
 * Ausfall oder abgeschalteter Suche tippt man wie bisher selbst; die Liste
 * steht im Fluss (nicht schwebend), damit sie auf dem Handy nichts verdeckt.
 * Findet die Suche beim Tippen nichts, bietet sie «Genauer suchen» an
 * (Nominatim, nur auf ausdrücklichen Wunsch).
 *
 * **Tastatur** (Muster Combobox): Der Fokus bleibt im Feld. Die Eltern rufen
 * im Keydown des Felds zuerst `onKeydown` auf; Pfeile wählen einen Treffer
 * vor, Enter übernimmt ihn, Escape schliesst nur die Treffer. Gibt es
 * `false` zurück, machen die Eltern mit ihrer eigenen Taste weiter.
 * `listboxId` und `activeId` gehören als `aria-controls` und
 * `aria-activedescendant` ans Feld.
 *
 * `field` sagt, welches Feld nach der Wahl den Treffer trägt (`name`: der
 * Name, `address`: die Adresse), damit genau dieser Text nicht gleich
 * wieder sucht. `quiet` zeigt nur Treffer, keine Zeilen «Suche …», «Nichts
 * gefunden» oder Ausfall.
 */
const props = withDefaults(
  defineProps<{
    text: string
    active?: boolean
    field?: 'name' | 'address'
    quiet?: boolean
  }>(),
  { active: true, field: 'name', quiet: false },
)
const emit = defineEmits<{ pick: [hit: PlaceSearchHitDto] }>()

const { hits, notice, loading, empty, more, searchMore, dismiss } = usePlaceSearch(
  () => props.text,
  () => props.active,
)
const labelId = useId()
const listboxId = useId()
const activeIndex = ref(-1)
watch(hits, () => {
  activeIndex.value = -1
})

const open = computed(() => hits.value.length > 0)
const activeId = computed(() =>
  open.value && activeIndex.value >= 0 ? `${listboxId}-${activeIndex.value}` : undefined,
)
const heading = computed(() =>
  props.field === 'address'
    ? 'Treffer – wählen übernimmt die Adresse'
    : 'Treffer – wählen übernimmt Name und Adresse',
)

function pick(hit: PlaceSearchHitDto): void {
  const fields = fieldsFromHit(hit)
  dismiss(props.field === 'address' ? fields.address : fields.name)
  emit('pick', hit)
}

/** Tasten im Feld: `true`, wenn die Taste hier verbraucht wurde. */
function onKeydown(event: KeyboardEvent): boolean {
  if (event.isComposing || !open.value) return false
  const count = hits.value.length
  switch (event.key) {
    case 'ArrowDown':
      activeIndex.value = (activeIndex.value + 1) % count
      break
    case 'ArrowUp':
      activeIndex.value = activeIndex.value <= 0 ? count - 1 : activeIndex.value - 1
      break
    case 'Enter': {
      const hit = hits.value[activeIndex.value]
      if (!hit) return false
      pick(hit)
      break
    }
    case 'Escape':
      dismiss()
      break
    default:
      return false
  }
  event.preventDefault()
  event.stopPropagation()
  return true
}

defineExpose({ dismiss, onKeydown, open, listboxId, activeId })
</script>

<template>
  <div
    v-if="hits.length > 0 || (!quiet && (notice || empty || loading || more))"
    class="space-y-1"
    data-testid="place-search"
  >
    <template v-if="quiet" />
    <p
      v-else-if="loading && hits.length === 0"
      class="flex items-center gap-1 text-xs text-muted-foreground"
      role="status"
    >
      <Search class="size-3" aria-hidden="true" />
      Suche in OpenStreetMap …
    </p>
    <p v-else-if="notice" class="text-xs text-muted-foreground" role="status">
      {{ notice }}
    </p>
    <p v-else-if="empty" class="text-xs text-muted-foreground" role="status">
      Nichts gefunden – Name und Adresse einfach selbst eintippen.
    </p>
    <button
      v-if="!quiet && more && !loading"
      type="button"
      class="flex min-h-8 items-center gap-1 rounded-md px-1 text-xs font-medium text-primary underline-offset-2 hover:underline max-md:min-h-11"
      data-testid="place-search-more"
      @mousedown.prevent
      @click="searchMore()"
    >
      <Search class="size-3" aria-hidden="true" />
      Genauer suchen
    </button>

    <div v-if="hits.length > 0" class="rounded-md border bg-popover p-1 shadow-sm">
      <div class="flex items-center justify-between gap-2 px-2 pt-1">
        <span :id="labelId" class="text-xs font-medium text-muted-foreground">
          {{ heading }}
        </span>
        <button
          type="button"
          class="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground md:size-8"
          aria-label="Treffer ausblenden"
          @mousedown.prevent
          @click="dismiss()"
        >
          <X class="size-4" aria-hidden="true" />
        </button>
      </div>
      <ul
        :id="listboxId"
        role="listbox"
        :aria-labelledby="labelId"
        class="max-h-64 overflow-y-auto"
        data-testid="place-search-hits"
      >
        <li
          v-for="(hit, index) in hits"
          :id="`${listboxId}-${index}`"
          :key="hitKey(hit, index)"
          role="option"
          :aria-selected="index === activeIndex"
          class="flex min-h-10 w-full cursor-pointer items-start gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent max-md:min-h-12 max-md:text-base"
          :class="index === activeIndex && 'bg-accent'"
          @mousedown.prevent
          @click="pick(hit)"
        >
          <MapPin class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span class="min-w-0">
            <span class="block truncate">{{ hit.name }}</span>
            <span v-if="hit.address" class="block truncate text-xs text-muted-foreground">
              {{ hit.address }}
            </span>
          </span>
        </li>
      </ul>
      <p class="px-2 pb-1 text-right text-[11px] text-muted-foreground">
        <a
          :href="OSM_COPYRIGHT_URL"
          target="_blank"
          rel="noopener"
          class="underline-offset-2 hover:underline"
          >{{ PLACE_SEARCH_ATTRIBUTION }}</a
        >
      </p>
    </div>
  </div>
</template>
