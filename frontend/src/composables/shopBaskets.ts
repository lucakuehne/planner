import type { ProcurementItemDto, ShipmentDto } from '@planner/shared'
import { reactive } from 'vue'

/**
 * «Im Korb» — nur lokal und für die Sitzung (Entscheid in 4.4).
 *
 * Der Server kennt nur «besorgt»; der Ladenmodus zeigt aber nur Offenes. Ohne
 * diesen Korb verschwände ein abgehakter Artikel nach dem nächsten Laden der
 * Daten spurlos — man wüsste nicht mehr, was schon im Wagen liegt, und
 * könnte einen falschen Haken nicht zurücknehmen. Modulweit, damit ein
 * kurzer Abstecher in eine andere Ansicht den Korb nicht leert.
 *
 * Ein eigenes Modul statt im Ladenmodus selbst, damit das Abmelden die Körbe
 * leeren kann, ohne die Ansicht zu laden: der Korb gehört zur Sitzung, nicht
 * in die nächste Anmeldung (vielleicht ein anderer Mensch).
 */
export interface Basket {
  items: Map<string, ProcurementItemDto>
  packages: Map<string, ShipmentDto>
}

const baskets = new Map<string, Basket>()

export function basketOf(shopId: string): Basket {
  let basket = baskets.get(shopId)
  if (!basket) {
    basket = reactive({ items: new Map(), packages: new Map() }) as Basket
    baskets.set(shopId, basket)
  }
  return basket
}

/** Liegt in diesem Laden schon etwas im Korb (läuft ein Einkauf)? */
export function hasBasket(shopId: string): boolean {
  const basket = baskets.get(shopId)
  return !!basket && (basket.items.size > 0 || basket.packages.size > 0)
}

/** Einkauf abgeschlossen: der Korb dieses Ladens ist leer. */
export function dropBasket(shopId: string): void {
  baskets.delete(shopId)
}

/** Abmelden: alle Körbe weg. */
export function clearBaskets(): void {
  baskets.clear()
}
