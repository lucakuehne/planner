<script setup lang="ts">
import { NEUTRAL_COLOR, type EventDto } from '@planner/shared'
import Card from '@/components/ui/Card.vue'
import { formatTime } from '@/composables/useFormat'
import { TAGS_ENABLED } from '@/lib/features'

/**
 * Die Termine eines Tages als Liste — in «Aktuell» für heute und für morgen.
 *
 * Ein Termin, der über Mitternacht reicht, steht an beiden Tagen, wie im
 * Kalender.
 */
defineProps<{ events: readonly EventDto[]; emptyText: string }>()
const emit = defineEmits<{ open: [EventDto] }>()
</script>

<template>
  <Card>
    <p v-if="!events.length" class="px-4 py-6 text-center text-sm text-muted-foreground">
      {{ emptyText }}
    </p>
    <button
      v-for="event in events"
      :key="event.id"
      class="flex w-full items-start gap-3 border-b px-4 py-2.5 text-left last:border-b-0 hover:bg-accent/40"
      :class="event.status === 'NOT_COMPLETED' ? 'opacity-50' : ''"
      @click="emit('open', event)"
    >
      <span class="mt-0.5 w-14 shrink-0 text-xs tabular-nums text-muted-foreground">
        {{ event.isAllDay ? 'ganztags' : formatTime(event.startsAt) }}
      </span>
      <!-- Die Farbe ist die des ersten Tags; ohne Tags ein grauer Strich ohne Aussage. -->
      <span
        v-if="TAGS_ENABLED"
        class="mt-1 h-4 w-1 shrink-0 rounded-full"
        :style="{ backgroundColor: event.color ?? NEUTRAL_COLOR }"
        :class="event.status === 'PROVISIONAL' ? 'opacity-50' : ''"
        aria-hidden="true"
      />
      <span class="min-w-0 flex-1">
        <span
          class="block truncate text-sm"
          :class="event.status === 'NOT_COMPLETED' ? 'line-through' : ''"
        >
          {{ event.title }}
        </span>
        <span
          v-if="event.location || event.status === 'PROVISIONAL'"
          class="block truncate text-xs text-muted-foreground"
        >
          <template v-if="event.status === 'PROVISIONAL'">provisorisch</template>
          <template v-if="event.status === 'PROVISIONAL' && event.location"> · </template>
          {{ event.location }}
        </span>
      </span>
    </button>
  </Card>
</template>
