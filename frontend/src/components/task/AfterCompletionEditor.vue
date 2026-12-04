<script setup lang="ts">
import {
  describeAfterCompletion,
  type AfterCompletionInputDto,
  type CalendarUnit,
} from '@planner/shared'
import { computed } from 'vue'

/**
 * „X nach Erledigung" an einer Aufgabe.
 *
 * Kein Kalenderrhythmus, sondern ein **Abstand zum Abhaken**: „sechs Wochen
 * nach dem Coiffeur". Der Unterschied ist nicht bloss technisch — so entsteht
 * kein Stau überfälliger Instanzen, wenn man eine Weile nicht dazu kommt.
 *
 * Deshalb steht hier auch kein Wochentag und kein Datum zur Auswahl: beides
 * wäre eine Angabe über den Kalender, und die gäbe es erst, wenn abgehakt
 * wird.
 */
const model = defineModel<AfterCompletionInputDto | null>({ required: true })

const EINHEITEN: Array<{ value: CalendarUnit; label: string }> = [
  { value: 'DAY', label: 'Tage' },
  { value: 'WEEK', label: 'Wochen' },
  { value: 'MONTH', label: 'Monate' },
  { value: 'YEAR', label: 'Jahre' },
]

const aktiv = computed({
  get: () => model.value !== null,
  set: (value: boolean) => {
    model.value = value ? { offset: { count: 6, unit: 'WEEK' }, dueOffsetDays: null } : null
  },
})

const anzahl = computed({
  get: () => model.value?.offset.count ?? 1,
  set: (value: number) => {
    if (!model.value) return
    model.value = {
      ...model.value,
      offset: { ...model.value.offset, count: Math.max(1, Math.min(365, value || 1)) },
    }
  },
})

const einheit = computed({
  get: () => model.value?.offset.unit ?? 'WEEK',
  set: (value: CalendarUnit) => {
    if (!model.value) return
    model.value = { ...model.value, offset: { ...model.value.offset, unit: value } }
  },
})

const frist = computed({
  get: () => (model.value?.dueOffsetDays ?? '') as number | '',
  set: (value: number | '') => {
    if (!model.value) return
    model.value = {
      ...model.value,
      dueOffsetDays: value === '' ? null : Math.max(0, Math.min(3650, Number(value))),
    }
  },
})

const klartext = computed(() =>
  model.value ? describeAfterCompletion(model.value.offset.count, model.value.offset.unit) : '',
)
</script>

<template>
  <div class="space-y-3 rounded-lg border bg-muted/30 p-3">
    <label class="flex items-center gap-2 text-sm">
      <input v-model="aktiv" type="checkbox" class="size-4" />
      Wiederholt sich nach dem Abhaken
    </label>

    <template v-if="aktiv">
      <div class="flex flex-wrap items-end gap-3">
        <label class="text-sm">
          <span class="block text-xs text-muted-foreground">In</span>
          <input
            v-model.number="anzahl"
            type="number"
            min="1"
            max="365"
            class="mt-1 h-9 w-20 rounded-md border border-input bg-background px-2 text-sm"
            aria-label="Abstand"
          />
        </label>
        <label class="text-sm">
          <span class="block text-xs text-muted-foreground">Einheit</span>
          <select
            v-model="einheit"
            class="mt-1 h-9 rounded-md border border-input bg-background px-2 text-sm"
            aria-label="Einheit"
          >
            <option v-for="e in EINHEITEN" :key="e.value" :value="e.value">{{ e.label }}</option>
          </select>
        </label>
        <label class="text-sm">
          <span class="block text-xs text-muted-foreground">Frist (Tage)</span>
          <input
            v-model="frist"
            type="number"
            min="0"
            placeholder="ohne"
            class="mt-1 h-9 w-24 rounded-md border border-input bg-background px-2 text-sm"
            aria-label="Frist in Tagen"
          />
        </label>
      </div>

      <p class="text-xs text-muted-foreground">
        Die nächste Aufgabe entsteht
        <strong class="font-medium text-foreground">{{ klartext }}</strong
        >, gerechnet ab dem Tag, an dem du abhakst.
        <template v-if="model?.dueOffsetDays !== null && model?.dueOffsetDays !== undefined">
          Sie bekommt dann {{ model.dueOffsetDays }} Tage Zeit.
        </template>
      </p>
    </template>
  </div>
</template>
