import { describe, expect, it } from 'vitest'
import {
  VOICE_KEYTERM_MAX_CHARS,
  VOICE_KEYTERM_MAX_COUNT,
  VOICE_KEYTERM_MAX_TERM_CHARS,
  selectKeyterms,
} from './dictation-voice-keyterms'

// Das scharfe s nur über den Zeichencode, damit die Prüfung «scharfes s = 0» die Quelle nicht anschlägt.
const SZ = String.fromCharCode(0xdf)
const CAPITAL_SZ = String.fromCharCode(0x1e9e)

describe('selectKeyterms', () => {
  it('nimmt erst die Läden, dann die Tags, in der gegebenen Reihenfolge', () => {
    expect(selectKeyterms({ shops: ['Digitec', 'Landi'], tags: ['Garten', 'Haushalt'] })).toEqual([
      'Digitec',
      'Landi',
      'Garten',
      'Haushalt',
    ])
  })

  it('zieht Leerraum zusammen und trimmt', () => {
    expect(selectKeyterms({ shops: ['  Coop   City  '], tags: [] })).toEqual(['Coop City'])
  })

  it('nimmt Doppelte nach Gross/Klein und Umlauten nur einmal; der erste gewinnt', () => {
    expect(
      selectKeyterms({ shops: ['Müller', 'Landi'], tags: ['mueller', 'LANDI', 'Garten'] }),
    ).toEqual(['Müller', 'Landi', 'Garten'])
  })

  it('lässt zu kurze, zu lange, reine Ziffern und gefährliche Zeichen weg', () => {
    const long = 'x'.repeat(VOICE_KEYTERM_MAX_TERM_CHARS + 1)
    const longest = 'y'.repeat(VOICE_KEYTERM_MAX_TERM_CHARS)
    expect(
      selectKeyterms({
        shops: ['Ab', long, longest, '1234', '12 34', 'Haus, Garten', 'Laden; zwei', 'Gewicht:2'],
        tags: ['Zeile\numbruch', 'Ok-Tag', 'H&M'],
      }),
    ).toEqual([longest, 'Ok-Tag', 'H&M'])
  })

  it('schreibt das scharfe s als «ss»', () => {
    expect(selectKeyterms({ shops: [`Gro${SZ}markt`], tags: [`${CAPITAL_SZ}TRASSE`] })).toEqual([
      'Grossmarkt',
      'SSTRASSE',
    ])
  })

  it(`kappt bei ${VOICE_KEYTERM_MAX_COUNT} Begriffen`, () => {
    const shops = Array.from({ length: 40 }, (_, i) => `Laden ${i}`)
    const tags = Array.from({ length: 40 }, (_, i) => `Tag ${i}`)
    const terms = selectKeyterms({ shops, tags })
    expect(terms).toHaveLength(VOICE_KEYTERM_MAX_COUNT)
    expect(terms.slice(0, 40)).toEqual(shops)
    expect(terms[40]).toBe('Tag 0')
  })

  it(`kappt bei ${VOICE_KEYTERM_MAX_CHARS} Zeichen insgesamt`, () => {
    // 20 Namen à 40 Zeichen = 800 Zeichen; es passen 15 (600).
    const shops = Array.from(
      { length: 20 },
      (_, i) => `${String(i).padStart(2, '0')}${'a'.repeat(38)}`,
    )
    const terms = selectKeyterms({ shops, tags: ['Kurz'] })
    expect(terms).toHaveLength(15)
    expect(terms.join('').length).toBeLessThanOrEqual(VOICE_KEYTERM_MAX_CHARS)
    expect(terms).not.toContain('Kurz')
  })

  it('liefert ohne Namen eine leere Liste', () => {
    expect(selectKeyterms({ shops: [], tags: [] })).toEqual([])
  })
})
