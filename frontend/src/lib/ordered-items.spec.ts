import type { ProcurementItemDto } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import { orderable, reorderRequests, splitShoppingList } from './ordered-items'

function item(id: string, overrides: Partial<ProcurementItemDto> = {}): ProcurementItemDto {
  return {
    id,
    name: id,
    quantity: null,
    note: null,
    neededBy: null,
    acquiredAt: null,
    listedAt: '2026-12-20T10:00:00.000Z',
    orderedAt: null,
    orderedShopId: null,
    orderedShopName: null,
    state: 'OPEN',
    mainShopId: null,
    shops: [],
    shipments: [],
    missing: [],
    notNeeded: [],
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides,
  }
}

const bestellt = (id: string, at: string, shop: string | null = 'digitec') =>
  item(id, { state: 'ORDERED', orderedAt: at, orderedShopId: shop, orderedShopName: shop })

describe('splitShoppingList', () => {
  it('trennt offen, bestellt und besorgt; zurück bleibt aktiv', () => {
    const parts = splitShoppingList([
      item('milch'),
      bestellt('maus', '2026-12-22T09:00:00.000Z'),
      bestellt('kabel', '2026-12-21T09:00:00.000Z'),
      item('brot', { state: 'ACQUIRED', acquiredAt: '2026-12-21T08:00:00.000Z' }),
      item('eier', { state: 'ACQUIRED', acquiredAt: '2026-12-22T08:00:00.000Z' }),
      item('schuhe', { state: 'RETURNING', acquiredAt: '2026-12-01T08:00:00.000Z' }),
      item('stuhl', { state: 'ON_THE_WAY' }),
    ])
    expect(parts.active.map((i) => i.id)).toEqual(['milch', 'schuhe', 'stuhl'])
    expect(parts.ordered.map((i) => i.id)).toEqual(['kabel', 'maus'])
    expect(parts.acquired.map((i) => i.id)).toEqual(['eier', 'brot'])
  })

  it('zeigt einen abgehakten bestellten Artikel unter «Besorgt»', () => {
    const abgehakt = item('maus', {
      state: 'ACQUIRED',
      acquiredAt: '2026-12-22T10:00:00.000Z',
      orderedAt: '2026-12-22T09:00:00.000Z',
    })
    expect(splitShoppingList([abgehakt]).acquired).toHaveLength(1)
  })
})

describe('orderable', () => {
  it('lässt nur Offenes zu', () => {
    const items = [
      item('a'),
      bestellt('b', '2026-12-22T09:00:00.000Z'),
      item('c', { state: 'ON_THE_WAY' }),
      item('d', { state: 'ACQUIRED', acquiredAt: 'x' }),
    ]
    expect(orderable(items).map((i) => i.id)).toEqual(['a'])
  })
})

describe('reorderRequests', () => {
  it('fasst gleiche Orte und «seit» zusammen, lässt Unbestelltes weg', () => {
    const at = '2026-12-22T09:00:00.000Z'
    expect(
      reorderRequests([
        bestellt('a', at),
        bestellt('b', at),
        bestellt('c', at, null),
        bestellt('d', '2026-12-21T09:00:00.000Z'),
        item('e'),
      ]),
    ).toEqual([
      { itemIds: ['a', 'b'], ordered: true, shopId: 'digitec', orderedAt: at },
      { itemIds: ['c'], ordered: true, shopId: null, orderedAt: at },
      {
        itemIds: ['d'],
        ordered: true,
        shopId: 'digitec',
        orderedAt: '2026-12-21T09:00:00.000Z',
      },
    ])
  })
})
