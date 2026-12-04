<script setup lang="ts">
import type { ShipmentDto } from '@planner/shared'
import {
  CalendarClock,
  MapPin,
  PackageCheck,
  PackageOpen,
  Send,
  Truck,
  Undo2,
} from 'lucide-vue-next'
import { computed } from 'vue'
import { formatTime } from '@/composables/useFormat'
import { hasOpenTask, shipmentDateLine } from './procurementFormat'

/**
 * Eine Sendung als Karte: was, wann, wo — und ob es eilt.
 *
 * Die Frist steht rot, sobald die Sendung zu spät ist (`isLate`: überfällig,
 * Abholfrist oder Aufgabefrist verpasst). «Paket n von m» erscheint bei
 * aufgeteilten Bestellungen.
 */
const props = defineProps<{
  shipment: ShipmentDto
  /** «Paket n von m»; `null` = Stelle unbekannt (Geschwister in anderen Reitern). */
  position?: number | null
}>()
const emit = defineEmits<{ open: [] }>()

const icon = computed(() => {
  const s = props.shipment
  if (s.state === 'DONE') return PackageCheck
  if (s.direction === 'OUT') return s.outKind === 'RETURN' ? Undo2 : Send
  if (s.state === 'READY') return PackageOpen
  return Truck
})

const dateLine = computed(() => shipmentDateLine(props.shipment))
const windowLine = computed(() => {
  const event = props.shipment.event
  if (!event || event.isAllDay || props.shipment.state === 'DONE') return null
  return `${formatTime(event.startsAt)}–${formatTime(event.endsAt)}${
    event.status === 'PROVISIONAL' ? ' (unbestätigt)' : ''
  }`
})
const packages = computed(() => {
  const total = props.shipment.siblingCount + 1
  if (total <= 1) return null
  return props.position ? `Paket ${props.position} von ${total}` : `eines von ${total} Paketen`
})
const itemLine = computed(() => {
  const names = props.shipment.items.map((item) => item.name)
  if (names.length === 0) return null
  return names.length <= 3
    ? names.join(', ')
    : `${names.slice(0, 3).join(', ')} +${names.length - 3}`
})
</script>

<template>
  <button
    type="button"
    class="flex w-full items-start gap-3 rounded-xl border bg-card p-3 text-left shadow-sm hover:bg-accent/50"
    data-testid="shipment-card"
    @click="emit('open')"
  >
    <component :is="icon" class="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
    <span class="min-w-0 flex-1 space-y-0.5">
      <span class="block break-words font-medium">{{ shipment.title }}</span>
      <span class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span
          v-if="dateLine"
          :class="shipment.isLate ? 'font-medium text-destructive' : ''"
          data-testid="shipment-date"
        >
          {{ dateLine }}<template v-if="shipment.state === 'OVERDUE'"> · überfällig</template>
        </span>
        <span v-if="windowLine" class="flex items-center gap-1">
          <CalendarClock class="size-3" aria-hidden="true" />
          {{ windowLine }}
        </span>
        <span v-if="shipment.pickupShopName" class="flex items-center gap-1">
          <MapPin class="size-3" aria-hidden="true" />
          {{ shipment.pickupShopName }}
        </span>
        <span v-else-if="shipment.shopName && shipment.direction === 'IN'">
          {{ shipment.shopName }}
        </span>
        <span v-if="packages">{{ packages }}</span>
        <span v-if="hasOpenTask(shipment)" class="text-primary">eingeplant</span>
      </span>
      <span v-if="itemLine" class="block truncate text-xs text-muted-foreground">
        {{ itemLine }}
      </span>
    </span>
  </button>
</template>
