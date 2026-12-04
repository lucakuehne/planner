import type { ShipmentDirection, ShipmentOutKind } from '../constants.js'

/**
 * Vorgabetitel — damit man beim Erfassen nichts tippen muss, was sich ohnehin
 * aus Laden und Artikeln ergibt.
 */

const MAX_SHIPMENT_TITLE = 300
const MAX_TASK_TITLE = 500

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

/**
 * IN mit Artikeln: «Digitec: Monitor +2»; IN ohne Artikel: «Paket von Digitec»
 * bzw. «Paket»; RETURN: «Rücksendung Zalando» bzw. «Rücksendung»; SEND:
 * «Paket verschicken». Höchstens 300 Zeichen.
 */
export function defaultShipmentTitle(p: {
  direction: ShipmentDirection
  outKind: ShipmentOutKind | null
  shopName: string | null
  itemNames: readonly string[]
}): string {
  const shop = p.shopName?.trim() || null
  if (p.direction === 'OUT') {
    if (p.outKind === 'SEND') return 'Paket verschicken'
    return clip(shop ? `Rücksendung ${shop}` : 'Rücksendung', MAX_SHIPMENT_TITLE)
  }
  const [first, ...rest] = p.itemNames.map((name) => name.trim()).filter(Boolean)
  if (first) {
    const items = rest.length > 0 ? `${first} +${rest.length}` : first
    return clip(shop ? `${shop}: ${items}` : items, MAX_SHIPMENT_TITLE)
  }
  return clip(shop ? `Paket von ${shop}` : 'Paket', MAX_SHIPMENT_TITLE)
}

/**
 * Der Titel eines erzeugten Abhol- bzw. Abgabegangs.
 *
 * IN: «Paket abholen (Post Bahnhof)» bzw. «Paket abholen»; RETURN:
 * «Rücksendung aufgeben (…)»; SEND: «Paket aufgeben (…)».
 */
export function errandTaskTitle(
  direction: ShipmentDirection,
  outKind: ShipmentOutKind | null,
  placeName: string | null,
): string {
  const base =
    direction === 'IN'
      ? 'Paket abholen'
      : outKind === 'RETURN'
        ? 'Rücksendung aufgeben'
        : 'Paket aufgeben'
  const place = placeName?.trim() || null
  return clip(place ? `${base} (${place})` : base, MAX_TASK_TITLE)
}

/** «Einkauf Coop». */
export function shopTripTitle(shopName: string): string {
  return clip(`Einkauf ${shopName.trim()}`, MAX_TASK_TITLE)
}
