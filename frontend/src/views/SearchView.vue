<script setup lang="ts">
import type { EventDto, ShipmentDto, TaskDto } from '@planner/shared'
import { refDebounced } from '@vueuse/core'
import {
  CalendarDays,
  CircleCheck,
  Globe,
  MapPin,
  Package,
  Search,
  ShoppingBasket,
} from 'lucide-vue-next'
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { useEvents, useProcurementItems, useShipments, useShops, useTasks } from '@/api/queries'
import EventDialog from '@/components/event/EventDialog.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import TaskTags from '@/components/task/TaskTags.vue'
import { TAGS_ENABLED } from '@/lib/features'
import { orderPlaces } from '@/lib/places'
import Card from '@/components/ui/Card.vue'
import {
  formatDate,
  formatDeadline,
  formatPlainDay,
  formatTime,
  ITEM_STATE_LABELS,
  SHIPMENT_STATE_LABELS,
} from '@/composables/useFormat'
import { openItem, openShipment } from '@/composables/useProcurementDialogs'

/**
 * Suche über Aufgaben und Termine — Titel, Beschreibung, Ort und Kommentare —,
 * dazu über die Einkaufsliste und die Sendungen.
 *
 * Auf dem Telefon der Zugang über die Lupe in der Kopfzeile; auf breiten Bildschirmen
 * sucht man in der Filterleiste der Liste. Dieselbe Volltextsuche wie dort,
 * nur über beide Bereiche zugleich und samt Erledigtem — wer sucht, weiss
 * oft nicht mehr, ob es noch offen ist.
 */
const text = ref('')
const query = refDebounced(
  computed(() => text.value.trim()),
  250,
)
const active = computed(() => query.value.length >= 2)

const tasks = useTasks(
  () => ({
    query: query.value,
    includeCompleted: true,
    sort: 'updatedAt',
    direction: 'desc',
    limit: 20,
  }),
  active,
)
const events = useEvents(() => ({ query: query.value, limit: 20 }), active)

// Artikel samt Besorgtem: wer sucht, will oft wissen, wo er es zuletzt gekauft
// hat. 20 Besorgte genügen — die Liste ist ohnehin nach Neuestem sortiert.
const items = useProcurementItems(() => ({ query: query.value, acquiredLimit: 20 }), active)

// Sendungen: die offenen (ohne Reiter) und die erledigten (seitenweise, nur
// die erste Seite). Zwei Abfragen, weil der Server Erledigtes getrennt
// blättert.
const openShipments = useShipments(() => ({ query: query.value, limit: 20 }), active)
const doneShipments = useShipments(
  () => ({ tab: 'DONE' as const, query: query.value, limit: 20 }),
  active,
)
const shipments = computed<ShipmentDto[]>(() => [
  ...(openShipments.data.value?.items ?? []),
  ...(doneShipments.data.value?.items ?? []),
])
/**
 * Orte als eigener kleiner Abschnitt (Entwurf Orte, 9): sonst fände man einen
 * Ort ohne offenen Artikel nirgends. Vor Ort führt in den Ladenmodus, online
 * zur Einkaufsliste («Online bestellen»). Gesucht wird in der geladenen
 * Ortsliste, ohne eigene Abfrage.
 */
const shops = useShops()
const places = computed(() =>
  active.value ? orderPlaces(shops.data.value ?? [], [], query.value).slice(0, 10) : [],
)

const shipmentsLoaded = computed(
  () => openShipments.isSuccess.value && doneShipments.isSuccess.value,
)

function shipmentLine(shipment: ShipmentDto): string {
  const parts = [SHIPMENT_STATE_LABELS[shipment.state] ?? shipment.state]
  if (shipment.date) parts.push(formatPlainDay(shipment.date))
  if (shipment.shopName) parts.push(shipment.shopName)
  if (shipment.tracking) parts.push(shipment.tracking)
  return parts.join(' · ')
}

const openTask = ref<TaskDto | null>(null)
const openEvent = ref<EventDto | null>(null)
const input = ref<HTMLInputElement | null>(null)

function when(event: EventDto): string {
  return event.isAllDay
    ? formatDate(event.startsAt)
    : `${formatDate(event.startsAt)}, ${formatTime(event.startsAt)}`
}

onMounted(() => input.value?.focus())
</script>

<template>
  <div class="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:py-10">
    <h1 class="text-2xl font-semibold tracking-tight max-md:sr-only">Suche</h1>

    <label class="relative block">
      <Search
        class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        ref="input"
        v-model="text"
        type="search"
        class="h-11 w-full rounded-md border border-input bg-background pl-9 pr-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        placeholder="Aufgaben, Termine, Artikel und Sendungen durchsuchen …"
        aria-label="Suchbegriff"
      />
    </label>

    <p v-if="!active" class="text-sm text-muted-foreground">
      Mindestens zwei Zeichen. Gesucht wird in Titel, Beschreibung, Ort und Kommentaren — und auf
      der Einkaufsliste und in den Sendungen.
    </p>

    <template v-else>
      <section class="space-y-2">
        <h2 class="text-xs font-medium uppercase tracking-wide text-muted-foreground">Aufgaben</h2>
        <Card v-if="(tasks.data.value?.items ?? []).length">
          <button
            v-for="task in tasks.data.value?.items ?? []"
            :key="task.id"
            type="button"
            class="flex min-h-12 w-full items-center gap-3 border-b px-4 py-2 text-left last:border-b-0 hover:bg-accent/50"
            data-testid="search-task"
            @click="openTask = task"
          >
            <CircleCheck
              class="size-4 shrink-0"
              :class="task.statusCategory === 'DONE' ? 'text-primary' : 'text-muted-foreground'"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1">
              <span
                class="block truncate text-sm"
                :class="task.statusCategory === 'DONE' ? 'text-muted-foreground line-through' : ''"
              >
                {{ task.title }}
              </span>
              <span class="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                <span v-if="task.parent" class="truncate">{{ task.parent.title }}</span>
                <TaskTags v-if="TAGS_ENABLED" :color="task.color" :tag-ids="task.tagIds" />
                <span v-if="task.latestEndAt" class="shrink-0">
                  bis {{ formatDeadline(task.latestEndAt) }}
                </span>
              </span>
            </span>
          </button>
        </Card>
        <p v-else-if="tasks.isSuccess.value" class="text-sm text-muted-foreground">
          Keine Treffer.
        </p>
      </section>

      <section class="space-y-2">
        <h2 class="text-xs font-medium uppercase tracking-wide text-muted-foreground">Termine</h2>
        <Card v-if="(events.data.value?.items ?? []).length">
          <button
            v-for="event in events.data.value?.items ?? []"
            :key="event.id"
            type="button"
            class="flex min-h-12 w-full items-center gap-3 border-b px-4 py-2 text-left last:border-b-0 hover:bg-accent/50"
            data-testid="search-event"
            @click="openEvent = event"
          >
            <CalendarDays class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm">{{ event.title }}</span>
              <span class="block truncate text-xs text-muted-foreground">
                {{ when(event) }}
                <template v-if="event.location"> · {{ event.location }}</template>
              </span>
            </span>
          </button>
        </Card>
        <p v-else-if="events.isSuccess.value" class="text-sm text-muted-foreground">
          Keine Treffer.
        </p>
      </section>

      <section class="space-y-2">
        <h2 class="text-xs font-medium uppercase tracking-wide text-muted-foreground">Besorgen</h2>
        <Card v-if="(items.data.value?.items ?? []).length">
          <button
            v-for="item in items.data.value?.items ?? []"
            :key="item.id"
            type="button"
            class="flex min-h-12 w-full items-center gap-3 border-b px-4 py-2 text-left last:border-b-0 hover:bg-accent/50"
            data-testid="search-item"
            @click="openItem(item.id)"
          >
            <ShoppingBasket
              class="size-4 shrink-0"
              :class="item.state === 'ACQUIRED' ? 'text-primary' : 'text-muted-foreground'"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1">
              <span
                class="block truncate text-sm"
                :class="item.state === 'ACQUIRED' ? 'text-muted-foreground line-through' : ''"
              >
                {{ item.name }}
                <span v-if="item.quantity" class="text-muted-foreground">{{ item.quantity }}</span>
              </span>
              <span class="block truncate text-xs text-muted-foreground">
                {{ ITEM_STATE_LABELS[item.state] ?? item.state }}
                <template v-if="item.shops[0]"> · {{ item.shops[0].shopName }}</template>
                <template v-if="item.neededBy"> · bis {{ formatPlainDay(item.neededBy) }}</template>
              </span>
            </span>
          </button>
        </Card>
        <p v-else-if="items.isSuccess.value" class="text-sm text-muted-foreground">
          Keine Treffer.
        </p>
      </section>

      <section v-if="places.length" class="space-y-2" data-testid="search-places">
        <h2 class="text-xs font-medium uppercase tracking-wide text-muted-foreground">Orte</h2>
        <Card>
          <RouterLink
            v-for="place in places"
            :key="place.id"
            :to="
              place.kind === 'ONLINE'
                ? { name: 'besorgen' }
                : { name: 'besorgen-laden', params: { shopId: place.id } }
            "
            class="flex min-h-12 w-full items-center gap-3 border-b px-4 py-2 text-left last:border-b-0 hover:bg-accent/50"
          >
            <component
              :is="place.kind === 'ONLINE' ? Globe : MapPin"
              class="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm">{{ place.name }}</span>
              <span class="block truncate text-xs text-muted-foreground">
                {{ place.kind === 'ONLINE' ? 'Online bestellen' : 'Ich bin hier' }}
              </span>
            </span>
          </RouterLink>
        </Card>
      </section>

      <section class="space-y-2">
        <h2 class="text-xs font-medium uppercase tracking-wide text-muted-foreground">Sendungen</h2>
        <Card v-if="shipments.length">
          <button
            v-for="shipment in shipments"
            :key="shipment.id"
            type="button"
            class="flex min-h-12 w-full items-center gap-3 border-b px-4 py-2 text-left last:border-b-0 hover:bg-accent/50"
            data-testid="search-shipment"
            @click="openShipment(shipment.id)"
          >
            <Package
              class="size-4 shrink-0"
              :class="shipment.isLate ? 'text-destructive' : 'text-muted-foreground'"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1">
              <span
                class="block truncate text-sm"
                :class="shipment.state === 'DONE' ? 'text-muted-foreground line-through' : ''"
              >
                {{ shipment.title }}
              </span>
              <span class="block truncate text-xs text-muted-foreground">
                {{ shipmentLine(shipment) }}
              </span>
            </span>
          </button>
        </Card>
        <p v-else-if="shipmentsLoaded" class="text-sm text-muted-foreground">Keine Treffer.</p>
      </section>
    </template>

    <TaskDialog :open="Boolean(openTask)" :task="openTask" @close="openTask = null" />
    <EventDialog :open="Boolean(openEvent)" :event="openEvent" @close="openEvent = null" />
  </div>
</template>
