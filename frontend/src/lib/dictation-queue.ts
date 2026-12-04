import {
  DICTATION_MAX_AGE_DAYS,
  type DictationParseRequest,
  type DictationParseResponse,
} from '@planner/shared'
import type { DictationRecord, DictationSection } from './dictation-drafts'
import {
  applyParseFailure,
  applyParseResponse,
  DICTATION_QUEUE_EXPIRED,
  dictationErrorMessage,
  failureRoute,
  parseFailureOf,
  returnToField,
} from './dictation-review'

export { failureRoute, type DictationFailureRoute } from './dictation-review'

/**
 * Stufe 2 des Diktats: die Warteschlange (`docs/spec-diktat-geraete-stufe2.md`,
 * Teil B).
 *
 * Jedes «Aufteilen» legt den Text mit einer gespeicherten `parseId` in die
 * Warteschlange (`QUEUED`); ein Läufer sendet die wartenden Texte der Reihe
 * nach, höchstens eine Anfrage pro Gerät. Nach einem Funkloch, einer Störung
 * beim Dienst oder «besetzt» versucht er es von selbst nochmals, solange die
 * App offen ist, mit wachsenden Pausen. Endgültige Fehler (Zeitüberschreitung,
 * Tageslimit, Guthaben, unbrauchbar …) gehen wie in Stufe 1 zurück ins Feld.
 *
 * Alles hier ist ohne Vue und ohne Netz: Uhr, Speicher, Sperre und Anfrage
 * kommen von aussen (`useDictation.ts`), damit sich das Verhalten in Node mit
 * falscher API und falschen Timern prüfen lässt.
 */

/** Ein besetzter Lauf derselben `parseId` wird so oft nachgefragt (rund 2 Minuten). */
export const BUSY_RETRY_MS = 3_000
export const BUSY_RETRY_MAX = 40

/** Pausen nach dem 1., 2., 3. und jedem weiteren Fehlversuch. */
export const QUEUE_RETRY_MS = [5_000, 15_000, 60_000, 300_000] as const
/** Ohne Netz: so oft nachsehen, falls das Ereignis `online` ausbleibt. */
export const QUEUE_OFFLINE_POLL_MS = 60_000
/** Reserve für die Laufzeit, bevor der Server einen alten Zeitpunkt still ersetzt. */
export const QUEUE_EXPIRY_MARGIN_MS = 60 * 60 * 1000
/** Die Sperre zwischen Tabs (`navigator.locks`). */
export const QUEUE_LOCK_NAME = 'planner.dictation.queue'

/**
 * Frist für eine Anfrage `parse`: der Server bricht seinen Lauf nach 120 s ab
 * (`DICTATION_TIMEOUT_MS`), dazu Reserve. Eine Verbindung, die stumm hängt,
 * hielte sonst die ganze Warteschlange (und die Sperre in allen Tabs) fest.
 */
export const PARSE_TIMEOUT_MS = 180_000

/**
 * Führt `run` mit einem Signal aus, das nach `ms` abbricht. Ein Abbruch ist
 * kein `ApiError` und gilt damit als Netzfehler: dieselbe `parseId` wartet
 * weiter (`QUEUE_SAME`), ohne Kosten. Rechnet der Server noch, wartet das
 * nächste Senden über seine `inflight`-Liste auf denselben Lauf.
 */
export async function withTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  ms: number = PARSE_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    return await run(controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

/** Steht bei einem wartenden Text immer als zweite, kleine Zeile. */
export const QUEUED_SAVED_LINE = 'Dein Text bleibt gespeichert.'

// ── Was wartet ───────────────────────────────────────────────────────────────

function visibleRecord(record: DictationRecord | null): DictationRecord | null {
  return record && record.discardedAt === null ? record : null
}

/**
 * Der nächste Abschnitt für die Warteschlange, in der Reihenfolge des
 * Diktierens: `QUEUED`, oder `PARSING`, dessen Anfrage nicht mehr unterwegs
 * ist (verwaist: die App wurde beim Warten beendet oder neu geladen). Was in
 * `skip` steht, wurde in diesem Durchgang schon gesendet.
 */
export function nextQueuedSection(
  record: DictationRecord | null,
  inflight: ReadonlySet<string>,
  skip: ReadonlySet<string>,
): DictationSection | null {
  const current = visibleRecord(record)
  if (!current) return null
  return (
    current.sections.find(
      (section) =>
        !skip.has(section.sectionId) &&
        (section.state === 'QUEUED' ||
          (section.state === 'PARSING' &&
            section.parseId !== null &&
            !inflight.has(section.parseId))),
    ) ?? null
  )
}

/** Wartende und laufende Abschnitte (`QUEUED`, `PARSING`), in Reihenfolge. */
export function pendingSections(record: DictationRecord | null): DictationSection[] {
  const current = visibleRecord(record)
  if (!current) return []
  return current.sections.filter(
    (section) => section.state === 'QUEUED' || section.state === 'PARSING',
  )
}

/**
 * Der Text im Feld: der erste `DRAFT`. Kommt ein Abschnitt im Hintergrund
 * zurück, während im Feld schon Text steht, rückt er ans Ende
 * (`returnToField`); das Feld bleibt so beim Text der Person.
 */
export function draftSection(record: DictationRecord | null): DictationSection | null {
  return visibleRecord(record)?.sections.find((section) => section.state === 'DRAFT') ?? null
}

/**
 * Was über dem Feld in der Liste steht, in der Reihenfolge des Diktierens:
 * wartende und laufende Texte und jeder weitere `DRAFT` ausser dem im Feld
 * (ein im Hintergrund zurückgekehrter Text mit seiner Meldung).
 */
export function listedSections(record: DictationRecord | null): DictationSection[] {
  const current = visibleRecord(record)
  if (!current) return []
  const field = draftSection(current)
  return current.sections.filter(
    (section) =>
      section.state === 'QUEUED' ||
      section.state === 'PARSING' ||
      (section.state === 'DRAFT' && section !== field),
  )
}

// ── Alter ────────────────────────────────────────────────────────────────────

/**
 * Zu alt für ein automatisches Aufteilen? Ja, wenn der Zeitpunkt fehlt,
 * ungültig ist oder länger als 7 Tage minus 1 Stunde zurückliegt: Der Server
 * rechnete sonst still ab heute (`effectiveDictatedAt`), und «morgen» wäre
 * ein anderer Tag als gemeint.
 */
export function isQueueExpired(dictatedAt: string | null, now: Date): boolean {
  if (!dictatedAt) return true
  const at = Date.parse(dictatedAt)
  if (Number.isNaN(at)) return true
  return now.getTime() - at > DICTATION_MAX_AGE_DAYS * 86_400_000 - QUEUE_EXPIRY_MARGIN_MS
}

/**
 * Ein zu alter wartender Abschnitt geht zurück ins Feld, mit Meldung und ohne
 * Zeitpunkt: Das neue Aufteilen rechnet ehrlich ab jetzt.
 */
export function expireQueuedSection(record: DictationRecord, sectionId: string): DictationRecord {
  const section = record.sections.find((candidate) => candidate.sectionId === sectionId)
  if (!section || (section.state !== 'QUEUED' && section.state !== 'PARSING')) return record
  return returnToField(record, {
    ...section,
    state: 'DRAFT',
    parseId: null,
    parseIdSent: false,
    dictatedAt: null,
    lastError: {
      code: DICTATION_QUEUE_EXPIRED,
      message: dictationErrorMessage(DICTATION_QUEUE_EXPIRED, 0),
    },
  })
}

/**
 * Der Zeitpunkt beim «Aufteilen»: der des ersten Absendens («morgen» bleibt
 * der Tag, an dem gesprochen wurde), ausser er ist zu alt; dann jetzt.
 */
export function dictatedAtForSplit(section: DictationSection, now: Date): string {
  return section.dictatedAt && !isQueueExpired(section.dictatedAt, now)
    ? section.dictatedAt
    : now.toISOString()
}

// ── Zwei Tabs ────────────────────────────────────────────────────────────────

/**
 * Ergebnis des Abgleichs vor dem Senden: senden (mit dem abgeglichenen
 * Datensatz) oder nicht senden und den gespeicherten Stand übernehmen.
 */
export type StoredCheck =
  { kind: 'SEND'; record: DictationRecord } | { kind: 'RELOAD'; record: DictationRecord | null }

/**
 * Vor jedem Senden: Der gespeicherte Stand gilt (B.6, nach dem Review
 * verschärft). `stored` ist `undefined`, wenn er sich nicht lesen liess.
 *
 * - **Nicht lesbar:** senden wie bisher (die `parseId` schützt).
 * - **Dort noch wartend** (`QUEUED` oder `PARSING`): senden, mit `parseId`,
 *   Text und Zeitpunkt **von dort**. Hat ein anderer Tab eine neue `parseId`
 *   vergeben (nach `DICTATION_UNAVAILABLE` oder nach «Bearbeiten» und neuem
 *   Aufteilen), geht nie der eigene alte Text unter der fremden `parseId`
 *   hinaus; zu einer `parseId` gehört immer genau ihr Text.
 * - **Sonst** (Datensatz weg, ein anderer, verworfen; Abschnitt entfernt,
 *   zurück im Feld oder schon aufgeteilt): **nicht senden** und den
 *   gespeicherten Stand übernehmen. Ein anderer Tab hat den Text bearbeitet,
 *   entfernt, verworfen oder übernommen; ein Senden kostete einen Lauf, den
 *   niemand ausgelöst hat. Ein schon aufgeteilter Abschnitt bringt seine
 *   Karten im gespeicherten Stand mit, ganz ohne Anfrage.
 */
export function checkStored(
  current: DictationRecord,
  stored: DictationRecord | null | undefined,
  sectionId: string,
): StoredCheck {
  if (stored === undefined) return { kind: 'SEND', record: current }
  const usable = stored && stored.discardedAt === null && stored.dictationId === current.dictationId
  const theirs = usable ? sectionOf(stored, sectionId) : null
  if (
    !theirs ||
    theirs.parseId === null ||
    (theirs.state !== 'QUEUED' && theirs.state !== 'PARSING')
  ) {
    return { kind: 'RELOAD', record: stored }
  }
  const mine = sectionOf(current, sectionId)
  if (
    !mine ||
    (mine.parseId === theirs.parseId &&
      mine.text === theirs.text &&
      mine.dictatedAt === theirs.dictatedAt &&
      (mine.parseIdSent || !theirs.parseIdSent))
  ) {
    return { kind: 'SEND', record: current }
  }
  const adopted: DictationSection = {
    ...mine,
    parseId: theirs.parseId,
    text: theirs.text,
    dictatedAt: theirs.dictatedAt,
    parseIdSent:
      theirs.parseIdSent ||
      theirs.state === 'PARSING' ||
      (mine.parseId === theirs.parseId && mine.parseIdSent),
  }
  return {
    kind: 'SEND',
    record: {
      ...current,
      sections: current.sections.map((section) =>
        section.sectionId === sectionId ? adopted : section,
      ),
    },
  }
}

/**
 * Beim Übernehmen des gespeicherten Stands (`RELOAD`): Was in diesem Tab im
 * Feld getippt ist, bleibt erhalten. Ein Text, den der Speicher nicht kennt,
 * kommt hinten an; steht derselbe Abschnitt dort noch im Feld (`DRAFT`),
 * gilt der Text dieses Tabs (die letzten Zeichen sind vielleicht noch nicht
 * gesichert). `fresh` baut einen neuen Datensatz, falls der gespeicherte
 * fehlt oder verworfen ist. `changed`: der Stand muss gespeichert werden.
 */
export function mergeTypedDrafts(
  stored: DictationRecord | null,
  local: DictationRecord | null,
  fresh: () => DictationRecord,
): { record: DictationRecord | null; changed: boolean } {
  const base = visibleRecord(stored)
  const theirs = new Map(base?.sections.map((section) => [section.sectionId, section]) ?? [])
  const mine =
    visibleRecord(local)?.sections.filter(
      (section) => section.state === 'DRAFT' && section.text.trim() !== '',
    ) ?? []
  const typed = mine.filter((section) => !theirs.has(section.sectionId))
  const newer = new Map(
    mine
      .filter((section) => {
        const other = theirs.get(section.sectionId)
        return other?.state === 'DRAFT' && other.text !== section.text
      })
      .map((section) => [section.sectionId, section.text]),
  )
  if (typed.length === 0 && newer.size === 0) return { record: stored, changed: false }
  const target = base ?? fresh()
  const sections = target.sections.map((section) => {
    const text = newer.get(section.sectionId)
    return text === undefined ? section : { ...section, text }
  })
  return { record: { ...target, sections: [...sections, ...typed] }, changed: true }
}

// ── Anzeige und Rückmeldung ──────────────────────────────────────────────────

/** Die erste Zeile unter einem wartenden Text; die zweite ist `QUEUED_SAVED_LINE`. */
export function queuedStatusText(section: DictationSection, context: { online: boolean }): string {
  const error = section.lastError
  if (!context.online || (error && error.code === null)) {
    return 'Kein Empfang. Wird aufgeteilt, sobald du wieder Empfang hast.'
  }
  if (error?.code === 'DICTATION_UNAVAILABLE') {
    return 'Der Dienst ist gerade nicht erreichbar. Es wird automatisch nochmals versucht.'
  }
  if (error?.code === 'DICTATION_BUSY') {
    return 'Ein anderes Diktat wird gerade aufgeteilt. Deins folgt automatisch.'
  }
  return 'Wird gleich aufgeteilt …'
}

/**
 * Die Meldung zum Ende eines Wartens, wenn keine Oberfläche des Diktats offen
 * ist: aufgeteilt (Aktion «Prüfen») oder zurück im Feld (Aktion «Ansehen»).
 * Ein Fehlversuch, der weiter wartet, meldet nichts.
 */
export function queueOutcomeNotice(
  outcome: SendOutcome,
): { title: string; body: string; action: 'REVIEW' | 'SHOW' } | null {
  if (outcome.kind !== 'LEFT_QUEUE' || !outcome.after) return null
  if (outcome.after.state === 'REVIEW') {
    return { title: 'Diktat aufgeteilt', body: 'Bereit zur Prüfung.', action: 'REVIEW' }
  }
  if (outcome.after.state === 'DRAFT' && outcome.after.lastError) {
    return {
      title: 'Diktat nicht aufgeteilt',
      body: outcome.after.lastError.message,
      action: 'SHOW',
    }
  }
  return null
}

// ── Einen Abschnitt senden ───────────────────────────────────────────────────

export interface SendSectionDeps {
  /** Der sichtbare Datensatz (nicht verworfen), jeweils frisch gelesen. */
  current(): DictationRecord | null
  /** Ersetzt den Datensatz im Speicher (und sichert ihn bald). */
  update(next: DictationRecord): void
  /** Wartet, bis der aktuelle Stand in IndexedDB steht. */
  persist(): Promise<void>
  /**
   * Der gespeicherte Datensatz, für den Abgleich zwischen Tabs: `null`, wenn
   * keiner gespeichert ist; wirft (oder `undefined`), wenn er sich nicht
   * sicher lesen liess.
   */
  loadStored(): Promise<DictationRecord | null | undefined>
  /**
   * Übernimmt den gespeicherten Stand in den Speicher dieses Tabs, ohne ihn
   * zu speichern (ein anderer Tab hat ihn geschrieben).
   */
  adoptStored(stored: DictationRecord | null): void
  /** Die Anfrage; bricht nach einer Frist selbst ab (dann gilt es als Netzfehler). */
  parse(request: DictationParseRequest): Promise<DictationParseResponse>
  newId(): string
  now(): Date
  dailyLimit(): number
  /** Ist eine Anfrage mit dieser `parseId` in diesem Tab unterwegs? */
  isInflight(parseId: string): boolean
  markInflight(parseId: string, on: boolean): void
  /** Wartet die Oberfläche sichtbar auf diesen Abschnitt? (Schleife bei «besetzt») */
  stillAwaited(sectionId: string): boolean
  sleep(ms: number): Promise<void>
}

export type SendOutcome =
  | {
      kind: 'LEFT_QUEUE'
      before: DictationSection
      after: DictationSection | null
      response: DictationParseResponse | null
    }
  | { kind: 'STILL_QUEUED'; before: DictationSection }
  | { kind: 'SKIPPED' }

function sectionOf(record: DictationRecord | null, sectionId: string): DictationSection | null {
  return record?.sections.find((section) => section.sectionId === sectionId) ?? null
}

function sendable(section: DictationSection | null, deps: SendSectionDeps): boolean {
  if (!section || section.parseId === null) return false
  if (section.state === 'QUEUED') return true
  return section.state === 'PARSING' && !deps.isInflight(section.parseId)
}

/**
 * Sendet einen wartenden Abschnitt (`docs/spec-diktat-geraete-stufe2.md`,
 * B.4.2):
 *
 * 1. nur `QUEUED` oder verwaistes `PARSING`;
 * 2. zu alt → zurück ins Feld, ohne Anfrage;
 * 3. die gespeicherte `parseId` gewinnt (zweiter Tab);
 * 4. `PARSING` speichern, **erst dann** senden: Ein Neuladen mitten im
 *    Senden findet die `parseId` und holt das Ergebnis ab;
 * 5. Antwort oder Fehler einarbeiten (Weg nach `failureRoute`); eine neue
 *    `parseId` steht im Speicher, bevor die Funktion zurückkehrt.
 */
export async function sendSection(
  deps: SendSectionDeps,
  sectionId: string,
  options: { foreground: boolean },
): Promise<SendOutcome> {
  const before = sectionOf(deps.current(), sectionId)
  if (!before || !sendable(before, deps)) return { kind: 'SKIPPED' }

  // 2. Zu alt: nicht automatisch.
  if (isQueueExpired(before.dictatedAt, deps.now())) {
    const current = deps.current()!
    const expired = expireQueuedSection(current, sectionId)
    deps.update(expired)
    await deps.persist()
    return { kind: 'LEFT_QUEUE', before, after: sectionOf(expired, sectionId), response: null }
  }

  // 3. Abgleich mit dem Speicher (anderer Tab).
  const stored = await deps.loadStored().catch(() => undefined)
  const fresh = deps.current()
  // Inzwischen bearbeitet, entfernt oder verworfen: nichts senden.
  if (!fresh || !sendable(sectionOf(fresh, sectionId), deps)) return { kind: 'SKIPPED' }
  const check = checkStored(fresh, stored, sectionId)
  if (check.kind === 'RELOAD') {
    deps.adoptStored(check.record)
    return { kind: 'SKIPPED' }
  }
  const adopted = check.record
  const section = sectionOf(adopted, sectionId)!
  const parseId = section.parseId!
  const dictatedAt = section.dictatedAt!

  deps.markInflight(parseId, true)
  try {
    // 4. Als unterwegs markieren und speichern, erst dann senden.
    deps.update({
      ...adopted,
      sections: adopted.sections.map((candidate) =>
        candidate.sectionId === sectionId
          ? { ...candidate, state: 'PARSING', parseIdSent: true, lastError: null }
          : candidate,
      ),
    })
    await deps.persist()
    const marked = sectionOf(deps.current(), sectionId)
    if (!marked || marked.state !== 'PARSING' || marked.parseId !== parseId) {
      // Während des Speicherns verworfen: Ein «Rückgängig» findet ein
      // verwaistes PARSING, das der nächste Anstoss abholt.
      return { kind: 'SKIPPED' }
    }

    // 5. Senden.
    for (let attempt = 0; ; attempt += 1) {
      try {
        const response = await deps.parse({ parseId, text: section.text.trim(), dictatedAt })
        const latest = deps.current()
        if (!latest) return { kind: 'LEFT_QUEUE', before, after: null, response }
        const next = applyParseResponse(latest, sectionId, response)
        if (next !== latest) deps.update(next)
        return { kind: 'LEFT_QUEUE', before, after: sectionOf(next, sectionId), response }
      } catch (error) {
        const failure = parseFailureOf(error, deps.dailyLimit())
        // Derselbe Lauf rechnet noch, und die Oberfläche wartet sichtbar: nachfragen.
        if (
          failure.code === 'DICTATION_BUSY' &&
          options.foreground &&
          attempt < BUSY_RETRY_MAX &&
          deps.stillAwaited(sectionId)
        ) {
          await deps.sleep(BUSY_RETRY_MS)
          continue
        }
        const latest = deps.current()
        if (!latest) return { kind: 'LEFT_QUEUE', before, after: null, response: null }
        const next = applyParseFailure(latest, sectionId, parseId, failure, deps.newId)
        if (next !== latest) {
          deps.update(next)
          // Die neue parseId steht im Speicher, bevor sie je hinausgeht.
          if (failureRoute(failure) === 'QUEUE_NEW') await deps.persist()
        }
        const after = sectionOf(next, sectionId)
        if (after?.state === 'QUEUED') return { kind: 'STILL_QUEUED', before }
        return { kind: 'LEFT_QUEUE', before, after, response: null }
      }
    }
  } finally {
    deps.markInflight(parseId, false)
  }
}

// ── Der Läufer ───────────────────────────────────────────────────────────────

export type QueueTrigger =
  'START' | 'OPEN' | 'VISIBLE' | 'ONLINE' | 'RECONNECTED' | 'TIMER' | 'SPLIT' | 'MANUAL'

export interface DictationQueueDeps {
  /** `nextQueuedSection` mit dem aktuellen Stand. */
  next(skip: ReadonlySet<string>): DictationSection | null
  send(sectionId: string, options: { foreground: boolean }): Promise<SendOutcome>
  isOnline(): boolean
  /** `navigator.locks.request(name, { ifAvailable: true }, …)`; ohne Locks `run(true)`. */
  withLock<T>(run: (acquired: boolean) => Promise<T>): Promise<T>
  setTimer(run: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
  /** Nach jedem Senden (Rückmeldung). */
  onOutcome?(outcome: SendOutcome): void
  /** Ein Durchgang ist zu Ende, und kein weiterer folgt gleich. */
  onIdle?(): void
}

export interface DictationQueue {
  kick(trigger: QueueTrigger, foreground?: string): void
  /** «Abbrechen»: Dieser Abschnitt wird nicht mehr sichtbar erwartet. */
  clearForeground(sectionId: string): void
  stop(): void
  /** Läuft gerade ein Durchgang? */
  readonly running: boolean
}

/** Pause nach dem n-ten Fehlversuch in Folge: 5 s, 15 s, 60 s, dann alle 5 min. */
export function nextRetryDelay(failures: number): number {
  const index = Math.min(Math.max(failures, 1), QUEUE_RETRY_MS.length) - 1
  return QUEUE_RETRY_MS[index]!
}

/** Diese Anstösse beginnen von vorn: Der Fehlerzähler fällt auf null. */
const RESETTING: ReadonlySet<QueueTrigger> = new Set([
  'START',
  'OPEN',
  'VISIBLE',
  'ONLINE',
  'RECONNECTED',
  'SPLIT',
  'MANUAL',
])

/**
 * Der Läufer (`docs/spec-diktat-geraete-stufe2.md`, B.4.3): ein Einzelstück
 * pro Tab, nie zwei Anfragen gleichzeitig. Ein Anstoss während eines
 * Durchgangs merkt sich nur «nochmals»; danach folgt genau ein weiterer
 * Durchgang. Ohne Netz wird nichts gesendet (ausser mit «Jetzt versuchen»);
 * ein Timer sieht nach 60 s nach. Nach einem Fehlversuch wartet der Läufer
 * 5 s, 15 s, 60 s, danach alle 5 min.
 */
export function createDictationQueue(deps: DictationQueueDeps): DictationQueue {
  let running = false
  let again = false
  let stopped = false
  let failures = 0
  let manual = false
  let foregroundId: string | null = null
  let timer: unknown = null

  function clearTimer(): void {
    if (timer === null) return
    deps.clearTimer(timer)
    timer = null
  }

  function schedule(ms: number): void {
    clearTimer()
    if (stopped) return
    timer = deps.setTimer(() => {
      timer = null
      kick('TIMER')
    }, ms)
  }

  function failed(): void {
    failures += 1
    schedule(nextRetryDelay(failures))
  }

  async function drain(allowOffline: boolean): Promise<void> {
    const skip = new Set<string>()
    for (;;) {
      if (stopped) return
      const section = deps.next(skip)
      if (!section) {
        failures = 0
        return
      }
      // Schutz: derselbe Abschnitt zweimal in einem Durchgang.
      if (skip.has(section.sectionId)) return
      if (!allowOffline && !deps.isOnline()) {
        schedule(QUEUE_OFFLINE_POLL_MS)
        return
      }
      skip.add(section.sectionId)
      const foreground = foregroundId === section.sectionId
      if (foreground) foregroundId = null
      let outcome: SendOutcome
      try {
        outcome = await deps.send(section.sectionId, { foreground })
      } catch {
        failed()
        return
      }
      // Abgemeldet, während die Anfrage lief: keine Rückmeldung mehr.
      if (stopped) return
      try {
        deps.onOutcome?.(outcome)
      } catch {
        // Eine Rückmeldung darf die Warteschlange nicht anhalten.
      }
      if (outcome.kind === 'STILL_QUEUED') {
        failed()
        return
      }
      if (outcome.kind === 'LEFT_QUEUE') failures = 0
    }
  }

  async function pass(): Promise<void> {
    running = true
    /** Ein anderer Tab hielt die Sperre: «Jetzt versuchen» gilt beim nächsten Mal noch. */
    let keepForeground = false
    try {
      do {
        again = false
        keepForeground = false
        clearTimer()
        const allowOffline = manual
        manual = false
        try {
          await deps.withLock(async (acquired) => {
            if (!acquired) {
              // Ein anderer Tab arbeitet; gleich nochmals nachsehen, und ein
              // «Jetzt versuchen» geht dabei nicht verloren.
              if (allowOffline) manual = true
              keepForeground = true
              schedule(nextRetryDelay(1))
              return
            }
            await drain(allowOffline)
          })
        } catch {
          failed()
        }
      } while (again && !stopped)
    } finally {
      running = false
      // Nicht erreicht (ohne Netz, Fehlversuch davor): gilt nur bis hier.
      if (!keepForeground || stopped) foregroundId = null
      try {
        deps.onIdle?.()
      } catch {
        // wie oben
      }
    }
  }

  function kick(trigger: QueueTrigger, foreground?: string): void {
    if (stopped) return
    if (RESETTING.has(trigger)) failures = 0
    if (trigger === 'MANUAL') manual = true
    if (foreground) foregroundId = foreground
    if (running) {
      again = true
      return
    }
    void pass()
  }

  function clearForeground(sectionId: string): void {
    if (foregroundId === sectionId) foregroundId = null
  }

  function stop(): void {
    stopped = true
    foregroundId = null
    clearTimer()
  }

  return {
    kick,
    clearForeground,
    stop,
    get running() {
      return running
    },
  }
}

// ── Sperre zwischen Tabs ─────────────────────────────────────────────────────

/** Das Nötige aus `navigator.locks`. */
export interface LockManagerLike {
  request(
    name: string,
    options: { ifAvailable: boolean },
    callback: (lock: unknown) => Promise<unknown>,
  ): Promise<unknown>
}

/**
 * `withLock` für den Läufer: mit `navigator.locks` nur ein Tab gleichzeitig
 * (`ifAvailable`: ist die Sperre besetzt, heisst es sofort `false`). Ohne
 * Locks (über `http://` im Heimnetz, alte Browser) läuft der Durchgang ohne
 * Sperre; die Sicherheit kommt dann aus der gespeicherten `parseId`.
 */
export function lockRunner(
  locks: LockManagerLike | null | undefined,
  name: string = QUEUE_LOCK_NAME,
): <T>(run: (acquired: boolean) => Promise<T>) => Promise<T> {
  return async <T>(run: (acquired: boolean) => Promise<T>): Promise<T> => {
    if (!locks) return run(true)
    let started = false
    try {
      return (await locks.request(name, { ifAvailable: true }, (lock) => {
        started = true
        return run(lock !== null)
      })) as T
    } catch (error) {
      // Die Sperre selbst scheiterte (nicht der Durchgang): ohne Sperre weiter.
      if (started) throw error
      return run(true)
    }
  }
}
