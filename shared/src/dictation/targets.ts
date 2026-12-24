import {
  DICTATION_TARGET_MAX_CANDIDATES,
  type DictationChangeDraft,
  type DictationChangeOp,
  type DictationEntityKind,
  type DictationFlag,
  type DictationTargetCandidate,
  type DictationTargetQuery,
  type DictationTargetSnapshot,
  type DictationTargetState,
  type DictationTargetsRequest,
} from '../contracts/dictation.js'
import { addPlainDays } from '../procurement/plain-date.js'
import { resolveShopQuery } from '../procurement/shop-query.js'
import type { PlainDate } from '../time/timezone.js'
import { duplicateKey } from './duplicates.js'
import { addFlag } from './flags.js'
import { onlyAddsSteps } from './steps.js'

/**
 * Kandidatensuche für Änderungen (`docs/spec-diktat-aendern.md`, 8).
 *
 * «Server sucht, Claude beschreibt»: Die KI nennt nur Stichworte, Tag,
 * Uhrzeit und Laden. Der Server lädt offene Einträge im Mandanten (nur nach
 * Zustand und Zeitraum, E5) und rechnet hier, rein und ohne Datenbank, wie
 * gut jeder passt. «Ähnlich» statt «gleich» wie bei den Duplikaten, aber ohne
 * Wortstamm und ohne Synonyme.
 */

export const TARGET_MIN_SCORE = 0.5
export const TARGET_AUTO_SCORE = 0.8
export const TARGET_AUTO_MARGIN = 0.2
export const TARGET_EVENT_DAYS_AHEAD = 60
export const TARGET_EVENT_HINT_RADIUS = 7
export const TARGET_EVENT_PAST_LIMIT = 30
/** Ein Titel unter dieser Ähnlichkeit wird nie durch Hinweise gerettet. */
export const TARGET_TITLE_FLOOR = 0.45

/** Ein bestehender Eintrag, gegen den gesucht wird (vom Server geladen). */
export interface TargetCandidateInput {
  entityKind: DictationEntityKind
  /** UUID oder Instanzschlüssel. */
  entityId: string
  /** Fertige Kurzbezeichnung (wie bei den Duplikaten). */
  label: string
  snapshot: DictationTargetSnapshot
  /** Termine: jeder berührte Tag; Aufgaben: ab und bis; Besorgung: bis; Sendung: ihre Fristen. */
  days: PlainDate[]
  /** Termine: Beginn `HH:MM`. */
  startTime: string | null
  /** Namen der Läden (Besorgung) bzw. Händler und Abholort (Sendung). */
  shops: string[]
  /** Serie eines Termins: mehrere Vorkommen werden zusammengefasst. */
  seriesId: string | null
  /** Termine: Beginn als ISO-Zeitpunkt (Sortierung «nächster ab heute»). */
  startsAt: string | null
  createdAt: string
}

const FILLER = new Set(
  'der die das den dem des ein eine einen einem einer mit beim bei im in am an vom von zum zur fuer und mein meine meinen bitte noch'.split(
    ' ',
  ),
)

/** Wörter der Anfrage bzw. des Titels ohne Füllwörter; bleibt nichts, alle Wörter. */
export function targetTokens(text: string): string[] {
  return tokensOfKey(duplicateKey(text))
}

/** Wortanfang mit mindestens 4 Zeichen oder gleich. */
function wordMatches(a: string, b: string): boolean {
  if (a === b) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return short.length >= 4 && long.startsWith(short)
}

function trigrams(text: string): Map<string, number> {
  const padded = `  ${text} `
  const out = new Map<string, number>()
  for (let i = 0; i + 3 <= padded.length; i++) {
    const gram = padded.slice(i, i + 3)
    out.set(gram, (out.get(gram) ?? 0) + 1)
  }
  return out
}

/** Dice-Koeffizient der Zeichen-Trigramme. */
function dice(a: string, b: string): number {
  if (a === '' || b === '') return 0
  const ta = trigrams(a)
  const tb = trigrams(b)
  let shared = 0
  let total = 0
  for (const count of ta.values()) total += count
  for (const count of tb.values()) total += count
  for (const [gram, count] of ta) shared += Math.min(count, tb.get(gram) ?? 0)
  return total === 0 ? 0 : (2 * shared) / total
}

const round = (value: number) => Math.round(value * 1000) / 1000

/** Schlüssel ohne diakritische Zeichen: «Rüebli» = «Ruebli» = «ruebli». */
function plainKey(text: string): string {
  return duplicateKey(text.normalize('NFD').replace(/\p{M}/gu, ''))
}

function tokensOfKey(key: string): string[] {
  const words = key.split(' ').filter((word) => word !== '')
  const kept = words.filter((word) => !FILLER.has(word))
  return kept.length > 0 ? kept : words
}

function scoreKeys(qKey: string, tKey: string): number {
  if (qKey === '' || tKey === '') return 0
  if (qKey === tKey) return 1
  const qWords = tokensOfKey(qKey)
  const tWords = tokensOfKey(tKey)
  const hits = qWords.filter((q) => tWords.some((t) => wordMatches(q, t))).length
  if (hits === qWords.length) return 0.85
  const qJoined = qKey.replace(/ /g, '')
  const tJoined = tKey.replace(/ /g, '')
  const [short, long] = qJoined.length <= tJoined.length ? [qJoined, tJoined] : [tJoined, qJoined]
  if (short.length >= 5 && long.includes(short)) return 0.75
  const byTrigrams = dice(qJoined, tJoined) * 0.8
  const partial = hits > 0 ? 0.6 * (hits / qWords.length) + 0.2 : 0
  return Math.max(partial, byTrigrams)
}

/**
 * Titel-Ähnlichkeit 0 bis 1: gleicher Schlüssel 1.0; jedes Anfragewort trifft
 * ein Titelwort (Wortanfang ≥ 4 Zeichen oder gleich) 0.85; ohne Leerzeichen
 * enthalten (≥ 5 Zeichen) 0.75; Teiltreffer 0.6 × Anteil + 0.2; sonst
 * Trigramme × 0.8, unter 0.45 → 0. Gerechnet mit gefalteten Umlauten
 * («ü» = «ue») und ohne diakritische Zeichen («ü» = «u»); es gilt der
 * bessere Wert.
 */
export function titleScore(query: string, title: string): number {
  const best = Math.max(
    scoreKeys(duplicateKey(query), duplicateKey(title)),
    scoreKeys(plainKey(query), plainKey(title)),
  )
  return best < TARGET_TITLE_FLOOR ? 0 : round(best)
}

/**
 * Passt die Operation zum Zustand? DONE bei schon Erledigtem wird gar nicht
 * erst geladen; «liegt bereit» passt nur zu einer erwarteten Sendung.
 */
function opFactor(snapshot: DictationTargetSnapshot, ready: boolean): number {
  if (ready && !(snapshot.kind === 'SHIPMENT' && snapshot.shipmentType === 'EXPECTED')) return 0.5
  return 1
}

/** Punkte eines Kandidaten (`docs/spec-diktat-aendern.md`, 8.3); `0` = kein Kandidat. */
export function scoreCandidate(
  query: DictationTargetQuery,
  candidate: TargetCandidateInput,
  options: { ready?: boolean } = {},
): number {
  const base = titleScore(query.title, candidate.snapshot.title)
  if (base < TARGET_TITLE_FLOOR) return 0
  let score = base
  if (query.day !== null) {
    const wanted = query.dayFlexible ? [query.day, addPlainDays(query.day, -7)] : [query.day]
    if (candidate.days.length === 0) score -= 0.1
    else if (candidate.days.some((day) => wanted.includes(day))) score += 0.25
    else score -= 0.3
  }
  if (query.time !== null && candidate.entityKind === 'EVENT' && candidate.startTime !== null) {
    score += candidate.startTime === query.time ? 0.15 : -0.15
  }
  if (query.shop !== null && query.shop.trim() !== '') {
    const shops = candidate.shops.map((name, index) => ({ id: String(index), name }))
    const resolved = resolveShopQuery(query.shop, shops)
    if (resolved.kind === 'MATCH') score += 0.15
    else if (shops.length > 0) score -= 0.2
  }
  score *= opFactor(candidate.snapshot, options.ready ?? false)
  return round(Math.max(0, Math.min(2, score)))
}

export interface RankedTargets {
  candidates: DictationTargetCandidate[]
  targetState: DictationTargetState
  targetId: string | null
}

/** Nächster Beginn ab heute (Termine), sonst unendlich. */
function startRank(candidate: TargetCandidateInput, todayStart: string): number {
  if (candidate.startsAt === null) return Number.POSITIVE_INFINITY
  const at = Date.parse(candidate.startsAt)
  const from = Date.parse(todayStart)
  return at >= from ? at - from : Number.MAX_SAFE_INTEGER / 2 + (from - at)
}

/**
 * Auswahl (8.4): Art-Filter, Punkte, Serien zusammenfassen (das beste
 * Vorkommen, bei Gleichstand das nächste ab heute), sortieren, höchstens 5.
 * FOUND bei genau einem oder einem klaren Besten (≥ 0.8 und ≥ 0.2 vor dem
 * zweiten), sonst AMBIGUOUS; keiner → NONE.
 */
export function rankTargets(
  input: {
    query: DictationTargetQuery
    targetKind: DictationEntityKind | null
    op: DictationChangeOp | null
    ready?: boolean
    /** Beginn von heute (Zürich) als ISO, für «nächster ab heute». */
    todayStart: string
  },
  candidates: readonly TargetCandidateInput[],
): RankedTargets {
  if (input.query.title.trim() === '') {
    return { candidates: [], targetState: 'NONE', targetId: null }
  }
  const scored = candidates
    .filter((c) => input.targetKind === null || c.entityKind === input.targetKind)
    .map((c) => ({
      c,
      score: scoreCandidate(input.query, c, { ready: input.ready ?? false }),
    }))
    .filter(({ score }) => score >= TARGET_MIN_SCORE)

  const order = (
    a: { c: TargetCandidateInput; score: number },
    b: { c: TargetCandidateInput; score: number },
  ) =>
    b.score - a.score ||
    startRank(a.c, input.todayStart) - startRank(b.c, input.todayStart) ||
    Date.parse(b.c.createdAt) - Date.parse(a.c.createdAt)

  // Serien: nur das beste Vorkommen.
  const bestOfSeries = new Map<string, { c: TargetCandidateInput; score: number }>()
  const singles: Array<{ c: TargetCandidateInput; score: number }> = []
  for (const entry of scored) {
    const series = entry.c.entityKind === 'EVENT' ? entry.c.seriesId : null
    if (series === null) {
      singles.push(entry)
      continue
    }
    const known = bestOfSeries.get(series)
    if (!known || order(entry, known) < 0) bestOfSeries.set(series, entry)
  }
  const ranked = [...singles, ...bestOfSeries.values()]
    .sort(order)
    .slice(0, DICTATION_TARGET_MAX_CANDIDATES)

  const out: DictationTargetCandidate[] = ranked.map(({ c, score }) => ({
    entityKind: c.entityKind,
    entityId: c.entityId,
    label: c.seriesId ? clipLabel(`${c.label} (Serie, nur dieser Termin)`) : c.label,
    score,
    before: c.snapshot,
  }))
  if (out.length === 0) return { candidates: [], targetState: 'NONE', targetId: null }
  const [first, second] = out
  // Löschen und Erledigen wählen einen einzelnen Kandidaten nur, wenn er
  // auch allein überzeugt; ein schwacher Treffer verlangt die Wahl.
  const lone =
    out.length === 1 &&
    ((input.op !== 'DELETE' && input.op !== 'DONE') || first!.score >= TARGET_AUTO_SCORE)
  const clear =
    lone ||
    (first!.score >= TARGET_AUTO_SCORE && first!.score - (second?.score ?? 0) >= TARGET_AUTO_MARGIN)
  return clear
    ? { candidates: out, targetState: 'FOUND', targetId: first!.entityId }
    : { candidates: out, targetState: 'AMBIGUOUS', targetId: null }
}

function clipLabel(label: string): string {
  const points = Array.from(label)
  return points.length <= 300 ? label : `${points.slice(0, 299).join('')}…`
}

/** Die Neuprüfung einer Änderungskarte (`POST /targets`); `null` ohne Suche. */
export function targetQueryOf(
  entryId: string,
  draft: DictationChangeDraft,
): DictationTargetsRequest['entries'][number] | null {
  if (draft.query.title.trim() === '' && draft.targetId === null) return null
  return {
    entryId,
    op: draft.op,
    targetKind: draft.targetKind,
    query: draft.query,
    targetId: draft.targetId,
    ready: draft.changes.ready === true,
  }
}

/**
 * Zeigt eine spätere Änderungskarte auf denselben Eintrag wie eine frühere,
 * bekommt sie rot «Derselbe Eintrag wie in einer Karte weiter oben»; sonst
 * fällt die Marke weg. Karten, die nur Unteraufgaben anhängen, zählen nicht:
 * Sie vertragen sich mit jeder anderen Änderung derselben Aufgabe.
 */
export function markSameTarget<T extends { draft: { kind: string } }>(cards: readonly T[]): T[] {
  const seen = new Set<string>()
  return cards.map((card) => {
    const draft = card.draft as DictationChangeDraft
    if (draft.kind !== 'CHANGE') return card
    const without = draft.flags.filter((f) => f.code !== 'TARGET_SAME')
    const targetId = draft.op === 'UPDATE' && onlyAddsSteps(draft.changes) ? null : draft.targetId
    const same = targetId !== null && seen.has(targetId)
    if (targetId !== null) seen.add(targetId)
    let flags: DictationFlag[] = without
    if (same)
      flags = addFlag(without, 'target', { level: 'INVALID', code: 'TARGET_SAME', detail: null })
    if (flags.length === draft.flags.length && flags.every((f, i) => f === draft.flags[i])) {
      return card
    }
    return { ...card, draft: { ...draft, flags } }
  })
}
