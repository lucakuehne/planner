import type { OrderItemsRequest, ProcurementItemDto } from '@planner/shared'

/**
 * «Bestellt» ohne Sendung (Entscheid 22.12.2026): reine Helfer für die
 * Einkaufsliste, «Bestellt bei …» und das Rückgängig von «Wieder offen».
 */

export interface ShoppingListParts {
  /** Zu besorgen, nach Ort gruppiert; «zurück» unterwegs gehört dazu. */
  active: ProcurementItemDto[]
  /** Bestellt: zurückgenommen im eigenen Abschnitt, die ältesten zuerst. */
  ordered: ProcurementItemDto[]
  /** Besorgt, die jüngsten zuerst. */
  acquired: ProcurementItemDto[]
}

export function splitShoppingList(items: readonly ProcurementItemDto[]): ShoppingListParts {
  const active: ProcurementItemDto[] = []
  const ordered: ProcurementItemDto[] = []
  const acquired: ProcurementItemDto[] = []
  for (const item of items) {
    if (item.state === 'ORDERED') ordered.push(item)
    else if (item.acquiredAt === null || item.state === 'RETURNING') active.push(item)
    else acquired.push(item)
  }
  ordered.sort(
    (a, b) =>
      (a.orderedAt ?? '').localeCompare(b.orderedAt ?? '') || a.name.localeCompare(b.name, 'de-CH'),
  )
  acquired.sort((a, b) => (b.acquiredAt ?? '').localeCompare(a.acquiredAt ?? ''))
  return { active, ordered, acquired }
}

/** Ohne Sendung bestellbar: nur Offenes (nichts Besorgtes, Unterwegs oder schon Bestelltes). */
export function orderable(items: readonly ProcurementItemDto[]): ProcurementItemDto[] {
  return items.filter((item) => item.state === 'OPEN')
}

/**
 * Das Rückgängig von «Wieder offen»: dieselben Artikel wieder bestellt, mit
 * ihrem alten Ort und «seit». Ein Aufruf je (Ort, seit), weil die Anfrage
 * beides nur einmal trägt. Artikel ohne Bestellung fallen weg.
 */
export function reorderRequests(items: readonly ProcurementItemDto[]): OrderItemsRequest[] {
  const groups = new Map<string, OrderItemsRequest>()
  for (const item of items) {
    if (item.orderedAt === null) continue
    const key = `${item.orderedShopId ?? ''}|${item.orderedAt}`
    const group = groups.get(key)
    if (group) group.itemIds.push(item.id)
    else {
      groups.set(key, {
        itemIds: [item.id],
        ordered: true,
        shopId: item.orderedShopId,
        orderedAt: item.orderedAt,
      })
    }
  }
  return [...groups.values()]
}
