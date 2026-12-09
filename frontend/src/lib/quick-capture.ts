/**
 * Kleine, prüfbare Bausteine des Erfassens (`docs/spec-erfassen.md`; früher
 * die Schnellerfassung `QuickCapture.vue`): Fokusziel, Taste «Aufteilen»,
 * Sichtbarkeit des Reiters «Diktat» und wie aus der Kurzschrift ein Entwurf
 * wird.
 *
 * Ohne DOM-Abhängigkeit über `ParentNode` hinaus, damit die Tests in Node
 * mit einem nachgebauten Knoten auskommen (`docs/spec-diktat.md`, 5.3).
 */

import {
  parseItemShorthand,
  parseShipmentShorthand,
  resolveShopQuery,
  shopNameFromQuery,
  type CreateProcurementItemRequest,
  type ParsedItemShorthand,
  type ParsedShipmentShorthand,
  type PlainDate,
} from '@planner/shared'
import type { SubmitKeyMode } from './dictation-platform'
import type { NewShipmentDraft } from './new-entry'

/**
 * Das Feld, das beim Öffnen des Blatts den Fokus bekommt: zuerst ein
 * mehrzeiliges Textfeld (Diktat), sonst das erste Eingabefeld (Kurzschrift).
 *
 * Der Fokus muss im Tipp-Ereignis selbst und **synchron** gesetzt werden,
 * sonst öffnet iOS die Tastatur nicht. Deshalb sucht diese Funktion nur und
 * wartet auf nichts.
 *
 * Ein per `v-show` ausgeblendetes Feld zählt nicht (das Diktat-Feld, solange
 * eine Aufnahme noch abschliesst): `focus()` bewirkte dort nichts. Dann
 * `null`, und der Aufrufer fokussiert das Fenster selbst.
 */
export function focusTarget(root: ParentNode): HTMLElement | null {
  const shown = (el: HTMLElement | null) => (el && el.style?.display !== 'none' ? el : null)
  const textarea = root.querySelector<HTMLElement>('textarea')
  if (textarea) return shown(textarea)
  return shown(root.querySelector<HTMLElement>('input'))
}

/**
 * Löst die Taste «Aufteilen» aus (`docs/spec-diktat-geraete-stufe2.md`,
 * A.2)? Nie, solange eine Eingabemethode noch zusammensetzt (Komposition,
 * etwa ein Akzent oder die Wortvorschläge der Tastatur).
 *
 * - Strg/⌘ + Eingabe teilt immer auf.
 * - Umschalt + Eingabe macht immer eine neue Zeile.
 * - Die Eingabetaste allein teilt nur im Modus `ENTER` auf (nur Touch:
 *   «Senden» der Bildschirmtastatur); mit Hardware-Tastatur (`MOD_ENTER`)
 *   macht sie eine neue Zeile.
 */
export function isSubmitKey(
  event: {
    key: string
    shiftKey: boolean
    ctrlKey: boolean
    metaKey: boolean
    isComposing: boolean
  },
  mode: SubmitKeyMode,
): boolean {
  if (event.isComposing || event.key !== 'Enter') return false
  if (event.ctrlKey || event.metaKey) return true
  if (event.shiftKey) return false
  return mode === 'ENTER'
}

/**
 * Ist der Reiter «Diktat» sichtbar (`docs/spec-diktat.md`, 5.4)?
 *
 * - eingerichtet (`enabled`) oder eine offene Prüfliste mit Karten;
 * - ein gespeicherter Text, auch ohne Karten: Er soll auch ohne Empfang oder
 *   ohne Schlüssel erreichbar bleiben («Dein Text bleibt gespeichert»);
 * - der Stand lädt noch oder ist ohne Empfang gescheitert, und zuletzt war
 *   der Reiter «Diktat» gewählt: dann nicht auf «Aufgabe» springen.
 */
export function dictationTabVisible(input: {
  enabled: boolean | undefined
  hasCards: boolean
  hasText: boolean
  statusPending: boolean
  statusFailed: boolean
  lastMode: string
}): boolean {
  if (input.enabled === true || input.hasCards || input.hasText) return true
  if (input.enabled === false) return false
  return input.lastMode === 'dictation' && (input.statusPending || input.statusFailed)
}

// ── Kurzschrift → Entwurf ────────────────────────────────────────────────────

/** Was ein `@`-Wort zum Auflösen braucht. */
type ShopLike = { id: string; name: string }

/** Ein Entwurf fürs Formular und was davon nicht übernommen wurde. */
export interface Expansion<T> {
  draft: T
  /** Was nicht übernommen wurde, als Satz für die Hinweiszeile. */
  notes: string[]
}

/**
 * Der Artikel aus geparster Kurzschrift und den aufgelösten Laden-Ids, wie
 * ihn das direkte Anlegen schickt und «Mehr Felder» ins Formular legt.
 *
 * Ohne `@`-Wort fehlt `shops` ganz, nicht `[]`: Kommt ein besorgter Artikel
 * gleichen Namens zurück auf die Liste, behält er so seine Läden samt Preis
 * und Gangreihenfolge.
 */
export function itemRequestFrom(
  parsed: ParsedItemShorthand,
  shopIds: string[],
): CreateProcurementItemRequest {
  return {
    name: parsed.name,
    ...(parsed.quantity ? { quantity: parsed.quantity } : {}),
    ...(parsed.neededBy ? { neededBy: parsed.neededBy } : {}),
    ...(shopIds.length ? { shops: shopIds.map((shopId) => ({ shopId })) } : {}),
  }
}

/**
 * Die Sendung aus geparster Kurzschrift und den aufgelösten Ids.
 *
 * «Liegt bereit» und Rücksendungen/Verschicken mit Ort planen das Abholen
 * bzw. Abgeben gleich ein (`planTask`): Wer «abholen @post» tippt, will daran
 * erinnert werden. Ohne Titel wählt der Server einen («Rücksendung Zalando»,
 * «Paket von Digitec»).
 */
export function shipmentDraftFrom(
  parsed: ParsedShipmentShorthand,
  ids: { shopId: string | null; placeId: string | null },
  now: Date,
): NewShipmentDraft {
  const { shopId, placeId } = ids
  const draft: NewShipmentDraft = {
    kind: parsed.kind,
    direction: parsed.direction,
    ...(parsed.title ? { title: parsed.title } : {}),
    ...(shopId ? { shopId } : {}),
    ...(parsed.tracking ? { tracking: parsed.tracking } : {}),
  }
  switch (parsed.kind) {
    case 'EXPECTED':
      if (parsed.date) draft.expectedOn = parsed.date
      break
    case 'READY':
      draft.readyAt = now.toISOString()
      if (placeId) draft.pickupShopId = placeId
      if (parsed.date) draft.pickupUntil = parsed.date
      draft.planTask = true
      break
    case 'RETURN':
    case 'SEND':
      draft.outKind = parsed.outKind ?? parsed.kind
      if (placeId) draft.pickupShopId = placeId
      if (parsed.date) draft.sendBy = parsed.date
      if (parsed.kind === 'RETURN' && parsed.replaceNeeded) draft.replaceNeeded = true
      if (placeId) draft.planTask = true
      break
  }
  return draft
}

/**
 * Ein `@`-Wort nur auflösen, wenn es genau einen bekannten Laden trifft;
 * sonst ein Hinweis. Beim Aufklappen wird nie ein Laden angelegt («Angelegt
 * wird erst beim Speichern»); das Formular kann neue Läden selbst anlegen.
 */
function knownShop(query: string, shops: readonly ShopLike[], notes: string[]): string | null {
  const resolved = resolveShopQuery(query, shops)
  if (resolved.kind === 'MATCH') return resolved.shopId
  if (resolved.kind === 'AMBIGUOUS') {
    notes.push(`‹@${query}› passt auf mehrere Läden – im Formular wählen.`)
  } else {
    notes.push(
      `Laden ‹${shopNameFromQuery(query)}› gibt es noch nicht – im Formular unter ‹Laden› als neuen Laden anlegen.`,
    )
  }
  return null
}

/**
 * «Mehr Felder» bei der Besorgung: Name, Menge, «bis» und nur eindeutig
 * **bekannte** Läden, in Reihenfolge. Fehler der Kurzschrift blockieren
 * nicht (das Formular fragt nach), sie stehen in `notes`.
 */
export function itemExpansion(
  text: string,
  today: PlainDate,
  shops: readonly ShopLike[],
): Expansion<CreateProcurementItemRequest> {
  const notes: string[] = []
  if (!text.trim()) return { draft: { name: '' }, notes }
  const parsed = parseItemShorthand(text, today)
  const ids: string[] = []
  for (const query of parsed.shopQueries) {
    const id = knownShop(query, shops, notes)
    if (id && !ids.includes(id)) ids.push(id)
  }
  notes.push(...parsed.errors)
  return { draft: itemRequestFrom(parsed, ids), notes }
}

/**
 * «Mehr Felder» bei der Sendung: Art, Richtung, Titel, Händler und Ort nur,
 * wenn bekannt, Daten, Sendungsnummer, Ersatz und `planTask` wie beim
 * direkten Anlegen.
 */
export function shipmentExpansion(
  text: string,
  today: PlainDate,
  shops: readonly ShopLike[],
  now: Date,
): Expansion<NewShipmentDraft> {
  const notes: string[] = []
  if (!text.trim()) return { draft: {}, notes }
  const parsed = parseShipmentShorthand(text, today)
  const shopId = parsed.merchantQuery ? knownShop(parsed.merchantQuery, shops, notes) : null
  const placeId = parsed.placeQuery ? knownShop(parsed.placeQuery, shops, notes) : null
  return { draft: shipmentDraftFrom(parsed, { shopId, placeId }, now), notes }
}
