<script setup lang="ts">
import { localDateOf, nextLocalDate, type EventDto, type PlainDate } from '@planner/shared'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useCalendarWindows } from '@/api/queries'
import EventDialog from '@/components/event/EventDialog.vue'
import NewEntryButton from '@/components/layout/NewEntryButton.vue'
import ViewSwitch from '@/components/layout/ViewSwitch.vue'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import { formatFullDate, formatTime } from '@/composables/useFormat'
import {
  EVENT_LIST_PAGE_DAYS,
  endsAtMidnight,
  eventListWindows,
  groupEventsByDay,
  type EventListEntry,
} from '@/lib/event-list'
import { TAGS_ENABLED } from '@/lib/features'
import { AREA_LABELS } from '@/router/routes'

/**
 * Die Terminliste (`docs/spec-terminliste.md`) — Termine nach Tagen, ab heute.
 *
 * Auf dem Handy die Vorgabe des Terminbereichs: ein Tagesraster zeigt dort
 * einen Tag, die Liste die nächsten Wochen. Die Termine kommen aus denselben
 * Kalenderfenstern wie im Kalender — Serien sind auf dem Server expandiert,
 * und die Live-Aktualisierung trifft beide Ansichten zugleich.
 *
 * Bewusst nicht in der Adresse: wie weit man nachgeladen hat. Ein geteilter
 * Link soll beim Empfänger «ab heute» zeigen, nicht die Ausschnitte von
 * jemand anderem.
 */

// Heute in der Zone der Anwendung, nicht in der des Geräts. Als `ref`: eine
// PWA bleibt über Nacht auf dieser Seite stehen; am Morgen muss «Heute»
// weiterwandern, sonst hiesse der gestrige Tag noch «Heute».
const today = ref(localDateOf(new Date()) as PlainDate)
const tomorrow = computed(() => nextLocalDate(today.value))

function refreshToday(): void {
  const now = localDateOf(new Date()) as PlainDate
  if (now !== today.value) today.value = now
}
function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') refreshToday()
}
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  timer = setInterval(refreshToday, 60_000)
  document.addEventListener('visibilitychange', onVisibilityChange)
})
onUnmounted(() => {
  clearInterval(timer)
  document.removeEventListener('visibilitychange', onVisibilityChange)
})

/** Abschnitte zu je vier Wochen: zurück (Vergangenes) und vorwärts. */
const pagesBefore = ref(0)
const pagesAfter = ref(2)

// Der Tagfilter der Seitenleiste — nur solange Tags sichtbar sind; sonst
// entfernt ihn schon der Router (`lib/features.ts`).
const route = useRoute()
const tagId = computed(() => (TAGS_ENABLED ? ((route.query.tag as string) ?? '') : ''))

const windows = computed(() => eventListWindows(today.value, pagesBefore.value, pagesAfter.value))
const calendar = useCalendarWindows(windows, () => (tagId.value ? [tagId.value] : undefined))

const loadedWindows = computed(() =>
  calendar.value.windows.filter((loaded) => loaded !== undefined),
)
const range = computed(() => ({
  from: windows.value[0]!.from,
  to: windows.value[windows.value.length - 1]!.to,
}))

const days = computed(() =>
  groupEventsByDay(
    loadedWindows.value.flatMap((loaded) => loaded!.events),
    range.value.from,
    range.value.to,
  ),
)
const pastDays = computed(() => days.value.filter((day) => day.date < today.value))
const upcomingDays = computed(() => days.value.filter((day) => day.date >= today.value))

const isInitialLoad = computed(() => calendar.value.isPending && loadedWindows.value.length === 0)

// Leerhinweise nur, wenn die Antwort vollständig und fehlerfrei ist — sonst
// stünde unter «liessen sich nicht laden» zugleich «kein Termin».
const showsEmptyHints = computed(() => !calendar.value.isPending && !calendar.value.isError)

function dayHeading(date: PlainDate): string {
  const full = formatFullDate(`${date}T12:00:00`)
  if (date === today.value) return `Heute · ${full}`
  if (date === tomorrow.value) return `Morgen · ${full}`
  return full
}

/** «24:00» statt «00:00», wenn ein Termin um Mitternacht endet. */
function endTime(event: EventDto): string {
  return endsAtMidnight(event) ? '24:00' : formatTime(event.endsAt)
}

/** Die Zeitspalte: was man auf einen Blick wissen will. */
function timeLabel(entry: EventListEntry): string {
  const { event, part } = entry
  if (event.isAllDay || part === 'mitte') return 'ganztags'
  if (part === 'beginn') return `ab ${formatTime(event.startsAt)}`
  if (part === 'ende') return `bis ${endTime(event)}`
  return formatTime(event.startsAt)
}

/** Unter der Startzeit das Ende — nur bei Terminen innerhalb eines Tages. */
function endLabel(entry: EventListEntry): string {
  return !entry.event.isAllDay && entry.part === 'ganz' ? `bis ${endTime(entry.event)}` : ''
}

function details(entry: EventListEntry): string {
  const parts: string[] = []
  if (entry.event.status === 'PROVISIONAL') parts.push('provisorisch')
  if (entry.dayCount > 1) parts.push(`Tag ${entry.dayIndex} von ${entry.dayCount}`)
  if (entry.event.location) parts.push(entry.event.location)
  return parts.join(' · ')
}

const weeksAhead = computed(() => (pagesAfter.value * EVENT_LIST_PAGE_DAYS) / 7)
const weeksBack = computed(() => (pagesBefore.value * EVENT_LIST_PAGE_DAYS) / 7)

// ── Dialog ───────────────────────────────────────────────────────────────────

const editingEvent = ref<EventDto | null>(null)
const dialogOpen = ref(false)

function openEvent(event: EventDto): void {
  editingEvent.value = event
  dialogOpen.value = true
}
</script>

<template>
  <div class="mx-auto max-w-3xl px-4 py-6 sm:py-10">
    <header class="mb-5 flex flex-wrap items-start justify-between gap-3">
      <h1 class="text-2xl font-semibold tracking-tight">{{ AREA_LABELS.termine }}</h1>
      <div class="flex items-center gap-2">
        <ViewSwitch art="termine" />
        <!-- «+ Neu» öffnet das Diktat, der runde Knopf auf dem Handy auch; der
             Tag-Filter geht an einen Termin unter «Manuell». -->
        <NewEntryButton :context="{ tagId: tagId || null }" />
      </div>
    </header>

    <div class="mb-3">
      <Button
        variant="ghost"
        size="sm"
        :disabled="calendar.isFetching"
        data-testid="event-list-earlier"
        @click="pagesBefore += 1"
      >
        {{ pagesBefore === 0 ? 'Vergangene Termine zeigen' : 'Noch frühere Termine' }}
      </Button>
    </div>

    <Alert v-if="calendar.isError" variant="destructive" class="mb-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span>Die Termine liessen sich nicht laden.</span>
        <Button
          variant="outline"
          size="sm"
          :disabled="calendar.isFetching"
          data-testid="event-list-retry"
          @click="calendar.refetch()"
        >
          Erneut versuchen
        </Button>
      </div>
    </Alert>

    <p v-if="isInitialLoad" class="text-sm text-muted-foreground">Wird geladen …</p>

    <template v-else>
      <!-- Zwei Gruppen: Vergangenes (nur nach «Vergangene Termine zeigen») und
           ab heute. Jede hat ihren eigenen Leerhinweis. -->
      <template v-for="(group, groupIndex) in [pastDays, upcomingDays]" :key="groupIndex">
        <p
          v-if="groupIndex === 0 && pagesBefore > 0 && showsEmptyHints && !group.length"
          class="mb-4 rounded-lg border px-4 py-4 text-center text-sm text-muted-foreground"
        >
          In den letzten {{ weeksBack }} Wochen gab es keinen Termin.
        </p>
        <h2
          v-if="groupIndex === 1 && pagesBefore > 0"
          class="mb-3 border-t pt-3 px-1 text-xs font-medium uppercase tracking-wide text-muted-foreground"
        >
          Ab heute
        </h2>
        <p
          v-if="groupIndex === 1 && showsEmptyHints && !group.length"
          class="rounded-lg border px-4 py-8 text-center text-sm text-muted-foreground"
        >
          In den nächsten {{ weeksAhead }} Wochen steht kein Termin an.
        </p>

        <section
          v-for="day in group"
          :key="day.date"
          class="mb-4"
          :aria-labelledby="`event-list-day-${day.date}`"
          data-testid="event-list-day"
        >
          <h2
            :id="`event-list-day-${day.date}`"
            class="mb-1.5 px-1 text-sm font-medium"
            :class="day.date < today ? 'text-muted-foreground' : ''"
          >
            {{ dayHeading(day.date) }}
          </h2>
          <Card>
            <button
              v-for="entry in day.entries"
              :key="entry.key"
              type="button"
              class="flex w-full items-start gap-3 border-b px-4 py-2.5 text-left last:border-b-0 hover:bg-accent/40"
              :class="entry.event.status === 'NOT_COMPLETED' ? 'opacity-50' : ''"
              @click="openEvent(entry.event)"
            >
              <span class="w-16 shrink-0 text-xs tabular-nums text-muted-foreground">
                <span class="block pt-0.5">{{ timeLabel(entry) }}</span>
                <span v-if="endLabel(entry)" class="block">{{ endLabel(entry) }}</span>
              </span>
              <span class="min-w-0 flex-1">
                <span
                  class="block truncate text-sm"
                  :class="entry.event.status === 'NOT_COMPLETED' ? 'line-through' : ''"
                >
                  <template v-if="entry.event.seriesId">
                    <span title="Wiederholt sich" aria-hidden="true">↻ </span>
                    <span class="sr-only">Serie: </span>
                  </template>
                  {{ entry.event.title }}
                </span>
                <span v-if="details(entry)" class="block truncate text-xs text-muted-foreground">
                  {{ details(entry) }}
                </span>
              </span>
            </button>
          </Card>
        </section>
      </template>

      <div class="mt-2 flex justify-center">
        <Button
          variant="outline"
          size="sm"
          :disabled="calendar.isFetching"
          data-testid="event-list-more"
          @click="pagesAfter += 1"
        >
          Weitere 4 Wochen laden
        </Button>
      </div>
    </template>

    <EventDialog
      :open="dialogOpen"
      :event="editingEvent"
      @close="dialogOpen = false"
      @saved="dialogOpen = false"
    />
  </div>
</template>
