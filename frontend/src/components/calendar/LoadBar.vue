<script setup lang="ts">
import { computed } from 'vue'
import { formatDuration } from '@/composables/useFormat'

/**
 * Wie voll ein Tag ist.
 *
 * Ein Balken statt zweier Zahlen, weil die Frage „reicht der Tag noch?" eine
 * Frage nach dem Verhältnis ist und nicht nach Minuten. Die Zahlen stehen
 * trotzdem daneben — ein Balken allein lässt sich nicht nachrechnen.
 *
 * **Ohne hinterlegte Obergrenze gibt es keinen Balken.** Ein Balken braucht
 * ein Ganzes, gegen das er misst; ohne Profil gäbe es nur belegte Minuten
 * ohne Bezug, und ein voller Balken wäre eine Behauptung, die niemand
 * aufgestellt hat. Dann steht dort nur, wie viel verplant ist.
 */
const props = defineProps<{
  occupiedMinutes: number
  capacityMinutes: number | null
  isOverloaded: boolean
  /** Ohne Beschriftung, wenn der Platz knapp ist — etwa im Wochenkopf. */
  compact?: boolean
}>()

const fraction = computed(() => {
  if (props.capacityMinutes === null || props.capacityMinutes <= 0)
    return props.occupiedMinutes > 0 ? 1 : 0
  return Math.min(props.occupiedMinutes / props.capacityMinutes, 1)
})

/** Was über die Grenze hinausgeht, als eigener Anteil — sonst sieht man es nicht. */
const overflow = computed(() => {
  if (props.capacityMinutes === null || props.capacityMinutes <= 0) return 0
  const excess = props.occupiedMinutes - props.capacityMinutes
  return excess > 0 ? Math.min(excess / props.capacityMinutes, 1) : 0
})

const label = computed(() => {
  if (props.occupiedMinutes === 0 && props.capacityMinutes === null) return ''
  if (props.capacityMinutes === null) return `${formatDuration(props.occupiedMinutes)} verplant`
  return `${formatDuration(props.occupiedMinutes)} / ${formatDuration(props.capacityMinutes)}`
})
</script>

<template>
  <div v-if="label" :class="compact ? 'space-y-0.5' : 'space-y-1'">
    <div
      v-if="capacityMinutes !== null"
      class="flex h-1.5 overflow-hidden rounded-full bg-muted"
      role="img"
      :aria-label="`${label}${isOverloaded ? ', überlastet' : ''}`"
    >
      <span
        class="h-full"
        :class="isOverloaded ? 'bg-destructive' : 'bg-success'"
        :style="{ width: `${fraction * 100}%` }"
      />
      <!-- Der Überhang schraffiert: er ist keine Belegung mehr, sondern das,
           was nicht mehr hineinpasst. -->
      <span
        v-if="overflow > 0"
        class="h-full bg-destructive/50"
        :style="{
          width: `${overflow * 100}%`,
          backgroundImage:
            'repeating-linear-gradient(45deg, rgba(255,255,255,.6) 0 3px, transparent 3px 6px)',
        }"
      />
    </div>
    <p
      class="tabular-nums"
      :class="[
        compact ? 'text-[10px]' : 'text-xs',
        isOverloaded ? 'font-medium text-destructive' : 'text-muted-foreground',
      ]"
    >
      {{ label }}
    </p>
  </div>
</template>
