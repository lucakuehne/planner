import type {
  CreateProcurementItemRequest,
  CreateShipmentRequest,
  EventPrefill,
  ShipmentEntryKind,
} from '@planner/shared'

/**
 * Erfassen: ein Ort für Diktat und die Formulare von Termin, Aufgabe,
 * Besorgung und Sendung (`docs/spec-erfassen.md`; Grundlage
 * `docs/spec-plus-neu.md`).
 *
 * Seit 22.12.2026 (`docs/spec-erfassen.md`, 20) steht **immer zuerst das
 * Diktat**. Daneben ein unauffälliger zweiter Reiter «Manuell»: Er zeigt die
 * Auswahl Termin · Aufgabe · Besorgung · Sendung und danach das gewählte
 * Formular. Die zuletzt benutzte Art wird nicht mehr gemerkt.
 *
 * Hier steht nur die reine Logik, ohne Vue und DOM: welche Arten es gibt,
 * wie die Pfeiltasten im Umschalter wandern, was der jeweilige Dialog beim
 * Öffnen mitbekommt, wie die Seite `/erfassen` ihre Adresse liest und was
 * beim Wechsel der Art mitwandert.
 */

/** Die Formular-Arten (ein Dialog je Art), in der Reihenfolge der Auswahl unter «Manuell». */
export const NEW_ENTRY_KINDS = ['event', 'task', 'item', 'shipment'] as const
export type NewEntryKind = (typeof NEW_ENTRY_KINDS)[number]

/**
 * Was «Neu erfassen» zeigen kann: das Diktat, die Auswahl unter «Manuell»
 * (`manual`) oder ein Formular (auch unter «Manuell»).
 */
export const ENTRY_KINDS = ['dictation', 'manual', ...NEW_ENTRY_KINDS] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]

/** Die zwei Reiter, «Sprechen» zuerst. */
export const ENTRY_TABS = ['dictation', 'manual'] as const
export type EntryTab = (typeof ENTRY_TABS)[number]

export const ENTRY_LABELS: Record<EntryKind, string> = {
  dictation: 'Sprechen',
  manual: 'Manuell',
  event: 'Termin',
  task: 'Aufgabe',
  item: 'Besorgung',
  shipment: 'Sendung',
}

/** Die Werte von `?art=` auf der Seite `/erfassen`. */
export const ENTRY_SLUGS: Record<EntryKind, string> = {
  dictation: 'diktat',
  manual: 'manuell',
  event: 'termin',
  task: 'aufgabe',
  item: 'besorgung',
  shipment: 'sendung',
}

/**
 * Die Schlüssel, unter denen früher die zuletzt genutzte Art lag (und davor
 * der Modus der Schnellerfassung). Gelesen wird keiner mehr; beim Einhängen
 * der Shell werden beide entfernt (`forgetLastKind`).
 */
export const RETIRED_KIND_KEYS = ['planner.neuErfassen.art', 'planner.quickCapture.mode'] as const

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
 * selbst; eine Vorbelegung (etwa aus dem Diktat) bringt die Art mit.
 */
export type NewShipmentDraft = Partial<CreateShipmentRequest> & { kind?: ShipmentEntryKind }

/** Die Eingaben des Dialogs, je nach Art. */
export type DialogInputs =
  | { kind: 'task'; defaultTagId: string | null; defaultTitle: string | null }
  | { kind: 'event'; prefill: EventPrefill | null }
  | { kind: 'item'; draft: CreateProcurementItemRequest }
  | { kind: 'shipment'; draft: NewShipmentDraft }

export function isEntryKind(value: unknown): value is EntryKind {
  return typeof value === 'string' && (ENTRY_KINDS as readonly string[]).includes(value)
}

export function isFormKind(value: unknown): value is NewEntryKind {
  return typeof value === 'string' && (NEW_ENTRY_KINDS as readonly string[]).includes(value)
}

/** Der Reiter, unter dem eine Art steht: das Diktat oder «Manuell» (Auswahl und Formulare). */
export function tabOf(kind: EntryKind): EntryTab {
  return kind === 'dictation' ? 'dictation' : 'manual'
}

/**
 * Entfernt die Schlüssel der früheren «zuletzt genutzt»-Erinnerung; wirft
 * nie (privates Fenster, gesperrter Speicher).
 */
export function forgetLastKind(storage: Partial<Pick<Storage, 'removeItem'>> | null): void {
  if (!storage?.removeItem) return
  for (const key of RETIRED_KIND_KEYS) {
    try {
      storage.removeItem(key)
    } catch {
      // bewusst still — Aufräumen ist eine Annehmlichkeit, kein Muss
    }
  }
}

/** Die Id des Reiters `tab` zum Inhalt `panelId` (`aria-controls`/`aria-labelledby`). */
export function entryTabId(panelId: string, tab: EntryTab): string {
  return `${panelId}-reiter-${tab}`
}

/**
 * Das Ziel, auf das ein Tastendruck in einer Reihe von Knöpfen (Reiter oder
 * Auswahl) den Fokus bewegt, umlaufend über die **sichtbaren**; `null` für
 * andere Tasten. Rechts und unten vor, links und oben zurück, `Home` und
 * `End` an die Enden (Muster «Tabs»). Gewechselt wird erst mit Enter oder
 * Leertaste. Steht der Fokus auf keinem sichtbaren, beginnt die Bewegung
 * am Anfang bzw. Ende.
 */
export function kindForKey<T extends string>(
  current: T,
  key: string,
  kinds: readonly T[],
): T | null {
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

/**
 * Wie `kindForKey`, aber für ein Raster mit `columns` Spalten (die Auswahl
 * unter «Manuell», zwei mal zwei): Pfeil hoch und runter bleiben in der
 * Spalte und springen am Rand an ihr anderes Ende; links, rechts, Pos1 und
 * Ende laufen der Reihe nach.
 */
export function gridKindForKey<T extends string>(
  current: T,
  key: string,
  kinds: readonly T[],
  columns: number,
): T | null {
  const count = kinds.length
  const index = kinds.indexOf(current)
  if (count === 0 || index < 0 || columns < 1 || (key !== 'ArrowDown' && key !== 'ArrowUp')) {
    return kindForKey(current, key, kinds)
  }
  const column = index % columns
  const inColumn = kinds.map((_, i) => i).filter((i) => i % columns === column)
  const position = inColumn.indexOf(index)
  const step = key === 'ArrowDown' ? 1 : -1
  return kinds[inColumn[(position + step + inColumn.length) % inColumn.length]!]!
}

/** Vorauswahl auflösen: Ist das Diktat nicht verfügbar, gilt die Auswahl unter «Manuell». */
export function availableKind(kind: EntryKind, dictationVisible: boolean): EntryKind {
  return kind === 'dictation' && !dictationVisible ? 'manual' : kind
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
 * Bei Aufgabe, Besorgung und Sendung ja (der Stellvertreter hält die
 * Tastatur, `focusTarget` gibt sie an das Titelfeld weiter). Beim Termin
 * und bei der Auswahl unter «Manuell» nie (der Fokus geht nicht in ein Feld).
 *
 * **Beim Diktat nie** (seit 24.12.2026, `docs/spec-erfassen.md`, 21): Auf
 * dem iPhone verdeckte die Tastatur sonst Mikrofon und «Aufteilen», und
 * meist spricht man ohnehin. Wer tippen will, tippt ins Feld. Am Computer
 * fokussiert `focusTarget` das Feld trotzdem (feiner Zeiger, keine
 * Bildschirmtastatur). `dictationHasCards` bleibt für die Aufrufer stehen.
 */
export function wantsKeyboard(kind: EntryKind, _dictationHasCards: boolean): boolean {
  if (kind === 'dictation') return false
  return kind !== 'event' && kind !== 'manual'
}

/**
 * Der Titel, der beim Verlassen einer Art gemerkt wird; `null` beim Diktat
 * und bei der Auswahl (nichts merken: Diktat-Text und Titel vermischen sich
 * nie, und die Auswahl hat keinen Titel).
 */
export function textOnLeave(kind: EntryKind, state: { formTitle: string }): string | null {
  if (!isFormKind(kind)) return null
  return state.formTitle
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
