<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ENTRY_LABELS, entryTabId as tabId, kindForKey, type EntryKind } from '@/lib/new-entry'

/**
 * Der Art-Umschalter von «Neu erfassen»: Diktat · Termin · Aufgabe ·
 * Besorgung · Sendung (`docs/spec-erfassen.md`, 5.2). Ohne eingerichtetes
 * Diktat (und ohne Text oder Karten) vier Reiter.
 *
 * Reiter nach dem Muster «Tabs» mit **manueller Aktivierung**: Tab erreicht
 * nur einen Reiter, die Pfeiltasten bewegen nur den Fokus (umlaufend über
 * die sichtbaren, `Home` und `End` an die Enden), gewechselt wird erst mit
 * Enter, Leertaste oder Klick. Ein Wechsel tauscht den Inhalt aus, und
 * ausser dem Titel geht dabei alles verloren — eine versehentliche
 * Pfeiltaste soll das nicht auslösen.
 *
 * Während ein Formular speichert oder das Diktat übernimmt, ist der
 * Umschalter gesperrt: ein Wechsel hängte das Formular aus, bevor es
 * «gespeichert» und «schliessen» melden kann.
 *
 * Bewusst als Reiter mit Unterstrich und nicht als Segmente: In der Sendung
 * steht darunter die Auswahl «Art der Sendung», und zwei gleich aussehende
 * Auswahlen übereinander wären eine zu viel. Unter 360 px Breite in zwei
 * Zeilen; unter `sm` mit 13 px Schrift und schmalem Rand, damit «Besorgung»
 * bei 360 bis 390 px in einen Fünftel passt.
 *
 * `panelId`: Id des Inhalts (`role="tabpanel"`); die Reiter zeigen mit
 * `aria-controls` darauf, der Inhalt mit `aria-labelledby` auf den gewählten
 * Reiter (`tabId`).
 */
const props = defineProps<{
  modelValue: EntryKind
  panelId: string
  /** Die sichtbaren Arten, in der Reihenfolge von `ENTRY_KINDS`. */
  kinds: readonly EntryKind[]
  disabled?: boolean
}>()
const emit = defineEmits<{
  /** `keyboard`: mit Enter oder Leertaste gewählt (dann bleibt der Fokus im Umschalter). */
  select: [kind: EntryKind, keyboard: boolean]
}>()

const root = ref<HTMLElement | null>(null)
const buttons = new Map<EntryKind, HTMLButtonElement>()

/** Der Reiter mit `tabindex="0"`: der gewählte, solange die Pfeiltasten ihn nicht weiterrücken. */
const focusable = ref<EntryKind>(props.modelValue)
watch(
  () => props.modelValue,
  (kind) => {
    focusable.value = kind
  },
)

const grid = computed(() =>
  props.kinds.length >= 5
    ? 'grid-cols-3 min-[360px]:grid-cols-5'
    : 'grid-cols-2 min-[360px]:grid-cols-4',
)

function setButton(kind: EntryKind, element: unknown): void {
  if (element instanceof HTMLButtonElement) buttons.set(kind, element)
  else buttons.delete(kind)
}

function onClick(kind: EntryKind, event: MouseEvent): void {
  if (props.disabled || kind === props.modelValue) return
  // Enter und Leertaste lösen bei einem Knopf einen Klick mit `detail === 0` aus.
  emit('select', kind, event.detail === 0)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
  const next = kindForKey(focusable.value, event.key, props.kinds)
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
    class="grid border-b"
    :class="grid"
    role="tablist"
    aria-label="Was erfassen?"
    data-testid="new-entry-kinds"
    @keydown="onKeydown"
    @focusout="onFocusOut"
  >
    <button
      v-for="kind in kinds"
      :id="tabId(panelId, kind)"
      :key="kind"
      :ref="(element) => setButton(kind, element)"
      type="button"
      role="tab"
      :aria-controls="panelId"
      class="-mb-px h-11 border-b-2 px-0.5 text-[0.8125rem] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-60 sm:h-9 sm:px-2 sm:text-sm"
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
      {{ ENTRY_LABELS[kind] }}
    </button>
  </div>
</template>
