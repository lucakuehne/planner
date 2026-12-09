import { getCurrentScope, onScopeDispose, readonly, ref, type Ref } from 'vue'

/**
 * Ab hier gilt das breite Layout: Seitenleiste statt Bodenleiste, Fenster
 * «Neu erfassen» statt der Seite `/erfassen` (Tailwind `md`).
 */
export const WIDE_QUERY = '(min-width: 768px)'

function mediaList(query: string): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null
  return window.matchMedia(query)
}

/**
 * Ob eine Medienabfrage zutrifft, reaktiv (`matchMedia` und `change`). Der
 * erste Wert steht sofort fest, nicht erst nach dem Einhängen, damit ein
 * `v-if` darauf nicht flackert. Ohne `window` (Tests): `false`.
 */
export function useMediaQuery(query: string): Readonly<Ref<boolean>> {
  const list = mediaList(query)
  const matches = ref(list?.matches ?? false)
  if (!list) return readonly(matches)

  const update = (event: MediaQueryListEvent): void => {
    matches.value = event.matches
  }
  // Safari vor 14 kennt nur `addListener`.
  if (typeof list.addEventListener === 'function') list.addEventListener('change', update)
  else list.addListener(update)

  if (getCurrentScope()) {
    onScopeDispose(() => {
      if (typeof list.removeEventListener === 'function') {
        list.removeEventListener('change', update)
      } else list.removeListener(update)
    })
  }
  return readonly(matches)
}

/** Gilt gerade das breite Layout? Ohne `window` `false`. */
export function isWideLayout(): boolean {
  return mediaList(WIDE_QUERY)?.matches ?? false
}
