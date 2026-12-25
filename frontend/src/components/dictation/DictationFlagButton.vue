<script setup lang="ts">
import { DICTATION_SAMPLE_NOTE_MAX_CHARS } from '@planner/shared'
import { computed, nextTick, ref, useId } from 'vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { useKeepAboveKeyboard } from '@/composables/useKeepAboveKeyboard'
import { finePointer } from '@/composables/useModalFocus'

/**
 * «Schlecht erkannt – aufbewahren» für einen Text der Prüfliste. Der erste
 * Tipp merkt ihn vor, auch wenn das Aufbewahren in den Einstellungen
 * ausgeschaltet ist; die Notiz ist eine freiwillige Ergänzung und gilt beim
 * Tippen. Gespeichert wird erst am Ende (übernommen, verworfen oder neu
 * aufgeteilt), damit auch die Korrekturen dabei sind.
 */
defineProps<{ flagged: { note: string | null } | null; disabled: boolean }>()
const emit = defineEmits<{ change: [flagged: { note: string | null } | null] }>()

const id = useId()
const flagButton = ref<{ $el: HTMLElement } | null>(null)
const undoButton = ref<{ $el: HTMLElement } | null>(null)
const noteField = ref<{ $el: HTMLElement } | null>(null)
useKeepAboveKeyboard(
  computed(() => noteField.value?.$el ?? null),
  computed(() => undoButton.value?.$el ?? null),
)

/** Am Telefon nicht ins Notizfeld: Die Tastatur ginge ungefragt auf. */
function flag(): void {
  emit('change', { note: null })
  void nextTick(() => (finePointer() ? noteField : undoButton).value?.$el.focus())
}

function unflag(): void {
  emit('change', null)
  void nextTick(() => flagButton.value?.$el.focus())
}

/** Eingabe und Escape verlassen nur das Feld; Escape schlösse sonst die ganze Erfassung. */
const leaveNote = () => undoButton.value?.$el.focus()
</script>

<template>
  <div v-if="flagged" class="w-full space-y-2 rounded-md border p-3">
    <p class="text-sm" role="status">Wird am Schluss als «schlecht erkannt» aufbewahrt.</p>
    <label :for="id" class="block text-sm">Was war falsch? (freiwillig)</label>
    <Input
      :id="id"
      ref="noteField"
      :model-value="flagged.note ?? ''"
      :maxlength="DICTATION_SAMPLE_NOTE_MAX_CHARS"
      :disabled="disabled"
      autocomplete="off"
      @update:model-value="emit('change', { note: $event || null })"
      @keydown.enter.prevent="leaveNote"
      @keydown.esc.stop.prevent="leaveNote"
    />
    <Button ref="undoButton" size="sm" variant="ghost" :disabled="disabled" @click="unflag">
      Doch nicht
    </Button>
    <p class="text-xs text-muted-foreground">
      Text, Vorschlag und deine Korrekturen kommen auf deinen Server, auch wenn das Aufbewahren
      ausgeschaltet ist. Ansehen und löschen: Einstellungen, Erfassen.
    </p>
  </div>
  <Button
    v-else
    ref="flagButton"
    variant="ghost"
    size="sm"
    class="text-muted-foreground"
    :disabled="disabled"
    @click="flag"
  >
    Schlecht erkannt – aufbewahren
  </Button>
</template>
