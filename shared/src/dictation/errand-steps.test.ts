import { describe, expect, it } from 'vitest'
import type { DictationShopRef } from '../contracts/dictation.js'
import { errandSteps } from './errand-steps.js'

const SHOPS = [
  { id: 'bau', name: 'Baumarkt', kind: 'STORE' as const },
  { id: 'apo', name: 'Apotheke', kind: 'STORE' as const },
  { id: 'coop1', name: 'Coop Bahnhof', kind: 'STORE' as const },
  { id: 'coop2', name: 'Coop Seen', kind: 'STORE' as const },
  { id: 'net', name: 'Galaxus', kind: 'ONLINE' as const },
]
const at = (shopId: string): DictationShopRef => ({ kind: 'MATCH', shopId })
const neu = (newShop: string): DictationShopRef => ({ kind: 'NEW', newShop })
const task = (steps: string[], entryId = 't', sectionId = 's') => ({ entryId, sectionId, steps })
const item = (shops: DictationShopRef[], sectionId = 's') => ({ sectionId, shops })
const errands = (steps: string[], ...shops: DictationShopRef[]) =>
  errandSteps([task(steps)], [item(shops)], SHOPS).get('t') ?? null

describe('errandSteps', () => {
  it.each([
    'Einkauf Baumarkt',
    'Einkauf im Baumarkt',
    'einkaufen in Baumarkt',
    'Einkaufen in der Baumarkt',
    'Einkauf beim Baumarkt',
    'Einkauf zum Baumarkt',
    'Einkauf Baumarkt: Kabelkanäle',
    'Einkauf im Baumarkt (Kabelkanäle, Klebeband)',
  ])('«%s» wird ein Gang', (title) => {
    expect(errands([title], at('bau'))).toEqual([{ title, shop: at('bau') }])
  })
  it.each(['Baumarkt', 'Einkaufsliste Baumarkt', 'Einkauf', 'Einkauf planen', 'Einkauf Apotheke'])(
    '«%s» nicht',
    (title) => {
      expect(errands([title], at('bau'))).toBeNull()
    },
  )
  it('eine Klammer im Namen des Orts bleibt', () => {
    const shops = [...SHOPS, { id: 'mig', name: 'Migros (City)', kind: 'STORE' as const }]
    const title = 'Einkauf Migros (City)'
    expect(errandSteps([task([title])], [item([at('mig')])], shops).get('t')).toEqual([
      { title, shop: at('mig') },
    ])
  })
  it('ein neuer Ort, auf beiden Seiten gleich genannt', () => {
    expect(errands(['Einkauf Gärtnerei'], neu('gärtnerei'))).toEqual([
      { title: 'Einkauf Gärtnerei', shop: neu('gärtnerei') },
    ])
  })
  it('inzwischen angelegter Ort: beide meinen den bestehenden', () => {
    expect(errands(['Einkauf Baumarkt'], neu('Baumarkt'))).toMatchObject([{ shop: at('bau') }])
  })
  it('nicht bei Online, gelöscht, mehrdeutig oder ohne Besorgung', () => {
    expect(errands(['Einkauf Galaxus'], at('net'))).toBeNull()
    expect(errands(['Einkauf Baumarkt'], at('weg'))).toBeNull()
    expect(errands(['Einkauf Ikea'], { kind: 'NEW', newShop: 'Ikea', online: true })).toBeNull()
    expect(errands(['Einkauf Baumarkt'])).toBeNull()
    expect(errands(['Einkauf Coop'], at('coop1'), at('coop2'))).toBeNull()
  })
  it('ein mehrdeutiger Schritt nimmt den einen Ort der Besorgung', () => {
    expect(errands(['Einkauf Coop'], at('coop2'))).toEqual([
      { title: 'Einkauf Coop', shop: at('coop2') },
    ])
  })
  it('je Ort und Abschnitt ein Gang, der erste; andere Abschnitte zählen nicht', () => {
    const steps = ['Einkauf Baumarkt', 'Einkaufen im Baumarkt', 'Einkauf Apotheke']
    expect(errands(steps, at('bau'), at('apo'))?.map((e) => e.title)).toEqual([steps[0], steps[2]])
    const map = errandSteps(
      [task(['Einkauf Baumarkt'], 'a'), task(['Einkauf Baumarkt'], 'b')],
      [item([at('bau')])],
      SHOPS,
    )
    expect([...map.keys()]).toEqual(['a'])
    expect(
      errandSteps([task(['Einkauf Baumarkt'], 'a', 'x')], [item([at('bau')])], SHOPS).size,
    ).toBe(0)
  })
})
