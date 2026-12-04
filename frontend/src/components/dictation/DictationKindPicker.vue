<script lang="ts">
import { CalendarDays, ListTodo, Package, ShoppingCart } from 'lucide-vue-next'

/** Das Symbol je Art, auch für die Karte. */
export const KIND_ICONS = {
  TASK: ListTodo,
  EVENT: CalendarDays,
  ITEM: ShoppingCart,
  SHIPMENT: Package,
} as const
</script>

<script setup lang="ts">
import {
  DICTATION_ENTITY_KINDS,
  type DictationDraftKind,
  type DictationEntityKind,
} from '@planner/shared'
import { DICTATION_KIND_LABELS } from '@/lib/dictation-review'

/**
 * Die Art einer Karte wechseln: Aufgabe, Termin, Besorgen, Sendung. Ein
 * Wechsel verliert nichts (`switchCardKind`); zurück zu einer schon
 * besuchten Art stellt deren Stand wieder her.
 */
defineProps<{ current: DictationDraftKind }>()
const emit = defineEmits<{ pick: [DictationEntityKind] }>()
</script>

<template>
  <div class="grid grid-cols-2 gap-1.5" role="group" aria-label="Art wählen">
    <button
      v-for="kind in DICTATION_ENTITY_KINDS"
      :key="kind"
      type="button"
      class="flex min-h-11 items-center gap-2 rounded-md border px-3 text-sm"
      :class="current === kind ? 'border-primary bg-accent font-medium' : 'border-border'"
      :aria-pressed="current === kind"
      @click="emit('pick', kind)"
    >
      <component :is="KIND_ICONS[kind]" class="size-4 shrink-0" aria-hidden="true" />
      {{ DICTATION_KIND_LABELS[kind] }}
    </button>
  </div>
</template>
