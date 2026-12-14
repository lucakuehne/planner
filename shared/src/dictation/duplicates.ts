import type {
  DictationDraft,
  DictationDuplicate,
  DictationEntityKind,
  DictationEventDraft,
  DictationExistingDuplicate,
} from '../contracts/dictation.js'
import type { EventDto } from '../contracts/events.js'
import { touchedLocalDates } from '../events/occupancy.js'
import { addPlainDays, plainDaysBetween } from '../procurement/plain-date.js'
import { foldGerman } from '../text/fold.js'
import { localDateOf, type PlainDate } from '../time/timezone.js'
import { formatDictationDay } from './format.js'

/**
 * Duplikate, Wiederholungen im selben Diktat und Kurzbezeichnungen
 * (`docs/spec-diktat.md`, 3.4.4). «Gleich», nie «ähnlich»: verglichen werden
 * nur Schlüssel, die Schreibweisen angleichen (Gross/Klein, Umlaute,
 * Satzzeichen, Leerzeichen), nie Wortteile.
 */

/** Höchstens so viele Tage trägt eine Termin-Karte zum Vergleich bei. */
const MAX_EVENT_DAYS = 62
const LABEL_MAX = 300

/**
 * `foldGerman`, jedes Zeichen ausser Buchstabe/Ziffer → Leerzeichen, trim,
 * Mehrfach-Leerzeichen → eines. «Zalando-Paket» und « zalando paket » ergeben
 * «zalando paket»; «Gemüse» = «Gemuese» (über `foldGerman`: ü = ue).
 */
export function duplicateKey(text: string): string {
  return foldGerman(text.normalize('NFC'))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Nur Buchstaben und Ziffern, klein. Leer ergibt '' und trifft nie. */
export function trackingKey(text: string | null | undefined): string {
  if (!text) return ''
  return text
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .toLowerCase()
}

/** Ein bestehender Eintrag, gegen den geprüft wird (vom Server geladen). */
export interface DuplicateCandidate {
  entityKind: DictationEntityKind
  entityId: string
  /** `duplicateKey(Titel bzw. Name)`. */
  key: string
  /** Nur Sendungen. */
  trackingKey: string | null
  /** Nur Termine: jeder berührte Zürcher Tag. */
  days: PlainDate[] | null
  /** Fertige Kurzbezeichnung ohne Zusatz. */
  label: string
  createdAt: string
}

/** Was eine Karte zum Vergleich beiträgt. */
export interface DuplicateProbe {
  kind: DictationEntityKind
  key: string
  trackingKey: string | null
  days: PlainDate[]
}

/**
 * `null` bei UNTYPED, CHANGE, CHANGE_NOTICE, leerem Schlüssel und bei Terminen ohne
 * Tag. Eine Sendung ohne Titel, aber mit Sendungsnummer, prüft noch über die
 * Nummer (ein leerer Sendungstitel ist gültig, Entscheid 16).
 */
export function probeOf(draft: DictationDraft): DuplicateProbe | null {
  if (draft.kind === 'UNTYPED' || draft.kind === 'CHANGE_NOTICE' || draft.kind === 'CHANGE') {
    return null
  }
  const key = duplicateKey(draft.title)
  if (draft.kind === 'SHIPMENT') {
    const tracking = trackingKey(draft.tracking)
    if (key === '' && tracking === '') return null
    return { kind: 'SHIPMENT', key, trackingKey: tracking === '' ? null : tracking, days: [] }
  }
  if (key === '') return null
  if (draft.kind === 'EVENT') {
    const days = draftDays(draft)
    if (days.length === 0) return null
    return { kind: 'EVENT', key, trackingKey: null, days }
  }
  return { kind: draft.kind, key, trackingKey: null, days: [] }
}

/** Alle Tage einer Termin-Karte: `date` bis `endDate ?? date` (höchstens 62). */
export function draftDays(draft: DictationEventDraft): PlainDate[] {
  if (draft.date === null) return []
  const last = draft.endDate !== null && draft.endDate > draft.date ? draft.endDate : draft.date
  const count = Math.min(plainDaysBetween(draft.date, last) + 1, MAX_EVENT_DAYS)
  return Array.from({ length: count }, (_, i) => addPlainDays(draft.date as PlainDate, i))
}

/**
 * Tage eines bestehenden Termins ohne Reisezeit: `touchedLocalDates` mit
 * travel 0, mindestens der Starttag (auch bei Dauer 0).
 */
export function eventCandidateDays(
  event: Pick<EventDto, 'isAllDay' | 'startDate' | 'endDate' | 'startsAt' | 'endsAt' | 'status'>,
): PlainDate[] {
  const startsAt = new Date(event.startsAt)
  const endsAt = new Date(event.endsAt)
  const startDay = event.isAllDay && event.startDate ? event.startDate : localDateOf(startsAt)
  if (!event.isAllDay && endsAt.getTime() <= startsAt.getTime()) return [startDay]
  const days = touchedLocalDates({
    id: '',
    startsAt,
    endsAt,
    isAllDay: event.isAllDay && event.startDate !== null,
    startDate: event.startDate,
    endDate: event.endDate,
    travelBeforeMinutes: 0,
    travelAfterMinutes: 0,
    status: event.status,
    blocksCapacity: false,
  })
  return days.length > 0 ? days : [startDay]
}

function youngest(candidates: readonly DuplicateCandidate[]): DuplicateCandidate | null {
  let best: DuplicateCandidate | null = null
  for (const candidate of candidates) {
    if (best === null || Date.parse(candidate.createdAt) > Date.parse(best.createdAt)) {
      best = candidate
    }
  }
  return best
}

function clipLabel(label: string): string {
  const points = Array.from(label)
  return points.length <= LABEL_MAX ? label : `${points.slice(0, LABEL_MAX - 1).join('')}…`
}

function existing(
  candidate: DuplicateCandidate,
  match: 'TITLE' | 'TRACKING',
): DictationExistingDuplicate {
  const label =
    match === 'TRACKING' ? `${candidate.label} (gleiche Sendungsnummer)` : candidate.label
  return {
    source: 'EXISTING',
    entityKind: candidate.entityKind,
    entityId: candidate.entityId,
    label: clipLabel(label),
    match,
  }
}

function shareDay(a: readonly PlainDate[], b: readonly PlainDate[] | null): boolean {
  if (!b) return false
  const set = new Set(b)
  return a.some((day) => set.has(day))
}

/**
 * Gleich, nie ähnlich. Aufgabe/Artikel: gleicher Schlüssel. Termin: gleicher
 * Schlüssel und mindestens ein gemeinsamer Tag. Sendung: zuerst gleiche
 * Nummer (match TRACKING, label mit « (gleiche Sendungsnummer)»), dann
 * gleicher Schlüssel (TITLE). Mehrere Treffer: jüngstes `createdAt`.
 */
export function findDuplicate(
  probe: DuplicateProbe,
  candidates: readonly DuplicateCandidate[],
): DictationExistingDuplicate | null {
  const sameKind = candidates.filter((c) => c.entityKind === probe.kind)
  if (probe.kind === 'SHIPMENT' && probe.trackingKey) {
    const byTracking = youngest(sameKind.filter((c) => c.trackingKey === probe.trackingKey))
    if (byTracking) return existing(byTracking, 'TRACKING')
  }
  if (probe.key === '') return null
  const byTitle = sameKind.filter(
    (c) => c.key === probe.key && (probe.kind !== 'EVENT' || shareDay(probe.days, c.days)),
  )
  const hit = youngest(byTitle)
  return hit ? existing(hit, 'TITLE') : null
}

/** Postgres `btrim` ohne zweites Argument entfernt nur Leerzeichen. */
function btrimLower(text: string): string {
  return text.replace(/^ +| +$/g, '').toLowerCase()
}

/** Regel von `ItemsService.findAcquiredNamesake`: `lower(btrim(name))`. */
export function isRelist(title: string, acquiredItemNames: readonly string[]): boolean {
  const name = btrimLower(title)
  if (name === '') return false
  return acquiredItemNames.some((acquired) => btrimLower(acquired) === name)
}

/** Ist `later` eine Wiederholung von `earlier` (gleiche Art und gleich)? */
function repeats(later: DuplicateProbe, earlier: DuplicateProbe): boolean {
  if (later.kind !== earlier.kind) return false
  if (later.kind === 'SHIPMENT') {
    if (later.trackingKey && later.trackingKey === earlier.trackingKey) return true
    return later.key !== '' && later.key === earlier.key
  }
  if (later.key !== earlier.key) return false
  return later.kind !== 'EVENT' || shareDay(later.days, earlier.days)
}

function sameDuplicate(a: DictationDuplicate | null, b: DictationDuplicate | null): boolean {
  if (a === null || b === null) return a === b
  if (a.source === 'IN_DICTATION' && b.source === 'IN_DICTATION') {
    return a.firstEntryId === b.firstEntryId
  }
  return false
}

/**
 * Über alle Karten in Reihenfolge: gleiche Art und gleicher Schlüssel wie
 * eine frühere Karte (Termine zusätzlich ein gemeinsamer Tag; Sendungen
 * gleiche Nummer oder gleicher Titel) → IN_DICTATION mit deren entryId.
 * EXISTING bleibt stehen. Eine frühere IN_DICTATION-Marke, die nicht mehr
 * zutrifft, fällt weg. UNTYPED, CHANGE und CHANGE_NOTICE werden übergangen. Läden
 * zählen nicht.
 */
export function markRepeats<T extends { entryId: string; draft: DictationDraft }>(
  cards: readonly T[],
): T[] {
  const seen: Array<{ entryId: string; probe: DuplicateProbe }> = []
  return cards.map((card) => {
    const draft = card.draft
    if (draft.kind === 'UNTYPED' || draft.kind === 'CHANGE_NOTICE' || draft.kind === 'CHANGE') {
      return card
    }
    const probe = probeOf(draft)
    const first = probe ? seen.find((earlier) => repeats(probe, earlier.probe)) : undefined
    if (probe) seen.push({ entryId: card.entryId, probe })
    if (draft.duplicate?.source === 'EXISTING') return card

    const next: DictationDuplicate | null = first
      ? { source: 'IN_DICTATION', firstEntryId: first.entryId }
      : null
    if (sameDuplicate(draft.duplicate, next)) return card
    return { ...card, draft: { ...draft, duplicate: next } }
  })
}

export type DuplicateLabelInput =
  | { entityKind: 'TASK'; title: string; dueDay: PlainDate | null }
  | {
      entityKind: 'EVENT'
      title: string
      isAllDay: boolean
      startDay: PlainDate
      endDay: PlainDate
      startTime: string | null
    }
  | { entityKind: 'ITEM'; title: string }
  | { entityKind: 'SHIPMENT'; title: string }

/**
 * «Aufgabe Steuererklärung abschicken, bis Fr 04.12.», «Termin Zahnarzt,
 * Do 03.12., 14:30», «Termin Ferien, Mi 23.12. bis So 27.12.», «Besorgung
 * Milch (auf der Liste)», «Sendung Galaxus Monitor».
 */
export function duplicateLabel(input: DuplicateLabelInput, today: PlainDate): string {
  const title = input.title.trim()
  switch (input.entityKind) {
    case 'TASK':
      return clipLabel(
        input.dueDay
          ? `Aufgabe ${title}, bis ${formatDictationDay(input.dueDay, today)}`
          : `Aufgabe ${title}`,
      )
    case 'EVENT': {
      const start = formatDictationDay(input.startDay, today)
      if (input.isAllDay) {
        const range =
          input.endDay > input.startDay
            ? `${start} bis ${formatDictationDay(input.endDay, today)}`
            : start
        return clipLabel(`Termin ${title}, ${range}`)
      }
      return clipLabel(
        input.startTime
          ? `Termin ${title}, ${start}, ${input.startTime}`
          : `Termin ${title}, ${start}`,
      )
    }
    case 'ITEM':
      return clipLabel(`Besorgung ${title} (auf der Liste)`)
    case 'SHIPMENT':
      return clipLabel(`Sendung ${title}`)
  }
}
