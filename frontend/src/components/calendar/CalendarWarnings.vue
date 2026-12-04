<script setup lang="ts">
import {
  findOverlappingPairs,
  makeInterval,
  occupiesTime,
  type CalendarWindowDto,
  type EventDto,
} from '@planner/shared'
import { computed } from 'vue'
import { formatDate, formatDuration, formatTime } from '@/composables/useFormat'

/**
 * Die beiden Warnungen des Kalenders — und nur diese beiden.
 *
 * **Tagesüberlastung** und **Terminüberschneidung**. Beide sind rein lesend:
 * sie halten nichts auf, sie sagen nur, was auffällt. Der Plan legt das
 * ausdrücklich so fest, und die dritte Warnung, die sich hier aufdrängen
 * würde — „diese Deadline ist nicht mehr zu schaffen" — ist zweimal
 * abgelehnt worden und kommt auch hier nicht durch die Hintertür.
 *
 * Gerechnet wird aus derselben Antwort, die das Raster zeichnet. Eine zweite
 * Abfrage könnte einen anderen Stand erwischen, und dann widerspräche die
 * Warnung dem Bild daneben.
 */
const props = defineProps<{
  data: CalendarWindowDto | undefined
}>()

/** Tage, an denen die hinterlegte Obergrenze gerissen ist. */
const overloadedDays = computed(() => (props.data?.days ?? []).filter((day) => day.isOverloaded))

/**
 * Termine, die sich überschneiden — **inklusive Reisezeit**.
 *
 * Zwei Termine an verschiedenen Orten, zwischen denen keine Anfahrt passt,
 * sind ein echter Konflikt und keine Kleinigkeit. Deshalb `occupiesFrom`
 * und `occupiesTo` statt der reinen Termindauer.
 *
 * Nicht durchgeführte Termine zählen nicht: sie belegen die Zeit nicht mehr.
 */
const conflicts = computed(() => {
  const events = (props.data?.events ?? []).filter(
    (event) => !event.isAllDay && occupiesTime(event.status),
  )
  return findOverlappingPairs(events, (event) =>
    makeInterval(new Date(event.occupiesFrom), new Date(event.occupiesTo)),
  )
})

function conflictLabel(pair: [EventDto, EventDto]): string {
  const [first, second] = pair
  return `„${first.title}" und „${second.title}" am ${formatDate(first.startsAt)}, ${formatTime(first.occupiesFrom)}`
}

const hasAny = computed(() => overloadedDays.value.length > 0 || conflicts.value.length > 0)
</script>

<template>
  <div v-if="hasAny" class="mb-3 space-y-1.5 rounded-lg border border-warning/50 bg-warning/5 p-3">
    <p
      v-if="overloadedDays.length"
      class="text-xs"
      :title="overloadedDays.map((day) => day.date).join(', ')"
    >
      <strong class="font-medium">Überlastet:</strong>
      <span v-for="(day, index) in overloadedDays" :key="day.date">
        {{ index > 0 ? ', ' : ' ' }}{{ formatDate(`${day.date}T12:00:00`) }} ({{
          formatDuration(day.occupiedMinutes)
        }}
        von {{ formatDuration(day.capacityMinutes ?? 0) }})
      </span>
    </p>

    <p v-if="conflicts.length" class="text-xs">
      <strong class="font-medium">Überschneidung:</strong>
      <span v-for="(pair, index) in conflicts" :key="`${pair[0].id}-${pair[1].id}`">
        {{ index > 0 ? ' · ' : ' ' }}{{ conflictLabel(pair) }}
      </span>
    </p>

    <!-- Bewusst kein Knopf: diese Warnungen halten nichts auf. Sie sagen, was
         auffällt, und die Entscheidung bleibt beim Benutzer. -->
  </div>
</template>
