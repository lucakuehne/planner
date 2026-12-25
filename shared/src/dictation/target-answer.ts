import type {
  DictationChangeDraft,
  DictationEntityKind,
  DictationTargetCandidate,
} from '../contracts/dictation.js'
import type { PlainDate } from '../time/timezone.js'
import { withTargets } from './change.js'
import { duplicateKey } from './duplicates.js'
import {
  EMPTY_MODEL_DATE,
  EMPTY_MODEL_TIME,
  type DictationModelEntry,
  type DictationTargetKindModel,
  type DictationUnsureField,
} from './model-entry.js'

/**
 * «Antwort sagen» im Durchgang Vervollständigen (Paket V2,
 * `docs/entwurf-orte-reihenfolge-nachfragen.md`, 10.3): Alles Gesagte betrifft
 * **einen** festen, bestehenden Eintrag. Aus der Antwort der KI wird höchstens
 * eine Änderungskarte für genau diesen Eintrag; alles andere fällt weg und
 * wird gezählt («Der Rest bitte über ‹Erfassen›»).
 *
 * Rein gerechnet, damit Server und Tests dieselbe Regel nutzen.
 */

const MODEL_KIND: Record<DictationEntityKind, Exclude<DictationTargetKindModel, 'NONE'>> = {
  TASK: 'TASK',
  EVENT: 'EVENT',
  ITEM: 'PURCHASE',
  SHIPMENT: 'SHIPMENT',
}

/** Die Art des festen Eintrags, wie die KI sie nennt (Besorgung = PURCHASE). */
export function answerModelKind(
  kind: DictationEntityKind,
): Exclude<DictationTargetKindModel, 'NONE'> {
  return MODEL_KIND[kind]
}

/** So lang darf der Titel des festen Eintrags in der Suchanfrage der Karte sein. */
const TARGET_TITLE_MAX = 200

/** Marken der KI, die beim festen Eintrag nichts bedeuten (er ist gewählt, die Operation steht fest). */
const IGNORED_UNSURE: ReadonlySet<DictationUnsureField> = new Set<DictationUnsureField>([
  'kind',
  'changeOp',
  'targetTitle',
  'targetDate',
  'targetTime',
])

export interface FocusedAnswer {
  /** Der Eintrag als Änderung des festen Eintrags (kind CHANGE, UPDATE), sonst `null`. */
  entry: DictationModelEntry | null
  /** Wie viele erkannte Einträge wegfielen. */
  discarded: number
}

/**
 * Wie gut ein von der KI genannter Titel zum festen Eintrag passt (gleiche
 * Schlüssel wie bei Duplikaten, `duplicateKey`): 4 gleich, 3 der eine steht
 * ganz im anderen (auch der im Kontext gekürzte Titel), 2 kein Titel genannt,
 * 1 ein Wort mit gleichem Anfang (ab 4 Zeichen: «Autowäsche» – «Auto
 * waschen»), 0 ein anderer Eintrag.
 */
export function titleCloseness(said: string, target: string): number {
  const a = duplicateKey(said)
  const b = duplicateKey(target)
  if (!a) return 2
  if (!b) return 0
  if (a === b) return 4
  if (` ${b} `.includes(` ${a} `) || ` ${a} `.includes(` ${b} `)) return 3
  const words = (key: string) => key.split(' ').filter((word) => word.length >= 4)
  const other = words(b)
  const shared = words(a).some((word) =>
    other.some((w) => {
      const n = Math.min(word.length, w.length)
      return word.slice(0, n) === w.slice(0, n)
    }),
  )
  return shared ? 1 : 0
}

/** Der Index mit der besten Nähe über 0; bei Gleichstand der erste. */
function closest(indices: readonly number[], score: (index: number) => number): number {
  let best = -1
  let bestScore = 0
  for (const index of indices) {
    const current = score(index)
    if (current > bestScore) {
      best = index
      bestScore = current
    }
  }
  return best
}

/**
 * Wählt aus den Einträgen der KI die Antwort zum festen Eintrag:
 *
 * 1. eine Änderung (CHANGE) mit «ändern» oder ohne Operation, deren Art passt
 *    oder offen ist — so soll die KI antworten. Unter mehreren gewinnt die,
 *    deren `targetTitle` dem festen Eintrag am nächsten kommt
 *    (`titleCloseness`). Eine Änderung, die klar einen anderen Eintrag nennt,
 *    wird nur genommen, wenn sie die einzige ist (die KI hat den Titel
 *    umschrieben). «Die Steuererklärung dauert 2 Stunden, das hier eine halbe
 *    Stunde» lenkt so die Steuer-Angabe nicht auf «Auto waschen».
 * 2. sonst ein neuer Eintrag derselben Art oder ohne Art (UNKNOWN): die KI hat
 *    die Antwort als Eintrag erfasst («eine halbe Stunde, bei der
 *    Waschstrasse» als Aufgabe). Genommen wird einer, dessen Titel passt, oder
 *    der einzige erkannte Eintrag überhaupt. Sein Titel benennt nichts um.
 *
 * Der gewählte Eintrag wird eine Änderung (UPDATE) genau dieses Eintrags.
 * «erledigt» und «löschen» gehören nicht in den Durchgang und fallen weg,
 * ebenso alles, was andere Einträge betrifft. Was dann noch falsch gewählt
 * ist, zeigt «vorher → nachher» vor «Übernehmen».
 */
export function focusOnTarget(
  entries: readonly DictationModelEntry[],
  target: { kind: DictationEntityKind; title: string },
): FocusedAnswer {
  const kind = MODEL_KIND[target.kind]
  const indices = (match: (entry: DictationModelEntry) => boolean) =>
    entries.flatMap((entry, index) => (match(entry) ? [index] : []))

  const changes = indices(
    (e) =>
      e.kind === 'CHANGE' &&
      (e.changeOp === 'UPDATE' || e.changeOp === 'NONE') &&
      (e.targetKind === kind || e.targetKind === 'NONE'),
  )
  let index = closest(changes, (i) => titleCloseness(entries[i]!.targetTitle, target.title))
  if (index < 0 && changes.length === 1) index = changes[0]!
  let wasChange = index >= 0
  if (index < 0) {
    const created = indices((e) => e.kind === kind || e.kind === 'UNKNOWN')
    // Ein neuer Eintrag ohne Titel sagt nichts darüber, welchen Eintrag er meint.
    index = closest(created, (i) =>
      entries[i]!.title.trim() ? titleCloseness(entries[i]!.title, target.title) : 0,
    )
    if (index < 0 && entries.length === 1 && created.length === 1) index = created[0]!
    wasChange = false
  }
  const picked = index >= 0 ? entries[index]! : null
  if (picked === null) return { entry: null, discarded: entries.length }

  const title = Array.from(target.title.replace(/\s+/g, ' ').trim())
    .slice(0, TARGET_TITLE_MAX)
    .join('')
  const entry: DictationModelEntry = {
    ...picked,
    kind: 'CHANGE',
    changeOp: 'UPDATE',
    targetKind: kind,
    targetTitle: title,
    targetPlace: '',
    targetDate: { ...EMPTY_MODEL_DATE },
    targetTime: { ...EMPTY_MODEL_TIME },
    // Ein neu erfasster Eintrag trägt seinen eigenen Titel; das ist kein neuer Name.
    title: wasChange ? picked.title : '',
    unsure: picked.unsure.filter((field) => !IGNORED_UNSURE.has(field)),
  }
  return { entry, discarded: entries.length - 1 }
}

/**
 * Die Karte auf den festen Eintrag setzen: einziger Kandidat, gewählt
 * (FOUND), danach neu geprüft (`withTargets`).
 */
export function withFixedTarget(
  draft: DictationChangeDraft,
  candidate: DictationTargetCandidate,
  ctx: { today?: PlainDate; shops?: ReadonlyArray<{ id: string; name: string }> } = {},
): DictationChangeDraft {
  return withTargets(
    { ...draft, targetKind: candidate.entityKind },
    { candidates: [candidate], targetState: 'FOUND', targetId: candidate.entityId },
    ctx,
  )
}
