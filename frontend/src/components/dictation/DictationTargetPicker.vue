<script setup lang="ts">
import type { DictationTargetCandidate } from '@planner/shared'
import { computed, useId } from 'vue'
import { targetDetails } from '@/lib/dictation-review'

/**
 * Welcher bestehende Eintrag gemeint ist (`docs/spec-diktat-aendern.md`,
 * 10.1): eine Radio-Gruppe mit den Kandidaten der Suche, je mit ihrer
 * Kurzbezeichnung, bei gleich lautenden mit dem, was sie unterscheidet.
 * Trefferfläche mindestens 44 px.
 */
const props = defineProps<{
  candidates: DictationTargetCandidate[]
  selected: string | null
}>()
const emit = defineEmits<{ choose: [string] }>()
const name = useId()
const details = computed(() => targetDetails(props.candidates))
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
      <span class="min-w-0 py-1 break-words">
        {{ candidate.label }}
        <span v-if="details.has(candidate.entityId)" class="block text-xs text-muted-foreground">
          {{ details.get(candidate.entityId) }}
        </span>
      </span>
    </label>
  </div>
</template>
