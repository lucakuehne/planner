import { describe, expect, it } from 'vitest'
import {
  matchShop,
  parseDateWord,
  parseItemShorthand,
  parseShipmentShorthand,
  resolveShopQuery,
  shopNameFromQuery,
} from './shorthand.js'

// Der 01.12.2026 ist ein Dienstag.
const HEUTE = '2026-12-01'

const date = (word: string, today = HEUTE): string | null =>
  parseDateWord([word], 0, today)?.date ?? null

describe('parseDateWord', () => {
  it('kennt heute, morgen und übermorgen', () => {
    expect(date('heute')).toBe('2026-12-01')
    expect(date('Morgen')).toBe('2026-12-02')
    expect(date('übermorgen')).toBe('2026-12-03')
    expect(date('uebermorgen')).toBe('2026-12-03')
  })

  it('meint mit einem Wochentag den nächsten ab heute', () => {
    expect(date('di')).toBe('2026-12-01')
    expect(date('mi')).toBe('2026-12-02')
    expect(date('Freitag')).toBe('2026-12-04')
    expect(date('mo')).toBe('2026-12-07')
    expect(date('son,')).toBe('2026-12-06')
  })

  it('liest Daten mit und ohne Jahr', () => {
    expect(date('12.12.')).toBe('2026-12-12')
    expect(date('12.12')).toBe('2026-12-12')
    expect(date('12.12.26')).toBe('2026-12-12')
    expect(date('3.1.2027')).toBe('2027-01-03')
  })

  it('nimmt bei einem Datum ohne Jahr das nächste Vorkommen', () => {
    expect(date('30.11.')).toBe('2027-11-30')
    expect(date('01.12.')).toBe('2026-12-01')
  })

  it('lässt ungültige Daten Text bleiben', () => {
    expect(date('31.02.')).toBeNull()
    expect(date('31.02.2027')).toBeNull()
    expect(date('13.13.')).toBeNull()
    expect(date('Paket')).toBeNull()
  })

  it('findet den 29.02. im nächsten Schaltjahr', () => {
    expect(date('29.02.')).toBe('2028-02-29')
  })
})

describe('parseItemShorthand', () => {
  const cases: Array<[string, string, string | null, string[], string | null]> = [
    ['Milch 2l @coop bis fr', 'Milch', '2l', ['coop'], '2026-12-04'],
    ['4 Stühle @pfister', 'Stühle', '4', ['pfister'], null],
    ['Batterien AA @digitec @coop', 'Batterien AA', null, ['digitec', 'coop'], null],
    ['Brot bis morgen', 'Brot', null, [], '2026-12-02'],
    ['bis fr', '', null, [], '2026-12-04'],
  ]

  for (const [input, name, quantity, shopQueries, neededBy] of cases) {
    it(`«${input}»`, () => {
      const parsed = parseItemShorthand(input, HEUTE)
      expect(parsed.name).toBe(name)
      expect(parsed.quantity).toBe(quantity)
      expect(parsed.shopQueries).toEqual(shopQueries)
      expect(parsed.neededBy).toBe(neededBy)
      expect(parsed.errors).toEqual(name === '' ? ['Der Name fehlt.'] : [])
    })
  }

  it('erkennt Zahl und Einheit als zwei Wörter', () => {
    const parsed = parseItemShorthand('Milch 2 l', HEUTE)
    expect(parsed.quantity).toBe('2 l')
    expect(parsed.name).toBe('Milch')
  })

  it('nimmt nur die erste Mengenangabe', () => {
    const parsed = parseItemShorthand('6 Eier 500g', HEUTE)
    expect(parsed.quantity).toBe('6')
    expect(parsed.name).toBe('Eier 500g')
  })

  it('liest bei Artikeln ein Datum nur mit «bis»', () => {
    // Sonst würde «1.5» (Liter) zum 1. Mai.
    const parsed = parseItemShorthand('Milch 1.5', HEUTE)
    expect(parsed.quantity).toBe('1.5')
    expect(parsed.neededBy).toBeNull()
    expect(parseItemShorthand('Brot fr', HEUTE).name).toBe('Brot fr')
  })
})

describe('parseShipmentShorthand', () => {
  it('«Paket @digitec do»', () => {
    expect(parseShipmentShorthand('Paket @digitec do', HEUTE)).toEqual({
      kind: 'EXPECTED',
      direction: 'IN',
      outKind: null,
      title: '',
      merchantQuery: 'digitec',
      placeQuery: null,
      date: '2026-12-03',
      tracking: null,
      replaceNeeded: false,
    })
  })

  it('«abholen @post bis 12.12.»', () => {
    const parsed = parseShipmentShorthand('abholen @post bis 12.12.', HEUTE)
    expect(parsed.kind).toBe('READY')
    expect(parsed.direction).toBe('IN')
    expect(parsed.placeQuery).toBe('post')
    expect(parsed.merchantQuery).toBeNull()
    expect(parsed.date).toBe('2026-12-12')
    expect(parsed.title).toBe('')
  })

  it('«liegt bereit» mit zweitem @ als Händler', () => {
    const parsed = parseShipmentShorthand('liegt bereit @post @zalando Schuhe', HEUTE)
    expect(parsed.kind).toBe('READY')
    expect(parsed.placeQuery).toBe('post')
    expect(parsed.merchantQuery).toBe('zalando')
    expect(parsed.title).toBe('Schuhe')
  })

  it('«retour zalando bis 15.12. ersatz»', () => {
    const parsed = parseShipmentShorthand('retour zalando bis 15.12. ersatz', HEUTE)
    expect(parsed).toMatchObject({
      kind: 'RETURN',
      direction: 'OUT',
      outKind: 'RETURN',
      merchantQuery: 'zalando',
      placeQuery: null,
      date: '2026-12-15',
      title: '',
      replaceNeeded: true,
    })
  })

  it('«retour zalando Schuhe bis 15.12.» behält den Händler im Titel', () => {
    const parsed = parseShipmentShorthand('retour zalando Schuhe bis 15.12.', HEUTE)
    expect(parsed.merchantQuery).toBe('zalando')
    expect(parsed.title).toBe('zalando Schuhe')
    expect(parsed.date).toBe('2026-12-15')
    expect(parsed.replaceNeeded).toBe(false)
  })

  it('«verschicken Geschenk Mami @post bis fr»', () => {
    const parsed = parseShipmentShorthand('verschicken Geschenk Mami @post bis fr', HEUTE)
    expect(parsed).toMatchObject({
      kind: 'SEND',
      direction: 'OUT',
      outKind: 'SEND',
      merchantQuery: null,
      placeQuery: 'post',
      date: '2026-12-04',
      title: 'Geschenk Mami',
    })
  })

  it('erkennt «Rücksendung» und «zurück» mit Umlaut', () => {
    expect(parseShipmentShorthand('Rücksendung Zalando', HEUTE).kind).toBe('RETURN')
    expect(parseShipmentShorthand('zurück digitec', HEUTE).kind).toBe('RETURN')
  })

  it('lässt «so» mitten im Text Text bleiben', () => {
    const parsed = parseShipmentShorthand('Paket so gross', HEUTE)
    expect(parsed.date).toBeNull()
    expect(parsed.title).toBe('Paket so gross')
  })

  it('lässt «ersatz» ausserhalb einer Rücksendung im Titel', () => {
    expect(parseShipmentShorthand('Ersatz Kabel @digitec', HEUTE).title).toBe('Ersatz Kabel')
  })

  it('erkennt Sendungsnummern und Links', () => {
    expect(parseShipmentShorthand('Monitor 99.12.345678.90123456', HEUTE).tracking).toBe(
      '99.12.345678.90123456',
    )
    const link = parseShipmentShorthand('Monitor https://post.ch/track?n=1', HEUTE)
    expect(link.tracking).toBe('https://post.ch/track?n=1')
    expect(link.title).toBe('Monitor')
    // Zu wenige Ziffern: ein Produktname, keine Nummer.
    expect(parseShipmentShorthand('Monitor ABCDEFGHIJ12', HEUTE).tracking).toBeNull()
  })

  it('nimmt ein Datum mit vierstelligem Jahr am Ende als Datum, nicht als Nummer', () => {
    const parsed = parseShipmentShorthand('Paket @digitec 12.12.2026', HEUTE)
    expect(parsed.tracking).toBeNull()
    expect(parsed.date).toBe('2026-12-12')
    const ready = parseShipmentShorthand('abholen @post 24.12.2026', HEUTE)
    expect(ready.tracking).toBeNull()
    expect(ready.date).toBe('2026-12-24')
  })
})

describe('matchShop', () => {
  const shops = [
    { id: 'coop', name: 'Coop' },
    { id: 'coop-city', name: 'Coop City' },
    { id: 'migros', name: 'Migros' },
    { id: 'post-bhf', name: 'Post Bahnhof' },
    { id: 'post-dorf', name: 'Post Dorf' },
    { id: 'zuerich', name: 'Zürich Bäckerei' },
  ]

  it('findet exakt, ohne Gross/Klein', () => {
    expect(matchShop('coop', shops)).toBe('coop')
    expect(matchShop('@MIGROS', shops)).toBe('migros')
  })

  it('findet einen eindeutigen Präfix', () => {
    expect(matchShop('mig', shops)).toBe('migros')
    expect(matchShop('zuerich', shops)).toBe('zuerich')
  })

  it('gibt bei mehrdeutigem Präfix und ohne Treffer null', () => {
    expect(matchShop('post', shops)).toBeNull()
    expect(matchShop('denner', shops)).toBeNull()
  })

  it('unterscheidet «neu» von «nicht eindeutig»', () => {
    expect(resolveShopQuery('post', shops)).toEqual({
      kind: 'AMBIGUOUS',
      shopIds: ['post-bhf', 'post-dorf'],
    })
    expect(resolveShopQuery('denner', shops)).toEqual({ kind: 'NEW' })
    expect(resolveShopQuery('coop', shops)).toEqual({ kind: 'MATCH', shopId: 'coop' })
  })

  it('macht aus dem @-Wort einen Ladennamen', () => {
    expect(shopNameFromQuery('denner')).toBe('Denner')
    expect(shopNameFromQuery('@ikea')).toBe('Ikea')
  })
})
