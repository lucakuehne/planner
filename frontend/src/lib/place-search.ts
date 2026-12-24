import { PLACE_SEARCH_MIN_CHARS, type PlaceSearchHitDto } from '@planner/shared'

/**
 * Ortssuche beim Anlegen eines Orts (`docs/spec-ortssuche.md`): die reine
 * Logik ohne Vue und Netz.
 */

/** So lange nach dem letzten Tastendruck wird gesucht. */
export const PLACE_SEARCH_DEBOUNCE_MS = 350

/** Quellenhinweis unter den Treffern (Lizenz ODbL verlangt die Nennung). */
export const PLACE_SEARCH_ATTRIBUTION = 'Daten © OpenStreetMap'
export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright'

/** Der bereinigte Suchtext (Leerraum zusammengefasst). */
export function placeSearchText(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ')
}

/** Lohnt eine Suche? Erst ab drei Zeichen. */
export function placeSearchWanted(raw: string): boolean {
  return placeSearchText(raw).length >= PLACE_SEARCH_MIN_CHARS
}

/**
 * Was ein gewählter Treffer in die Felder schreibt. Der Name bleibt danach
 * frei änderbar; eine schon getippte Adresse wird überschrieben (man hat den
 * Treffer ja gerade dafür gewählt).
 */
export function fieldsFromHit(hit: PlaceSearchHitDto): { name: string; address: string } {
  return { name: hit.name.slice(0, 100), address: (hit.address ?? '').slice(0, 300) }
}

/** Ein Schlüssel je Treffer für `v-for`. */
export function hitKey(hit: PlaceSearchHitDto, index: number): string {
  return hit.osmId ?? `${index}:${hit.name}|${hit.address ?? ''}`
}
