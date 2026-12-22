<script setup lang="ts">
import NewEntryButton from '@/components/layout/NewEntryButton.vue'
import ViewSwitch from '@/components/layout/ViewSwitch.vue'
import type { TaskFilterState } from '@/composables/useTaskFilter'
import { AREA_LABELS } from '@/router/routes'

/**
 * Die Kopfzeile der Aufgabenansichten.
 *
 * Liste und Board unterscheiden sich in dem, was darunter steht, nicht in dem,
 * was darüber steht: derselbe Titel, derselbe Tag, derselbe
 * Ansichtsumschalter. Zweimal geschrieben würden die beiden mit der ersten
 * Änderung auseinanderdriften.
 */
const props = defineProps<{ state: TaskFilterState }>()

const { activeTag } = props.state
</script>

<template>
  <header class="mb-5 flex flex-wrap items-start justify-between gap-3">
    <div class="flex items-center gap-2.5">
      <span
        v-if="activeTag"
        class="size-3 rounded-full"
        :style="{ backgroundColor: activeTag.color }"
        aria-hidden="true"
      />
      <h1 class="text-2xl font-semibold tracking-tight">
        {{ activeTag ? `${activeTag.name} · ${AREA_LABELS.aufgaben}` : AREA_LABELS.aufgaben }}
      </h1>
    </div>

    <div class="flex items-center gap-2">
      <!-- Aufgaben und Termine trennt die Seitenleiste; hier wird nur noch die
           Darstellung gewechselt — der Filter bleibt dabei erhalten. -->
      <ViewSwitch art="aufgaben" />
      <!-- «+ Neu» öffnet das Diktat; der Tag-Filter geht mit (eine Aufgabe
           unter «Manuell» bekommt ihn), sonst verschwände sie gleich aus der
           Ansicht. -->
      <NewEntryButton :context="{ tagId: state.tagId.value || null }" />
    </div>
  </header>
</template>
