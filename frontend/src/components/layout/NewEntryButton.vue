<script setup lang="ts">
import { Plus } from 'lucide-vue-next'
import { onBeforeUnmount, onMounted } from 'vue'
import Button from '@/components/ui/Button.vue'
import { injectDictation } from '@/composables/useDictation'
import { openNewEntry, registerEntryDefaults } from '@/composables/useNewEntry'
import type { NewEntryContext } from '@/lib/new-entry'

/**
 * Der Knopf «+ Neu» in den Kopfzeilen (`docs/spec-erfassen.md`, 3.1, 5.4
 * und 20).
 *
 * Öffnet das Fenster «Neu erfassen» **immer mit dem Diktat**; die Formulare
 * stehen dort unter «Manuell». Die Ansicht gibt nur ihren Kontext mit
 * (Tag-Filter, Anker-Tag des Kalenders), den ein Formular unter «Manuell»
 * übernimmt. Der Kontext wird beim Klick gelesen, nicht beim Einhängen: wer
 * im Kalender weiterblättert, bekommt den neuen Anker. Liegt eine Prüfliste
 * bereit, trägt der Knopf einen Punkt.
 *
 * Auf dem Handy (unter `md`) ausgeblendet: Dort führt der runde Knopf auf
 * die Seite `/erfassen`. Eingehängt bleibt der Knopf trotzdem, denn er
 * meldet den Kontext seiner Ansicht für den runden Knopf an.
 */
const props = defineProps<{
  context?: NewEntryContext
}>()

const dictation = injectDictation()

function currentContext(): NewEntryContext {
  return props.context ?? {}
}

let unregister: (() => void) | null = null
onMounted(() => {
  unregister = registerEntryDefaults(currentContext)
})
onBeforeUnmount(() => unregister?.())

function open(): void {
  openNewEntry('dictation', currentContext())
}
</script>

<template>
  <Button
    size="sm"
    class="relative max-md:hidden"
    :aria-label="
      dictation.hasCards.value ? 'Neu erfassen, Diktat bereit zur Prüfung' : 'Neu erfassen'
    "
    aria-haspopup="dialog"
    title="Neu erfassen"
    data-testid="new-entry"
    @click="open"
  >
    <Plus class="size-4" aria-hidden="true" />
    <span>Neu</span>
    <!-- Eine offene Prüfliste wartet. -->
    <span
      v-if="dictation.hasCards.value"
      class="absolute -right-1 -top-1 size-2.5 rounded-full bg-destructive ring-2 ring-background"
      aria-hidden="true"
      data-testid="new-entry-dot"
    />
  </Button>
</template>
