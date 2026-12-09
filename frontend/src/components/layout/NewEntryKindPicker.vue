<script setup lang="ts">
import { ref, watch } from 'vue'
import { NEW_ENTRY_KINDS, NEW_ENTRY_LABELS, kindForKey, type NewEntryKind } from '@/lib/new-entry'

/**
 * Der Art-Umschalter im Fenster «Neu erfassen»: Termin · Aufgabe ·
 * Besorgung · Sendung.
 *
 * Reiter nach dem Muster «Tabs» mit **manueller Aktivierung**: Tab erreicht
 * nur einen Reiter, die Pfeiltasten bewegen nur den Fokus (umlaufend, `Home`
 * und `End` an die Enden), gewechselt wird erst mit Enter, Leertaste oder
 * Klick. Ein Wechsel tauscht das ganze Formular aus, und alles ausser dem
 * Titel geht dabei verloren — eine versehentliche Pfeiltaste soll das nicht
 * auslösen.
 *
 * Während der Dialog speichert, ist der Umschalter gesperrt: ein Wechsel
 * hängte den Dialog aus, bevor er «gespeichert» und «schliessen» melden
 * kann, und ein zweites Speichern legte den Eintrag doppelt an.
 *
 * Bewusst als Reiter mit Unterstrich und nicht als Segmente: In der Sendung
 * steht darunter die Auswahl «Art der Sendung», und zwei gleich aussehende
 * Auswahlen übereinander wären eine zu viel.
 */
const props = defineProps<{ modelValue: NewEntryKind; disabled?: boolean }>()
const emit = defineEmits<{
  /** `keyboard`: mit Enter oder Leertaste gewählt (dann bleibt der Fokus im Umschalter). */
  select: [kind: NewEntryKind, keyboard: boolean]
}>()

const root = ref<HTMLElement | null>(null)
const buttons = new Map<NewEntryKind, HTMLButtonElement>()

/** Der Reiter mit `tabindex="0"`: der gewählte, solange die Pfeiltasten ihn nicht weiterrücken. */
const focusable = ref<NewEntryKind>(props.modelValue)
watch(
  () => props.modelValue,
  (kind) => {
    focusable.value = kind
  },
)

function setButton(kind: NewEntryKind, element: unknown): void {
  if (element instanceof HTMLButtonElement) buttons.set(kind, element)
  else buttons.delete(kind)
}

function onClick(kind: NewEntryKind, event: MouseEvent): void {
  if (props.disabled || kind === props.modelValue) return
  // Enter und Leertaste lösen bei einem Knopf einen Klick mit `detail === 0` aus.
  emit('select', kind, event.detail === 0)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
  const next = kindForKey(focusable.value, event.key)
  if (!next) return
  event.preventDefault()
  focusable.value = next
  buttons.get(next)?.focus()
}

/** Verlässt der Fokus den Umschalter, ist wieder der gewählte Reiter das Tab-Ziel. */
function onFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget
  if (next instanceof Node && root.value?.contains(next)) return
  focusable.value = props.modelValue
}

/** Setzt den Fokus auf den gewählten Reiter. */
function focusSelected(): void {
  focusable.value = props.modelValue
  buttons.get(props.modelValue)?.focus()
}

defineExpose({ focusSelected, element: root })
</script>

<template>
  <div
    ref="root"
    class="grid grid-cols-2 border-b min-[360px]:grid-cols-4"
    role="tablist"
    aria-label="Was erfassen?"
    data-testid="new-entry-kinds"
    @keydown="onKeydown"
    @focusout="onFocusOut"
  >
    <button
      v-for="kind in NEW_ENTRY_KINDS"
      :key="kind"
      :ref="(element) => setButton(kind, element)"
      type="button"
      role="tab"
      class="-mb-px h-11 border-b-2 px-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-60 sm:h-9"
      :class="
        kind === modelValue
          ? 'border-primary font-medium text-foreground'
          : 'border-transparent text-muted-foreground hover:text-foreground'
      "
      :aria-selected="kind === modelValue"
      :aria-disabled="disabled && kind !== modelValue ? 'true' : undefined"
      :tabindex="kind === focusable ? 0 : -1"
      :data-testid="`new-entry-kind-${kind}`"
      @click="onClick(kind, $event)"
    >
      {{ NEW_ENTRY_LABELS[kind] }}
    </button>
  </div>
</template>
