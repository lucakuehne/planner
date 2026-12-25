<script setup lang="ts">
import type { DictationAsk } from '@planner/shared'
import { Check } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { askName, askOptionName } from '@/lib/dictation-review'
import { kindForKey } from '@/lib/new-entry'

/**
 * Eine Rückfrage auf einer Karte der Prüfliste (`docs/entwurf-rueckfragen.md`,
 * Stufe 1): eine **Frage** («Wie lange?», ohne Antwort bleibt die Karte
 * liegen) oder ruhiger ein **Wechsel** («Zeit 08:00 · 20:00», die Annahme ist
 * gewählt). Die gewählte Antwort bleibt stehen; ein zweiter Tipp korrigiert.
 *
 * Tab erreicht einen Knopf der Gruppe (den gewählten, sonst den ersten),
 * Pfeile, `Home` und `End` bewegen nur den Fokus, Enter oder Leertaste wählt,
 * wie bei den Reitern (`NewEntryKindPicker`). «andere» steht ausserhalb der
 * Gruppe: Es öffnet das Feld in der Karte.
 */
const props = defineProps<{
  ask: DictationAsk
  cardTitle: string
  disabled?: boolean
}>()
const emit = defineEmits<{ answer: [value: string]; other: [] }>()

const isQuestion = computed(() => props.ask.type === 'QUESTION')
const values = computed(() => props.ask.options.map((option) => option.value))
const chosen = computed(() => props.ask.options.find((option) => option.selected)?.value)

const root = ref<HTMLElement | null>(null)
/** Der Knopf mit `tabindex="0"`. */
const focusable = ref<string | undefined>()
watch(
  [chosen, values],
  () => {
    focusable.value = chosen.value ?? values.value[0]
  },
  { immediate: true },
)

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
  const next = kindForKey(focusable.value ?? '', event.key, values.value)
  if (next === null) return
  event.preventDefault()
  focusable.value = next
  root.value?.querySelectorAll<HTMLElement>('[role="radio"]')[values.value.indexOf(next)]?.focus()
}

/** Verlässt der Fokus die Gruppe, ist wieder der gewählte Knopf das Tab-Ziel. */
function onFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget
  if (next instanceof Node && root.value?.contains(next)) return
  focusable.value = chosen.value ?? values.value[0]
}

const BUTTON =
  'inline-flex min-h-11 min-w-11 max-w-full items-center justify-center gap-1 rounded-md border px-3 py-1 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'
</script>

<template>
  <div
    class="flex gap-x-3 gap-y-1.5"
    :class="isQuestion ? 'flex-col sm:flex-row sm:items-center' : 'items-center'"
    :data-ask="ask.id"
    :data-ask-open="isQuestion && !ask.answered ? '' : undefined"
    data-testid="dictation-question"
  >
    <span
      :class="
        isQuestion
          ? 'min-w-0 break-words text-sm font-medium'
          : 'shrink-0 text-xs text-muted-foreground'
      "
      aria-hidden="true"
      >{{ ask.text }}</span
    >
    <div class="flex min-w-0 flex-wrap gap-1.5">
      <div
        ref="root"
        class="flex min-w-0 flex-wrap gap-1.5"
        role="radiogroup"
        :aria-label="askName(cardTitle, ask)"
        @keydown="onKeydown"
        @focusout="onFocusOut"
      >
        <button
          v-for="option in ask.options"
          :key="option.value"
          type="button"
          role="radio"
          :aria-checked="option.selected"
          :aria-label="askOptionName(ask, option.value)"
          :tabindex="option.value === focusable ? 0 : -1"
          :disabled="disabled"
          :data-ask-value="option.value"
          :class="[
            BUTTON,
            option.selected
              ? 'border-primary bg-primary/10 font-medium'
              : isQuestion
                ? 'border-input bg-background hover:bg-accent'
                : 'border-border hover:bg-accent',
          ]"
          @click="emit('answer', option.value)"
        >
          <Check v-if="option.selected" class="size-4 shrink-0" aria-hidden="true" />
          <span class="min-w-0 break-words">{{ option.label }}</span>
        </button>
      </div>
      <button
        v-if="ask.other"
        type="button"
        :class="[BUTTON, 'border-dashed border-input text-muted-foreground hover:bg-accent']"
        :disabled="disabled"
        @click="emit('other')"
      >
        andere
      </button>
    </div>
  </div>
</template>
