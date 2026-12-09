import { computed, shallowRef, type ComputedRef } from 'vue'
import { openNewEntry } from '@/composables/useNewEntry'

/**
 * Wo das Diktat gerade zu sehen ist (`docs/spec-erfassen.md`, 5.5;
 * Grundlage `docs/spec-diktat-geraete-stufe2.md`, B.8).
 *
 * Es gibt nur noch **eine** Oberfläche: die eingehängte `EntrySurface`, im
 * Fenster «Neu erfassen» (ab `md`) oder auf der Seite `/erfassen`
 * (darunter). Nie beide zugleich: Das Fenster schliesst bei jedem
 * Seitenwechsel, und auf der Seite ist kein «+ Neu» erreichbar.
 *
 * Die Warteschlange fragt `dictationSurfaceOpen`, bevor sie eine Meldung
 * zeigt («Diktat aufgeteilt»); die Aktion der Meldung («Prüfen»,
 * «Ansehen») ruft `openDictation`. Nichts öffnet sich von selbst.
 *
 * Der Zustand lebt modulweit, wie in `useDictation.ts`. (Nach einem
 * Hot-Reload von Vite kann es im Browser-Test eine zweite Modulinstanz geben;
 * in Produktion nie.)
 */
export interface DictationSurfaceHandle {
  /** Auf die Art Diktat wechseln (synchron), danach `reopen()`. */
  showDictation(): void
  /** Reaktiv: eingehängt und Art Diktat gewählt. */
  isShowingDictation(): boolean
}

const surface = shallowRef<DictationSurfaceHandle | null>(null)

/** Meldet die Oberfläche an; die Rückgabe meldet sie wieder ab (nur die eigene). */
export function registerDictationSurface(handle: DictationSurfaceHandle): () => void {
  surface.value = handle
  return () => {
    if (surface.value === handle) surface.value = null
  }
}

/** Zeigt die eingehängte Oberfläche gerade das Diktat? */
export const dictationSurfaceOpen: ComputedRef<boolean> = computed(
  () => surface.value?.isShowingDictation() ?? false,
)

/**
 * Das Diktat zeigen, **synchron** (Aktion einer Meldung): Ist Fenster oder
 * Seite offen, dort auf «Diktat» wechseln; sonst «Neu erfassen» mit der Art
 * Diktat öffnen (am Computer das Fenster, auf dem Handy die Seite
 * `/erfassen?art=diktat`).
 */
export function openDictation(): void {
  if (surface.value) {
    surface.value.showDictation()
    return
  }
  openNewEntry('dictation', {})
}
