<script setup lang="ts">
import { computed } from 'vue'
import { injectDictation } from '@/composables/useDictation'
import DictationCapture from './DictationCapture.vue'
import DictationReview from './DictationReview.vue'

/**
 * Der Inhalt des Diktats, gleich in welcher Oberfläche
 * (`docs/spec-diktat-geraete-stufe2.md`, B.8): mit Karten die Prüfliste,
 * sonst die wartenden Texte in der Reihenfolge des Diktierens und darunter
 * das Feld für den Text.
 *
 * Das Feld ist ausgeblendet, solange die Oberfläche sichtbar auf einen Text
 * wartet («Wird aufgeteilt …»): So springt die Tastatur nicht, wenn die
 * Prüfliste erscheint. Es gibt höchstens einen Text im Feld (`DRAFT`); ohne
 * ihn entsteht er mit dem ersten Zeichen (dieselbe Instanz des Felds, ohne
 * `key`, damit der Fokus beim ersten Zeichen bleibt).
 *
 * Das Fenster «Neu erfassen» (`layout="dialog"`, ab `md`) und die Seite
 * `/erfassen` (`layout="page"`, Handy) benutzen den Baustein
 * (`docs/spec-erfassen.md`, 11.1): Im Fenster hat er eine feste Höhe, und
 * die Liste scrollt innen; auf der Seite scrollt das Dokument, ohne innere
 * Scrollbereiche.
 *
 * `close`: Abbrechen beim Warten («Wird aufgeteilt …»). `done`: die
 * Prüfliste ist übernommen und geschlossen. `split`: ein Text ging ans
 * Aufteilen (zählt als «zuletzt genutzt»).
 */
const props = withDefaults(defineProps<{ layout?: 'dialog' | 'page' }>(), { layout: 'dialog' })
const emit = defineEmits<{ close: []; done: []; split: [] }>()

const dictation = injectDictation()

/** Wartende Texte und ein im Hintergrund zurückgekehrter, in Reihenfolge. */
const listed = computed(() => dictation.listedSections.value)
const waiting = computed(() => dictation.awaiting.value.size > 0)
const onPage = computed(() => props.layout === 'page')
</script>

<template>
  <DictationReview
    v-if="dictation.hasCards.value"
    :layout="props.layout"
    @close="emit('done')"
    @split="emit('split')"
  />
  <div v-else class="flex min-h-0 flex-1 flex-col gap-3">
    <!--
      Im Fenster darf die Liste schrumpfen und scrollt dann; das Feld darunter
      hat ein Mindestmass. Auf der Seite scrollt das Dokument.
    -->
    <div
      v-if="listed.length > 0"
      class="space-y-3"
      :class="
        !onPage && ['min-h-0 shrink overflow-y-auto overscroll-contain', !waiting && 'max-h-[45%]']
      "
    >
      <DictationCapture
        v-for="section in listed"
        :key="section.sectionId"
        :section="section"
        compact
        removable
        @cancel="emit('close')"
        @split="emit('split')"
      />
    </div>
    <DictationCapture
      v-if="!waiting"
      :section="dictation.draftSection.value"
      :layout="props.layout"
      @cancel="emit('close')"
      @split="emit('split')"
    />
  </div>
</template>
