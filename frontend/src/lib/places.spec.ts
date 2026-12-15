import { describe, expect, it } from 'vitest'
import {
  mapsUrl,
  normalizeWebsite,
  orderPlaces,
  placeByName,
  placeUsageText,
  placesInOrder,
  placesSummary,
  recentPlaceIds,
  rememberPlaces,
  websiteError,
  type StorageLike,
} from './places'

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  }
}

describe('Orte (Entwurf Orte, O1–O3)', () => {
  it('oeffnet Adressen auf Apple-Geraeten in Apple Karten, sonst in Google Maps', () => {
    expect(mapsUrl('Bahnhofstrasse 1, Hinwil', 'IOS')).toBe(
      'https://maps.apple.com/?q=Bahnhofstrasse%201%2C%20Hinwil',
    )
    expect(mapsUrl('Bahnhofstrasse 1', 'MAC')).toContain('maps.apple.com')
    expect(mapsUrl('Bahnhofstrasse 1', 'ANDROID')).toBe(
      'https://www.google.com/maps/search/?api=1&query=Bahnhofstrasse%201',
    )
    expect(mapsUrl('Bahnhofstrasse 1', 'WINDOWS')).toContain('google.com/maps')
    expect(mapsUrl('  ', 'IOS')).toBeNull()
    expect(mapsUrl(null, 'IOS')).toBeNull()
  })

  it('prueft die Website wie der Server', () => {
    expect(websiteError('')).toBeNull()
    expect(websiteError('https://prepmymeal.ch')).toBeNull()
    expect(websiteError('prepmymeal.ch')).toMatch(/http/)
    expect(websiteError(`https://${'a'.repeat(2000)}`)).toMatch(/zu lang/)
  })

  it('ergaenzt https:// bei einem nackten Domainnamen', () => {
    expect(normalizeWebsite(' galaxus.ch ')).toBe('https://galaxus.ch')
    expect(normalizeWebsite('www.prepmymeal.ch/de/menu')).toBe('https://www.prepmymeal.ch/de/menu')
    expect(normalizeWebsite('http://a.ch')).toBe('http://a.ch')
    expect(normalizeWebsite('ftp://a.ch')).toBe('ftp://a.ch')
    expect(normalizeWebsite('kein link')).toBe('kein link')
    expect(normalizeWebsite('')).toBe('')
  })

  it('fasst die Orte einer Aufgabe kurz zusammen', () => {
    expect(placesSummary([])).toBe('')
    // Ein Ort im Papierkorb steht hinten.
    expect(
      placesSummary([
        { name: 'Alt', deleted: true },
        { name: 'Wetzikon', deleted: false },
      ]),
    ).toBe('Wetzikon +1')
    expect(placesSummary([{ name: 'Waschstrasse Hinwil' }])).toBe('Waschstrasse Hinwil')
    expect(placesSummary([{ name: 'Waschstrasse Hinwil' }, { name: 'Wetzikon' }])).toBe(
      'Waschstrasse Hinwil +1',
    )
  })

  it('stellt im Ladenmodus den aktuellen Ort vorne', () => {
    const places = [
      { id: 'a', name: 'Ort A' },
      { id: 'b', name: 'Ort B' },
      { id: 'c', name: 'Ort C' },
    ]
    expect(placesSummary(places, 'b')).toBe('Ort B +2')
    expect(placesInOrder(places, 'c').map((place) => place.id)).toEqual(['c', 'a', 'b'])
    // Unbekannt oder ohne Angabe: wie bisher.
    expect(placesSummary(places, 'x')).toBe('Ort A +2')
    expect(placesSummary(places)).toBe('Ort A +2')
  })

  it('merkt sich zuletzt benutzte Orte, neueste zuerst und ohne Doppel', () => {
    const storage = memoryStorage()
    expect(recentPlaceIds(storage)).toEqual([])
    rememberPlaces(['a', 'b'], storage)
    rememberPlaces(['c', 'a'], storage)
    expect(recentPlaceIds(storage)).toEqual(['c', 'a', 'b'])
    storage.data.set('planner.recent-places', 'kaputt')
    expect(recentPlaceIds(storage)).toEqual([])
  })

  it('ordnet zuletzt benutzte Orte vor die uebrigen und sucht ohne Akzente', () => {
    const places = [
      { id: '1', name: 'Coop' },
      { id: '2', name: 'Migros' },
      { id: '3', name: 'Bäckerei' },
      { id: '4', name: 'Waschstrasse Hinwil' },
    ]
    expect(orderPlaces(places, ['4', '2']).map((p) => p.name)).toEqual([
      'Waschstrasse Hinwil',
      'Migros',
      'Bäckerei',
      'Coop',
    ])
    expect(orderPlaces(places, [], 'backer').map((p) => p.name)).toEqual(['Bäckerei'])
    expect(orderPlaces(places, [], 'O').map((p) => p.name)).toEqual(['Coop', 'Migros'])
  })

  it('findet einen Ort beim genauen Namen', () => {
    const places = [{ name: 'Coop' }, { name: 'Praxis Meier' }]
    expect(placeByName(places, ' coop ')).toEqual({ name: 'Coop' })
    expect(placeByName(places, 'Coop Bahnhof')).toBeNull()
    expect(placeByName(places, '')).toBeNull()
  })
})

describe('placeUsageText', () => {
  it('nennt, wo ein Ort im Papierkorb noch steht', () => {
    expect(placeUsageText({ tasks: 2, events: 1, items: 0, shipments: 0, series: 0 })).toBe(
      'noch an 2 Aufgaben, 1 Termin',
    )
    expect(placeUsageText({ tasks: 0, events: 0, items: 1, shipments: 2, series: 0 })).toBe(
      'noch an 1 Besorgung, 2 Sendungen',
    )
    expect(placeUsageText({ tasks: 0, events: 0, items: 0, shipments: 0, series: 0 })).toBeNull()
    expect(placeUsageText({ tasks: 0, events: 0, items: 0, shipments: 0, series: 1 })).toBe(
      'noch an 1 Serie',
    )
    expect(placeUsageText(null)).toBeNull()
  })
})
