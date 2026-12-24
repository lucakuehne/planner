import { describe, expect, it } from 'vitest'
import { nominatimHits, photonHits, suggestedName, swissAddress } from './place-search-normalize'

describe('swissAddress', () => {
  it('schreibt «Strasse Nr, PLZ Ort» und lässt Fehlendes weg', () => {
    expect(
      swissAddress({ street: 'Bankstrasse', houseNumber: '20', postcode: '8610', city: 'Uster' }),
    ).toBe('Bankstrasse 20, 8610 Uster')
    expect(swissAddress({ postcode: '8610', city: 'Uster' })).toBe('8610 Uster')
    expect(swissAddress({ street: 'Bankstrasse' })).toBe('Bankstrasse')
    expect(swissAddress({})).toBeNull()
  })
})

describe('suggestedName', () => {
  it('hängt den Ort an, wenn er nicht schon im Namen steht', () => {
    expect(suggestedName('Coop', 'Uster')).toBe('Coop Uster')
    expect(suggestedName('Coop Uster Illuster', 'Uster')).toBe('Coop Uster Illuster')
    expect(suggestedName('Migros', '')).toBe('Migros')
  })

  it('vergleicht den Ort als ganzes Wort', () => {
    expect(suggestedName('Coop Ausserholligen', 'Au')).toBe('Coop Ausserholligen Au')
    expect(suggestedName('Volg Au', 'Au')).toBe('Volg Au')
    expect(suggestedName('Coop St. Gallen-West', 'St. Gallen')).toBe('Coop St. Gallen-West')
  })
})

describe('photonHits', () => {
  it('nimmt Name, Adresse, Koordinaten und Kennung; Schweizer Treffer zuerst', () => {
    const hits = photonHits({
      type: 'FeatureCollection',
      features: [
        {
          geometry: { type: 'Point', coordinates: [9.0, 48.0] },
          properties: {
            name: 'Coop',
            city: 'Konstanz',
            countrycode: 'DE',
            osm_type: 'N',
            osm_id: 1,
          },
        },
        {
          geometry: { type: 'Point', coordinates: [8.7167, 47.3477] },
          properties: {
            name: 'Coop',
            street: 'Bankstrasse',
            housenumber: '20',
            postcode: '8610',
            city: 'Uster',
            countrycode: 'CH',
            osm_type: 'W',
            osm_id: 4711,
          },
        },
      ],
    })
    expect(hits[0]).toEqual({
      name: 'Coop Uster',
      address: 'Bankstrasse 20, 8610 Uster',
      kind: 'STORE',
      lat: 47.3477,
      lon: 8.7167,
      source: 'PHOTON',
      osmId: 'W4711',
    })
    expect(hits[1]?.name).toBe('Coop Konstanz')
  })

  it('übersteht fremde Formen und lässt namenlose Treffer ohne Adresse weg', () => {
    expect(photonHits(null)).toEqual([])
    expect(photonHits({ features: 'x' })).toEqual([])
    expect(photonHits({ features: [{}, { properties: { name: 42 } }] })).toEqual([])
    const [street] = photonHits({
      features: [{ properties: { street: 'Seestrasse', housenumber: '1', city: 'Uster' } }],
    })
    expect(street?.name).toBe('Seestrasse 1')
    expect(street?.lat).toBeNull()
  })

  it('entfernt Doppelte und begrenzt auf acht', () => {
    const features = Array.from({ length: 12 }, (_, i) => ({
      properties: { name: `Laden ${i % 10}`, city: 'Uster' },
    }))
    expect(photonHits({ features })).toHaveLength(8)
    const twice = [features[0], features[0]]
    expect(photonHits({ features: twice })).toHaveLength(1)
  })
})

describe('nominatimHits', () => {
  it('liest jsonv2 mit addressdetails', () => {
    const [hit] = nominatimHits([
      {
        osm_type: 'node',
        osm_id: 123,
        lat: '47.35',
        lon: '8.72',
        name: 'Coop',
        display_name: 'Coop, Bankstrasse, Uster, Schweiz',
        address: { road: 'Bankstrasse', house_number: '20', postcode: '8610', town: 'Uster' },
      },
    ])
    expect(hit).toEqual({
      name: 'Coop Uster',
      address: 'Bankstrasse 20, 8610 Uster',
      kind: 'STORE',
      lat: 47.35,
      lon: 8.72,
      source: 'NOMINATIM',
      osmId: 'N123',
    })
  })

  it('nimmt ohne Namen den ersten Teil von display_name', () => {
    const [hit] = nominatimHits([{ name: '', display_name: 'Stadthaus, Uster', address: {} }])
    expect(hit?.name).toBe('Stadthaus')
    expect(hit?.address).toBeNull()
    expect(nominatimHits({})).toEqual([])
  })

  it('nimmt bei einer Hausadresse ohne Namen Strasse und Nummer, nicht die Hausnummer', () => {
    const [hit] = nominatimHits([
      {
        name: '',
        display_name: '20, Bankstrasse, Uster, Bezirk Uster, Zürich, 8610, Schweiz',
        address: { house_number: '20', road: 'Bankstrasse', town: 'Uster', postcode: '8610' },
      },
    ])
    expect(hit?.name).toBe('Bankstrasse 20')
    expect(hit?.address).toBe('Bankstrasse 20, 8610 Uster')
  })
})
