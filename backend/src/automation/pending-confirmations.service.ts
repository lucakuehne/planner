import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import type {
  EventPrefill,
  PendingConfirmationDto,
  PendingCountDto,
  PendingStatus,
} from '@planner/shared'
import { DataSource } from 'typeorm'
import type { AuthContext } from '../auth/auth-context'
import { RealtimeService } from '../realtime/realtime.service'
import { PENDING_VISIBLE, sourceReadable } from './pending-visibility'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface PendingRow {
  id: string
  workspace_id: string
  run_id: string
  rule_id: string | null
  rule_name: string
  status: PendingStatus
  payload: EventPrefill
  source_entity_type: 'TASK' | 'EVENT'
  source_entity_id: string
  source_title: string | null
  completed_entity_id: string | null
  created_at: Date
  expires_at: Date
}

/**
 * „Zu bestätigen": die Termin-Vorschläge einer Person.
 *
 * **Gefiltert auf `user_id = ich` und den Mandanten der Sitzung, immer.** Ein
 * Auftrag gilt dem, der die auslösende Änderung gemacht hat. Ein geratener
 * Auftrag eines anderen bringt nichts ein: er ist schlicht nicht da (404).
 * Dasselbe, sobald die Person den Mandanten verlassen hat — siehe
 * `PENDING_VISIBLE`.
 *
 * Angelegt wird ein Termin aus einem Auftrag nicht hier, sondern über
 * `POST /events` mit `pendingConfirmationId` — in **einer** Transaktion mit
 * dem Abschluss des Auftrags. Es gibt keinen Zwischenzustand „Termin da,
 * Auftrag noch offen".
 */
@Injectable()
export class PendingConfirmationsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly realtime: RealtimeService,
  ) {}

  async list(ctx: AuthContext): Promise<PendingConfirmationDto[]> {
    const rows = await this.dataSource.query<PendingRow[]>(
      `${PENDING_SELECT} WHERE pc.user_id = $1 AND pc.workspace_id = $2
          AND pc.status IN ('OPEN', 'OFFERED')
          AND ${PENDING_VISIBLE}
        ORDER BY pc.created_at DESC`,
      [ctx.userId, ctx.workspaceId],
    )
    return rows.map(toDto)
  }

  async count(ctx: AuthContext): Promise<PendingCountDto> {
    const [row] = await this.dataSource.query<Array<{ n: string }>>(
      `SELECT count(*) AS n
         FROM pending_confirmations pc
        WHERE pc.user_id = $1 AND pc.workspace_id = $2 AND pc.status IN ('OPEN', 'OFFERED')
          AND ${PENDING_VISIBLE}`,
      [ctx.userId, ctx.workspaceId],
    )
    return { open: Number(row?.n ?? 0) }
  }

  async get(ctx: AuthContext, id: string): Promise<PendingConfirmationDto> {
    return toDto(await this.load(ctx, id))
  }

  /**
   * OFFERED → OPEN: der Dialog wurde ohne Speichern geschlossen.
   *
   * Abbrechen heisst „nicht jetzt", nicht „nie" — der Auftrag wartet wieder
   * in der Liste und kann beim nächsten Mal wieder angeboten werden.
   */
  async release(ctx: AuthContext, id: string): Promise<PendingConfirmationDto> {
    const row = await this.load(ctx, id)
    if (row.status === 'OFFERED') {
      await this.dataSource.query(
        `UPDATE pending_confirmations
            SET status = 'OPEN', offered_session_id = NULL, offered_at = NULL, updated_at = now()
          WHERE id = $1 AND status = 'OFFERED'`,
        [id],
      )
      await this.announce(row)
    }
    return this.get(ctx, id)
  }

  /** OPEN|OFFERED → DISMISSED: das „nie". */
  async dismiss(ctx: AuthContext, id: string): Promise<PendingConfirmationDto> {
    const row = await this.load(ctx, id)
    if (row.status !== 'OPEN' && row.status !== 'OFFERED') {
      throw new ConflictException('Dieser Vorschlag ist schon erledigt.')
    }
    await this.dataSource.query(
      `UPDATE pending_confirmations
          SET status = 'DISMISSED', resolved_at = now(), updated_at = now()
        WHERE id = $1 AND status IN ('OPEN', 'OFFERED')`,
      [id],
    )
    await this.announce(row)
    return this.get(ctx, id)
  }

  private async load(ctx: AuthContext, id: string): Promise<PendingRow> {
    const rows = UUID.test(id)
      ? await this.dataSource.query<PendingRow[]>(
          `${PENDING_SELECT}
            WHERE pc.id = $1 AND pc.user_id = $2 AND pc.workspace_id = $3 AND ${PENDING_VISIBLE}`,
          [id, ctx.userId, ctx.workspaceId],
        )
      : []
    const row = rows[0]
    if (!row) throw new NotFoundException('Diesen Vorschlag gibt es nicht.')
    return row
  }

  /** Liste und Abzeichen in allen Tabs der Person auffrischen. */
  private async announce(row: PendingRow): Promise<void> {
    const [owner] = await this.dataSource.query<Array<{ user_id: string }>>(
      'SELECT user_id FROM pending_confirmations WHERE id = $1',
      [row.id],
    )
    if (!owner) return
    await this.realtime.publishTo({
      userIds: [owner.user_id],
      event: {
        entity_type: 'PENDING_CONFIRMATION',
        entity_id: row.id,
        op: 'updated',
        workspace_id: row.workspace_id,
      },
    })
  }
}

const PENDING_SELECT = `
  SELECT pc.id, pc.workspace_id, pc.run_id, pc.rule_id, pc.rule_name, pc.status, pc.payload,
         pc.source_entity_type, pc.source_entity_id,
         COALESCE(st.title, se.title) AS source_title,
         pc.completed_entity_id,
         pc.created_at, pc.expires_at
    FROM pending_confirmations pc
    LEFT JOIN tasks st ON pc.source_entity_type = 'TASK' AND st.id = pc.source_entity_id
                      AND ${sourceReadable('st')}
    LEFT JOIN events se ON pc.source_entity_type = 'EVENT' AND se.id = pc.source_entity_id
                       AND ${sourceReadable('se')}`

function toDto(row: PendingRow): PendingConfirmationDto {
  return {
    id: row.id,
    runId: row.run_id,
    ruleId: row.rule_id,
    ruleName: row.rule_name,
    kind: 'CREATE_EVENT',
    status: row.status,
    prefill: row.payload,
    sourceEntityType: row.source_entity_type,
    sourceEntityId: row.source_entity_id,
    sourceEntityTitle: row.source_title,
    completedEntityId: row.completed_entity_id,
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
  }
}
