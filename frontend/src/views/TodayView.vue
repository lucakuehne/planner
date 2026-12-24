<script setup lang="ts">
import { localDateOf, type EventDto, type TaskDto } from '@planner/shared'
import { computed, ref, watch } from 'vue'
import { ChevronRight, Inbox, ListChecks, X } from 'lucide-vue-next'
import { RouterLink } from 'vue-router'
import { ApiError } from '@/api/client'
import {
  fetchTask,
  useCompletenessSummary,
  usePendingCount,
  useSetEventStatus,
  useTasks,
  useTasksById,
  useToday,
} from '@/api/queries'
import AgendaEvents from '@/components/calendar/AgendaEvents.vue'
import EventDialog from '@/components/event/EventDialog.vue'
import NewEntryButton from '@/components/layout/NewEntryButton.vue'
import RunningWaits from '@/components/task/RunningWaits.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import TaskRow from '@/components/task/TaskRow.vue'
import LoadBar from '@/components/calendar/LoadBar.vue'
import TodayProcurementCard from '@/components/procurement/TodayProcurementCard.vue'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import { useCompletionNotices } from '@/composables/useCompletionNotices'
import { formatFullDate, formatTime } from '@/composables/useFormat'
import { showNotice } from '@/composables/useNotices'
import { useNow } from '@/composables/useNow'
import { countLabel, hideHint, hintHidden } from '@/lib/completeness'
import { agendaTasks, readySteps, runningWaits } from '@/lib/current-view'

/**
 * Aktuell (bis 12.2026 «Heute»).
 *
 * Die Startansicht in zwei Abschnitten: **Heute** mit Terminen, Fälligem und
 * Überfälligem, **Morgen** mit Terminen und Fälligem. Dazu der Abschnitt
 * „Nachtragen" für vergangene Termine, deren Ausgang noch offen ist —
 * die Gegenleistung dafür, dass „Durchgeführt" von Hand gesetzt wird statt
 * automatisch. Beide Tage kommen aus einer Antwort (`/calendar/today`), die
 * Live-Aktualisierung trifft deshalb beide zugleich.
 *
 * Laufende Wartezeiten zwischen Schritten stehen als ruhige Zeile in «Heute».
 * Ist die Zeit um, wird daraus der Schritt selbst, allein nach der Uhr des
 * Geräts. Eine Wartezeit, die erst nach morgen endet, steht hier nicht.
 */
const today = useToday()
const setEventStatus = useSetEventStatus()
const { announceEventCompleted } = useCompletionNotices()
// Auch auf dem Handy sichtbar, wo die untere Seitenleiste fehlt.
const pendingCount = usePendingCount()

/*
 * Vervollständigen auf dem Handy (Entwurf Orte, 2.3 und 7.5): höchstens eine
 * dezente Zeile zuoberst. Das × blendet sie auf diesem Gerät bis morgen aus,
 * auch wenn inzwischen neue Einträge dazukommen. Am Computer steht die Zahl
 * in der Seitenleiste.
 */
const completeness = useCompletenessSummary()
const incomplete = computed(() => completeness.data.value?.count ?? 0)
function hintStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}
const hintDismissed = ref(hintHidden(hintStorage(), localDateOf(new Date())))
function dismissHint(): void {
  hideHint(hintStorage(), localDateOf(new Date()))
  hintDismissed.value = true
}

const now = useNow()
/*
 * Ein neuer Tag: «Heute», «Morgen» und «überfällig» rechnet der Server. Um
 * Mitternacht kann seine Uhr noch beim alten Tag sein, und nach dem Aufwachen
 * fehlt vielleicht das Netz; deshalb jede Minute, bis sein Tag stimmt.
 */
watch(now, () => {
  const shown = today.data.value?.date
  if (shown && shown !== localDateOf(now.value)) void today.refetch({ cancelRefetch: false })
})
watch(
  () => today.data.value?.date,
  (_, before) => {
    if (before) void tasks.refetch()
  },
)
const waits = computed(() => runningWaits(today.data.value?.stepWaits ?? [], now.value))

// Die Chips tragen nur wenige Felder; für die Aufgabenzeilen wird die volle
// Form gebraucht. Die Zuordnung (heute, überfällig, morgen) liegt in `lib/`.
const tasks = useTasks(() => ({ limit: 200, includeCompleted: false }))
const ready = computed(() =>
  readySteps(today.data.value?.stepWaits ?? [], now.value, localDateOf(now.value)),
)
// Über 200 Aufgaben ist ein bereiter Schritt vielleicht nicht dabei. Seine
// Wartezeile ist dann schon weg, also einzeln nachladen.
const missingReady = useTasksById(() => {
  const loaded = tasks.data.value?.items
  if (!loaded) return []
  const known = new Set(loaded.map((task) => task.id))
  return ready.value.map((chip) => chip.taskId).filter((id) => !known.has(id))
})
const lists = computed(() =>
  agendaTasks(
    {
      dueToday: today.data.value?.dueTasks ?? [],
      overdue: today.data.value?.overdueTasks ?? [],
      ready: ready.value,
      dueTomorrow: today.data.value?.tomorrow.dueTasks ?? [],
      running: waits.value.flatMap((wait) => wait.tasks),
    },
    [...(tasks.data.value?.items ?? []), ...missingReady.value.items],
  ),
)
/** Es kommt noch etwas: «Heute ist nichts fällig.» wäre verfrüht. */
const loadingToday = computed(
  () =>
    (tasks.isPending.value && Boolean(today.data.value?.dueTasks.length || ready.value.length)) ||
    missingReady.value.isPending,
)

/** «Mittwoch, 09. Dezember 2026» — mittags, damit keine Zone den Tag verschiebt. */
const dayLabel = (date: string | undefined): string =>
  date ? formatFullDate(`${date}T12:00:00`) : ''

// Leer nach den Chips des Servers, nicht nach den zugeordneten Aufgaben: die
// volle Aufgabenliste kann noch laden oder eine Aufgabe nicht enthalten.
const tomorrowIsEmpty = computed(
  () =>
    !(today.data.value?.tomorrow.events ?? []).length &&
    !(today.data.value?.tomorrow.dueTasks ?? []).length,
)

const editingTask = ref<TaskDto | null>(null)
const taskDialogOpen = ref(false)
const editingEvent = ref<EventDto | null>(null)
const eventDialogOpen = ref(false)

// Nur noch zum Bearbeiten; Neues entsteht über «+ Neu» (`NewEntryDialog`).
function openTask(task: TaskDto): void {
  editingTask.value = task
  taskDialogOpen.value = true
}
/** Aus einer Wartezeile; über 200 Aufgaben ist sie vielleicht nicht geladen. */
async function openTaskById(id: string): Promise<void> {
  try {
    openTask(tasks.data.value?.items.find((task) => task.id === id) ?? (await fetchTask(id)))
  } catch (caught) {
    showNotice(
      'Aufgabe',
      caught instanceof ApiError ? caught.message : 'Die Aufgabe konnte nicht geöffnet werden.',
    )
  }
}
function openEvent(event: EventDto): void {
  editingEvent.value = event
  eventDialogOpen.value = true
}

async function markEvent(event: EventDto, status: 'COMPLETED' | 'NOT_COMPLETED'): Promise<void> {
  // Der Status davor, nicht danach: «Rückgängig» setzt ihn zurück.
  const previousStatus = event.status
  await setEventStatus.mutateAsync({ id: event.id, status })
  // Ein Lieferfenster «durchgeführt» heisst: die Sendung ist da (Folge 4).
  if (status === 'COMPLETED') announceEventCompleted(event, previousStatus)
}
</script>

<template>
  <div class="mx-auto max-w-3xl px-4 py-6 sm:py-10">
    <header class="mb-6 flex flex-wrap items-start justify-between gap-3">
      <h1 class="text-2xl font-semibold tracking-tight">Aktuell</h1>
      <!-- Ein Knopf für alles Neue; öffnet das Diktat, Formulare unter «Manuell». -->
      <NewEntryButton />
    </header>

    <div
      v-if="incomplete > 0 && !hintDismissed"
      class="-mt-3 mb-4 flex items-center gap-1 text-sm text-muted-foreground md:hidden"
      data-testid="completeness-hint"
    >
      <RouterLink
        :to="{ name: 'vervollstaendigen' }"
        class="flex min-h-11 min-w-0 flex-1 items-center gap-2"
      >
        <ListChecks class="size-4 shrink-0" aria-hidden="true" />
        <span class="truncate">{{ countLabel(incomplete) }}</span>
        <ChevronRight class="size-4 shrink-0" aria-hidden="true" />
      </RouterLink>
      <button
        type="button"
        class="flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-accent"
        aria-label="Bis morgen ausblenden"
        title="Bis morgen ausblenden"
        @click="dismissHint"
      >
        <X class="size-4" aria-hidden="true" />
      </button>
    </div>

    <RouterLink
      v-if="(pendingCount.data.value?.open ?? 0) > 0"
      :to="{ name: 'bestaetigen' }"
      class="mb-6 flex items-center gap-2 rounded-lg border bg-accent/40 px-4 py-3 text-sm hover:bg-accent/70"
      data-testid="pending-hint"
    >
      <Inbox class="size-4 shrink-0" aria-hidden="true" />
      {{
        pendingCount.data.value?.open === 1
          ? 'Ein Termin-Vorschlag wartet auf dich.'
          : `${pendingCount.data.value?.open} Termin-Vorschläge warten auf dich.`
      }}
    </RouterLink>

    <p v-if="today.isPending.value" class="text-sm text-muted-foreground">Wird geladen …</p>

    <template v-else-if="today.data.value">
      <!-- Nachtragen: vergangene Termine ohne gesetzten Ausgang -->
      <Card
        v-if="today.data.value.needsFollowUp.length"
        class="mb-6 border-warning/50 bg-warning/5"
      >
        <div class="border-b border-warning/30 px-4 py-2.5">
          <h2 class="text-sm font-medium">Nachtragen</h2>
          <p class="text-xs text-muted-foreground">Diese Termine sind vorbei. Hat es geklappt?</p>
        </div>
        <div
          v-for="event in today.data.value.needsFollowUp"
          :key="event.id"
          class="flex flex-wrap items-center gap-2 border-b px-4 py-2.5 last:border-b-0"
        >
          <span class="min-w-0 flex-1 truncate text-sm">
            <span v-if="event.seriesId" title="Wiederholt sich" aria-label="Wiederholt sich"
              >↻</span
            >
            {{ event.title }}
          </span>
          <span class="text-xs text-muted-foreground">{{ formatTime(event.startsAt) }}</span>
          <Button size="sm" variant="outline" @click="markEvent(event, 'COMPLETED')">
            Durchgeführt
          </Button>
          <Button size="sm" variant="ghost" @click="markEvent(event, 'NOT_COMPLETED')">
            Nicht durchgeführt
          </Button>
        </div>
      </Card>

      <!-- ── Heute ─────────────────────────────────────────────────────── -->
      <section class="mb-10" aria-labelledby="aktuell-heute" data-testid="aktuell-heute">
        <div class="mb-3">
          <h2 id="aktuell-heute" class="text-lg font-semibold">Heute</h2>
          <p class="text-sm text-muted-foreground">{{ dayLabel(today.data.value.date) }}</p>
        </div>

        <section class="mb-6">
          <div class="mb-2 flex flex-wrap items-end justify-between gap-2">
            <h3 class="text-sm font-medium">Termine</h3>
            <LoadBar
              class="w-40"
              :occupied-minutes="today.data.value.capacity.occupiedMinutes"
              :capacity-minutes="today.data.value.capacity.capacityMinutes"
              :is-overloaded="today.data.value.capacity.isOverloaded"
            />
          </div>
          <AgendaEvents
            :events="today.data.value.events"
            empty-text="Keine Termine heute."
            @open="openEvent"
          />
        </section>

        <!-- Besorgen: Läden mit Einkauf oder Paketen, dazu Hinweise. Leer → nichts. -->
        <TodayProcurementCard :procurement="today.data.value.procurement" />

        <!-- Überfällig: nur farblich markiert, nicht umsortiert oder umdatiert -->
        <section v-if="lists.overdue.length" class="mb-6">
          <h3 class="mb-2 text-sm font-medium text-destructive">Überfällig</h3>
          <Card>
            <TaskRow v-for="task in lists.overdue" :key="task.id" :task="task" @edit="openTask" />
          </Card>
        </section>

        <!-- Läuft von selbst (Waschmaschine, Trocknen): ruhig, nichts zu tun. -->
        <section v-if="waits.length" class="mb-6" aria-label="Laufende Wartezeiten">
          <RunningWaits :waits="waits" :now="now" @open="openTaskById" />
        </section>

        <section v-if="lists.dueToday.length || lists.ready.length || !waits.length">
          <h3 class="mb-2 text-sm font-medium">
            {{ lists.ready.length ? 'Heute fällig und bereit' : 'Heute fällig' }}
          </h3>
          <Card>
            <p
              v-if="!lists.dueToday.length && !lists.ready.length"
              class="px-4 py-6 text-center text-sm text-muted-foreground"
            >
              {{ loadingToday ? 'Wird geladen …' : 'Heute ist nichts fällig.' }}
            </p>
            <TaskRow
              v-for="task in [...lists.dueToday, ...lists.ready]"
              :key="task.id"
              :task="task"
              @edit="openTask"
            />
          </Card>
        </section>
      </section>

      <!-- ── Morgen ────────────────────────────────────────────────────── -->
      <section aria-labelledby="aktuell-morgen" data-testid="aktuell-morgen">
        <div class="mb-3">
          <h2 id="aktuell-morgen" class="text-lg font-semibold">Morgen</h2>
          <p class="text-sm text-muted-foreground">
            {{ dayLabel(today.data.value.tomorrow.date) }}
          </p>
        </div>

        <!-- Ganz leer: ein Satz statt zwei leerer Karten. -->
        <Card v-if="tomorrowIsEmpty">
          <p class="px-4 py-6 text-center text-sm text-muted-foreground">
            Morgen ist nichts geplant.
          </p>
        </Card>

        <template v-else>
          <section class="mb-6">
            <div class="mb-2 flex flex-wrap items-end justify-between gap-2">
              <h3 class="text-sm font-medium">Termine</h3>
              <LoadBar
                class="w-40"
                :occupied-minutes="today.data.value.tomorrow.capacity.occupiedMinutes"
                :capacity-minutes="today.data.value.tomorrow.capacity.capacityMinutes"
                :is-overloaded="today.data.value.tomorrow.capacity.isOverloaded"
              />
            </div>
            <AgendaEvents
              :events="today.data.value.tomorrow.events"
              empty-text="Keine Termine morgen."
              @open="openEvent"
            />
          </section>

          <section>
            <h3 class="mb-2 text-sm font-medium">Morgen fällig</h3>
            <Card>
              <p
                v-if="tasks.isPending.value && today.data.value.tomorrow.dueTasks.length"
                class="px-4 py-6 text-center text-sm text-muted-foreground"
              >
                Wird geladen …
              </p>
              <p
                v-else-if="!lists.dueTomorrow.length"
                class="px-4 py-6 text-center text-sm text-muted-foreground"
              >
                Morgen ist nichts fällig.
              </p>
              <TaskRow
                v-for="task in lists.dueTomorrow"
                :key="task.id"
                :task="task"
                @edit="openTask"
              />
            </Card>
          </section>
        </template>
      </section>
    </template>

    <p v-else-if="today.isError.value" class="text-sm text-destructive">
      Die Übersicht konnte nicht geladen werden.
    </p>

    <TaskDialog
      :open="taskDialogOpen"
      :task="editingTask"
      @close="taskDialogOpen = false"
      @saved="taskDialogOpen = false"
    />
    <EventDialog
      :open="eventDialogOpen"
      :event="editingEvent"
      @close="eventDialogOpen = false"
      @saved="eventDialogOpen = false"
    />
  </div>
</template>
