import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common'
import {
  asSupplement,
  buildParsedCards,
  dictationResultPayloadSchema,
  effectiveDictatedAt,
  focusOnTarget,
  isOverDailyLimit,
  localDateOf,
  startOfLocalDay,
  probeOf,
  withFixedTarget,
  type DictationAnswerTarget,
  type DictationDraftContext,
  type DictationErrorCode,
  type DictationParseRequest,
  type DictationParseResponse,
  type DictationResultPayload,
  type DuplicateProbe,
} from '@planner/shared'
import { DataSource } from 'typeorm'
import { type AuthContext } from '../auth/auth-context'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { CONFIG, type AppConfig } from '../config/env'
import { DICTATION_CLOCK, type DictationClock } from './dictation-clock'
import {
  contextPlaceName,
  loadContextNames,
  type DictationContextNames,
} from './dictation-context-names'
import { DictationDuplicatesService } from './dictation-duplicates.service'
import {
  DictationTargetsService,
  type LoadedTarget,
  type TargetSearch,
} from './dictation-targets.service'
import { DictationTemplatesService } from './dictation-templates.service'
import { dictationDailyLimitMessage, dictationError } from './dictation-http-errors'
import { DICTATION_MODEL_CLIENT, type DictationModelClient } from './dictation-model-client'
import {
  callDictationModel,
  type DictationModelCallResult,
  type ModelCallInfo,
  type ModelCallOutcome,
} from './dictation-model-errors'
import { buildDictationRequest } from './dictation-prompt'
import { DictationResultsService } from './dictation-results.service'
import { type DictationRunOutcome } from './dictation-run.entity'
import { DictationRunsService, type DictationRunRow } from './dictation-runs.service'

/** Mandantenweiter Riegel für das Aufteilen (ganze Installation, Entscheid 7). */
const PARSE_LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtextextended('planner.dictation.parse', 0))`

/** Ein Abbruch, der schon als Antwort ans Gerät feststeht. */
function isAnswer(error: unknown): error is HttpException {
  return error instanceof HttpException
}

const errorClass = (error: unknown) =>
  error instanceof Error ? error.constructor.name || error.name : typeof error

interface InflightParse {
  workspaceId: string
  promise: Promise<DictationParseResponse>
}

/**
 * `POST /capture/dictation/parse` (`docs/spec-diktat.md`, 4.6): Lock, Limit,
 * PENDING-Zeile, Claude ohne offene DB-Verbindung, Karten bauen, Ergebnis
 * speichern. Dieselbe `parseId` holt dasselbe Ergebnis (ohne neuen Aufruf und
 * ohne neue Zählung); ein abgeschlossener Lauf ohne Ergebnis antwortet mit
 * demselben Fehler wie beim ersten Mal.
 *
 * Protokoll (4.10): pro Lauf **eine** Zeile mit Ausgang, Request-ID,
 * `stop_reason`, Kategorie, Tokens, Dauer, Anzahl Karten und bei Fehlern
 * Klasse, Status, Typ, `error_code`. Nie Diktattext, Titel, Ausgabe der KI,
 * Meldungen von `JSON.parse`, zod-Issues oder den Schlüssel.
 */
@Injectable()
export class DictationParseService {
  private readonly logger = new Logger('Diktat')
  /** Laufende Aufrufe in diesem Prozess, nach `parseId`. */
  private readonly inflight = new Map<string, InflightParse>()

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(DICTATION_CLOCK) private readonly clock: DictationClock,
    @Inject(DICTATION_MODEL_CLIENT) private readonly client: DictationModelClient,
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly runs: DictationRunsService,
    private readonly results: DictationResultsService,
    private readonly duplicates: DictationDuplicatesService,
    private readonly targets: DictationTargetsService,
    private readonly templates: DictationTemplatesService,
  ) {}

  async parse(ctx: AuthContext, request: DictationParseRequest): Promise<DictationParseResponse> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)

    // Läuft dieselbe parseId schon in diesem Prozess: mitwarten. Zwischen
    // Nachsehen und Eintragen liegt kein `await`.
    const running = this.inflight.get(request.parseId)
    if (running) {
      if (running.workspaceId !== scope.workspaceId)
        throw dictationError('DICTATION_RESULT_EXPIRED')
      return running.promise
    }
    const promise = this.run(ctx, scope, request)
    const entry: InflightParse = { workspaceId: scope.workspaceId, promise }
    this.inflight.set(request.parseId, entry)
    try {
      return await promise
    } finally {
      if (this.inflight.get(request.parseId) === entry) this.inflight.delete(request.parseId)
    }
  }

  // ── Ablauf ────────────────────────────────────────────────────────────────

  private async run(
    ctx: AuthContext,
    scope: Scope,
    request: DictationParseRequest,
  ): Promise<DictationParseResponse> {
    const { parseId } = request

    const existing = await this.runs.find(parseId)
    if (existing) return this.answerExisting(scope, parseId, existing)

    if (!this.config.dictation.enabled) throw dictationError('DICTATION_DISABLED')

    // «Antwort sagen» (Paket V2): der feste Eintrag, vor dem Aufruf geprüft
    // (ein weggeräumter Eintrag kostet so nichts und zählt nicht).
    const answerTarget = request.target
      ? await this.loadAnswerTarget(ctx, scope, request.target)
      : null

    const countBefore = await this.reserve(scope, parseId)

    // Ab hier gibt es eine PENDING-Zeile; jeder Ausgang schliesst sie ab.
    const started = performance.now()
    let call: DictationModelCallResult | null = null
    let payload: DictationResultPayload
    try {
      const now = this.clock.now()
      const dictatedAt = effectiveDictatedAt(new Date(request.dictatedAt), now)
      const today = localDateOf(dictatedAt)
      const names = await this.contextNames(scope.workspaceId)

      // Ohne offene DB-Verbindung: keine Transaktion um den Aufruf.
      call = await callDictationModel(
        this.client,
        buildDictationRequest({
          text: request.text,
          dictatedAt,
          // Die 60 zuletzt benutzten Orte, Online-Orte mit «(online)» (Paket D1).
          shops: names.recentShops.map(contextPlaceName),
          tags: names.tags.map((tag) => tag.name),
          model: this.config.dictation.model,
          // Nur Art und Titel des festen Eintrags, sonst nichts daraus.
          ...(answerTarget
            ? {
                target: {
                  kind: answerTarget.input.entityKind,
                  title: answerTarget.input.snapshot.title,
                },
              }
            : {}),
        }),
        this.clock,
      )
      if (!call.ok) {
        await this.finishFailed(parseId, call.outcome, call.code, call.info)
        this.logRun(call.outcome, call.info, started, null, call.code)
        throw dictationError(call.code)
      }

      const input = { today, dictatedAt, shops: names.shops, tags: names.tags }
      payload = answerTarget
        ? this.buildAnswerPayload(answerTarget, call.output.entries, input)
        : await this.buildPayload(scope, call.output.entries, input)
      await this.dataSource.transaction(async (manager) => {
        await this.runs.finish(manager, parseId, {
          outcome: 'OK',
          errorCode: null,
          info: call!.info,
        })
        await this.results.save(manager, {
          parseId,
          workspaceId: scope.workspaceId,
          userId: scope.userId,
          payload,
        })
      })
    } catch (error) {
      if (isAnswer(error)) throw error
      // Unerwartet. Nach einer Antwort von Claude hat der Lauf gekostet und
      // zählt (UNPARSABLE); davor wurde nichts gesendet (NOT_SENT).
      const answered = call !== null
      const outcome: ModelCallOutcome = answered ? 'UNPARSABLE' : 'NOT_SENT'
      const code: DictationErrorCode = answered ? 'DICTATION_UNPARSABLE' : 'DICTATION_UNAVAILABLE'
      await this.finishFailed(parseId, outcome, code, call?.info ?? null)
      this.logRun(outcome, call?.info ?? null, started, null, code, errorClass(error))
      throw dictationError(code)
    }

    // Festgeschrieben: Ab hier darf nichts mehr scheitern, sonst gälte ein
    // gespeichertes, bezahltes Ergebnis als unbrauchbar.
    this.logRun('OK', call!.info, started, payload.cards.length, null)
    return {
      ...payload,
      parseId,
      usedToday: await this.usedTodayOr(countBefore + 1),
      dailyLimit: this.config.dictation.dailyLimit,
    }
  }

  /** Die Tageszählung für die Antwort; scheitert sie, gilt der Ersatzwert. */
  private async usedTodayOr(fallback: number): Promise<number> {
    try {
      return await this.runs.countToday(this.dataSource, this.clock.now())
    } catch {
      return fallback
    }
  }

  /** Dieselbe parseId noch einmal: abholen, warten lassen oder denselben Fehler melden. */
  private async answerExisting(
    scope: Scope,
    parseId: string,
    existing: DictationRunRow,
  ): Promise<DictationParseResponse> {
    // Fremder Mandant: verrät nichts.
    if (existing.workspaceId !== scope.workspaceId) throw dictationError('DICTATION_RESULT_EXPIRED')
    if (existing.outcome === 'OK') {
      const payload = await this.results.read(scope.workspaceId, parseId)
      if (!payload) throw dictationError('DICTATION_RESULT_EXPIRED')
      return {
        ...payload,
        parseId,
        usedToday: await this.runs.countToday(this.dataSource, this.clock.now()),
        dailyLimit: this.config.dictation.dailyLimit,
      }
    }
    if (existing.outcome === 'PENDING') {
      throw dictationError(existing.fresh ? 'DICTATION_BUSY' : 'DICTATION_RESULT_EXPIRED')
    }
    throw dictationError(existing.errorCode ?? 'DICTATION_UNPARSABLE')
  }

  /**
   * Kurze Transaktion unter dem Riegel: anderer laufender Aufruf → 409,
   * Tageslimit → 429 (ohne Zeile), sonst die PENDING-Zeile anlegen.
   */
  private async reserve(scope: Scope, parseId: string): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query(PARSE_LOCK_SQL)
      if (await this.runs.otherPending(manager, parseId)) throw dictationError('DICTATION_BUSY')
      const limit = this.config.dictation.dailyLimit
      const count = await this.runs.countToday(manager, this.clock.now())
      if (isOverDailyLimit(count, limit)) {
        throw dictationError('DICTATION_DAILY_LIMIT', dictationDailyLimitMessage(limit))
      }
      const inserted = await this.runs.insertPending(manager, {
        parseId,
        workspaceId: scope.workspaceId,
        userId: scope.userId,
        model: this.config.dictation.model,
      })
      if (!inserted) throw dictationError('DICTATION_BUSY')
      return count
    })
  }

  /** Orte (nicht gelöscht; alle und die zuletzt benutzten) und Tags des Mandanten, nach Name. */
  private contextNames(workspaceId: string): Promise<DictationContextNames> {
    return loadContextNames(this.dataSource, workspaceId)
  }

  /**
   * Karten zweistufig bauen (Entscheid 33): erst ohne Kandidaten, daraus die
   * Proben, dann nur die nötigen Kandidaten laden und neu bauen. Die
   * gespeicherte Form wird vor dem Speichern geprüft.
   */
  private async buildPayload(
    scope: Scope,
    entries: Parameters<typeof buildParsedCards>[0],
    input: {
      today: DictationDraftContext['today']
      dictatedAt: Date
      shops: DictationDraftContext['shops']
      tags: DictationDraftContext['tags']
    },
  ): Promise<DictationResultPayload> {
    const base: DictationDraftContext = {
      today: input.today,
      shops: input.shops,
      tags: input.tags,
      candidates: [],
      acquiredItemNames: [],
    }
    const first = buildParsedCards(entries, base, randomUUID)
    const probes = first.cards
      .map((card) => probeOf(card.draft))
      .filter((probe): probe is DuplicateProbe => probe !== null)
    // Änderungskarten: der Server sucht den gemeinten Eintrag (nach dem Aufruf, nichts geht an Claude).
    const searches: TargetSearch[] = first.cards.flatMap(({ draft, modelEntry }) => {
      if (draft.kind === 'CHANGE') {
        const { targetKind, query, op, changes } = draft
        return [{ targetKind, query, op, ready: changes.ready === true }]
      }
      // Auffangnetz: Vielleicht gibt es die «neue» Aufgabe schon und sie wird nur ergänzt.
      if (draft.kind !== 'TASK' || asSupplement(modelEntry) === null) return []
      const query = { title: draft.title, day: null, dayFlexible: false, time: null, shop: null }
      return [{ targetKind: 'TASK', query, op: 'UPDATE', ready: false }]
    })

    // Eine Vorlage wird nur einer Aufgabe ohne eigene Schritte vorgeschlagen.
    const templates = first.cards.some(({ draft }) => draft.kind === 'TASK' && !draft.steps.length)
      ? await this.templates.candidates(scope)
      : []

    let built = first
    if (probes.length > 0 || searches.length > 0 || templates.length > 0) {
      const found =
        probes.length > 0
          ? await this.duplicates.candidates(scope, probes, input.today)
          : { candidates: [], acquiredItemNames: [] }
      const targets =
        searches.length > 0
          ? await this.targets.candidates(scope, searches, input.today)
          : undefined
      built = buildParsedCards(
        entries,
        {
          ...base,
          candidates: found.candidates,
          acquiredItemNames: found.acquiredItemNames,
          templates,
          ...(targets === undefined
            ? {}
            : { targets, todayStart: startOfLocalDay(input.today).toISOString() }),
        },
        randomUUID,
      )
    }

    const payload = dictationResultPayloadSchema.safeParse({
      dictatedAt: input.dictatedAt.toISOString(),
      today: input.today,
      cards: built.cards,
      truncated: built.truncated,
    })
    if (!payload.success) {
      throw new Error(`Karten verletzen den Vertrag (${payload.error.issues.length} Abweichungen).`)
    }
    return payload.data
  }

  /**
   * Der feste Eintrag einer Antwort (Paket V2): offen, im Mandanten, keine
   * Terminserie. Sonst 404 `TARGET_GONE` bzw. 400 `TARGET_SERIES` — beides
   * vor dem Aufruf, ohne Kosten und ohne Zählung.
   */
  private async loadAnswerTarget(
    ctx: AuthContext,
    scope: Scope,
    target: DictationAnswerTarget,
  ): Promise<LoadedTarget> {
    const loaded = await this.targets.load(ctx, scope, target.entityType, target.id)
    if (loaded === null) {
      throw new HttpException(
        {
          statusCode: HttpStatus.NOT_FOUND,
          message: 'Der Eintrag ist nicht mehr da.',
          code: 'TARGET_GONE',
        },
        HttpStatus.NOT_FOUND,
      )
    }
    if (loaded.input.seriesId !== null) {
      throw new HttpException(
        {
          statusCode: HttpStatus.BAD_REQUEST,
          message: 'Bei einer Terminserie bitte die Knöpfe nutzen.',
          code: 'TARGET_SERIES',
        },
        HttpStatus.BAD_REQUEST,
      )
    }
    return loaded
  }

  /**
   * Antwort für einen festen Eintrag (Paket V2, Entwurf 10.3): höchstens eine
   * Änderungskarte, Kandidat fest gewählt, keine Suche und keine
   * Duplikatprüfung. Was andere Einträge betrifft, fällt weg (`discarded`).
   */
  private buildAnswerPayload(
    target: LoadedTarget,
    entries: Parameters<typeof buildParsedCards>[0],
    input: {
      today: DictationDraftContext['today']
      dictatedAt: Date
      shops: DictationDraftContext['shops']
      tags: DictationDraftContext['tags']
    },
  ): DictationResultPayload {
    const focused = focusOnTarget(entries, {
      kind: target.input.entityKind,
      title: target.input.snapshot.title,
    })
    const base: DictationDraftContext = {
      today: input.today,
      shops: input.shops,
      tags: input.tags,
      candidates: [],
      acquiredItemNames: [],
    }
    const built = buildParsedCards(focused.entry ? [focused.entry] : [], base, randomUUID)
    const candidate = {
      entityKind: target.input.entityKind,
      entityId: target.input.entityId,
      label: target.input.label,
      score: 1,
      before: target.input.snapshot,
    }
    const cards = built.cards.map((card) =>
      card.draft.kind === 'CHANGE'
        ? {
            ...card,
            draft: withFixedTarget(card.draft, candidate, {
              today: input.today,
              shops: input.shops,
            }),
          }
        : card,
    )
    const payload = dictationResultPayloadSchema.safeParse({
      dictatedAt: input.dictatedAt.toISOString(),
      today: input.today,
      cards,
      truncated: false,
      discarded: focused.discarded,
    })
    if (!payload.success) {
      throw new Error(`Karten verletzen den Vertrag (${payload.error.issues.length} Abweichungen).`)
    }
    return payload.data
  }

  /** Den Lauf als gescheitert abschliessen; ein Fehler dabei wird nur geloggt. */
  private async finishFailed(
    parseId: string,
    outcome: Exclude<DictationRunOutcome, 'PENDING' | 'OK'>,
    code: DictationErrorCode,
    info: ModelCallInfo | null,
  ): Promise<void> {
    try {
      await this.runs.finish(this.dataSource, parseId, { outcome, errorCode: code, info })
    } catch (error) {
      this.logger.error(`Lauf liess sich nicht abschliessen (${errorClass(error)}).`)
    }
  }

  /** Eine Zeile pro Lauf, nur Kennzahlen (4.10). */
  private logRun(
    outcome: DictationRunOutcome,
    info: ModelCallInfo | null,
    started: number,
    cards: number | null,
    code: DictationErrorCode | null,
    unexpected?: string,
  ): void {
    const parts: string[] = [
      `Lauf ${outcome}`,
      `request_id=${info?.requestId ?? '-'}`,
      `stop_reason=${info?.stopReason ?? '-'}`,
      `kategorie=${info?.stopCategory ?? '-'}`,
      `input_tokens=${info?.inputTokens ?? '-'}`,
      `output_tokens=${info?.outputTokens ?? '-'}`,
      `ms=${Math.round(performance.now() - started)}`,
      `karten=${cards ?? '-'}`,
      `versuche=${info?.attempts ?? '-'}`,
    ]
    if (info?.failure) parts.push(`antwort=${info.failure}`)
    if (info?.schemaIssues !== null && info?.schemaIssues !== undefined) {
      parts.push(`schema_abweichungen=${info.schemaIssues}`)
    }
    if (info?.error) {
      parts.push(
        `fehler=${info.error.name}`,
        `status=${info.error.status ?? '-'}`,
        `typ=${info.error.type ?? '-'}`,
        `error_code=${info.error.errorCode ?? '-'}`,
      )
    }
    if (unexpected) parts.push(`unerwartet=${unexpected}`)
    if (code) parts.push(`code=${code}`)
    if (outcome === 'OK') this.logger.log(parts.join(' '))
    else this.logger.warn(parts.join(' '))
  }
}
