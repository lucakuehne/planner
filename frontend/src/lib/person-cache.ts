import type { QueryClient } from '@tanstack/vue-query'
import { watch, type WatchStopHandle } from 'vue'

/**
 * Leert den Zwischenspeicher der Abfragen, sobald eine andere (oder keine)
 * Person angemeldet ist. Die Schlüssel nennen die Person nicht, und die
 * Anmeldung lädt die Seite nicht neu: Sonst sähe die nächste Person im selben
 * Tab zuerst die Daten der vorigen, etwa deren aufbewahrte Diktate.
 *
 * `sync`: noch bevor ein Baustein der neuen Anmeldung liest. Auch bei der
 * Anmeldung selbst, falls die alte Ansicht dazwischen nochmals geladen hat.
 */
export function clearCacheOnPersonChange(
  session: { user: { id: string; workspaceId: string } | null },
  queryClient: Pick<QueryClient, 'clear'>,
): WatchStopHandle {
  return watch(
    () => session.user && `${session.user.workspaceId}/${session.user.id}`,
    () => queryClient.clear(),
    { flush: 'sync' },
  )
}
