<script setup lang="ts">
import { stepLinesOf, type DictationTaskDraft } from '@planner/shared'
import { computed } from 'vue'
import { stepOrderText } from '@/lib/steps'

/**
 * Die Schritte einer diktierten Aufgabe zum Lesen: der Titel, dahinter klein,
 * wie er am vorherigen hängt und ob er ein Einkaufsgang wird. Ohne beides steht
 * nur der Titel da.
 */
const props = defineProps<{
  draft: Pick<DictationTaskDraft, 'steps' | 'stepAfter'>
  /** Titel der Schritte, die beim Übernehmen ein Einkaufsgang werden. */
  errands?: readonly string[]
}>()

const lines = computed(() =>
  stepLinesOf(props.draft).map(({ title, after }) => ({
    title,
    note: [stepOrderText(after), props.errands?.includes(title) ? 'Einkaufsgang' : '']
      .filter(Boolean)
      .join(' · '),
  })),
)
</script>

<template>
  <ul class="space-y-0.5 border-l-2 pl-3 text-sm" aria-label="Schritte">
    <li v-for="(line, index) in lines" :key="index" class="break-words">
      {{ line.title }}
      <span v-if="line.note" class="text-xs text-muted-foreground">{{ line.note }}</span>
    </li>
  </ul>
</template>
