<script setup lang="ts">
import { NEUTRAL_COLOR } from '@planner/shared'
import Input from '@/components/ui/Input.vue'
import type { TaskFilterState } from '@/composables/useTaskFilter'
import { TAGS_ENABLED } from '@/lib/features'

/**
 * Die Filterleiste der Aufgaben — dieselbe über Liste und Board.
 *
 * Der Zustand wird **hereingereicht**, nicht hier erzeugt: sonst hätte jede
 * Ansicht ihren eigenen Zwischenspeicher für noch nicht angekommene
 * Änderungen, und die Leiste zeigte beim Tippen etwas anderes als die Liste
 * darunter.
 */
const props = defineProps<{
  state: TaskFilterState
  /** Das Board ordnet nach Status; eine Sortierung wäre dort ohne Wirkung. */
  showSort?: boolean
  /** Das Board gruppiert bereits in Spalten. */
  showGrouping?: boolean
  /** Rechtsbündige Zählung, vom Aufrufer formuliert. */
  count?: string
}>()

// Die einzelnen Verweise herauslösen: `v-model` auf `state.x.value` wäre eine
// Änderung an einem Prop — erlaubt ist sie hier, weil es schreibbare
// berechnete Werte sind, aber sie liest sich wie ein Fehler und ESLint meldet
// sie zu Recht als einen.
const { query, tagId, includeCompleted, sort, groupByTag } = props.state
const { tags, activeTag } = props.state
</script>

<template>
  <div class="mb-4 space-y-3">
    <Input v-model="query" type="search" placeholder="Suchen in Titel, Text und Kommentaren …" />

    <div class="flex flex-wrap items-center gap-2 text-sm">
      <!-- Ein natives `select` kann keine farbigen Einträge; der Punkt davor
           zeigt deshalb die Farbe des gewählten Tags. -->
      <div
        v-if="TAGS_ENABLED"
        class="flex h-9 items-center gap-2 rounded-md border border-input bg-background pl-2"
      >
        <span
          class="size-2.5 shrink-0 rounded-full"
          :style="{ backgroundColor: activeTag?.color ?? NEUTRAL_COLOR }"
          aria-hidden="true"
        />
        <select v-model="tagId" class="h-full bg-transparent pr-2 text-sm" aria-label="Tag">
          <option value="">Alle Tags</option>
          <option v-for="tag in tags" :key="tag.id" :value="tag.id">{{ tag.name }}</option>
        </select>
      </div>

      <select
        v-if="showSort"
        v-model="sort"
        class="h-9 rounded-md border border-input bg-background px-2 text-sm"
        aria-label="Sortierung"
      >
        <option value="dueDate">Nach Deadline</option>
        <option value="priority">Nach Priorität</option>
        <option value="title">Nach Titel</option>
        <option value="createdAt">Nach Erstellung</option>
        <option value="manual">Manuell</option>
      </select>

      <label v-if="showSort" class="flex items-center gap-1.5">
        <input v-model="includeCompleted" type="checkbox" class="size-4" />
        Erledigte zeigen
      </label>

      <label v-if="showGrouping && TAGS_ENABLED" class="flex items-center gap-1.5">
        <input v-model="groupByTag" type="checkbox" class="size-4" />
        nach Tag gruppieren
      </label>

      <span v-if="count" class="ml-auto text-xs text-muted-foreground">{{ count }}</span>
    </div>
  </div>
</template>
