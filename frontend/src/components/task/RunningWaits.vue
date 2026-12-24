<script setup lang="ts">
import { runningWaitText, type RunningWait } from '@/lib/current-view'
import Card from '@/components/ui/Card.vue'

/**
 * Was gerade von selbst läuft («Wäsche waschen · läuft bis 11:10 · danach: In
 * den Trockner»): je Wartezeit eine ruhige Zeile auf «Aktuell», auf dem Handy
 * zweizeilig. Ohne `aria-live`: Die Zeit ändert sich jede Minute, das soll
 * niemand vorgelesen bekommen.
 */
defineProps<{ waits: RunningWait[]; now: Date }>()
const emit = defineEmits<{ open: [taskId: string] }>()
</script>

<template>
  <Card data-testid="running-waits">
    <button
      v-for="wait in waits"
      :key="wait.key"
      type="button"
      class="block w-full border-b px-4 py-2.5 text-left text-sm text-muted-foreground last:border-b-0 hover:bg-accent/50"
      @click="emit('open', wait.openId)"
    >
      <span class="break-words text-foreground max-md:block">{{ wait.title }}</span>
      <span class="max-md:hidden"> · </span>
      <span class="break-words">{{ runningWaitText(wait, now) }}</span>
    </button>
  </Card>
</template>
