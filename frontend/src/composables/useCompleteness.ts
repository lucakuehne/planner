import type { QueryClient } from '@tanstack/vue-query'
import { shallowRef } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { qk } from '@/api/queryKeys'
import { isWideLayout } from '@/composables/useMediaQuery'

/**
 * Vervollständigen (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 7.8) —
 * modulweit wie «Neu erfassen» (`useNewEntry`): Ab `md` ein Fenster in der
 * Mitte (gezeigt einmal in der `AppShell`), darunter die Seite
 * `/vervollstaendigen`. Die Navigation gibt die `AppShell` als Umgebung
 * herein, damit dieses Modul den Router nicht lädt.
 */
export interface CompletenessRequest {
  id: number
  /** Wohin der Fokus beim Schliessen zurückgeht. */
  returnTo: HTMLElement | null
}

const request = shallowRef<CompletenessRequest | null>(null)
let counter = 0
let navigate: ((location: RouteLocationRaw) => void) | null = null

/** Einmal in `AppShell.setup`; die Rückgabe meldet ab. */
export function configureCompleteness(go: (location: RouteLocationRaw) => void): () => void {
  navigate = go
  return () => {
    if (navigate === go) navigate = null
  }
}

/** Öffnen: breit das Fenster, schmal die Seite. */
export function openCompleteness(): void {
  const active = typeof document === 'undefined' ? null : document.activeElement
  const returnTo = active instanceof HTMLElement && active !== document.body ? active : null
  if (isWideLayout()) {
    counter += 1
    request.value = { id: counter, returnTo }
    return
  }
  navigate?.({ name: 'vervollstaendigen' })
}

export function closeCompleteness(): void {
  request.value = null
}

export function useCompletenessDialog() {
  return { request, openCompleteness, closeCompleteness }
}

// ── Neu laden der Zahl (6.5) ─────────────────────────────────────────────────

/** Echtzeitmeldungen, nach denen die Zahl neu geladen wird. */
export const COMPLETENESS_ENTITY_TYPES_LIVE = new Set([
  'TASK',
  'EVENT',
  'EVENT_SERIES',
  'PROCUREMENT_ITEM',
  'SHOP',
  'SHIPMENT',
])

/** Gedrosselt: höchstens alle 2 s, die letzte Meldung gewinnt (nachlaufend). */
export const COMPLETENESS_THROTTLE_MS = 2_000

let throttleTimer: ReturnType<typeof setTimeout> | null = null
let lastRun = 0

/**
 * Entwertet Zahl und Warteschlange — gedrosselt, damit ein Schwall von
 * Meldungen (Regel, Diktat, Abgleich) nicht ebenso viele Abfragen auslöst.
 */
export function refreshCompleteness(queryClient: QueryClient, now: number = Date.now()): void {
  const run = (): void => {
    throttleTimer = null
    lastRun = Date.now()
    void queryClient.invalidateQueries({ queryKey: qk.completeness.all })
  }
  if (throttleTimer) return
  const wait = lastRun + COMPLETENESS_THROTTLE_MS - now
  if (wait <= 0) {
    lastRun = now
    void queryClient.invalidateQueries({ queryKey: qk.completeness.all })
    return
  }
  throttleTimer = setTimeout(run, wait)
}

/** Millisekunden bis kurz nach der nächsten Mitternacht (Gerätezeit, +1 min). */
export function msUntilAfterMidnight(now: Date = new Date()): number {
  const next = new Date(now)
  next.setHours(24, 1, 0, 0)
  return next.getTime() - now.getTime()
}
