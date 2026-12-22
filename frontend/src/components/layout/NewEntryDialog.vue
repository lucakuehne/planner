<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import EntrySurface from '@/components/entry/EntrySurface.vue'
import { injectDictation } from '@/composables/useDictation'
import { claimKeyboard, keyboardPrimed } from '@/composables/useKeyboardHandoff'
import { keyboardLikelyUp, useKeyboardInset } from '@/composables/useKeyboardInset'
import { topModalDialog, useModalFocus } from '@/composables/useModalFocus'
import type { NewEntryRequest } from '@/composables/useNewEntry'
import { isOpenDialog } from '@/lib/focus-trap'

/**
 * Das Fenster «Neu erfassen» am Computer und Tablet, ab `md`
 * (`docs/spec-erfassen.md`, 9): zentriert, mit Überschrift, Schliessen-X,
 * den Reitern Diktat · Manuell und dem Inhalt (`EntrySurface`; unter
 * «Manuell» die Auswahl Termin · Aufgabe · Besorgung · Sendung und das
 * Formular). Löst den früheren Diktat-Dialog ab; dessen Escape-Logik und
 * die Anpassung an die iPad-Tastatur stehen hier.
 *
 * - **Höhe:** immer fest, beim Diktat wie bei den Formularen (das Diktat
 *   springt nicht zwischen Feld und Prüfliste, Formulare scrollen innen).
 *   Die Breite bleibt gleich.
 * - **Nicht teleportiert, `z-50` in `#app`:** Die Details-Dialoge der
 *   Prüfliste und die Duplikat-Vorschau hängen am Ende von `body` und liegen
 *   darüber.
 * - **Fokus:** Fokusfalle wie bei allen Fenstern; beim Öffnen ins Feld der
 *   Art (Diktat-Feld, Zeile, mit feinem Zeiger auch ins Formular), sonst auf
 *   die Überschrift. Hält der Fokus-Stellvertreter die iPad-Tastatur, geht
 *   sie ans Feld über. Beim Schliessen zurück auf «+ Neu».
 * - **Escape** hängt am Dokument (Diktat, Auswahl, Formulare): nur, wenn dieses Fenster
 *   oben liegt, der Fokus im Fenster, in den Meldungen oder auf `body` steht,
 *   nie während einer Komposition und nie, wenn ein Feld die Taste schon
 *   verbraucht hat.
 * - Während des Speicherns schliessen weder X noch Escape noch ein Klick
 *   daneben (sonst ginge «gespeichert» verloren).
 */
const props = defineProps<{ request: NewEntryRequest }>()
const emit = defineEmits<{ close: [] }>()

const dictation = injectDictation()
const { inset, viewportHeight, offsetTop } = useKeyboardInset()
const headingId = useId()

const backdrop = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const heading = ref<HTMLElement | null>(null)

const surface = ref<InstanceType<typeof EntrySurface> | null>(null)

/** Ein Klick daneben schliesst nur, wenn er auch daneben begann (Text markieren). */
let pressedOnBackdrop = false

useModalFocus(panel, {
  initialFocus: () => {
    const target = surface.value?.focusTarget() ?? null
    // Hält der Stellvertreter die Tastatur (iPad), geht sie ans Feld (oder wird frei).
    if (keyboardPrimed()) claimKeyboard(target)
    return target ?? heading.value
  },
  // Über eine Meldung geöffnet, ist deren Knopf weg: dann «+ Neu» der Ansicht.
  returnFallback: () =>
    props.request.returnTo?.isConnected
      ? props.request.returnTo
      : document.querySelector<HTMLElement>('[data-testid="new-entry"]'),
})

/**
 * Bildschirmtastatur offen (iPad): oben ausrichten, Höhe begrenzen. Erst ab
 * einer Schwelle: Zoom mit dem Trackpad, eine waagrechte Bildlaufleiste oder
 * eine Rundung bei 125 % Skalierung ergeben am Computer ein paar Pixel.
 */
const keyboardUp = computed(() => keyboardLikelyUp(inset.value))
const tall = computed(() => surface.value?.tall() ?? false)
const backdropStyle = computed(() =>
  keyboardUp.value ? { paddingTop: `${16 + offsetTop.value}px` } : undefined,
)
const panelStyle = computed(() => {
  if (!keyboardUp.value || !viewportHeight.value) return undefined
  const limit = `min(44rem, ${Math.max(0, viewportHeight.value - 32)}px)`
  return tall.value ? { height: limit } : { maxHeight: limit }
})

function close(): void {
  if (surface.value?.busy()) return
  emit('close')
}

/**
 * Verschwindet das fokussierte Element (das Feld beim Warten, die Prüfliste
 * nach dem Aufteilen, das Formular beim Zuklappen), bleibt der Fokus im
 * Fenster: auf der Überschrift.
 */
watch(
  () => [dictation.hasCards.value, dictation.awaiting.value.size > 0, surface.value?.shape() ?? ''],
  async () => {
    await nextTick()
    const active = document.activeElement
    if (!active || active === document.body) heading.value?.focus()
  },
)

/** Der oberste offene andere Dialog über diesem (Details, Duplikat-Vorschau), sonst `null`. */
function coveringDialog(): Element | null {
  const root = backdrop.value
  const top = topModalDialog()
  if (!root || !top || root.contains(top)) return null
  return top
}

/**
 * Escape am Dokument. Steht der Fokus in einem anderen offenen Dialog
 * (Details, Duplikat-Vorschau, Serien-Rückfrage), gehört die Taste ihm.
 */
function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.key !== 'Escape') return
  const root = backdrop.value
  const target = event.target
  if (!root || !(target instanceof Element)) return
  const inOther = Array.from(document.querySelectorAll('[role="dialog"]')).some(
    (dialog) => !root.contains(dialog) && dialog.contains(target) && isOpenDialog(dialog),
  )
  if (inOther) return
  const inNotices = document.querySelector('[data-notice-region]')?.contains(target) ?? false
  if (!root.contains(target) && target !== document.body && !inNotices) return
  // Während einer Komposition bricht Escape die Eingabemethode ab, nicht das Fenster.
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

onMounted(() => document.addEventListener('keydown', onDocumentKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onDocumentKeydown))
</script>

<template>
  <!-- Ein Klick daneben schliesst nur das Fenster; eine Prüfliste bleibt. -->
  <div
    ref="backdrop"
    class="fixed inset-0 z-50 flex justify-center bg-black/40 p-4"
    :class="keyboardUp ? 'items-start' : 'items-center'"
    :style="backdropStyle"
    @pointerdown="onBackdropPointerDown"
    @click="onBackdropClick"
  >
    <!--
      `tabindex="-1"`: Ein Klick auf eine nicht fokussierbare Stelle setzt den
      Fokus aufs Fenster statt auf `body`.
    -->
    <div
      ref="panel"
      class="flex w-full max-w-2xl flex-col overflow-hidden rounded-xl border bg-card shadow-lg focus:outline-none"
      :class="tall ? 'h-[min(44rem,85dvh)]' : 'max-h-[85dvh]'"
      :style="panelStyle"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="headingId"
      tabindex="-1"
      data-testid="new-entry-dialog"
    >
      <EntrySurface
        ref="surface"
        surface="dialog"
        :initial-kind="request.kind"
        :context="request.context"
        @close="close"
        @done="emit('close')"
      >
        <template #vorne>
          <div class="flex items-center justify-between gap-2 py-1 pl-4 pr-2">
            <h2
              :id="headingId"
              ref="heading"
              tabindex="-1"
              class="text-lg font-semibold tracking-tight focus:outline-none"
            >
              Neu erfassen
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
        </template>
      </EntrySurface>
    </div>
  </div>
</template>
