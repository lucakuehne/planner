import { Injectable, NotFoundException } from '@nestjs/common'
import type {
  BriefingPayload,
  MarkAllReadResultDto,
  NotificationDto,
  NotificationFilter,
  NotificationKind,
  NotificationLink,
  NotificationLinkType,
  NotificationPageDto,
  UnreadCountDto,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import type { AuthContext } from '../auth/auth-context'
import { RealtimeService } from '../realtime/realtime.service'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Der Zeitteil eines Cursors — auf die Mikrosekunde, wie Postgres ihn speichert. */
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/

/** Was eine neue Benachrichtigung braucht. */
export interface NewNotification {
  userId: string
  workspaceId: string
  kind: NotificationKind
  title: string
  body?: string | null
  link?: NotificationLink | null
  briefing?: BriefingPayload | null
  /** Macht sie einmalig — dieselbe Erinnerung, dasselbe Briefing entsteht nur einmal. */
  dedupeKey: string
}

/** Eine eben angelegte Benachrichtigung — für die Live-Meldung nach dem Commit. */
export interface CreatedNotification {
  id: string
  userId: string
  workspaceId: string
}

interface NotificationRow {
  id: string
  kind: NotificationKind
  title: string
  body: string | null
  /** Auch `SHIPMENT` (Sendung überfällig). */
  link_entity_type: NotificationLinkType | null
  link_entity_id: string | null
  briefing: BriefingPayload | null
  read_at: Date | null
  created_at: Date
  created_cursor: string
}

/**
 * Das Benachrichtigungszentrum.
 *
 * **Immer gefiltert auf `user_id = ich`.** Eine Benachrichtigung gehört genau
 * einer Person; eine geratene Id eines anderen ist schlicht nicht da (404).
 *
 * Anlegen geht in zwei Schritten: `insert` in der Transaktion dessen, was sie
 * auslöst (eine zurückgerollte Regel hinterlässt keinen Hinweis), `announce`
 * nach dem Commit an die offenen Tabs.
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly realtime: RealtimeService,
  ) {}

  /**
   * Legt eine Benachrichtigung an — oder nichts, wenn es sie schon gibt.
   *
   * `null` heisst: gab es schon (derselbe `dedupeKey`). Das ist der Normalfall,
   * wenn der Sucher jede Minute nachsieht.
   */
  async insert(
    input: NewNotification,
    db: Pick<EntityManager, 'query'> = this.dataSource,
  ): Promise<CreatedNotification | null> {
    const rows = await db.query<Array<{ id: string }>>(
      `INSERT INTO notifications (
         user_id, workspace_id, kind, title, body, link_entity_type, link_entity_id, briefing,
         dedupe_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
       ON CONFLICT (user_id, dedupe_key) DO NOTHING
       RETURNING id`,
      [
        input.userId,
        input.workspaceId,
        input.kind,
        input.title.trim().slice(0, 300) || 'Benachrichtigung',
        input.body ?? null,
        input.link?.entityType ?? null,
        input.link?.entityId ?? null,
        input.briefing ? JSON.stringify(input.briefing) : null,
        input.dedupeKey,
      ],
    )
    const id = rows[0]?.id
    return id ? { id, userId: input.userId, workspaceId: input.workspaceId } : null
  }

  /** Nach dem Commit: jeder Empfänger erfährt von seiner neuen Benachrichtigung — nur er. */
  async announce(created: readonly CreatedNotification[]): Promise<void> {
    for (const notification of created) {
      await this.realtime.publishTo({
        userIds: [notification.userId],
        event: {
          entity_type: 'NOTIFICATION',
          entity_id: notification.id,
          op: 'created',
          workspace_id: notification.workspaceId,
        },
      })
    }
  }

  /** Anlegen und melden in einem — für Aufrufer ohne eigene Transaktion. */
  async create(input: NewNotification): Promise<CreatedNotification | null> {
    const created = await this.insert(input)
    if (created) await this.announce([created])
    return created
  }

  async list(ctx: AuthContext, filter: NotificationFilter): Promise<NotificationPageDto> {
    const limit = filter.limit ?? 30
    const params: unknown[] = [ctx.userId]
    const where = ['n.user_id = $1']
    if (filter.unread === 'true') where.push('n.read_at IS NULL')
    if (filter.cursor) {
      const [at, id] = filter.cursor.split('|')
      if (at && id && CURSOR_TIME.test(at) && UUID.test(id)) {
        params.push(at, id)
        where.push(`(n.created_at, n.id) < ($${params.length - 1}::timestamptz, $${params.length})`)
      }
    }
    const rows = await this.dataSource.query<NotificationRow[]>(
      `${SELECT} WHERE ${where.join(' AND ')}
        ORDER BY n.created_at DESC, n.id DESC LIMIT ${limit + 1}`,
      params,
    )
    const page = rows.slice(0, limit)
    const last = page.at(-1)
    return {
      items: page.map(toDto),
      nextCursor: rows.length > limit && last ? `${last.created_cursor}|${last.id}` : null,
    }
  }

  async unreadCount(ctx: AuthContext): Promise<UnreadCountDto> {
    const [row] = await this.dataSource.query<Array<{ n: string }>>(
      `SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL`,
      [ctx.userId],
    )
    return { unread: Number(row?.n ?? 0) }
  }

  async markRead(ctx: AuthContext, id: string): Promise<NotificationDto> {
    const [rows] = await this.dataSource.query<[Array<{ workspace_id: string }>, number]>(
      `UPDATE notifications SET read_at = COALESCE(read_at, now())
        WHERE id = $1 AND user_id = $2
      RETURNING workspace_id`,
      [id, ctx.userId],
    )
    const row = rows[0]
    if (!row) throw new NotFoundException('Diese Benachrichtigung gibt es nicht.')
    await this.announceRead(ctx, id, row.workspace_id)
    return this.get(ctx, id)
  }

  async markAllRead(ctx: AuthContext): Promise<MarkAllReadResultDto> {
    const [, marked] = await this.dataSource.query<[unknown[], number]>(
      `UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`,
      [ctx.userId],
    )
    if (marked > 0) await this.announceRead(ctx, 'all', ctx.workspaceId)
    return { marked }
  }

  /**
   * Räumt alte Benachrichtigungen weg.
   *
   * Erst nach 90 Tagen: der Sucher sieht höchstens einen Tag zurück, eine so
   * alte Erinnerung entsteht also nie neu.
   */
  async prune(): Promise<number> {
    const [, removed] = await this.dataSource.query<[unknown[], number]>(
      `DELETE FROM notifications WHERE created_at < now() - interval '90 days'`,
    )
    return removed
  }

  async get(ctx: AuthContext, id: string): Promise<NotificationDto> {
    const rows = await this.dataSource.query<NotificationRow[]>(
      `${SELECT} WHERE n.id = $1 AND n.user_id = $2`,
      [id, ctx.userId],
    )
    if (!rows[0]) throw new NotFoundException('Diese Benachrichtigung gibt es nicht.')
    return toDto(rows[0])
  }

  /** Abzeichen in den anderen Tabs derselben Person nachführen. */
  private async announceRead(ctx: AuthContext, id: string, workspaceId: string): Promise<void> {
    await this.realtime.publishTo({
      userIds: [ctx.userId],
      event: {
        entity_type: 'NOTIFICATION',
        entity_id: id,
        op: 'updated',
        workspace_id: workspaceId,
      },
    })
  }
}

const SELECT = `
  SELECT n.id, n.kind, n.title, n.body, n.link_entity_type, n.link_entity_id, n.briefing,
         n.read_at, n.created_at,
         to_char(n.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_cursor
    FROM notifications n`

function toDto(row: NotificationRow): NotificationDto {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    link:
      row.link_entity_type && row.link_entity_id
        ? { entityType: row.link_entity_type, entityId: row.link_entity_id }
        : null,
    briefing: row.briefing,
    readAt: row.read_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  }
}
