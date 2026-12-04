<script setup lang="ts">
import { describeReminderOffset, MAX_REMINDERS_PER_EVENT, REMINDER_PRESETS } from '@planner/shared'
import { computed } from 'vue'

/**
 * Erinnerungen wählen — als Knöpfe mit festen Vorlaufzeiten.
 *
 * `kind` entscheidet über Auswahl und Wortlaut: ein Termin mit Uhrzeit
 * erinnert „15 Minuten vorher", ein ganztägiger Termin oder eine Deadline
 * „1 Tag vorher um 9:00". Mehrere gleichzeitig bei Terminen, genau eine
 * (oder keine) bei Aufgaben.
 *
 * Werte, die nicht in der Auswahl stehen (von einer Regel gesetzt, aus einer
 * älteren Version), bleiben sichtbar und lassen sich abwählen — sonst
 * verschwänden sie beim nächsten Speichern, ohne dass es jemand sah.
 */
const props = defineProps<{
  modelValue: number[]
  kind: 'TIMED' | 'DAY'
  single?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [number[]] }>()

const choices = computed(() => {
  const presets: readonly number[] = REMINDER_PRESETS[props.kind]
  const extra = props.modelValue.filter((value) => !presets.includes(value))
  return [...presets, ...extra].sort((a, b) => a - b)
})

function toggle(value: number): void {
  const selected = props.modelValue.includes(value)
  if (props.single) {
    emit('update:modelValue', selected ? [] : [value])
    return
  }
  if (selected) {
    emit(
      'update:modelValue',
      props.modelValue.filter((entry) => entry !== value),
    )
  } else if (props.modelValue.length < MAX_REMINDERS_PER_EVENT) {
    emit(
      'update:modelValue',
      [...props.modelValue, value].sort((a, b) => a - b),
    )
  }
}

const chip = (active: boolean) =>
  active
    ? 'border-foreground bg-foreground text-background'
    : 'text-muted-foreground hover:bg-accent'
</script>

<template>
  <div class="flex flex-wrap gap-1.5" role="group" aria-label="Erinnerungen">
    <button
      v-for="value in choices"
      :key="value"
      type="button"
      class="min-h-9 rounded-full border px-3 py-1 text-sm"
      :class="chip(modelValue.includes(value))"
      :aria-pressed="modelValue.includes(value)"
      @click="toggle(value)"
    >
      {{ describeReminderOffset(value, kind) }}
    </button>
  </div>
</template>
