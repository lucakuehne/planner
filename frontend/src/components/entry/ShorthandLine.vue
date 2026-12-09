<script setup lang="ts">
import type { ShopDto } from '@planner/shared'
import { ref } from 'vue'
import ShorthandPreview from '@/components/procurement/ShorthandPreview.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import type { ShorthandKind } from '@/lib/new-entry'

/**
 * Die Kurzschrift-Zeile für Aufgabe, Besorgung und Sendung
 * (`docs/spec-erfassen.md`, 6.1; aus der früheren Schnellerfassung).
 *
 * Eine Zeile, und es steht: Enter oder «Anlegen» legt direkt an. Bei
 * Besorgung und Sendung zeigt `ShorthandPreview`, was erkannt wurde. «Mehr
 * Felder» klappt das volle Formular auf, auch mit leerer Zeile («ausführlich
 * geht auch»); das Erkannte kommt mit.
 */
const props = defineProps<{
  kind: ShorthandKind
  shops: ShopDto[]
  error: string
  pending: boolean
  /** Die Id des Formularbereichs, den «Mehr Felder» aufklappt. */
  controls: string
}>()
const text = defineModel<string>({ required: true })
const emit = defineEmits<{ submit: []; expand: [] }>()

const PLACEHOLDERS: Record<ShorthandKind, string> = {
  task: 'Neue Aufgabe …',
  item: 'Milch 2l @coop bis fr',
  shipment: 'abholen @post bis 12.12.',
}
const FIELD_LABELS: Record<ShorthandKind, string> = {
  task: 'Titel der Aufgabe',
  item: 'Artikel in Kurzschrift',
  shipment: 'Sendung in Kurzschrift',
}

const root = ref<HTMLElement | null>(null)

/** Das Eingabefeld (für den ersten Fokus und nach «Weniger Felder»). */
function input(): HTMLInputElement | null {
  return root.value?.querySelector('input') ?? null
}

defineExpose({ input })

function submit(): void {
  if (!text.value.trim() || props.pending) return
  emit('submit')
}
</script>

<template>
  <form ref="root" class="space-y-3" data-testid="shorthand-line" @submit.prevent="submit">
    <Input
      v-model="text"
      :placeholder="PLACEHOLDERS[kind]"
      :aria-label="FIELD_LABELS[kind]"
      autocomplete="off"
    />
    <ShorthandPreview v-if="kind !== 'task'" :kind="kind" :text="text" :shops="shops" />
    <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
    <div class="flex gap-2">
      <Button
        type="button"
        variant="outline"
        class="flex-1"
        aria-expanded="false"
        :aria-controls="controls"
        :disabled="pending"
        data-testid="shorthand-expand"
        @click="emit('expand')"
      >
        Mehr Felder
      </Button>
      <Button type="submit" class="flex-1" :disabled="!text.trim()" :loading="pending">
        Anlegen
      </Button>
    </div>
  </form>
</template>
