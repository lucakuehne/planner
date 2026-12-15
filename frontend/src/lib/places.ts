import type { ShopDto, ShopKind, TaskPlaceDto, TrashPlaceUsage } from '@planner/shared'
import { DEVICE_PLATFORM, type DictationPlatform } from '@/lib/dictation-platform'

/**
 * Orte (bisher «Läden», `docs/entwurf-orte-reihenfolge-nachfragen.md`, O1–O3):
 * kleine reine Helfer für die Oberfläche.
 */

/** «vor Ort» bzw. «online» — die Art eines Orts in Worten. */
export const PLACE_KIND_LABELS: Record<ShopKind, string> = {
  STORE: 'Vor Ort',
  ONLINE: 'Online',
}

/**
 * Ein Link «In Karten öffnen» für eine Adresse: auf Apple-Geräten Apple Karten
 * (öffnet dort die Karten-App), sonst Google Maps. `null` ohne Adresse.
 */
export function mapsUrl(
  address: string | null | undefined,
  platform: DictationPlatform = DEVICE_PLATFORM,
): string | null {
  const text = address?.trim()
  if (!text) return null
  const query = encodeURIComponent(text)
  return platform === 'IOS' || platform === 'MAC'
    ? `https://maps.apple.com/?q=${query}`
    : `https://www.google.com/maps/search/?api=1&query=${query}`
}

/**
 * «galaxus.ch» → «https://galaxus.ch»: ohne Schema, aber wie ein Domainname,
 * kommt `https://` davor. Alles andere bleibt, wie es ist (der Server prüft).
 */
export function normalizeWebsite(text: string): string {
  const value = text.trim()
  if (value === '' || /^[a-z][a-z0-9+.-]*:/i.test(value)) return value
  return /^[^\s/:@]+\.[a-z]{2,}(?:[/?#]\S*)?$/i.test(value) ? `https://${value}` : value
}

/** Leer erlaubt; sonst muss es ein http(s)-Link sein (wie der Server prüft). */
export function websiteError(text: string): string | null {
  const value = text.trim()
  if (value === '') return null
  if (!/^https?:\/\//i.test(value)) return 'Die Website beginnt mit http:// oder https://.'
  if (value.length > 2000) return 'Die Website ist zu lang.'
  return null
}

/**
 * Orte im Papierkorb nach hinten (E12: sie bleiben verknüpft, aber grau);
 * sonst bleibt die Reihenfolge (nach Name) erhalten.
 */
export function livePlacesFirst<T extends { deleted?: boolean }>(places: readonly T[]): T[] {
  return [...places].sort((a, b) => Number(Boolean(a.deleted)) - Number(Boolean(b.deleted)))
}

/**
 * Die Orte in Anzeigereihenfolge: `currentId` (der Ort, an dem man gerade ist,
 * etwa im Ladenmodus) zuerst, dann die übrigen ausserhalb des Papierkorbs,
 * zuletzt die im Papierkorb.
 */
export function placesInOrder<T extends { id?: string; deleted?: boolean }>(
  places: readonly T[],
  currentId?: string | null,
): T[] {
  const ordered = livePlacesFirst(places)
  const current = currentId ? ordered.find((place) => place.id === currentId) : undefined
  return current ? [current, ...ordered.filter((place) => place !== current)] : ordered
}

/**
 * «Waschstrasse Hinwil +1» — der erste mögliche Ort einer Aufgabe (einer
 * ausserhalb des Papierkorbs, wenn es ihn gibt) und wie viele weitere es gibt.
 * Mit `currentId` steht der aktuelle Ort vorne («Aufgaben hier» an Ort B zeigt
 * «Ort B +2», nicht «Ort A +2»). Leer ohne Ort.
 */
export function placesSummary(
  places: readonly (Pick<TaskPlaceDto, 'name'> & { id?: string; deleted?: boolean })[],
  currentId?: string | null,
): string {
  if (places.length === 0) return ''
  const [first, ...rest] = placesInOrder(places, currentId)
  return rest.length > 0 ? `${first!.name} +${rest.length}` : first!.name
}

// ── Zuletzt benutzte Orte ────────────────────────────────────────────────────

const RECENT_KEY = 'planner.recent-places'
const RECENT_MAX = 20

/** Speicher wie `localStorage` (in Tests nachgebaut). */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function storageOrNull(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Die zuletzt gewählten Orte dieses Geräts, neueste zuerst. */
export function recentPlaceIds(storage: StorageLike | null = storageOrNull()): string[] {
  if (!storage) return []
  try {
    const parsed: unknown = JSON.parse(storage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** Merkt sich Orte als zuletzt benutzt (vorne), höchstens 20. */
export function rememberPlaces(
  ids: readonly string[],
  storage: StorageLike | null = storageOrNull(),
): void {
  if (!storage || ids.length === 0) return
  const next = [...new Set([...ids, ...recentPlaceIds(storage)])].slice(0, RECENT_MAX)
  try {
    storage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch {
    // Voller oder gesperrter Speicher: dann eben ohne Reihenfolge.
  }
}

/**
 * Orte für eine Auswahl: zuletzt benutzte zuerst (in ihrer Reihenfolge), dann
 * die übrigen nach Name. Mit `query` nur Orte, deren Name den Text enthält
 * (Gross/Klein und Akzente egal).
 */
export function orderPlaces<T extends Pick<ShopDto, 'id' | 'name'>>(
  places: readonly T[],
  recent: readonly string[],
  query = '',
): T[] {
  const needle = fold(query.trim())
  const matching = needle ? places.filter((place) => fold(place.name).includes(needle)) : places
  const rank = new Map(recent.map((id, index) => [id, index]))
  return [...matching].sort((a, b) => {
    const ra = rank.get(a.id)
    const rb = rank.get(b.id)
    if (ra !== undefined || rb !== undefined) {
      if (ra === undefined) return 1
      if (rb === undefined) return -1
      return ra - rb
    }
    return a.name.localeCompare(b.name, 'de-CH')
  })
}

/** Der Ort, dessen Name genau dem Text entspricht (Gross/Klein und Rand egal). */
export function placeByName<T extends Pick<ShopDto, 'name'>>(
  places: readonly T[],
  text: string,
): T | null {
  const wanted = text.trim().toLowerCase()
  if (!wanted) return null
  return places.find((place) => place.name.toLowerCase() === wanted) ?? null
}

function fold(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
}

/**
 * Wo ein Ort im Papierkorb noch steht: «noch an 2 Aufgaben, 1 Termin»
 * (Entwurf Orte, E12); `null`, wenn nirgends.
 */
export function placeUsageText(usage: TrashPlaceUsage | null): string | null {
  if (!usage) return null
  const parts: string[] = []
  const count = (n: number, one: string, many: string) => {
    if (n > 0) parts.push(`${n} ${n === 1 ? one : many}`)
  }
  count(usage.tasks, 'Aufgabe', 'Aufgaben')
  count(usage.events, 'Termin', 'Terminen')
  count(usage.items, 'Besorgung', 'Besorgungen')
  count(usage.shipments, 'Sendung', 'Sendungen')
  count(usage.series, 'Serie', 'Serien')
  return parts.length > 0 ? `noch an ${parts.join(', ')}` : null
}
