<script setup lang="ts">
import { SHIPMENT_TABS, type ShipmentDto, type ShipmentTab } from '@planner/shared'
import { Package, Plus } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useShipments } from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import { newShipment, openShipment } from '@/composables/useProcurementDialogs'
import ShipmentCard from './ShipmentCard.vue'

/**
 * Der Sendungen-Reiter: Abholbereit, Erwartet, Verschicken, Erledigt.
 *
 * Der Reiter steht in der Adresse (`?status=`), damit ein Link «zeig mir,
 * was abholbereit ist» genau dort landet. Vorgabe ist «Erwartet» — das, was
 * man am häufigsten nachschaut. Ist dort nichts, aber anderswo etwas offen,
 * springt die Liste beim Öffnen einmal dorthin (zuerst «Abholbereit»).
 */
const route = useRoute()
const router = useRouter()

const TAB_LABELS: Record<ShipmentTab, string> = {
  READY: 'Abholbereit',
  EXPECTED: 'Erwartet',
  TO_SEND: 'Verschicken',
  DONE: 'Erledigt',
}
const EMPTY: Record<ShipmentTab, string> = {
  READY: 'Nichts liegt zum Abholen bereit.',
  EXPECTED: 'Keine Pakete unterwegs.',
  TO_SEND: 'Nichts zu verschicken.',
  DONE: 'Noch nichts erledigt.',
}

const tab = computed<ShipmentTab>(() => {
  const raw = route.query.status
  return typeof raw === 'string' && (SHIPMENT_TABS as readonly string[]).includes(raw)
    ? (raw as ShipmentTab)
    : 'EXPECTED'
})

/* Erledigte wachsen ohne Ende — dort wird in Schritten nachgeladen. */
const PAGE = 50
const limit = ref(PAGE)
watch(tab, () => (limit.value = PAGE))

const filter = computed(() =>
  tab.value === 'DONE' ? { tab: tab.value, limit: limit.value } : { tab: tab.value },
)
const page = useShipments(filter)
const shipments = computed<ShipmentDto[]>(() => page.data.value?.items ?? [])
const counts = computed(() => page.data.value?.counts)

/*
 * Ohne `?status=` in der Adresse: Sobald die Zähler da sind und «Erwartet»
 * leer ist, einmal zum ersten offenen Reiter wechseln. Nur einmal — wer danach
 * selbst «Erwartet» wählt, bleibt dort.
 */
let defaultChecked = false
watch(
  counts,
  (value) => {
    if (defaultChecked || !value) return
    defaultChecked = true
    if (typeof route.query.status === 'string' || value.EXPECTED > 0) return
    const open = (['READY', 'TO_SEND'] as const).find((choice) => value[choice] > 0)
    if (open) select(open)
  },
  { immediate: true },
)

function select(next: ShipmentTab): void {
  void router.replace({ query: { ...route.query, status: next } })
}

/**
 * «Paket n von m»: die Stelle unter den sichtbaren Geschwistern (nach
 * Anlegezeit). Liegen nicht alle hier — ein Teil ist schon erledigt —, bleibt
 * die Stelle offen, statt eine falsche Zahl zu zeigen.
 */
const positions = computed(() => {
  const byRef = new Map<string, ShipmentDto[]>()
  for (const shipment of shipments.value) {
    if (!shipment.orderRef || shipment.siblingCount === 0) continue
    const list = byRef.get(shipment.orderRef) ?? []
    list.push(shipment)
    byRef.set(shipment.orderRef, list)
  }
  const out = new Map<string, number | null>()
  for (const list of byRef.values()) {
    const complete = list.length === list[0]!.siblingCount + 1
    const sorted = [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    sorted.forEach((shipment, index) => out.set(shipment.id, complete ? index + 1 : null))
  }
  return out
})
</script>

<template>
  <div class="space-y-4" data-testid="shipment-list">
    <!-- Auf dem Handy zwei mal zwei Reiter und der Knopf darunter: so ist jeder
         Reiter ohne seitliches Wischen erreichbar. -->
    <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
      <div
        class="grid grid-cols-2 gap-1.5 sm:flex sm:min-w-0 sm:flex-1 sm:flex-wrap sm:gap-1"
        role="tablist"
        aria-label="Sendungen"
      >
        <button
          v-for="choice in SHIPMENT_TABS"
          :key="choice"
          type="button"
          role="tab"
          class="flex h-11 items-center justify-center gap-1.5 rounded-full border px-3 text-sm sm:h-9 sm:shrink-0"
          :class="
            tab === choice
              ? 'border-foreground bg-foreground text-background'
              : 'text-muted-foreground hover:bg-accent'
          "
          :aria-selected="tab === choice"
          :data-testid="`shipment-tab-${choice}`"
          @click="select(choice)"
        >
          {{ TAB_LABELS[choice] }}
          <span
            v-if="choice !== 'DONE' && counts && counts[choice] > 0"
            class="rounded-full px-1.5 text-xs"
            :class="tab === choice ? 'bg-background/20' : 'bg-muted'"
          >
            {{ counts[choice] }}
          </span>
        </button>
      </div>
      <Button
        size="sm"
        class="h-11 w-full sm:h-9 sm:w-auto"
        data-testid="new-shipment"
        @click="newShipment()"
      >
        <Plus class="size-4" aria-hidden="true" />
        Neue Sendung
      </Button>
    </div>

    <p v-if="page.isError.value" class="text-sm text-destructive">
      Die Sendungen liessen sich nicht laden.
    </p>
    <div
      v-else-if="page.isSuccess.value && shipments.length === 0"
      class="flex flex-col items-center gap-2 py-12 text-center text-muted-foreground"
    >
      <Package class="size-8" aria-hidden="true" />
      <p class="text-sm">{{ EMPTY[tab] }}</p>
    </div>

    <ul v-else class="space-y-2">
      <li v-for="shipment in shipments" :key="shipment.id">
        <ShipmentCard
          :shipment="shipment"
          :position="positions.get(shipment.id) ?? null"
          @open="openShipment(shipment.id)"
        />
      </li>
    </ul>

    <div
      v-if="tab === 'DONE' && page.data.value?.nextCursor && limit < 200"
      class="flex justify-center"
    >
      <Button
        variant="outline"
        size="sm"
        :loading="page.isFetching.value"
        @click="limit = Math.min(200, limit + PAGE)"
      >
        Mehr anzeigen
      </Button>
    </div>
  </div>
</template>
