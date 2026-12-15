<script setup lang="ts">
import type { DictationShopRef, ShopDto, TaskPlaceDto } from '@planner/shared'
import { Globe, MapPin, X } from 'lucide-vue-next'
import { computed, nextTick } from 'vue'
import PlacePicker from '@/components/place/PlacePicker.vue'

/**
 * Die möglichen Orte einer Aufgabe in der Diktat-Prüfliste (Paket D1 des
 * Entwurfs Orte, 10.2): bekannte Orte über die gewohnte Auswahl
 * (`PlacePicker`, mit Suche und «+ Neuer Ort»), dazu als eigene Marken die
 * Orte, die erst das Übernehmen anlegt («neu»), und mehrdeutige, unter denen
 * man wählt. Ein Ort macht keinen Termin und keinen Einkaufsgang.
 */
const props = defineProps<{
  id: string
  shops: ShopDto[]
  /** Namen bekannter Orte, die nicht (mehr) in der Liste stehen (etwa im Papierkorb). */
  names?: Readonly<Record<string, string>>
  disabled?: boolean
}>()
const model = defineModel<DictationShopRef[]>({ required: true })

const matchIds = computed(() =>
  model.value.flatMap((ref) => (ref.kind === 'MATCH' ? [ref.shopId] : [])),
)
const pending = computed(() =>
  model.value.filter(
    (ref): ref is Exclude<DictationShopRef, { kind: 'MATCH' }> => ref.kind !== 'MATCH',
  ),
)

/** Orte ausserhalb der Liste als «bekannt» für die Marken der Auswahl (grau). */
const known = computed<TaskPlaceDto[]>(() =>
  matchIds.value
    .filter((id) => !props.shops.some((shop) => shop.id === id))
    .map((id) => ({
      id,
      name: props.names?.[id] ?? 'Ort gelöscht',
      kind: 'STORE',
      websiteUrl: null,
      deleted: true,
    })),
)

function setMatches(ids: string[]): void {
  model.value = [
    ...pending.value,
    ...ids.map((shopId): DictationShopRef => ({ kind: 'MATCH', shopId })),
  ]
}

/** Das fokussierte Element verschwindet: der Fokus geht auf «+ Ort». */
function focusPicker(): void {
  void nextTick(() => document.getElementById(props.id)?.focus())
}

function removePending(index: number): void {
  const ref = pending.value[index]
  model.value = model.value.filter((entry) => entry !== ref)
  focusPicker()
}

function choose(index: number, event: Event): void {
  const shopId = (event.target as HTMLSelectElement).value
  const ref = pending.value[index]
  if (!shopId || !ref) return
  model.value = model.value.map((entry) =>
    entry === ref ? ({ kind: 'MATCH', shopId } as DictationShopRef) : entry,
  )
  focusPicker()
}

const nameOf = (id: string) =>
  props.shops.find((shop) => shop.id === id)?.name ?? props.names?.[id] ?? 'Ort gelöscht'
</script>

<template>
  <!-- `aria-labelledby` der Aufrufer landet hier: die Gruppe trägt die Beschriftung. -->
  <div class="space-y-2" role="group">
    <div v-if="pending.length > 0" class="flex flex-wrap items-center gap-2">
      <template v-for="(ref, index) in pending" :key="`${ref.kind}-${index}`">
        <span
          v-if="ref.kind === 'NEW'"
          class="inline-flex max-w-full items-center gap-1 rounded-full border border-warning/60 bg-warning/10 py-0.5 pl-2.5 pr-1 text-sm"
          data-testid="dictation-place-new"
        >
          <component
            :is="ref.online ? Globe : MapPin"
            class="size-3.5 shrink-0"
            aria-hidden="true"
          />
          <span class="truncate">{{ ref.newShop }}</span>
          <span class="shrink-0 text-xs text-muted-foreground">
            · {{ ref.online ? 'neuer Online-Ort' : 'neuer Ort' }}
          </span>
          <button
            type="button"
            class="flex size-7 shrink-0 items-center justify-center rounded-full hover:bg-accent"
            :aria-label="`${ref.newShop} entfernen`"
            :disabled="disabled"
            @click="removePending(index)"
          >
            <X class="size-3.5" aria-hidden="true" />
          </button>
        </span>
        <span v-else class="inline-flex max-w-full items-center gap-1">
          <select
            class="h-9 rounded-md border border-destructive/60 bg-background px-2 text-sm max-md:h-11 max-md:text-base"
            :aria-label="`«${ref.query}»: Ort wählen`"
            :disabled="disabled"
            @change="choose(index, $event)"
          >
            <option value="" selected disabled>«{{ ref.query }}»: Ort wählen</option>
            <option v-for="shopId in ref.shopIds" :key="shopId" :value="shopId">
              {{ nameOf(shopId) }}
            </option>
          </select>
          <button
            type="button"
            class="flex size-7 shrink-0 items-center justify-center rounded-full hover:bg-accent"
            :aria-label="`«${ref.query}» entfernen`"
            :disabled="disabled"
            @click="removePending(index)"
          >
            <X class="size-3.5" aria-hidden="true" />
          </button>
        </span>
      </template>
    </div>
    <PlacePicker
      :id="id"
      :model-value="matchIds"
      :known="known"
      :disabled="disabled"
      @update:model-value="setMatches"
    />
  </div>
</template>
