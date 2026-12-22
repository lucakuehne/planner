import type { ProcurementItemDto } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import {
  addPlainDays,
  cheapestIndex,
  formatRappen,
  groupByMainShop,
  isHttpLink,
  nextDateOnWeekdays,
  orderedLine,
  parsePriceRappen,
  rappenToInput,
} from './procurementFormat'

describe('Preise', () => {
  it('liest Punkt und Komma', () => {
    expect(parsePriceRappen('12.90')).toBe(1290)
    expect(parsePriceRappen('12,90')).toBe(1290)
    expect(parsePriceRappen('12.9')).toBe(1290)
    expect(parsePriceRappen('12')).toBe(1200)
    expect(parsePriceRappen(" CHF 1'299.00 ")).toBe(129900)
    expect(parsePriceRappen('0.05')).toBe(5)
  })

  it('macht aus leer kein Preis und aus Unsinn einen Fehler', () => {
    expect(parsePriceRappen('')).toBeNull()
    expect(parsePriceRappen('   ')).toBeNull()
    expect(parsePriceRappen('zwölf')).toBeUndefined()
    expect(parsePriceRappen('12.905')).toBeUndefined()
    expect(parsePriceRappen('-3')).toBeUndefined()
  })

  it('zeigt Rappen als Franken', () => {
    expect(formatRappen(1290)).toBe('CHF 12.90')
    expect(formatRappen(5)).toBe('CHF 0.05')
    expect(rappenToInput(1200)).toBe('12.00')
    expect(rappenToInput(null)).toBe('')
  })

  it('kennt den guenstigsten erst ab zwei Preisen', () => {
    expect(cheapestIndex([1290])).toBeNull()
    expect(cheapestIndex([1290, null])).toBeNull()
    expect(cheapestIndex([1290, null, 990])).toBe(2)
    // Gleichstand: der erste in der Reihenfolge.
    expect(cheapestIndex([990, 990])).toBe(0)
  })

  it('erkennt Links', () => {
    expect(isHttpLink('https://www.digitec.ch/x')).toBe(true)
    expect(isHttpLink('www.digitec.ch')).toBe(false)
  })
})

describe('Kalendertage', () => {
  it('rechnet ueber die Umstellung auf Winterzeit', () => {
    expect(addPlainDays('2026-10-24', 1)).toBe('2026-10-25')
    expect(addPlainDays('2026-10-25', 1)).toBe('2026-10-26')
  })

  it('findet den naechsten gewaehlten Wochentag ab heute', () => {
    // 2026-12-01 ist ein Dienstag.
    expect(nextDateOnWeekdays('2026-12-01', [2])).toBe('2026-12-01')
    expect(nextDateOnWeekdays('2026-12-01', [4])).toBe('2026-12-03')
    expect(nextDateOnWeekdays('2026-12-01', [1])).toBe('2026-12-07')
    expect(nextDateOnWeekdays('2026-12-01', [1, 6])).toBe('2026-12-05')
  })
})

describe('Gruppen der Einkaufsliste', () => {
  function item(
    id: string,
    main: string | null,
    name = main ?? '',
    kind: 'STORE' | 'ONLINE' = 'STORE',
  ): ProcurementItemDto {
    return {
      id,
      name: id,
      quantity: null,
      note: null,
      neededBy: null,
      acquiredAt: null,
      listedAt: '',
      orderedAt: null,
      orderedShopId: null,
      orderedShopName: null,
      state: 'OPEN',
      mainShopId: main,
      shops: main
        ? [
            {
              shopId: main,
              shopName: name,
              shopKind: kind,
              position: 0,
              priceRappen: null,
              url: null,
              walkRank: null,
            },
          ]
        : [],
      shipments: [],
      missing: [],
      notNeeded: [],
      createdAt: '',
      updatedAt: '',
    }
  }

  it('gruppiert nach Hauptort, alphabetisch, Ohne Ort zuletzt', () => {
    const groups = groupByMainShop([
      item('a', null),
      item('b', 'm', 'Migros'),
      item('c', 'c', 'Coop'),
      item('d', 'm', 'Migros'),
    ])
    expect(groups.map((g) => g.name)).toEqual(['Coop', 'Migros', 'Ohne Ort'])
    expect(groups[1]!.items.map((i) => i.id)).toEqual(['b', 'd'])
    expect(groups[2]!.shopId).toBeNull()
    expect(groups.map((g) => g.kind)).toEqual(['STORE', 'STORE', null])
  })

  it('kennt die Art des Hauptorts (fuer «Online bestellen»)', () => {
    const groups = groupByMainShop([item('a', 'p', 'PrepMyMeal', 'ONLINE'), item('b', 'c', 'Coop')])
    expect(groups.map((g) => [g.name, g.kind])).toEqual([
      ['Coop', 'STORE'],
      ['PrepMyMeal', 'ONLINE'],
    ])
  })
})

describe('Bestellt', () => {
  const bestellt = {
    state: 'ORDERED' as const,
    // 22.12.2026, 10:00 Zürich
    orderedAt: '2026-12-22T09:00:00.000Z',
    orderedShopName: 'Digitec',
  }

  it('nennt Ort und «seit», nah als heute oder gestern', () => {
    expect(orderedLine(bestellt, '2026-12-22')).toBe('bestellt bei Digitec · seit heute')
    expect(orderedLine(bestellt, '2026-12-23')).toBe('bestellt bei Digitec · seit gestern')
    expect(orderedLine(bestellt, '2026-12-30')).toMatch(/^bestellt bei Digitec · seit \S+ 22\./)
  })

  it('ohne Ort nur «bestellt»; nicht bestellt: leer', () => {
    expect(orderedLine({ ...bestellt, orderedShopName: null }, '2026-12-22')).toBe(
      'bestellt · seit heute',
    )
    expect(orderedLine({ ...bestellt, state: 'ACQUIRED' }, '2026-12-22')).toBe('')
    expect(orderedLine({ ...bestellt, orderedAt: null }, '2026-12-22')).toBe('')
  })
})
