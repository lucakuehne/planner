import { APP_TIMEZONE, describeWait } from '@planner/shared'

/**
 * Formatierung an einer Stelle.
 *
 * Die Anwendung ist einsprachig deutsch mit fester Zeitzone Europe/Zurich —
 * deshalb feste Formatierer statt einer i18n-Schicht. `Intl` erledigt Umlaute,
 * Wochentage und die Sommerzeit korrekt.
 */
const zone = { timeZone: APP_TIMEZONE }

const time = new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit', ...zone })
const dayMonth = new Intl.DateTimeFormat('de-CH', { day: '2-digit', month: 'short', ...zone })
const weekdayLong = new Intl.DateTimeFormat('de-CH', {
  weekday: 'long',
  day: '2-digit',
  month: 'long',
  year: 'numeric',
  ...zone,
})
const weekdayShort = new Intl.DateTimeFormat('de-CH', { weekday: 'short', ...zone })
const monthYear = new Intl.DateTimeFormat('de-CH', { month: 'long', year: 'numeric', ...zone })
const dateOnly = new Intl.DateTimeFormat('de-CH', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  ...zone,
})

const asDate = (value: string | Date): Date => (value instanceof Date ? value : new Date(value))

export const formatTime = (value: string | Date): string => time.format(asDate(value))
export const formatDayMonth = (value: string | Date): string => dayMonth.format(asDate(value))
export const formatFullDate = (value: string | Date): string => weekdayLong.format(asDate(value))
export const formatWeekday = (value: string | Date): string => weekdayShort.format(asDate(value))
export const formatMonthYear = (value: string | Date): string => monthYear.format(asDate(value))
export const formatDate = (value: string | Date): string => dateOnly.format(asDate(value))

/**
 * Dauer in Stunden und Minuten.
 *
 * Kein „0 h 45 min": eine führende Null bei den Stunden liest sich als
 * Formularausgabe, nicht als Angabe.
 */
export function formatDuration(minutes: number | null | undefined): string {
  if (!minutes || minutes <= 0) return '—'
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest} min`
  if (rest === 0) return `${hours} h`
  return `${hours} h ${rest} min`
}

/**
 * Die Deadline als Tag, an dem noch zu erledigen ist.
 *
 * `latestEndAt` ist die **exklusive** Grenze (Folgetag 00:00). Angezeigt wird
 * der Tag davor — sonst stünde bei einer Aufgabe „bis 4.9.", die eigentlich
 * am 3.9. fertig sein muss.
 */
export function formatDeadline(latestEndAt: string | null): string {
  if (!latestEndAt) return '—'
  return formatDate(new Date(new Date(latestEndAt).getTime() - 1))
}

/** Umgekehrt: aus dem angezeigten Tag die exklusive Grenze für die API. */
export function deadlineToIso(day: string): string | null {
  if (!day) return null
  // Der Server normalisiert selbst auf die Tagesgrenze; hier genügt Mittag,
  // damit die Zeitzonenverschiebung den Tag nicht kippt.
  return new Date(`${day}T12:00:00`).toISOString()
}

/** Aus einem ISO-Zeitpunkt das Datumsfeld eines Formulars (`YYYY-MM-DD`). */
export function isoToDayInput(value: string | null, exclusiveEnd = false): string {
  if (!value) return ''
  const date = new Date(exclusiveEnd ? new Date(value).getTime() - 1 : value)
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...zone,
  }).format(date)
}

/** Und die Uhrzeit (`HH:MM`) für `input[type=time]`. */
export function isoToTimeInput(value: string | null): string {
  if (!value) return ''
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    ...zone,
  }).format(new Date(value))
}

/** Datum und Uhrzeit aus den Formularfeldern zu einem Zeitpunkt. */
export function inputsToIso(day: string, time24: string): string | null {
  if (!day) return null
  return new Date(`${day}T${time24 || '00:00'}:00`).toISOString()
}

/**
 * Die frühere Priorität — nur noch für alte Verlaufseinträge («Priorität: Hoch →
 * Keine»). Aufgaben haben keine Priorität mehr; die eigene Reihenfolge ersetzt
 * sie (`docs/entwurf-orte-reihenfolge-nachfragen.md`, R1a).
 */
export const PRIORITY_LABELS: Record<string, string> = {
  NONE: 'Keine',
  LOW: 'Niedrig',
  MEDIUM: 'Mittel',
  HIGH: 'Hoch',
  URGENT: 'Dringend',
}

export const EVENT_STATUS_LABELS: Record<string, string> = {
  PROVISIONAL: 'Provisorisch',
  PLANNED: 'Geplant',
  COMPLETED: 'Durchgeführt',
  NOT_COMPLETED: 'Nicht durchgeführt',
}

export const STATUS_CATEGORY_LABELS: Record<string, string> = {
  OPEN: 'Offen',
  ACTIVE: 'In Arbeit',
  BLOCKED: 'Blockiert',
  DONE: 'Erledigt',
  CANCELLED: 'Abgebrochen',
}

/** Die Aktionen, die der Verlauf protokolliert. */
export const ACTIVITY_ACTION_LABELS: Record<string, string> = {
  created: 'angelegt',
  updated: 'geändert',
  completed: 'abgeschlossen',
  reopened: 'wieder geöffnet',
  // Die Elternaufgabe, wenn der letzte Schritt erledigt bzw. wieder offen ist.
  completed_by_steps: 'automatisch abgeschlossen',
  reopened_by_steps: 'automatisch wieder geöffnet',
  deleted: 'gelöscht',
  restored: 'wiederhergestellt',
  commented: 'kommentiert',
  dependency_added: 'Abhängigkeit ergänzt',
  dependency_removed: 'Abhängigkeit entfernt',
  dependency_changed: 'Wartezeit geändert',
  // Besorgen: Artikel
  acquired: 'besorgt',
  unacquired: 'nicht mehr besorgt',
  relisted: 'wieder auf die Liste gesetzt',
  ordered: 'als bestellt markiert',
  unordered: 'nicht mehr bestellt',
  // Besorgen: Sendungen
  split: 'aufgeteilt',
  merged: 'zusammengeführt',
  ready: 'liegt bereit',
  unready: 'doch nicht bereit',
  done: 'erledigt',
  undone: 'wieder offen',
  delivery_window_set: 'Lieferfenster gesetzt',
  delivery_window_removed: 'Lieferfenster entfernt',
  errand_planned: 'Abholen bzw. Abgeben eingeplant',
  errand_removed: 'nicht mehr eingeplant',
}

/**
 * Feldnamen im Klartext.
 *
 * Der Verlauf speichert die technischen Namen aus dem Vertrag; erst hier
 * werden sie zu dem, was im Formular danebensteht.
 */
export const FIELD_LABELS: Record<string, string> = {
  title: 'Titel',
  descriptionMd: 'Beschreibung',
  statusId: 'Status',
  priority: 'Priorität',
  assigneeUserId: 'Zuständig',
  earliestStartAt: 'Frühestens beginnen',
  latestStartAt: 'Spätestens beginnen',
  latestEndAt: 'Spätestens abschliessen',
  estimatedDurationMinutes: 'Geschätzte Dauer',
  actualDurationMinutes: 'Tatsächliche Dauer',
  parentTaskId: 'Übergeordnete Aufgabe',
  startsAt: 'Beginn',
  endsAt: 'Ende',
  isAllDay: 'Ganztägig',
  eventStatus: 'Terminstatus',
  location: 'Ort',
  travelBeforeMinutes: 'Reisezeit davor',
  travelAfterMinutes: 'Reisezeit danach',
  blockedBy: 'Blockiert durch',
  waitMinutes: 'Wartezeit',
  subtasks: 'Schritte',
  // Die Feldnamen, unter denen Regeln ändern — Katalog der Bedingungen.
  status: 'Terminstatus',
  tagIds: 'Tags',
  startDate: 'Erster Tag',
  endDate: 'Letzter Tag',
  reminderOffsetMinutes: 'Erinnerung',
  blocksCapacity: 'Abwesenheit',
  // Der Verlauf trägt hier den Ladennamen, nicht die Id (siehe Backend).
  shopId: 'Gang-Ort',
  // Mögliche Orte einer Aufgabe, als Liste von Namen.
  places: 'Orte',
  busy: 'Belegt Zeit',
  // «Ignorieren» beim Vervollständigen: welche Angaben nicht nötig sind.
  notNeeded: 'Nicht nötig',
}

/** Die Angaben von «Nicht nötig» im Verlauf. */
const NOT_NEEDED_VALUE_LABELS: Record<string, string> = {
  DURATION: 'Dauer',
  DEADLINE: 'Frist',
  PLACE: 'Ort',
}

/** Zustände eines Artikels auf der Einkaufsliste, im Klartext. */
export const ITEM_STATE_LABELS: Record<string, string> = {
  OPEN: 'offen',
  ORDERED: 'bestellt',
  ON_THE_WAY: 'unterwegs',
  READY: 'abholbereit',
  ACQUIRED: 'besorgt',
  RETURNING: 'zurück',
}

/** Zustände einer Sendung, im Klartext. */
export const SHIPMENT_STATE_LABELS: Record<string, string> = {
  EXPECTED: 'erwartet',
  READY: 'abholbereit',
  OVERDUE: 'überfällig',
  TO_SEND: 'zu verschicken',
  DONE: 'erledigt',
}

/**
 * Einen protokollierten Wert so darstellen, dass er lesbar bleibt.
 *
 * Der Feldname entscheidet über die Einheit: `…Minutes` ist eine Dauer und
 * wird als Dauer gezeigt. Ohne das stünde im Verlauf „Tatsächliche Dauer:
 * — → 95" — eine nackte Zahl, bei der man raten muss, ob Minuten oder
 * Stunden gemeint sind.
 */
export function formatChangeValue(value: unknown, field?: string): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'ja' : 'nein'
  if (typeof value === 'number') {
    // Wartezeiten gehen über Tage: «3 Tage», nicht «72 h».
    if (field === 'waitMinutes') return describeWait(value)
    if (field?.endsWith('Minutes')) return value === 0 ? '0 min' : formatDuration(value)
    return String(value)
  }
  if (typeof value === 'string') {
    // Aufzählungen im Klartext: „Dringend", nicht „URGENT".
    if (field === 'priority' && PRIORITY_LABELS[value]) return PRIORITY_LABELS[value]!
    if ((field === 'status' || field === 'eventStatus') && EVENT_STATUS_LABELS[value]) {
      return EVENT_STATUS_LABELS[value]!
    }
    // Zeitstempel als Datum, alles andere unverändert.
    if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return formatDate(value)
    return value.length > 80 ? `${value.slice(0, 80)}…` : value
  }
  return JSON.stringify(value)
}

/**
 * Ein reines Kalenderdatum (`JJJJ-MM-TT`) kurz mit Wochentag: «Fr., 04. Dez.».
 *
 * Mittag UTC statt Mitternacht: in Zürich ist das 13 bzw. 14 Uhr desselben
 * Tages. Um Mitternacht gelesen kippte das Datum je nach Zeitzone des
 * Browsers auf den Vortag.
 */
export function formatPlainDay(date: string): string {
  const noon = new Date(`${date}T12:00:00Z`)
  return `${formatWeekday(noon)} ${formatDayMonth(noon)}`
}

/** Relativer Zeitpunkt für Kommentare und Verlauf. */
const relative = new Intl.RelativeTimeFormat('de-CH', { numeric: 'auto' })

export function formatRelative(value: string): string {
  const diffMs = new Date(value).getTime() - Date.now()
  const minutes = Math.round(diffMs / 60_000)
  if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (Math.abs(hours) < 24) return relative.format(hours, 'hour')
  const days = Math.round(hours / 24)
  if (Math.abs(days) < 30) return relative.format(days, 'day')
  return `${formatDate(value)}, ${formatTime(value)}`
}

/**
 * Eine Zeile des Verlaufs ohne Feldnamen: «Coop → Migros» — bei Listen wie den
 * möglichen Orten einer Aufgabe als Unterschied («+ Waschstrasse Wetzikon ·
 * − Waschstrasse Hinwil», Entwurf Orte, 8).
 */
export function formatChangeLine(field: string, from: unknown, to: unknown): string {
  if (Array.isArray(from) || Array.isArray(to)) {
    const label = (entry: unknown): string =>
      field === 'notNeeded'
        ? (NOT_NEEDED_VALUE_LABELS[String(entry)] ?? String(entry))
        : String(entry)
    const before = Array.isArray(from) ? from.map(label) : []
    const after = Array.isArray(to) ? to.map(label) : []
    const added = after.filter((entry) => !before.includes(entry)).map((entry) => `+ ${entry}`)
    const removed = before.filter((entry) => !after.includes(entry)).map((entry) => `− ${entry}`)
    return [...added, ...removed].join(' · ') || '—'
  }
  // Unverändert steht nur da, worum es geht: «Wartezeit geändert» nennt den Vorgänger.
  if (from === to) return formatChangeValue(to, field)
  return `${formatChangeValue(from, field)} → ${formatChangeValue(to, field)}`
}
