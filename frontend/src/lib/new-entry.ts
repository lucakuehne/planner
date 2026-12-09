import type {
  CreateProcurementItemRequest,
  CreateShipmentRequest,
  EventPrefill,
} from '@planner/shared'

/**
 * «+ Neu»: ein Fenster für Termin, Aufgabe, Besorgung und Sendung
 * (`docs/spec-plus-neu.md`).
 *
 * Hier steht nur die reine Logik, ohne Vue und DOM: welche Arten es gibt,
 * welche zuletzt benutzt wurde, wie die Pfeiltasten im Umschalter wandern
 * und was der jeweilige Dialog beim Öffnen mitbekommt.
 */

/** Die Reihenfolge der Reiter im Umschalter. */
export const NEW_ENTRY_KINDS = ['event', 'task', 'item', 'shipment'] as const
export type NewEntryKind = (typeof NEW_ENTRY_KINDS)[number]

export const NEW_ENTRY_LABELS: Record<NewEntryKind, string> = {
  event: 'Termin',
  task: 'Aufgabe',
  item: 'Besorgung',
  shipment: 'Sendung',
}

/** Die zuletzt gespeicherte Art; getrennt von `planner.quickCapture.mode`. */
export const LAST_KIND_KEY = 'planner.neuErfassen.art'

/** Vorgabe, solange nichts (Gültiges) gemerkt ist. */
export const DEFAULT_KIND: NewEntryKind = 'task'

/** Was die Ansicht beim Öffnen mitgibt. */
export interface NewEntryContext {
  /** Der Tag-Filter der Ansicht. */
  tagId?: string | null
  /** JJJJ-MM-TT, der Anker des Kalenders. */
  day?: string | null
}

/**
 * Vorbelegung einer neuen Sendung: `ShipmentDraft` aus `useProcurementDialogs`
 * ohne `kind` (der Dialog wählt seine Vorgabe selbst).
 */
export type NewShipmentDraft = Partial<CreateShipmentRequest>

/** Die Eingaben des Dialogs, je nach Art. */
export type DialogInputs =
  | { kind: 'task'; defaultTagId: string | null; defaultTitle: string | null }
  | { kind: 'event'; prefill: EventPrefill | null }
  | { kind: 'item'; draft: CreateProcurementItemRequest }
  | { kind: 'shipment'; draft: NewShipmentDraft }

export function isNewEntryKind(value: unknown): value is NewEntryKind {
  return typeof value === 'string' && (NEW_ENTRY_KINDS as readonly string[]).includes(value)
}

/** Der gemerkte Wert oder `'task'`; fehlt der Speicher oder wirft er, ebenfalls `'task'`. */
export function readLastKind(storage: Pick<Storage, 'getItem'> | null): NewEntryKind {
  if (!storage) return DEFAULT_KIND
  try {
    const value = storage.getItem(LAST_KIND_KEY)
    return isNewEntryKind(value) ? value : DEFAULT_KIND
  } catch {
    return DEFAULT_KIND
  }
}

/** Merkt die Art; wirft nie (privates Fenster, voller Speicher). */
export function writeLastKind(storage: Pick<Storage, 'setItem'> | null, kind: NewEntryKind): void {
  if (!storage) return
  try {
    storage.setItem(LAST_KIND_KEY, kind)
  } catch {
    // bewusst still — Merken ist eine Annehmlichkeit, kein Muss
  }
}

/**
 * Der Reiter, auf den ein Tastendruck im Umschalter den Fokus bewegt,
 * umlaufend; `null` für andere Tasten. Rechts und unten vor, links und oben
 * zurück, `Home` und `End` an die Enden (Muster «Tabs»). Gewechselt wird
 * erst mit Enter oder Leertaste.
 */
export function kindForKey(current: NewEntryKind, key: string): NewEntryKind | null {
  const count = NEW_ENTRY_KINDS.length
  const index = NEW_ENTRY_KINDS.indexOf(current)
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return NEW_ENTRY_KINDS[(index + 1) % count]!
    case 'ArrowLeft':
    case 'ArrowUp':
      return NEW_ENTRY_KINDS[(index - 1 + count) % count]!
    case 'Home':
      return NEW_ENTRY_KINDS[0]
    case 'End':
      return NEW_ENTRY_KINDS[count - 1]!
    default:
      return null
  }
}

/**
 * Die Eingaben des Dialogs für diese Art, aus dem Kontext der Ansicht und
 * dem mitgenommenen Titel. Der Titel wird getrimmt; leer heisst «nichts
 * mitgeben». Den Tag kennen nur Aufgabe und Termin.
 *
 * Jedes Mal ein **neues** Objekt: Der Aufrufer baut es nur beim Öffnen und
 * beim Wechsel der Art, nie bei jedem Rendern — sonst setzte der
 * Termindialog sein Formular mitten im Tippen zurück.
 */
export function dialogInputsFor(
  kind: NewEntryKind,
  context: NewEntryContext,
  title: string,
): DialogInputs {
  const trimmed = title.trim()
  const tagId = context.tagId || null
  const day = context.day || null
  switch (kind) {
    case 'task':
      return { kind, defaultTagId: tagId, defaultTitle: trimmed || null }
    case 'event': {
      if (!trimmed && !tagId && !day) return { kind, prefill: null }
      const prefill: EventPrefill = {}
      if (trimmed) prefill.title = trimmed
      if (tagId) prefill.tagIds = [tagId]
      // `day` und nicht `startDate`: «dieser Tag, Uhrzeit offen».
      if (day) prefill.day = day
      return { kind, prefill }
    }
    case 'item':
      return { kind, draft: { name: trimmed } }
    case 'shipment':
      // Ohne Art: der Dialog wählt seine Vorgabe wie bei `newShipment()`.
      return { kind, draft: trimmed ? { title: trimmed } : {} }
  }
}
