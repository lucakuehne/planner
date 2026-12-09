<script setup lang="ts">
import type { TaskDto } from '@planner/shared'
import { ref } from 'vue'
import { ApiError } from '@/api/client'
import {
  useCompleteTask,
  useCreateTask,
  useDeleteTask,
  useReopenTask,
  useSubtasks,
} from '@/api/queries'
import Input from '@/components/ui/Input.vue'

/**
 * Unteraufgaben — **genau eine Ebene**, kein beliebiges Verschachteln.
 *
 * Bewusst schlank gehalten: Titel, Abhaken, Löschen. Braucht eine
 * Unteraufgabe Daten oder eine Beschreibung, ist sie in Wahrheit eine eigene
 * Aufgabe und gehört nicht hierhin.
 */
const props = defineProps<{ task: TaskDto }>()

const subtasks = useSubtasks(() => props.task.id)
const createTask = useCreateTask()
const completeTask = useCompleteTask()
const reopenTask = useReopenTask()
const deleteTask = useDeleteTask()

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
    <ul v-if="(subtasks.data.value ?? []).length" class="space-y-1">
      <li
        v-for="subtask in subtasks.data.value ?? []"
        :key="subtask.id"
        class="flex items-center gap-2 text-sm pointer-coarse:min-h-11"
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
