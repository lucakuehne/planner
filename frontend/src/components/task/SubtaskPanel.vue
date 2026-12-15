<script setup lang="ts">
import type { TaskDto } from '@planner/shared'
import { ChevronDown, ChevronUp } from 'lucide-vue-next'
import { nextTick, ref } from 'vue'
import { ApiError } from '@/api/client'
import {
  useCompleteTask,
  useCreateTask,
  useDeleteTask,
  useReopenTask,
  useSubtasks,
  useUpdateTask,
} from '@/api/queries'
import Input from '@/components/ui/Input.vue'
import { moveRequest, type MoveCommand } from '@/lib/task-order'

/**
 * Unteraufgaben — **genau eine Ebene**, kein beliebiges Verschachteln.
 *
 * Bewusst schlank gehalten: Titel, Abhaken, Löschen. Braucht eine
 * Unteraufgabe Daten oder eine Beschreibung, ist sie in Wahrheit eine eigene
 * Aufgabe und gehört nicht hierhin.
 *
 * Eigene Reihenfolge innerhalb der Aufgabe (Entwurf Orte, 2.2): «Eins hoch»
 * und «Eins runter» je Zeile, auf der Zeile auch Alt + ↑/↓.
 */
const props = defineProps<{ task: TaskDto }>()

const subtasks = useSubtasks(() => props.task.id)
const createTask = useCreateTask()
const completeTask = useCompleteTask()
const reopenTask = useReopenTask()
const deleteTask = useDeleteTask()
const updateTask = useUpdateTask()
const list = ref<HTMLElement | null>(null)

const title = ref('')
const error = ref('')

const isDone = (subtask: TaskDto): boolean =>
  subtask.statusCategory === 'DONE' || subtask.statusCategory === 'CANCELLED'

async function add(): Promise<void> {
  const value = title.value.trim()
  if (!value) return
  error.value = ''
  try {
    await createTask.mutateAsync({
      title: value,
      parentTaskId: props.task.id,
      // Die Tags der Elternaufgabe mitgeben: eine Unteraufgabe gehört zum
      // selben Vorhaben und soll im Kalender in derselben Farbe erscheinen.
      tagIds: props.task.tagIds,
    })
    title.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  }
}

async function toggle(subtask: TaskDto): Promise<void> {
  error.value = ''
  try {
    if (isDone(subtask)) await reopenTask.mutateAsync(subtask.id)
    else await completeTask.mutateAsync({ id: subtask.id })
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  }
}

async function move(subtask: TaskDto, command: MoveCommand): Promise<void> {
  const ids = (subtasks.data.value ?? []).map((entry) => entry.id)
  const request = moveRequest(ids, subtask.id, command)
  if (!request || updateTask.isPending.value) return
  error.value = ''
  try {
    await updateTask.mutateAsync({ id: subtask.id, body: request })
    await subtasks.refetch()
    await nextTick()
    // Der Fokus folgt der Zeile (mehrmals Alt + ↑/↓ hintereinander). Am Rand
    // ist derselbe Pfeil gesperrt: dann der andere, sonst der Abhak-Knopf.
    const row = list.value?.querySelector<HTMLElement>(`[data-subtask-id="${subtask.id}"]`)
    const other = command === 'up' ? 'down' : 'up'
    const target = [`[data-subtask-move="${command}"]`, `[data-subtask-move="${other}"]`, 'button']
      .map((selector) => row?.querySelector<HTMLButtonElement>(`${selector}:not(:disabled)`))
      .find((button) => button)
    target?.focus()
  } catch (caught) {
    error.value =
      caught instanceof ApiError ? caught.message : 'Das Verschieben hat nicht geklappt.'
  }
}

function onKeydown(event: KeyboardEvent, subtask: TaskDto): void {
  if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
  event.preventDefault()
  void move(subtask, event.key === 'ArrowUp' ? 'up' : 'down')
}

async function remove(subtask: TaskDto): Promise<void> {
  error.value = ''
  try {
    await deleteTask.mutateAsync(subtask.id)
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das Löschen hat nicht geklappt.'
  }
}
</script>

<template>
  <div class="space-y-2">
    <ul v-if="(subtasks.data.value ?? []).length" ref="list" class="space-y-1">
      <li
        v-for="(subtask, index) in subtasks.data.value ?? []"
        :key="subtask.id"
        :data-subtask-id="subtask.id"
        class="flex items-center gap-2 text-sm pointer-coarse:min-h-11"
        @keydown="onKeydown($event, subtask)"
      >
        <button
          type="button"
          class="touch-hit flex size-4 shrink-0 items-center justify-center rounded-full border-2 text-[10px] leading-none"
          :class="
            isDone(subtask)
              ? 'border-success bg-success text-white'
              : 'border-muted-foreground/40 hover:border-foreground'
          "
          :aria-label="isDone(subtask) ? 'Wieder öffnen' : 'Abschliessen'"
          @click="toggle(subtask)"
        >
          <span v-if="isDone(subtask)" aria-hidden="true">✓</span>
        </button>
        <span
          class="min-w-0 flex-1 truncate"
          :class="isDone(subtask) ? 'text-muted-foreground line-through' : ''"
        >
          {{ subtask.title }}
        </span>
        <button
          v-if="(subtasks.data.value ?? []).length > 1"
          type="button"
          class="flex shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30 pointer-coarse:size-11"
          :disabled="index === 0"
          :aria-label="`${subtask.title}: eins hoch`"
          aria-keyshortcuts="Alt+ArrowUp"
          data-subtask-move="up"
          @click="move(subtask, 'up')"
        >
          <ChevronUp class="size-4" aria-hidden="true" />
        </button>
        <button
          v-if="(subtasks.data.value ?? []).length > 1"
          type="button"
          class="flex shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30 pointer-coarse:size-11"
          :disabled="index === (subtasks.data.value ?? []).length - 1"
          :aria-label="`${subtask.title}: eins runter`"
          aria-keyshortcuts="Alt+ArrowDown"
          data-subtask-move="down"
          @click="move(subtask, 'down')"
        >
          <ChevronDown class="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="flex shrink-0 items-center justify-center text-xs text-muted-foreground hover:text-destructive pointer-coarse:w-11"
          :aria-label="`${subtask.title} löschen`"
          @click="remove(subtask)"
        >
          ×
        </button>
      </li>
    </ul>

    <form @submit.prevent="add">
      <Input v-model="title" placeholder="Unteraufgabe hinzufügen …" class="h-8 text-sm" />
    </form>

    <p v-if="error" class="text-sm text-destructive">{{ error }}</p>
  </div>
</template>
