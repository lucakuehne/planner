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
 * Das Blatt der Schnellerfassung (Telefon) und der Dialog (breites Layout,
 * A.1) benutzen den Baustein; `layout` geht an das grosse Feld.
 */
const props = withDefaults(defineProps<{ layout?: 'sheet' | 'dialog' }>(), { layout: 'sheet' })
const emit = defineEmits<{ close: [] }>()

const dictation = injectDictation()

/** Wartende Texte und ein im Hintergrund zurückgekehrter, in Reihenfolge. */
const listed = computed(() => dictation.listedSections.value)
const waiting = computed(() => dictation.awaiting.value.size > 0)
</script>

<template>
  <DictationReview v-if="dictation.hasCards.value" @close="emit('close')" />
  <div v-else class="flex min-h-0 flex-1 flex-col gap-3">
    <!--
      Die Liste darf schrumpfen und scrollt dann: Im Blatt (nur `maxHeight`)
      wirkt eine Prozentgrenze nicht, das Feld darunter hat ein Mindestmass.
    -->
    <div
      v-if="listed.length > 0"
      class="min-h-0 shrink space-y-3 overflow-y-auto overscroll-contain"
      :class="!waiting && 'max-h-[45%]'"
    >
      <DictationCapture
        v-for="section in listed"
        :key="section.sectionId"
        :section="section"
        compact
        removable
        @cancel="emit('close')"
      />
    </div>
    <DictationCapture
      v-if="!waiting"
      :section="dictation.draftSection.value"
      :layout="props.layout"
      @cancel="emit('close')"
    />
  </div>
</template>
