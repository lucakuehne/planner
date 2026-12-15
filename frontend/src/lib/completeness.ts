import {
  COMPLETENESS_FIELDS_BY_TYPE,
  MAX_ESTIMATED_DURATION_MINUTES,
  seriesDeadlineDay,
  type CompletenessEntityType,
  type CompletenessEntryDto,
  type CompletenessField,
  type DictationEntityKind,
  type DictationTargetSnapshot,
  type TouchedField,
} from '@planner/shared'

/**
 * Vervollständigen (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 2.3 und
 * 7.8, Paket V1) — die reine Logik ohne Vue: Wörter, Übersprungenes auf dem
 * Gerät, Reihenfolge im Durchgang, die dezente Zeile auf «Aktuell» und die
 * Nutzlasten der Antworten.
 */

export const ENTITY_LABELS: Record<CompletenessEntityType, string> = {
  TASK: 'Aufgabe',
  EVENT: 'Termin',
  PROCUREMENT_ITEM: 'Besorgung',
}

/** «Fehlt noch: Dauer · Ort». */
export const FIELD_LABELS: Record<CompletenessField, string> = {
  DURATION: 'Dauer',
  DEADLINE: 'Frist',
  PLACE: 'Ort',
}

/** Das Wort fürs Ignorieren je Frage (festgelegter Entscheid 8). */
export function ignoreLabel(type: CompletenessEntityType, field: CompletenessField): string {
  if (field === 'DURATION') return 'Dauer egal'
  if (field === 'DEADLINE') return 'Keine Frist'
  return type === 'EVENT' ? 'Kein Ort' : 'Kein bestimmter Ort'
}

export function questionOf(
  entry: Pick<CompletenessEntryDto, 'entityType' | 'seriesId'>,
  field: CompletenessField,
): string {
  if (field === 'DURATION') return 'Wie lange dauert das etwa?'
  if (field === 'DEADLINE') {
    return entry.seriesId
      ? 'Wie lange nach dem Beginn soll es jeweils erledigt sein?'
      : 'Bis wann soll das erledigt sein?'
  }
  if (entry.entityType === 'EVENT') return 'Wo findet der Termin statt?'
  if (entry.entityType === 'PROCUREMENT_ITEM') return 'Wo gibt es das?'
  return 'Wo lässt sich das erledigen?'
}

// ── Übersprungenes auf dem Gerät (E9) ───────────────────────────────────────

/** Schlüssel in `localStorage`; Werte: Schlüssel → Zeitpunkt (ms). */
export const SKIPPED_KEY = 'completeness-skipped'
/** So lange merkt sich das Gerät ein Überspringen. */
export const SKIP_TTL_MS = 30 * 86_400_000

/** Speicher wie `localStorage` (in Tests nachgebaut). */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export type Skips = Record<string, number>

/** `Art:id:Angabe` bzw. `Art:id:*` für «Eintrag überspringen». */
export function skipKey(entryKey: string, field: CompletenessField | '*'): string {
  return `${entryKey}:${field}`
}

export function readSkips(storage: StorageLike | null, now: number = Date.now()): Skips {
  if (!storage) return {}
  try {
    const parsed: unknown = JSON.parse(storage.getItem(SKIPPED_KEY) ?? '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Skips = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'number' && now - value < SKIP_TTL_MS) out[key] = value
    }
    return out
  } catch {
    return {}
  }
}

/** Merkt ein Überspringen und räumt Abgelaufenes weg. */
export function rememberSkip(
  storage: StorageLike | null,
  key: string,
  now: number = Date.now(),
): Skips {
  const next = { ...readSkips(storage, now), [key]: now }
  try {
    storage?.setItem(SKIPPED_KEY, JSON.stringify(next))
  } catch {
    // Voller oder gesperrter Speicher: dann gilt das Überspringen nur jetzt.
  }
  return next
}

/** Wann der Eintrag (bzw. seine Angabe) zuletzt übersprungen wurde, sonst `null`. */
function skippedAt(skips: Skips, entryKey: string, field: CompletenessField): number | null {
  const own = skips[skipKey(entryKey, field)]
  const whole = skips[skipKey(entryKey, '*')]
  if (own === undefined && whole === undefined) return null
  return Math.max(own ?? 0, whole ?? 0)
}

/**
 * Die Fragen eines Eintrags: noch nie übersprungene zuerst (in der Reihenfolge
 * Dauer, Frist, Ort), dann die übersprungenen, die älteste zuerst.
 */
export function questionOrder(
  entry: Pick<CompletenessEntryDto, 'key' | 'missing' | 'entityType'>,
  skips: Skips,
): CompletenessField[] {
  const fields = COMPLETENESS_FIELDS_BY_TYPE[entry.entityType].filter((field) =>
    entry.missing.includes(field),
  )
  const fresh = fields.filter((field) => skippedAt(skips, entry.key, field) === null)
  const skipped = fields
    .filter((field) => skippedAt(skips, entry.key, field) !== null)
    .sort((a, b) => skippedAt(skips, entry.key, a)! - skippedAt(skips, entry.key, b)!)
  return [...fresh, ...skipped]
}

/**
 * Die Reihenfolge des Durchgangs: die des Servers, aber Einträge, deren
 * Fragen alle schon einmal übersprungen wurden, ans Ende (das älteste
 * Überspringen zuerst). «Der nächste Durchgang beginnt beim ersten Eintrag,
 * den du noch nicht übersprungen hast.»
 */
export function orderQueue<T extends Pick<CompletenessEntryDto, 'key' | 'missing' | 'entityType'>>(
  entries: readonly T[],
  skips: Skips,
): T[] {
  const lastSkip = (entry: T): number | null => {
    const times = entry.missing.map((field) => skippedAt(skips, entry.key, field))
    if (times.length === 0 || times.some((time) => time === null)) return null
    return Math.min(...(times as number[]))
  }
  const fresh = entries.filter((entry) => lastSkip(entry) === null)
  const skipped = entries
    .filter((entry) => lastSkip(entry) !== null)
    .map((entry, index) => ({ entry, index, at: lastSkip(entry)! }))
    .sort((a, b) => a.at - b.at || a.index - b.index)
    .map(({ entry }) => entry)
  return [...fresh, ...skipped]
}

// ── Ein Durchgang ────────────────────────────────────────────────────────────

/** Was in diesem Durchgang schon erledigt ist (beantwortet, übersprungen, ignoriert). */
export interface PassState {
  /** Eintragsschlüssel, die ganz durch sind. */
  entries: ReadonlySet<string>
  /** `Art:id:Angabe`, die in diesem Durchgang schon dran waren. */
  fields: ReadonlySet<string>
}

export function emptyPass(): PassState {
  return { entries: new Set(), fields: new Set() }
}

/** Die offenen Fragen eines Eintrags in diesem Durchgang. */
export function openQuestions<
  T extends Pick<CompletenessEntryDto, 'key' | 'missing' | 'entityType'>,
>(entry: T, skips: Skips, pass: PassState): CompletenessField[] {
  if (pass.entries.has(entry.key)) return []
  return questionOrder(entry, skips).filter((field) => !pass.fields.has(skipKey(entry.key, field)))
}

/** Der Eintrag und die Frage, die jetzt dran sind — `null`, wenn alles durch ist. */
export function currentStep<T extends Pick<CompletenessEntryDto, 'key' | 'missing' | 'entityType'>>(
  ordered: readonly T[],
  skips: Skips,
  pass: PassState,
): { entry: T; field: CompletenessField } | null {
  for (const entry of ordered) {
    const [field] = openQuestions(entry, skips, pass)
    if (field) return { entry, field }
  }
  return null
}

/** «3 von 7»: erledigte Einträge dieses Durchgangs plus die noch offenen. */
export function progressOf<T extends Pick<CompletenessEntryDto, 'key' | 'missing' | 'entityType'>>(
  ordered: readonly T[],
  skips: Skips,
  pass: PassState,
): { position: number; total: number } {
  const open = ordered.filter((entry) => openQuestions(entry, skips, pass).length > 0).length
  const done = pass.entries.size
  return { position: Math.min(done + 1, done + open), total: done + open }
}

// ── Die dezente Zeile auf «Aktuell» (Handy) ─────────────────────────────────

/** Bis zu welchem Tag die Zeile ausgeblendet ist (JJJJ-MM-TT, dieses Gerät). */
export const HINT_HIDDEN_KEY = 'completeness-hint-hidden'

/** Das × blendet die Zeile bis morgen aus, auch wenn neue Einträge dazukommen. */
export function hintHidden(storage: StorageLike | null, today: string): boolean {
  try {
    return storage?.getItem(HINT_HIDDEN_KEY) === today
  } catch {
    return false
  }
}

export function hideHint(storage: StorageLike | null, today: string): void {
  try {
    storage?.setItem(HINT_HIDDEN_KEY, today)
  } catch {
    // Gesperrter Speicher: dann bleibt die Zeile.
  }
}

/**
 * Das Ende eines Durchgangs: «Alles vollständig» nur, wenn nichts
 * übersprungen wurde — Übersprungenes bleibt unvollständig und zählt weiter.
 */
export function finishedText(
  total: number,
  skippedEntries: number,
): { title: string; detail: string } {
  if (skippedEntries > 0) {
    return {
      title: 'Für diesmal durch',
      detail:
        skippedEntries === 1
          ? '1 Eintrag übersprungen.'
          : `${skippedEntries} Einträge übersprungen.`,
    }
  }
  return {
    title: 'Alles vollständig',
    detail: total > 0 ? 'Für diesmal ist alles durch.' : 'Kein Eintrag braucht gerade etwas.',
  }
}

/** «7 Einträge unvollständig». */
export function countLabel(count: number): string {
  return count === 1 ? '1 Eintrag unvollständig' : `${count} Einträge unvollständig`
}

// ── Antworten (Nutzlasten der bestehenden PATCH-Endpunkte) ─────────────────

/** Mittag des Tages: der Server rechnet daraus die exklusive Grenze (wie im Formular). */
export function dayToDeadlineIso(day: string): string {
  return new Date(`${day}T12:00:00`).toISOString()
}

/** Ignorieren: die Marke kommt dazu. */
export function ignoreBody(
  entry: Pick<CompletenessEntryDto, 'notNeeded'>,
  field: CompletenessField,
): { notNeeded: CompletenessField[] } {
  return { notNeeded: [...new Set([...entry.notNeeded, field])] }
}

/** «Rückgängig» nach dem Ignorieren: nur diese eine Marke fällt weg. */
export function unignoreBody(
  entry: Pick<CompletenessEntryDto, 'notNeeded'>,
  field: CompletenessField,
): { notNeeded: CompletenessField[] } {
  return { notNeeded: entry.notNeeded.filter((mark) => mark !== field) }
}

/**
 * Die Marken, die der Durchgang selbst geschrieben hat (Eintragsschlüssel →
 * ganze Liste). `notNeeded` ersetzt auf dem Server die ganze Liste, und die
 * Warteschlange lädt erst nach der Antwort neu: Ein zweites «Ignorieren» am
 * selben Eintrag (oder «Rückgängig») muss vom eigenen, neueren Stand
 * ausgehen, sonst löschte es die erste Marke wieder.
 */
export type PassMarks = ReadonlyMap<string, readonly CompletenessField[]>

/** Der aktuelle Stand der Marken eines Eintrags: der eigene, sonst der der Warteschlange. */
export function marksOf(
  entry: Pick<CompletenessEntryDto, 'key' | 'notNeeded'>,
  local: PassMarks,
): { notNeeded: CompletenessField[] } {
  return { notNeeded: [...(local.get(entry.key) ?? entry.notNeeded)] }
}

export function withMarks(
  local: PassMarks,
  key: string,
  notNeeded: readonly CompletenessField[],
): Map<string, readonly CompletenessField[]> {
  return new Map(local).set(key, [...notNeeded])
}

/**
 * Frist einer Serienaufgabe «x Tage nach Beginn»: in den Prototyp (über
 * `afterCompletion`); das offene Vorkommen bekommt die Frist gleich mit,
 * solange es keine hat.
 */
export function seriesDeadlineBody(
  entry: Pick<
    CompletenessEntryDto,
    'afterCompletion' | 'latestEndAt' | 'deadlineLocked' | 'startsAt' | 'createdAt'
  >,
  days: number,
  now: Date = new Date(),
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    afterCompletion: { offset: entry.afterCompletion, dueOffsetDays: days },
  }
  if (!entry.latestEndAt && !entry.deadlineLocked) {
    const start = entry.startsAt ? new Date(entry.startsAt) : now
    body.latestEndAt = dayToDeadlineIso(seriesDeadlineDay(start, days))
  }
  return body
}

/** Orte als Antwort: Aufgabe `placeIds`, Besorgung `shops` (der erste wird Hauptort). */
export function placesBody(
  type: CompletenessEntityType,
  ids: readonly string[],
): Record<string, unknown> {
  if (type === 'PROCUREMENT_ITEM') return { shops: ids.map((shopId) => ({ shopId })) }
  if (type === 'EVENT') return { placeId: ids[0] ?? null }
  return { placeIds: [...ids] }
}

/** Ein freier Ort eines Termins («bei Anna»). */
export function freeLocationBody(text: string): Record<string, unknown> {
  return { location: text.trim(), placeId: null }
}

/** «Andere …»: Minuten aus «45», «1.5 h», «1:30» oder «90 min». */
export function parseDurationInput(text: string): number | null {
  const value = text.trim().toLowerCase().replace(',', '.')
  if (!value) return null
  const clock = /^(\d{1,2}):(\d{2})$/.exec(value)
  if (clock) {
    const minutes = Number(clock[1]) * 60 + Number(clock[2])
    return minutes > 0 ? minutes : null
  }
  const match = /^(\d+(?:\.\d+)?)\s*(h|std|stunden?|min|m)?$/.exec(value)
  if (!match) return null
  const amount = Number(match[1])
  const minutes = match[2] && /^(h|std|stunde)/.test(match[2]) ? amount * 60 : amount
  const rounded = Math.round(minutes)
  return rounded > 0 && rounded <= MAX_ESTIMATED_DURATION_MINUTES ? rounded : null
}

// ── «Antwort sagen» (Paket V2) ──────────────────────────────────────────────

/**
 * Gibt es «Antwort sagen» bei dieser Frage? Nicht bei Terminserien und nicht
 * bei der Frist einer Serienaufgabe: Dort gilt eine Antwort für die ganze
 * Serie (E13), eine Änderung per Diktat aber nur für ein Vorkommen bzw. nur
 * für die Frist dieses Vorkommens («x Tage nach Beginn» kennt das Diktat nicht).
 */
export function voiceAnswerOffered(
  entry: Pick<CompletenessEntryDto, 'entityType' | 'seriesId'>,
  field: CompletenessField,
): boolean {
  if (entry.entityType === 'EVENT' && entry.seriesId) return false
  return !(field === 'DEADLINE' && entry.seriesId)
}

/** Die Art des Eintrags, wie das Diktat sie nennt. */
export function dictationKindOf(type: CompletenessEntityType): DictationEntityKind {
  return type === 'PROCUREMENT_ITEM' ? 'ITEM' : type
}

/**
 * Welche fehlenden Angaben eine übernommene Antwort erledigt (für den
 * Durchgang): nur, was die Änderung berührt **und** danach gesetzt ist. Die
 * Frist einer Serienaufgabe zählt nicht (sie steht im Prototyp, 6.6).
 */
export function answeredFields(
  entry: Pick<CompletenessEntryDto, 'seriesId'>,
  applied: { after: DictationTargetSnapshot | null; touched: readonly TouchedField[] },
): CompletenessField[] {
  const { after, touched } = applied
  if (!after) return []
  const out: CompletenessField[] = []
  switch (after.kind) {
    case 'TASK':
      if (touched.includes('estimatedMinutes') && after.estimatedMinutes !== null) {
        out.push('DURATION')
      }
      if (touched.includes('dates') && after.dueDate !== null && !entry.seriesId) {
        out.push('DEADLINE')
      }
      if (touched.includes('places') && after.places.length > 0) out.push('PLACE')
      break
    case 'EVENT':
      if (touched.includes('location') && (after.location ?? '').trim() !== '') out.push('PLACE')
      break
    case 'ITEM':
      if (touched.includes('shops') && after.shops.length > 0) out.push('PLACE')
      break
    case 'SHIPMENT':
      break
  }
  return out
}

/** «Dauer, Ort» für die Leiste nach dem Übernehmen. */
export function fieldList(fields: readonly CompletenessField[]): string {
  return fields.map((field) => FIELD_LABELS[field]).join(', ')
}

/**
 * Die Meldung, wenn «Antwort sagen» nicht klappt. Anders als beim Diktat
 * wird nichts gespeichert oder nachgeschickt: Der Text bleibt im Feld stehen.
 */
export function voiceAnswerError(code: string | null): string {
  switch (code) {
    case null:
      return 'Kein Empfang. Später nochmals versuchen.'
    case 'TARGET_GONE':
      return 'Den Eintrag gibt es nicht mehr.'
    case 'DICTATION_DAILY_LIMIT':
      return 'Das Tageslimit für Diktate ist erreicht. Bitte die Knöpfe nutzen.'
    case 'DICTATION_DISABLED':
    case 'DICTATION_MISCONFIGURED':
      return 'Die Diktat-Erfassung ist nicht eingerichtet.'
    case 'DICTATION_BUDGET_EXHAUSTED':
      return 'Das KI-Guthaben ist aufgebraucht.'
    case 'DICTATION_BUSY':
      return 'Ein Diktat wird gerade aufgeteilt, bitte kurz warten.'
    case 'DICTATION_TOO_LONG':
      return 'Bitte kürzer sagen.'
    default:
      return 'Das hat nicht geklappt. Später nochmals versuchen.'
  }
}

/**
 * Darf «Antwort sagen» nach einem Fehler dieselbe `parseId` wiederverwenden?
 * Ja ohne Antwort des Servers (Netz) oder bei einer Antwort ohne Code (etwa
 * ein 504 des Proxys): Der Aufruf kann noch laufen, dieselbe `parseId` holt
 * sein Ergebnis kostenlos ab. Ebenso bei `DICTATION_BUSY` (der Aufruf läuft
 * noch). Jeder andere Code des Servers ist für diese `parseId` gespeichert und
 * käme immer wieder: Dann gibt es beim nächsten Senden eine neue.
 */
export function keepsParseId(status: number | null, code: string | null): boolean {
  if (status === null) return true
  if (code === 'DICTATION_BUSY') return true
  return code === null && status >= 500
}

/** Ein Beispiel im Antwortfeld, passend zur Frage. */
export function voiceAnswerPlaceholder(
  type: CompletenessEntityType,
  field: CompletenessField,
): string {
  switch (field) {
    case 'DURATION':
      return 'z.B. «eine halbe Stunde»'
    case 'DEADLINE':
      return 'z.B. «bis Freitag»'
    case 'PLACE':
      return type === 'EVENT' ? 'z.B. «bei Anna in Wetzikon»' : 'z.B. «im Coop oder in der Migros»'
  }
}
