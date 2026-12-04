/**
 * Schreibweisen angleichen, ohne Luxon und ohne Uhr.
 *
 * Schweizer Schreibung: Das scharfe S kommt in der Oberfläche nie vor. Die
 * Quelle nennt das Zeichen deshalb nur über seinen Zeichencode (0xdf bzw.
 * 0x1e9e für das grosse).
 */

const SHARP_S = new RegExp(String.fromCharCode(0xdf), 'g')
const CAPITAL_SHARP_S = new RegExp(String.fromCharCode(0x1e9e), 'g')

/** Kleinschreibung, «ä»→«ae», «ö»→«oe», «ü»→«ue», scharfes S→«ss». Sonst nichts. */
export function foldGerman(text: string): string {
  // `toLowerCase` macht aus dem grossen scharfen S (U+1E9E) das kleine (U+00DF).
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(SHARP_S, 'ss')
}

/** Ein Wort der Kurzschrift: `foldGerman`, dazu Komma bzw. Semikolon am Ende weg. */
export function normalizeWord(word: string): string {
  return foldGerman(word).replace(/[,;]+$/, '')
}

/**
 * U+00DF → «ss», U+1E9E → «SS». Für Titel, Beschreibung, Notiz, Ort, Menge,
 * Satzteil und Ladennamen aus dem Diktat (nicht für Sendungsnummern).
 */
export function replaceEszett(text: string): string {
  return text.replace(SHARP_S, 'ss').replace(CAPITAL_SHARP_S, 'SS')
}
