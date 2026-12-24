import { z } from 'zod'

/**
 * Ortssuche beim Anlegen eines Orts (`docs/spec-ortssuche.md`): Der Server
 * fragt OpenStreetMap (beim Tippen Photon, auf ausdrücklichen Wunsch
 * «Genauer suchen» Nominatim) und gibt Treffer mit Name und Adresse zurück. Gespeichert wird nichts davon; die Oberfläche füllt
 * damit nur Name und Adresse des neuen Orts vor.
 */

/** Kürzere Suchtexte gehen nicht an den Dienst (leere Trefferliste). */
export const PLACE_SEARCH_MIN_CHARS = 3
/** Längere Suchtexte werden abgeschnitten. */
export const PLACE_SEARCH_MAX_CHARS = 200
/** Höchstens so viele Treffer. */
export const PLACE_SEARCH_LIMIT = 8

/** Woher ein Treffer stammt (beide aus OpenStreetMap). */
export const PLACE_SEARCH_SOURCES = ['PHOTON', 'NOMINATIM'] as const
export const placeSearchSourceSchema = z.enum(PLACE_SEARCH_SOURCES)
export type PlaceSearchSource = z.infer<typeof placeSearchSourceSchema>

export const placeSearchHitSchema = z.object({
  /** Name des Orts, z.B. «Coop Uster»; nie leer. */
  name: z.string(),
  /** Schweizer Format «Strasse Nr, PLZ Ort»; `null`, wenn nichts bekannt ist. */
  address: z.string().nullable(),
  /** Vorschlag für die Art des neuen Orts: Treffer sind immer vor Ort. */
  kind: z.literal('STORE'),
  /** Koordinaten (WGS84), nur zur Anzeige; werden nicht gespeichert. */
  lat: z.number().nullable(),
  lon: z.number().nullable(),
  source: placeSearchSourceSchema,
  /** OpenStreetMap-Kennung wie `N123` (Knoten), `W…` (Weg), `R…` (Relation). */
  osmId: z.string().nullable(),
})
export type PlaceSearchHitDto = z.infer<typeof placeSearchHitSchema>

export const placeSearchResponseSchema = z.object({
  /** `false`: die Suche ist abgeschaltet (`PLACE_SEARCH_ENABLED=false`). */
  enabled: z.boolean(),
  hits: z.array(placeSearchHitSchema),
  /** Hinweis, wenn die Suche gerade nicht ging («Ortssuche nicht erreichbar …»). */
  notice: z.string().nullable(),
  /**
   * Beim Tippen nichts gefunden (oder Photon gestört), und Nominatim nimmt
   * Anfragen an: Die Oberfläche bietet «Genauer suchen» an, das mit
   * `explicit=1` sucht. Nie beim Tippen selbst (Nutzungsregeln Nominatim).
   */
  more: z.boolean(),
})
export type PlaceSearchResponseDto = z.infer<typeof placeSearchResponseSchema>
