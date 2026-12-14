import { Injectable, Logger } from '@nestjs/common'
import {
  DICTATION_RESULT_TTL_HOURS,
  dictationResultPayloadSchema,
  type DictationResultPayload,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'

/**
 * Ergebnisse der Läufe, 24 Stunden abholbar (`docs/spec-diktat.md`, 1.3, 4.6, 4.11).
 *
 * Gelesen wird nur mit `parse_id`, eigenem Mandanten und `expires_at > now()`.
 * Der Aufräumauftrag (`jobs.service.ts`, stündlich) löscht Abgelaufenes;
 * `dictation_runs` und `dictation_entries` bleiben.
 */
@Injectable()
export class DictationResultsService {
  private readonly logger = new Logger('Diktat')

  constructor(private readonly dataSource: DataSource) {}

  /** Einfügen mit `expires_at = now() + interval '24 hours'`, in der Transaktion des Aufrufers. */
  async save(
    manager: EntityManager,
    row: { parseId: string; workspaceId: string; userId: string; payload: DictationResultPayload },
  ): Promise<void> {
    await manager.query(
      `INSERT INTO dictation_results (parse_id, workspace_id, user_id, expires_at, payload)
       VALUES ($1, $2, $3, now() + make_interval(hours => $4), $5::jsonb)`,
      [
        row.parseId,
        row.workspaceId,
        row.userId,
        DICTATION_RESULT_TTL_HOURS,
        JSON.stringify(row.payload),
      ],
    )
  }

  /** `null` bei fremdem Mandanten, fehlend, abgelaufen oder unlesbar. */
  async read(workspaceId: string, parseId: string): Promise<DictationResultPayload | null> {
    const rows = await this.dataSource.query<Array<{ payload: unknown }>>(
      `SELECT payload FROM dictation_results
        WHERE parse_id = $1 AND workspace_id = $2 AND expires_at > now()`,
      [parseId, workspaceId],
    )
    const row = rows[0]
    if (!row) return null
    const parsed = dictationResultPayloadSchema.safeParse(row.payload)
    if (!parsed.success) {
      // Nur die Anzahl; die Issues enthielten Inhalte des Diktats.
      this.logger.warn(
        `Gespeichertes Ergebnis unlesbar (${parsed.error.issues.length} Abweichungen), gilt als verloren.`,
      )
      return null
    }
    return parsed.data
  }

  /**
   * `DELETE … WHERE expires_at < now()`; liefert die Anzahl. Dazu die
   * Rückgängig-Angaben von Änderungen nach 24 Stunden (`undo = NULL`,
   * `docs/spec-diktat-aendern.md`, 12.4); die Zeilen bleiben für die
   * Idempotenz.
   */
  async purgeExpired(): Promise<number> {
    const rows = await this.dataSource.query<Array<{ n: number }>>(
      `WITH gone AS (DELETE FROM dictation_results WHERE expires_at < now() RETURNING 1)
       SELECT count(*)::int AS n FROM gone`,
    )
    await this.dataSource.query(
      `UPDATE dictation_changes SET undo = NULL
        WHERE undo IS NOT NULL AND undo_expires_at < now()`,
    )
    return rows[0]?.n ?? 0
  }
}
