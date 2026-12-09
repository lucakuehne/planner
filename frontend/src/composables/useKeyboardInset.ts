import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

/**
 * Wie weit die Bildschirmtastatur von unten in die Seite ragt.
 *
 * In der installierten App auf dem iPhone und dem iPad schrumpft beim Öffnen
 * der Tastatur nur der sichtbare Ausschnitt (`visualViewport`), nicht das
 * Layout. Unten festgemachte Teile lägen sonst hinter der Tastatur. Benutzt
 * von (`docs/spec-erfassen.md`): dem Fenster «Neu erfassen» (iPad: mit
 * Tastatur oben, um `offsetTop` versetzt, Höhe begrenzt), der klebenden
 * Leiste «n übernehmen» der Prüfliste auf der Seite `/erfassen` (rückt um
 * `inset` nach oben) und, über `useViewportFit`, den Vollbild-Fenstern auf
 * dem Telefon (enden über der Tastatur).
 *
 * Ohne `visualViewport` (ältere Browser, Tests) bleibt `inset` 0.
 */
/**
 * Ab so viel `inset` gilt eine Bildschirmtastatur als offen. Darunter liegen
 * Zoom mit dem Trackpad, eine waagrechte Bildlaufleiste der Seite oder
 * Rundungen bei 125 % Skalierung (Windows); jede Bildschirmtastatur ist
 * deutlich höher.
 */
export const KEYBOARD_MIN_INSET_PX = 100

export function keyboardLikelyUp(inset: number): boolean {
  return inset > KEYBOARD_MIN_INSET_PX
}

export function useKeyboardInset(): {
  inset: Ref<number>
  viewportHeight: Ref<number | null>
  offsetTop: Ref<number>
} {
  const inset = ref(0)
  const viewportHeight = ref<number | null>(null)
  const offsetTop = ref(0)

  function update(): void {
    const viewport = typeof window === 'undefined' ? null : window.visualViewport
    if (!viewport) {
      inset.value = 0
      viewportHeight.value = null
      offsetTop.value = 0
      return
    }
    inset.value = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop))
    viewportHeight.value = Math.round(viewport.height)
    offsetTop.value = Math.max(0, Math.round(viewport.offsetTop))
  }

  onMounted(() => {
    update()
    window.visualViewport?.addEventListener('resize', update)
    window.visualViewport?.addEventListener('scroll', update)
  })
  onBeforeUnmount(() => {
    window.visualViewport?.removeEventListener('resize', update)
    window.visualViewport?.removeEventListener('scroll', update)
  })

  return { inset, viewportHeight, offsetTop }
}
