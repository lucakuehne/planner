import { describe, expect, it } from 'vitest'
import { dictationTabVisible, focusTarget, isSubmitKey } from './quick-capture'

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
