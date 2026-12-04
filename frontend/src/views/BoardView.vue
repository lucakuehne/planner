<script setup lang="ts">
import type { TaskDto } from '@planner/shared'
import { computed, ref } from 'vue'
import { ApiError } from '@/api/client'
import {
  useCompleteTask,
  useCurrentWorkspace,
  useStatusSet,
  useTasks,
  useUpdateTask,
} from '@/api/queries'
import TaskCard from '@/components/task/TaskCard.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import TaskFilterBar from '@/components/task/TaskFilterBar.vue'
import TaskViewHeader from '@/components/task/TaskViewHeader.vue'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import {
  canMoveCards,
  columnKeyOf,
  statusColumns,
  type BoardColumn,
} from '@/composables/useBoardColumns'
import { useCardDrag } from '@/composables/useCardDrag'
import { completionFactsOf, useCompletionNotices } from '@/composables/useCompletionNotices'
import { useTaskFilter } from '@/composables/useTaskFilter'

/**
 * Das Board — Aufgaben nach Status in Spalten.
 *
 * Die Spalten sind die Status des einen Status-Sets des Mandanten, mit den
 * Namen und Farben, die der Benutzer selbst vergeben hat. Ein Tag-Filter
 * schränkt nur die Karten ein, nie die Spalten.
 *
 * Erledigtes wird hier immer geladen, anders als in der Liste. Sonst blieben
 * die erledigten Spalten grundsätzlich leer — und schlimmer: eine Karte, die
 * man erfolgreich nach „Erledigt" zieht, fiele beim nächsten Abgleich aus der
 * Abfrage und verschwände kommentarlos vom Schirm.
 */
const state = useTaskFilter()
const boardFilter = computed(() => ({ ...state.filter.value, includeCompleted: true }))
const tasks = useTasks(boardFilter)

const updateTask = useUpdateTask()
const completeTask = useCompleteTask()
const statusSet = useStatusSet()
const workspace = useCurrentWorkspace()
const { announceCompletion } = useCompletionNotices()

const columns = computed<BoardColumn[]>(() =>
  statusSet.data.value ? statusColumns(statusSet.data.value) : [],
)
const movable = computed(() => canMoveCards(workspace.data.value?.role))

/**
 * Wohin eine Karte gehört, solange der Server die Verschiebung noch nicht
 * bestätigt hat. Ohne das spränge die Karte nach dem Loslassen kurz zurück.
 */
const moved = ref(new Map<string, string>())

function keyOf(task: TaskDto): string {
  return moved.value.get(task.id) ?? columnKeyOf(task)
}

const tasksByColumn = computed(() => {
  const buckets = new Map<string, TaskDto[]>(columns.value.map((column) => [column.key, []]))
  for (const task of tasks.data.value?.items ?? []) buckets.get(keyOf(task))?.push(task)
  return buckets
})

// ── Verschieben ─────────────────────────────────────────────────────────────

const error = ref('')
const question = ref<{ task: TaskDto; column: BoardColumn; message: string } | null>(null)
const subtaskHint = ref<{ task: TaskDto; count: number } | null>(null)

/** Ein Ziel ist jede andere Spalte — sofern man überhaupt schreiben darf. */
function canDrop(task: TaskDto, columnKey: string): boolean {
  if (!movable.value) return false
  return columnKey !== keyOf(task) && columns.value.some((entry) => entry.key === columnKey)
}

async function move(task: TaskDto, column: BoardColumn, override = false): Promise<void> {
  error.value = ''
  moved.value = new Map(moved.value).set(task.id, column.key)
  // In eine DONE-Spalte gezogen wirkt wie Abhaken: die Pakete am Gang gelten
  // als erledigt. Gemeldet wird mit dem Stand davor — nur, wenn die Karte
  // nicht schon erledigt war (von «Erledigt» nach «Archiviert» ist kein
  // neuer Abschluss).
  const completes = column.category === 'DONE' && task.statusCategory !== 'DONE'
  const before = completionFactsOf(task)
  try {
    await updateTask.mutateAsync({
      id: task.id,
      body: { statusId: column.key, ...(override ? { overrideDependencyLock: true } : {}) },
    })
    question.value = null
    // Der Statuswechsel per PATCH fragt nicht nach Unteraufgaben — das tut nur
    // das Abhaken. Stillschweigen wäre hier die schlechtere Antwort.
    subtaskHint.value =
      column.category === 'DONE' && task.openSubtaskCount > 0
        ? { task, count: task.openSubtaskCount }
        : null
    if (completes) announceCompletion(before)
  } catch (caught) {
    // Ein 409 aus einem Zug ist immer die Abhängigkeitssperre: die Rückfrage
    // nach offenen Unteraufgaben entsteht ausschliesslich beim Abhaken.
    if (caught instanceof ApiError && caught.status === 409) {
      question.value = { task, column, message: caught.message }
    } else {
      error.value =
        caught instanceof ApiError ? caught.message : 'Das Verschieben hat nicht geklappt.'
    }
  } finally {
    // Zurück auf den Serverstand — auch im Fehlerfall, damit die Karte nicht
    // an einer Stelle liegen bleibt, an der sie gar nicht ist.
    const next = new Map(moved.value)
    next.delete(task.id)
    moved.value = next
  }
}

async function completeSubtasks(): Promise<void> {
  const hint = subtaskHint.value
  if (!hint) return
  try {
    await completeTask.mutateAsync({ id: hint.task.id, completeSubtasks: true })
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  }
  subtaskHint.value = null
}

// ── Ziehen ──────────────────────────────────────────────────────────────────

const board = ref<HTMLElement | null>(null)

const drag = useCardDrag<TaskDto>({
  isValidTarget: canDrop,
  scrollContainer: () => board.value,
  onDrop: async (task, columnKey) => {
    const column = columns.value.find((entry) => entry.key === columnKey)
    if (column) await move(task, column)
  },
})

const visibleColumns = computed(() =>
  columns.value.filter((column) => {
    // „Abgebrochen" braucht man selten — sie steht nur da, wenn etwas darin
    // liegt oder man gerade etwas darauf zuziehen könnte. Alle anderen bleiben
    // sichtbar, auch leer: eine Spalte, die verschwindet, sobald sie leer ist,
    // kann man nicht mehr befüllen.
    if (column.category !== 'CANCELLED') return true
    return (tasksByColumn.value.get(column.key)?.length ?? 0) > 0 || drag.item.value !== null
  }),
)

/**
 * Eine Spalte, die diese Karte nicht aufnehmen kann, wird gleich beim
 * Aufnehmen gedämpft — nicht erst beim Loslassen mit einer Fehlermeldung.
 */
function columnState(column: BoardColumn): 'ziel' | 'unmoeglich' | 'ruhig' {
  const dragged = drag.item.value
  if (!dragged) return 'ruhig'
  if (drag.overKey.value === column.key) return 'ziel'
  return canDrop(dragged, column.key) || column.key === keyOf(dragged) ? 'ruhig' : 'unmoeglich'
}

/** 200 ist die harte Decke der API; ein stilles Abschneiden sieht aus wie leer. */
const truncated = computed(() => {
  const total = tasks.data.value?.total ?? 0
  const shown = tasks.data.value?.items.length ?? 0
  return total > shown ? `${shown} von ${total} geladen` : ''
})

// ── Dialog ──────────────────────────────────────────────────────────────────

const editingTask = ref<TaskDto | null>(null)
const dialogOpen = ref(false)

function openTask(task: TaskDto | null): void {
  editingTask.value = task
  dialogOpen.value = true
}

/** Die möglichen Ziele einer Karte — der Weg ohne Maus und auf dem Telefon. */
function targetsFor(task: TaskDto): BoardColumn[] {
  return columns.value.filter((column) => canDrop(task, column.key))
}

async function moveTo(task: TaskDto, columnKey: string): Promise<void> {
  const column = columns.value.find((entry) => entry.key === columnKey)
  if (column) await move(task, column)
}
</script>

<template>
  <div class="px-4 py-6 sm:py-8">
    <TaskViewHeader :state="state" @create="openTask(null)" />

    <TaskFilterBar :state="state" :count="`${tasks.data.value?.total ?? 0} Aufgaben`" />

    <!-- Was das Board systematisch weglässt, gehört dauerhaft dazu — nicht
         erst in den Leerzustand. -->
    <p class="mb-3 space-x-1 text-xs text-muted-foreground">
      <span>Unteraufgaben erscheinen nicht als eigene Karten.</span>
      <span v-if="truncated">{{ truncated }}.</span>
    </p>

    <Alert v-if="error" variant="destructive" class="mb-3">{{ error }}</Alert>

    <!-- Statussperre: dieselbe Rückfrage wie beim Abhaken in der Liste. -->
    <Alert v-if="question" variant="warning" class="mb-3">
      <p>{{ question.message }}</p>
      <div class="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" @click="move(question.task, question.column, true)">
          Trotzdem verschieben
        </Button>
        <Button size="sm" variant="ghost" @click="question = null">Abbrechen</Button>
      </div>
    </Alert>

    <Alert v-if="subtaskHint" variant="warning" class="mb-3">
      <p>
        „{{ subtaskHint.task.title }}" ist erledigt, {{ subtaskHint.count }} Unteraufgaben sind es
        nicht.
      </p>
      <div class="mt-2 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          :loading="completeTask.isPending.value"
          @click="completeSubtasks"
        >
          Alle abschliessen
        </Button>
        <Button size="sm" variant="ghost" @click="subtaskHint = null">So lassen</Button>
      </div>
    </Alert>

    <p
      v-if="tasks.isPending.value || statusSet.isPending.value"
      class="text-sm text-muted-foreground"
    >
      Wird geladen …
    </p>

    <!-- Waagerechtes Band ab md, darunter ein senkrechter Stapel: fünf Spalten
         nebeneinander auf 375 px sind keine Bedienung, sondern eine Mutprobe.
         Kein `h-dvh`: die Bereichsnavigation steht mobil im Fluss unter dem
         Inhalt und rutschte damit aus dem Bild. -->
    <div
      v-else
      ref="board"
      class="-mx-4 flex flex-col gap-3 px-4 pb-2 md:max-h-[calc(100dvh-17rem)] md:flex-row md:overflow-x-auto"
    >
      <section
        v-for="column in visibleColumns"
        :key="column.key"
        :data-column="column.key"
        class="flex flex-col rounded-lg border bg-muted/30 transition-all md:w-64 md:shrink-0"
        :class="{
          'bg-accent/50 ring-2 ring-ring': columnState(column) === 'ziel',
          'opacity-50': columnState(column) === 'unmoeglich',
        }"
      >
        <h2
          class="flex items-center gap-2 rounded-t-lg border-b bg-card px-3 py-2 text-sm font-medium"
        >
          <span
            class="size-2.5 shrink-0 rounded-full"
            :style="{ backgroundColor: column.color }"
            aria-hidden="true"
          />
          <span class="truncate">{{ column.label }}</span>
          <span class="ml-auto text-xs tabular-nums text-muted-foreground">
            {{ tasksByColumn.get(column.key)?.length ?? 0 }}
          </span>
        </h2>

        <div class="flex-1 space-y-2 overflow-y-auto p-2">
          <TaskCard
            v-for="task in tasksByColumn.get(column.key) ?? []"
            :key="task.id"
            :task="task"
            :dragging="drag.item.value?.id === task.id"
            :movable="movable"
            :targets="targetsFor(task)"
            @open="openTask(task)"
            @move="moveTo(task, $event)"
            @grab="drag.start($event, task)"
          />

          <p
            v-if="!(tasksByColumn.get(column.key) ?? []).length"
            class="px-1 py-6 text-center text-xs text-muted-foreground"
          >
            —
          </p>
        </div>
      </section>
    </div>

    <!-- Das Geisterelement folgt dem Zeiger und ist durchlässig, sonst träfe
         die Zielprüfung immer nur sich selbst. -->
    <Teleport to="body">
      <div
        v-if="drag.item.value"
        class="pointer-events-none fixed z-50 rotate-2 opacity-90 shadow-lg"
        :style="{
          left: `${drag.pointer.value.x - drag.offset.value.x}px`,
          top: `${drag.pointer.value.y - drag.offset.value.y}px`,
          width: `${drag.size.value.width}px`,
        }"
      >
        <TaskCard :task="drag.item.value" />
      </div>
    </Teleport>

    <TaskDialog
      :open="dialogOpen"
      :task="editingTask"
      :default-tag-id="state.tagId.value || null"
      @close="dialogOpen = false"
      @saved="dialogOpen = false"
    />
  </div>
</template>
