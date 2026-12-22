import type { ProcurementItemDto } from '@planner/shared'
import { useOrderItems } from '@/api/queries'
import { reorderRequests } from '@/lib/ordered-items'
import { showNotice } from './useNotices'

/**
 * «Wieder offen» für bestellte Artikel, mit Rückgängig (Entscheid
 * 22.12.2026). Das Rückgängig setzt nur die Artikel wieder auf bestellt, die
 * dieser Aufruf geändert hat, mit ihrem alten Ort und «seit».
 *
 * Wirft bei einem Fehler; die Meldung gehört dem Aufrufer.
 */
export function useReopenOrdered() {
  const order = useOrderItems()

  async function reopen(items: readonly ProcurementItemDto[]): Promise<void> {
    if (items.length === 0) return
    const result = await order.mutateAsync({ itemIds: items.map((i) => i.id), ordered: false })
    const changed = new Set(result.changedItemIds)
    const reopened = items.filter((item) => changed.has(item.id))
    if (reopened.length === 0) return
    const subject = reopened.length === 1 ? reopened[0]!.name : `${reopened.length} Artikel`
    showNotice(
      'Wieder offen',
      `${subject} ${reopened.length === 1 ? 'ist' : 'sind'} wieder zu besorgen`,
      {
        label: 'Rückgängig',
        run: async () => {
          for (const request of reorderRequests(reopened)) await order.mutateAsync(request)
        },
      },
    )
  }

  return { reopen, pending: order.isPending }
}
