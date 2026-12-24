import { Inject, Injectable } from '@nestjs/common'
import {
  DICTATION_PENDING_STALE_MINUTES,
  localDateOf,
  startOfLocalDay,
  type DictationErrorCode,
  type DictationStatusDto,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import { type AuthContext } from '../auth/auth-context'
import { AccessScopeService } from '../common/access-scope.service'
import { CONFIG, type AppConfig } from '../config/env'
import { DICTATION_CLOCK, type DictationClock } from './dictation-clock'
import { type ModelCallInfo } from './dictation-model-errors'
import { DICTATION_PROMPT_HASH, DICTATION_SCHEMA_HASH } from './samples/dictation-fingerprint'
import { DICTATION_RUN_OUTCOMES, type DictationRunOutcome } from './dictation-run.entity'

/**
 * Protokoll und Tageslimit der Diktat-Läufe (`docs/spec-diktat.md`, 1.2, 4.6).
 *
 * Eine Zeile pro `parseId`, ohne Diktattext und ohne Entwürfe. Geschrieben
 * wird mit rohem SQL; der Aufrufer bestimmt die Transaktion.
 */

type Db = Pick<EntityManager, 'query'>

/** Was zum Tageslimit zählt: alles, was Claude erreicht haben kann. */
export const LIMIT_COUNTED_OUTCOMES: readonly DictationRunOutcome[] = [
  'PENDING',
  'OK',
  'REFUSED',
  'UNPARSABLE',
  'MAX_TOKENS',
  'TIMEOUT',
]

/**
 * Zählt ein Lauf mit diesem Ausgang zum Tageslimit? `NOT_SENT` und `ERROR`
 * nicht (nichts wurde verarbeitet), abgestürzte `PENDING`-Zeilen weiter.
 */
export function countsTowardLimit(outcome: DictationRunOutcome): boolean {
  return LIMIT_COUNTED_OUTCOMES.includes(outcome)
}

/** Beginn des Zürcher Tages, in dem `now` liegt: ab hier zählt das Tageslimit. */
export function limitDayStart(now: Date): Date {
  return startOfLocalDay(localDateOf(now))
}

/** Eine bestehende Zeile, so weit sie `parse` für die Wiederholung braucht. */
export interface DictationRunRow {
  workspaceId: string
  outcome: DictationRunOutcome
  errorCode: DictationErrorCode | null
  /** `PENDING` und jünger als 5 Minuten (nach Datenbankzeit). */
  fresh: boolean
}

const STOP_REASON_MAX = 100
const REQUEST_ID_MAX = 200

const clip = (value: string | null, max: number) => (value === null ? null : value.slice(0, max))

@Injectable()
export class DictationRunsService {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(DICTATION_CLOCK) private readonly clock: DictationClock,
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
  ) {}

  /** `enabled`, `model`, `usedToday`, `dailyLimit`; jede Rolle, auch ohne Schlüssel. */
  async status(ctx: AuthContext): Promise<DictationStatusDto> {
    // Nur die Mitgliedschaft prüfen; lesen darf jede Rolle.
    await this.scopes.forUser(ctx)
    return {
      enabled: this.config.dictation.enabled,
      model: this.config.dictation.model,
      usedToday: await this.countToday(this.dataSource, this.clock.now()),
      dailyLimit: this.config.dictation.dailyLimit,
    }
  }

  /**
   * Zeilen seit `startOfLocalDay(localDateOf(now))` mit PENDING, OK, REFUSED,
   * UNPARSABLE, MAX_TOKENS, TIMEOUT, für die ganze Installation.
   */
  async countToday(db: Db, now: Date): Promise<number> {
    const rows = await db.query<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM dictation_runs
        WHERE created_at >= $1 AND outcome = ANY($2::text[])`,
      [limitDayStart(now), [...LIMIT_COUNTED_OUTCOMES]],
    )
    return rows[0]?.n ?? 0
  }

  /** Die Zeile dieser `parseId`, wenn es sie gibt. */
  async find(parseId: string, db: Db = this.dataSource): Promise<DictationRunRow | null> {
    const rows = await db.query<
      Array<{ workspace_id: string; outcome: string; error_code: string | null; fresh: boolean }>
    >(
      `SELECT workspace_id, outcome, error_code,
              (outcome = 'PENDING' AND created_at > now() - make_interval(mins => $2)) AS fresh
         FROM dictation_runs WHERE parse_id = $1`,
      [parseId, DICTATION_PENDING_STALE_MINUTES],
    )
    const row = rows[0]
    if (!row) return null
    return {
      workspaceId: row.workspace_id,
      outcome: (DICTATION_RUN_OUTCOMES as readonly string[]).includes(row.outcome)
        ? (row.outcome as DictationRunOutcome)
        : 'ERROR',
      errorCode: row.error_code as DictationErrorCode | null,
      fresh: row.fresh,
    }
  }

  /** Läuft gerade ein anderer Aufruf (PENDING, jünger als 5 Minuten)? */
  async otherPending(db: Db, parseId: string): Promise<boolean> {
    const rows = await db.query<unknown[]>(
      `SELECT 1 FROM dictation_runs
        WHERE outcome = 'PENDING' AND parse_id <> $1
          AND created_at > now() - make_interval(mins => $2)
        LIMIT 1`,
      [parseId, DICTATION_PENDING_STALE_MINUTES],
    )
    return rows.length > 0
  }

  /** Die PENDING-Zeile anlegen; `false`, wenn es die `parseId` schon gibt. */
  async insertPending(
    db: Db,
    row: { parseId: string; workspaceId: string; userId: string; model: string },
  ): Promise<boolean> {
    const rows = await db.query<unknown[]>(
      `INSERT INTO dictation_runs (parse_id, workspace_id, user_id, outcome, model, prompt_hash, schema_hash)
       VALUES ($1, $2, $3, 'PENDING', $4, $5, $6)
       ON CONFLICT (parse_id) DO NOTHING
       RETURNING id`,
      [
        row.parseId,
        row.workspaceId,
        row.userId,
        row.model,
        DICTATION_PROMPT_HASH,
        DICTATION_SCHEMA_HASH,
      ],
    )
    return rows.length > 0
  }

  /**
   * Den Lauf abschliessen. Nur eine noch offene Zeile wird geändert; was über
   * den Aufruf bekannt ist, kommt mit (Tokens, `stop_reason`, Request-ID).
   */
  async finish(
    db: Db,
    parseId: string,
    result: {
      outcome: Exclude<DictationRunOutcome, 'PENDING'>
      errorCode: DictationErrorCode | null
      info: ModelCallInfo | null
    },
  ): Promise<void> {
    const info = result.info
    await db.query(
      `UPDATE dictation_runs
          SET outcome = $2, error_code = $3, finished_at = now(),
              stop_reason = $4, input_tokens = $5, output_tokens = $6, request_id = $7
        WHERE parse_id = $1 AND outcome = 'PENDING'`,
      [
        parseId,
        result.outcome,
        result.errorCode,
        clip(info?.stopReason ?? null, STOP_REASON_MAX),
        info?.inputTokens ?? null,
        info?.outputTokens ?? null,
        clip(info?.requestId ?? null, REQUEST_ID_MAX),
      ],
    )
  }
}
