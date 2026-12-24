<script setup lang="ts">
import { isOpen, NEUTRAL_COLOR, type TaskDto, type TaskFilter } from '@planner/shared'
import { computed, ref } from 'vue'
import { ApiError } from '@/api/client'
import { useAddDependency, useRemoveDependency, useTasks } from '@/api/queries'
import WaitPicker from '@/components/task/WaitPicker.vue'
import Input from '@/components/ui/Input.vue'
import { useNow } from '@/composables/useNow'
import { TAGS_ENABLED } from '@/lib/features'
import { isTaskWaiting, readyText } from '@/lib/steps'

/**
 * Abhängigkeiten: „diese Aufgabe ist blockiert von …".
 *
 * Keine Datums-Propagation und keine automatische Aktivierung — eine
 * Abhängigkeit erzeugt ein Kennzeichen und die Statussperre, auf Wunsch samt
 * Wartezeit nach dem Vorgänger, mehr nicht. Das war eine bewusste Entscheidung:
 * alles Weitere verschiebt Termine hinter dem Rücken des Benutzers.
 */
const props = defineProps<{ task: TaskDto }>()

const addDependency = useAddDependency()
const removeDependency = useRemoveDependency()

const now = useNow()
/** Was die Wartezeiten zusammen ergeben, solange die Uhr noch läuft. */
const ready = computed(() =>
  isTaskWaiting(props.task, now.value)
    ? `Bereit ${readyText(props.task.readyAt, now.value)}.`
    : null,
)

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
  const found = (candidates.data.value?.items ?? []).filter(
    (candidate) => candidate.id !== props.task.id && !blocked.has(candidate.id),
  )
  // Bei einem Schritt zuerst die übrigen Schritte derselben Aufgabe.
  const isSibling = (candidate: TaskDto) =>
    props.task.parentTaskId !== null && candidate.parentTaskId === props.task.parentTaskId
  return [...found.filter(isSibling), ...found.filter((candidate) => !isSibling(candidate))]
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
      <li v-for="blocker in task.blockedBy" :key="blocker.id" class="text-sm">
        <div class="flex items-center gap-2">
          <span
            class="size-2 shrink-0 rounded-full"
            :class="isOpen(blocker.statusCategory) ? 'bg-warning' : 'bg-success'"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1 truncate">{{ blocker.title }}</span>
          <button
            type="button"
            class="flex shrink-0 items-center justify-center text-xs text-muted-foreground hover:text-destructive pointer-coarse:w-11"
            :aria-label="`Abhängigkeit von ${blocker.title} entfernen`"
            @click="remove(blocker.id)"
          >
            ×
          </button>
        </div>
        <WaitPicker class="pl-4" :task-id="task.id" :blocker="blocker" />
      </li>
    </ul>

    <p v-if="ready" class="text-sm text-muted-foreground" data-testid="task-ready">{{ ready }}</p>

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
          <span class="min-w-0 flex-1">
            <span class="block truncate">{{ candidate.title }}</span>
            <span v-if="candidate.parent" class="block truncate text-xs text-muted-foreground">
              {{ candidate.parent.title }}
            </span>
          </span>
        </button>
      </li>
    </ul>

    <p v-if="task.blocks.length" class="text-xs text-muted-foreground">
      Blockiert selbst: {{ task.blocks.map((entry) => entry.title).join(', ') }}
    </p>

    <p v-if="error" class="text-sm text-destructive">{{ error }}</p>
  </div>
</template>
