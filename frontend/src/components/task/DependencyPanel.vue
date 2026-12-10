<script setup lang="ts">
import { NEUTRAL_COLOR, type TaskDto, type TaskFilter } from '@planner/shared'
import { computed, ref } from 'vue'
import { ApiError } from '@/api/client'
import { useAddDependency, useRemoveDependency, useTasks } from '@/api/queries'
import Input from '@/components/ui/Input.vue'
import { TAGS_ENABLED } from '@/lib/features'

/**
 * Abhängigkeiten: „diese Aufgabe ist blockiert von …".
 *
 * Keine Datums-Propagation und keine automatische Aktivierung — eine
 * Abhängigkeit erzeugt ein Kennzeichen und die Statussperre, mehr nicht. Das
 * war eine bewusste Entscheidung: alles Weitere verschiebt Termine hinter dem
 * Rücken des Benutzers.
 */
const props = defineProps<{ task: TaskDto }>()

const addDependency = useAddDependency()
const removeDependency = useRemoveDependency()

const search = ref('')
const error = ref('')

const filter = computed<TaskFilter>(() => ({
  query: search.value.trim(),
  includeCompleted: false,
  limit: 8,
}))
// Erst ab zwei Zeichen suchen: davor wäre jede Aufgabe ein Treffer.
const candidates = useTasks(filter)

const suggestions = computed<TaskDto[]>(() => {
  if (search.value.trim().length < 2) return []
  const blocked = new Set(props.task.blockedBy.map((ref) => ref.id))
  return (candidates.data.value?.items ?? []).filter(
    (candidate) => candidate.id !== props.task.id && !blocked.has(candidate.id),
  )
})

async function add(blockedByTaskId: string): Promise<void> {
  error.value = ''
  try {
    await addDependency.mutateAsync({ id: props.task.id, blockedByTaskId })
    search.value = ''
  } catch (caught) {
    // Der Server erkennt Zyklen und erklärt sie — seine Meldung ist genauer,
    // als eine eigene es wäre.
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  }
}

async function remove(blockedByTaskId: string): Promise<void> {
  error.value = ''
  try {
    await removeDependency.mutateAsync({ id: props.task.id, blockedByTaskId })
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  }
}
</script>

<template>
  <div class="space-y-2">
    <ul v-if="task.blockedBy.length" class="space-y-1">
      <li
        v-for="blocker in task.blockedBy"
        :key="blocker.id"
        class="flex items-center gap-2 text-sm"
      >
        <span
          class="size-2 shrink-0 rounded-full"
          :class="blocker.statusCategory === 'DONE' ? 'bg-success' : 'bg-warning'"
          aria-hidden="true"
        />
        <span class="min-w-0 flex-1 truncate">{{ blocker.title }}</span>
        <button
          type="button"
          class="shrink-0 text-xs text-muted-foreground hover:text-destructive"
          :aria-label="`Abhängigkeit von ${blocker.title} entfernen`"
          @click="remove(blocker.id)"
        >
          ×
        </button>
      </li>
    </ul>

    <Input v-model="search" placeholder="Blockiert von … (Aufgabe suchen)" class="h-8 text-sm" />

    <ul v-if="suggestions.length" class="rounded-md border text-sm">
      <li v-for="candidate in suggestions" :key="candidate.id">
        <button
          type="button"
          class="flex w-full items-center gap-2 border-b px-2 py-1.5 text-left last:border-b-0 hover:bg-accent"
          @click="add(candidate.id)"
        >
          <span
            v-if="TAGS_ENABLED"
            class="size-2 shrink-0 rounded-full"
            :style="{ backgroundColor: candidate.color ?? NEUTRAL_COLOR }"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1 truncate">{{ candidate.title }}</span>
        </button>
      </li>
    </ul>

    <p v-if="task.blocks.length" class="text-xs text-muted-foreground">
      Blockiert selbst: {{ task.blocks.map((entry) => entry.title).join(', ') }}
    </p>

    <p v-if="error" class="text-sm text-destructive">{{ error }}</p>
  </div>
</template>
