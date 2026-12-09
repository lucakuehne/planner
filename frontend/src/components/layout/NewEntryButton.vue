<script setup lang="ts">
import { Plus } from 'lucide-vue-next'
import Button from '@/components/ui/Button.vue'
import { openNewEntry } from '@/composables/useNewEntry'
import type { NewEntryContext, NewEntryKind } from '@/lib/new-entry'

/**
 * Der Knopf «+ Neu» in den Kopfzeilen (`docs/spec-plus-neu.md`).
 *
 * Öffnet das Fenster «Neu erfassen» mit der Art, die zur Ansicht passt, und
 * dem, was die Ansicht mitgibt (Tag-Filter, Anker-Tag des Kalenders). Der
 * Kontext wird beim Klick gelesen, nicht beim Einhängen: wer im Kalender
 * weiterblättert, bekommt den neuen Anker.
 *
 * Unter `sm` steht nur das Plus (44 × 44 px); der zugängliche Name ist immer
 * «Neu erfassen» und beginnt mit dem sichtbaren Wort «Neu».
 */
const props = defineProps<{
  kind: NewEntryKind | 'zuletzt'
  context?: NewEntryContext
}>()

function open(): void {
  openNewEntry(props.kind, props.context ?? {})
}
</script>

<template>
  <Button
    size="sm"
    class="max-sm:w-11 max-sm:px-0"
    aria-label="Neu erfassen"
    aria-haspopup="dialog"
    title="Neu erfassen"
    data-testid="new-entry"
    @click="open"
  >
    <Plus class="size-4" aria-hidden="true" />
    <span class="max-sm:hidden">Neu</span>
  </Button>
</template>
