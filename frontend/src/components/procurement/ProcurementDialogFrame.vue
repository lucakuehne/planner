<script lang="ts">
/*
 * Nur der zuletzt geöffnete Rahmen reagiert auf Escape — sonst schlösse ein
 * Druck den Folge-Dialog und den darunter gleich mit. Modulweit, also über
 * alle Rahmen hinweg.
 */
const stack: symbol[] = []
</script>

<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useModalFocus } from '@/composables/useModalFocus'

/**
 * Der Rahmen aller Besorgen-Dialoge.
 *
 * Wie Aufgaben- und Termindialog: auf dem Telefon füllt er den Bildschirm
 * (Schliessen oben, wo man es sucht), auf dem Desktop schwebt er mittig.
 * `stacked` hebt einen Folge-Dialog («Liegt bereit …» aus der Sendung) über
 * den ersten. Escape schliesst den obersten.
 */
const props = defineProps<{
  title: string
  /** Kleine Zeile unter dem Titel. */
  subtitle?: string
  stacked?: boolean
  /** Schmal für kurze Rückfragen. */
  narrow?: boolean
  testid?: string
  /**
   * Ein Dialog ausserhalb dieser Rahmen liegt darüber (Aufgabe oder Termin
   * aus der Sendung): Escape gehört dann ihm. Er steht nicht auf dem Stapel,
   * und ohne diese Sperre schlösse Escape die Sendung — und mit ihr den
   * Dialog darüber samt ungespeicherter Änderungen.
   */
  blocked?: boolean
}>()
const emit = defineEmits<{ close: [] }>()

const token = Symbol('dialog')

/** Fokus hinein beim Öffnen, Tab im Kreis (nur im obersten Rahmen), zurück beim Schliessen. */
const dialogRoot = ref<HTMLElement | null>(null)
useModalFocus(dialogRoot)

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape' && !props.blocked && stack[stack.length - 1] === token) {
    event.stopPropagation()
    emit('close')
  }
}

onMounted(() => {
  stack.push(token)
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  const index = stack.indexOf(token)
  if (index >= 0) stack.splice(index, 1)
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div
    ref="dialogRoot"
    class="fixed inset-0 flex items-end justify-center bg-black/40 focus:outline-none sm:items-center sm:p-4"
    :class="props.stacked ? 'z-[55]' : 'z-50'"
    role="dialog"
    aria-modal="true"
    tabindex="-1"
    :aria-label="title"
    :data-testid="testid"
    @click.self="emit('close')"
  >
    <div
      class="flex max-h-dvh w-full flex-col overflow-hidden rounded-t-xl border bg-card shadow-lg sm:max-h-[90dvh] sm:rounded-xl"
      :class="
        narrow
          ? 'max-w-md'
          : 'max-w-xl max-sm:h-dvh max-sm:max-w-none max-sm:rounded-none max-sm:border-0'
      "
    >
      <header class="flex items-start gap-2 border-b px-4 py-3 sm:px-6">
        <div class="min-w-0 flex-1">
          <h2 class="text-lg font-semibold leading-tight">{{ title }}</h2>
          <p v-if="subtitle" class="mt-0.5 truncate text-sm text-muted-foreground">
            {{ subtitle }}
          </p>
        </div>
        <button
          type="button"
          class="-mr-2 flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent sm:size-9"
          aria-label="Schliessen"
          @click="emit('close')"
        >
          <X class="size-5" aria-hidden="true" />
        </button>
      </header>
      <!-- Der Art-Umschalter des Fensters «Neu erfassen»: fest über dem scrollenden Inhalt. -->
      <div v-if="$slots.kopf" class="px-4 pt-3 sm:px-6">
        <slot name="kopf" />
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        <slot />
      </div>
      <footer
        v-if="$slots.footer"
        class="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6"
      >
        <slot name="footer" />
      </footer>
    </div>
  </div>
</template>
