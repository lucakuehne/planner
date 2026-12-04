<script setup lang="ts">
import {
  parseItemShorthand,
  type CreateProcurementItemRequest,
  type ItemSuggestionDto,
} from '@planner/shared'
import { refDebounced } from '@vueuse/core'
import { Plus, RotateCcw, SlidersHorizontal } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import {
  useCreateProcurementItem,
  useCreateShop,
  useItemSuggestions,
  useRelistItem,
  useShops,
} from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import { showNotice } from '@/composables/useNotices'
import { newItem, openItem } from '@/composables/useProcurementDialogs'
import ShorthandPreview from './ShorthandPreview.vue'
import { todayPlain } from './procurementFormat'
import { resolveShopQueries } from './resolveShops'

/**
 * Das Erfassungsfeld oben auf der Einkaufsliste.
 *
 * Kurzschrift wie in der Schnellerfassung («Milch 2l @coop bis fr»), mit
 * Vorschau des Erkannten. Darunter die Autovervollständigung: wer «Mil»
 * tippt, sieht die Milch von letzter Woche und setzt sie mit einem Tipp
 * wieder auf die Liste — samt Laden, Preis und Platz im Gang.
 */
const text = ref('')
const focused = ref(false)
const error = ref('')
const busy = ref(false)

const shops = useShops()
const createShop = useCreateShop()
const createItem = useCreateProcurementItem()
const relist = useRelistItem()

const parsed = computed(() => parseItemShorthand(text.value, todayPlain()))
// Gesucht wird nach dem Namen, nicht nach «@coop bis fr».
const suggestQuery = refDebounced(
  computed(() => (text.value.trim() ? parsed.value.name : '')),
  150,
)
const suggestions = useItemSuggestions(suggestQuery)
const visibleSuggestions = computed<ItemSuggestionDto[]>(() =>
  focused.value && suggestQuery.value.length >= 1 && text.value.trim()
    ? (suggestions.data.value ?? []).slice(0, 6)
    : [],
)

function blurLater(): void {
  // Erst nach dem Tipp auf einen Vorschlag schliessen.
  setTimeout(() => (focused.value = false), 150)
}

async function pick(suggestion: ItemSuggestionDto): Promise<void> {
  if (suggestion.state !== 'ACQUIRED') {
    // Steht schon auf der Liste (oder ist unterwegs): zeigen statt doppeln.
    text.value = ''
    openItem(suggestion.itemId)
    return
  }
  try {
    await relist.mutateAsync(suggestion.itemId)
    showNotice('Besorgen', `${suggestion.name}: wieder auf die Liste gesetzt`)
    text.value = ''
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Das hat nicht geklappt.'
  }
}

async function buildRequest(): Promise<CreateProcurementItemRequest | null> {
  const result = parsed.value
  if (result.errors.length > 0) {
    error.value = result.errors[0]!
    return null
  }
  const request: CreateProcurementItemRequest = { name: result.name }
  if (result.quantity) request.quantity = result.quantity
  if (result.neededBy) request.neededBy = result.neededBy
  if (result.shopQueries.length > 0) {
    const resolution = await resolveShopQueries(result.shopQueries, {
      shops: shops.data.value ?? [],
      createShop: (name) => createShop.mutateAsync({ name }),
      refetchShops: async () => (await shops.refetch()).data ?? [],
    })
    for (const shop of resolution.created) showNotice('Besorgen', `Neuer Laden: ${shop.name}`)
    // Ohne erkannten Laden weglassen, nicht `[]`: ein wieder auf die Liste
    // gesetzter Artikel behält dann seine Läden.
    if (resolution.shopIds.length > 0) {
      request.shops = resolution.shopIds.map((shopId) => ({ shopId }))
    }
  }
  return request
}

async function submit(): Promise<void> {
  if (busy.value || !text.value.trim()) return
  error.value = ''
  busy.value = true
  try {
    const request = await buildRequest()
    if (!request) return
    const result = await createItem.mutateAsync(request)
    if (result.relisted) showNotice('Besorgen', `${result.item.name}: wieder auf die Liste gesetzt`)
    text.value = ''
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Der Artikel liess sich nicht anlegen.'
  } finally {
    busy.value = false
  }
}

/** «Details …»: den Anlegedialog mit dem Erkannten öffnen. */
async function details(): Promise<void> {
  error.value = ''
  const result = parsed.value
  if (result.shopQueries.length === 0) {
    newItem({
      name: result.name,
      quantity: result.quantity,
      neededBy: result.neededBy,
    })
    text.value = ''
    return
  }
  busy.value = true
  try {
    const request = await buildRequest()
    if (!request) return
    newItem(request)
    text.value = ''
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Das hat nicht geklappt.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="relative space-y-2" data-testid="item-capture">
    <form class="flex gap-2" @submit.prevent="submit">
      <label for="item-capture-input" class="sr-only">Artikel erfassen</label>
      <input
        id="item-capture-input"
        v-model="text"
        type="text"
        autocomplete="off"
        enterkeyhint="done"
        placeholder="Milch 2l @coop bis fr"
        class="h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-base placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
        :aria-invalid="Boolean(error) || undefined"
        aria-describedby="item-capture-hint"
        @focus="focused = true"
        @blur="blurLater"
        @input="error = ''"
        @keydown.esc="focused = false"
      />
      <Button
        type="submit"
        size="icon"
        class="size-11"
        :loading="busy"
        :disabled="!text.trim()"
        aria-label="Auf die Liste"
      >
        <Plus v-if="!busy" class="size-5" aria-hidden="true" />
      </Button>
      <Button
        variant="outline"
        size="icon"
        class="size-11"
        aria-label="Details …"
        title="Details …"
        @click="details"
      >
        <SlidersHorizontal class="size-4" aria-hidden="true" />
      </Button>
    </form>

    <ul
      v-if="visibleSuggestions.length > 0"
      class="absolute inset-x-0 top-12 z-20 overflow-hidden rounded-md border bg-popover shadow-lg"
      role="listbox"
      aria-label="Vorschläge"
    >
      <li v-for="suggestion in visibleSuggestions" :key="suggestion.itemId">
        <button
          type="button"
          role="option"
          :aria-selected="false"
          class="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent"
          @mousedown.prevent
          @click="pick(suggestion)"
        >
          <span class="min-w-0 flex-1 truncate">
            {{ suggestion.name }}
            <span v-if="suggestion.quantity" class="text-muted-foreground">
              {{ suggestion.quantity }}
            </span>
          </span>
          <span
            v-if="suggestion.state === 'ACQUIRED'"
            class="flex shrink-0 items-center gap-1 text-xs text-primary"
          >
            <RotateCcw class="size-3" aria-hidden="true" />
            Wieder auf die Liste
          </span>
          <span v-else class="shrink-0 text-xs text-muted-foreground">steht auf der Liste</span>
        </button>
      </li>
    </ul>

    <ShorthandPreview kind="item" :text="text" :shops="shops.data.value ?? []" />
    <p v-if="error" id="item-capture-hint" class="text-sm text-destructive" role="alert">
      {{ error }}
    </p>
  </div>
</template>
