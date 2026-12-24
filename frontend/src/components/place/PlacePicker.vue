<script setup lang="ts">
import {
  MAX_TASK_PLACES,
  type PlaceSearchHitDto,
  type ShopKind,
  type TaskPlaceDto,
} from '@planner/shared'
import { Check, Globe, MapPin, Plus, Search, X } from 'lucide-vue-next'
import { computed, nextTick, ref } from 'vue'
import { useCreateShop, useShops } from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { fieldsFromHit } from '@/lib/place-search'
import { orderPlaces, PLACE_KIND_LABELS, recentPlaceIds, rememberPlaces } from '@/lib/places'
import PlaceSearchHits from './PlaceSearchHits.vue'

/**
 * Die möglichen Orte einer Aufgabe (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * 7.1): Marken der gewählten Orte mit ×, daneben «+ Ort». Die Auswahl hat eine
 * Suche, zuletzt benutzte Orte zuerst und «+ Neuer Ort» mit Name, Art und
 * (vor Ort) Adresse; beim Namen sucht die Ortssuche in OpenStreetMap
 * (`docs/spec-ortssuche.md`). Auf dem Handy als eigene Seite mit grossen Zeilen.
 *
 * Ein Ort macht keinen Termin und keinen Einkaufsgang. Ein Ort im Papierkorb
 * bleibt gewählt und erscheint grau (`known`).
 */
const props = defineProps<{
  id: string
  /** Die Orte, die die Aufgabe schon trägt — für Namen von Orten im Papierkorb. */
  known?: readonly TaskPlaceDto[]
  disabled?: boolean
}>()
const model = defineModel<string[]>({ required: true })

const shops = useShops()
const createShop = useCreateShop()

const open = ref(false)
const query = ref('')
const recent = ref<string[]>([])

interface Chip {
  id: string
  name: string
  kind: ShopKind
  deleted: boolean
}

const chips = computed<Chip[]>(() =>
  model.value
    .map((id): Chip => {
      const shop = shops.data.value?.find((entry) => entry.id === id)
      if (shop) return { id, name: shop.name, kind: shop.kind, deleted: false }
      const known = props.known?.find((entry) => entry.id === id)
      if (known) return { id, name: known.name, kind: known.kind, deleted: true }
      return { id, name: 'Ort gelöscht', kind: 'STORE', deleted: true }
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'de-CH')),
)

const options = computed(() => orderPlaces(shops.data.value ?? [], recent.value, query.value))
const full = computed(() => model.value.length >= MAX_TASK_PLACES)

function openPicker(): void {
  recent.value = recentPlaceIds()
  query.value = ''
  open.value = true
  void nextTick(() => document.getElementById(`${props.id}-suche`)?.focus())
}

function close(): void {
  open.value = false
  creating.value = false
  rememberPlaces(model.value)
  // Der Fokus kehrt zu «+ Ort» zurück, sonst beginnt die Tastatur im Dialog von vorn.
  void nextTick(() => document.getElementById(props.id)?.focus())
}

/** Enter im Suchfeld wählt den einzigen Treffer. */
function onSearchEnter(): void {
  const only = options.value.length === 1 ? options.value[0] : undefined
  if (only) toggle(only.id)
}

function toggle(id: string): void {
  if (model.value.includes(id)) {
    model.value = model.value.filter((entry) => entry !== id)
  } else if (!full.value) {
    model.value = [...model.value, id]
  }
}

function remove(id: string): void {
  model.value = model.value.filter((entry) => entry !== id)
}

// ── + Neuer Ort ──────────────────────────────────────────────────────────────

const creating = ref(false)
const newName = ref('')
const newKind = ref<ShopKind>('STORE')
const newAddress = ref('')
const error = ref('')

function startCreate(): void {
  creating.value = true
  newName.value = query.value.trim()
  newKind.value = 'STORE'
  newAddress.value = ''
  error.value = ''
  void nextTick(() => document.getElementById(`${props.id}-neu`)?.focus())
}

async function create(): Promise<void> {
  const name = newName.value.trim()
  if (!name) {
    error.value = 'Der Name fehlt.'
    return
  }
  try {
    const address = newKind.value === 'STORE' ? newAddress.value.trim() || null : null
    const shop = await createShop.mutateAsync({ name, kind: newKind.value, address })
    if (!full.value) model.value = [...model.value, shop.id]
    creating.value = false
    query.value = ''
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Der Ort liess sich nicht anlegen.'
  }
}

const searchHits = ref<InstanceType<typeof PlaceSearchHits> | null>(null)

/** Enter im Namen: zuerst ein vorgewählter Treffer, sonst anlegen. */
function onNewNameKeydown(event: KeyboardEvent): void {
  if (searchHits.value?.onKeydown(event)) return
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault()
    void create()
  }
}

/** Ein Treffer der Ortssuche: Name und Adresse übernehmen (der Name bleibt änderbar). */
function pickHit(hit: PlaceSearchHitDto): void {
  const fields = fieldsFromHit(hit)
  newName.value = fields.name
  newAddress.value = fields.address
  newKind.value = 'STORE'
  error.value = ''
}
</script>

<template>
  <div class="space-y-2">
    <div class="flex flex-wrap items-center gap-2">
      <span
        v-for="chip in chips"
        :key="chip.id"
        class="inline-flex max-w-full items-center gap-1 rounded-full border py-0.5 pl-2.5 pr-1 text-sm"
        :class="chip.deleted ? 'text-muted-foreground' : ''"
        :title="chip.deleted ? 'Liegt im Papierkorb' : undefined"
        data-testid="place-chip"
      >
        <component
          :is="chip.kind === 'ONLINE' ? Globe : MapPin"
          class="size-3.5 shrink-0"
          aria-hidden="true"
        />
        <span class="truncate" :class="chip.deleted ? 'line-through' : ''">{{ chip.name }}</span>
        <button
          type="button"
          class="flex size-7 shrink-0 items-center justify-center rounded-full hover:bg-accent"
          :aria-label="`${chip.name} entfernen`"
          :disabled="disabled"
          @click="remove(chip.id)"
        >
          <X class="size-3.5" aria-hidden="true" />
        </button>
      </span>
      <Button
        :id="id"
        type="button"
        variant="outline"
        size="sm"
        :disabled="disabled || full"
        :aria-expanded="open"
        @click="open ? close() : openPicker()"
      >
        <Plus class="size-4" aria-hidden="true" />
        Ort
      </Button>
    </div>

    <!-- Am Computer ein Kasten unter dem Feld, auf dem Handy eine eigene Seite. -->
    <div
      v-if="open"
      class="space-y-2 rounded-lg border bg-background p-2 max-md:fixed max-md:inset-0 max-md:z-[60] max-md:overflow-y-auto max-md:rounded-none max-md:border-0 max-md:p-4 max-md:pb-[calc(1rem+env(safe-area-inset-bottom))]"
      role="group"
      :aria-label="'Orte wählen'"
      data-testid="place-picker"
      @keydown.esc.stop.prevent="close"
    >
      <div class="flex items-center gap-2 md:hidden">
        <h3 class="flex-1 text-lg font-semibold">Orte wählen</h3>
        <Button type="button" size="sm" @click="close">Fertig</Button>
      </div>
      <div class="relative">
        <Search
          class="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          :id="`${id}-suche`"
          v-model="query"
          class="pl-8"
          placeholder="Ort suchen"
          autocomplete="off"
          @keydown.enter.prevent="onSearchEnter"
        />
      </div>
      <p v-if="full" class="text-xs text-muted-foreground">
        Höchstens {{ MAX_TASK_PLACES }} Orte je Aufgabe.
      </p>
      <ul class="max-h-64 overflow-y-auto max-md:max-h-none">
        <li v-for="place in options" :key="place.id">
          <button
            type="button"
            class="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-accent max-md:min-h-14 max-md:text-base"
            :aria-pressed="model.includes(place.id)"
            :disabled="!model.includes(place.id) && full"
            @click="toggle(place.id)"
          >
            <component
              :is="place.kind === 'ONLINE' ? Globe : MapPin"
              class="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1 truncate">{{ place.name }}</span>
            <Check
              v-if="model.includes(place.id)"
              class="size-4 shrink-0 text-primary"
              aria-hidden="true"
            />
          </button>
        </li>
        <li v-if="options.length === 0" class="px-2 py-1.5 text-sm text-muted-foreground">
          Kein Ort gefunden.
        </li>
      </ul>

      <div v-if="creating" class="space-y-2 border-t pt-2">
        <div class="flex flex-wrap items-center gap-2">
          <Input
            :id="`${id}-neu`"
            v-model="newName"
            class="min-w-0 flex-1"
            placeholder="Name des Orts"
            autocomplete="off"
            :invalid="Boolean(error)"
            :aria-controls="searchHits?.open ? searchHits.listboxId : undefined"
            :aria-activedescendant="searchHits?.activeId"
            @keydown="onNewNameKeydown"
          />
          <select
            v-model="newKind"
            class="h-10 rounded-md border border-input bg-background px-2 text-sm max-md:h-11 max-md:text-base"
            aria-label="Art des Orts"
          >
            <option value="STORE">{{ PLACE_KIND_LABELS.STORE }}</option>
            <option value="ONLINE">{{ PLACE_KIND_LABELS.ONLINE }}</option>
          </select>
        </div>
        <PlaceSearchHits
          ref="searchHits"
          :text="newName"
          :active="newKind === 'STORE'"
          @pick="pickHit"
        />
        <Input
          v-if="newKind === 'STORE'"
          :id="`${id}-neu-adresse`"
          v-model="newAddress"
          placeholder="Adresse (freiwillig)"
          aria-label="Adresse des Orts"
          autocomplete="off"
          @keydown.enter.prevent="create"
        />
        <div class="flex gap-2">
          <Button type="button" size="sm" :loading="createShop.isPending.value" @click="create">
            Anlegen
          </Button>
          <Button type="button" size="sm" variant="ghost" @click="creating = false">
            Abbrechen
          </Button>
        </div>
        <p v-if="error" class="text-sm text-destructive">{{ error }}</p>
      </div>
      <div v-else class="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
        <Button type="button" variant="ghost" size="sm" :disabled="full" @click="startCreate">
          <Plus class="size-4" aria-hidden="true" />
          Neuer Ort
        </Button>
        <Button type="button" size="sm" variant="outline" class="max-md:hidden" @click="close">
          Fertig
        </Button>
      </div>
    </div>
  </div>
</template>
