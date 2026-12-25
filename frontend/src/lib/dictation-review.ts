import {
  DICTATION_ENTITY_KINDS,
  DICTATION_HINT_TEXTS,
  ENTITY_KIND_LABELS,
  ackOf,
  addLocalDays,
  changeOpLabel,
  applyChange,
  applyTemplateCheck,
  dictationAsks,
  draftDays,
  errandSteps,
  formatDictationDay,
  initialChecked,
  isRedChange,
  localDateOf,
  markSameTarget,
  recheckChange,
  recheckDraft,
  reconcileReview,
  selectedCandidate,
  startOfLocalDay,
  targetQueryOf,
  type AskContext,
  type DictationAsk,
  type DictationChangeDraft,
  type DictationCommitDraft,
  type DictationCommitRequest,
  type DictationCommitResultDto,
  type DictationCommittableDraft,
  type DictationDraft,
  type DictationDuplicatesRequest,
  type DictationDuplicatesResponse,
  type DictationEntityKind,
  type DictationErrand,
  type DictationHint,
  type DictationParseResponse,
  type DictationRecheckContext,
  type DictationStatusDto,
  type DictationTargetCandidate,
  type DictationTargetsRequest,
  type DictationTargetsResponse,
  type DictationUndoResultDto,
  type PlainDate,
  type ShopKind,
} from '@planner/shared'
import { ApiError } from '@/api/client'
import type {
  DictationCard,
  DictationCommitted,
  DictationRecord,
  DictationSection,
} from './dictation-drafts'
import { traceAdopted, traceOf } from './dictation-samples'

/**
 * Die reine Logik der Prüfliste (`docs/spec-diktat.md`, 5.3): was angehakt
 * ist, was gesendet wird, was nach dem Übernehmen bleibt, welche Meldung
 * erscheint. Ohne Vue, ohne Netz, ohne Uhr (`now` kommt von aussen).
 */

/** Ein Abschnitt, der älter ist, bekommt eine Überschrift mit seinem Tag. */
const SECTION_HEADING_AFTER_MS = 24 * 60 * 60 * 1000

/** Ab diesem Anteil des Tageslimits zeigt das Textfeld den Stand. */
const USAGE_SHARE = 0.75

/** Die Arten im Klartext, in der Reihenfolge der Auswahl. */
export const DICTATION_KIND_LABELS: Record<DictationEntityKind, string> = ENTITY_KIND_LABELS

/** Clientseitiger Code: die KI fand nichts zum Erfassen. */
export const DICTATION_EMPTY = 'EMPTY'

/**
 * Clientseitiger Code (Stufe 2): Ein wartendes Diktat ist älter als 7 Tage
 * und wurde nicht automatisch aufgeteilt (`docs/spec-diktat-geraete-stufe2.md`, B.7).
 */
export const DICTATION_QUEUE_EXPIRED = 'DICTATION_QUEUE_EXPIRED'

export function isCommittableKind(kind: DictationDraft['kind']): kind is DictationEntityKind {
  return (DICTATION_ENTITY_KINDS as readonly string[]).includes(kind)
}

function isCommittableDraft(draft: DictationDraft): draft is DictationCommittableDraft {
  return isCommittableKind(draft.kind)
}

/** Geht an `commit`: neue Einträge und Änderungen (`docs/spec-diktat-aendern.md`). */
export function isSendableKind(kind: DictationDraft['kind']): boolean {
  return isCommittableKind(kind) || kind === 'CHANGE'
}

function isSendableDraft(draft: DictationDraft): draft is DictationCommitDraft {
  return isSendableKind(draft.kind)
}

/** Eine Änderungskarte ohne Kandidaten lässt sich nicht anhaken (wie die frühere Hinweiskarte). */
function uncheckable(draft: DictationDraft): boolean {
  return (
    draft.kind === 'CHANGE_NOTICE' || (draft.kind === 'CHANGE' && draft.candidates.length === 0)
  )
}

/** Die Karten eines Abschnitts aus der Antwort von `parse`. */
export function cardsFromParse(
  section: DictationSection,
  response: DictationParseResponse,
): DictationCard[] {
  return response.cards.map((parsed) => ({
    entryId: parsed.entryId,
    sectionId: section.sectionId,
    draft: parsed.draft,
    modelEntry: parsed.modelEntry,
    previousDrafts: {},
    checked: initialChecked(parsed.draft),
    duplicateAck: null,
    lostCheck: false,
    lastError: null,
  }))
}

/** Karten in der Reihenfolge ihrer Abschnitte, innerhalb eines Abschnitts unverändert. */
export function orderBySection<T extends { sectionId: string }>(
  sections: readonly DictationSection[],
  cards: readonly T[],
): T[] {
  const position = new Map(sections.map((section, index) => [section.sectionId, index]))
  return cards
    .map((card, index) => ({ card, index }))
    .sort(
      (a, b) =>
        (position.get(a.card.sectionId) ?? sections.length) -
          (position.get(b.card.sectionId) ?? sections.length) || a.index - b.index,
    )
    .map(({ card }) => card)
}

/**
 * Die Antwort von `parse` in den Datensatz übernehmen. Die neuen Karten
 * kommen an die Stelle ihres Abschnitts; dann gleicht `reconcileReview` die
 * Wiederholungen über **alle** Abschnitte ab («zweimal genannt» gilt auch
 * für ein angehängtes Diktat). Eine neue Karte, die dabei ihren Haken
 * verliert, hatte nie einen bestätigten Haken: kein `lostCheck`.
 *
 * Ohne Karten («nichts zum Erfassen») bleibt der Text zum Bearbeiten.
 * Antworten auf einen inzwischen verworfenen oder neu aufgeteilten Abschnitt
 * (andere `parseId`) ändern nichts.
 */
export function applyParseResponse(
  record: DictationRecord,
  sectionId: string,
  response: DictationParseResponse,
): DictationRecord {
  const section = record.sections.find((candidate) => candidate.sectionId === sectionId)
  if (!section || section.state !== 'PARSING' || section.parseId !== response.parseId) {
    return record
  }
  if (response.cards.length === 0) {
    return returnToField(record, {
      ...section,
      state: 'DRAFT',
      parseId: null,
      parseIdSent: false,
      lastError: {
        code: DICTATION_EMPTY,
        message: dictationErrorMessage(DICTATION_EMPTY, 0),
      },
    })
  }
  const sections = record.sections.map((candidate) =>
    candidate.sectionId === sectionId
      ? {
          ...candidate,
          state: 'REVIEW' as const,
          dictatedAt: response.dictatedAt,
          lastError: null,
          trace: traceOf(response.cards),
        }
      : candidate,
  )
  const fresh = cardsFromParse(section, response)
  const freshIds = new Set(fresh.map((card) => card.entryId))
  const ordered = orderBySection(sections, [
    ...record.cards.filter((card) => card.sectionId !== sectionId),
    ...fresh,
  ])
  const cards = markSameTarget(reconcileReview(ordered, committedMap(record))).map((card) =>
    freshIds.has(card.entryId) && card.lostCheck ? { ...card, lostCheck: false } : card,
  )
  return { ...record, sections, cards }
}

/**
 * Haken umschalten. Wer eine Karte mit Duplikat-Marke anhakt, bestätigt
 * genau diese Marke (`duplicateAck`). Jedes Umschalten setzt `lostCheck`
 * zurück. Hinweiskarten haben keinen Haken.
 */
export function toggleCard(card: DictationCard): DictationCard {
  if (uncheckable(card.draft)) return card
  const checked = !card.checked
  return {
    ...card,
    checked,
    lostCheck: false,
    duplicateAck: checked ? ackOf(card.draft) : card.duplicateAck,
  }
}

/**
 * Abschnitte ohne Karten, die schon aufgeteilt waren, braucht niemand mehr
 * (alles übernommen oder ausgeblendet). Abschnitte mit Text, der noch
 * aufgeteilt werden soll, bleiben.
 */
export function pruneSections(record: DictationRecord): DictationRecord {
  const used = new Set(record.cards.map((card) => card.sectionId))
  const sections = record.sections.filter(
    (section) => section.state !== 'REVIEW' || used.has(section.sectionId),
  )
  return sections.length === record.sections.length ? record : { ...record, sections }
}

/** Angehakte Karten (Änderungen zählen mit), ohne alte Hinweiskarten. */
export function checkedCount(cards: readonly DictationCard[]): number {
  return cards.filter((card) => card.checked && !uncheckable(card.draft)).length
}

/**
 * Rot: eine ungültige oder vergangene Angabe; bei Änderungskarten auch ohne
 * gewählten Eintrag oder ohne Operation. Hinweiskarten haben keine Marken.
 */
export function isRed(draft: DictationDraft): boolean {
  if (draft.kind === 'CHANGE_NOTICE') return false
  if (draft.kind === 'CHANGE') return isRedChange(draft)
  return draft.flags.some((flag) => flag.level === 'INVALID' || flag.level === 'PAST')
}

/** Was «Übernehmen» sendet: angehakt, übernehmbar (auch Änderungen), nicht rot. */
export function sendableCards(cards: readonly DictationCard[]): DictationCard[] {
  return cards.filter(
    (card) => card.checked && isSendableKind(card.draft.kind) && !isRed(card.draft),
  )
}

/**
 * So viele Karten sendet «Übernehmen» wirklich. Karten, deren Antwort verloren
 * ging, gehen auch rot zuerst nochmals hinaus (`pendingCommitCards`).
 */
export function commitCount(record: DictationRecord): number {
  const cards = [...sendableCards(record.cards), ...pendingCommitCards(record)]
  return new Set(cards.map((card) => card.entryId)).size
}

// ── Rückfragen (`docs/entwurf-rueckfragen.md`, Stufe 1) ──────────────────────

/** Fragen und Wechsel einer Karte. Vielleicht schon Gespeichertes fragt nichts mehr. */
export function asksOf(
  card: DictationCard,
  pendingCommit: readonly string[],
  ctx: AskContext,
): DictationAsk[] {
  return pendingCommit.includes(card.entryId) ? [] : dictationAsks(card, ctx)
}

/** Wartet auf dieser Karte eine Frage auf Antwort? Wechsel zählen nicht. */
export function hasOpenQuestion(asks: readonly DictationAsk[]): boolean {
  return asks.some((ask) => ask.type === 'QUESTION' && !ask.answered)
}

/** Was neben «n übernehmen» steht; `entryId`: die erste betroffene Karte. */
export type OpenNote = { kind: 'QUESTION' | 'RED'; count: number; entryId: string } | null

export function openNote(record: DictationRecord, ctx: AskContext): OpenNote {
  const cards = orderBySection(record.sections, record.cards)
  const asked = cards.filter((card) => hasOpenQuestion(asksOf(card, record.pendingCommit, ctx)))
  if (asked[0]) return { kind: 'QUESTION', count: asked.length, entryId: asked[0].entryId }
  const red = cards.filter(
    (card) =>
      card.checked &&
      !uncheckable(card.draft) &&
      isRed(card.draft) &&
      !record.pendingCommit.includes(card.entryId),
  )
  return red[0] ? { kind: 'RED', count: red.length, entryId: red[0].entryId } : null
}

export function openNoteText({ kind, count }: NonNullable<OpenNote>): string {
  if (kind === 'QUESTION') return count === 1 ? '1 Frage offen' : `${count} Fragen offen`
  return count === 1 ? '1 Karte unvollständig' : `${count} Karten unvollständig`
}

/** «Zahnarzt: Wie lange?» bzw. «Znacht: Zeit» für Vorleser. */
export function askName(cardTitle: string, ask: Pick<DictationAsk, 'text'>): string {
  return `${cardTitle || 'Karte'}: ${ask.text}`
}

/** Der Satz nach einer Antwort: «Zahnarzt: Wie lange? 1 h.» */
export function answerNotice(cardTitle: string, ask: DictationAsk, value: string): string {
  const label = ask.options.find((option) => option.value === value)?.label ?? value
  return `${askName(cardTitle, ask)} ${label.replace(/\.$/, '')}.`
}

/** Ausgeschrieben, wo der Knopf abkürzt («1½ h»); sonst `undefined`. */
export function askOptionName(ask: Pick<DictationAsk, 'id'>, value: string): string | undefined {
  if (ask.id !== 'END') return undefined
  const minutes = Number(value)
  if (minutes < 60) return `${minutes} Minuten`
  if (minutes === 60) return '1 Stunde'
  const hours = Math.floor(minutes / 60)
  return `${hours}${minutes % 60 === 30 ? '½' : ''} Stunden`
}

/**
 * Eine graue Hinweiszeile. `kind`: was die Karte wird bzw. ändert (`null` =
 * noch unklar). Nur Aufgabe und Termin lassen sich im Planer wiederholen.
 */
export function hintText(hint: DictationHint, kind: DictationEntityKind | null): string {
  const base = DICTATION_HINT_TEXTS[hint.code]
  const text = hint.detail ? `${base} (${hint.detail})` : base
  return hint.code === 'RECURRENCE' && (kind === 'TASK' || kind === 'EVENT')
    ? `${text}. Nach dem Übernehmen im Eintrag möglich.`
    : text
}

/**
 * Die Hinweise einer Änderungskarte. Was erledigt oder gelöscht wird, lässt
 * sich danach nicht mehr wiederholen: Der Hinweis dazu entfällt.
 */
export function changeHintTexts(
  { op, hints }: Pick<DictationChangeDraft, 'op' | 'hints'>,
  kind: DictationEntityKind | null,
): string[] {
  const ends = op === 'DONE' || op === 'DELETE'
  return hints
    .filter((hint) => !(ends && hint.code === 'RECURRENCE'))
    .map((hint) => hintText(hint, kind))
}

/**
 * Zu welchem Ort einer Besorgung «andere» führt: zum mehrdeutigen, sonst zum
 * eben gewählten, sonst zum Hauptort.
 */
export function askedShopIndex(card: Pick<DictationCard, 'draft' | 'answers'>): number {
  if (card.draft.kind !== 'ITEM') return 0
  const { shops } = card.draft
  const open = shops.findIndex((ref) => ref.kind === 'AMBIGUOUS')
  if (open >= 0) return open
  const chosen = card.answers?.find((answer) => answer.id === 'SHOP')?.value
  return Math.max(
    0,
    shops.findIndex((ref) => ref.kind === 'MATCH' && ref.shopId === chosen),
  )
}

/** Orte samt Art: Bei einem Online-Ort gibt es keinen Gang. */
export type ErrandShops = ReadonlyArray<{ id: string; name: string; kind?: ShopKind }>

/**
 * entryId → Schritte, die ein Einkaufsgang werden (`errandSteps`), über alles,
 * was übernommen wird oder schon ist. Übernommene Aufgaben zählen zuerst: Hat
 * eine den Gang schon, bekommt ihn keine zweite.
 */
export function errandsOf(
  record: DictationRecord,
  shops: ErrandShops,
): Map<string, DictationErrand[]> {
  const saved = Object.entries(record.committed).flatMap(([entryId, { errand }]) =>
    errand ? [{ entryId, ...errand }] : [],
  )
  const cards = sendableCards(record.cards)
  return errandSteps(
    [
      ...saved,
      ...cards.flatMap(({ entryId, sectionId, draft }) =>
        draft.kind === 'TASK' ? [{ entryId, sectionId, steps: draft.steps }] : [],
      ),
    ],
    [
      ...saved,
      ...cards.flatMap(({ sectionId, draft }) =>
        draft.kind === 'ITEM' ? [{ sectionId, shops: draft.shops }] : [],
      ),
    ],
    shops,
  )
}

/**
 * Der Rumpf für `commit`. Jede Karte trägt den Zeitpunkt ihres Diktats
 * (setzt `readyAt` bei «liegt bereit»); Hinweiskarten und Karten ohne Art
 * fallen weg. Einkaufsgänge kommen erst hier dazu, denn sie hängen an den
 * übrigen Karten, auch an denen in einem anderen Paket.
 */
export function commitRequestOf(
  record: DictationRecord,
  cards: readonly DictationCard[],
  shops: ErrandShops,
): DictationCommitRequest {
  const errands = errandsOf(record, shops)
  const dictatedAtOf = new Map(record.sections.map((s) => [s.sectionId, s.dictatedAt]))
  const entries: DictationCommitRequest['entries'] = []
  for (const card of cards) {
    if (!isSendableDraft(card.draft)) continue
    entries.push({
      entryId: card.entryId,
      dictatedAt: dictatedAtOf.get(card.sectionId) ?? record.updatedAt,
      draft:
        card.draft.kind === 'TASK'
          ? { ...card.draft, errands: errands.get(card.entryId) ?? [] }
          : card.draft,
    })
  }
  return { dictationId: record.dictationId, entries }
}

/**
 * Die Proben für `duplicates`: jede übernehmbare Karte, ob angehakt oder
 * nicht (auch eine Karte ohne Haken soll ihre Marke aktuell zeigen).
 * Termine mit allen berührten Tagen, Sendungen mit Nummer. `null`, wenn
 * nichts zu prüfen ist. Die Pakete zu 60 schnürt der Aufrufer.
 */
export function duplicatesRequestOf(
  cards: readonly DictationCard[],
): DictationDuplicatesRequest | null {
  const entries: DictationDuplicatesRequest['entries'] = []
  for (const card of cards) {
    const draft = card.draft
    if (!isCommittableDraft(draft)) continue
    const entry: DictationDuplicatesRequest['entries'][number] = {
      entryId: card.entryId,
      kind: draft.kind,
      title: draft.title,
    }
    if (draft.kind === 'EVENT') entry.days = draft.date ? draftDays(draft) : []
    if (draft.kind === 'SHIPMENT') entry.tracking = draft.tracking
    if (draft.kind === 'TASK' && draft.template) entry.templateId = draft.template.id
    entries.push(entry)
  }
  return entries.length > 0 ? { entries } : null
}

/**
 * Die Neuprüfung der Änderungskarten für `targets` (beim Wiederöffnen und
 * unmittelbar vor `commit`); `null`, wenn es keine gibt. Die Pakete zu 60
 * schnürt der Aufrufer.
 */
export function targetsRequestOf(cards: readonly DictationCard[]): DictationTargetsRequest | null {
  const entries: DictationTargetsRequest['entries'] = []
  for (const card of cards) {
    if (card.draft.kind !== 'CHANGE') continue
    const entry = targetQueryOf(card.entryId, card.draft)
    if (entry) entries.push(entry)
  }
  return entries.length > 0 ? { entries } : null
}

/**
 * Die Antwort von `targets` einarbeiten (`recheckChange`): frische
 * Kandidaten; ein gewählter Eintrag, dessen «vorher» sich geändert hat,
 * verliert seinen Haken (wie ein neues Duplikat); ein verschwundener wird
 * rot. Danach «derselbe Eintrag zweimal».
 */
export function applyTargetsResponse(
  record: DictationRecord,
  response: DictationTargetsResponse,
  ctx: { today: PlainDate; shops: ReadonlyArray<{ id: string; name: string }> },
): DictationRecord {
  const byEntry = new Map(response.results.map((result) => [result.entryId, result]))
  const pending = new Set(record.pendingCommit)
  const cards = record.cards.map((card) => {
    if (card.draft.kind !== 'CHANGE' || pending.has(card.entryId)) return card
    const result = byEntry.get(card.entryId)
    if (!result) return card
    const { draft, lostCheck } = recheckChange(card.draft, result, ctx)
    if (lostCheck && card.checked) return { ...card, draft, checked: false, lostCheck: true }
    return { ...card, draft, checked: card.checked && draft.candidates.length > 0 }
  })
  return { ...record, cards: markSameTarget(cards) }
}

/**
 * Neuprüfung aller Karten: Vergangenheit, Läden, Tags und, wo die Antwort
 * eine Karte nennt, Duplikat und «kommt wieder auf die Liste»; dann der
 * Abgleich der Haken über alle Karten. Karten, die die Antwort nicht nennt,
 * behalten ihre Duplikat-Marke (nicht geprüft).
 *
 * `newMatchOn`: Darf sich eine neu passende Vorlage selbst einschalten? Vor dem
 * Senden nicht, denn dann sähe sie niemand mehr. `asked`: was gefragt war; die
 * Vorlage zu einem inzwischen geänderten Titel gilt nicht mehr.
 */
export function applyDuplicatesResponse(
  record: DictationRecord,
  response: DictationDuplicatesResponse,
  ctx: Omit<DictationRecheckContext, 'duplicateCheck'>,
  {
    newMatchOn = true,
    asked = [],
  }: { newMatchOn?: boolean; asked?: DictationDuplicatesRequest['entries'] } = {},
): DictationRecord {
  const byEntry = new Map(response.results.map((result) => [result.entryId, result]))
  const askedOf = new Map(asked.map((entry) => [entry.entryId, entry]))
  // Vielleicht schon gespeichert (Antwort verloren): Der gefundene «gleiche
  // Eintrag» wäre die Karte selbst. Erst das erneute Senden klärt das.
  const pending = new Set(record.pendingCommit)
  const rechecked = record.cards.map((before) => {
    if (before.draft.kind === 'CHANGE_NOTICE') return before
    if (before.draft.kind === 'CHANGE') {
      return { ...before, draft: recheckDraft(before.draft, { ...ctx, duplicateCheck: null }) }
    }
    const result = pending.has(before.entryId) ? undefined : byEntry.get(before.entryId)
    const question = askedOf.get(before.entryId)
    const card =
      result && (!question || stillAsked(before, question))
        ? withTemplate(before, result, newMatchOn)
        : before
    const draft = recheckDraft(card.draft, {
      ...ctx,
      duplicateCheck: result ? { duplicate: result.duplicate, relist: result.relist } : null,
    })
    // «Stattdessen neu» aus einer Änderung: Deren Kandidaten hat die Person
    // gesehen; sie sind kein neues Duplikat, das den Haken nähme.
    const change = card.previousDrafts.CHANGE
    const found = draft.kind === 'CHANGE_NOTICE' ? null : draft.duplicate
    if (
      found?.source === 'EXISTING' &&
      change?.kind === 'CHANGE' &&
      change.candidates.some((candidate) => candidate.entityId === found.entityId)
    ) {
      const { entityId } = found
      return { ...card, draft, duplicateAck: { source: 'EXISTING' as const, entityId } }
    }
    return { ...card, draft }
  })
  return { ...record, cards: markSameTarget(reconcileReview(rechecked, committedMap(record))) }
}

type DuplicatesQuestion = DictationDuplicatesRequest['entries'][number]
type TemplateAnswer = Pick<DictationDuplicatesResponse['results'][number], 'template' | 'chosen'>

/** Trägt die Karte noch den Titel und die Vorlage, nach denen gefragt war? */
function stillAsked({ draft }: DictationCard, { title, templateId }: DuplicatesQuestion): boolean {
  return draft.kind === 'TASK' && draft.title === title && draft.template?.id === templateId
}

/**
 * Den Vorlagenvorschlag auffrischen; gibt es eine eingeschaltete nicht mehr, geht
 * der Haken. Hatte das Diktat eigene Schritte (weggelassen oder «Als eigene
 * Aufgaben»), schaltet sich keine Vorlage selbst ein: Sie brächte zurück, was
 * die Person weggenommen hat. Unverändert dieselbe Karte.
 */
function withTemplate(
  card: DictationCard,
  { template, chosen }: TemplateAnswer,
  newMatchOn: boolean,
): DictationCard {
  if (card.draft.kind !== 'TASK') return card
  const { draft, lostCheck } = applyTemplateCheck(card.draft, template ?? null, {
    newMatchOn: newMatchOn && card.modelEntry.steps.length === 0,
    chosen,
  })
  if (JSON.stringify(draft) === JSON.stringify(card.draft)) return card
  return lostCheck && card.checked
    ? { ...card, draft, checked: false, lostCheck: true }
    : { ...card, draft }
}

/**
 * Die Antwort nach einem neuen Titel: nur die Vorlage, Duplikate prüft der
 * nächste volle Durchgang. Unverändert (dasselbe Objekt), wenn die Karte weg oder
 * ungewiss ist, ihr Titel inzwischen wieder anders lautet oder nichts Neues kam:
 * Sonst zeichnete sich die Karte neu, während jemand darin tippt.
 */
export function applyTemplateAnswer(
  record: DictationRecord,
  asked: DuplicatesQuestion,
  answer: TemplateAnswer,
): DictationRecord {
  if (record.pendingCommit.includes(asked.entryId)) return record
  const cards = record.cards.map((card) =>
    card.entryId === asked.entryId && stillAsked(card, asked)
      ? withTemplate(card, answer, true)
      : card,
  )
  return cards.some((card, index) => card !== record.cards[index]) ? { ...record, cards } : record
}

/** entryId → angelegte Kennung, für `reconcileReview`. */
export function committedMap(record: DictationRecord): Map<string, string> {
  return new Map(Object.entries(record.committed).map(([entryId, entry]) => [entryId, entry.id]))
}

/** Was ein Übernehmen bewirkt hat (für die Meldung). */
export interface CommitTally {
  created: number
  relisted: number
  /** Änderungen, die nur Zeit bzw. Tage verschoben haben. */
  moved: number
  /** Übrige Änderungen am Inhalt. */
  changed: number
  done: number
  deleted: number
  failed: number
  /** Änderungen, die sich mit «Rückgängig» zurücknehmen lassen. */
  undoEntryIds: string[]
}

export function emptyTally(): CommitTally {
  return {
    created: 0,
    relisted: 0,
    moved: 0,
    changed: 0,
    done: 0,
    deleted: 0,
    failed: 0,
    undoEntryIds: [],
  }
}

/** Zählt ein Ergebnis zu einer Zählung hinzu (für mehrere Pakete). */
export function addTally(into: CommitTally, more: CommitTally): void {
  into.created += more.created
  into.relisted += more.relisted
  into.moved += more.moved
  into.changed += more.changed
  into.done += more.done
  into.deleted += more.deleted
  into.failed += more.failed
  into.undoEntryIds.push(...more.undoEntryIds)
}

/** «Verschieben» oder «Ändern» einer Änderungskarte (für die Meldung). */
function movedOnly(draft: DictationChangeDraft): boolean {
  const selected = selectedCandidate(draft)
  if (!selected || draft.op !== 'UPDATE') return false
  const applied = applyChange(selected.before, 'UPDATE', draft.changes)
  return changeOpLabel('UPDATE', selected.before, applied.touched) === 'Verschieben'
}

/**
 * Das Ergebnis von `commit` einarbeiten: Gespeicherte Karten (angelegt,
 * geändert, erledigt, gelöscht) verschwinden und werden in `committed`
 * vermerkt (eine Wiederholung derselben Karte ändert nichts doppelt),
 * gescheiterte bleiben mit dem Grund.
 */
export function applyCommitResults(
  record: DictationRecord,
  results: DictationCommitResultDto[],
  /** Die heutigen Orte, für den Vermerk im aufbewahrten Diktat. */
  shops: AskContext['shops'] = [],
): { record: DictationRecord } & CommitTally {
  const tally = emptyTally()
  const committed = { ...record.committed }
  const failures = new Map<string, DictationCard['lastError']>()
  const saved = new Set<string>()
  const cardOf = new Map(record.cards.map((card) => [card.entryId, card]))

  for (const result of results) {
    if (result.status === 'FAILED') {
      tally.failed += 1
      failures.set(result.entryId, {
        message: result.error?.message ?? 'Speichern fehlgeschlagen.',
        path: result.error?.path ?? null,
      })
      continue
    }
    switch (result.status) {
      case 'RELISTED':
        tally.relisted += 1
        break
      case 'CHANGED': {
        const draft = cardOf.get(result.entryId)?.draft
        if (draft?.kind === 'CHANGE' && movedOnly(draft)) tally.moved += 1
        else tally.changed += 1
        break
      }
      case 'DONE':
        tally.done += 1
        break
      case 'DELETED':
        tally.deleted += 1
        break
      default:
        tally.created += 1
    }
    if (result.undoable) tally.undoEntryIds.push(result.entryId)
    saved.add(result.entryId)
    if (result.kind && result.id) {
      const errand = errandPartOf(cardOf.get(result.entryId))
      committed[result.entryId] = { kind: result.kind, id: result.id, ...(errand && { errand }) }
    }
  }

  const cards = record.cards
    .filter((card) => !saved.has(card.entryId))
    .map((card) =>
      failures.has(card.entryId) ? { ...card, lastError: failures.get(card.entryId)! } : card,
    )
  // Beantwortet: nicht mehr ungewiss.
  const answered = new Set(results.map((result) => result.entryId))
  const pendingCommit = record.pendingCommit.filter((entryId) => !answered.has(entryId))
  // Für das aufbewahrte Diktat: der Stand, der übernommen wurde.
  const sections = traceAdopted(record, saved, shops)
  return { record: { ...record, sections, cards, committed, pendingCommit }, ...tally }
}

function errandPartOf(card: DictationCard | undefined): DictationCommitted['errand'] {
  if (!card) return undefined
  const { sectionId, draft } = card
  if (draft.kind === 'ITEM' && draft.shops.length > 0) {
    return { sectionId, shops: draft.shops, steps: [] }
  }
  if (draft.kind === 'TASK' && draft.steps.length > 0) {
    return { sectionId, shops: [], steps: draft.steps }
  }
  return undefined
}

// ── Übernehmen ohne Antwort ──────────────────────────────────────────────────

/** Vor dem Senden: Diese Karten gelten als ungewiss, bis die Antwort da ist. */
export function markPendingCommit(
  record: DictationRecord,
  entryIds: readonly string[],
): DictationRecord {
  const pendingCommit = [...new Set([...record.pendingCommit, ...entryIds])]
  return { ...record, pendingCommit }
}

/** Der Server hat geantwortet, ohne etwas anzulegen (etwa 400 für die ganze Anfrage). */
export function clearPendingCommit(
  record: DictationRecord,
  entryIds: readonly string[],
): DictationRecord {
  const drop = new Set(entryIds)
  return { ...record, pendingCommit: record.pendingCommit.filter((id) => !drop.has(id)) }
}

/**
 * Die Karten eines früheren «Übernehmen», dessen Antwort verloren ging: noch
 * vorhanden, übernehmbar und angehakt. Sie gehen vor der Neuprüfung nochmals
 * an `commit`; schon gespeicherte bekommen dasselbe Ergebnis wie beim ersten
 * Mal. Eine inzwischen abgehakte Karte fällt aus der Liste (Entscheid der
 * Person).
 */
export function pendingCommitCards(record: DictationRecord): DictationCard[] {
  const pending = new Set(record.pendingCommit)
  return record.cards.filter(
    (card) => pending.has(card.entryId) && card.checked && isSendableKind(card.draft.kind),
  )
}

/** Hat der Server ein `commit` mit Sicherheit nicht ausgeführt? (Antwort 4xx.) */
export function commitSurelyRejected(error: unknown): boolean {
  return error instanceof ApiError && error.status >= 400 && error.status < 500
}

/** Grösse eines Pakets für `commit` (unter der JSON-Grenze des Servers von 100 kB). */
export const COMMIT_BATCH_BYTES = 90_000

/**
 * Pakete für `commit`: höchstens `maxCards` Karten und, so weit möglich,
 * höchstens `maxBytes` JSON. Eine einzelne übergrosse Karte geht allein.
 */
export function commitBatches(
  record: DictationRecord,
  cards: readonly DictationCard[],
  maxCards: number,
  maxBytes: number = COMMIT_BATCH_BYTES,
): DictationCard[][] {
  const encoder = new TextEncoder()
  // Ohne Gänge gerechnet: Die paar Titel und Orte deckt der Abstand zur Grenze.
  const sizes = new Map(
    commitRequestOf(record, cards, []).entries.map((entry) => [
      entry.entryId,
      encoder.encode(JSON.stringify(entry)).length,
    ]),
  )
  const batches: DictationCard[][] = []
  let current: DictationCard[] = []
  let bytes = 0
  for (const card of cards) {
    const size = (sizes.get(card.entryId) ?? 0) + 1
    if (current.length > 0 && (current.length >= maxCards || bytes + size > maxBytes)) {
      batches.push(current)
      current = []
      bytes = 0
    }
    current.push(card)
    bytes += size
  }
  if (current.length > 0) batches.push(current)
  return batches
}

/**
 * Darf die Prüfliste schliessen? Nein, solange eine Karte angehakt ist (rot,
 * gescheitert oder noch nicht gesendet) oder bei der Neuprüfung ihren Haken
 * verloren hat. Karten ohne Haken und Hinweiskarten fallen beim Schliessen
 * weg. Ein Diktat, das noch auf das Aufteilen wartet (`QUEUED`, `PARSING`)
 * oder dessen Text noch nicht aufgeteilt ist, hält die Prüfliste ebenfalls
 * offen: Sein Text ginge sonst verloren.
 */
export function shouldCloseRecord(record: DictationRecord): boolean {
  if (checkedCount(record.cards) > 0) return false
  if (record.cards.some((card) => card.lostCheck)) return false
  return !record.sections.some(
    (section) =>
      section.state === 'QUEUED' ||
      section.state === 'PARSING' ||
      (section.state === 'DRAFT' && section.text.trim() !== ''),
  )
}

/** Die erste Karte, die Aufmerksamkeit braucht, in Listenreihenfolge. */
export function firstAttentionCard(cards: readonly DictationCard[]): string | null {
  const card = cards.find(
    (candidate) =>
      candidate.lastError !== null ||
      candidate.lostCheck ||
      (candidate.checked && isRed(candidate.draft)),
  )
  return card?.entryId ?? null
}

/**
 * Die Meldung nach dem Übernehmen (`docs/spec-diktat-aendern.md`, 10.3):
 * «2 angelegt, 1 verschoben, 1 erledigt, 1 gelöscht» in fester Reihenfolge,
 * «davon 1 wieder auf der Liste» beim Angelegten, bei Fehlern «, 1 nicht
 * gespeichert». `undo`: es gibt zurücknehmbare Änderungen (Knopf
 * «Rückgängig»); mit Angelegtem dazu der Zusatz, dass Rückgängig nur die
 * Änderungen betrifft. `null`, wenn nichts gespeichert wurde.
 */
export function commitNotice(
  tally: Omit<CommitTally, 'undoEntryIds'> & {
    undoEntryIds?: readonly string[]
  },
): { text: string; undo: boolean } | null {
  const total = tally.created + tally.relisted
  const parts: string[] = []
  if (total > 0) {
    parts.push(
      tally.relisted > 0
        ? `${total} angelegt, davon ${tally.relisted} wieder auf der Liste`
        : `${total} angelegt`,
    )
  }
  // Beides zusammen heisst «geändert».
  if (tally.moved > 0 && tally.changed > 0) parts.push(`${tally.moved + tally.changed} geändert`)
  else if (tally.moved > 0) parts.push(`${tally.moved} verschoben`)
  else if (tally.changed > 0) parts.push(`${tally.changed} geändert`)
  if (tally.done > 0) parts.push(`${tally.done} erledigt`)
  if (tally.deleted > 0) parts.push(`${tally.deleted} gelöscht`)
  if (parts.length === 0) return null
  let text = parts.join(', ')
  if (tally.failed > 0) text += `, ${tally.failed} nicht gespeichert`
  const undo = (tally.undoEntryIds?.length ?? 0) > 0
  if (undo && total > 0) text += ' · Rückgängig betrifft nur die Änderungen'
  return { text, undo }
}

/**
 * Die Meldung nach «Rückgängig»: «3 Änderungen zurückgenommen» bzw. «2
 * zurückgenommen; nicht zurückgenommen: Physio (inzwischen geändert)»
 * (höchstens zwei Namen, dann «und 1 weitere»), «Zu spät: …», wenn alles
 * abgelaufen ist.
 */
export function undoNotice(results: readonly DictationUndoResultDto[]): {
  title: string
  text: string
} {
  const undone = results.filter((r) => r.status === 'UNDONE' || r.status === 'ALREADY').length
  const failed = results.filter((r) => r.status !== 'UNDONE' && r.status !== 'ALREADY')
  if (failed.length === 0) {
    return {
      title: 'Erfassen',
      text: undone === 1 ? '1 Änderung zurückgenommen' : `${undone} Änderungen zurückgenommen`,
    }
  }
  if (failed.every((r) => r.status === 'EXPIRED') && undone === 0) {
    return {
      title: 'Erfassen',
      text: 'Zu spät: Änderungen lassen sich 24 Stunden lang zurücknehmen.',
    }
  }
  const reason = (r: DictationUndoResultDto) => {
    switch (r.status) {
      case 'CONFLICT':
        return 'inzwischen geändert'
      case 'GONE':
        return 'nicht mehr vorhanden'
      case 'EXPIRED':
        return 'zu spät'
      default:
        return 'Fehler'
    }
  }
  const named = failed.slice(0, 2).map((r) => `${r.title ?? 'Eintrag'} (${reason(r)})`)
  const rest = failed.length - named.length
  const list = rest > 0 ? `${named.join(', ')} und ${rest} weitere` : named.join(', ')
  return { title: 'Erfassen', text: `${undone} zurückgenommen; nicht zurückgenommen: ${list}` }
}

// ── Fehler beim Aufteilen ────────────────────────────────────────────────────

export interface DictationParseFailure {
  /** `null` = kein Empfang. */
  code: string | null
  message: string
  /**
   * Ungewiss, ob der Server die Anfrage bekam und rechnet bzw. schon gerechnet
   * hat (Netzfehler, 5xx ohne Diktat-Code, etwa ein Proxy). Dann bleibt die
   * `parseId`: Ein neuer Versuch mit derselben `parseId` holt ein schon
   * gerechnetes (bezahltes) Ergebnis ab, statt neu zu rechnen und neu zu
   * zählen. Nur ein vom Server gemeldeter Fehler gibt die `parseId` frei.
   */
  keepParseId: boolean
}

export function parseFailureOf(error: unknown, dailyLimit: number): DictationParseFailure {
  if (!(error instanceof ApiError)) {
    return { code: null, message: dictationErrorMessage(null, dailyLimit), keepParseId: true }
  }
  if (error.code?.startsWith('DICTATION_')) {
    return {
      code: error.code,
      message: dictationErrorMessage(error.code, dailyLimit),
      keepParseId: false,
    }
  }
  if (error.status >= 500) {
    return {
      code: 'DICTATION_UNAVAILABLE',
      message: dictationErrorMessage('DICTATION_UNAVAILABLE', dailyLimit),
      keepParseId: true,
    }
  }
  // Sitzung abgelaufen und nicht zu erneuern: Der Server hat diese Anfrage
  // nicht gerechnet, ein früheres Senden derselben `parseId` aber vielleicht
  // schon. Die `parseId` bleibt; nach dem erneuten Anmelden holt sie das
  // Ergebnis kostenlos ab (der Läufer steht beim Abmelden ohnehin still).
  if (error.status === 401) {
    return { code: error.code ?? 'HTTP_401', message: error.message, keepParseId: true }
  }
  return { code: error.code ?? `HTTP_${error.status}`, message: error.message, keepParseId: false }
}

/**
 * Wohin ein Fehler beim Aufteilen führt (`docs/spec-diktat-geraete-stufe2.md`,
 * B.3). Auch über `lib/dictation-queue.ts` erreichbar; es steht hier, neben
 * `parseFailureOf`, damit die beiden Module sich nicht gegenseitig laden.
 *
 * - `QUEUE_SAME`: ungewiss (Netzfehler, 5xx ohne Diktat-Code), besetzt oder
 *   Sitzung abgelaufen (401, Nachtrag C.1 der Spezifikation).
 *   Dieselbe `parseId` holt ein schon gerechnetes Ergebnis kostenlos ab oder
 *   lässt den Server jetzt rechnen.
 * - `QUEUE_NEW`: `DICTATION_UNAVAILABLE` vom Server. Der Lauf endete ohne
 *   Kosten und ohne Zählung, seine `parseId` ist aber verbraucht (der Server
 *   antwortete darauf für immer mit 503).
 * - `DRAFT`: alles andere, wie in Stufe 1 zurück ins Feld; nichts sendet
 *   von selbst.
 */
export type DictationFailureRoute = 'QUEUE_SAME' | 'QUEUE_NEW' | 'DRAFT'

export function failureRoute(failure: DictationParseFailure): DictationFailureRoute {
  if (failure.keepParseId) return 'QUEUE_SAME'
  if (failure.code === 'DICTATION_UNAVAILABLE') return 'QUEUE_NEW'
  if (failure.code === 'DICTATION_BUSY') return 'QUEUE_SAME'
  return 'DRAFT'
}

/**
 * Einen Fehler beim Aufteilen einarbeiten, nach dem Weg aus `failureRoute`:
 *
 * - `QUEUE_SAME` → `QUEUED`, dieselbe `parseId`, schon gesendet;
 * - `QUEUE_NEW` → `QUEUED` mit neuer `parseId` (`newId`), noch nie gesendet;
 *   der Aufrufer speichert sie, bevor sie hinausgeht;
 * - `DRAFT` → Text wieder bearbeitbar, ohne `parseId`.
 *
 * Der Text bleibt immer. Gilt nur, solange der Abschnitt noch `PARSING` mit
 * genau dieser `parseId` ist; sonst bleibt der Datensatz unverändert.
 */
export function applyParseFailure(
  record: DictationRecord,
  sectionId: string,
  parseId: string,
  failure: DictationParseFailure,
  newId: () => string,
): DictationRecord {
  const section = record.sections.find((candidate) => candidate.sectionId === sectionId)
  if (!section || section.state !== 'PARSING' || section.parseId !== parseId) return record
  const lastError = { code: failure.code, message: failure.message }
  let next: DictationSection
  switch (failureRoute(failure)) {
    case 'QUEUE_SAME':
      next = { ...section, state: 'QUEUED', parseId, parseIdSent: true, lastError }
      break
    case 'QUEUE_NEW':
      next = { ...section, state: 'QUEUED', parseId: newId(), parseIdSent: false, lastError }
      break
    case 'DRAFT':
      return returnToField(record, {
        ...section,
        state: 'DRAFT',
        parseId: null,
        parseIdSent: false,
        lastError,
      })
  }
  return {
    ...record,
    sections: record.sections.map((candidate) =>
      candidate.sectionId === sectionId ? next : candidate,
    ),
  }
}

/**
 * Ein Abschnitt kommt im Hintergrund zurück ins Feld (`DRAFT`: Fehler,
 * «nichts gefunden», zu alt). Im Feld steht höchstens ein Text, und der, an
 * dem die Person gerade schreibt, bleibt dort:
 *
 * - ein **leerer** anderer `DRAFT` fällt weg; der zurückgekehrte Text steht
 *   dann im Feld (wie in Stufe 1);
 * - steht im Feld schon **Text**, rückt der zurückgekehrte Abschnitt ans
 *   Ende. Das Feld zeigt den ersten `DRAFT` (`draftSection`), also weiter
 *   den Text der Person; der zurückgekehrte steht mit seiner Meldung in der
 *   Liste über dem Feld (`listedSections`), bis er aufgeteilt oder entfernt
 *   ist.
 */
export function returnToField(
  record: DictationRecord,
  returned: DictationSection,
): DictationRecord {
  const others = record.sections.filter(
    (section) => section.state === 'DRAFT' && section.sectionId !== returned.sectionId,
  )
  const empty = new Set(
    others.filter((section) => section.text.trim() === '').map((section) => section.sectionId),
  )
  const occupied = others.length > empty.size
  const sections = record.sections
    .filter((section) => !empty.has(section.sectionId))
    .map((section) => (section.sectionId === returned.sectionId ? returned : section))
  return {
    ...record,
    sections: occupied
      ? [...sections.filter((section) => section.sectionId !== returned.sectionId), returned]
      : sections,
  }
}

/**
 * Der Zürcher Tag, an dem ein Abschnitt diktiert wurde (für «morgen» beim
 * Wählen der Art einer Karte ohne Art); ohne Zeitpunkt `fallback`.
 */
export function sectionDayOf(
  record: DictationRecord,
  sectionId: string,
  fallback: PlainDate,
): PlainDate {
  const dictatedAt = record.sections.find((s) => s.sectionId === sectionId)?.dictatedAt
  if (!dictatedAt) return fallback
  const at = new Date(dictatedAt)
  return Number.isNaN(at.getTime()) ? fallback : localDateOf(at)
}

/** Nur die Felder, die sich geändert haben (Marken fallen nur dort). */
export function draftPatch<D extends DictationCommittableDraft>(
  before: D,
  after: D,
): Partial<Omit<D, 'kind' | 'flags' | 'hints' | 'duplicate' | 'fragment'>> {
  const skip = new Set(['kind', 'flags', 'hints', 'duplicate', 'fragment'])
  const patch: Record<string, unknown> = {}
  for (const key of Object.keys(after) as Array<keyof D & string>) {
    if (skip.has(key)) continue
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) patch[key] = after[key]
  }
  return patch as Partial<Omit<D, 'kind' | 'flags' | 'hints' | 'duplicate' | 'fragment'>>
}

/** Die Meldung zu einem Fehler beim Aufteilen; `null` heisst: kein Empfang. */
export function dictationErrorMessage(code: string | null, dailyLimit: number): string {
  switch (code) {
    case null:
      return 'Kein Empfang. Dein Text bleibt gespeichert.'
    case DICTATION_EMPTY:
      return 'Im Text wurde nichts zum Erfassen gefunden.'
    case 'DICTATION_DISABLED':
      return 'Das Aufteilen ist nicht eingerichtet. Dein Text bleibt gespeichert.'
    case 'DICTATION_BUDGET_EXHAUSTED':
      return 'Das KI-Guthaben ist aufgebraucht. Dein Text bleibt gespeichert.'
    case 'DICTATION_UNAVAILABLE':
      return 'Der Dienst ist gerade nicht erreichbar. Dein Text bleibt gespeichert.'
    case 'DICTATION_TIMEOUT':
      return 'Die KI hat nicht rechtzeitig geantwortet. Dein Text bleibt gespeichert.'
    case 'DICTATION_MISCONFIGURED':
      return 'Das Aufteilen ist falsch eingerichtet. Dein Text bleibt gespeichert.'
    case 'DICTATION_DAILY_LIMIT':
      return `Heute wurden schon ${dailyLimit} Texte aufgeteilt. Dein Text bleibt gespeichert; ab morgen geht es wieder.`
    case 'DICTATION_BUSY':
      return 'Ein Text wird gerade aufgeteilt, bitte kurz warten.'
    case 'DICTATION_RESULT_EXPIRED':
      return 'Ergebnis nicht mehr vorhanden.'
    case 'DICTATION_UNPARSABLE':
      return 'Konnte nicht automatisch aufgeteilt werden. Dein Text bleibt gespeichert.'
    case 'DICTATION_TOO_LONG':
      return 'Bitte in zwei Texte aufteilen.'
    case DICTATION_QUEUE_EXPIRED:
      return 'Dieser Text ist älter als 7 Tage und wurde nicht automatisch aufgeteilt. Zeitangaben wie ‹morgen› würden jetzt ab heute gerechnet. Bitte prüfe den Text und teile ihn neu auf.'
    default:
      return 'Das hat nicht geklappt. Dein Text bleibt gespeichert.'
  }
}

/**
 * Der Knopf unter einer Fehlermeldung: «Nochmals versuchen» (Netz, Dienst,
 * Zeit, unbrauchbar, besetzt), «Nochmals aufteilen» (Ergebnis weg) oder
 * keiner (Guthaben, Tageslimit, Einrichtung; zu lang oder leer: Text ändern;
 * zu alt: Text prüfen, dann «Aufteilen»).
 */
export function errorAction(code: string | null): 'RETRY' | 'REPARSE' | null {
  switch (code) {
    case DICTATION_QUEUE_EXPIRED:
      return null
    case null:
    case 'DICTATION_UNAVAILABLE':
    case 'DICTATION_TIMEOUT':
    case 'DICTATION_UNPARSABLE':
    case 'DICTATION_BUSY':
      return 'RETRY'
    case 'DICTATION_RESULT_EXPIRED':
      return 'REPARSE'
    default:
      return null
  }
}

/** «Heute N von M» erst, wenn drei Viertel des Tageslimits verbraucht sind. */
export function showUsage(status: DictationStatusDto): boolean {
  return status.usedToday >= USAGE_SHARE * status.dailyLimit
}

/**
 * Über einem Text, der älter als 24 Stunden ist: «Erfasst am Mo 30.11.,
 * ‹morgen› = Di 01.12.». Sonst `null`. Der Tag ist der Zürcher Tag des
 * Diktats, «morgen» der Tag danach, so wie die Prüfliste gerechnet hat.
 */
export function sectionHeading(section: DictationSection, now: Date): string | null {
  if (!section.dictatedAt) return null
  const dictatedAt = new Date(section.dictatedAt)
  if (Number.isNaN(dictatedAt.getTime())) return null
  if (now.getTime() - dictatedAt.getTime() <= SECTION_HEADING_AFTER_MS) return null
  const today = localDateOf(now)
  const day = localDateOf(dictatedAt)
  const tomorrow = localDateOf(addLocalDays(startOfLocalDay(day), 1))
  return `Erfasst am ${formatDictationDay(day, today)}, ‹morgen› = ${formatDictationDay(tomorrow, today)}`
}

// ── Auswahl unter Kandidaten ─────────────────────────────────────────────────

/** So viele Schritte nennt der Zusatz, die übrigen nur als Zahl. */
const DETAIL_STEPS = 2

/**
 * Zusatz je Aufgabe, deren Kurzbezeichnung mehrfach vorkommt («Aufgabe Ferien
 * vorbereiten» zweimal): Aufgabe darüber, Tag, Orte und offene Schritte.
 */
export function targetDetails(
  candidates: readonly DictationTargetCandidate[],
): Map<string, string> {
  const count = new Map<string, number>()
  for (const { label } of candidates) count.set(label, (count.get(label) ?? 0) + 1)
  return new Map(
    candidates.flatMap(({ entityId, label, before }): Array<[string, string]> => {
      if (count.get(label) === 1 || before.kind !== 'TASK') return []
      const { parent, openSteps = [], places = [] } = before
      const more = openSteps.length - DETAIL_STEPS
      const parts = [
        parent ? `Schritt von «${parent.title}»` : null,
        places.length > 0 ? `Ort: ${places.map((place) => place.name).join(', ')}` : null,
        // Bei einem Schritt sind es die der Aufgabe darüber.
        !parent && openSteps.length > 0
          ? `Schritte: ${openSteps.slice(0, DETAIL_STEPS).join(', ')}${more > 0 ? ` und ${more} weitere` : ''}`
          : null,
        before.estimatedMinutes ? `Dauer ${before.estimatedMinutes} Min.` : null,
      ].filter((part) => part !== null)
      return [[entityId, parts.join(' · ') || 'ohne Orte und Schritte']]
    }),
  )
}
