<script setup lang="ts">
import { ref, watch } from 'vue'
import { ENTRY_LABELS, entryTabId as tabId, kindForKey, type EntryTab } from '@/lib/new-entry'

/**
 * Die Reiter von «Neu erfassen»: **Diktat · Manuell**
 * (`docs/spec-erfassen.md`, 5.2 und 20). Das Diktat steht zuerst und ist
 * die Vorgabe; «Manuell» führt zur Auswahl Termin · Aufgabe · Besorgung ·
 * Sendung (`ManualKindChooser`) und von dort ins Formular. Ohne
 * eingerichtetes Diktat (und ohne Text oder Karten) blendet die Oberfläche
 * die Reiter ganz aus und zeigt gleich die Auswahl.
 *
 * Bewusst schlicht: zwei kurze Reiter links mit Unterstrich, nicht über die
 * ganze Breite gestreckt — die Formulare sollen nicht mehr gleich laut
 * auftreten wie das Diktat.
 *
 * Reiter nach dem Muster «Tabs» mit **manueller Aktivierung**: Tab erreicht
 * nur einen Reiter, die Pfeiltasten bewegen nur den Fokus (umlaufend,
 * `Home` und `End` an die Enden), gewechselt wird erst mit Enter,
 * Leertaste oder Klick. Ein Wechsel tauscht den Inhalt aus, und ausser dem
 * Titel geht dabei alles verloren — eine versehentliche Pfeiltaste soll das
 * nicht auslösen.
 *
 * Während ein Formular speichert oder das Diktat übernimmt, ist der
 * Umschalter gesperrt: ein Wechsel hängte das Formular aus, bevor es
 * «gespeichert» und «schliessen» melden kann.
 *
 * `panelId`: Id des Inhalts (`role="tabpanel"`); die Reiter zeigen mit
 * `aria-controls` darauf, der Inhalt mit `aria-labelledby` auf den gewählten
 * Reiter (`tabId`).
 */
const props = defineProps<{
  modelValue: EntryTab
  panelId: string
  /** Die sichtbaren Reiter, in der Reihenfolge von `ENTRY_TABS`. */
  tabs: readonly EntryTab[]
  disabled?: boolean
}>()
const emit = defineEmits<{
  /** `keyboard`: mit Enter oder Leertaste gewählt (dann bleibt der Fokus im Umschalter). */
  select: [tab: EntryTab, keyboard: boolean]
}>()

const root = ref<HTMLElement | null>(null)
const buttons = new Map<EntryTab, HTMLButtonElement>()

/** Der Reiter mit `tabindex="0"`: der gewählte, solange die Pfeiltasten ihn nicht weiterrücken. */
const focusable = ref<EntryTab>(props.modelValue)
watch(
  () => props.modelValue,
  (tab) => {
    focusable.value = tab
  },
)

function setButton(tab: EntryTab, element: unknown): void {
  if (element instanceof HTMLButtonElement) buttons.set(tab, element)
  else buttons.delete(tab)
}

function onClick(tab: EntryTab, event: MouseEvent): void {
  if (props.disabled || tab === props.modelValue) return
  // Enter und Leertaste lösen bei einem Knopf einen Klick mit `detail === 0` aus.
  emit('select', tab, event.detail === 0)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
  const next = kindForKey(focusable.value, event.key, props.tabs)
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
    class="flex gap-4 border-b"
    role="tablist"
    aria-label="Wie erfassen?"
    data-testid="new-entry-kinds"
    @keydown="onKeydown"
    @focusout="onFocusOut"
  >
    <button
      v-for="tab in tabs"
      :id="tabId(panelId, tab)"
      :key="tab"
      :ref="(element) => setButton(tab, element)"
      type="button"
      role="tab"
      :aria-controls="panelId"
      class="-mb-px h-11 border-b-2 px-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-60 sm:h-9"
      :class="
        tab === modelValue
          ? 'border-primary font-medium text-foreground'
          : 'border-transparent text-muted-foreground hover:text-foreground'
      "
      :aria-selected="tab === modelValue"
      :aria-disabled="disabled && tab !== modelValue ? 'true' : undefined"
      :tabindex="tab === focusable ? 0 : -1"
      :data-testid="`new-entry-kind-${tab}`"
      @click="onClick(tab, $event)"
    >
      {{ ENTRY_LABELS[tab] }}
    </button>
  </div>
</template>
