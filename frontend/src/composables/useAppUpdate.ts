import { shallowRef } from 'vue'
import { registerSW } from 'virtual:pwa-register'

/**
 * Neue Version der App (Service Worker, `registerType: 'prompt'`).
 *
 * Der neue Service Worker wartet, bis jemand «Neu laden» wählt. Bewusst kein
 * automatisches Neuladen: mitten in einem Diktat oder einem halb ausgefüllten
 * Formular gingen sonst Eingaben verloren. Ohne diese Rückfrage blieb die
 * alte Version stehen, bis die App ganz geschlossen wurde – auf dem iPhone
 * oft tagelang.
 *
 * Nachgesehen wird beim Start, jede Stunde und beim Zurückkehren in die App
 * (nur mit Netz).
 */

/** Liegt eine neue Version bereit? */
const updateReady = shallowRef(false)

const CHECK_INTERVAL_MS = 60 * 60 * 1000

let updateSW: ((reloadPage?: boolean) => Promise<void>) | null = null

/** Einmal beim Start der App aufrufen (main.ts). */
export function registerAppUpdate(): void {
  if (updateSW || typeof window === 'undefined' || !('serviceWorker' in navigator)) return
  updateSW = registerSW({
    onNeedRefresh() {
      updateReady.value = true
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return
      const check = (): void => {
        if (navigator.onLine === false || registration.installing) return
        void registration.update().catch(() => undefined)
      }
      setInterval(check, CHECK_INTERVAL_MS)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check()
      })
    },
  })
}

export function useAppUpdate() {
  return {
    updateReady,
    /** Aktiviert die neue Version und lädt die Seite neu. */
    reload: async (): Promise<void> => {
      if (updateSW) await updateSW(true)
      else window.location.reload()
    },
    /** Für jetzt ausblenden; die neue Version greift spätestens beim nächsten Start. */
    later: (): void => {
      updateReady.value = false
    },
  }
}
