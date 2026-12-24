import { PLACE_SEARCH_LIMIT, type PlaceSearchHitDto } from '@planner/shared'

/**
 * Treffer von Photon und Nominatim in die eine Form des Planners bringen
 * (`docs/spec-ortssuche.md`, 3): Name, Adresse im Schweizer Format
 * «Strasse Nr, PLZ Ort», Koordinaten und OpenStreetMap-Kennung.
 *
 * Reine Funktionen ohne Netz; die Eingaben sind fremde Daten, also wird
 * jedes Feld geprüft, bevor es benutzt wird.
 */

const NAME_MAX = 100
const ADDRESS_MAX = 300

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
}

function number(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

function clip(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max).trimEnd()
}

/** «Strasse Nr, PLZ Ort»; fehlende Teile fallen weg, ganz leer `null`. */
export function swissAddress(parts: {
  street?: string
  houseNumber?: string
  postcode?: string
  city?: string
}): string | null {
  const line1 = [parts.street ?? '', parts.houseNumber ?? ''].filter(Boolean).join(' ')
  const line2 = [parts.postcode ?? '', parts.city ?? ''].filter(Boolean).join(' ')
  const joined = [line1, line2].filter(Boolean).join(', ')
  return joined ? clip(joined, ADDRESS_MAX) : null
}

/**
 * Der vorgeschlagene Name: Ein Geschäft heisst bei OpenStreetMap oft nur
 * «Coop»; mit dem Ort daran («Coop Uster») unterscheidet man die Filialen.
 * Steht der Ort schon im Namen, bleibt er, wie er ist.
 */
export function suggestedName(name: string, city: string): string {
  if (!city) return clip(name, NAME_MAX)
  // Als ganzes Wort: «Coop Ausserholligen» enthält den Ort «Au» nicht.
  const escaped = city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const word = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'iu')
  if (word.test(name)) return clip(name, NAME_MAX)
  return clip(`${name} ${city}`, NAME_MAX)
}

function osmPrefix(type: string): string | null {
  const t = type.toUpperCase()
  if (t === 'N' || t === 'NODE') return 'N'
  if (t === 'W' || t === 'WAY') return 'W'
  if (t === 'R' || t === 'RELATION') return 'R'
  return null
}

function osmIdOf(type: unknown, id: unknown): string | null {
  const prefix = osmPrefix(text(type))
  const n = number(id)
  return prefix && n !== null ? `${prefix}${Math.trunc(n)}` : null
}

/** Photon (GeoJSON): `features[].properties` und `geometry.coordinates` = [lon, lat]. */
export function photonHits(payload: unknown): PlaceSearchHitDto[] {
  const features = (payload as { features?: unknown })?.features
  if (!Array.isArray(features)) return []
  const swiss = (feature: unknown): boolean =>
    text(
      (feature as { properties?: { countrycode?: unknown } })?.properties?.countrycode,
    ).toUpperCase() === 'CH'
  // Treffer aus der Schweiz zuerst, sonst in der Reihenfolge von Photon.
  const ordered = [...features.filter(swiss), ...features.filter((f) => !swiss(f))]
  const hits: PlaceSearchHitDto[] = []
  for (const feature of ordered) {
    const p = ((feature as { properties?: unknown })?.properties ?? {}) as Record<string, unknown>
    const coordinates = (feature as { geometry?: { coordinates?: unknown } })?.geometry?.coordinates
    const street = text(p.street)
    const houseNumber = text(p.housenumber)
    const city = text(p.city) || text(p.town) || text(p.village) || text(p.locality)
    const rawName = text(p.name)
    const name = rawName
      ? suggestedName(rawName, city)
      : [street, houseNumber].filter(Boolean).join(' ') || city
    if (!name) continue
    hits.push({
      name,
      address: swissAddress({ street, houseNumber, postcode: text(p.postcode), city }),
      kind: 'STORE',
      lat: Array.isArray(coordinates) ? number(coordinates[1]) : null,
      lon: Array.isArray(coordinates) ? number(coordinates[0]) : null,
      source: 'PHOTON',
      osmId: osmIdOf(p.osm_type, p.osm_id),
    })
  }
  return unique(hits)
}

/** Nominatim (`format=jsonv2&addressdetails=1`): eine Liste mit `address`. */
export function nominatimHits(payload: unknown): PlaceSearchHitDto[] {
  if (!Array.isArray(payload)) return []
  const hits: PlaceSearchHitDto[] = []
  for (const item of payload) {
    const row = (item ?? {}) as Record<string, unknown>
    const a = (row.address ?? {}) as Record<string, unknown>
    const street = text(a.road) || text(a.pedestrian) || text(a.footway)
    const houseNumber = text(a.house_number)
    const city =
      text(a.city) || text(a.town) || text(a.village) || text(a.municipality) || text(a.suburb)
    // Bei Hausadressen beginnt `display_name` mit der Hausnummer («20,
    // Bankstrasse, …»): dann nicht «20 Uster», sondern Strasse und Nummer.
    const head = text(text(row.display_name).split(',')[0])
    const headUsable = head !== '' && head !== houseNumber && !/^\d+\s*\p{L}?$/u.test(head)
    const rawName = text(row.name) || (street ? '' : headUsable ? head : '')
    const name = rawName
      ? suggestedName(rawName, city)
      : [street, houseNumber].filter(Boolean).join(' ') || city
    if (!name) continue
    hits.push({
      name,
      address: swissAddress({ street, houseNumber, postcode: text(a.postcode), city }),
      kind: 'STORE',
      lat: number(row.lat),
      lon: number(row.lon),
      source: 'NOMINATIM',
      osmId: osmIdOf(row.osm_type, row.osm_id),
    })
  }
  return unique(hits)
}

/** Doppelte (gleicher Name und gleiche Adresse) fallen weg; höchstens `PLACE_SEARCH_LIMIT`. */
function unique(hits: PlaceSearchHitDto[]): PlaceSearchHitDto[] {
  const seen = new Set<string>()
  const out: PlaceSearchHitDto[] = []
  for (const hit of hits) {
    const key = `${hit.name.toLocaleLowerCase('de-CH')}|${(hit.address ?? '').toLocaleLowerCase('de-CH')}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(hit)
    if (out.length >= PLACE_SEARCH_LIMIT) break
  }
  return out
}
