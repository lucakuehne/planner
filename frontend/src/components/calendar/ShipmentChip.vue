<script setup lang="ts">
import type { ShipmentChipDto } from '@planner/shared'
import { Package } from 'lucide-vue-next'
import { openShipment } from '@/composables/useProcurementDialogs'

/**
 * Eine Sendung im Kalender: erwartet, abholen bis, aufgeben bis.
 *
 * Steht in der Ganztageszeile neben Terminen bzw. Fälligkeiten, aber in
 * eigener Form (Paket-Symbol, gestrichelter Rand): eine Sendung ist weder ein
 * Termin noch eine Aufgabe. Hängt sie an einem Gang oder Lieferfenster,
 * liefert der Server keine Marke — dann steht sie schon über diese im Bild.
 */
const props = defineProps<{ chip: ShipmentChipDto }>()

const KIND_LABELS: Record<ShipmentChipDto['kind'], string> = {
  EXPECTED: 'erwartet',
  PICKUP_UNTIL: 'abholen bis',
  SEND_BY: 'aufgeben bis',
}

// Ein Klick öffnet die Sendung im gemeinsamen Dialog-Wirt der AppShell.
function open(): void {
  openShipment(props.chip.shipmentId)
}
</script>

<template>
  <button
    type="button"
    class="flex w-full items-center gap-1 truncate rounded border border-dashed px-1.5 py-0.5 text-left text-[11px] hover:bg-accent"
    :class="
      chip.isOverdue
        ? 'border-destructive/60 text-destructive'
        : 'border-muted-foreground/50 bg-background'
    "
    :title="`${KIND_LABELS[chip.kind]}: ${chip.title}${chip.isOverdue ? ' (überfällig)' : ''}`"
    data-testid="shipment-chip"
    @click="open"
  >
    <Package class="size-3 shrink-0" aria-hidden="true" />
    <span class="shrink-0 opacity-80">{{ KIND_LABELS[chip.kind] }}</span>
    <span class="truncate">{{ chip.title }}</span>
  </button>
</template>
