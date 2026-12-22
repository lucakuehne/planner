<script setup lang="ts">
import { Plus } from 'lucide-vue-next'
import { injectDictation } from '@/composables/useDictation'
import { openFromDefaults } from '@/composables/useNewEntry'

/**
 * Der runde Knopf unten rechts auf dem Handy (unter `md`;
 * `docs/spec-erfassen.md`, 3.2 und 12): führt auf die Seite «Neu erfassen».
 * Sie beginnt immer mit dem Diktat (die Formulare stehen unter «Manuell»);
 * den Kontext (Tag-Filter, Kalenderanker) meldet die Ansicht an
 * (`NewEntryButton`). Der Tipp öffnet synchron, damit der
 * Fokus-Stellvertreter die Tastatur auf iOS öffnen kann.
 *
 * Liegt eine Prüfliste bereit, trägt er einen Punkt. Die `AppShell` zeigt
 * ihn nicht im Ladenmodus (dort liegt unten die feste Leiste mit «Einkauf
 * abschliessen») und nicht auf der Seite selbst.
 */
const dictation = injectDictation()
</script>

<template>
  <button
    type="button"
    class="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-4 z-30 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg md:hidden"
    :aria-label="
      dictation.hasCards.value ? 'Neu erfassen, Diktat bereit zur Prüfung' : 'Neu erfassen'
    "
    data-testid="capture-button"
    @click="openFromDefaults"
  >
    <Plus class="size-6" aria-hidden="true" />
    <!-- Eine offene Prüfliste wartet. -->
    <span
      v-if="dictation.hasCards.value"
      class="absolute right-1 top-1 size-3.5 rounded-full bg-destructive ring-2 ring-background"
      aria-hidden="true"
    />
  </button>
</template>
