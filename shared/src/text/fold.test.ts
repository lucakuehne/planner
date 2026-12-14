import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { foldGerman, normalizeWord, replaceEszett } from './fold.js'

const SMALL = String.fromCharCode(0xdf)
const CAPITAL = String.fromCharCode(0x1e9e)

describe('foldGerman', () => {
  it('schreibt klein und Umlaute aus', () => {
    expect(foldGerman('Grüsse')).toBe('gruesse')
    expect(foldGerman('Rüebli')).toBe('rueebli')
    expect(foldGerman('ÄÖÜ äöü')).toBe('aeoeue aeoeue')
  })

  it('macht aus beiden Formen des scharfen S «ss»', () => {
    expect(foldGerman(`Stra${SMALL}e`)).toBe('strasse')
    expect(foldGerman(`STRA${CAPITAL}E`)).toBe('strasse')
  })

  it('lässt alles andere stehen (auch Satzzeichen und Leerzeichen)', () => {
    expect(foldGerman(' Zalando-Paket, ')).toBe(' zalando-paket, ')
  })
})

describe('normalizeWord', () => {
  it('faltet ein Wort und nimmt Komma bzw. Semikolon am Ende weg', () => {
    expect(normalizeWord('Übermorgen')).toBe('uebermorgen')
    expect(normalizeWord('son,')).toBe('son')
    expect(normalizeWord('fr;,')).toBe('fr')
    expect(normalizeWord(`Gro${SMALL}e`)).toBe('grosse')
  })

  it('nimmt nur Satzzeichen am Ende weg', () => {
    expect(normalizeWord('a,b,')).toBe('a,b')
  })
})

describe('replaceEszett', () => {
  it('ersetzt das kleine und das grosse scharfe S', () => {
    expect(replaceEszett(`Gro${SMALL}e`)).toBe('Grosse')
    expect(replaceEszett(`Stra${SMALL}e`)).toBe('Strasse')
    expect(replaceEszett(`STRA${CAPITAL}E`)).toBe('STRASSE')
  })

  it('lässt Gross- und Kleinschreibung und Umlaute sonst unverändert', () => {
    expect(replaceEszett('Rüebli Grüsse')).toBe('Rüebli Grüsse')
  })
})

describe('Quelle', () => {
  it('enthält das scharfe S nur als Escape', () => {
    const source = readFileSync(fileURLToPath(new URL('./fold.ts', import.meta.url)), 'utf8')
    expect(source.includes(SMALL)).toBe(false)
    expect(source.includes(CAPITAL)).toBe(false)
  })
})
