<script setup lang="ts">
import { Mic, Square } from 'lucide-vue-next'
import { computed } from 'vue'
import { formatClock, isBlockedVoiceState, type VoiceButtonState } from '@/lib/dictation-voice'

/**
 * Der Mikrofon-Knopf des Diktats (`docs/spec-diktat-stimme.md`, 2.2).
 * Tippen startet, nochmals tippen stoppt. Kein `aria-pressed`: Das Label
 * wechselt schon («Aufnahme starten» / «Aufnahme stoppen»), beides zusammen
 * liest sich widersprüchlich. Gesperrte Zustände und «Letzter
 * Text kommt …» sind `aria-disabled` statt `disabled`: Der Knopf bleibt
 * fokussierbar, damit der Fokus in der Fokusfalle nicht auf `body` fällt.
 *
 * Der Knopf ruft `preventDefault` nie (iOS schickt sonst kein `click`), und
 * das Starten geschieht im `click` selbst, synchron (AudioContext auf iOS).
 */
const props = defineProps<{
  state: VoiceButtonState
  /** Erfasster Ton der laufenden Aufnahme, in Sekunden. */
  seconds: number
  /** Id des Hinweises unter dem Feld (gesperrte Zustände). */
  describedBy?: string
}>()
const emit = defineEmits<{ press: [] }>()

const blocked = computed(() => isBlockedVoiceState(props.state))
const inert = computed(() => blocked.value || props.state === 'FINISHING')
const label = computed(() => {
  switch (props.state) {
    case 'STARTING':
      return 'Aufnahme abbrechen'
    case 'LISTENING':
      return 'Aufnahme stoppen'
    case 'FINISHING':
      return 'Letzter Text kommt …'
    case 'IDLE':
      return 'Aufnahme starten'
    default:
      return 'Mikrofon nicht verfügbar'
  }
})

function onClick(): void {
  if (inert.value) return
  emit('press')
}
</script>

<template>
  <button
    type="button"
    class="inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md border border-input bg-background px-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    :class="[
      blocked
        ? 'cursor-not-allowed text-muted-foreground opacity-60'
        : 'hover:bg-accent hover:text-accent-foreground',
      state === 'LISTENING' && 'border-destructive/60 text-destructive',
    ]"
    :aria-label="label"
    :title="label"
    :aria-disabled="inert || undefined"
    :aria-describedby="blocked ? describedBy : undefined"
    data-dictation-voice
    @click="onClick"
  >
    <span
      v-if="state === 'STARTING' || state === 'FINISHING'"
      class="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
      aria-hidden="true"
    />
    <template v-else-if="state === 'LISTENING'">
      <span
        class="size-2 rounded-full bg-destructive motion-safe:animate-pulse"
        aria-hidden="true"
      />
      <Square class="size-4 fill-current" aria-hidden="true" />
      <span class="tabular-nums" aria-hidden="true">{{ formatClock(seconds) }}</span>
    </template>
    <Mic v-else class="size-5" aria-hidden="true" />
  </button>
</template>
