import { describe, expect, it } from 'vitest'
import { resolveShopQuery, shopNameFromQuery } from './shop-query.js'

describe('resolveShopQuery', () => {
  const shops = [
    { id: 'coop', name: 'Coop' },
    { id: 'coop-city', name: 'Coop City' },
    { id: 'migros', name: 'Migros' },
    { id: 'post-bhf', name: 'Post Bahnhof' },
    { id: 'post-dorf', name: 'Post Dorf' },
    { id: 'zuerich', name: 'Zürich Bäckerei' },
  ]

  it('findet exakt, ohne Gross/Klein', () => {
    expect(resolveShopQuery('coop', shops)).toEqual({ kind: 'MATCH', shopId: 'coop' })
    expect(resolveShopQuery('@MIGROS', shops)).toEqual({ kind: 'MATCH', shopId: 'migros' })
  })

  it('findet einen eindeutigen Präfix, auch mit ae für ä', () => {
    expect(resolveShopQuery('mig', shops)).toEqual({ kind: 'MATCH', shopId: 'migros' })
    expect(resolveShopQuery('zuerich', shops)).toEqual({ kind: 'MATCH', shopId: 'zuerich' })
  })

  it('unterscheidet «neu» von «nicht eindeutig»', () => {
    expect(resolveShopQuery('post', shops)).toEqual({
      kind: 'AMBIGUOUS',
      shopIds: ['post-bhf', 'post-dorf'],
    })
    expect(resolveShopQuery('denner', shops)).toEqual({ kind: 'NEW' })
    expect(resolveShopQuery('  ', shops)).toEqual({ kind: 'NEW' })
  })
})

describe('shopNameFromQuery', () => {
  it('macht aus dem Wort einen Ladennamen', () => {
    expect(shopNameFromQuery('denner')).toBe('Denner')
    expect(shopNameFromQuery('@ikea')).toBe('Ikea')
  })
})
