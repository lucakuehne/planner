<script setup lang="ts">
import { NEUTRAL_COLOR, type TaskDto } from '@planner/shared'
import { computed, ref } from 'vue'
import { useTasks } from '@/api/queries'
import TaskDialog from '@/components/task/TaskDialog.vue'
import TaskFilterBar from '@/components/task/TaskFilterBar.vue'
import TaskRow from '@/components/task/TaskRow.vue'
import TaskViewHeader from '@/components/task/TaskViewHeader.vue'
import Card from '@/components/ui/Card.vue'
import { useTaskFilter } from '@/composables/useTaskFilter'

/**
 * Die Liste — eine der drei Aufgabenansichten.
 *
 * Sie ist die vollstaendigste: hier ist jede Aufgabe sichtbar, auch die ohne
 * Datum (die im Kalender fehlt) und die ohne besonderen Status. Kopfzeile,
 * Filterleiste und Filterzustand teilt sie sich mit dem Board.
 *
 * Termine haben bewusst keine Liste — dort ist der Kalender die Liste.
 */
const state = useTaskFilter()
const tasks = useTasks(state.filter)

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
  const items = tasks.data.value?.items ?? []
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

const editingTask = ref<TaskDto | null>(null)
const dialogOpen = ref(false)

function openTask(task: TaskDto | null): void {
  editingTask.value = task
  dialogOpen.value = true
}
</script>

<template>
  <div class="mx-auto max-w-4xl px-4 py-6 sm:py-10">
    <TaskViewHeader :state="state" @create="openTask(null)" />

    <TaskFilterBar
      :state="state"
      show-sort
      show-grouping
      :count="`${tasks.data.value?.total ?? 0} Aufgaben`"
    />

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
        <Card>
          <TaskRow v-for="task in group.items" :key="task.id" :task="task" @edit="openTask" />
        </Card>
      </div>
    </template>

    <TaskDialog
      :open="dialogOpen"
      :task="editingTask"
      :default-tag-id="state.tagId.value || null"
      @close="dialogOpen = false"
      @saved="dialogOpen = false"
    />
  </div>
</template>
