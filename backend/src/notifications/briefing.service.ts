import { Injectable, Logger } from '@nestjs/common'
import {
  APP_TIMEZONE,
  composeBriefing,
  isReadyOn,
  wallClockOf,
  type PlainDate,
} from '@planner/shared'
import { DataSource } from 'typeorm'
import { CalendarService } from '../calendar/calendar.service'
import { NotificationsService, type CreatedNotification } from './notifications.service'

/**
 * So lange nach der eingestellten Stunde entsteht das Briefing noch. War der
 * Server morgens nicht erreichbar, kommt es am Vormittag nach — am Abend nicht
 * mehr: dann ist es kein Briefing, sondern ein Rückblick.
 */
export const BRIEFING_CATCH_UP_HOURS = 6

/**
 * Das Morgen-Briefing: einmal am Tag, ab der eingestellten Stunde.
 *
 * Nur für wer es eingeschaltet hat. Der Inhalt ist derselbe wie die
 * Heute-Ansicht — Termine, Fälliges, Bereites, Überfälliges, Auslastung, Besorgen —,
 * festgehalten zum Zeitpunkt des Erstellens. Was dann noch wartet, fehlt. Einmal je Tag sorgt der Schlüssel
 * `briefing:<Datum>` am Zentrum.
 */
@Injectable()
export class BriefingService {
  private readonly logger = new Logger('Briefing')

  constructor(
    private readonly dataSource: DataSource,
    private readonly calendar: CalendarService,
    private readonly notifications: NotificationsService,
  ) {}

  async scan(now: Date = new Date()): Promise<CreatedNotification[]> {
    // Der eigene Arbeitsbereich jeder Person — der älteste, in dem sie Mitglied ist.
    const users = await this.dataSource.query<
      Array<{
        user_id: string
        briefing_hour: number
        workspace_id: string
        timezone: string | null
      }>
    >(
      `SELECT us.user_id, us.briefing_hour, w.id AS workspace_id, w.timezone
         FROM user_settings us
         JOIN users u ON u.id = us.user_id AND u.deleted_at IS NULL
         JOIN LATERAL (
           SELECT wm.workspace_id FROM workspace_members wm
            WHERE wm.user_id = us.user_id
            ORDER BY wm.created_at, wm.id LIMIT 1
         ) own ON true
         JOIN workspaces w ON w.id = own.workspace_id
        WHERE us.briefing_enabled`,
    )

    const created: CreatedNotification[] = []
    for (const user of users) {
      const zone = user.timezone || APP_TIMEZONE
      const wall = wallClockOf(now, zone)
      const hoursSince = wall.hour - user.briefing_hour
      if (hoursSince < 0 || hoursSince >= BRIEFING_CATCH_UP_HOURS) continue

      const date = `${wall.year}-${pad(wall.month)}-${pad(wall.day)}` as PlainDate
      const dedupeKey = `briefing:${date}`
      const [exists] = await this.dataSource.query<Array<{ ok: boolean }>>(
        `SELECT EXISTS (SELECT 1 FROM notifications WHERE user_id = $1 AND dedupe_key = $2) AS ok`,
        [user.user_id, dedupeKey],
      )
      if (exists?.ok) continue

      try {
        const today = await this.calendar.today(
          { userId: user.user_id, workspaceId: user.workspace_id },
          date,
        )
        const listed = new Set(
          [...today.dueTasks, ...today.overdueTasks].map((task) => task.taskId),
        )
        const briefing = composeBriefing(
          {
            date,
            events: today.events.map((event) => ({
              id: event.id,
              title: event.title,
              startsAt: event.startsAt,
              isAllDay: event.isAllDay,
            })),
            dueTasks: today.dueTasks,
            readyTasks: today.stepWaits.filter(
              (wait) => isReadyOn(wait, now, date) && !listed.has(wait.taskId),
            ),
            overdueTasks: today.overdueTasks,
            capacity: today.capacity,
            // Ohne Unterdrückung: das Briefing ist eine Übersicht, auch ein
            // eingeplantes Paket gehört hinein.
            procurement: today.procurement.summary,
          },
          zone,
        )
        const notification = await this.notifications.insert({
          userId: user.user_id,
          workspaceId: user.workspace_id,
          kind: 'BRIEFING',
          title: briefing.title,
          body: briefing.body,
          briefing: briefing.payload,
          dedupeKey,
        })
        if (notification) created.push(notification)
      } catch (error) {
        // Ein Briefing, das nicht entsteht, darf die anderen nicht aufhalten.
        this.logger.warn(`Briefing für ${user.user_id} gescheitert: ${String(error)}`)
      }
    }
    await this.notifications.announce(created)
    return created
  }
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}
