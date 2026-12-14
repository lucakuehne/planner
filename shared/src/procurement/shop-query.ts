import { normalizeWord } from '../text/fold.js'

/**
 * Ladennamen aus dem Diktat auflösen («beim Coop», «das Galaxus-Paket»).
 *
 * Früher Teil der Kurzschrift der Schnellerfassung; die gibt es nicht mehr
 * (`docs/spec-diktat-aendern.md`, Paket K). Geblieben ist, was das Diktat
 * und die Messreihe brauchen.
 */

/** Die Arten einer Sendung beim Anlegen (Formular, Diktat). */
export type ShipmentEntryKind = 'EXPECTED' | 'READY' | 'RETURN' | 'SEND'

function normalizeShopName(name: string): string {
  return normalizeWord(name.trim().replace(/^@/, '')).replace(/\s+/g, ' ')
}

/** Wie sich ein Ladenname auflöst: ein Laden, ein neuer Laden oder mehrdeutig. */
export type ShopQueryResolution =
  { kind: 'MATCH'; shopId: string } | { kind: 'NEW' } | { kind: 'AMBIGUOUS'; shopIds: string[] }

/**
 * Löst einen Ladennamen gegen die Läden auf.
 *
 * Exakt (ohne Gross/Klein, «ä» = «ae») vor eindeutigem Präfix. Kein Treffer
 * heisst «neuer Laden», zwei Präfix-Treffer heissen «nicht eindeutig».
 */
export function resolveShopQuery(
  query: string,
  shops: ReadonlyArray<{ id: string; name: string }>,
): ShopQueryResolution {
  const q = normalizeShopName(query)
  if (q === '') return { kind: 'NEW' }
  const exact = shops.find((shop) => normalizeShopName(shop.name) === q)
  if (exact) return { kind: 'MATCH', shopId: exact.id }
  const prefix = shops.filter((shop) => normalizeShopName(shop.name).startsWith(q))
  if (prefix.length === 1) return { kind: 'MATCH', shopId: prefix[0]!.id }
  if (prefix.length > 1) return { kind: 'AMBIGUOUS', shopIds: prefix.map((shop) => shop.id) }
  return { kind: 'NEW' }
}

/** Der Name eines neu anzulegenden Ladens aus dem Diktat: «coop» → «Coop». */
export function shopNameFromQuery(query: string): string {
  const trimmed = query.trim().replace(/^@/, '')
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
}
