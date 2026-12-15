<script setup lang="ts">
import type { ProcurementItemDto, ShopDto } from '@planner/shared'
import {
  CalendarPlus,
  ChevronDown,
  ExternalLink,
  Globe,
  ListChecks,
  MapPin,
  RotateCcw,
  ShoppingBasket,
  Store,
  Truck,
  X,
} from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { useProcurementItems, useRelistItem, useShops } from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import { overlayPendingTicks, useItemTicks } from '@/composables/useItemTicks'
import { showNotice } from '@/composables/useNotices'
import { openItem } from '@/composables/useProcurementDialogs'
import ItemRow from './ItemRow.vue'
import OrderDialog from './OrderDialog.vue'
import PlanTripDialog from './PlanTripDialog.vue'
import ShopPicker from './ShopPicker.vue'
import ShopsDialog from './ShopsDialog.vue'
import { groupByMainShop } from './procurementFormat'

/**
 * Die Einkaufsliste: erfassen, nach Ort gruppiert abhaken, bestellen.
 *
 * Gruppiert wird nach dem Hauptort. Vor-Ort-Gruppen haben «Einkauf
 * einplanen» und den Ladenmodus («Ich bin hier»); Online-Orte stehen danach
 * in der Gruppe «Online bestellen», je Ort mit «Website» und «Bestellt bei …»
 * (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 2.1 und 7.6). Was besorgt ist,
 * wandert in den zugeklappten Abschnitt «Besorgt» — von dort kommt es mit
 * einem Tipp zurück.
 *
 * Abhaken hier lernt keine Gangreihenfolge und wartet nicht auf Empfang
 * (das tut nur der Ladenmodus); wartende Haken aus dem Laden liegen aber
 * auch hier über den Serverdaten.
 */
const ACQUIRED_STEP = 50
const ACQUIRED_MAX = 200

const acquiredLimit = ref(ACQUIRED_STEP)
const filter = computed(() => ({ acquiredLimit: acquiredLimit.value }))
const list = useProcurementItems(filter)
const shops = useShops()
const relist = useRelistItem()
const { tick, pending } = useItemTicks(null)

const shown = computed(() => overlayPendingTicks(list.data.value?.items ?? [], pending.value))
const waiting = computed(() => new Set(pending.value.map((t) => t.itemId)))

/** Zurück unterwegs gehört noch auf die Liste — die Sache ist nicht erledigt. */
const active = computed(() =>
  shown.value.filter((item) => item.acquiredAt === null || item.state === 'RETURNING'),
)
const acquired = computed(() =>
  shown.value
    .filter((item) => item.acquiredAt !== null && item.state !== 'RETURNING')
    .sort((a, b) => (b.acquiredAt ?? '').localeCompare(a.acquiredAt ?? '')),
)
const acquiredTotal = computed(() => list.data.value?.acquiredTotal ?? 0)

function byDueThenName(a: ProcurementItemDto, b: ProcurementItemDto): number {
  if (a.neededBy !== b.neededBy) {
    if (a.neededBy === null) return 1
    if (b.neededBy === null) return -1
    return a.neededBy.localeCompare(b.neededBy)
  }
  return a.name.localeCompare(b.name, 'de-CH')
}

const shopById = computed(() => new Map((shops.data.value ?? []).map((s) => [s.id, s])))
const allGroups = computed(() =>
  groupByMainShop(active.value).map((group) => ({
    ...group,
    items: [...group.items].sort(byDueThenName),
  })),
)
/** Vor Ort und «Ohne Ort» — in der gewohnten Reihenfolge. */
const groups = computed(() => allGroups.value.filter((group) => group.kind !== 'ONLINE'))
/** Die Untergruppen von «Online bestellen». */
const onlineGroups = computed(() => allGroups.value.filter((group) => group.kind === 'ONLINE'))

/**
 * Der Knopf «Website» einer Online-Gruppe: der Link eines Artikels an diesem
 * Ort, sonst die Website des Orts.
 */
function websiteOf(group: { shopId: string | null; items: ProcurementItemDto[] }): string | null {
  if (!group.shopId) return null
  for (const item of group.items) {
    const url = item.shops.find((entry) => entry.shopId === group.shopId)?.url
    if (url) return url
  }
  return shopById.value.get(group.shopId)?.websiteUrl ?? null
}

/** «Bestellt bei …» für eine ganze Online-Gruppe: die offenen Artikel des Orts. */
const orderItems = ref<ProcurementItemDto[] | null>(null)
function orderGroup(items: ProcurementItemDto[]): void {
  orderItems.value = items.filter((item) => item.acquiredAt === null)
}

const showAcquired = ref(false)
const selecting = ref(false)
const selected = ref<Set<string>>(new Set())
const shopsOpen = ref(false)
const pickerOpen = ref(false)
const planShop = ref<ShopDto | null>(null)
const orderOpen = ref(false)

// Nur Offenes lässt sich bestellen; «zurück» unterwegs ist schon besorgt.
const selectedItems = computed(() =>
  active.value.filter((item) => selected.value.has(item.id) && item.acquiredAt === null),
)

function toggleSelect(item: ProcurementItemDto): void {
  const next = new Set(selected.value)
  if (next.has(item.id)) next.delete(item.id)
  else next.add(item.id)
  selected.value = next
}

function stopSelecting(): void {
  selecting.value = false
  selected.value = new Set()
}

function onOrdered(): void {
  orderOpen.value = false
  stopSelecting()
}

async function relistItem(item: ProcurementItemDto): Promise<void> {
  try {
    await relist.mutateAsync(item.id)
  } catch (cause) {
    showNotice('Besorgen', cause instanceof Error ? cause.message : 'Das hat nicht geklappt.')
  }
}

function showMore(): void {
  acquiredLimit.value = Math.min(ACQUIRED_MAX, acquiredLimit.value + ACQUIRED_STEP)
}
</script>

<template>
  <div class="space-y-4" data-testid="shopping-list">
    <div class="flex flex-wrap items-center gap-2">
      <template v-if="!selecting">
        <Button variant="outline" size="sm" @click="pickerOpen = true">
          <MapPin class="size-4" aria-hidden="true" />
          Ich bin bei …
        </Button>
        <Button variant="outline" size="sm" @click="shopsOpen = true">
          <Store class="size-4" aria-hidden="true" />
          Orte
        </Button>
        <Button
          v-if="active.length > 0"
          variant="ghost"
          size="sm"
          class="ml-auto"
          @click="selecting = true"
        >
          <ListChecks class="size-4" aria-hidden="true" />
          Auswählen
        </Button>
      </template>
      <template v-else>
        <span class="text-sm text-muted-foreground">
          {{ selected.size === 0 ? 'Artikel antippen' : `${selected.size} ausgewählt` }}
        </span>
        <Button
          size="sm"
          class="ml-auto"
          :disabled="selectedItems.length === 0"
          data-testid="order-selected"
          @click="orderOpen = true"
        >
          <Truck class="size-4" aria-hidden="true" />
          Bestellt bei …
        </Button>
        <Button variant="ghost" size="icon" aria-label="Auswahl beenden" @click="stopSelecting">
          <X class="size-4" aria-hidden="true" />
        </Button>
      </template>
    </div>

    <p v-if="list.isError.value" class="text-sm text-destructive">
      Die Liste liess sich nicht laden.
    </p>

    <div
      v-else-if="list.isSuccess.value && active.length === 0"
      class="flex flex-col items-center gap-2 py-12 text-center text-muted-foreground"
    >
      <ShoppingBasket class="size-8" aria-hidden="true" />
      <p class="text-sm">Nichts zu besorgen.</p>
      <p class="text-xs">Mit «+ Neu» oder per Diktat erfassen, was fehlt.</p>
    </div>

    <section
      v-for="group in groups"
      :key="group.shopId ?? 'ohne'"
      class="space-y-1.5"
      :data-testid="`shop-group-${group.shopId ?? 'ohne'}`"
    >
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 class="min-w-0 flex-1 truncate text-sm font-semibold">
          {{ group.name }}
          <span class="font-normal text-muted-foreground">· {{ group.items.length }}</span>
        </h2>
        <template v-if="group.shopId && !selecting">
          <Button
            variant="ghost"
            size="sm"
            :disabled="!shopById.get(group.shopId)"
            @click="planShop = shopById.get(group.shopId!) ?? null"
          >
            <CalendarPlus class="size-4" aria-hidden="true" />
            <span class="max-[380px]:sr-only">Einkauf einplanen</span>
          </Button>
          <RouterLink
            :to="{ name: 'besorgen-laden', params: { shopId: group.shopId } }"
            class="inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-primary hover:bg-accent max-md:h-11"
          >
            <MapPin class="size-4" aria-hidden="true" />
            Ich bin hier
          </RouterLink>
        </template>
      </div>
      <Card class="overflow-hidden">
        <ItemRow
          v-for="item in group.items"
          :key="item.id"
          :item="item"
          :selectable="selecting"
          :selected="selected.has(item.id)"
          :disabled="selecting && item.acquiredAt !== null"
          :waiting="waiting.has(item.id)"
          @toggle="(value) => tick(item, value)"
          @select="toggleSelect(item)"
          @open="openItem(item.id)"
        />
      </Card>
    </section>

    <section
      v-if="onlineGroups.length > 0"
      class="space-y-3"
      data-testid="online-groups"
      aria-labelledby="online-order-title"
    >
      <h2 id="online-order-title" class="flex items-center gap-2 text-sm font-semibold">
        <Globe class="size-4 text-muted-foreground" aria-hidden="true" />
        Online bestellen
      </h2>
      <section
        v-for="group in onlineGroups"
        :key="group.shopId ?? 'ohne'"
        class="space-y-1.5"
        :data-testid="`shop-group-${group.shopId}`"
      >
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 class="min-w-0 flex-1 truncate text-sm font-medium">
            {{ group.name }}
            <span class="font-normal text-muted-foreground">· {{ group.items.length }}</span>
          </h3>
          <template v-if="!selecting">
            <a
              v-if="websiteOf(group)"
              :href="websiteOf(group)!"
              target="_blank"
              rel="noopener"
              class="inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-primary hover:bg-accent max-md:h-11"
            >
              <ExternalLink class="size-4" aria-hidden="true" />
              Website
            </a>
            <Button variant="ghost" size="sm" @click="orderGroup(group.items)">
              <Truck class="size-4" aria-hidden="true" />
              <span class="max-[380px]:sr-only">Bestellt bei …</span>
            </Button>
          </template>
        </div>
        <Card class="overflow-hidden">
          <ItemRow
            v-for="item in group.items"
            :key="item.id"
            :item="item"
            :selectable="selecting"
            :selected="selected.has(item.id)"
            :disabled="selecting && item.acquiredAt !== null"
            :waiting="waiting.has(item.id)"
            @toggle="(value) => tick(item, value)"
            @select="toggleSelect(item)"
            @open="openItem(item.id)"
          />
        </Card>
      </section>
    </section>

    <section v-if="acquired.length > 0 && !selecting" class="space-y-1.5">
      <button
        type="button"
        class="flex min-h-11 w-full items-center gap-2 text-left text-sm font-semibold"
        :aria-expanded="showAcquired"
        @click="showAcquired = !showAcquired"
      >
        <ChevronDown
          class="size-4 transition-transform"
          :class="showAcquired ? '' : '-rotate-90'"
          aria-hidden="true"
        />
        Besorgt
        <span class="font-normal text-muted-foreground">· {{ acquiredTotal }}</span>
      </button>
      <template v-if="showAcquired">
        <Card class="overflow-hidden">
          <ItemRow
            v-for="item in acquired"
            :key="item.id"
            :item="item"
            :waiting="waiting.has(item.id)"
            @toggle="(value) => tick(item, value)"
            @open="openItem(item.id)"
          >
            <template #end>
              <Button
                variant="ghost"
                size="sm"
                class="shrink-0"
                :aria-label="`${item.name} wieder auf die Liste`"
                @click="relistItem(item)"
              >
                <RotateCcw class="size-4" aria-hidden="true" />
                <span class="max-sm:sr-only">Wieder auf die Liste</span>
              </Button>
            </template>
          </ItemRow>
        </Card>
        <div
          v-if="acquiredTotal > acquired.length && acquiredLimit < ACQUIRED_MAX"
          class="flex justify-center"
        >
          <Button variant="outline" size="sm" :loading="list.isFetching.value" @click="showMore">
            Mehr anzeigen
          </Button>
        </div>
        <p
          v-else-if="acquiredTotal > acquired.length"
          class="text-center text-xs text-muted-foreground"
        >
          Ältere findest du beim Tippen oben.
        </p>
      </template>
    </section>

    <ShopsDialog v-if="shopsOpen" @close="shopsOpen = false" />
    <ShopPicker v-if="pickerOpen" @close="pickerOpen = false" />
    <PlanTripDialog v-if="planShop" :shop="planShop" @close="planShop = null" />
    <OrderDialog
      v-if="orderItems && orderItems.length > 0"
      :items="orderItems"
      @close="orderItems = null"
      @ordered="orderItems = null"
    />
    <OrderDialog
      v-if="orderOpen"
      :items="selectedItems"
      @close="orderOpen = false"
      @ordered="onOrdered"
    />
  </div>
</template>
