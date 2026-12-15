<script setup lang="ts">
import { Globe, MapPin } from 'lucide-vue-next'
import { computed, nextTick, ref, useId } from 'vue'
import { useCreateShop, useShops } from '@/api/queries'
import Input from '@/components/ui/Input.vue'
import { mapsUrl, orderPlaces, placeByName, recentPlaceIds, rememberPlaces } from '@/lib/places'

/**
 * Der Ort eines Termins (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 7.7):
 * Liste und freier Text in einem Feld.
 *
 * Tippen schlägt Orte aus der Liste vor; wer einen wählt, verknüpft ihn
 * (`placeId`, der Text wird sein Name). Wer weitertippt, ohne zu wählen, hat
 * einen freien Ort («bei Anna»). Darunter bei freiem Text klein «Als Ort
 * speichern»: legt einen Vor-Ort-Ort an und verknüpft ihn. Wer den Namen
 * eines Orts genau eintippt, verknüpft ihn beim Verlassen des Felds — wie es
 * Vorlagen, Vorschläge und die Datenübernahme tun.
 */
defineProps<{
  id: string
  placeholder?: string
  invalid?: boolean
  /** Der verknüpfte Ort liegt im Papierkorb (aus dem Termin). */
  placeDeleted?: boolean
}>()
const location = defineModel<string>('location', { required: true })
const placeId = defineModel<string | null>('placeId', { required: true })

const shops = useShops()
const createShop = useCreateShop()
const listId = useId()

const open = ref(false)
const active = ref(-1)
const recent = ref<string[]>([])
const error = ref('')
const listEl = ref<HTMLElement | null>(null)

/**
 * Die Vorschläge öffnen unter dem Feld; auf dem Handy lägen sie sonst unter
 * der Tastatur. `useViewportFit` passt nur die Höhe des Dialogs an.
 */
function revealList(): void {
  void nextTick(() => listEl.value?.scrollIntoView({ block: 'nearest' }))
}

const linked = computed(() => shops.data.value?.find((shop) => shop.id === placeId.value) ?? null)
const suggestions = computed(() =>
  orderPlaces(shops.data.value ?? [], recent.value, location.value).slice(0, 8),
)
/** «Als Ort speichern» nur bei freiem Text, den es nicht schon als Ort gibt. */
const canSave = computed(
  () =>
    !placeId.value &&
    location.value.trim().length > 0 &&
    location.value.trim().length <= 100 &&
    !placeByName(shops.data.value ?? [], location.value),
)

function onFocus(): void {
  recent.value = recentPlaceIds()
  open.value = true
  active.value = -1
  revealList()
}

function onInput(event: Event): void {
  // Aus dem Feld gelesen: das Modell folgt erst mit dem nächsten Durchlauf.
  const text = (event.target as HTMLInputElement).value
  const wasOpen = open.value
  open.value = true
  active.value = -1
  error.value = ''
  if (!wasOpen) revealList()
  // Weitertippen ohne Wahl: ein freier Ort.
  const name = linked.value?.name.toLowerCase() ?? null
  if (placeId.value && text.trim().toLowerCase() !== name) placeId.value = null
}

function choose(place: { id: string; name: string }): void {
  placeId.value = place.id
  location.value = place.name
  open.value = false
  rememberPlaces([place.id])
}

function onKeydown(event: KeyboardEvent): void {
  const count = suggestions.value.length
  if (event.key === 'ArrowDown' && count > 0) {
    event.preventDefault()
    open.value = true
    active.value = (active.value + 1) % count
  } else if (event.key === 'ArrowUp' && count > 0) {
    event.preventDefault()
    active.value = active.value <= 0 ? count - 1 : active.value - 1
  } else if (event.key === 'Enter' && open.value && active.value >= 0) {
    event.preventDefault()
    const place = suggestions.value[active.value]
    if (place) choose(place)
  } else if (event.key === 'Escape' && open.value) {
    event.stopPropagation()
    open.value = false
  }
}

/** Verzögert: ein Klick auf einen Vorschlag kommt nach dem `blur`. */
function onBlur(): void {
  window.setTimeout(() => (open.value = false), 150)
  linkExactName()
}

/** Ein genau getippter Ortsname (ohne Wahl) verknüpft den Ort. */
function linkExactName(): void {
  if (placeId.value) return
  const place = placeByName(shops.data.value ?? [], location.value)
  if (place) {
    placeId.value = place.id
    location.value = place.name
  }
}

async function saveAsPlace(): Promise<void> {
  const name = location.value.trim()
  error.value = ''
  try {
    const shop = await createShop.mutateAsync({ name, kind: 'STORE' })
    choose(shop)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Der Ort liess sich nicht anlegen.'
  }
}

const maps = computed(() => (linked.value?.kind === 'STORE' ? mapsUrl(linked.value.address) : null))
</script>

<template>
  <div class="relative space-y-1">
    <Input
      :id="id"
      v-model="location"
      :placeholder="placeholder"
      :invalid="invalid"
      autocomplete="off"
      role="combobox"
      aria-autocomplete="list"
      :aria-expanded="open && suggestions.length > 0"
      :aria-controls="listId"
      :aria-activedescendant="active >= 0 ? `${listId}-${active}` : undefined"
      @focus="onFocus"
      @input="onInput"
      @keydown="onKeydown"
      @blur="onBlur"
    />
    <ul
      v-if="open && suggestions.length > 0"
      :id="listId"
      ref="listEl"
      role="listbox"
      class="absolute inset-x-0 top-11 z-20 max-h-64 overflow-y-auto rounded-md border bg-popover p-1 shadow-md max-md:top-12"
      data-testid="place-suggestions"
    >
      <li
        v-for="(place, index) in suggestions"
        :id="`${listId}-${index}`"
        :key="place.id"
        role="option"
        :aria-selected="index === active || place.id === placeId"
        class="flex min-h-10 cursor-pointer items-center gap-2 rounded px-2 text-sm max-md:min-h-12 max-md:text-base"
        :class="index === active ? 'bg-accent' : 'hover:bg-accent'"
        @mousedown.prevent="choose(place)"
      >
        <component
          :is="place.kind === 'ONLINE' ? Globe : MapPin"
          class="size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <span class="truncate">{{ place.name }}</span>
      </li>
    </ul>

    <p
      v-if="placeId"
      class="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground"
      data-testid="event-place-linked"
    >
      <span class="inline-flex items-center gap-1">
        <MapPin class="size-3" aria-hidden="true" />
        {{ placeDeleted && !linked ? 'Ort im Papierkorb' : 'Ort aus der Liste' }}
      </span>
      <a
        v-if="maps"
        :href="maps"
        target="_blank"
        rel="noopener"
        class="text-primary underline-offset-2 hover:underline"
      >
        In Karten öffnen
      </a>
    </p>
    <button
      v-else-if="canSave"
      type="button"
      class="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
      :disabled="createShop.isPending.value"
      @click="saveAsPlace"
    >
      Als Ort speichern
    </button>
    <p v-if="error" class="text-xs text-destructive">{{ error }}</p>
  </div>
</template>
