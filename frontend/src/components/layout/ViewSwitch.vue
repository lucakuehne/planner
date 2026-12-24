<script setup lang="ts">
import { computed, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { useMediaQuery } from '@/composables/useMediaQuery'
import { useViewPreference } from '@/composables/useViewPreference'
import { VIEW_LABELS, viewsShownOn, type Area } from '@/router/routes'

/**
 * Umschalter zwischen den Ansichten eines Bereichs.
 *
 * Die Regel, die er verkörpert: **Ansicht umschalten behält den Filter,
 * Bereich wechseln setzt ihn zurück.** Deshalb reicht jeder Eintrag die
 * vollständige Abfrage durch — Suchtext, Tag, Sortierung und die typeigenen
 * Filter überleben den Wechsel, ohne dass jemand sie kopieren muss.
 *
 * `RouterLink` statt Knopf: so funktionieren Mittelklick und „in neuem Tab
 * öffnen", und die Markierung kommt aus der Route statt aus einem zweiten
 * Zustand, der mit ihr auseinanderlaufen könnte.
 *
 * Welche Ansichten ein Bereich hat, entscheidet `VIEWS_BY_AREA`. Hat er nur
 * eine, erscheint der Umschalter gar nicht — ein einzelner, immer gedrückter
 * Knopf ist kein Umschalter, sondern eine Behauptung, es gäbe eine Wahl.
 *
 * Auf dem Handy (unter `md`) fehlen die Ansichten aus `NARROW_HIDDEN_VIEWS`
 * (das Kanban der Aufgaben).
 */
const props = defineProps<{ art: Area }>()

const route = useRoute()
const preference = useViewPreference()

const narrow = useMediaQuery('(max-width: 767px)')
const views = computed(() => viewsShownOn(props.art, narrow.value))

// Gelernt wird aus der Route, nicht aus dem Klick — dann merkt sich der
// Bereich auch, was über ein Lesezeichen oder eine getippte Adresse kam.
watch(
  () => route.meta.ansicht,
  (ansicht) => {
    if (ansicht && route.meta.art === props.art) preference.remember(props.art, ansicht)
  },
  { immediate: true },
)
</script>

<template>
  <div v-if="views.length > 1" class="flex rounded-md border p-0.5 text-sm">
    <RouterLink
      v-for="option in views"
      :key="option"
      :to="{ name: `${art}-${option}`, query: route.query }"
      class="rounded px-3 py-1 max-md:flex max-md:min-h-10 max-md:items-center"
      :class="route.meta.ansicht === option ? 'bg-accent font-medium' : 'text-muted-foreground'"
      :aria-current="route.meta.ansicht === option ? 'page' : undefined"
    >
      {{ VIEW_LABELS[option] }}
    </RouterLink>
  </div>
</template>
