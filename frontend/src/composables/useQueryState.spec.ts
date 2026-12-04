import { describe, expect, it } from 'vitest'
import { mergeQuery, stillPending } from './useQueryState'

/**
 * Der Kern von `useQueryState`: aus Adresse plus offenen Änderungen wird die
 * Adresse, die geschrieben wird. Fehler hier sind still — ein verschluckter
 * Parameter sieht aus wie ein absichtlich zurückgesetzter Filter.
 */
describe('mergeQuery', () => {
  it('lässt fremde Parameter unangetastet', () => {
    // Die Liste kennt `raster` nicht; sie darf es dem Kalender nicht wegnehmen.
    expect(mergeQuery({ raster: 'monat', datum: '2026-03-01' }, { q: 'urlaub' })).toEqual({
      raster: 'monat',
      datum: '2026-03-01',
      q: 'urlaub',
    })
  })

  it('entfernt einen Parameter, der auf undefined gesetzt wird', () => {
    expect(mergeQuery({ tag: 'abc', q: 'x' }, { tag: undefined })).toEqual({ q: 'x' })
  })

  it('nimmt leere Werte gar nicht erst auf', () => {
    expect(mergeQuery({ q: '' }, { tag: '' })).toEqual({})
  })

  it('lässt die offene Änderung gewinnen', () => {
    expect(mergeQuery({ q: 'alt' }, { q: 'neu' })).toEqual({ q: 'neu' })
  })

  it('nimmt mehrere Änderungen desselben Ticks zusammen', () => {
    // „Auf einen Tag springen" setzt Datum und Raster gleichzeitig; ohne das
    // Sammeln verschluckte die zweite Änderung die erste.
    expect(mergeQuery({ tag: 'a' }, { datum: '2026-03-10', raster: 'tag' })).toEqual({
      tag: 'a',
      datum: '2026-03-10',
      raster: 'tag',
    })
  })
})

describe('stillPending', () => {
  const route = (query: Record<string, string>) => (key: string) => query[key]

  it('räumt weg, was in der Adresse angekommen ist', () => {
    expect(stillPending({ q: 'urlaub' }, route({ q: 'urlaub' }))).toEqual({})
  })

  it('behält, was noch nicht angekommen ist', () => {
    // Zwischen Tastendruck und aufgelöster Navigation wurde weitergetippt.
    expect(stillPending({ q: 'urlaubs' }, route({ q: 'urlaub' }))).toEqual({ q: 'urlaubs' })
  })

  it('behandelt das Entfernen wie jeden anderen Wert', () => {
    expect(stillPending({ tag: undefined }, route({}))).toEqual({})
    expect(stillPending({ tag: undefined }, route({ tag: 'abc' }))).toEqual({
      tag: undefined,
    })
  })
})
