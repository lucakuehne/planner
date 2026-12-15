<script setup lang="ts">
import { NEUTRAL_COLOR, type TaskDto } from '@planner/shared'
import { computed, nextTick, ref } from 'vue'
import { useCurrentWorkspace, useTasks } from '@/api/queries'
import Alert from '@/components/ui/Alert.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import TaskFilterBar from '@/components/task/TaskFilterBar.vue'
import TaskRow from '@/components/task/TaskRow.vue'
import TaskViewHeader from '@/components/task/TaskViewHeader.vue'
import Card from '@/components/ui/Card.vue'
import { canMoveCards } from '@/composables/useBoardColumns'
import { useCardDrag } from '@/composables/useCardDrag'
import { useTaskFilter } from '@/composables/useTaskFilter'
import { gapInContainer, useTaskReorder } from '@/composables/useTaskReorder'
import {
  availableCommands,
  canReorder,
  dropRequest,
  moveRequest,
  type MoveCommand,
  taskCountLabel,
} from '@/lib/task-order'

/**
 * Die Liste — eine der drei Aufgabenansichten.
 *
 * Sie ist die vollstaendigste: hier ist jede Aufgabe sichtbar, auch die ohne
 * Datum (die im Kalender fehlt) und die ohne besonderen Status. Kopfzeile,
 * Filterleiste und Filterzustand teilt sie sich mit dem Board.
 *
 * Termine haben bewusst keine Liste — dort ist der Kalender die Liste.
 *
 * In der eigenen Reihenfolge (Standard) lässt sich ordnen: ziehen am Griff
 * (Computer), Halten der Zeile (Handy), Menü ⋯ und Alt + ↑/↓
 * (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 2.2 und 7.2).
 */
const state = useTaskFilter()
const tasks = useTasks(state.filter)
const workspace = useCurrentWorkspace()

const serverItems = computed(() => tasks.data.value?.items ?? [])
const reorder = useTaskReorder(serverItems, () => tasks.refetch())

/** Ordnen geht nur in der eigenen Reihenfolge und mit Schreibrecht. */
const movable = computed(
  () => canReorder(state.sort.value) && canMoveCards(workspace.data.value?.role),
)

interface TaskGroup {
  key: string
  label: string
  color: string
  items: TaskDto[]
}

/**
 * Gruppierung nach dem ersten Tag, wenn gewünscht — sonst eine flache Liste.
 *
 * Der „erste Tag" ist derselbe, dessen Farbe die Aufgabe trägt: die Tag-Liste
 * kommt vom Server nach `lower(name)` sortiert, und nach genau dieser Ordnung
 * wählt er auch die Farbe. Die Gruppen stehen deshalb in der Reihenfolge der
 * Tag-Liste; Aufgaben ohne Tag sammeln sich am Ende.
 */
const groups = computed<TaskGroup[]>(() => {
  const items = reorder.ordered.value
  if (!state.groupByTag.value) {
    return [{ key: 'alle', label: '', color: '', items }]
  }
  const tags = state.tags.value
  const byTag = new Map<string, TaskDto[]>()
  const untagged: TaskDto[] = []
  for (const task of items) {
    const first = tags.find((tag) => task.tagIds.includes(tag.id))
    if (!first) {
      untagged.push(task)
      continue
    }
    const list = byTag.get(first.id)
    if (list) list.push(task)
    else byTag.set(first.id, [task])
  }
  const result: TaskGroup[] = tags
    .filter((tag) => byTag.has(tag.id))
    .map((tag) => ({ key: tag.id, label: tag.name, color: tag.color, items: byTag.get(tag.id)! }))
  if (untagged.length) {
    result.push({ key: 'ohne-tag', label: 'Ohne Tag', color: NEUTRAL_COLOR, items: untagged })
  }
  return result
})

// ── Ordnen ──────────────────────────────────────────────────────────────────

/** Die Gruppe einer Aufgabe: gezogen wird nur innerhalb einer Gruppe. */
function groupOf(task: TaskDto): TaskGroup | undefined {
  return groups.value.find((group) => group.items.some((entry) => entry.id === task.id))
}

function idsOf(group: TaskGroup | undefined): string[] {
  return group?.items.map((entry) => entry.id) ?? []
}

const drag = useCardDrag<TaskDto>({
  isValidTarget: (task, key) => movable.value && groupOf(task)?.key === key,
  scrollContainer: () => document.scrollingElement,
  touchHoldOnly: true,
  onDrop: async (task, key, point) => {
    const ids = idsOf(groups.value.find((group) => group.key === key))
    const request = dropRequest(ids, task.id, gapInContainer(key, task.id, point.y))
    if (request && (await reorder.sendQuietly(task, request))) void announcePlace(task)
  },
})

/** Wo die Linie steht, solange gezogen wird: vor dieser Aufgabe, `null` = am Ende. */
const dropLine = computed<{ group: string; beforeId: string | null } | null>(() => {
  const dragged = drag.item.value
  const key = drag.overKey.value
  if (!dragged || !key) return null
  const rest = idsOf(groups.value.find((group) => group.key === key)).filter(
    (id) => id !== dragged.id,
  )
  const gap = gapInContainer(key, dragged.id, drag.pointer.value.y)
  return { group: key, beforeId: rest[gap] ?? null }
})

function commandsFor(group: TaskGroup, task: TaskDto): { commands: MoveCommand[] } | undefined {
  return movable.value ? { commands: availableCommands(idsOf(group), task.id) } : undefined
}

async function moveBy(group: TaskGroup, task: TaskDto, command: MoveCommand): Promise<void> {
  const request = moveRequest(idsOf(group), task.id, command)
  if (!request) return
  // Der Fokus bleibt, wo er war (Alt + ↑/↓ mehrmals hintereinander): Vue
  // verschiebt die Zeile im Dokument, und dabei kann er verlorengehen.
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const move = reorder.sendQuietly(task, request)
  await nextTick()
  if (focused?.isConnected && document.activeElement !== focused) focused.focus()
  if (await move) void announcePlace(task)
}

/**
 * Ansage für Vorlesesoftware nach einem Zug: Nur die Reihenfolge im Dokument
 * ändert sich, ohne diesen Satz bliebe offen, ob und wohin verschoben wurde.
 */
const announcement = ref('')

async function announcePlace(task: TaskDto): Promise<void> {
  const group = groupOf(task)
  if (!group) return
  const place = group.items.findIndex((entry) => entry.id === task.id) + 1
  // Erst leeren: derselbe Satz zweimal hintereinander würde sonst nicht angesagt.
  announcement.value = ''
  await nextTick()
  announcement.value = `«${task.title}» steht jetzt an Platz ${place} von ${group.items.length}.`
}

/** 200 ist die Decke der API; neue Aufgaben stehen unten und fielen sonst still weg. */
const truncated = computed(() => {
  const total = tasks.data.value?.total ?? 0
  const shown = tasks.data.value?.items.length ?? 0
  return total > shown ? `Es werden nur die ersten ${shown} von ${total} Aufgaben angezeigt.` : ''
})

const editingTask = ref<TaskDto | null>(null)
const dialogOpen = ref(false)

function openTask(task: TaskDto): void {
  editingTask.value = task
  dialogOpen.value = true
}
</script>

<template>
  <div class="mx-auto max-w-4xl px-4 py-6 sm:py-10">
    <TaskViewHeader :state="state" />

    <TaskFilterBar
      :state="state"
      show-sort
      show-grouping
      :count="taskCountLabel(tasks.data.value?.total ?? 0)"
    />

    <p
      v-if="!canReorder(state.sort.value) && canMoveCards(workspace.data.value?.role)"
      class="-mt-2 mb-3 text-xs text-muted-foreground"
    >
      <button
        type="button"
        class="underline-offset-2 hover:underline"
        @click="state.sort.value = 'manual'"
      >
        Zum Ordnen auf ‹Eigene Reihenfolge› wechseln
      </button>
    </p>

    <Alert v-if="reorder.error.value" variant="destructive" class="mb-3">
      {{ reorder.error.value }}
    </Alert>

    <p class="sr-only" aria-live="polite">{{ announcement }}</p>

    <p v-if="tasks.isPending.value" class="text-sm text-muted-foreground">Wird geladen …</p>

    <template v-else>
      <p
        v-if="!(tasks.data.value?.items ?? []).length"
        class="rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground"
      >
        Keine Aufgaben gefunden.
      </p>

      <div v-for="group in groups" :key="group.key" class="mb-5">
        <h2 v-if="group.label" class="mb-1.5 flex items-center gap-2 text-sm font-medium">
          <span
            class="size-2.5 rounded-full"
            :style="{ backgroundColor: group.color }"
            aria-hidden="true"
          />
          {{ group.label }}
        </h2>
        <Card :data-column="group.key">
          <template v-for="task in group.items" :key="task.id">
            <div
              v-if="dropLine?.group === group.key && dropLine.beforeId === task.id"
              class="h-0.5 bg-ring"
              aria-hidden="true"
            />
            <TaskRow
              :task="task"
              :reorder="commandsFor(group, task)"
              :dragging="drag.item.value?.id === task.id"
              @edit="openTask"
              @grab="drag.start($event, task)"
              @move="moveBy(group, task, $event)"
            />
          </template>
          <div
            v-if="dropLine?.group === group.key && dropLine.beforeId === null"
            class="h-0.5 bg-ring"
            aria-hidden="true"
          />
        </Card>
      </div>

      <p v-if="truncated" class="text-xs text-muted-foreground">{{ truncated }}</p>
    </template>

    <!-- Die gezogene Zeile folgt dem Zeiger; durchlässig, sonst träfe die
         Zielprüfung nur sie selbst. -->
    <Teleport to="body">
      <div
        v-if="drag.item.value"
        class="pointer-events-none fixed z-50 truncate rounded-md border bg-card px-3 py-2.5 text-sm opacity-90 shadow-lg"
        :style="{
          left: `${drag.pointer.value.x - drag.offset.value.x}px`,
          top: `${drag.pointer.value.y - drag.offset.value.y}px`,
          width: `${drag.size.value.width}px`,
        }"
      >
        {{ drag.item.value.title }}
      </div>
    </Teleport>

    <TaskDialog
      :open="dialogOpen"
      :task="editingTask"
      @close="dialogOpen = false"
      @saved="dialogOpen = false"
    />
  </div>
</template>
