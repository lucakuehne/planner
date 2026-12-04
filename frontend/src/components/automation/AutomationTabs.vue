<script setup lang="ts">
import { RouterLink } from 'vue-router'

/** Regeln und Protokoll — zwei Blicke auf dieselbe Automatisierung. */
const TABS = [
  { name: 'automatisierung-regeln', label: 'Regeln' },
  { name: 'automatisierung-protokoll', label: 'Protokoll' },
] as const
</script>

<template>
  <nav class="flex gap-1 border-b" aria-label="Automatisierung">
    <RouterLink
      v-for="tab in TABS"
      :key="tab.name"
      :to="{ name: tab.name }"
      class="-mb-px border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
      exact-active-class="!border-foreground !text-foreground"
    >
      {{ tab.label }}
    </RouterLink>
  </nav>
</template>
