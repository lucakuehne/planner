<script setup lang="ts">
import {
  missingItemFields,
  settleNotNeeded,
  type CompletenessField,
  type CreateProcurementItemRequest,
  type DictationItemDraft,
  type ItemShopInput,
  type ProcurementItemDto,
} from '@planner/shared'
import {
  ArrowDown,
  ArrowUp,
  ExternalLink,
  GripVertical,
  Package,
  Plus,
  Trash2,
  X,
} from 'lucide-vue-next'
import { computed, nextTick, ref, watch } from 'vue'
import {
  useCreateProcurementItem,
  useDeleteProcurementItem,
  useProcurementItem,
  useRelistItem,
  useRestoreFromTrash,
  useShops,
  useUpdateProcurementItem,
} from '@/api/queries'
import CompletenessLine from '@/components/completeness/CompletenessLine.vue'
import FormField from '@/components/FormField.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { formatDate } from '@/composables/useFormat'
import { showNotice } from '@/composables/useNotices'
import { openShipment } from '@/composables/useProcurementDialogs'
import { useReopenOrdered } from '@/composables/useReopenOrdered'
import { itemDraftToForm, itemFormToDraft } from '@/lib/dictation-forms'
import ProcurementDialogFrame from './ProcurementDialogFrame.vue'
import ShopSelect from './ShopSelect.vue'
import {
  ITEM_STATE_BADGES,
  SHIPMENT_STATE_LABELS,
  cheapestIndex,
  isHttpLink,
  orderedLine,
  parsePriceRappen,
  rappenToInput,
} from './procurementFormat'

/**
 * Ein Artikel — anlegen (`newItem`) oder ändern (`openItem`).
 *
 * Unter den Grunddaten die **Ladenliste**: wo es das gibt, zu welchem Preis,
 * mit Link. Die Reihenfolge zählt: der erste ist der Hauptladen (danach
 * gruppiert die Liste), die übrigen erreicht man über «Ich bin bei …».
 * Haben mindestens zwei einen Preis, trägt der günstigste eine Marke.
 */
const props = defineProps<{
  itemId: string | null
  draft: CreateProcurementItemRequest | null
  /**
   * Entwurfsmodus der Diktat-Prüfliste: Formular aus dem Entwurf, «In
   * Prüfliste übernehmen» statt Speichern, keine API-Aufrufe. Läden ohne
   * Preis und Link; ein neuer Laden heisst `new:<Name>` und entsteht erst
   * beim Übernehmen (`docs/spec-diktat.md`, 5.7).
   */
  dictationDraft?: DictationItemDraft | null

  /** Eingebettet in «Neu erfassen» (`docs/spec-erfassen.md`, 7.1); geht an den Rahmen. */
  embedded?: boolean
}>()
const emit = defineEmits<{
  close: []
  /** Ein neuer Artikel ist angelegt (vor `close`). */
  saved: []
  /** Entwurfsmodus: der geänderte Entwurf zurück an die Karte. */
  adopt: [DictationItemDraft]
}>()

const isEdit = computed(() => props.itemId !== null)
/** Entwurfsmodus: nie zugleich mit einem bestehenden Artikel. */
const draftMode = computed(() => Boolean(props.dictationDraft) && !isEdit.value)
const itemQuery = useProcurementItem(() => props.itemId)
const item = computed<ProcurementItemDto | null>(() => itemQuery.data.value ?? null)
const shops = useShops()
const createItem = useCreateProcurementItem()
const updateItem = useUpdateProcurementItem()
const deleteItem = useDeleteProcurementItem()
const relist = useRelistItem()
const restore = useRestoreFromTrash()
const { reopen, pending: reopening } = useReopenOrdered()

interface ShopRow {
  key: number
  shopId: string | null
  price: string
  url: string
}

let rowKey = 0
const name = ref('')
const quantity = ref('')
const note = ref('')
const neededBy = ref('')
const rows = ref<ShopRow[]>([])
const error = ref('')
const fieldErrors = ref<Record<string, string>>({})
const initialized = ref(false)
/** «Kein bestimmter Ort» (Vervollständigen); das × nimmt es beim Speichern zurück. */
const notNeeded = ref<CompletenessField[]>([])

const hasPlace = computed(() => {
  if (rows.value.some((entry) => entry.shopId)) return true
  // Nur Orte im Papierkorb: sie zählen als vorhanden (E12), die Liste zeigt sie nicht.
  const loaded = item.value
  return Boolean(
    loaded &&
    loaded.shops.length === 0 &&
    !loaded.missing.includes('PLACE') &&
    !loaded.notNeeded.includes('PLACE'),
  )
})
const shownNotNeeded = computed(() =>
  settleNotNeeded(notNeeded.value, { PLACE: hasPlace.value }, 'PROCUREMENT_ITEM'),
)
const shownMissing = computed<CompletenessField[]>(() =>
  item.value && !draftMode.value
    ? missingItemFields({
        state: item.value.state,
        hasPlace: hasPlace.value,
        notNeeded: notNeeded.value,
      })
    : [],
)

function row(input: Partial<Omit<ShopRow, 'key'>> = {}): ShopRow {
  rowKey += 1
  return { key: rowKey, shopId: null, price: '', url: '', ...input }
}

function fillFrom(source: {
  name: string
  quantity?: string | null
  note?: string | null
  neededBy?: string | null
  shops: Array<{ shopId: string; priceRappen?: number | null; url?: string | null }>
}): void {
  name.value = source.name
  quantity.value = source.quantity ?? ''
  note.value = source.note ?? ''
  neededBy.value = source.neededBy ?? ''
  notNeeded.value = 'notNeeded' in source ? [...(source.notNeeded as CompletenessField[])] : []
  rows.value = source.shops.map((shop) =>
    row({
      shopId: shop.shopId,
      price: rappenToInput(shop.priceRappen ?? null),
      url: shop.url ?? '',
    }),
  )
  initialized.value = true
}

/** Entwurfsmodus: Läden als Werte der Auswahl (`new:<Name>` für neue). */
function fillFromDictation(draft: DictationItemDraft): void {
  const form = itemDraftToForm(draft)
  name.value = form.name
  quantity.value = form.quantity
  note.value = form.note
  neededBy.value = form.neededBy
  rows.value = form.shops.map((shopId) => row({ shopId }))
  initialized.value = true
}

watch(
  [item, () => props.draft],
  ([loaded, draft]) => {
    if (initialized.value) return
    if (draftMode.value && props.dictationDraft) fillFromDictation(props.dictationDraft)
    else if (isEdit.value && loaded) fillFrom(loaded)
    else if (!isEdit.value && draft) fillFrom({ ...draft, shops: draft.shops ?? [] })
  },
  { immediate: true },
)

// ── Ladenliste ───────────────────────────────────────────────────────────────

const prices = computed(() => rows.value.map((r) => parsePriceRappen(r.price) ?? null))
const cheapest = computed(() => cheapestIndex(prices.value))

function addRow(): void {
  rows.value = [...rows.value, row()]
}

function removeRow(index: number): void {
  rows.value = rows.value.filter((_, i) => i !== index)
}

function move(from: number, to: number): void {
  if (to < 0 || to >= rows.value.length || from === to) return
  const next = [...rows.value]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved!)
  rows.value = next
}

/* Ziehen mit der Maus; auf dem Telefon tragen die Pfeile. */
const dragFrom = ref<number | null>(null)
function onDrop(index: number): void {
  if (dragFrom.value !== null) move(dragFrom.value, index)
  dragFrom.value = null
}

// ── Speichern ────────────────────────────────────────────────────────────────

function collectShops(): ItemShopInput[] | null {
  const errors: Record<string, string> = {}
  const out: ItemShopInput[] = []
  const seen = new Set<string>()
  rows.value.forEach((entry, index) => {
    if (!entry.shopId) {
      if (entry.price.trim() || entry.url.trim()) errors[`shops.${index}.shopId`] = 'Ort wählen.'
      return
    }
    if (seen.has(entry.shopId)) {
      errors[`shops.${index}.shopId`] = 'Dieser Ort steht schon in der Liste.'
      return
    }
    seen.add(entry.shopId)
    const price = parsePriceRappen(entry.price)
    if (price === undefined) errors[`shops.${index}.priceRappen`] = 'Preis wie 12.90 eingeben.'
    const url = entry.url.trim()
    if (url && !isHttpLink(url)) {
      errors[`shops.${index}.url`] = 'Der Link muss mit http:// oder https:// beginnen.'
    }
    out.push({ shopId: entry.shopId, priceRappen: price ?? null, url: url || null })
  })
  if (Object.keys(errors).length > 0) {
    fieldErrors.value = errors
    return null
  }
  return out
}

const saving = computed(() => createItem.isPending.value || updateItem.isPending.value)

/**
 * Entwurfsmodus: der geänderte Entwurf geht an die Karte zurück, gespeichert
 * wird nichts. `fragment`, Marken, Hinweise, Duplikat und `relist` bleiben;
 * neu bewertet wird in der Karte (`applyDraftEdit`).
 */
function adoptDraft(): void {
  const previous = props.dictationDraft
  if (!previous) return
  const result = itemFormToDraft(
    {
      name: name.value,
      quantity: quantity.value,
      note: note.value,
      neededBy: neededBy.value,
      shops: rows.value.map((entry) => entry.shopId),
    },
    previous,
  )
  if (!result.ok) {
    fieldErrors.value = result.fieldErrors
    return
  }
  emit('adopt', result.draft)
  emit('close')
}

/**
 * Für das Fenster «Neu erfassen»: der getippte Name geht beim Wechsel der
 * Art mit; während des Speicherns ist der Umschalter gesperrt.
 */
defineExpose({
  entryTitle: (): string => name.value,
  isSaving: (): boolean => saving.value,
})

async function save(): Promise<void> {
  error.value = ''
  fieldErrors.value = {}
  if (draftMode.value) {
    adoptDraft()
    return
  }
  if (!name.value.trim()) {
    fieldErrors.value = { name: 'Der Name fehlt.' }
    return
  }
  const shopInputs = collectShops()
  if (!shopInputs) return
  const base = {
    name: name.value.trim(),
    quantity: quantity.value.trim() || null,
    note: note.value.trim() || null,
    neededBy: neededBy.value || null,
  }
  try {
    if (isEdit.value && props.itemId) {
      await updateItem.mutateAsync({
        id: props.itemId,
        body: { ...base, shops: shopInputs, notNeeded: notNeeded.value as 'PLACE'[] },
      })
    } else {
      // Ohne Läden weglassen: kommt ein besorgter Artikel gleichen Namens
      // wieder auf die Liste, behält er seine Läden.
      const result = await createItem.mutateAsync(
        shopInputs.length > 0 ? { ...base, shops: shopInputs } : base,
      )
      if (result.relisted) {
        showNotice('Besorgen', `${result.item.name}: wieder auf die Liste gesetzt`)
      }
      emit('saved')
    }
    emit('close')
  } catch (cause) {
    const apiError = cause as { message?: string; fieldErrors?: Record<string, string> }
    error.value = apiError.message ?? 'Speichern fehlgeschlagen.'
    fieldErrors.value = apiError.fieldErrors ?? {}
  }
}

async function remove(): Promise<void> {
  const current = item.value
  if (!current || !window.confirm(`«${current.name}» löschen?`)) return
  try {
    await deleteItem.mutateAsync(current.id)
    showNotice('Besorgen', `«${current.name}» liegt im Papierkorb.`, {
      label: 'Rückgängig',
      run: async () => {
        await restore.mutateAsync({ entityType: 'items', entityId: current.id })
      },
    })
    emit('close')
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Löschen fehlgeschlagen.'
  }
}

async function relistItem(): Promise<void> {
  if (!item.value) return
  try {
    await relist.mutateAsync(item.value.id)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Das hat nicht geklappt.'
  }
}

/** «Wieder offen»: die Bestellung zurücknehmen, mit Rückgängig. */
async function reopenItem(): Promise<void> {
  if (!item.value) return
  try {
    await reopen([item.value])
    // Der Knopf verschwindet; der Fokus bleibt im Fenster, im Namensfeld.
    await nextTick()
    document.getElementById('item-name')?.focus()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Das hat nicht geklappt.'
  }
}

const stateLine = computed(() => {
  const current = item.value
  if (!current) return ''
  if (current.state === 'ACQUIRED' && current.acquiredAt) {
    return `Besorgt am ${formatDate(current.acquiredAt)}`
  }
  if (current.state === 'ORDERED') {
    const line = orderedLine(current)
    return line.charAt(0).toUpperCase() + line.slice(1)
  }
  const badge = ITEM_STATE_BADGES[current.state]
  return badge ? `Zustand: ${badge}` : ''
})
</script>

<template>
  <ProcurementDialogFrame
    :title="draftMode ? 'Artikel aus der Prüfliste' : isEdit ? 'Artikel' : 'Neuer Artikel'"
    :subtitle="draftMode && dictationDraft?.fragment ? `‹${dictationDraft.fragment}›` : undefined"
    testid="item-dialog"
    :embedded="embedded"
    @close="emit('close')"
  >
    <p v-if="isEdit && itemQuery.isError.value" class="text-sm text-destructive">
      Diesen Artikel gibt es nicht mehr.
    </p>
    <p v-else-if="!initialized" class="text-sm text-muted-foreground">Lädt …</p>

    <form v-else id="item-form" class="space-y-4" @submit.prevent="save">
      <div v-if="stateLine" class="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>{{ stateLine }}</span>
        <Button
          v-if="item?.state === 'ACQUIRED'"
          variant="outline"
          size="sm"
          :loading="relist.isPending.value"
          @click="relistItem"
        >
          Wieder auf die Liste
        </Button>
        <Button
          v-if="item?.state === 'ORDERED'"
          variant="outline"
          size="sm"
          :loading="reopening"
          data-testid="item-reopen"
          @click="reopenItem"
        >
          Wieder offen
        </Button>
      </div>

      <FormField id="item-name" label="Name" :error="fieldErrors.name">
        <!-- Im Fenster «Neu erfassen» wie Aufgabe und Termin: Fokus in den Namen. -->
        <Input
          id="item-name"
          v-model="name"
          :autofocus="embedded && !isEdit"
          :invalid="Boolean(fieldErrors.name)"
        />
      </FormField>
      <div class="grid grid-cols-2 gap-3">
        <FormField id="item-quantity" label="Menge" :error="fieldErrors.quantity">
          <Input id="item-quantity" v-model="quantity" placeholder="2l, 4 Stk." />
        </FormField>
        <FormField
          id="item-needed"
          label="Bis"
          hint="leer = irgendwann"
          :error="fieldErrors.neededBy"
        >
          <Input id="item-needed" v-model="neededBy" type="date" />
        </FormField>
      </div>
      <FormField id="item-note" label="Notiz" :error="fieldErrors.note">
        <textarea
          id="item-note"
          v-model="note"
          rows="2"
          class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm max-md:text-base"
        />
      </FormField>

      <section class="space-y-2" aria-labelledby="item-shops-title">
        <div class="flex items-center justify-between">
          <h3 id="item-shops-title" class="text-sm font-medium">Orte</h3>
          <Button variant="ghost" size="sm" @click="addRow">
            <Plus class="size-4" aria-hidden="true" />
            Ort
          </Button>
        </div>
        <p v-if="rows.length === 0" class="text-sm text-muted-foreground">
          Noch kein Ort. Der erste wird zum Hauptort.
        </p>
        <ol class="space-y-2">
          <li
            v-for="(entry, index) in rows"
            :key="entry.key"
            class="space-y-2 rounded-lg border p-2"
            :class="dragFrom === index ? 'opacity-50' : ''"
            data-testid="item-shop-row"
            @dragover.prevent
            @drop.prevent="onDrop(index)"
          >
            <div class="flex items-center gap-1">
              <span
                class="hidden cursor-grab text-muted-foreground sm:block"
                draggable="true"
                aria-hidden="true"
                @dragstart="dragFrom = index"
                @dragend="dragFrom = null"
              >
                <GripVertical class="size-4" />
              </span>
              <div class="min-w-0 flex-1">
                <ShopSelect
                  :id="`item-shop-${entry.key}`"
                  v-model="entry.shopId"
                  :shops="shops.data.value ?? []"
                  :invalid="Boolean(fieldErrors[`shops.${index}.shopId`])"
                  :draft-mode="draftMode"
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                :disabled="index === 0"
                aria-label="Nach oben"
                @click="move(index, index - 1)"
              >
                <ArrowUp class="size-4" aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                :disabled="index === rows.length - 1"
                aria-label="Nach unten"
                @click="move(index, index + 1)"
              >
                <ArrowDown class="size-4" aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Ort entfernen"
                @click="removeRow(index)"
              >
                <X class="size-4" aria-hidden="true" />
              </Button>
            </div>
            <div v-if="!draftMode || index === 0" class="flex flex-wrap items-center gap-2">
              <span
                v-if="index === 0"
                class="rounded-full bg-foreground px-2 py-0.5 text-xs text-background"
              >
                Hauptort
              </span>
              <span
                v-if="cheapest === index"
                class="rounded-full border border-success px-2 py-0.5 text-xs text-success"
              >
                günstigster
              </span>
            </div>
            <!-- Preis und Link trägt ein Entwurf nicht. -->
            <div v-if="!draftMode" class="grid grid-cols-[7rem_1fr] gap-2">
              <div>
                <label :for="`item-price-${entry.key}`" class="sr-only">Preis in CHF</label>
                <Input
                  :id="`item-price-${entry.key}`"
                  v-model="entry.price"
                  inputmode="decimal"
                  placeholder="CHF 0.00"
                  :invalid="Boolean(fieldErrors[`shops.${index}.priceRappen`])"
                />
              </div>
              <div class="flex min-w-0 items-center gap-1">
                <label :for="`item-url-${entry.key}`" class="sr-only">Link</label>
                <Input
                  :id="`item-url-${entry.key}`"
                  v-model="entry.url"
                  type="url"
                  placeholder="https://…"
                  :invalid="Boolean(fieldErrors[`shops.${index}.url`])"
                />
                <a
                  v-if="isHttpLink(entry.url)"
                  :href="entry.url.trim()"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent max-md:size-11"
                  aria-label="Link öffnen"
                >
                  <ExternalLink class="size-4" aria-hidden="true" />
                </a>
              </div>
            </div>
            <p
              v-for="field in ['shopId', 'priceRappen', 'url']"
              v-show="fieldErrors[`shops.${index}.${field}`]"
              :key="field"
              class="text-sm text-destructive"
            >
              {{ fieldErrors[`shops.${index}.${field}`] }}
            </p>
          </li>
        </ol>
      </section>

      <CompletenessLine
        v-if="isEdit && item"
        :missing="shownMissing"
        :not-needed="shownNotNeeded"
        @restore="notNeeded = notNeeded.filter((field) => field !== $event)"
      />

      <section v-if="item && item.shipments.length > 0" class="space-y-2">
        <h3 class="text-sm font-medium">Sendungen</h3>
        <ul class="space-y-1">
          <li v-for="shipment in item.shipments" :key="shipment.shipmentId">
            <button
              type="button"
              class="flex min-h-11 w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-accent"
              @click="openShipment(shipment.shipmentId)"
            >
              <Package class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate">{{ shipment.title }}</span>
              <span v-if="shipment.quantityNote" class="text-xs text-muted-foreground">
                {{ shipment.quantityNote }}
              </span>
              <span class="text-xs text-muted-foreground">
                {{ SHIPMENT_STATE_LABELS[shipment.state] }}
              </span>
            </button>
          </li>
        </ul>
      </section>

      <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
    </form>

    <template #footer>
      <Button
        v-if="isEdit && item"
        variant="ghost"
        class="mr-auto text-destructive"
        :loading="deleteItem.isPending.value"
        @click="remove"
      >
        <Trash2 class="size-4" aria-hidden="true" />
        Löschen
      </Button>
      <Button variant="ghost" @click="emit('close')">Abbrechen</Button>
      <Button
        type="submit"
        form="item-form"
        :loading="!draftMode && saving"
        :disabled="!initialized"
      >
        {{ draftMode ? 'In Prüfliste übernehmen' : isEdit ? 'Speichern' : 'Anlegen' }}
      </Button>
    </template>
  </ProcurementDialogFrame>
</template>
