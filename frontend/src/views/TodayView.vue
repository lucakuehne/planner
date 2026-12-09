<script setup lang="ts">
import { NEUTRAL_COLOR, type EventDto, type TaskDto } from '@planner/shared'
import { computed, ref } from 'vue'
import { Inbox } from 'lucide-vue-next'
import { RouterLink } from 'vue-router'
import { usePendingCount, useSetEventStatus, useTasks, useToday } from '@/api/queries'
import EventDialog from '@/components/event/EventDialog.vue'
import NewEntryButton from '@/components/layout/NewEntryButton.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import TaskRow from '@/components/task/TaskRow.vue'
import LoadBar from '@/components/calendar/LoadBar.vue'
import TodayProcurementCard from '@/components/procurement/TodayProcurementCard.vue'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import { useCompletionNotices } from '@/composables/useCompletionNotices'
import { formatDuration, formatFullDate, formatTime } from '@/composables/useFormat'

/**
 * Heute.
 *
 * Die Startansicht: Termine des Tages, was heute fällig ist, was überfällig
 * ist — und der Abschnitt „Nachtragen" für vergangene Termine, deren Ausgang
 * noch offen ist. Letzterer ist die Gegenleistung dafür, dass „Durchgeführt"
 * von Hand gesetzt wird statt automatisch.
 */
const today = useToday()
const setEventStatus = useSetEventStatus()
const { announceEventCompleted } = useCompletionNotices()
// Auch auf dem Handy sichtbar, wo die untere Seitenleiste fehlt.
const pendingCount = usePendingCount()

// Die Chips der Heute-Ansicht tragen nur wenige Felder; für die Aufgabenzeilen
// wird die volle Form gebraucht.
const dueTaskIds = computed(() => [
  ...(today.data.value?.dueTasks ?? []).map((chip) => chip.taskId),
  ...(today.data.value?.overdueTasks ?? []).map((chip) => chip.taskId),
])
const tasks = useTasks(() => ({ limit: 200, includeCompleted: false }))

const relevantTasks = computed(() => {
  const ids = new Set(dueTaskIds.value)
  return (tasks.data.value?.items ?? []).filter((task) => ids.has(task.id))
})
const dueToday = computed(() => relevantTasks.value.filter((task) => !task.isOverdue))
const overdue = computed(() => relevantTasks.value.filter((task) => task.isOverdue))

/**
 * „— verplant" wäre keine Aussage, sondern ein Formatierungsrest:
 * `formatDuration` liefert bei null einen Gedankenstrich, und der ergibt mit
 * dem angehängten Wort keinen Satz.
 */
const plannedLabel = computed(() => {
  const minutes = today.data.value?.capacity.occupiedMinutes ?? 0
  return minutes > 0 ? `${formatDuration(minutes)} verplant` : 'nichts verplant'
})

const editingTask = ref<TaskDto | null>(null)
const taskDialogOpen = ref(false)
const editingEvent = ref<EventDto | null>(null)
const eventDialogOpen = ref(false)

// Nur noch zum Bearbeiten; Neues entsteht über «+ Neu» (`NewEntryDialog`).
function openTask(task: TaskDto): void {
  editingTask.value = task
  taskDialogOpen.value = true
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
      <div>
        <h1 class="text-2xl font-semibold tracking-tight">Heute</h1>
        <p class="text-sm text-muted-foreground">
          {{ today.data.value ? formatFullDate(`${today.data.value.date}T12:00:00`) : '' }}
        </p>
      </div>
      <!-- Ein Knopf für alles Neue; vorgewählt ist die zuletzt gespeicherte Art. -->
      <NewEntryButton kind="zuletzt" />
    </header>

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

    <template v-else>
      <!-- Nachtragen: vergangene Termine ohne gesetzten Ausgang -->
      <Card
        v-if="(today.data.value?.needsFollowUp ?? []).length"
        class="mb-6 border-warning/50 bg-warning/5"
      >
        <div class="border-b border-warning/30 px-4 py-2.5">
          <h2 class="text-sm font-medium">Nachtragen</h2>
          <p class="text-xs text-muted-foreground">Diese Termine sind vorbei. Hat es geklappt?</p>
        </div>
        <div
          v-for="event in today.data.value?.needsFollowUp ?? []"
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

      <!-- Termine -->
      <section class="mb-6">
        <div class="mb-2 flex flex-wrap items-end justify-between gap-2">
          <h2 class="text-sm font-medium">Termine</h2>
          <LoadBar
            v-if="today.data.value"
            class="w-40"
            :occupied-minutes="today.data.value.capacity.occupiedMinutes"
            :capacity-minutes="today.data.value.capacity.capacityMinutes"
            :is-overloaded="today.data.value.capacity.isOverloaded"
          />
          <span v-else class="text-xs text-muted-foreground">{{ plannedLabel }}</span>
        </div>
        <Card>
          <p
            v-if="!(today.data.value?.events ?? []).length"
            class="px-4 py-6 text-center text-sm text-muted-foreground"
          >
            Keine Termine heute.
          </p>
          <button
            v-for="event in today.data.value?.events ?? []"
            :key="event.id"
            class="flex w-full items-start gap-3 border-b px-4 py-2.5 text-left last:border-b-0 hover:bg-accent/40"
            :class="event.status === 'NOT_COMPLETED' ? 'opacity-50' : ''"
            @click="openEvent(event)"
          >
            <span class="mt-0.5 w-14 shrink-0 text-xs tabular-nums text-muted-foreground">
              {{ event.isAllDay ? 'ganztags' : formatTime(event.startsAt) }}
            </span>
            <span
              class="mt-1 h-4 w-1 shrink-0 rounded-full"
              :style="{ backgroundColor: event.color ?? NEUTRAL_COLOR }"
              :class="event.status === 'PROVISIONAL' ? 'opacity-50' : ''"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1">
              <span
                class="block truncate text-sm"
                :class="event.status === 'NOT_COMPLETED' ? 'line-through' : ''"
              >
                {{ event.title }}
              </span>
              <span
                v-if="event.location || event.status === 'PROVISIONAL'"
                class="block truncate text-xs text-muted-foreground"
              >
                <template v-if="event.status === 'PROVISIONAL'">provisorisch</template>
                <template v-if="event.status === 'PROVISIONAL' && event.location"> · </template>
                {{ event.location }}
              </span>
            </span>
          </button>
        </Card>
      </section>

      <!-- Besorgen: Läden mit Einkauf oder Paketen, dazu Hinweise. Leer → nichts. -->
      <TodayProcurementCard
        v-if="today.data.value?.procurement"
        :procurement="today.data.value.procurement"
      />

      <!-- Überfällig: nur farblich markiert, nicht umsortiert oder umdatiert -->
      <section v-if="overdue.length" class="mb-6">
        <h2 class="mb-2 text-sm font-medium text-destructive">Überfällig</h2>
        <Card>
          <TaskRow v-for="task in overdue" :key="task.id" :task="task" @edit="openTask" />
        </Card>
      </section>

      <section>
        <h2 class="mb-2 text-sm font-medium">Heute fällig</h2>
        <Card>
          <p v-if="!dueToday.length" class="px-4 py-6 text-center text-sm text-muted-foreground">
            Heute ist nichts fällig.
          </p>
          <TaskRow v-for="task in dueToday" :key="task.id" :task="task" @edit="openTask" />
        </Card>
      </section>
    </template>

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
