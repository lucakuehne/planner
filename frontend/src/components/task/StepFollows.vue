<script setup lang="ts">
/**
 * Das Kästchen «nach vorherigem» eines Schritts, an der Aufgabe und in der
 * Prüfliste des Diktats dasselbe.
 */
defineProps<{ title: string; checked: boolean; disabled?: boolean }>()
const emit = defineEmits<{ change: [Event] }>()
</script>

<template>
  <label class="flex shrink-0 cursor-pointer items-center gap-2 py-0.5 pointer-coarse:min-h-11">
    <input
      type="checkbox"
      class="size-4 shrink-0"
      :checked="checked"
      :disabled="disabled"
      :aria-label="`${title}: nach vorherigem`"
      data-testid="step-follows"
      @change="emit('change', $event)"
    />
    nach vorherigem
  </label>
</template>
