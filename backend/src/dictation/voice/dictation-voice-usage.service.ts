import { Injectable } from '@nestjs/common'
import { VOICE_REPORT_SLACK_SECONDS } from '@planner/shared'
import { type EntityManager } from 'typeorm'
import { limitDayStart } from '../dictation-runs.service'

/**
 * Zählung der Mikrofon-Minuten (`docs/spec-diktat-stimme.md`, 4.2 und 4.4).
 *
 * Reservieren und Korrigieren: Jede Token-Ausgabe reserviert die erlaubte
 * Dauer, die erste Meldung des Geräts ersetzt sie. Gezählt wird
 * `COALESCE(reported_seconds, reserved_seconds)` ab Beginn des Zürcher Tages.
 * Rohes SQL; der Aufrufer bestimmt die Transaktion (und den Riegel).
 */

type Db = Pick<EntityManager, 'query'>

/** Riegel um Prüfen und Reservieren, damit zwei Starts das Kontingent nicht doppelt vergeben. */
export const VOICE_LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtextextended('planner.dictation.voice', 0))`

/** Nach so vielen Stunden nimmt der Server keine Meldung mehr an; die Reservierung bleibt. */
export const VOICE_REPORT_MAX_AGE_HOURS = 24

export type VoiceReportOutcome = 'UPDATED' | 'IGNORED' | 'UNKNOWN'

@Injectable()
export class DictationVoiceUsageService {
  /** Verbrauchte bzw. reservierte Sekunden des Zürcher Tages, in dem `now` liegt. */
  async usedToday(db: Db, now: Date): Promise<number> {
    const rows = await db.query<Array<{ n: number }>>(
      `SELECT COALESCE(SUM(COALESCE(reported_seconds, reserved_seconds)), 0)::int AS n
         FROM dictation_voice_sessions
        WHERE created_at >= $1`,
      [limitDayStart(now)],
    )
    return rows[0]?.n ?? 0
  }

  /** Eine Aufnahme mit `seconds` reservieren; liefert die Sitzung. */
  async reserve(
    db: Db,
    row: { workspaceId: string; userId: string; seconds: number; now: Date },
  ): Promise<string> {
    const rows = await db.query<Array<{ id: string }>>(
      `INSERT INTO dictation_voice_sessions (workspace_id, user_id, created_at, reserved_seconds)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [row.workspaceId, row.userId, row.now, row.seconds],
    )
    const id = rows[0]?.id
    if (!id) throw new Error('Die Aufnahme liess sich nicht reservieren.')
    return id
  }

  /**
   * Die erste Meldung einer eigenen Sitzung übernehmen, gekappt auf
   * `reserved_seconds + 30`. Spätere Meldungen und solche zu Sitzungen, die
   * älter als 24 Stunden sind, ändern nichts (`IGNORED`). Unbekannt oder
   * fremd: `UNKNOWN`.
   */
  async report(
    db: Db,
    input: { sessionId: string; userId: string; seconds: number; now: Date },
  ): Promise<VoiceReportOutcome> {
    // Als CTE: TypeORM liefert bei einem nackten UPDATE `[Zeilen, Anzahl]`
    // statt der Zeilen, ein SELECT kommt immer als Zeilen zurück.
    const updated = await db.query<Array<{ id: string }>>(
      `WITH updated AS (
         UPDATE dictation_voice_sessions
            SET reported_seconds = LEAST($3::int, reserved_seconds + $5::int), reported_at = now()
          WHERE id = $1 AND user_id = $2 AND reported_seconds IS NULL
            AND created_at > $4::timestamptz - make_interval(hours => $6::int)
          RETURNING id
       )
       SELECT id FROM updated`,
      [
        input.sessionId,
        input.userId,
        Math.max(0, Math.round(input.seconds)),
        input.now,
        VOICE_REPORT_SLACK_SECONDS,
        VOICE_REPORT_MAX_AGE_HOURS,
      ],
    )
    if (updated.length > 0) return 'UPDATED'
    const known = await db.query<unknown[]>(
      `SELECT 1 FROM dictation_voice_sessions WHERE id = $1 AND user_id = $2`,
      [input.sessionId, input.userId],
    )
    return known.length > 0 ? 'IGNORED' : 'UNKNOWN'
  }

  /** Deepgram gab keinen Token: die Reservierung zählt nichts. */
  async release(db: Db, sessionId: string): Promise<void> {
    await db.query(
      `UPDATE dictation_voice_sessions
          SET reported_seconds = 0, reported_at = now()
        WHERE id = $1 AND reported_seconds IS NULL`,
      [sessionId],
    )
  }
}
