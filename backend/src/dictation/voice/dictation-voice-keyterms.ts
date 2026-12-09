import { VOICE_KEYTERM_MAX_COUNT, foldGerman, replaceEszett } from '@planner/shared'

/**
 * Stichwörter für Deepgram (Keyterm Prompting, `docs/spec-diktat-stimme.md`,
 * 5.2): Läden- und Tag-Namen des Mandanten, damit Eigennamen wie «Landi» oder
 * «Digitec» richtig erkannt werden.
 *
 * Doku (https://developers.deepgram.com/docs/keyterm): höchstens 500 Token
 * über alle Stichwörter je Anfrage, empfohlen 20 bis 50 Begriffe; jeder
 * Begriff ist ein eigener `keyterm`-Parameter. Kommas, Strichpunkte,
 * Zeilenumbrüche oder Gewichte (`term:0.15`) werden still als ein einziger,
 * wörtlicher Begriff genommen; solche Namen fallen deshalb weg.
 */

export { VOICE_KEYTERM_MAX_COUNT }
/**
 * Summe der Zeichen aller Stichwörter. Ohne Tokenizer von Deepgram: deutsche
 * Eigennamen brauchen grob 2 bis 4 Zeichen pro Token, 600 Zeichen sind also
 * höchstens etwa 300 Token, sicher unter der Grenze von 500.
 */
export const VOICE_KEYTERM_MAX_CHARS = 600
export const VOICE_KEYTERM_MAX_TERM_CHARS = 50
const VOICE_KEYTERM_MIN_TERM_CHARS = 3

const FORBIDDEN = /[,;:\r\n]/

/**
 * Erst Läden, dann Tags (je in der Reihenfolge der Abfrage, also nach Name).
 * Leerraum zusammengezogen, Schweizer Schreibweise. Ausgelassen: kürzer als
 * 3 oder länger als 50 Zeichen, nur Ziffern, mit `,;:` oder Zeilenumbruch.
 * Doppelte (nach `foldGerman`) nur einmal; höchstens 50 Begriffe und 600
 * Zeichen, was nicht mehr passt, fällt weg.
 */
export function selectKeyterms(input: { shops: string[]; tags: string[] }): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  let chars = 0
  for (const raw of [...input.shops, ...input.tags]) {
    if (out.length >= VOICE_KEYTERM_MAX_COUNT) break
    if (FORBIDDEN.test(raw)) continue
    const term = replaceEszett(raw.replace(/\s+/g, ' ').trim())
    if (term.length < VOICE_KEYTERM_MIN_TERM_CHARS) continue
    if (term.length > VOICE_KEYTERM_MAX_TERM_CHARS) continue
    if (/^[\d\s]+$/.test(term)) continue
    const key = foldGerman(term)
    if (seen.has(key)) continue
    if (chars + term.length > VOICE_KEYTERM_MAX_CHARS) continue
    seen.add(key)
    out.push(term)
    chars += term.length
  }
  return out
}
