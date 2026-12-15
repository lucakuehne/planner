<script setup lang="ts">
import {
  DICTATION_SHIPMENT_KINDS,
  type DictationEventDraft,
  type DictationItemDraft,
  type DictationShipmentDraft,
  type DictationShipmentKind,
  type DictationShopRef,
  type DictationTaskDraft,
  type ShopDto,
} from '@planner/shared'
import { computed, useId } from 'vue'
import Button from '@/components/ui/Button.vue'
import { injectDictation } from '@/composables/useDictation'
import type { DictationCard } from '@/lib/dictation-drafts'

/**
 * Eine Karte bearbeiten, ohne die Prüfliste zu verlassen: die Hauptfelder
 * der Art inline (Titel, Daten, Uhrzeiten, Ort, Menge, Laden, Sendungsart),
 * darüber der Satzteil aus dem Diktat. Jede Änderung läuft über
 * `applyDraftEdit` (Marken am geänderten Feld fallen, Ungültiges wird neu
 * markiert). Alles Weitere bietet «Details …» im Dialog der Art.
 */
const props = defineProps<{ card: DictationCard; shops: ShopDto[] }>()
const emit = defineEmits<{ details: [] }>()

const dictation = injectDictation()
const uid = useId()
const fieldId = (name: string) => `${uid}-${name}`

const draft = computed(() => props.card.draft)
const entryId = computed(() => props.card.entryId)

const SHIPMENT_TYPE_LABELS: Record<DictationShipmentKind, string> = {
  EXPECTED: 'Erwartet',
  READY: 'Liegt bereit',
  RETURN: 'Rücksendung',
  SEND: 'Verschicken',
}

// `min-w-0` an den Zellen und `min-width: 0` an Datumsfeldern (`main.css`):
// sonst ragt ein Datum auf 375 px über seine Spalte ins Nachbarfeld.
const INPUT =
  'block h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

function valueOf(event: Event): string {
  return (event.target as HTMLInputElement | HTMLSelectElement).value
}
const textOrNull = (event: Event): string | null => valueOf(event).trim() || null
const dateOrNull = (event: Event): string | null => valueOf(event) || null

function editTask(patch: Partial<DictationTaskDraft>): void {
  dictation.edit<DictationTaskDraft>(entryId.value, patch)
}
function editEvent(patch: Partial<DictationEventDraft>): void {
  dictation.edit<DictationEventDraft>(entryId.value, patch)
}
function editItem(patch: Partial<DictationItemDraft>): void {
  dictation.edit<DictationItemDraft>(entryId.value, patch)
}
function editShipment(patch: Partial<DictationShipmentDraft>): void {
  dictation.edit<DictationShipmentDraft>(entryId.value, patch)
}

function editTitle(event: Event): void {
  const title = valueOf(event).trim()
  switch (draft.value.kind) {
    case 'UNTYPED':
      dictation.editUntypedTitle(entryId.value, title)
      return
    case 'CHANGE_NOTICE':
      return
    default:
      dictation.edit(entryId.value, { title })
  }
}

function toggleAllDay(event: Event): void {
  const allDay = (event.target as HTMLInputElement).checked
  editEvent(allDay ? { allDay, startTime: null, endTime: null } : { allDay })
}

// ── Läden ────────────────────────────────────────────────────────────────────

const shopName = (shopId: string) => props.shops.find((shop) => shop.id === shopId)?.name

function shopValue(ref: DictationShopRef | null): string {
  if (!ref) return ''
  if (ref.kind === 'MATCH') return `id:${ref.shopId}`
  return ref.kind === 'NEW' ? 'new' : 'ambiguous'
}

function refFromValue(value: string, current: DictationShopRef | null): DictationShopRef | null {
  if (value === '') return null
  if (value.startsWith('id:')) return { kind: 'MATCH', shopId: value.slice(3) }
  return current
}

/**
 * Die Wahl für ein Ortsfeld: mehrdeutige Treffer zuerst, ein neuer Ort mit
 * Zusatz. `storeOnly` (Abhol- und Abgabeort): nur Vor-Ort-Orte, ein schon
 * gewählter Online-Ort bleibt sichtbar (Entwurf Orte, E11).
 */
function shopOptions(
  ref: DictationShopRef | null,
  storeOnly = false,
): Array<{
  value: string
  label: string
  disabled?: boolean
}> {
  const options: Array<{ value: string; label: string; disabled?: boolean }> = [
    { value: '', label: 'ohne Ort' },
  ]
  if (ref?.kind === 'NEW') options.push({ value: 'new', label: `${ref.newShop} · neuer Ort` })
  if (ref?.kind === 'AMBIGUOUS') {
    options.push({ value: 'ambiguous', label: `«${ref.query}»: Ort wählen`, disabled: true })
    for (const shopId of ref.shopIds) {
      const name = shopName(shopId)
      if (name) options.push({ value: `id:${shopId}`, label: name })
    }
  }
  if (ref?.kind === 'MATCH' && !shopName(ref.shopId)) {
    options.push({ value: `id:${ref.shopId}`, label: 'Ort gelöscht', disabled: true })
  }
  const listed = new Set(options.map((option) => option.value))
  const current = ref?.kind === 'MATCH' ? ref.shopId : null
  for (const shop of props.shops) {
    if (storeOnly && shop.kind === 'ONLINE' && shop.id !== current) continue
    if (!listed.has(`id:${shop.id}`)) options.push({ value: `id:${shop.id}`, label: shop.name })
  }
  return options
}

function editItemShop(event: Event): void {
  if (draft.value.kind !== 'ITEM') return
  const [first = null, ...rest] = draft.value.shops
  const next = refFromValue(valueOf(event), first)
  editItem({ shops: next ? [next, ...rest] : rest })
}

function editShipmentShop(field: 'merchant' | 'pickupPlace', event: Event): void {
  if (draft.value.kind !== 'SHIPMENT') return
  const next = refFromValue(valueOf(event), draft.value[field])
  if (field === 'merchant') {
    editShipment({ merchant: next })
    return
  }
  // Wie beim Anlegen von Hand: «liegt bereit» immer, zurückschicken bzw.
  // verschicken nur mit Ort planen das Abholen bzw. Abgeben gleich ein.
  const type = draft.value.shipmentType
  editShipment({
    pickupPlace: next,
    planTask: type === 'READY' || ((type === 'RETURN' || type === 'SEND') && next !== null),
  })
}

function editShipmentType(event: Event): void {
  const value = valueOf(event)
  if ((DICTATION_SHIPMENT_KINDS as readonly string[]).includes(value)) {
    dictation.changeShipmentType(entryId.value, value as DictationShipmentKind)
  }
}

/** Das Datumsfeld, das zur Sendungsart gehört. */
const shipmentDateField = computed(() => {
  if (draft.value.kind !== 'SHIPMENT') return null
  switch (draft.value.shipmentType) {
    case 'EXPECTED':
      return { field: 'expectedOn' as const, label: 'Erwartet am' }
    case 'READY':
      return { field: 'pickupUntil' as const, label: 'Abholen bis' }
    case 'RETURN':
    case 'SEND':
      return { field: 'sendBy' as const, label: 'Aufgeben bis' }
    default:
      return null
  }
})
</script>

<template>
  <div class="space-y-3 border-t pt-3">
    <p v-if="draft.fragment" class="text-sm text-muted-foreground">‹{{ draft.fragment }}›</p>

    <div class="min-w-0 space-y-1">
      <label :for="fieldId('title')" class="text-xs text-muted-foreground">
        {{ draft.kind === 'ITEM' ? 'Name' : 'Titel' }}
      </label>
      <input
        :id="fieldId('title')"
        :value="draft.title"
        :class="INPUT"
        :maxlength="draft.kind === 'ITEM' ? 200 : draft.kind === 'SHIPMENT' ? 300 : 500"
        :placeholder="draft.kind === 'SHIPMENT' ? 'leer: wird aus Händler und Art gebildet' : ''"
        @change="editTitle"
      />
    </div>

    <!-- Aufgabe -->
    <div v-if="draft.kind === 'TASK'" class="grid grid-cols-2 gap-2">
      <div class="min-w-0 space-y-1">
        <label :for="fieldId('from')" class="text-xs text-muted-foreground">ab</label>
        <input
          :id="fieldId('from')"
          type="date"
          :value="draft.fromDate ?? ''"
          :class="INPUT"
          @change="editTask({ fromDate: dateOrNull($event) })"
        />
      </div>
      <div class="min-w-0 space-y-1">
        <label :for="fieldId('due')" class="text-xs text-muted-foreground">bis</label>
        <input
          :id="fieldId('due')"
          type="date"
          :value="draft.dueDate ?? ''"
          :class="INPUT"
          @change="editTask({ dueDate: dateOrNull($event) })"
        />
      </div>
    </div>

    <!-- Termin -->
    <template v-else-if="draft.kind === 'EVENT'">
      <label class="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" class="size-5" :checked="draft.allDay" @change="toggleAllDay" />
        Ganztägig
      </label>
      <div class="grid grid-cols-2 gap-2">
        <div class="min-w-0 space-y-1">
          <label :for="fieldId('date')" class="text-xs text-muted-foreground">Tag</label>
          <input
            :id="fieldId('date')"
            type="date"
            :value="draft.date ?? ''"
            :class="INPUT"
            @change="editEvent({ date: dateOrNull($event) })"
          />
        </div>
        <div class="min-w-0 space-y-1">
          <label :for="fieldId('end-date')" class="text-xs text-muted-foreground">
            {{ draft.allDay ? 'bis (Tag)' : 'Ende am' }}
          </label>
          <input
            :id="fieldId('end-date')"
            type="date"
            :value="draft.endDate ?? ''"
            :class="INPUT"
            @change="editEvent({ endDate: dateOrNull($event) })"
          />
        </div>
        <template v-if="!draft.allDay">
          <div class="min-w-0 space-y-1">
            <label :for="fieldId('start')" class="text-xs text-muted-foreground">Beginn</label>
            <input
              :id="fieldId('start')"
              type="time"
              :value="draft.startTime ?? ''"
              :class="INPUT"
              @change="editEvent({ startTime: dateOrNull($event) })"
            />
          </div>
          <div class="min-w-0 space-y-1">
            <label :for="fieldId('end')" class="text-xs text-muted-foreground">Ende</label>
            <input
              :id="fieldId('end')"
              type="time"
              :value="draft.endTime ?? ''"
              :class="INPUT"
              @change="editEvent({ endTime: dateOrNull($event) })"
            />
          </div>
        </template>
      </div>
      <div class="min-w-0 space-y-1">
        <label :for="fieldId('location')" class="text-xs text-muted-foreground">Ort</label>
        <input
          :id="fieldId('location')"
          :value="draft.location ?? ''"
          :class="INPUT"
          maxlength="500"
          @change="editEvent({ location: textOrNull($event) })"
        />
      </div>
    </template>

    <!-- Besorgen -->
    <template v-else-if="draft.kind === 'ITEM'">
      <div class="grid grid-cols-2 gap-2">
        <div class="min-w-0 space-y-1">
          <label :for="fieldId('quantity')" class="text-xs text-muted-foreground">Menge</label>
          <input
            :id="fieldId('quantity')"
            :value="draft.quantity ?? ''"
            :class="INPUT"
            maxlength="50"
            @change="editItem({ quantity: textOrNull($event) })"
          />
        </div>
        <div class="min-w-0 space-y-1">
          <label :for="fieldId('needed')" class="text-xs text-muted-foreground">
            Benötigt bis
          </label>
          <input
            :id="fieldId('needed')"
            type="date"
            :value="draft.neededBy ?? ''"
            :class="INPUT"
            @change="editItem({ neededBy: dateOrNull($event) })"
          />
        </div>
      </div>
      <div class="min-w-0 space-y-1">
        <label :for="fieldId('shop')" class="text-xs text-muted-foreground">Ort</label>
        <select
          :id="fieldId('shop')"
          :value="shopValue(draft.shops[0] ?? null)"
          :class="INPUT"
          @change="editItemShop"
        >
          <option
            v-for="option in shopOptions(draft.shops[0] ?? null)"
            :key="option.value"
            :value="option.value"
            :disabled="option.disabled"
          >
            {{ option.label }}
          </option>
        </select>
        <p v-if="draft.shops.length > 1" class="text-xs text-muted-foreground">
          Weitere Orte in den Details.
        </p>
      </div>
    </template>

    <!-- Sendung -->
    <template v-else-if="draft.kind === 'SHIPMENT'">
      <div class="min-w-0 space-y-1">
        <label :for="fieldId('type')" class="text-xs text-muted-foreground">Sendungsart</label>
        <select
          :id="fieldId('type')"
          :value="draft.shipmentType ?? ''"
          :class="INPUT"
          @change="editShipmentType"
        >
          <option v-if="!draft.shipmentType" value="" disabled>Sendungsart wählen</option>
          <option v-for="type in DICTATION_SHIPMENT_KINDS" :key="type" :value="type">
            {{ SHIPMENT_TYPE_LABELS[type] }}
          </option>
        </select>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <div class="min-w-0 space-y-1">
          <label :for="fieldId('merchant')" class="text-xs text-muted-foreground">Händler</label>
          <select
            :id="fieldId('merchant')"
            :value="shopValue(draft.merchant)"
            :class="INPUT"
            @change="editShipmentShop('merchant', $event)"
          >
            <option
              v-for="option in shopOptions(draft.merchant)"
              :key="option.value"
              :value="option.value"
              :disabled="option.disabled"
            >
              {{ option.label }}
            </option>
          </select>
        </div>
        <div v-if="draft.shipmentType !== 'EXPECTED'" class="space-y-1">
          <label :for="fieldId('place')" class="text-xs text-muted-foreground">
            {{ draft.shipmentType === 'READY' ? 'Abholort' : 'Abgabeort' }}
          </label>
          <select
            :id="fieldId('place')"
            :value="shopValue(draft.pickupPlace)"
            :class="INPUT"
            @change="editShipmentShop('pickupPlace', $event)"
          >
            <option
              v-for="option in shopOptions(draft.pickupPlace, true)"
              :key="option.value"
              :value="option.value"
              :disabled="option.disabled"
            >
              {{ option.label }}
            </option>
          </select>
        </div>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <div v-if="shipmentDateField" class="min-w-0 space-y-1">
          <label :for="fieldId('ship-date')" class="text-xs text-muted-foreground">
            {{ shipmentDateField.label }}
          </label>
          <input
            :id="fieldId('ship-date')"
            type="date"
            :value="draft[shipmentDateField.field] ?? ''"
            :class="INPUT"
            @change="editShipment({ [shipmentDateField.field]: dateOrNull($event) })"
          />
        </div>
        <div class="min-w-0 space-y-1">
          <label :for="fieldId('tracking')" class="text-xs text-muted-foreground">
            Sendungsnr.
          </label>
          <input
            :id="fieldId('tracking')"
            :value="draft.tracking ?? ''"
            :class="INPUT"
            maxlength="2000"
            @change="editShipment({ tracking: textOrNull($event) })"
          />
        </div>
      </div>
    </template>

    <div class="flex items-center justify-between gap-2">
      <p v-if="draft.kind === 'UNTYPED'" class="text-xs text-muted-foreground">
        Erst die Art wählen, dann gibt es die übrigen Felder.
      </p>
      <span v-else />
      <Button
        variant="outline"
        size="sm"
        :disabled="draft.kind === 'UNTYPED'"
        @click="emit('details')"
      >
        Details …
      </Button>
    </div>
  </div>
</template>
