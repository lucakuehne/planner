<script setup lang="ts">
import type { PlaceSearchHitDto, ShopDto, ShopKind } from '@planner/shared'
import { computed, nextTick, ref } from 'vue'
import { useCreateShop } from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import PlaceSearchHits from '@/components/place/PlaceSearchHits.vue'
import Input from '@/components/ui/Input.vue'
import { ambiguousShopOf, draftShopValueForName, newShopNameOf } from '@/lib/dictation-forms'
import { fieldsFromHit } from '@/lib/place-search'
import { PLACE_KIND_LABELS } from '@/lib/places'

/**
 * Auswahl eines Orts (bisher «Laden») — mit «+ Neuer Ort …» an Ort und Stelle.
 *
 * Wer beim Erfassen merkt, dass der Ort fehlt, soll nicht den Dialog
 * verlassen müssen, um ihn in den Orten anzulegen; die halb ausgefüllte
 * Sendung wäre sonst weg.
 *
 * Abhol- und Abgabeorte (`storeOnly`) zeigen nur Vor-Ort-Orte: abholen heisst
 * hingehen (Entwurf Orte, E11). Ein schon gewählter Online-Ort bleibt sichtbar.
 *
 * Im Entwurfsmodus (`draftMode`, Diktat-Prüfliste) legt «+ Neuer Ort …»
 * nichts an: der Wert heisst dann `new:<Name>`, angelegt wird erst beim
 * Übernehmen. Ein mehrdeutiger Laden aus dem Diktat steht als
 * `ambiguous:{…}` da, bis man einen wählt.
 *
 * Ausserhalb des Entwurfsmodus sucht der Name eines neuen Vor-Ort-Orts in
 * OpenStreetMap (`docs/spec-ortssuche.md`); ein Treffer füllt Name und Adresse.
 */
const props = defineProps<{
  id: string
  shops: readonly ShopDto[]
  /** Text der leeren Wahl; fehlt er, ist ein Laden Pflicht. */
  noneLabel?: string
  /** Vorgewählte Art eines hier neu angelegten Orts (Händler meist online). */
  newKind?: ShopKind
  invalid?: boolean
  disabled?: boolean
  /** Diktat-Prüfliste: keine API-Aufrufe, neue Läden als `new:<Name>`. */
  draftMode?: boolean
  /** Nur Vor-Ort-Orte (Abhol- und Abgabeort). */
  storeOnly?: boolean
}>()
const model = defineModel<string | null>({ required: true })

const NEW = '__neu__'
const creating = ref(false)
const newName = ref('')
/** Art des neuen Orts — wählbar, ausser bei Abhol- und Abgabeorten. */
const newPlaceKind = ref<ShopKind>('STORE')
const newAddress = ref('')
const error = ref('')
const createShop = useCreateShop()

const sorted = computed(() =>
  [...props.shops]
    .filter((shop) => !props.storeOnly || shop.kind === 'STORE' || shop.id === model.value)
    .sort((a, b) => a.name.localeCompare(b.name, 'de-CH')),
)

/**
 * Der aktuelle Wert, wenn er kein bestehender Laden ist (nur im
 * Entwurfsmodus): neuer Laden, mehrdeutiger Laden oder ein inzwischen
 * gelöschter. Ohne eigene Option zeigte die Auswahl sonst leer.
 */
const draftOption = computed<{ label: string; selectable: boolean } | null>(() => {
  const value = model.value
  if (!props.draftMode || !value) return null
  const name = newShopNameOf(value)
  if (name !== null) return { label: `${name} · neuer Ort`, selectable: true }
  const ambiguous = ambiguousShopOf(value)
  if (ambiguous) return { label: `«${ambiguous.query}»: Ort wählen`, selectable: false }
  // Noch ohne Ladenliste (sie lädt) wäre jeder Laden «gelöscht».
  if (props.shops.length > 0 && !props.shops.some((shop) => shop.id === value)) {
    return { label: 'Ort gelöscht', selectable: false }
  }
  return null
})

/** Bei einem mehrdeutigen Laden stehen dessen Kandidaten zuoberst. */
const candidates = computed(() => {
  const ambiguous = props.draftMode ? ambiguousShopOf(model.value) : null
  if (!ambiguous) return []
  return sorted.value.filter((shop) => ambiguous.shopIds.includes(shop.id))
})
const others = computed(() => {
  const ids = new Set(candidates.value.map((shop) => shop.id))
  return sorted.value.filter((shop) => !ids.has(shop.id))
})

function onChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  if (value === NEW) {
    creating.value = true
    error.value = ''
    newAddress.value = ''
    newPlaceKind.value = props.storeOnly ? 'STORE' : (props.newKind ?? 'STORE')
    newName.value = newShopNameOf(model.value) ?? ambiguousShopOf(model.value)?.query ?? ''
    // Die Auswahl springt zurück, bis der neue Laden wirklich existiert.
    ;(event.target as HTMLSelectElement).value = model.value ?? ''
    void nextTick(() => document.getElementById(`${props.id}-neu`)?.focus())
    return
  }
  model.value = value === '' ? null : value
}

async function create(): Promise<void> {
  const name = newName.value.trim()
  if (!name) {
    error.value = 'Der Name fehlt.'
    return
  }
  if (props.draftMode) {
    // Nichts anlegen: der Laden entsteht erst beim Übernehmen der Karte.
    model.value = draftShopValueForName(name, props.shops)
    creating.value = false
    newName.value = ''
    return
  }
  try {
    const kind = props.storeOnly ? 'STORE' : newPlaceKind.value
    const address = kind === 'STORE' ? newAddress.value.trim() || null : null
    const shop = await createShop.mutateAsync({ name, kind, address })
    model.value = shop.id
    creating.value = false
    newName.value = ''
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Der Ort liess sich nicht anlegen.'
  }
}

/** Ein Treffer der Ortssuche: Name und Adresse übernehmen. */
function pickHit(hit: PlaceSearchHitDto): void {
  const fields = fieldsFromHit(hit)
  newName.value = fields.name
  newAddress.value = fields.address
  newPlaceKind.value = 'STORE'
  error.value = ''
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

const searchActive = computed(
  () => creating.value && !props.draftMode && (props.storeOnly || newPlaceKind.value === 'STORE'),
)

function cancel(): void {
  creating.value = false
  newName.value = ''
  newAddress.value = ''
  error.value = ''
}
</script>

<template>
  <div class="space-y-2">
    <select
      :id="id"
      :value="model ?? ''"
      :disabled="disabled"
      :aria-invalid="invalid || undefined"
      class="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm max-md:h-11 max-md:text-base"
      :class="invalid ? 'border-destructive' : ''"
      @change="onChange"
    >
      <option v-if="noneLabel !== undefined" value="">{{ noneLabel }}</option>
      <option v-else value="" disabled>Ort wählen …</option>
      <option v-if="draftOption" :value="model ?? ''" :disabled="!draftOption.selectable">
        {{ draftOption.label }}
      </option>
      <option v-for="shop in candidates" :key="shop.id" :value="shop.id">
        {{ shop.name }}{{ shop.kind === 'ONLINE' ? ' (online)' : '' }}
      </option>
      <option v-for="shop in others" :key="shop.id" :value="shop.id">
        {{ shop.name }}{{ shop.kind === 'ONLINE' ? ' (online)' : '' }}
      </option>
      <option :value="NEW">+ Neuer Ort …</option>
    </select>
    <div v-if="creating" class="flex flex-wrap items-start gap-2">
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
        v-if="!storeOnly && !draftMode"
        v-model="newPlaceKind"
        class="h-10 rounded-md border border-input bg-background px-2 text-sm max-md:h-11 max-md:text-base"
        aria-label="Art des Orts"
      >
        <option value="STORE">{{ PLACE_KIND_LABELS.STORE }}</option>
        <option value="ONLINE">{{ PLACE_KIND_LABELS.ONLINE }}</option>
      </select>
      <!-- Treffer und Adresse vor den Knöpfen: auf dem Handy sieht man sie vor «Anlegen». -->
      <div v-if="searchActive" class="w-full space-y-2">
        <PlaceSearchHits ref="searchHits" :text="newName" @pick="pickHit" />
        <Input
          :id="`${id}-neu-adresse`"
          v-model="newAddress"
          placeholder="Adresse (freiwillig)"
          aria-label="Adresse des Orts"
          autocomplete="off"
          @keydown.enter.prevent="create"
        />
      </div>
      <div class="flex gap-2">
        <Button size="sm" :loading="!draftMode && createShop.isPending.value" @click="create">
          {{ draftMode ? 'Übernehmen' : 'Anlegen' }}
        </Button>
        <Button size="sm" variant="ghost" @click="cancel">Abbrechen</Button>
      </div>
      <p v-if="draftMode" class="w-full text-xs text-muted-foreground">
        Wird erst beim Übernehmen der Karte angelegt.
      </p>
      <p v-if="error" class="w-full text-sm text-destructive">{{ error }}</p>
    </div>
  </div>
</template>
