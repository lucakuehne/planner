import {
  EMPTY_MODEL_ENTRY,
  appendLine,
  clipFragment,
  cleanStepLines,
  draftFromModelEntry,
  moveLine,
  onlyAddsSteps,
  removeLine,
  stepFieldsOf,
  stepKey,
  stepLinesOf,
  supplementFromTask,
  supplementTargetOf,
  validateChangeDraft,
  validateDraft,
  type DictationDraft,
  type DictationTargetCandidate,
  type PlainDate,
  type StepLine,
} from '@planner/shared'
import type { DictationCard, DictationRecord, DictationStepSplit } from './dictation-drafts'
import { TAGS_ENABLED } from './features'

// ── Zeilen des Felds «Schritte» ──────────────────────────────────────────────

/**
 * Eine Zeile mit fester Kennung. Über die Stelle in der Liste träfe ein
 * zweites Ereignis (geleertes Feld, dann das X derselben Zeile) den nächsten Punkt.
 */
export interface StepRow extends StepLine {
  id: number
}

/** Die Zeilen an einen neuen Stand angleichen; gleiche Texte behalten ihre Kennung. */
export function syncRows(
  rows: readonly StepRow[],
  lines: readonly StepLine[],
  newId: () => number,
): StepRow[] {
  const free = [...rows]
  return lines.map(({ title, after }) => {
    const at = free.findIndex((row) => row.title === title)
    return { id: at < 0 ? newId() : free.splice(at, 1)[0]!.id, title, after }
  })
}

const withIds = (lines: readonly StepLine[], ids: readonly number[]): StepRow[] =>
  lines.map(({ title, after }, index) => ({ id: ids[index]!, title, after }))

/** Ohne diese Zeile, überbrückt (`removeLine`). */
export function removeRow(rows: readonly StepRow[], id: number): StepRow[] {
  const ids = rows.map((row) => row.id)
  return withIds(
    removeLine(rows, ids.indexOf(id)),
    ids.filter((other) => other !== id),
  )
}

/** Eins hoch oder runter; `droppedWaitsAfter` nennt die Schritte, deren Wartezeit entfiel. */
export function moveRow(
  rows: readonly StepRow[],
  id: number,
  direction: 'up' | 'down',
): { rows: StepRow[]; droppedWaitsAfter: string[] } {
  const ids = rows.map((row) => row.id)
  const from = ids.indexOf(id)
  const to = direction === 'up' ? from - 1 : from + 1
  if (from < 0 || to < 0 || to >= ids.length) return { rows: [...rows], droppedWaitsAfter: [] }
  const { lines, droppedWaitsAfter } = moveLine(rows, from, direction)
  ids.splice(to, 0, ...ids.splice(from, 1))
  return { rows: withIds(lines, ids), droppedWaitsAfter }
}

/** «Wartezeiten nach «A» und «B» entfallen.»; `null`, wenn keine entfiel. */
export function droppedWaitsText(titles: readonly string[]): string | null {
  if (titles.length === 0) return null
  const names = titles.map((title) => `«${title}»`)
  const list = [names.slice(0, -1).join(', '), names.at(-1)!].filter(Boolean).join(' und ')
  return names.length === 1
    ? `Wartezeit nach ${list} entfällt.`
    : `Wartezeiten nach ${list} entfallen.`
}

export function appendRow(rows: readonly StepRow[], id: number, title: string): StepRow[] {
  return withIds(appendLine(rows, title), [...rows.map((row) => row.id), id])
}

export function renameRow(rows: readonly StepRow[], id: number, title: string): StepRow[] {
  return rows.map((row) => (row.id === id ? { ...row, title } : row))
}

/** «nach vorherigem» (0), Wartezeit in Minuten oder lose (`null`). */
export function orderRow(rows: readonly StepRow[], id: number, after: number | null): StepRow[] {
  return rows.map((row) => (row.id === id ? { ...row, after } : row))
}

/** Heisst schon eine andere Zeile so? Angelegt würde der Punkt nur einmal. */
export function hasStep(rows: readonly StepRow[], title: string, exceptId?: number): boolean {
  return rows.some((row) => row.id !== exceptId && stepKey(row.title) === stepKey(title))
}

// ── «Als eigene Aufgaben» und zurück ─────────────────────────────────────────

/**
 * «Als eigene Aufgaben»: Hat die KI Unabhängiges zu Unteraufgaben
 * zusammengefasst, wird jeder Punkt einer Karte eine eigene Aufgabenkarte.
 * Rein, ohne Vue und ohne Netz.
 */

interface StepContext {
  today: PlainDate
  shops: ReadonlyArray<{ id: string; name: string }>
}

/** Die Unteraufgaben einer Karte (neue Aufgabe oder Änderung), sonst leer. */
export function stepsOf(draft: DictationDraft): string[] {
  if (draft.kind === 'TASK') return draft.steps
  if (draft.kind === 'CHANGE' && draft.op !== 'DONE' && draft.op !== 'DELETE') {
    return draft.changes.steps ?? []
  }
  return []
}

/** Dasselbe mit Reihenfolge; bei einer Änderung ist alles lose. */
function linesOf(draft: DictationDraft): StepLine[] {
  return stepLinesOf(draft.kind === 'TASK' ? draft : { steps: stepsOf(draft) })
}

export interface StepSplit extends DictationStepSplit {
  record: DictationRecord
}

/**
 * Die Punkte einer Karte als eigene, angehakte Aufgabenkarten direkt dahinter.
 * Die Karte selbst bleibt ohne Punkte; eine Änderung, die sonst nichts ändert,
 * fällt weg. `null`, wenn es nichts zu trennen gibt.
 */
export function splitSteps(
  record: DictationRecord,
  entryId: string,
  newId: () => string,
  ctx: StepContext,
): StepSplit | null {
  const original = record.cards.find((card) => card.entryId === entryId)
  const lines = original ? cleanStepLines(linesOf(original.draft)).lines : []
  if (!original || lines.length === 0) return null

  const fresh = lines.map(({ title }): DictationCard => {
    const modelEntry = {
      ...EMPTY_MODEL_ENTRY,
      kind: 'TASK' as const,
      title,
      fragment: clipFragment(title),
    }
    return {
      entryId: newId(),
      sectionId: original.sectionId,
      draft: draftFromModelEntry(modelEntry, {
        ...ctx,
        tags: [],
        candidates: [],
        acquiredItemNames: [],
      }),
      modelEntry,
      previousDrafts: {},
      checked: true,
      duplicateAck: null,
      lostCheck: false,
      lastError: null,
      splitFrom: original.splitFrom ?? original.entryId,
    }
  })
  const rest = withoutSteps(original, ctx)
  const cards = record.cards.flatMap((card) =>
    card.entryId === entryId ? [...(rest ? [rest] : []), ...fresh] : [card],
  )
  const split: DictationStepSplit = { original, added: fresh.map((card) => card.entryId) }
  const present = new Set(cards.map((card) => card.entryId))
  const older = (record.splits ?? []).filter((s) => s.added.some((id) => present.has(id)))
  return { record: { ...record, cards, splits: [...older, split] }, ...split }
}

function withoutSteps(card: DictationCard, ctx: StepContext): DictationCard | null {
  if (card.draft.kind === 'CHANGE' && onlyAddsSteps(card.draft.changes)) return null
  return withSteps(card, [], [], ctx)
}

/** Hinweise, die nur von den Schritten handeln. */
const STEP_HINTS: ReadonlySet<string> = new Set(['STEPS_REPEATED', 'WAITS_DROPPED'])

/**
 * Die Karte mit diesen Punkten; Marken und Hinweise dazu kommen aus `marks`
 * (die alten fallen weg). Unverändert, wenn die Karte keine Punkte tragen kann.
 */
function withSteps(
  card: DictationCard,
  lines: readonly StepLine[],
  marks: ReadonlyArray<DictationDraft>,
  ctx: StepContext,
): DictationCard {
  const { draft } = card
  if (draft.kind !== 'TASK' && draft.kind !== 'CHANGE') return card
  const from = marks.flatMap((mark) => (mark.kind === 'CHANGE_NOTICE' ? [] : [mark]))
  const about = {
    flags: [
      ...draft.flags.filter((flag) => flag.field !== 'steps'),
      ...from.flatMap((mark) => mark.flags.filter((flag) => flag.field === 'steps')),
    ],
    hints: [
      ...draft.hints.filter((hint) => !STEP_HINTS.has(hint.code)),
      ...from.flatMap((mark) => mark.hints.filter((hint) => STEP_HINTS.has(hint.code))),
    ],
  }
  const fields = stepFieldsOf(lines)
  const { steps } = fields
  const next =
    draft.kind === 'TASK'
      ? validateDraft(
          {
            ...draft,
            ...about,
            ...fields,
            // Eigene Schritte schalten die Vorlage aus, wie beim Bearbeiten.
            template: draft.template && {
              ...draft.template,
              use: draft.template.use && steps.length === 0,
            },
          },
          ctx.shops,
        )
      : validateChangeDraft(
          {
            ...draft,
            ...about,
            changes: { ...draft.changes, steps: steps.length > 0 ? steps : null },
          },
          ctx,
        )
  return { ...card, draft: next, lastError: null }
}

function canHoldSteps(draft: DictationDraft): boolean {
  return draft.kind === 'TASK' || (draft.kind === 'CHANGE' && draft.op === 'UPDATE')
}

/**
 * Lässt sich dieses Trennen noch zurücknehmen? Nein, wenn es schon zurückgenommen
 * ist (auch als Teil eines früheren), inzwischen etwas
 * davon gesendet ist (sonst entstünde dasselbe doppelt), der Text weg ist, keine
 * der Karten mehr da ist oder die Hauptkarte eine Art ohne Unteraufgaben bekam.
 */
export function canUndoSplit(
  record: DictationRecord,
  { added, original }: DictationStepSplit,
): boolean {
  // Mit einem früheren Trennen zusammengefasst: Die Punkte stehen schon wieder dort.
  const open = record.splits?.some(
    (split) => split.original.entryId === original.entryId && split.added.join() === added.join(),
  )
  if (!open) return false
  const own = [...added, original.entryId]
  if (own.some((id) => id in record.committed || record.pendingCommit.includes(id))) return false
  if (!record.sections.some((section) => section.sectionId === original.sectionId)) return false
  if (!record.cards.some((card) => added.includes(card.entryId))) return false
  const main = record.cards.find((card) => card.entryId === original.entryId)
  return !main || canHoldSteps(main.draft)
}

/**
 * Das Trennen zurücknehmen: Die noch vorhandenen eigenen Karten werden wieder
 * Punkte, mit ihrem heutigen Titel und an ihrer alten Stelle in der Reihenfolge;
 * weggelassene werden überbrückt. Die Hauptkarte behält, was seither an ihr
 * geändert wurde; fiel sie beim Trennen weg, kommt sie wieder. `null`, wenn es
 * nicht mehr geht (`canUndoSplit`).
 */
export function undoSplit(
  record: DictationRecord,
  split: DictationStepSplit,
  ctx: StepContext,
): DictationRecord | null {
  if (!canUndoSplit(record, split)) return null
  const { added, original } = split
  const own = [...added, original.entryId]
  const main = record.cards.find((card) => card.entryId === original.entryId)

  const { lines } = cleanStepLines([
    ...joinedLines(record, split),
    // Später an der Hauptkarte Ergänztes: hinten, ohne Bezug zu den alten.
    ...(main ? linesOf(main.draft) : []),
  ])
  const joined = withSteps(main ?? original, lines, [original.draft], ctx)
  const drop = new Set(own)
  const at = record.cards.findIndex((card) => drop.has(card.entryId))
  const before = record.cards.slice(0, at)
  const after = record.cards.slice(at).filter((card) => !drop.has(card.entryId))
  // Auch ein späteres Trennen einer dieser Karten ist damit erledigt.
  const splits = (record.splits ?? []).filter(
    (split) => split.original.entryId !== original.entryId && !drop.has(split.original.entryId),
  )
  return { ...record, cards: [...before, joined, ...after], splits }
}

/** Die alten Zeilen mit den heutigen Titeln; `added[i]` ist aus Zeile i entstanden. */
function joinedLines(record: DictationRecord, { added, original }: DictationStepSplit): StepLine[] {
  let lines = cleanStepLines(linesOf(original.draft)).lines
  const parts = added.map((id) => record.cards.find((card) => card.entryId === id))
  for (let index = parts.length - 1; index >= 0; index--) {
    if (!parts[index]) lines = removeLine(lines, index)
  }
  let afterOwnSteps = false
  return parts
    .filter((card) => card !== undefined)
    .flatMap(({ draft }, index) => {
      const own = linesOf(draft)
      // Dazwischen stehen Schritte der vorigen Karte: Der alte Vorgänger ist nicht mehr der direkte.
      const after = afterOwnSteps ? null : (lines[index]?.after ?? null)
      afterOwnSteps = own.length > 0
      return [{ title: draft.title, after }, ...own]
    })
}

/** Trägt eine der getrennten Karten mehr als einen Titel? Das ginge beim Zusammenfassen verloren. */
export function losesDetails(record: DictationRecord, split: DictationStepSplit): boolean {
  return record.cards.some(({ entryId, draft }) => {
    if (!split.added.includes(entryId)) return false
    if (draft.kind !== 'TASK') return true
    return (
      [draft.description, draft.fromDate, draft.dueDate, draft.estimatedMinutes].some(Boolean) ||
      draft.places.length + draft.tagIds.length > 0
    )
  })
}

/**
 * Das Trennen, das sich an dieser Karte zurücknehmen lässt: nur an der ersten
 * der getrennten Karten, damit der Knopf nicht an jeder steht.
 */
export function splitToUndo(record: DictationRecord, entryId: string): DictationStepSplit | null {
  const split = record.splits?.findLast((candidate) => candidate.added.includes(entryId))
  if (!split) return null
  const first = record.cards.find((card) => split.added.includes(card.entryId))
  return first?.entryId === entryId && canUndoSplit(record, split) ? split : null
}

// ── «Zu ‹…› hinzufügen» ──────────────────────────────────────────────────────

/**
 * Die bestehende Aufgabe, zu der sich Punkte und Orte dieser Karte hinzufügen
 * lassen. `null` auch dann, wenn die Karte aus genau dieser Änderung kommt: Dort
 * steht schon «Zurück zur Änderung».
 */
export function addableTarget(card: DictationCard): string | null {
  if (card.draft.kind !== 'TASK') return null
  const targetId = supplementTargetOf(card.draft)
  const change = card.previousDrafts.CHANGE
  const cameFrom =
    change?.kind === 'CHANGE' && change.candidates.some((c) => c.entityId === targetId)
  return cameFrom ? null : targetId
}

/**
 * Warum sich das Hinzufügen nicht lohnt (die Karte wäre nur rot); `null`, wenn
 * es etwas zu ergänzen oder zu wählen gibt.
 */
export function addRefusal(draft: DictationDraft): string | null {
  if (draft.kind !== 'CHANGE') return null
  const codes = draft.flags.map((flag) => flag.code)
  if (codes.includes('CHANGE_EMPTY') || codes.includes('STEPS_EXIST')) {
    return `«${draft.title}» hat das alles schon.`
  }
  // Mit Punkten dabei lässt sich der Ort auf der Karte weglassen.
  if (codes.includes('PLACES_ERRAND') && draft.changes.steps === null) {
    return `«${draft.title}» ist ein Einkaufsgang und hat genau einen Ort.`
  }
  return null
}

/** Die Karte als angehakte Änderung dieser Aufgabe; die neue Aufgabe bleibt für den Rückweg gemerkt. */
export function addToTask(
  card: DictationCard,
  targetId: string,
  candidates: readonly DictationTargetCandidate[],
  ctx: StepContext,
): DictationCard | null {
  if (card.draft.kind !== 'TASK') return null
  const draft = supplementFromTask(card.draft, targetId, candidates, {
    ...ctx,
    tagsVisible: TAGS_ENABLED,
  })
  if (!draft) return null
  const { CHANGE: _older, ...previousDrafts } = card.previousDrafts
  void _older
  return {
    ...card,
    draft,
    previousDrafts: { ...previousDrafts, TASK: card.draft },
    checked: true,
    lostCheck: false,
    lastError: null,
  }
}
