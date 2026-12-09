import { computed, type ComputedRef } from 'vue'
import { keyboardLikelyUp, useKeyboardInset } from '@/composables/useKeyboardInset'
import { useMediaQuery } from '@/composables/useMediaQuery'

/**
 * Vollbild-Fenster auf dem Telefon bei offener Tastatur
 * (`docs/spec-erfassen.md`, 8.3).
 *
 * Unter `sm` füllen die Dialoge den Bildschirm. Geht die Tastatur auf,
 * schrumpft auf iOS nur der sichtbare Ausschnitt: Der Fuss mit «Speichern»
 * läge hinter der Tastatur, und Safari schöbe die Seite. Dieser Stil setzt
 * die äussere, feste Hülle genau auf den sichtbaren Ausschnitt; ohne
 * Tastatur (oder ohne `visualViewport`) `undefined`, dann gilt das CSS.
 */
export function useViewportFit(): ComputedRef<Record<string, string> | undefined> {
  const { inset, viewportHeight, offsetTop } = useKeyboardInset()
  const narrow = useMediaQuery('(max-width: 639px)')
  return computed(() => {
    if (!narrow.value || !keyboardLikelyUp(inset.value) || !viewportHeight.value) return undefined
    return {
      top: `${offsetTop.value}px`,
      bottom: 'auto',
      height: `${viewportHeight.value}px`,
    }
  })
}
