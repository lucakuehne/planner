import { describe, expect, it } from 'vitest'
import { defaultShipmentTitle, errandTaskTitle, shopTripTitle } from './titles.js'

describe('defaultShipmentTitle', () => {
  it('nennt bei IN mit Artikeln Händler, ersten Artikel und den Rest', () => {
    expect(
      defaultShipmentTitle({
        direction: 'IN',
        outKind: null,
        shopName: 'Digitec',
        itemNames: ['Monitor', 'Kabel', 'Maus'],
      }),
    ).toBe('Digitec: Monitor +2')
    expect(
      defaultShipmentTitle({
        direction: 'IN',
        outKind: null,
        shopName: null,
        itemNames: ['Lampe'],
      }),
    ).toBe('Lampe')
  })

  it('nennt bei IN ohne Artikel den Absender', () => {
    expect(
      defaultShipmentTitle({ direction: 'IN', outKind: null, shopName: 'Digitec', itemNames: [] }),
    ).toBe('Paket von Digitec')
    expect(
      defaultShipmentTitle({ direction: 'IN', outKind: null, shopName: null, itemNames: [] }),
    ).toBe('Paket')
  })

  it('nennt Rücksendungen und Verschicken', () => {
    expect(
      defaultShipmentTitle({
        direction: 'OUT',
        outKind: 'RETURN',
        shopName: 'Zalando',
        itemNames: ['Schuhe'],
      }),
    ).toBe('Rücksendung Zalando')
    expect(
      defaultShipmentTitle({ direction: 'OUT', outKind: 'RETURN', shopName: null, itemNames: [] }),
    ).toBe('Rücksendung')
    expect(
      defaultShipmentTitle({ direction: 'OUT', outKind: 'SEND', shopName: null, itemNames: [] }),
    ).toBe('Paket verschicken')
  })

  it('kürzt auf 300 Zeichen', () => {
    const title = defaultShipmentTitle({
      direction: 'IN',
      outKind: null,
      shopName: 'Laden',
      itemNames: ['x'.repeat(400)],
    })
    expect(title).toHaveLength(300)
  })
})

describe('errandTaskTitle', () => {
  it('nennt Abholen, Rücksendung und Verschicken mit Ort', () => {
    expect(errandTaskTitle('IN', null, 'Post Bahnhof')).toBe('Paket abholen (Post Bahnhof)')
    expect(errandTaskTitle('IN', null, null)).toBe('Paket abholen')
    expect(errandTaskTitle('OUT', 'RETURN', 'Post')).toBe('Rücksendung aufgeben (Post)')
    expect(errandTaskTitle('OUT', 'SEND', null)).toBe('Paket aufgeben')
  })
})

describe('shopTripTitle', () => {
  it('heisst «Einkauf …»', () => {
    expect(shopTripTitle('Coop')).toBe('Einkauf Coop')
  })
})
