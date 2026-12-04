/**
 * Maskiert `%`, `_` und `\` für ein LIKE-Muster — damit «50%» nach dem
 * Prozentzeichen sucht und nicht nach allem, was mit 50 beginnt.
 */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`)
}

/** Muster für «kommt irgendwo im Text vor», klein geschrieben. */
export function containsPattern(text: string): string {
  return `%${escapeLike(text.trim().toLowerCase())}%`
}
