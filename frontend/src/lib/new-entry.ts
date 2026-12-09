import type {
  CreateProcurementItemRequest,
  CreateShipmentRequest,
  EventPrefill,
  ShipmentShorthandKind,
} from '@planner/shared'

/**
 * Erfassen: ein Ort für Diktat, Termin, Aufgabe, Besorgung und Sendung
 * (`docs/spec-erfassen.md`; Grundlage `docs/spec-plus-neu.md`).
 *
 * Hier steht nur die reine Logik, ohne Vue und DOM: welche Arten es gibt,
 * welche zuletzt benutzt wurde, wie die Pfeiltasten im Umschalter wandern,
 * was der jeweilige Dialog beim Öffnen mitbekommt, wie die Seite
 * `/erfassen` ihre Adresse liest und was beim Wechsel der Art mitwandert.
 */

/** Die Formular-Arten (ein Dialog je Art). */
export const NEW_ENTRY_KINDS = ['event', 'task', 'item', 'shipment'] as const
export type NewEntryKind = (typeof NEW_ENTRY_KINDS)[number]

/** Die Reiter in dieser Reihenfolge; Diktat zuerst. */
export const ENTRY_KINDS = ['dictation', ...NEW_ENTRY_KINDS] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]

export const ENTRY_LABELS: Record<EntryKind, string> = {
  dictation: 'Diktat',
  event: 'Termin',
  task: 'Aufgabe',
  item: 'Besorgung',
  shipment: 'Sendung',
}

/** Die Werte von `?art=` auf der Seite `/erfassen`. */
export const ENTRY_SLUGS: Record<EntryKind, string> = {
  dictation: 'diktat',
  event: 'termin',
  task: 'aufgabe',
  item: 'besorgung',
  shipment: 'sendung',
}

/** Arten mit Kurzschrift-Zeile («Kurzschrift + mehr»). */
export const SHORTHAND_KINDS = ['task', 'item', 'shipment'] as const
export type ShorthandKind = (typeof SHORTHAND_KINDS)[number]

/** Die zuletzt genutzte Art, für alles Erfassen. */
export const LAST_KIND_KEY = 'planner.neuErfassen.art'

/**
 * Der alte Speicher der Schnellerfassung. Er wird nicht mehr gelesen und
 * beim Schreiben entfernt: zwei Erinnerungen an «zuletzt» widersprächen sich.
 */
export const LEGACY_QUICK_CAPTURE_KEY = 'planner.quickCapture.mode'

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
 * Vorbelegung einer neuen Sendung: wie `ShipmentDraft` aus
 * `useProcurementDialogs`. Ohne `kind` wählt der Dialog seine Vorgabe
 * selbst; aus der Kurzschrift kommt die erkannte Art mit.
 */
export type NewShipmentDraft = Partial<CreateShipmentRequest> & { kind?: ShipmentShorthandKind }

/** Die Eingaben des Dialogs, je nach Art. */
export type DialogInputs =
  | { kind: 'task'; defaultTagId: string | null; defaultTitle: string | null }
  | { kind: 'event'; prefill: EventPrefill | null }
  | { kind: 'item'; draft: CreateProcurementItemRequest }
  | { kind: 'shipment'; draft: NewShipmentDraft }

export function isEntryKind(value: unknown): value is EntryKind {
  return typeof value === 'string' && (ENTRY_KINDS as readonly string[]).includes(value)
}

export function isShorthandKind(value: unknown): value is ShorthandKind {
  return typeof value === 'string' && (SHORTHAND_KINDS as readonly string[]).includes(value)
}

/** Der gemerkte Wert oder `'task'`; fehlt der Speicher oder wirft er, ebenfalls `'task'`. */
export function readLastKind(storage: Pick<Storage, 'getItem'> | null): EntryKind {
  if (!storage) return DEFAULT_KIND
  try {
    const value = storage.getItem(LAST_KIND_KEY)
    return isEntryKind(value) ? value : DEFAULT_KIND
  } catch {
    return DEFAULT_KIND
  }
}

/**
 * Merkt die Art und entfernt den alten Schlüssel der Schnellerfassung;
 * wirft nie (privates Fenster, voller Speicher).
 */
export function writeLastKind(
  storage: (Pick<Storage, 'setItem'> & Partial<Pick<Storage, 'removeItem'>>) | null,
  kind: EntryKind,
): void {
  if (!storage) return
  try {
    storage.setItem(LAST_KIND_KEY, kind)
  } catch {
    // bewusst still — Merken ist eine Annehmlichkeit, kein Muss
  }
  try {
    storage.removeItem?.(LEGACY_QUICK_CAPTURE_KEY)
  } catch {
    // ebenso still
  }
}

/** Die Id des Reiters `kind` zum Inhalt `panelId` (`aria-controls`/`aria-labelledby`). */
export function entryTabId(panelId: string, kind: EntryKind): string {
  return `${panelId}-reiter-${kind}`
}

/**
 * Der Reiter, auf den ein Tastendruck im Umschalter den Fokus bewegt,
 * umlaufend über die **sichtbaren** Arten; `null` für andere Tasten. Rechts
 * und unten vor, links und oben zurück, `Home` und `End` an die Enden
 * (Muster «Tabs»). Gewechselt wird erst mit Enter oder Leertaste. Steht der
 * Fokus auf keiner sichtbaren Art, beginnt die Bewegung am Anfang bzw. Ende.
 */
export function kindForKey(
  current: EntryKind,
  key: string,
  kinds: readonly EntryKind[],
): EntryKind | null {
  const count = kinds.length
  if (count === 0) return null
  const index = kinds.indexOf(current)
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return kinds[(index + 1) % count]!
    case 'ArrowLeft':
    case 'ArrowUp':
      return kinds[index < 0 ? count - 1 : (index - 1 + count) % count]!
    case 'Home':
      return kinds[0]!
    case 'End':
      return kinds[count - 1]!
    default:
      return null
  }
}

/** Vorauswahl auflösen: Ist das Diktat nicht verfügbar, gilt Aufgabe. */
export function availableKind(kind: EntryKind, dictationVisible: boolean): EntryKind {
  return kind === 'dictation' && !dictationVisible ? 'task' : kind
}

/** JJJJ-MM-TT und ein Tag, den es gibt. */
function isPlainDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number) as [number, number, number]
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

/** Ein nicht leerer Text (erster Wert, wenn die Abfrage eine Liste trägt). */
function queryText(value: unknown): string | null {
  const first = Array.isArray(value) ? value[0] : value
  return typeof first === 'string' && first.trim() !== '' ? first : null
}

/** Die Abfrage der Seite `/erfassen`; leere und ungültige Werte fallen weg. */
export function entryRouteQuery(kind: EntryKind, context: NewEntryContext): Record<string, string> {
  const query: Record<string, string> = { art: ENTRY_SLUGS[kind] }
  const tag = queryText(context.tagId)
  if (tag) query.tag = tag
  if (isPlainDate(context.day)) query.datum = context.day
  return query
}

/** Art und Kontext aus der Abfrage; eine ungültige oder fehlende `art` heisst `null`. */
export function entryFromQuery(query: Record<string, unknown>): {
  kind: EntryKind | null
  context: NewEntryContext
} {
  const slug = queryText(query.art)
  const kind = ENTRY_KINDS.find((candidate) => ENTRY_SLUGS[candidate] === slug) ?? null
  const context: NewEntryContext = {}
  const tag = queryText(query.tag)
  if (tag) context.tagId = tag
  const day = queryText(query.datum)
  if (isPlainDate(day)) context.day = day
  return { kind, context }
}

/**
 * Soll beim Öffnen die Bildschirmtastatur aufgehen (Fokus-Stellvertreter)?
 * Bei den Kurzschrift-Arten ja (Zeile), beim Diktat nur ohne Prüfliste
 * (Textfeld), beim Termin nie (volles Formular, der Fokus geht nicht in ein
 * Feld).
 */
export function wantsKeyboard(kind: EntryKind, dictationHasCards: boolean): boolean {
  if (kind === 'dictation') return !dictationHasCards
  return kind !== 'event'
}

/**
 * Der Titel, der beim Verlassen einer Art gemerkt wird; `null` beim Diktat
 * (nichts merken: Diktat-Text und Titel vermischen sich nie).
 */
export function textOnLeave(
  kind: EntryKind,
  state: { expanded: boolean; lineText: string; formTitle: string },
): string | null {
  if (kind === 'dictation') return null
  if (kind === 'event') return state.formTitle
  return state.expanded ? state.formTitle : state.lineText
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
