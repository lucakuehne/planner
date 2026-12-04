<script setup lang="ts">
import { NEUTRAL_COLOR } from '@planner/shared'
import { computed } from 'vue'
import { useTags } from '@/api/queries'

/**
 * Farbpunkt und Tag-Namen einer Aufgabe — in Listenzeile, Karte und Suche.
 *
 * Die Farbe kommt fertig vom Server (`color`, die des ersten Tags) und wird
 * hier nicht nachgerechnet: sonst könnten Punkt und Kalenderblock derselben
 * Aufgabe verschieden aussehen. Die Namen dagegen trägt die Aufgabe nicht
 * mit; sie kommen aus der Tag-Liste, die ohnehin zwischengespeichert ist.
 */
const props = defineProps<{
  color: string | null
  tagIds: readonly string[]
  /** Auf schmalen Schirmen nur den Punkt — die Karte im Board ist eng. */
  compact?: boolean
}>()

const tags = useTags()

/**
 * In der Reihenfolge der Tag-Liste, und die sortiert der Server nach
 * `lower(name)` — dieselbe Ordnung, nach der er den „ersten Tag" für die
 * Farbe wählt. Der erste Name passt so immer zum Punkt davor.
 */
const names = computed(() =>
  (tags.data.value ?? []).filter((tag) => props.tagIds.includes(tag.id)).map((tag) => tag.name),
)
const label = computed(() => names.value.join(', '))
</script>

<template>
  <span class="flex min-w-0 items-center gap-1.5" :title="label || 'Ohne Tag'">
    <span
      class="size-2 shrink-0 rounded-full"
      :style="{ backgroundColor: color ?? NEUTRAL_COLOR }"
      aria-hidden="true"
    />
    <span v-if="label" class="truncate" :class="compact ? 'hidden sm:inline' : ''">
      {{ label }}
    </span>
  </span>
</template>
