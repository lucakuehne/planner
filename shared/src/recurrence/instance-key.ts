/**
 * Die Adresse einer Serieninstanz.
 *
 * Eine Instanz, die noch keine Datenbankzeile hat, braucht trotzdem einen
 * Namen — sonst lässt sie sich nicht öffnen, nicht ändern und nicht verlinken.
 * Der Name ist `<seriesId>@<occurrenceStart>`: die Serie sagt **welche**
 * Reihe, der ursprüngliche Beginn sagt **welches** Glied darin.
 *
 * Der Schlüssel benennt bewusst den **ursprünglichen** Beginn und nicht den
 * tatsächlichen. Wird eine Instanz verschoben, bleibt ihre Adresse gleich;
 * andernfalls hätte jede Verschiebung einen neuen Deeplink zur Folge und der
 * alte zeigte ins Leere.
 */

/** Trennzeichen zwischen Serie und Vorkommen. In UUID und ISO-Zeit unmöglich. */
const SEPARATOR = '@'

export interface ParsedInstanceKey {
  seriesId: string
  occurrenceStart: Date
}

/**
 * Baut die Adresse einer Instanz.
 *
 * Die Zeit wird immer als UTC-ISO mit Millisekunden geschrieben, damit
 * derselbe Zeitpunkt immer denselben Schlüssel ergibt — ein Schlüssel, der je
 * nach Zeitzone des Servers anders aussieht, wäre keiner.
 */
export function instanceKeyOf(seriesId: string, occurrenceStart: Date): string {
  return `${seriesId}${SEPARATOR}${occurrenceStart.toISOString()}`
}

/** Zerlegt eine Adresse wieder, oder `null`, wenn es keine ist. */
export function parseInstanceKey(value: string): ParsedInstanceKey | null {
  const cut = value.indexOf(SEPARATOR)
  if (cut <= 0 || cut === value.length - 1) return null

  const seriesId = value.slice(0, cut)
  const stamp = value.slice(cut + 1)

  const occurrenceStart = new Date(stamp)
  if (Number.isNaN(occurrenceStart.getTime())) return null
  // Nur die kanonische Schreibweise gilt. Sonst adressierten
  // `…@2026-09-07T07:00:00Z` und `…@2026-09-07T07:00:00.000Z` dieselbe Instanz
  // unter zwei Namen, und jede Zwischenspeicherung hätte sie doppelt.
  if (occurrenceStart.toISOString() !== stamp) return null

  return { seriesId, occurrenceStart }
}

/**
 * Ist das eine Instanzadresse — oder die schlichte ID eines eigenständigen
 * Objekts?
 *
 * Diese Unterscheidung trägt die ganze API: `PATCH /events/:id` bekommt
 * entweder eine UUID (dann liegt eine Zeile dahinter) oder einen
 * Instanzschlüssel (dann muss erst eine entstehen).
 */
export function isInstanceKey(value: string): boolean {
  return parseInstanceKey(value) !== null
}
