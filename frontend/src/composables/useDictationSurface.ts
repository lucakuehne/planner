import { computed, shallowRef, type ComputedRef } from 'vue'
import { isWideLayout } from '@/composables/useMediaQuery'

/**
 * Wo das Diktat gerade zu sehen ist (`docs/spec-diktat-geraete-stufe2.md`,
 * B.8).
 *
 * Jede Oberfläche des Diktats meldet sich hier an: das Blatt der
 * Schnellerfassung (`sheet`) und, im breiten Layout, der Dialog (`dialog`).
 * Die Warteschlange fragt `dictationSurfaceOpen`, bevor sie eine Meldung
 * zeigt («Diktat aufgeteilt»); die Aktion der Meldung öffnet das Diktat über
 * `openDictation`. Nichts öffnet sich von selbst.
 *
 * Der Zustand lebt modulweit, wie in `useDictation.ts`. (Nach einem
 * Hot-Reload von Vite kann es im Browser-Test eine zweite Modulinstanz geben;
 * in Produktion nie.)
 */

export type DictationSurfaceKind = 'sheet' | 'dialog'

export interface DictationSurfaceHandle {
  /** Synchron öffnen: Der Fokus muss im Tipp-Ereignis selbst gesetzt werden (iOS). */
  open(): void
  /** Liest reaktiven Zustand (Refs), damit `dictationSurfaceOpen` mitgeht. */
  isOpen(): boolean
}

const surfaces = shallowRef<ReadonlyMap<DictationSurfaceKind, DictationSurfaceHandle>>(new Map())

/** Meldet eine Oberfläche an; die Rückgabe meldet sie wieder ab. */
export function registerDictationSurface(
  kind: DictationSurfaceKind,
  handle: DictationSurfaceHandle,
): () => void {
  const next = new Map(surfaces.value)
  next.set(kind, handle)
  surfaces.value = next
  return () => {
    if (surfaces.value.get(kind) !== handle) return
    const rest = new Map(surfaces.value)
    rest.delete(kind)
    surfaces.value = rest
  }
}

/** Ist irgendeine Oberfläche des Diktats offen? */
export const dictationSurfaceOpen: ComputedRef<boolean> = computed(() => {
  for (const handle of surfaces.value.values()) {
    if (handle.isOpen()) return true
  }
  return false
})

/**
 * Das Diktat öffnen, **synchron** (Eintrag «Diktat» in der Seitenleiste,
 * Aktion «Prüfen» bzw. «Ansehen» einer Meldung): im breiten Layout den
 * Dialog, sonst das Blatt der Schnellerfassung
 * (`docs/spec-diktat-geraete-stufe2.md`, A.1). Kein Rückfall auf die andere
 * Oberfläche: Das Blatt ist ab `md` verborgen, der Dialog darunter nicht
 * gerendert; eine davon zu öffnen hiesse, nichts Sichtbares zu öffnen.
 */
export function openDictation(): void {
  surfaces.value.get(isWideLayout() ? 'dialog' : 'sheet')?.open()
}
