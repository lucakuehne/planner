<script setup lang="ts">
import { computed } from 'vue'
import type { StepsSummary } from '@/lib/steps'

/**
 * «Schritt 2/3: In den Trockner · ab 11:10» in Liste und Board. Wird es eng,
 * kürzt sich der Titel, nie die Uhrzeit.
 */
const props = defineProps<{ summary: StepsSummary }>()
const full = computed(() => [props.summary.text, props.summary.ready].filter(Boolean).join(' · '))
</script>

<template>
  <span class="flex min-w-0 max-w-full" :title="full">
    <span class="truncate">{{ summary.text }}</span>
    <span v-if="summary.ready" class="shrink-0 whitespace-pre"> · {{ summary.ready }}</span>
  </span>
</template>
