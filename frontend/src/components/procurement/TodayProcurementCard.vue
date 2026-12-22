<script setup lang="ts">
import type {
  OnlineCardDto,
  ProcurementHintDto,
  ShopCardDto,
  TodayProcurementDto,
} from '@planner/shared'
import { ChevronRight, ExternalLink, Globe, Package, ShoppingBasket } from 'lucide-vue-next'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Card from '@/components/ui/Card.vue'
import { formatPlainDay } from '@/composables/useFormat'
import { openItem, openShipment } from '@/composables/useProcurementDialogs'

/**
 * «Besorgen» auf Heute: wo man heute vorbeigeht und was ansteht.
 *
 * Oben die Orte vor Ort — mit einem Einkauf bis heute oder Paketen am Ort —,
 * ein Tipp öffnet den Ladenmodus. Danach Online-Orte mit bald gebrauchten
 * Artikeln («Online bestellen», mit Link zur Website). Darunter die Hinweise: Pakete, die kommen,
 * überfällig sind oder abgeholt bzw. aufgegeben werden müssen, und Artikel,
 * die bald gebraucht werden, ohne dass ein Einkauf geplant ist.
 *
 * Steht ein Paket darunter, heisst die Karte «Besorgen und Sendungen» und
 * führt zusätzlich in den eigenen Bereich `/sendungen` (seit 22.12.2026).
 *
 * Ohne Inhalt erscheint die Karte gar nicht: ein leerer Kasten «Besorgen» auf
 * jeder Heute-Seite wäre Rauschen.
 */
const props = defineProps<{ procurement: TodayProcurementDto }>()

const visible = computed(
  () =>
    props.procurement.shopCards.length > 0 ||
    props.procurement.onlineCards.length > 0 ||
    props.procurement.hints.length > 0,
)

/** «PrepMyMeal · 2 Artikel bald gebraucht» */
function onlineLine(card: OnlineCardDto): string {
  return `${card.shopName} · ${plural(card.dueItems, 'Artikel', 'Artikel')} bald gebraucht`
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`
}

/** «Coop · 7 Artikel · 1 Paket» — nur die Teile, die etwas zählen. */
function shopLine(card: ShopCardDto): string {
  const parts = [card.shopName]
  if (card.openItems > 0) parts.push(`${card.openItems} Artikel`)
  const parcels = card.pickups + card.dropoffs
  if (parcels > 0) parts.push(plural(parcels, 'Paket', 'Pakete'))
  return parts.join(' · ')
}

function hintText(hint: ProcurementHintDto): { lead: string; detail: string } {
  const date = hint.date ? formatPlainDay(hint.date) : null
  const place = hint.shopName ? ` bei ${hint.shopName}` : ''
  switch (hint.kind) {
    case 'OVERDUE':
      return { lead: 'Überfällig', detail: date ? `erwartet seit ${date} – nachfragen?` : '' }
    case 'EXPECTED_TODAY':
      // Kein «von …»: `shopName` ist hier der Abholort, nicht der Händler.
      return { lead: 'Kommt heute', detail: '' }
    case 'PICKUP_DUE':
      return { lead: 'Abholen', detail: `${date ? `bis ${date}` : ''}${place}`.trim() }
    case 'SEND_DUE':
      return { lead: 'Aufgeben', detail: `${date ? `bis ${date}` : ''}${place}`.trim() }
    case 'NEEDED_UNPLANNED':
      return {
        lead: 'Kein Einkauf geplant',
        detail: `${date ? `gebraucht bis ${date}` : ''}${hint.shopName ? ` · ${hint.shopName}` : ''}`,
      }
  }
}

/**
 * Ein Paket steht auf der Karte (als Hinweis oder als Abholen/Aufgeben an
 * einem Ort, auch wenn ein Gang den Hinweis schon abdeckt): dann auch der
 * Link zu den Sendungen.
 */
const hasShipmentHints = computed(
  () =>
    props.procurement.hints.some((hint) => hint.shipmentId !== null) ||
    props.procurement.shopCards.some((card) => card.pickups + card.dropoffs > 0),
)

function openHint(hint: ProcurementHintDto): void {
  if (hint.shipmentId) openShipment(hint.shipmentId)
  else if (hint.itemId) openItem(hint.itemId)
}
</script>

<template>
  <section v-if="visible" class="mb-6" data-testid="today-procurement">
    <div class="mb-2 flex items-end justify-between gap-2">
      <h3 class="text-sm font-medium">
        {{ hasShipmentHints ? 'Besorgen und Sendungen' : 'Besorgen' }}
      </h3>
      <span class="flex items-center gap-3">
        <!-- Sendungen sind ein eigener Bereich: ein eigener Link, sobald hier
             ein Paket steht. -->
        <RouterLink
          v-if="hasShipmentHints"
          :to="{ name: 'sendungen' }"
          class="text-xs text-muted-foreground underline-offset-2 hover:underline"
          data-testid="today-shipments-link"
        >
          Zu den Sendungen
        </RouterLink>
        <RouterLink
          :to="{ name: 'besorgen' }"
          class="text-xs text-muted-foreground underline-offset-2 hover:underline"
        >
          Zur Liste
        </RouterLink>
      </span>
    </div>
    <Card>
      <RouterLink
        v-for="card in procurement.shopCards"
        :key="card.shopId"
        :to="{ name: 'besorgen-laden', params: { shopId: card.shopId } }"
        class="flex min-h-12 items-center gap-3 border-b px-4 py-2.5 last:border-b-0 hover:bg-accent/40"
      >
        <ShoppingBasket class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span class="min-w-0 flex-1">
          <span class="block truncate text-sm">{{ shopLine(card) }}</span>
          <span v-if="card.taskTitle" class="block truncate text-xs text-muted-foreground">
            {{ card.taskTitle }}
            <template v-if="card.tripDate"> · {{ formatPlainDay(card.tripDate) }}</template>
          </span>
        </span>
        <ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </RouterLink>

      <div
        v-for="card in procurement.onlineCards"
        :key="card.shopId"
        class="flex min-h-12 items-center gap-3 border-b px-4 py-2.5 last:border-b-0"
        data-testid="today-online-card"
      >
        <Globe class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <RouterLink :to="{ name: 'besorgen' }" class="min-w-0 flex-1 hover:underline">
          <span class="block truncate text-sm">{{ onlineLine(card) }}</span>
          <span class="block truncate text-xs text-muted-foreground">Online bestellen</span>
        </RouterLink>
        <a
          v-if="card.websiteUrl"
          :href="card.websiteUrl"
          target="_blank"
          rel="noopener"
          class="-my-1 flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          :aria-label="`Website von ${card.shopName}`"
        >
          <ExternalLink class="size-4" aria-hidden="true" />
        </a>
      </div>

      <button
        v-for="hint in procurement.hints"
        :key="`${hint.kind}-${hint.shipmentId ?? hint.itemId}`"
        type="button"
        class="flex min-h-12 w-full items-center gap-3 border-b px-4 py-2.5 text-left last:border-b-0 hover:bg-accent/40"
        @click="openHint(hint)"
      >
        <Package
          class="size-4 shrink-0"
          :class="hint.kind === 'OVERDUE' ? 'text-destructive' : 'text-muted-foreground'"
          aria-hidden="true"
        />
        <span class="min-w-0 flex-1">
          <span class="block truncate text-sm">
            <span :class="hint.kind === 'OVERDUE' ? 'font-medium text-destructive' : 'font-medium'">
              {{ hintText(hint).lead }}:
            </span>
            {{ hint.title }}
          </span>
          <span v-if="hintText(hint).detail" class="block truncate text-xs text-muted-foreground">
            {{ hintText(hint).detail }}
          </span>
        </span>
      </button>
    </Card>
  </section>
</template>
