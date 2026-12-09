/**
 * Reine Logik der Fokusfalle aller modalen Fenster (`useModalFocus`).
 *
 * Das oberste offene Fenster führt `Tab` selbst: Jeder Schritt geht zum
 * nächsten Element des Kreises, nach dem letzten zurück zum ersten (und
 * rückwärts entsprechend). Nur in Feldern mit eigenen Tab-Schritten (Datum,
 * Uhrzeit) macht es der Browser, und die Falle greift erst an den Rändern.
 * Den Schritt nicht dem Browser zu überlassen ist nötig, weil Safari (und
 * Firefox auf macOS) ab Werk nur Textfelder und Auswahllisten ansteuert: Die
 * Falle wüsste sonst nie, wo der Browser den Fokus aus dem Fenster führt.
 * Ohne DOM, damit die Tests in Node laufen.
 */

/**
 * Was in einem Fenster per Tab erreichbar sein kann. Gefiltert wird danach
 * noch (deaktiviert, `tabindex="-1"`, `inert`, unsichtbar, in einem
 * geschlossenen `details`). `summary` öffnet etwa «Satzteil und Gründe»
 * einer Karte.
 */
export const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea, input, select, details > summary:first-of-type, [tabindex]:not([tabindex="-1"])'

/** Die modalen Fenster der App; nur sie fangen den Fokus. */
export const MODAL_DIALOG_SELECTOR =
  '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]'

/**
 * Wo der Fokus beim Tab steht, aus Sicht des obersten Fensters:
 *
 * - `ITEM`: auf einem Element des Kreises (`index` in der ganzen Liste);
 * - `BETWEEN`: im Fenster, aber auf keinem Element des Kreises, etwa auf dem
 *   Fenster selbst oder einer Überschrift mit `tabindex="-1"`; `before`
 *   zählt die Elemente des Fensters davor;
 * - `OUTSIDE`: ausserhalb, meist auf `body` nach einem Klick auf eine nicht
 *   fokussierbare Stelle (Safari und Firefox auf macOS fokussieren auch
 *   Knöpfe beim Klick nicht), oder noch in einem verdeckten Fenster darunter.
 */
export type FocusPosition =
  { kind: 'ITEM'; index: number } | { kind: 'BETWEEN'; before: number } | { kind: 'OUTSIDE' }

/**
 * Nur die Ränder: wohin der Fokus beim Tab springt, oder `null`, wenn der
 * Browser es selbst richtig macht. Gilt in Feldern mit eigenen Tab-Schritten
 * (`nextTabMove`).
 *
 * `segments` sind die Längen der Abschnitte des Kreises, die im DOM je für
 * sich zusammenhängen: zuerst das Fenster, danach die Aktionen der Meldungen
 * («Rückgängig»), die ausserhalb liegen. An jedem Abschnittsende geht es zum
 * nächsten Abschnitt, nach dem letzten zurück zum ersten (und rückwärts
 * entsprechend). Dazwischen bewegt der Browser den Fokus.
 */
export function trapTarget(
  position: FocusPosition,
  segments: readonly number[],
  backwards: boolean,
): number | null {
  const total = segments.reduce((sum, length) => sum + Math.max(0, length), 0)
  if (total <= 0) return null
  const own = Math.max(0, segments[0] ?? 0)

  switch (position.kind) {
    case 'OUTSIDE':
      return backwards ? total - 1 : 0
    case 'BETWEEN':
      if (backwards) return position.before <= 0 ? total - 1 : null
      if (position.before <= 0) return 0
      // Hinter dem letzten Element des Fensters: zu den Meldungen bzw. zum Anfang.
      return position.before >= own ? own % total : null
    case 'ITEM': {
      const { index } = position
      if (index < 0 || index >= total) return backwards ? total - 1 : 0
      let start = 0
      for (const raw of segments) {
        const length = Math.max(0, raw)
        const end = start + length - 1
        if (length > 0 && index >= start && index <= end) {
          if (backwards) return index === start ? (start - 1 + total) % total : null
          return index === end ? (end + 1) % total : null
        }
        start += length
      }
      return null
    }
  }
}

/**
 * Felder, in denen `Tab` zuerst durch die eigenen Teile läuft (Tag, Monat,
 * Jahr). Hier bewegt der Browser den Fokus selbst.
 */
const SEGMENTED_INPUT_TYPES = new Set(['date', 'time', 'datetime-local', 'month', 'week'])

/** Hat ein `input` dieses Typs eigene Tab-Schritte? */
export function isSegmentedInput(type: string): boolean {
  return SEGMENTED_INPUT_TYPES.has(type.toLowerCase())
}

/**
 * Ein ganzer Schritt im Kreis: vom Element zum nächsten (bzw. vorigen), nach
 * dem letzten zurück zum ersten. `null` nur ohne Elemente.
 */
export function stepTarget(
  position: FocusPosition,
  segments: readonly number[],
  backwards: boolean,
): number | null {
  const total = segments.reduce((sum, length) => sum + Math.max(0, length), 0)
  if (total <= 0) return null
  const own = Math.max(0, segments[0] ?? 0)

  switch (position.kind) {
    case 'OUTSIDE':
      return backwards ? total - 1 : 0
    case 'BETWEEN': {
      const before = Math.max(0, position.before)
      if (backwards) return before > 0 ? Math.min(before, total) - 1 : total - 1
      // Hinter dem letzten Element des Fensters: zu den Meldungen bzw. zum Anfang.
      return before < own ? before : own % total
    }
    case 'ITEM': {
      const { index } = position
      if (index < 0 || index >= total) return backwards ? total - 1 : 0
      return backwards ? (index - 1 + total) % total : (index + 1) % total
    }
  }
}

/**
 * Was beim Tab geschieht:
 *
 * - `FOCUS`: der Fokus geht auf `index` im Kreis;
 * - `BROWSER`: der Browser bewegt ihn (innerhalb eines Datumsfelds);
 * - `ROOT`: das Fenster hat gerade kein Tab-Ziel (alles deaktiviert oder
 *   ausgeblendet). Der Fokus geht aufs Fenster selbst, nie in die Seite.
 */
export type TabMove = { kind: 'FOCUS'; index: number } | { kind: 'BROWSER' } | { kind: 'ROOT' }

/**
 * Der Tab-Schritt im obersten Fenster. `nativeSteps`: Der Fokus steht in
 * einem Feld mit eigenen Tab-Schritten (`isSegmentedInput`); dann greift die
 * Falle nur an den Rändern des Kreises (`trapTarget`).
 */
export function nextTabMove(
  position: FocusPosition,
  segments: readonly number[],
  backwards: boolean,
  nativeSteps = false,
): TabMove {
  const target =
    nativeSteps && position.kind === 'ITEM'
      ? trapTarget(position, segments, backwards)
      : stepTarget(position, segments, backwards)
  if (target !== null) return { kind: 'FOCUS', index: target }
  const total = segments.reduce((sum, length) => sum + Math.max(0, length), 0)
  return total > 0 ? { kind: 'BROWSER' } : { kind: 'ROOT' }
}

/**
 * Die Lage des Fokus aus den Messungen am DOM: `index` im Kreis (sonst -1),
 * ob er im Fenster steht, und wie viele Elemente des Fensters davor liegen.
 */
export function focusPosition(where: {
  index: number
  inside: boolean
  before: number
}): FocusPosition {
  if (where.index >= 0) return { kind: 'ITEM', index: where.index }
  if (!where.inside) return { kind: 'OUTSIDE' }
  return { kind: 'BETWEEN', before: Math.max(0, where.before) }
}

/**
 * Gehören die Knöpfe der Meldungen zum Kreis? Nur wenn die Meldungen über
 * dem Fenster liegen (Ebene 60 über 50); die Duplikat-Vorschau (70) deckt
 * sie zu. `null`: keine Meldungen gerendert.
 */
export function noticesInCycle(noticeLayer: number | null, dialogLayer: number): boolean {
  return noticeLayer !== null && noticeLayer > dialogLayer
}

/**
 * Die Ebene eines Elements für den Vergleich offener Fenster: der
 * `z-index` des äussersten Vorfahren, der einen hat (`chain` vom Element
 * nach oben, wie `getComputedStyle(...).zIndex` sie liefert). Ein
 * verschachteltes Fenster (Serien-Rückfrage im Termin) erbt so die Ebene
 * seines Fensters und liegt darin nur dank der DOM-Reihenfolge oben.
 */
export function stackLayer(chain: readonly string[]): number {
  let layer = 0
  for (const value of chain) {
    const parsed = Number.parseInt(value, 10)
    if (Number.isFinite(parsed)) layer = parsed
  }
  return layer
}

/** Das Nötige eines Elements, um zu sehen, ob ein Dialog wirklich offen ist. */
export interface DialogLike {
  closest(selector: string): unknown
  getClientRects(): { length: number }
}

/**
 * Ist dieser `role="dialog"` offen und zu sehen? Geschlossen gerenderte
 * Fenster (`inert`, `aria-hidden`, verborgen) zählen nicht. (Das Blatt der
 * Schnellerfassung und der Diktat-Dialog, die so gerendert blieben, gibt es
 * seit `docs/spec-erfassen.md` nicht mehr; die Prüfung bleibt als Schutz.)
 */
export function isOpenDialog(element: DialogLike): boolean {
  if (element.closest('[inert]') || element.closest('[aria-hidden="true"]')) return false
  return element.getClientRects().length > 0
}

/**
 * Der oberste offene Dialog, oder `null`: die höchste Ebene (`layerOf`, etwa
 * `stackLayer`), bei gleicher Ebene der letzte im DOM. Ohne `layerOf` zählt
 * nur die DOM-Reihenfolge.
 */
export function topOpenDialog<T extends DialogLike>(
  dialogs: Iterable<T>,
  layerOf: (dialog: T) => number = () => 0,
): T | null {
  let top: T | null = null
  let topLayer = Number.NEGATIVE_INFINITY
  for (const dialog of dialogs) {
    if (!isOpenDialog(dialog)) continue
    const layer = layerOf(dialog)
    if (layer >= topLayer) {
      top = dialog
      topLayer = layer
    }
  }
  return top
}
