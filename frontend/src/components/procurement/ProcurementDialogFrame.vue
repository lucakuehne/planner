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
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useModalFocus } from '@/composables/useModalFocus'
import { useViewportFit } from '@/composables/useViewportFit'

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
  /**
   * Eingebettet in «Neu erfassen» (`docs/spec-erfassen.md`, 7.1): ein
   * einfaches `div` im Fluss, ohne Kopf, eigene Fokusfalle, Escape und
   * eigenes Scrollen; der Fuss steht unter dem Formular.
   */
  embedded?: boolean
}>()
const emit = defineEmits<{ close: [] }>()

const token = Symbol('dialog')

/** Fokus hinein beim Öffnen, Tab im Kreis (nur im obersten Rahmen), zurück beim Schliessen. */
const dialogRoot = ref<HTMLElement | null>(null)
useModalFocus(dialogRoot, { open: () => !props.embedded })

/** Auf dem Telefon bei offener Tastatur: der Rahmen endet über der Tastatur. */
const viewportFit = useViewportFit()
const fitted = computed(() => (props.embedded || props.narrow ? undefined : viewportFit.value))

function onBackdropClick(): void {
  if (!props.embedded) emit('close')
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape' && !props.blocked && stack[stack.length - 1] === token) {
    event.stopPropagation()
    emit('close')
  }
}

onMounted(() => {
  // Eingebettet gehört Escape dem Fenster bzw. der Seite.
  if (props.embedded) return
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
  <!-- Eingebettet: ein einfaches `div` im Fluss (Fenster bzw. Seite haben Kopf und Scrollen). -->
  <div v-if="embedded" :data-testid="testid">
    <slot />
    <footer
      v-if="$slots.footer"
      class="mt-4 flex flex-wrap items-center justify-end gap-2 border-t pt-3"
    >
      <slot name="footer" />
    </footer>
  </div>
  <div
    v-else
    ref="dialogRoot"
    class="fixed inset-0 flex items-end justify-center bg-black/40 focus:outline-none sm:items-center sm:p-4"
    :class="props.stacked ? 'z-[55]' : 'z-50'"
    :style="fitted"
    role="dialog"
    aria-modal="true"
    tabindex="-1"
    :aria-label="title"
    :data-testid="testid"
    @click.self="onBackdropClick"
  >
    <div
      class="flex max-h-dvh w-full flex-col overflow-hidden rounded-t-xl border bg-card shadow-lg sm:max-h-[90dvh] sm:rounded-xl"
      :class="
        narrow
          ? 'max-w-md'
          : 'max-w-xl max-sm:h-dvh max-sm:max-w-none max-sm:rounded-none max-sm:border-0'
      "
      :style="fitted ? { height: '100%', maxHeight: '100%' } : undefined"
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

      <div class="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        <slot />
      </div>
      <!-- Mit offener Tastatur kein Abstand für den Home-Balken: die Tastatur liegt darunter. -->
      <footer
        v-if="$slots.footer"
        class="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3 sm:px-6"
        :class="fitted ? 'pb-3' : 'pb-[calc(0.75rem+env(safe-area-inset-bottom))]'"
      >
        <slot name="footer" />
      </footer>
    </div>
  </div>
</template>
