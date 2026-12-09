<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { injectDictation } from '@/composables/useDictation'
import { registerDictationSurface } from '@/composables/useDictationSurface'
import { keyboardLikelyUp, useKeyboardInset } from '@/composables/useKeyboardInset'
import { useMediaQuery, WIDE_QUERY } from '@/composables/useMediaQuery'
import { topModalDialog, useModalFocus } from '@/composables/useModalFocus'
import { isOpenDialog } from '@/lib/focus-trap'
import { focusTarget } from '@/lib/quick-capture'
import DictationPanel from './DictationPanel.vue'

/**
 * Das Diktat im breiten Layout, ab `md` (Tablet, Computer;
 * `docs/spec-diktat-geraete-stufe2.md`, A.1 und A.2): ein Dialog in der
 * Mitte statt des Blatts der Schnellerfassung. Geöffnet über den Eintrag
 * «Diktat» in der Seitenleiste oder die Aktion einer Meldung
 * (`openDictation`). Inhalt wie im Blatt: `DictationPanel`, also dieselbe
 * Prüfliste, gleich über welchen Einstieg.
 *
 * - **Bleibt gerendert, auch geschlossen** (`inert`, unsichtbar): Auf dem
 *   iPad öffnet iOS die Tastatur nur, wenn der Fokus im Tipp-Ereignis selbst
 *   und synchron gesetzt wird. `open()` nimmt deshalb zuerst `inert` und die
 *   Unsichtbarkeit weg, setzt den Fokus und erst danach `open`.
 * - **Feste Höhe**, damit der Dialog beim Wechsel vom Feld zur Prüfliste
 *   nicht springt. Mit Bildschirmtastatur (iPad) steht er oben und passt
 *   sich dem sichtbaren Ausschnitt an.
 * - **Nicht teleportiert, `z-50` in `#app`:** Die Details-Dialoge und die
 *   Duplikat-Vorschau hängen am Ende von `body` und liegen darüber.
 * - **Escape** hängt, solange der Dialog offen ist, am Dokument: Es greift,
 *   wenn der Fokus im Dialog, in den Meldungen oder (nach einem Klick auf
 *   eine nicht fokussierbare Stelle, in Safari auch auf einen Knopf) auf
 *   `body` steht. Nie in einem anderen offenen Dialog darüber (Details,
 *   Duplikat-Vorschau), nie während einer Komposition.
 * - **Tab** läuft über `useModalFocus` im Kreis über den Dialog und die
 *   Aktionen der Meldungen («Rückgängig» nach «Verwerfen»), nur solange kein
 *   anderer Dialog darüber liegt. Fokus beim Öffnen und Schliessen setzt der
 *   Dialog selbst (synchron im Tipp, wegen iOS).
 * - Wechselt das Layout unter `md`, schliesst der Dialog; die Prüfliste
 *   bleibt im Datensatz, das Blatt übernimmt.
 */
const dictation = injectDictation()
const wide = useMediaQuery(WIDE_QUERY)
const { inset, viewportHeight, offsetTop } = useKeyboardInset()
const headingId = useId()

const open = ref(false)
const backdrop = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const heading = ref<HTMLElement | null>(null)
/** Wo der Fokus vor dem Öffnen war (meist der Eintrag «Diktat»). */
let returnFocus: HTMLElement | null = null
/** Ein Klick daneben schliesst nur, wenn er auch daneben begann (Text markieren). */
let pressedOnBackdrop = false

useModalFocus(panel, { open: () => open.value, initialFocus: false, returnFocus: false })

/**
 * Bildschirmtastatur offen (iPad): oben ausrichten, Höhe begrenzen. Erst ab
 * einer Schwelle: Zoom mit dem Trackpad, eine waagrechte Bildlaufleiste oder
 * eine Rundung bei 125 % Skalierung ergeben am Computer ein paar Pixel.
 */
const keyboardUp = computed(() => keyboardLikelyUp(inset.value))
const backdropStyle = computed(() =>
  keyboardUp.value ? { paddingTop: `${16 + offsetTop.value}px` } : undefined,
)
const panelStyle = computed(() =>
  keyboardUp.value && viewportHeight.value
    ? { height: `min(44rem, ${Math.max(0, viewportHeight.value - 32)}px)` }
    : undefined,
)

/** Ohne Karten ins Textfeld (Tastatur), mit Karten auf die Überschrift. */
function focusInitial(): void {
  const root = panel.value
  if (!root) return
  const field = dictation.hasCards.value ? null : focusTarget(root)
  ;(field ?? heading.value)?.focus()
}

/** Synchron im Tipp-Ereignis: erst sichtbar und fokussierbar, dann Fokus, dann `open`. */
function openDialog(): void {
  const root = backdrop.value
  if (!root) return
  if (!open.value) {
    const active = document.activeElement
    returnFocus = active instanceof HTMLElement && !root.contains(active) ? active : null
    document.addEventListener('keydown', onDocumentKeydown)
  }
  root.inert = false
  root.classList.remove('invisible')
  root.removeAttribute('aria-hidden')
  focusInitial()
  open.value = true
  void dictation.reopen()
}

function close(): void {
  if (!open.value) return
  open.value = false
  // Eine laufende Aufnahme sauber beenden; ihr Text landet trotzdem im Abschnitt.
  dictation.voice.stop()
  document.removeEventListener('keydown', onDocumentKeydown)
  const active = document.activeElement
  if (active instanceof HTMLElement && backdrop.value?.contains(active)) active.blur()
  void dictation.flush()
  const target = returnFocus
  returnFocus = null
  // Über eine Meldung geöffnet, ist ihr Knopf inzwischen weg: dann zum
  // Eintrag «Diktat» in der Seitenleiste.
  const fallback = document.querySelector<HTMLElement>('[data-dictation-entry]')
  ;(target?.isConnected ? target : fallback)?.focus()
}

// Unter `md` übernimmt das Blatt; der Dialog ist dann nicht gerendert.
watch(wide, (isWide) => {
  if (isWide || !open.value) return
  open.value = false
  dictation.voice.stop()
  document.removeEventListener('keydown', onDocumentKeydown)
  returnFocus = null
  void dictation.flush()
})

/**
 * Verschwindet das fokussierte Element (das Feld beim Warten, die Prüfliste
 * nach dem Aufteilen), bleibt der Fokus im Dialog: auf der Überschrift.
 */
watch(
  () => [dictation.hasCards.value, dictation.awaiting.value.size > 0],
  async () => {
    if (!open.value) return
    await nextTick()
    const active = document.activeElement
    if (!active || active === document.body) heading.value?.focus()
  },
)

/**
 * Der oberste offene andere Dialog über diesem (Details, Duplikat-Vorschau),
 * sonst `null`. Geschlossen gerenderte (das Blatt der Schnellerfassung)
 * zählen nicht.
 */
function coveringDialog(): Element | null {
  const root = backdrop.value
  const top = topModalDialog()
  if (!root || !top || root.contains(top)) return null
  return top
}

/**
 * Escape am Dokument, solange offen. Steht der Fokus in einem anderen
 * offenen Dialog (Details, Duplikat-Vorschau), gehört die Taste ihm.
 */
function onDocumentKeydown(event: KeyboardEvent): void {
  if (!open.value || event.defaultPrevented || event.key !== 'Escape') return
  const root = backdrop.value
  const target = event.target
  if (!root || !(target instanceof Element)) return
  const inOther = Array.from(document.querySelectorAll('[role="dialog"]')).some(
    (dialog) => !root.contains(dialog) && dialog.contains(target) && isOpenDialog(dialog),
  )
  if (inOther) return
  const inNotices = document.querySelector('[data-notice-region]')?.contains(target) ?? false
  if (!root.contains(target) && target !== document.body && !inNotices) return
  // Während einer Komposition bricht Escape die Eingabemethode ab, nicht den Dialog.
  if (event.isComposing || coveringDialog()) return
  event.preventDefault()
  close()
}

function onBackdropPointerDown(event: PointerEvent): void {
  pressedOnBackdrop = event.target === event.currentTarget
}

function onBackdropClick(event: MouseEvent): void {
  if (event.target === event.currentTarget && pressedOnBackdrop) close()
  pressedOnBackdrop = false
}

// Die Warteschlange meldet ihr Ergebnis nur, wenn das Diktat nicht offen ist.
const unregisterSurface = registerDictationSurface('dialog', {
  open: openDialog,
  isOpen: () => open.value,
})
onBeforeUnmount(() => {
  unregisterSurface()
  document.removeEventListener('keydown', onDocumentKeydown)
  if (open.value) void dictation.flush()
})
</script>

<template>
  <!-- Ein Klick daneben schliesst nur den Dialog; eine Prüfliste bleibt. -->
  <div
    v-if="wide"
    ref="backdrop"
    class="fixed inset-0 z-50 flex justify-center bg-black/40 p-4 transition-opacity"
    :class="[
      keyboardUp ? 'items-start' : 'items-center',
      open ? 'opacity-100' : 'pointer-events-none invisible opacity-0',
    ]"
    :style="backdropStyle"
    :inert="!open"
    :aria-hidden="open ? undefined : 'true'"
    @pointerdown="onBackdropPointerDown"
    @click="onBackdropClick"
  >
    <!--
      `tabindex="-1"`: Ein Klick auf eine nicht fokussierbare Stelle setzt den
      Fokus aufs Feld statt auf `body`.
    -->
    <div
      ref="panel"
      class="flex h-[min(44rem,85dvh)] w-full max-w-2xl flex-col rounded-xl border bg-card shadow-lg focus:outline-none"
      :style="panelStyle"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="headingId"
      tabindex="-1"
    >
      <div class="flex shrink-0 items-center justify-between gap-2 border-b py-1 pl-4 pr-2">
        <h2
          :id="headingId"
          ref="heading"
          tabindex="-1"
          class="text-lg font-semibold tracking-tight focus:outline-none"
        >
          Diktat
        </h2>
        <button
          type="button"
          class="flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Schliessen"
          @click="close"
        >
          <X class="size-5" aria-hidden="true" />
        </button>
      </div>
      <div class="flex min-h-0 flex-1 flex-col p-4">
        <DictationPanel layout="dialog" @close="close" />
      </div>
    </div>
  </div>
</template>
