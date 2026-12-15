/**
 * Alle Aufzählungswerte des Systems an einer Stelle.
 *
 * Sie werden als Textspalten mit CHECK-Constraint in der Datenbank abgelegt
 * (nicht als PostgreSQL-ENUM), damit ein neuer Wert eine Constraint-Änderung
 * ist und kein ALTER TYPE mit Tabellensperre.
 */

/** Semantische Kategorie eines frei benannten Aufgabenstatus. */
export const STATUS_CATEGORIES = ['OPEN', 'ACTIVE', 'BLOCKED', 'DONE', 'CANCELLED'] as const
export type StatusCategory = (typeof STATUS_CATEGORIES)[number]

/** Kategorien, die eine Aufgabe als abgeschlossen gelten lassen. */
export const CLOSED_STATUS_CATEGORIES: readonly StatusCategory[] = ['DONE', 'CANCELLED']

/**
 * Die frühere Priorität der Aufgaben. Es gibt sie nicht mehr — die eigene
 * Reihenfolge sagt, was wichtiger ist (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * R1a). Die Werte bleiben nur, damit alte Verlaufseinträge («Priorität: Hoch →
 * Keine») lesbar sind; Entfernen im Aufräumpaket A1.
 */
export const TASK_PRIORITIES = ['NONE', 'LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const
export type TaskPriority = (typeof TASK_PRIORITIES)[number]

/**
 * Lebenszyklus eines Termins.
 *
 * Übergänge sind absichtlich NICHT erzwungen — jeder Zustand ist aus jedem
 * erreichbar, damit ein Termin auch direkt als COMPLETED nacherfasst werden kann.
 */
export const EVENT_STATUSES = ['PROVISIONAL', 'PLANNED', 'COMPLETED', 'NOT_COMPLETED'] as const
export type EventStatus = (typeof EVENT_STATUSES)[number]

export const DEFAULT_EVENT_STATUS: EventStatus = 'PLANNED'

/** Termine in diesen Zuständen belegen Zeit (Auslastung und Konflikterkennung). */
export const CAPACITY_RELEVANT_EVENT_STATUSES: readonly EventStatus[] = [
  'PROVISIONAL',
  'PLANNED',
  'COMPLETED',
]

/** Zustände, die noch nachgetragen werden müssen, sobald der Termin vorbei ist. */
export const PENDING_EVENT_STATUSES: readonly EventStatus[] = ['PROVISIONAL', 'PLANNED']

export const WORKSPACE_ROLES = ['OWNER', 'MEMBER', 'VIEWER'] as const
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number]

export const TAGGABLE_ENTITY_TYPES = ['TASK', 'EVENT'] as const
export type TaggableEntityType = (typeof TAGGABLE_ENTITY_TYPES)[number]

export const RECURRENCE_ENTITY_TYPES = ['TASK', 'EVENT'] as const
export type RecurrenceEntityType = (typeof RECURRENCE_ENTITY_TYPES)[number]

export const RECURRENCE_MODES = ['RRULE', 'AFTER_COMPLETION'] as const
export type RecurrenceMode = (typeof RECURRENCE_MODES)[number]

export const RECURRENCE_EXCEPTION_KINDS = ['SKIPPED', 'OVERRIDDEN'] as const
export type RecurrenceExceptionKind = (typeof RECURRENCE_EXCEPTION_KINDS)[number]

/** Wirkungsbereich einer Serienänderung. */
export const SERIES_EDIT_SCOPES = ['this', 'this_and_future', 'all'] as const
export type SeriesEditScope = (typeof SERIES_EDIT_SCOPES)[number]

export const NOTIFICATION_CHANNELS = ['IN_APP', 'PUSH', 'EMAIL'] as const
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number]

/** Ankerfeld einer Erinnerung. */
export const REMINDER_ANCHORS = ['START', 'LATEST_END'] as const
export type ReminderAnchor = (typeof REMINDER_ANCHORS)[number]

/** ISO-Wochentage: 1 = Montag … 7 = Sonntag (Luxon-Konvention). */
export const ISO_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const
export type IsoWeekday = (typeof ISO_WEEKDAYS)[number]

/** Standardname des ersten Mandanten — änderbar in den Einstellungen. */
export const DEFAULT_WORKSPACE_NAME = 'Privat'

/** Die neutrale Farbe eines Objekts ohne Tag. */
export const NEUTRAL_COLOR = '#6B7280'

/** Rasterung des Kalenders in Minuten. */
export const CALENDAR_SNAP_MINUTES = 15

// ── Besorgen & Sendungen ─────────────────────────────────────────────────────

/** Ein Laden vor Ort oder ein Online-Händler. */
export const SHOP_KINDS = ['STORE', 'ONLINE'] as const
export type ShopKind = (typeof SHOP_KINDS)[number]

/** IN: kommt zu mir (Bestellung, Abholschein). OUT: geht weg (Rücksendung, Geschenk). */
export const SHIPMENT_DIRECTIONS = ['IN', 'OUT'] as const
export type ShipmentDirection = (typeof SHIPMENT_DIRECTIONS)[number]

/**
 * Art einer ausgehenden Sendung.
 *
 * Getrennt, weil nur eine Rücksendung «Ersatz nötig» kennt und nur sie den
 * Artikelzustand («zurück») beeinflusst — ein Geschenk tut das nie.
 */
export const SHIPMENT_OUT_KINDS = ['RETURN', 'SEND'] as const
export type ShipmentOutKind = (typeof SHIPMENT_OUT_KINDS)[number]

/** Abgeleiteter Zustand einer Sendung — nie gespeichert, immer aus den Feldern gerechnet. */
export const SHIPMENT_STATES = ['EXPECTED', 'READY', 'OVERDUE', 'TO_SEND', 'DONE'] as const
export type ShipmentState = (typeof SHIPMENT_STATES)[number]

/** Wodurch eine Sendung erledigt wurde — trägt das Rückgängigmachen der Folgen. */
export const SHIPMENT_DONE_VIA = ['MANUAL', 'TASK', 'EVENT'] as const
export type ShipmentDoneVia = (typeof SHIPMENT_DONE_VIA)[number]

/** Abgeleiteter Zustand eines Artikels auf der Einkaufsliste. */
export const ITEM_STATES = ['OPEN', 'ON_THE_WAY', 'READY', 'ACQUIRED', 'RETURNING'] as const
export type ItemState = (typeof ITEM_STATES)[number]

/** Die Reiter der Sendungsliste. `EXPECTED` umfasst auch die überfälligen. */
export const SHIPMENT_TABS = ['READY', 'EXPECTED', 'TO_SEND', 'DONE'] as const
export type ShipmentTab = (typeof SHIPMENT_TABS)[number]

/** Kalendermarken einer Sendung ohne Aufgabe und ohne Termin. */
export const SHIPMENT_CHIP_KINDS = ['EXPECTED', 'PICKUP_UNTIL', 'SEND_BY'] as const
export type ShipmentChipKind = (typeof SHIPMENT_CHIP_KINDS)[number]

/** Die Hinweise der Heute-Ansicht (Ausgabereihenfolge: siehe `computeProcurementHints`). */
export const PROCUREMENT_HINT_KINDS = [
  'EXPECTED_TODAY',
  'OVERDUE',
  'PICKUP_DUE',
  'SEND_DUE',
  'NEEDED_UNPLANNED',
] as const
export type ProcurementHintKind = (typeof PROCUREMENT_HINT_KINDS)[number]

/** Worauf eine Benachrichtigung zeigen kann. */
export const NOTIFICATION_LINK_TYPES = ['TASK', 'EVENT', 'SHIPMENT'] as const
export type NotificationLinkType = (typeof NOTIFICATION_LINK_TYPES)[number]

// ── Vervollständigen ─────────────────────────────────────────────────────────

/**
 * Angaben, die als «fehlend» zählen können
 * (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 6.6): Aufgabe → Dauer,
 * Frist, Ort; Besorgung und Termin → Ort.
 */
export const COMPLETENESS_FIELDS = ['DURATION', 'DEADLINE', 'PLACE'] as const
export type CompletenessField = (typeof COMPLETENESS_FIELDS)[number]

/** Was der Durchgang «Vervollständigen» kennt. */
export const COMPLETENESS_ENTITY_TYPES = ['TASK', 'EVENT', 'PROCUREMENT_ITEM'] as const
export type CompletenessEntityType = (typeof COMPLETENESS_ENTITY_TYPES)[number]

/** Welche Angaben je Art fehlen können — in der Reihenfolge der Fragen. */
export const COMPLETENESS_FIELDS_BY_TYPE: Readonly<
  Record<CompletenessEntityType, readonly CompletenessField[]>
> = {
  TASK: ['DURATION', 'DEADLINE', 'PLACE'],
  EVENT: ['PLACE'],
  PROCUREMENT_ITEM: ['PLACE'],
}
