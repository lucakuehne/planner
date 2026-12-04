import { Injectable, Logger, type OnModuleInit } from '@nestjs/common'
import type { RealtimeEvent } from '@planner/shared'
import { DataSource } from 'typeorm'
import { ChangeFeedService, type RealtimeNotice } from '../activity/change-feed.service'
import { RealtimeBus, type BusMessage } from './realtime-bus.service'
import { SseRegistryService } from './sse-registry.service'

/**
 * Verbindet die Naht mit den Live-Verbindungen.
 *
 * Nach jedem Commit meldet der `ChangeFeedService`, was sich geändert hat.
 * Hier wird daraus: wer darf es sehen (die Mitglieder des Mandanten), und
 * ab auf den Bus. Jeder
 * Prozess hört den Bus und stellt seinen eigenen Verbindungen zu.
 *
 * **Veröffentlicht wird nur aus den Diensten nach dem Commit** — nie über
 * einen TypeORM-Subscriber: der feuerte auch bei Migrationen und Seeds und
 * kennte den Anfragekontext nicht.
 */
@Injectable()
export class RealtimeService implements OnModuleInit {
  private readonly logger = new Logger('Echtzeit')

  constructor(
    private readonly dataSource: DataSource,
    private readonly changeFeed: ChangeFeedService,
    private readonly bus: RealtimeBus,
    private readonly registry: SseRegistryService,
  ) {}

  /*
   * Beide Wege laufen nach dem Commit und ohne, dass jemand auf sie wartet.
   * Eine abgelehnte Promise ohne Abnehmer beendete den ganzen Prozess — für
   * einen verlorenen Live-Zeiger, der schlimmstenfalls einen Klick kostet.
   */
  onModuleInit(): void {
    this.changeFeed.onRealtime(
      (notices) =>
        void this.publishNotices(notices).catch((error: unknown) =>
          this.logger.warn(`Live-Meldung verloren: ${String(error)}`),
        ),
    )
    this.bus.onMessage((message) => this.receive(message))
  }

  /** Veröffentlicht ein Ereignis an alle Mitglieder des Mandanten. */
  async publish(event: RealtimeEvent): Promise<void> {
    await this.bus.publish({ userIds: await this.audience(event.workspace_id), event })
  }

  /** Veröffentlicht an bestimmte Benutzer — für Aufträge, die genau einem gelten. */
  async publishTo(message: BusMessage): Promise<void> {
    await this.bus.publish(message)
  }

  private async publishNotices(notices: readonly RealtimeNotice[]): Promise<void> {
    // Mehrere Meldungen zum selben Objekt in einem Vorgang sind für den
    // Client ein einziges „neu laden".
    const seen = new Set<string>()
    for (const notice of notices) {
      const key = `${notice.event.entity_type}:${notice.event.entity_id}:${notice.event.op}`
      if (seen.has(key)) continue
      seen.add(key)
      if (notice.userIds) await this.publishTo({ userIds: notice.userIds, event: notice.event })
      else await this.publish(notice.event)
    }
  }

  private receive(message: BusMessage): void {
    if (message.event.entity_type === 'PENDING_CONFIRMATION' && message.event.op === 'offered') {
      // Scheitert das Beanspruchen, bleibt der Vorschlag offen und wartet in
      // „Zu bestätigen" — kein Grund, den Prozess zu beenden.
      void this.offer(message).catch((error: unknown) =>
        this.logger.warn(`Vorschlag nicht vorgelegt: ${String(error)}`),
      )
      return
    }
    this.registry.deliver(message.userIds, message.event)
  }

  /**
   * OPEN → OFFERED: einen Vorschlag genau einem Tab vorlegen.
   *
   * Jeder Prozess, der eine Sitzung dieser Person hält, versucht es; das
   * `WHERE status = 'OPEN'` ist die Entscheidung — genau ein Gewinner, ohne
   * Sperre. Der Tab, aus dem die Änderung kam, bekommt einen Vorsprung.
   * Findet sich niemand, bleibt der Vorschlag offen und wartet in der Liste:
   * ein verlorenes Ereignis kostet einen Klick, nie einen Termin.
   */
  private async offer(message: BusMessage): Promise<void> {
    const userId = message.userIds[0]
    if (!userId) return
    const local = this.registry.sessionsOf(userId, message.event.workspace_id)
    // Liste und Abzeichen in allen Tabs — ohne Sitzung, ohne Dialog.
    this.registry.deliver([userId], message.event)
    if (local.length === 0) return

    const preferred =
      message.preferredSessionId && local.includes(message.preferredSessionId)
        ? message.preferredSessionId
        : null
    if (!preferred) await new Promise((resolve) => setTimeout(resolve, 300))
    // Nach dem Warten neu nachsehen: der Tab von vorhin kann inzwischen zu sein.
    const alive = this.registry.sessionsOf(userId, message.event.workspace_id)
    const sessionId = preferred && alive.includes(preferred) ? preferred : alive[alive.length - 1]
    if (!sessionId) return

    const [claimed] = await this.dataSource.query<[Array<{ id: string }>, number]>(
      `UPDATE pending_confirmations
          SET status = 'OFFERED', offered_session_id = $2, offered_at = now(), updated_at = now()
        WHERE id = $1 AND user_id = $3 AND status = 'OPEN'
      RETURNING id`,
      [message.event.entity_id, sessionId, userId],
    )
    if (claimed.length === 0) return
    const delivered = this.registry.deliverTo(sessionId, userId, {
      ...message.event,
      session_id: sessionId,
    })
    // Schloss der Tab genau jetzt, zurück auf OPEN — sonst hinge der
    // Vorschlag zehn Minuten als „angeboten" an einer toten Sitzung.
    if (!delivered) {
      await this.dataSource.query(
        `UPDATE pending_confirmations
            SET status = 'OPEN', offered_session_id = NULL, offered_at = NULL, updated_at = now()
          WHERE id = $1 AND status = 'OFFERED' AND offered_session_id = $2`,
        [message.event.entity_id, sessionId],
      )
    }
  }

  /** Wer ein Objekt dieses Mandanten sehen darf: seine Mitglieder. */
  private async audience(workspaceId: string): Promise<string[]> {
    const rows = await this.dataSource.query<Array<{ user_id: string }>>(
      `SELECT user_id FROM workspace_members WHERE workspace_id = $1`,
      [workspaceId],
    )
    return rows.map((row) => row.user_id)
  }
}
