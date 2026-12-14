<script setup lang="ts">
import type { DictationTargetCandidate } from '@planner/shared'
import { useId } from 'vue'

/**
 * Welcher bestehende Eintrag gemeint ist (`docs/spec-diktat-aendern.md`,
 * 10.1): eine Radio-Gruppe mit den Kandidaten der Suche, je mit ihrer
 * Kurzbezeichnung. Trefferfläche mindestens 44 px.
 */
defineProps<{
  candidates: DictationTargetCandidate[]
  selected: string | null
}>()
const emit = defineEmits<{ choose: [string] }>()
const name = useId()
</script>

<template>
  <div role="radiogroup" aria-label="Welcher Eintrag?" class="space-y-1">
    <label
      v-for="candidate in candidates"
      :key="candidate.entityId"
      class="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-2 text-sm hover:bg-accent"
      :class="selected === candidate.entityId ? 'border-primary bg-primary/5' : ''"
    >
      <input
        type="radio"
        class="size-5 shrink-0"
        :name="name"
        :value="candidate.entityId"
        :checked="selected === candidate.entityId"
        @change="emit('choose', candidate.entityId)"
      />
      <span class="min-w-0 break-words">{{ candidate.label }}</span>
    </label>
  </div>
</template>
