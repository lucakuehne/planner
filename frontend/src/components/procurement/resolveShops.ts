import { resolveShopQuery, shopNameFromQuery, type ShopDto } from '@planner/shared'

/**
 * Löst die `@`-Wörter einer Kurzschrift in Laden-Ids auf — und legt
 * unbekannte Läden dabei an (Entscheid 40).
 *
 * - bekannt (exakt oder eindeutiger Präfix) → dessen Id
 * - unbekannt → neuer Laden «Coop» aus «@coop», nacheinander angelegt, damit
 *   «@coop @coop» nicht zwei Läden ergibt
 * - mehrdeutig → fällt weg (die Vorschau zeigt es durchgestrichen)
 *
 * Ein 409 beim Anlegen heisst: jemand (ein zweiter Tab, das Handy) hat den
 * Laden gerade angelegt. Dann die Läden neu laden und noch einmal auflösen,
 * statt mit einem Fehler abzubrechen.
 */
export interface ShopResolution {
  shopIds: string[]
  /** Die angelegten Läden, für den Hinweis. */
  created: ShopDto[]
  /** Die weggefallenen `@`-Wörter (mehrdeutig). */
  dropped: string[]
}

export async function resolveShopQueries(
  queries: readonly string[],
  deps: {
    shops: readonly ShopDto[]
    createShop: (name: string) => Promise<ShopDto>
    refetchShops: () => Promise<readonly ShopDto[]>
  },
): Promise<ShopResolution> {
  let shops = [...deps.shops]
  const shopIds: string[] = []
  const created: ShopDto[] = []
  const dropped: string[] = []
  const add = (id: string) => {
    if (!shopIds.includes(id)) shopIds.push(id)
  }

  for (const query of queries) {
    const resolved = resolveShopQuery(query, shops)
    if (resolved.kind === 'MATCH') {
      add(resolved.shopId)
      continue
    }
    if (resolved.kind === 'AMBIGUOUS') {
      dropped.push(query)
      continue
    }
    try {
      const shop = await deps.createShop(shopNameFromQuery(query))
      shops = [...shops, shop]
      created.push(shop)
      add(shop.id)
    } catch (error) {
      if (!(error instanceof Error && error.name === 'ApiError' && 'status' in error)) throw error
      if ((error as { status: number }).status !== 409) throw error
      shops = [...(await deps.refetchShops())]
      const again = resolveShopQuery(query, shops)
      if (again.kind === 'MATCH') add(again.shopId)
      else dropped.push(query)
    }
  }
  return { shopIds, created, dropped }
}
