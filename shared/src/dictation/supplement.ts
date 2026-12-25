import {
  EMPTY_CHANGE_VALUES,
  applyChange,
  changeDraftFromModel,
  validateChangeDraft,
  withTargets,
} from './change.js'
import type {
  DictationChangeDraft,
  DictationChangeValues,
  DictationHint,
  DictationTargetCandidate,
  DictationTaskDraft,
} from '../contracts/dictation.js'
import { startOfLocalDay, type PlainDate } from '../time/timezone.js'
import type { DictationDraftContext } from './draft-from-model.js'
import { duplicateKey } from './duplicates.js'
import { clipText } from './flags.js'
import { formatDictationDay } from './format.js'
import type { DictationModelEntry, DictationUnsureField } from './model-entry.js'
import { carryOrder, cleanSteps, orderWord, saysSomething, stepLinesOf } from './steps.js'
import { rankTargets } from './targets.js'

/**
 * Auffangnetz für «Bei Ferien vorbereiten noch Reiseapotheke und Ladekabel
 * dazu»: Die KI sieht die bestehenden Aufgaben nicht und antwortet manchmal mit
 * einer **neuen** Aufgabe «Ferien vorbereiten». Gibt es genau diese Aufgabe
 * schon offen, ist eine Ergänzung gemeint, kein zweiter Eintrag.
 *
 * Umgewandelt wird nur beim Aufteilen (dort kennt der Server die bestehenden
 * Aufgaben), nie bei der Neuprüfung oder einem Wechsel der Art. So bleibt
 * «Stattdessen neu anlegen» auch nach einem Neuladen neu.
 */

const TASK_EXISTS: DictationHint = { code: 'TASK_EXISTS', detail: null }

/** Mehr darf der Eintrag nicht sagen: Anderes ginge verloren oder änderte die Aufgabe überraschend. */
const SUPPLEMENT_FIELDS: ReadonlySet<string> = new Set<keyof DictationModelEntry>([
  'kind',
  'title',
  'fragment',
  'unsure',
  'recognitionFixes',
  'steps',
  'places',
])
const SUPPLEMENT_UNSURE: ReadonlySet<DictationUnsureField> = new Set<DictationUnsureField>([
  'kind',
  'title',
  'steps',
  'places',
])

/**
 * Eine neue Aufgabe, die ausser Titel, Punkten und Orten nichts sagt, als
 * Änderung der gleichnamigen Aufgabe gelesen; sonst `null`. Ob es diese Aufgabe
 * gibt, prüft `supplementExisting`.
 */
export function asSupplement(entry: DictationModelEntry): DictationModelEntry | null {
  const adds =
    cleanSteps(entry.steps).steps.length > 0 || entry.places.some((name) => name.trim() !== '')
  const pure =
    entry.kind === 'TASK' &&
    adds &&
    duplicateKey(entry.title) !== '' &&
    entry.unsure.every((field) => SUPPLEMENT_UNSURE.has(field)) &&
    Object.entries(entry).every(
      ([key, value]) => SUPPLEMENT_FIELDS.has(key) || !saysSomething(value),
    )
  if (!pure) return null
  return {
    ...entry,
    kind: 'CHANGE',
    changeOp: 'UPDATE',
    targetKind: 'TASK',
    targetTitle: entry.title,
    title: '',
    // Die Art ist geklärt, sobald es die Aufgabe gibt; der Titel meint jetzt das Ziel.
    unsure: entry.unsure
      .filter((field) => field !== 'kind')
      .map((field) => (field === 'title' ? 'targetTitle' : field)),
  }
}

/**
 * Die Änderungskarte zu einer «neuen» Aufgabe, die es offen schon gibt; `null`,
 * wenn es bei der neuen Aufgabe bleibt. Der Titel muss gleich sein (wie bei
 * Duplikaten), ähnlich genügt nicht. Mehrere gleichnamige: die gewohnte Auswahl.
 *
 * Nicht von selbst umgewandelt wird, was nichts ergänzt (alle Orte schon dort),
 * ein Ort zu einem Gang, der keine möglichen Orte haben kann, und Punkte zu
 * einer Unteraufgabe: Sie landeten bei deren Elternaufgabe.
 */
export function supplementExisting(
  entry: DictationModelEntry,
  ctx: Pick<DictationDraftContext, 'today' | 'shops' | 'targets' | 'todayStart'>,
  fragment: string,
): DictationChangeDraft | null {
  if (ctx.targets === undefined) return null
  const change = asSupplement(entry)
  if (change === null) return null
  const key = duplicateKey(entry.title)
  const same = ctx.targets.filter(
    (target) => target.snapshot.kind === 'TASK' && duplicateKey(target.snapshot.title) === key,
  )
  if (same.length === 0) return null

  const draft = changeDraftFromModel(change, ctx, fragment)
  const fits = same.some(({ snapshot }) => {
    if (draft.changes.steps !== null) return snapshot.kind === 'TASK' && !snapshot.parent
    const { touched, flags } = applyChange(snapshot, 'UPDATE', draft.changes, ctx)
    if (flags.some((flag) => flag.code === 'PLACES_ERRAND')) return false
    return touched.includes('places') || flags.some((flag) => flag.code === 'SHOP_AMBIGUOUS')
  })
  if (!fits) return null

  const ranked = rankTargets(
    {
      query: draft.query,
      targetKind: 'TASK',
      op: 'UPDATE',
      todayStart: ctx.todayStart ?? startOfLocalDay(ctx.today).toISOString(),
    },
    same,
  )
  return withTargets({ ...draft, hints: [TASK_EXISTS, ...draft.hints] }, ranked, ctx)
}

interface LeftOutContext {
  today: PlainDate
  /** Tags sind in der Oberfläche sichtbar, ihr Wegfall also zu nennen. */
  tagsVisible?: boolean
}

function deadlineText({ fromDate, dueDate }: DictationTaskDraft, today: PlainDate): string | null {
  const day = (date: PlainDate) => formatDictationDay(date, today)
  if (fromDate !== null && fromDate === dueDate) return `Frist am ${day(fromDate)}`
  if (fromDate !== null && dueDate !== null) return `Frist ${day(fromDate)} bis ${day(dueDate)}`
  if (dueDate !== null) return `Frist bis ${day(dueDate)}`
  return fromDate !== null ? `Frist ab ${day(fromDate)}` : null
}

/** Reihenfolge und Wartezeiten der mitgenommenen Schritte: Sie hängen sich lose an. */
function leftOutOrder(task: DictationTaskDraft, changes: DictationChangeValues): string | null {
  return orderWord(carryOrder(stepLinesOf(task), changes.steps ?? []))
}

/**
 * Was auf der Aufgabenkarte steht und die Änderung nicht mitnimmt, mit Werten:
 * Man muss sie sich nicht merken. Was die Änderung inzwischen selbst setzt, fehlt.
 */
function leftOutHint(
  task: DictationTaskDraft,
  changes: DictationChangeValues,
  ctx: LeftOutContext,
): DictationHint | null {
  const recurrence = task.hints.find((hint) => hint.code === 'RECURRENCE')
  const parts = [
    changes.fromDate === null && changes.dueDate === null ? deadlineText(task, ctx.today) : null,
    task.estimatedMinutes !== null && changes.durationMinutes === null
      ? `Dauer ${task.estimatedMinutes} Min.`
      : null,
    task.description !== null && changes.noteAppend === null ? 'Beschreibung' : null,
    ctx.tagsVisible === true && task.tagIds.length > 0 ? 'Tags' : null,
    leftOutOrder(task, changes),
    recurrence ? `Wiederholung ${recurrence.detail ?? ''}`.trim() : null,
  ].filter((part) => part !== null)
  if (parts.length === 0) return null
  return { code: 'LEFT_OUT', detail: clipText(parts.join(', '), 100).text }
}

/**
 * «Kommt nicht mit …» nach einer Bearbeitung oder dem Rückweg neu rechnen;
 * `task` ist die gemerkte Aufgabe dahinter. Nannte schon die KI eine Änderung,
 * kommt kein neuer Hinweis dazu: Das Datum der Aufgabe beschreibt dann oft das Ziel.
 */
export function withLeftOut(
  draft: DictationChangeDraft,
  task: DictationTaskDraft,
  entry: DictationModelEntry,
  ctx: LeftOutContext,
): DictationChangeDraft {
  const shown = draft.hints.find((hint) => hint.code === 'LEFT_OUT')
  if (!shown && entry.kind === 'CHANGE') return draft
  // Nannte die KI zu ihrer Änderung nur eine Reihenfolge, geht es auch weiterhin nur um diese.
  const order = leftOutOrder(task, draft.changes)
  const hint: DictationHint | null =
    entry.kind === 'CHANGE' && shown?.detail?.startsWith('Reihenfolge')
      ? order === null
        ? null
        : { code: 'LEFT_OUT', detail: order }
      : leftOutHint(task, draft.changes, ctx)
  const rest = draft.hints.filter(({ code }) => code !== 'LEFT_OUT')
  const at = rest.findIndex(({ code }) => code === 'TASK_EXISTS') + 1
  return { ...draft, hints: hint ? [...rest.slice(0, at), hint, ...rest.slice(at)] : rest }
}

/** Lässt sich diese Karte zur gleichnamigen bestehenden Aufgabe hinzufügen? Dann deren Kennung. */
export function supplementTargetOf(draft: DictationTaskDraft): string | null {
  const { duplicate } = draft
  if (duplicate?.source !== 'EXISTING' || duplicate.entityKind !== 'TASK') return null
  return draft.steps.length + draft.places.length > 0 ? duplicate.entityId : null
}

/**
 * «Zu ‹…› hinzufügen»: Punkte und Orte der Karte als Änderung der bestehenden
 * Aufgabe `targetId`. Was sonst auf der Karte steht, kommt nicht mit; ein
 * Hinweis nennt es. Gibt es weitere gleichnamige unter `candidates`, bleibt die
 * Wahl offen. `null`, wenn die Aufgabe nicht unter den Kandidaten ist.
 */
export function supplementFromTask(
  draft: DictationTaskDraft,
  targetId: string,
  candidates: readonly DictationTargetCandidate[],
  ctx: LeftOutContext & { shops: ReadonlyArray<{ id: string; name: string }> },
): DictationChangeDraft | null {
  const target = candidates.find((candidate) => candidate.entityId === targetId)
  if (target === undefined) return null
  const key = duplicateKey(target.before.title)
  const same = candidates.filter(
    ({ entityKind, before }) => entityKind === 'TASK' && duplicateKey(before.title) === key,
  )

  const changes: DictationChangeValues = {
    ...EMPTY_CHANGE_VALUES,
    steps: draft.steps.length > 0 ? draft.steps : null,
    shops: draft.places.length > 0 ? draft.places : null,
  }
  const leftOut = leftOutHint(draft, changes, ctx)
  const title = clipText(target.before.title, 200).text
  return validateChangeDraft(
    {
      kind: 'CHANGE',
      title,
      fragment: draft.fragment,
      flags: draft.flags.flatMap((flag) =>
        flag.level !== 'UNSURE'
          ? []
          : flag.field === 'steps'
            ? [flag]
            : flag.field === 'places'
              ? [{ ...flag, field: 'shops' as const }]
              : [],
      ),
      hints: [
        TASK_EXISTS,
        ...(leftOut ? [leftOut] : []),
        ...draft.hints.filter((hint) => hint.code === 'STEPS_REPEATED'),
      ],
      duplicate: null,
      op: 'UPDATE',
      targetKind: 'TASK',
      query: { title, day: null, dayFlexible: false, time: null, shop: null },
      candidates: same,
      targetState: same.length === 1 ? 'FOUND' : 'AMBIGUOUS',
      targetId: same.length === 1 ? targetId : null,
      changes,
    },
    ctx,
  )
}
