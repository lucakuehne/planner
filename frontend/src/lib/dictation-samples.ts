import {
  DICTATION_SHIPMENT_KINDS,
  answeredFields,
  compactModelEntry,
  formatDictationDay,
  localDateOf,
  toAdoptedSampleDraft,
  toSampleDraft,
  type DictationDraft,
  type DictationParseResponse,
  type DictationSampleCard,
  type DictationSampleListItem,
  type DictationSampleRequest,
  type DictationSampleValue,
  type DictationSampleWireCard,
  type DictationShipmentKind,
} from '@planner/shared'
import type { DictationRecord, DictationSection } from './dictation-drafts'
import { stepOrderText } from './steps'

/**
 * Aufbewahrte Diktate, die reine Seite im Gerät
 * (`docs/entwurf-mehrteilige-aufgaben.md`, 9): festhalten, was die KI
 * vorschlug und was übernommen wurde, daraus am Ende des Durchgangs die
 * Meldung an den Server bauen, und gespeicherte Diktate anzeigen.
 */

// ── Festhalten ───────────────────────────────────────────────────────────────

/** Der Vorschlag der KI je Karte, noch nichts übernommen. */
export function traceOf(cards: DictationParseResponse['cards']): DictationSampleWireCard[] {
  return cards.flatMap((card) => {
    const proposed = toSampleDraft(card.draft)
    return proposed
      ? [
          {
            entryId: card.entryId,
            modelEntry: compactModelEntry(card.modelEntry),
            proposed,
            adopted: null,
            duplicate: false,
            separate: [],
            answered: [],
          },
        ]
      : []
  })
}

/** Übernommene Karten in den Abschnitten vermerken, mit dem Stand, der übernommen wurde. */
export function traceAdopted(
  record: DictationRecord,
  saved: ReadonlySet<string>,
  /** Die heutigen Orte: Ein inzwischen angelegter ist keine Handänderung. */
  shops: ReadonlyArray<{ id: string; name: string }> = [],
): DictationSection[] {
  const cards = new Map(record.cards.map((card) => [card.entryId, card]))
  // «Als eigene Aufgaben» übernommene Unteraufgaben zählen zu ihrer Karte.
  const separate = new Map<string, DictationSampleWireCard['separate']>()
  for (const card of record.cards) {
    const draft = card.splitFrom && saved.has(card.entryId) ? toSampleDraft(card.draft) : null
    if (!draft || !card.splitFrom) continue
    separate.set(card.splitFrom, [...(separate.get(card.splitFrom) ?? []), draft])
  }
  return record.sections.map((section) => {
    if (!section.trace?.some((c) => saved.has(c.entryId) || separate.has(c.entryId))) {
      return section
    }
    return {
      ...section,
      trace: section.trace.map((card) => {
        const done = saved.has(card.entryId) ? cards.get(card.entryId) : undefined
        const own = separate.get(card.entryId)
        return {
          ...card,
          ...(done
            ? {
                adopted: toAdoptedSampleDraft(done.draft, card.proposed),
                answered: answeredFields(done, shops),
              }
            : {}),
          ...(own ? { separate: [...(card.separate ?? []), ...own] } : {}),
        }
      }),
    }
  })
}

/**
 * Weggelassen, weil es das schon gibt: als Duplikat, als Ergänzung einer
 * bestehenden Aufgabe (Auffangnetz) oder weil alle Punkte schon dort stehen.
 * Die KI hat dann nichts Falsches gehört.
 */
function existsAlready(draft: DictationDraft): boolean {
  if (draft.kind === 'CHANGE') {
    return (
      draft.flags.some((flag) => flag.code === 'STEPS_EXIST') ||
      draft.hints.some((hint) => hint.code === 'TASK_EXISTS')
    )
  }
  return 'duplicate' in draft && draft.duplicate !== null
}

// ── Am Ende des Durchgangs ───────────────────────────────────────────────────

/**
 * Die Meldungen für alle aufgeteilten Texte, die in `from` noch in der
 * Prüfliste stehen und in `to` nicht mehr (`null` = Prüfliste zu).
 *
 * `flaggedOnly`: nur Texte mit «Schlecht erkannt – aufbewahren» (Schalter
 * aus, oder «Neu aufteilen»: dort ist der Durchgang noch nicht zu Ende).
 *
 * Ging die Antwort auf «Übernehmen» verloren (`pendingCommit`), weiss niemand,
 * ob die Karte angelegt wurde. Ein solcher Text wird nur ausdrücklich gemeldet
 * aufbewahrt: «verworfen» wäre vielleicht falsch.
 */
export function finishedSamples(
  from: DictationRecord,
  to: DictationRecord | null,
  options: { flaggedOnly: boolean },
): DictationSampleRequest[] {
  const open = new Set(
    (to?.sections ?? []).filter((s) => s.state === 'REVIEW').map((s) => s.sectionId),
  )
  const cards = new Map(from.cards.map((card) => [card.entryId, card]))
  const uncertain = new Set(from.pendingCommit)
  return from.sections.flatMap((section): DictationSampleRequest[] => {
    if (section.state !== 'REVIEW' || open.has(section.sectionId)) return []
    if (!section.trace?.length || !section.parseId || !section.dictatedAt) return []
    const flagged = section.flagged ?? null
    if (options.flaggedOnly && !flagged) return []
    const unanswered =
      section.trace.some((card) => !card.adopted && uncertain.has(card.entryId)) ||
      from.cards.some(
        (card) =>
          card.splitFrom && card.sectionId === section.sectionId && uncertain.has(card.entryId),
      )
    if (!flagged && unanswered) return []
    return [
      {
        dictationId: from.dictationId,
        parseId: section.parseId,
        text: section.text.trim(),
        dictatedAt: section.dictatedAt,
        answer: false,
        flagged: flagged !== null,
        note: flagged?.note?.trim() || null,
        cards: section.trace.map((trace) => {
          const draft = cards.get(trace.entryId)?.draft
          return { ...trace, duplicate: trace.adopted === null && !!draft && existsAlready(draft) }
        }),
      },
    ]
  })
}

// ── Anzeige ──────────────────────────────────────────────────────────────────

const FIELD_LABELS: Record<string, string> = {
  kind: 'Art',
  title: 'Titel',
  newTitle: 'Neuer Titel',
  target: 'Eintrag',
  op: 'Was',
  description: 'Beschreibung',
  note: 'Notiz',
  noteAppend: 'Notiz ergänzen',
  fromDate: 'Ab',
  dueDate: 'Bis',
  estimatedMinutes: 'Dauer (Minuten)',
  durationMinutes: 'Dauer (Minuten)',
  shiftMinutes: 'Verschieben (Minuten)',
  places: 'Orte',
  steps: 'Schritte',
  stepAfter: 'Reihenfolge',
  shops: 'Orte',
  removePlaces: 'Orte entfernen',
  allDay: 'Ganztägig',
  date: 'Datum',
  endDate: 'Enddatum',
  startTime: 'Beginn',
  endTime: 'Ende',
  location: 'Ort',
  busy: 'Belegt Zeit',
  quantity: 'Menge',
  neededBy: 'Benötigt bis',
  shipmentType: 'Sendungsart',
  merchant: 'Händler',
  pickupPlace: 'Abholort',
  expectedOn: 'Erwartet am',
  pickupUntil: 'Abholen bis',
  sendBy: 'Senden bis',
  tracking: 'Sendungsnummer',
  planTask: 'Gang einplanen',
  ready: 'Liegt bereit',
}

export const SAMPLE_KIND_LABELS: Record<string, string> = {
  TASK: 'Aufgabe',
  EVENT: 'Termin',
  ITEM: 'Besorgung',
  SHIPMENT: 'Sendung',
  UNTYPED: 'Art unklar',
  CHANGE: 'Änderung',
}
const OP_LABELS: Record<string, string> = {
  UPDATE: 'ändern',
  DONE: 'erledigt',
  DELETE: 'löschen',
}
const SHIPMENT_LABELS: Record<DictationShipmentKind, string> = {
  EXPECTED: 'wird erwartet',
  READY: 'liegt bereit',
  RETURN: 'zurückschicken',
  SEND: 'verschicken',
}
/** Nur Kennungen; angezeigt wird `target`. */
const HIDDEN_FIELDS = new Set(['targetId', 'targetKind'])

const RESULT_LABELS: Record<DictationSampleCard['result'], string> = {
  KEPT: 'unverändert übernommen',
  EDITED: 'bearbeitet übernommen',
  DISCARDED: 'nicht übernommen',
}

/** Überschrift einer Karte; eine beantwortete Rückfrage ist keine Bearbeitung. */
export function resultLabel(card: Pick<DictationSampleCard, 'result' | 'changes'>): string {
  return card.result === 'KEPT' && card.changes.some((change) => change.answered)
    ? 'übernommen, Rückfrage beantwortet'
    : RESULT_LABELS[card.result]
}

export function formatSampleValue(
  field: string,
  value: DictationSampleValue | undefined,
  today = localDateOf(new Date()),
): string {
  if (value === undefined || value === null || value === '') return '–'
  if (typeof value === 'boolean') return value ? 'ja' : 'nein'
  // Je Schritt ein Text (`sampleSideOf`); der erste hängt an nichts.
  if (field === 'stepAfter' && Array.isArray(value)) {
    const rest = value.slice(1)
    return rest.map((after) => (after === '' ? 'lose' : stepOrderText(Number(after)))).join(', ')
  }
  if (Array.isArray(value)) return value.length === 0 ? '–' : value.join(', ')
  if (typeof value === 'number') return String(value)
  if (field === 'kind') return SAMPLE_KIND_LABELS[value] ?? value
  if (field === 'op') return OP_LABELS[value] ?? value
  if (field === 'shipmentType') {
    return (DICTATION_SHIPMENT_KINDS as readonly string[]).includes(value)
      ? SHIPMENT_LABELS[value as DictationShipmentKind]
      : value
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDictationDay(value, today) : value
}

export interface SampleRow {
  field: string
  label: string
  proposed: string
  /** `null`: nicht übernommen. */
  adopted: string | null
  changed: boolean
  /** Aus einer Rückfrage der Karte, keine Korrektur. */
  answered: boolean
}

/** Eine Karte als Zeilen «Vorschlag / Übernommen»; leere Felder auf beiden Seiten fehlen. */
export function sampleRows(card: DictationSampleCard, today?: string): SampleRow[] {
  const changes = new Map(card.changes.map((change) => [change.field, change]))
  const { proposed, adopted } = card
  const fields = [
    ...new Set([...Object.keys(proposed.values), ...Object.keys(adopted?.values ?? {})]),
  ]
  const rows = [
    { field: 'kind', before: proposed.kind, after: adopted?.kind },
    ...fields
      .filter((field) => !HIDDEN_FIELDS.has(field))
      .map((field) => ({
        field,
        before: proposed.values[field],
        after: adopted?.values[field],
      })),
  ]
  return rows
    .map(({ field, before, after }) => ({
      field,
      label: FIELD_LABELS[field] ?? field,
      proposed: formatSampleValue(field, before, today),
      adopted: adopted ? formatSampleValue(field, after, today) : null,
      changed: changes.has(field),
      answered: changes.get(field)?.answered === true,
    }))
    .filter((row) => row.proposed !== '–' || (row.adopted !== null && row.adopted !== '–'))
}

/** Unteraufgaben, die als eigene Einträge übernommen wurden: «Keller aufräumen (Aufgabe)». */
export function separateEntries(card: Pick<DictationSampleCard, 'separate'>): string[] {
  return (card.separate ?? []).map((side) => {
    const kind = SAMPLE_KIND_LABELS[side.kind] ?? side.kind
    return `${String(side.values.title ?? '')} (${kind})`
  })
}

/** «2 bearbeitet, 1 verworfen» bzw. «3 unverändert». */
export function sampleSummary(
  item: Pick<DictationSampleListItem, 'kept' | 'edited' | 'discarded'>,
): string {
  const parts: string[] = []
  if (item.edited > 0) parts.push(`${item.edited} bearbeitet`)
  if (item.discarded > 0) parts.push(`${item.discarded} verworfen`)
  if (parts.length === 0) return `${item.kept} unverändert`
  return parts.join(', ')
}

// ── «Antwort sagen» (Vervollständigen) ───────────────────────────────────────

/** Eine Antwort zu einem festen Eintrag: übernommen oder ausdrücklich verworfen. */
export function answerSample(input: {
  dictationId: string
  text: string
  response: DictationParseResponse
  adopted: boolean
}): DictationSampleRequest | null {
  const cards = traceOf(input.response.cards)
  if (cards.length === 0) return null
  return {
    dictationId: input.dictationId,
    parseId: input.response.parseId,
    text: input.text,
    dictatedAt: input.response.dictatedAt,
    answer: true,
    flagged: false,
    note: null,
    // Der Vorschlag lässt sich hier nicht bearbeiten: übernommen heisst unverändert.
    cards: cards.map((card) => ({ ...card, adopted: input.adopted ? card.proposed : null })),
  }
}
