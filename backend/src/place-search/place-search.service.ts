import { Inject, Injectable, Logger } from '@nestjs/common'
import { PLACE_SEARCH_MIN_CHARS, type PlaceSearchResponseDto } from '@planner/shared'
import { CONFIG, type AppConfig } from '../config/env'
import {
  PLACE_SEARCH_CLIENT,
  PlaceSearchNetworkBlockedError,
  PlaceSearchUpstreamError,
  type PlaceSearchClient,
} from './place-search-client'

export const PLACE_SEARCH_UNAVAILABLE =
  'Die Ortssuche ist gerade nicht erreichbar. Name und Adresse bitte selbst eintippen.'
export const PLACE_SEARCH_BUSY =
  'Gerade wird zu viel gesucht. Bitte kurz warten oder Name und Adresse selbst eintippen.'

/**
 * Ortssuche (`docs/spec-ortssuche.md`): nie ein Fehler an die Oberfläche,
 * sondern eine leere Liste mit Hinweis. Abgeschaltet meldet sie
 * `enabled: false`, dann blendet die Oberfläche die Suche aus.
 */
@Injectable()
export class PlaceSearchService {
  private readonly logger = new Logger('Ortssuche')

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(PLACE_SEARCH_CLIENT) private readonly client: PlaceSearchClient,
  ) {}

  /**
   * `explicit`: «Genauer suchen» (Nominatim). Sonst nur Photon; ohne Treffer
   * oder bei einer Störung meldet `more`, ob «Genauer suchen» Sinn hat.
   */
  async search(query: string | undefined, explicit = false): Promise<PlaceSearchResponseDto> {
    if (!this.config.placeSearch.enabled) {
      return { enabled: false, hits: [], notice: null, more: false }
    }
    const q = (query ?? '').trim()
    if (q.length < PLACE_SEARCH_MIN_CHARS) {
      return { enabled: true, hits: [], notice: null, more: false }
    }
    const more = () => !explicit && this.client.nominatimReady()
    try {
      const hits = await this.client.search(q, { explicit })
      return { enabled: true, hits, notice: null, more: hits.length === 0 && more() }
    } catch (error) {
      if (error instanceof PlaceSearchNetworkBlockedError) throw error
      const busy = error instanceof PlaceSearchUpstreamError && error.failure === 'RATE_LIMIT'
      // Nie den Suchtext loggen, nur die Art des Fehlers.
      this.logger.warn(error instanceof Error ? error.message : 'Ortssuche fehlgeschlagen')
      return {
        enabled: true,
        hits: [],
        notice: busy ? PLACE_SEARCH_BUSY : PLACE_SEARCH_UNAVAILABLE,
        more: more(),
      }
    }
  }
}
