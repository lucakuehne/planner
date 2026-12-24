import type { PlaceSearchHitDto } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import { fieldsFromHit, hitKey, placeSearchText, placeSearchWanted } from './place-search'

const hit = (over: Partial<PlaceSearchHitDto> = {}): PlaceSearchHitDto => ({
  name: 'Coop Uster',
  address: 'Bankstrasse 20, 8610 Uster',
  kind: 'STORE',
  lat: 47.35,
  lon: 8.72,
  source: 'PHOTON',
  osmId: 'N1',
  ...over,
})

describe('Ortssuche: reine Logik', () => {
  it('sucht erst ab drei Zeichen, Leerraum zählt nicht', () => {
    expect(placeSearchWanted('Co')).toBe(false)
    expect(placeSearchWanted('  Co  ')).toBe(false)
    expect(placeSearchWanted('Coo')).toBe(true)
    expect(placeSearchText('  Coop   Uster ')).toBe('Coop Uster')
  })

  it('füllt Name und Adresse aus dem Treffer (ohne Adresse leer)', () => {
    expect(fieldsFromHit(hit())).toEqual({
      name: 'Coop Uster',
      address: 'Bankstrasse 20, 8610 Uster',
    })
    expect(fieldsFromHit(hit({ address: null })).address).toBe('')
    expect(fieldsFromHit(hit({ name: 'x'.repeat(150) })).name).toHaveLength(100)
  })

  it('nimmt die OSM-Kennung als Schlüssel, sonst Name und Adresse', () => {
    expect(hitKey(hit(), 0)).toBe('N1')
    expect(hitKey(hit({ osmId: null }), 2)).toBe('2:Coop Uster|Bankstrasse 20, 8610 Uster')
  })
})
