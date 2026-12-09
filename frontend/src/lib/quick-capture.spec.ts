import { describe, expect, it } from 'vitest'
import {
  dictationTabVisible,
  focusTarget,
  isSubmitKey,
  itemExpansion,
  itemRequestFrom,
  shipmentExpansion,
} from './quick-capture'
import { parseItemShorthand } from '@planner/shared'

/**
 * Node kennt kein DOM. Der nachgebaute Knoten beantwortet `querySelector`
 * nur für die Tags, die er enthält, in Dokumentreihenfolge.
 */
function fakeRoot(tags: string[], hidden: string[] = []): ParentNode {
  const elements = tags.map((tag) => ({
    tagName: tag.toUpperCase(),
    style: { display: hidden.includes(tag) ? 'none' : '' },
  }))
  return {
    querySelector: (selector: string) =>
      elements.find((element) => element.tagName === selector.toUpperCase()) ?? null,
  } as unknown as ParentNode
}

describe('focusTarget', () => {
  it('nimmt das Textfeld vor einem Eingabefeld, auch wenn dieses vorher steht', () => {
    const target = focusTarget(fakeRoot(['input', 'textarea'])) as unknown as { tagName: string }
    expect(target.tagName).toBe('TEXTAREA')
  })

  it('nimmt sonst das Eingabefeld', () => {
    const target = focusTarget(fakeRoot(['button', 'input'])) as unknown as { tagName: string }
    expect(target.tagName).toBe('INPUT')
  })

  it('liefert null ohne Feld', () => {
    expect(focusTarget(fakeRoot(['button']))).toBeNull()
  })

  it('liefert null, wenn das Textfeld ausgeblendet ist (Aufnahme schliesst ab)', () => {
    expect(focusTarget(fakeRoot(['input', 'textarea'], ['textarea']))).toBeNull()
  })
})

describe('isSubmitKey', () => {
  const key = (
    name: string,
    modifiers: Partial<{
      shiftKey: boolean
      ctrlKey: boolean
      metaKey: boolean
      isComposing: boolean
    }> = {},
  ) => ({
    key: name,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    isComposing: false,
    ...modifiers,
  })

  describe('nur Touch (ENTER)', () => {
    it('Eingabetaste teilt auf', () => {
      expect(isSubmitKey(key('Enter'), 'ENTER')).toBe(true)
    })

    it('Umschalt und Eingabetaste macht eine neue Zeile', () => {
      expect(isSubmitKey(key('Enter', { shiftKey: true }), 'ENTER')).toBe(false)
    })

    it('waehrend einer Komposition teilt nichts auf', () => {
      expect(isSubmitKey(key('Enter', { isComposing: true }), 'ENTER')).toBe(false)
    })

    it('Strg + Eingabe teilt auch hier auf', () => {
      expect(isSubmitKey(key('Enter', { ctrlKey: true }), 'ENTER')).toBe(true)
    })
  })

  describe('Hardware-Tastatur (MOD_ENTER)', () => {
    it('Eingabetaste allein macht eine neue Zeile', () => {
      expect(isSubmitKey(key('Enter'), 'MOD_ENTER')).toBe(false)
    })

    it('Strg + Eingabe teilt auf', () => {
      expect(isSubmitKey(key('Enter', { ctrlKey: true }), 'MOD_ENTER')).toBe(true)
    })

    it('⌘ + Eingabe teilt auf', () => {
      expect(isSubmitKey(key('Enter', { metaKey: true }), 'MOD_ENTER')).toBe(true)
    })

    it('Strg + Eingabe waehrend einer Komposition teilt nicht auf', () => {
      expect(isSubmitKey(key('Enter', { ctrlKey: true, isComposing: true }), 'MOD_ENTER')).toBe(
        false,
      )
    })

    it('Umschalt + Eingabe macht eine neue Zeile', () => {
      expect(isSubmitKey(key('Enter', { shiftKey: true }), 'MOD_ENTER')).toBe(false)
    })
  })

  it('andere Tasten teilen nie auf', () => {
    expect(isSubmitKey(key('a'), 'ENTER')).toBe(false)
    expect(isSubmitKey(key('a', { ctrlKey: true }), 'MOD_ENTER')).toBe(false)
  })
})

describe('dictationTabVisible (Review Lens 2, Nr. 4)', () => {
  const base = {
    enabled: undefined,
    hasCards: false,
    hasText: false,
    statusPending: false,
    statusFailed: false,
    lastMode: 'task',
  }

  it('eingerichtet, Karten oder ein gespeicherter Text: sichtbar', () => {
    expect(dictationTabVisible({ ...base, enabled: true })).toBe(true)
    expect(dictationTabVisible({ ...base, enabled: false, hasCards: true })).toBe(true)
    // Ohne Empfang beim Kaltstart, ein Text wartet: erreichbar bleiben.
    expect(dictationTabVisible({ ...base, statusFailed: true, hasText: true })).toBe(true)
    expect(dictationTabVisible({ ...base, enabled: false, hasText: true })).toBe(true)
  })

  it('Stand lädt oder scheiterte: nur, wenn zuletzt «Diktat» gewählt war', () => {
    expect(dictationTabVisible({ ...base, statusFailed: true, lastMode: 'dictation' })).toBe(true)
    expect(dictationTabVisible({ ...base, statusPending: true, lastMode: 'dictation' })).toBe(true)
    expect(dictationTabVisible({ ...base, statusFailed: true })).toBe(false)
  })

  it('ausdrücklich nicht eingerichtet und nichts gespeichert: nicht sichtbar', () => {
    expect(dictationTabVisible({ ...base, enabled: false, lastMode: 'dictation' })).toBe(false)
  })
})

describe('Kurzschrift aufklappen («Mehr Felder»)', () => {
  const today = '2026-12-09' // ein Mittwoch
  const now = new Date('2026-12-09T10:00:00Z')
  const shops = [
    { id: 'coop', name: 'Coop' },
    { id: 'post', name: 'Post' },
    { id: 'coiffeur', name: 'Coiffeur Müller' },
    { id: 'conrad', name: 'Conrad' },
    { id: 'zalando', name: 'Zalando' },
  ]

  describe('itemExpansion', () => {
    it('übernimmt Name, Menge, «bis» und einen bekannten Laden', () => {
      expect(itemExpansion('Milch 2l @coop bis fr', today, shops)).toEqual({
        draft: {
          name: 'Milch',
          quantity: '2l',
          neededBy: '2026-12-11',
          shops: [{ shopId: 'coop' }],
        },
        notes: [],
      })
    })

    it('legt einen unbekannten Laden nicht an, sondern nennt ihn', () => {
      const result = itemExpansion('Brot @migrolino', today, shops)
      expect(result.draft).toEqual({ name: 'Brot' })
      expect(result.notes).toEqual([
        'Laden ‹Migrolino› gibt es noch nicht – im Formular unter ‹Laden› als neuen Laden anlegen.',
      ])
    })

    it('lässt einen mehrdeutigen Laden weg und nennt ihn', () => {
      const result = itemExpansion('Kabel @co @post', today, shops)
      expect(result.draft.shops).toEqual([{ shopId: 'post' }])
      expect(result.notes).toEqual(['‹@co› passt auf mehrere Läden – im Formular wählen.'])
    })

    it('blockiert nicht bei Fehlern der Kurzschrift, nennt sie aber', () => {
      const result = itemExpansion('@coop bis fr', today, shops)
      expect(result.draft).toMatchObject({ name: '', neededBy: '2026-12-11' })
      expect(result.notes).toEqual(['Der Name fehlt.'])
    })

    it('gibt bei leerem Text ein leeres Formular ohne Hinweise', () => {
      expect(itemExpansion('   ', today, shops)).toEqual({ draft: { name: '' }, notes: [] })
    })
  })

  describe('itemRequestFrom', () => {
    it('lässt `shops` bei leerer Liste weg', () => {
      expect(itemRequestFrom(parseItemShorthand('Milch', today), [])).toEqual({ name: 'Milch' })
    })
  })

  describe('shipmentExpansion', () => {
    it('erwartet: Händler und Datum', () => {
      expect(shipmentExpansion('Paket @zalando bis fr', today, shops, now)).toEqual({
        draft: {
          kind: 'EXPECTED',
          direction: 'IN',
          shopId: 'zalando',
          expectedOn: '2026-12-11',
        },
        notes: [],
      })
    })

    it('liegt bereit: Ort, Frist, `readyAt` aus der Zeit, Gang einplanen', () => {
      expect(shipmentExpansion('abholen @post bis 12.12.', today, shops, now).draft).toEqual({
        kind: 'READY',
        direction: 'IN',
        readyAt: now.toISOString(),
        pickupShopId: 'post',
        pickupUntil: '2026-12-12',
        planTask: true,
      })
    })

    it('Rücksendung: Händler aus dem ersten Wort, Ersatz, mit Ort eingeplant', () => {
      expect(
        shipmentExpansion('retour zalando @post bis fr ersatz', today, shops, now).draft,
      ).toEqual({
        kind: 'RETURN',
        direction: 'OUT',
        shopId: 'zalando',
        outKind: 'RETURN',
        pickupShopId: 'post',
        sendBy: '2026-12-11',
        replaceNeeded: true,
        planTask: true,
      })
    })

    it('Verschicken ohne bekannten Ort: nicht eingeplant, Ort als Hinweis', () => {
      const result = shipmentExpansion('schicken Geschenk @dhl', today, shops, now)
      expect(result.draft).toEqual({
        kind: 'SEND',
        direction: 'OUT',
        title: 'Geschenk',
        outKind: 'SEND',
      })
      expect(result.notes).toEqual([
        'Laden ‹Dhl› gibt es noch nicht – im Formular unter ‹Laden› als neuen Laden anlegen.',
      ])
    })

    it('gibt bei leerem Text einen leeren Entwurf', () => {
      expect(shipmentExpansion('', today, shops, now)).toEqual({ draft: {}, notes: [] })
    })
  })
})
