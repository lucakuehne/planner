import { isWideLayout } from '@/composables/useMediaQuery'
import { createScrollLock, scrollLockMode, type ScrollLockEnv } from '@/lib/scroll-lock'

/**
 * Die eine, gezählte Scroll-Sperre der Seite (`docs/spec-erfassen.md`, 10).
 *
 * `useModalFocus` sperrt beim Öffnen jedes Fensters und gibt beim Schliessen
 * frei; damit gilt sie für alle Fenster der App, auch verschachtelt. Die
 * Logik steht in `lib/scroll-lock.ts`. Ohne `window` (Tests in Node) tut sie
 * nichts.
 */
let lock: ReturnType<typeof createScrollLock> | null = null

function environment(): ScrollLockEnv {
  return {
    html: document.documentElement,
    body: document.body,
    scrollX: () => window.scrollX,
    scrollY: () => window.scrollY,
    // Sofort, ohne Animation: auch wenn die Seite `scroll-behavior: smooth` hätte.
    scrollTo: (x, y) => window.scrollTo({ left: x, top: y, behavior: 'instant' }),
    scrollbarWidth: () => Math.max(0, window.innerWidth - document.documentElement.clientWidth),
    location: () => window.location.pathname,
  }
}

function instance(): ReturnType<typeof createScrollLock> | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null
  lock ??= createScrollLock(environment(), () => scrollLockMode(isWideLayout(), coarsePointer()))
  return lock
}

/** Hauptzeiger ist ein Finger (Telefon, Tablet, auch quer und ab `md`). */
function coarsePointer(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
}

export function lockScroll(): void {
  instance()?.lock()
}

export function unlockScroll(): void {
  instance()?.unlock()
}

/**
 * Vor einem Wechsel des Pfads (`router.beforeEach`): Sperre lösen, Zähler
 * behalten (`lib/scroll-lock.ts`, `suspend`). Der Router merkt sich so die
 * echte Position der alten Seite und kann die neue setzen.
 */
export function suspendScrollLockForNavigation(): void {
  instance()?.suspend()
}

/** Nach einem abgebrochenen Wechsel: wieder sperren, falls noch ein Fenster offen ist. */
export function resumeScrollLock(): void {
  instance()?.resume()
}
