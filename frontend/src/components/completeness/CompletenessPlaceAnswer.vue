<script setup lang="ts">
import type { CompletenessEntityType, PlaceSearchHitDto, ShopKind } from '@planner/shared'
import { Check, Globe, MapPin, Plus, Search, X } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { useCreateShop, useShops } from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import PlaceSearchHits from '@/components/place/PlaceSearchHits.vue'
import Input from '@/components/ui/Input.vue'
import { fieldsFromHit } from '@/lib/place-search'
import { orderPlaces, recentPlaceIds } from '@/lib/places'

/**
 * Die Antwort auf «Wo …?» im Durchgang (Entwurf Orte, 2.3): zuletzt benutzte
 * Orte als Knöpfe, Suche, «+ Neuer Ort».
 *
 * - Aufgaben und Besorgungen wählen **mehrere** und bestätigen mit «Weiter».
 *   Die gewählten Orte stehen als Marken mit × oben, in Wahlreihenfolge; bei
 *   Besorgungen ist der erste der Hauptort. Ein neuer Ort fragt bei
 *   Besorgungen die Art (vor Ort / online, wie im Artikel-Dialog).
 * - Ein Termin hat **ein** Feld für Suche und freien Text: ein Tipp auf einen
 *   Ort nimmt ihn, Enter ohne genauen Treffer übernimmt den Text als freien
 *   Ort («bei Anna»). In die Ortsliste kommt er nur über «Als Ort speichern».
 * - Gibt es den getippten Namen nicht als Ort, zeigt die Ortssuche Treffer
 *   aus OpenStreetMap (`docs/spec-ortssuche.md`; beim Termin und bei
 *   Besorgungen erst nach «Als Ort speichern» bzw. «vor Ort»): ein Tipp
 *   legt den Ort vor Ort mit Name und Adresse an und wählt ihn.
 */
const props = defineProps<{ type: CompletenessEntityType; busy: boolean }>()
const emit = defineEmits<{
  places: [string[]]
  free: [string]
}>()

/** So viele Orte stehen ohne Suche als Knöpfe da. */
const QUICK = 8

const shops = useShops()
const createShop = useCreateShop()
const recent = recentPlaceIds()
const query = ref('')
const selected = ref<string[]>([])
/** Namen frisch angelegter Orte, bis die Ortsliste nachgeladen ist. */
const createdNames = ref<Record<string, string>>({})
const error = ref('')

const single = computed(() => props.type === 'EVENT')
const isItem = computed(() => props.type === 'PROCUREMENT_ITEM')
const typed = computed(() => query.value.trim())

const options = computed(() => {
  const ordered = orderPlaces(shops.data.value ?? [], recent, query.value)
  if (typed.value) return ordered
  // Ohne Suche: die gewählten vorne, damit sie sichtbar bleiben.
  const chosen = ordered.filter((shop) => selected.value.includes(shop.id))
  const rest = ordered.filter((shop) => !selected.value.includes(shop.id))
  return [...chosen, ...rest.slice(0, Math.max(QUICK - chosen.length, 0))]
})
const exactMatch = computed(() => {
  const wanted = typed.value.toLowerCase()
  if (!wanted) return null
  return (shops.data.value ?? []).find((shop) => shop.name.toLowerCase() === wanted) ?? null
})

/*
 * Ortssuche (OpenStreetMap): bei Aufgaben beim Tippen, beim Termin und bei
 * Besorgungen erst nach «Als Ort speichern» bzw. «Neuer Ort … (vor Ort)».
 * Sonst ginge freier Text eines Termins («bei Anna») hinaus, und bei einem
 * Online-Shop kämen Filialen.
 */
const addressSearch = ref(false)
const searchHits = ref<InstanceType<typeof PlaceSearchHits> | null>(null)
watch(typed, (now) => {
  if (!now) addressSearch.value = false
})
const searchActive = computed(
  () =>
    Boolean(typed.value) &&
    !exactMatch.value &&
    !props.busy &&
    !createShop.isPending.value &&
    (addressSearch.value || (!single.value && !isItem.value)),
)

function onSearchKeydown(event: KeyboardEvent): void {
  if (searchHits.value?.onKeydown(event)) return
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault()
    onEnter()
  }
}

function nameOf(id: string): string {
  return (
    (shops.data.value ?? []).find((shop) => shop.id === id)?.name ?? createdNames.value[id] ?? '…'
  )
}

function pick(id: string): void {
  if (single.value) {
    emit('places', [id])
    return
  }
  selected.value = selected.value.includes(id)
    ? selected.value.filter((entry) => entry !== id)
    : [...selected.value, id]
}

function unpick(id: string): void {
  selected.value = selected.value.filter((entry) => entry !== id)
}

/** Enter im Suchfeld: genauer Treffer wählen, sonst freier Text (Termin) bzw. neuer Ort. */
function onEnter(): void {
  if (props.busy || !typed.value) return
  const match = exactMatch.value
  if (match) {
    if (single.value) pick(match.id)
    else if (!selected.value.includes(match.id)) pick(match.id)
    query.value = ''
    return
  }
  if (addressSearch.value) void create('STORE')
  else if (single.value) emit('free', typed.value)
  else void create('STORE')
}

/** «+ Neuer Ort» mit dem getippten Namen (Art änderbar unter «Orte»). */
async function create(kind: ShopKind): Promise<void> {
  const name = typed.value
  if (!name) return
  error.value = ''
  try {
    const shop = await createShop.mutateAsync({ name, kind })
    createdNames.value = { ...createdNames.value, [shop.id]: shop.name }
    query.value = ''
    pick(shop.id)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Der Ort liess sich nicht anlegen.'
  }
}

/** Ein Treffer der Ortssuche: als Vor-Ort-Ort mit Adresse anlegen (oder den gleichnamigen nehmen). */
async function createFromHit(hit: PlaceSearchHitDto): Promise<void> {
  const fields = fieldsFromHit(hit)
  error.value = ''
  const existing = (shops.data.value ?? []).find(
    (shop) => shop.name.toLowerCase() === fields.name.toLowerCase(),
  )
  if (existing) {
    query.value = ''
    if (single.value || !selected.value.includes(existing.id)) pick(existing.id)
    return
  }
  try {
    const shop = await createShop.mutateAsync({
      name: fields.name,
      kind: 'STORE',
      address: fields.address || null,
    })
    createdNames.value = { ...createdNames.value, [shop.id]: shop.name }
    query.value = ''
    pick(shop.id)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Der Ort liess sich nicht anlegen.'
  }
}
</script>

<template>
  <div class="space-y-3">
    <!-- Gewählte Orte (mehrere): sichtbar, auch wenn die Suche sie verdeckt. -->
    <ul
      v-if="!single && selected.length > 0"
      class="flex flex-wrap gap-2"
      aria-label="Gewählte Orte"
      data-testid="completeness-place-selected"
    >
      <li
        v-for="(id, index) in selected"
        :key="id"
        class="inline-flex items-center gap-1 rounded-full border border-primary bg-primary/10 pl-3 text-sm font-medium"
      >
        {{ nameOf(id) }}
        <span v-if="isItem && index === 0" class="text-xs font-normal text-muted-foreground">
          Hauptort
        </span>
        <button
          type="button"
          class="flex size-11 items-center justify-center rounded-full hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:size-8"
          :aria-label="`${nameOf(id)} entfernen`"
          :disabled="busy"
          @click="unpick(id)"
        >
          <X class="size-3.5" aria-hidden="true" />
        </button>
      </li>
    </ul>

    <div class="relative">
      <Search
        class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        v-model="query"
        class="pl-9"
        :placeholder="single ? 'Ort suchen oder frei eingeben' : 'Ort suchen oder neu anlegen'"
        :aria-label="single ? 'Ort suchen oder frei eingeben' : 'Ort suchen'"
        data-testid="completeness-place-search"
        autocomplete="off"
        :aria-controls="searchHits?.open ? searchHits.listboxId : undefined"
        :aria-activedescendant="searchHits?.activeId"
        @keydown="onSearchKeydown"
      />
    </div>

    <div class="flex flex-wrap gap-2">
      <button
        v-for="option in options"
        :key="option.id"
        type="button"
        class="inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        :class="selected.includes(option.id) ? 'border-primary bg-primary/10 font-medium' : ''"
        :aria-pressed="single ? undefined : selected.includes(option.id)"
        :disabled="busy"
        @click="pick(option.id)"
      >
        <Check v-if="selected.includes(option.id)" class="size-3.5" aria-hidden="true" />
        <component
          :is="option.kind === 'ONLINE' ? Globe : MapPin"
          v-else
          class="size-3.5 text-muted-foreground"
          aria-hidden="true"
        />
        {{ option.name }}
      </button>

      <template v-if="typed && !exactMatch">
        <!-- Neuer Ort vor Ort mit Suche: ohne Adresse speichern oder zurück. -->
        <template v-if="addressSearch">
          <button
            type="button"
            class="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-dashed px-3 text-sm hover:bg-accent disabled:opacity-50"
            :disabled="busy || createShop.isPending.value"
            data-testid="completeness-place-no-address"
            @click="create('STORE')"
          >
            <Plus class="size-3.5" aria-hidden="true" />
            «{{ typed }}» ohne Adresse speichern
          </button>
          <button
            type="button"
            class="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm text-muted-foreground hover:bg-accent disabled:opacity-50"
            :disabled="busy"
            @click="addressSearch = false"
          >
            Zurück
          </button>
        </template>
        <!-- Termin: zuerst der freie Text, die Ortsliste nur ausdrücklich. -->
        <template v-else-if="single">
          <button
            type="button"
            class="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-dashed px-3 text-sm hover:bg-accent disabled:opacity-50"
            :disabled="busy"
            data-testid="completeness-place-free"
            @click="emit('free', typed)"
          >
            «{{ typed }}» übernehmen
          </button>
          <button
            type="button"
            class="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm text-muted-foreground hover:bg-accent disabled:opacity-50"
            :disabled="busy || createShop.isPending.value"
            @click="addressSearch = true"
          >
            <Plus class="size-3.5" aria-hidden="true" />
            Als Ort speichern
          </button>
        </template>
        <!-- Besorgung: die Art fragen (vor Ort / online). -->
        <template v-else-if="isItem">
          <button
            v-for="kind in ['STORE', 'ONLINE'] as const"
            :key="kind"
            type="button"
            class="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-dashed px-3 text-sm hover:bg-accent disabled:opacity-50"
            :disabled="busy || createShop.isPending.value"
            @click="kind === 'STORE' ? (addressSearch = true) : create(kind)"
          >
            <Plus class="size-3.5" aria-hidden="true" />
            Neuer Ort «{{ typed }}» ({{ kind === 'ONLINE' ? 'online' : 'vor Ort' }})
          </button>
        </template>
        <button
          v-else
          type="button"
          class="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-dashed px-3 text-sm hover:bg-accent disabled:opacity-50"
          :disabled="busy || createShop.isPending.value"
          @click="create('STORE')"
        >
          <Plus class="size-3.5" aria-hidden="true" />
          Neuer Ort «{{ typed }}»
        </button>
      </template>
    </div>
    <PlaceSearchHits ref="searchHits" :text="query" :active="searchActive" @pick="createFromHit" />
    <p v-if="options.length === 0 && !typed" class="text-sm text-muted-foreground">
      {{
        single
          ? 'Noch keine Orte. Einen Ort frei eintippen, z.B. «bei Anna».'
          : 'Noch keine Orte. Namen eintippen, um einen anzulegen.'
      }}
    </p>
    <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>

    <div v-if="!single" class="flex justify-end">
      <Button :disabled="busy || selected.length === 0" @click="emit('places', selected)">
        Weiter
      </Button>
    </div>
  </div>
</template>
