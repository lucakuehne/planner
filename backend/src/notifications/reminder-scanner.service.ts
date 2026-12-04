import { Injectable } from '@nestjs/common'
import {
  addCalendarOffset,
  APP_TIMEZONE,
  describeDeadlineWhen,
  describeReminderWhen,
  eventReminderAnchor,
  expandSeries,
  instanceKeyOf,
  REMINDER_DAY_TIME,
  reminderFireAt,
  resolveWallClock,
  SHIPMENT_OVERDUE_DAYS,
  shipmentEventDate,
  taskReminderAnchor,
  WEEKDAY_SHORT_DE,
  type EventPrototype,
  type NotificationLink,
  type PlainDate,
} from '@planner/shared'
import { DataSource } from 'typeorm'
import type { EventRow } from '../events/events.service'
import {
  RecurrenceReadService,
  SERIES_SELECT,
  toExceptionLike,
  toSeriesLike,
  type SeriesRow,
} from '../recurrence/recurrence-read.service'
import { NotificationsService, type CreatedNotification } from './notifications.service'

/** So weit sieht der Sucher zurück — was länger verpasst ist, ist keine Erinnerung mehr. */
export const REMINDER_CATCH_UP_MS = 24 * 60 * 60_000
/** Rand für die Vorauswahl in SQL: ganztägige Bezugspunkte (9:00) und Zeitumstellung. */
const MARGIN = `interval '2 days'`

interface Due {
  workspaceId: string
  assigneeUserId: string | null
  title: string
  body: string
  link: NotificationLink
  dedupeKey: string
}

/**
 * Der minütliche Sucher der Erinnerungen.
 *
 * Er sucht, was **in den letzten 24 Stunden fällig wurde** und noch keine
 * Benachrichtigung hat — der eindeutige Schlüssel am Zentrum macht jede
 * Erinnerung einmalig, wie oft er auch nachsieht. Was nach einem Ausfall
 * verpasst ist, kommt nach; eine Erinnerung an einen Termin, der schon
 * vorbei ist, kommt nicht mehr.
 *
 * Vier Quellen: Termine mit eigenen Erinnerungen, **Serien** (ihre
 * Erinnerungen gelten für jede gerechnete Instanz), Aufgaben mit einer
 * Erinnerung vor der Deadline und **überfällige Sendungen**. Erledigte
 * Aufgaben und abgesagte Termine erinnern nicht.
 *
 * Empfänger ist die zuständige Person, solange sie Mitglied des Mandanten
 * ist — sonst alle Mitglieder des Mandanten, dem das Objekt gehört.
 */
@Injectable()
export class ReminderScanner {
  constructor(
    private readonly dataSource: DataSource,
    private readonly notifications: NotificationsService,
    private readonly recurrence: RecurrenceReadService,
  ) {}

  async scan(now: Date = new Date()): Promise<CreatedNotification[]> {
    const from = new Date(now.getTime() - REMINDER_CATCH_UP_MS)
    const zones = await this.zones()
    const due = [
      ...(await this.eventRows(now, from, zones)),
      ...(await this.seriesInstances(now, from, zones)),
      ...(await this.tasks(now, from, zones)),
      ...(await this.overdueShipments(now, from, zones)),
    ]

    const created: CreatedNotification[] = []
    const audiences = new Map<string, string[]>()
    for (const item of due) {
      const key = `${item.workspaceId}|${item.assigneeUserId ?? ''}`
      let recipients = audiences.get(key)
      if (!recipients) {
        recipients = await this.recipients(item)
        audiences.set(key, recipients)
      }
      for (const userId of recipients) {
        const notification = await this.notifications.insert({
          userId,
          workspaceId: item.workspaceId,
          kind: 'REMINDER',
          title: item.title,
          body: item.body,
          link: item.link,
          dedupeKey: item.dedupeKey,
        })
        if (notification) created.push(notification)
      }
    }
    await this.notifications.announce(created)
    return created
  }

  /** Termine mit eigenen Erinnerungen — Einzeltermine und Ausweichzeilen. */
  private async eventRows(now: Date, from: Date, zones: Map<string, string>): Promise<Due[]> {
    const rows = await this.dataSource.query<
      Array<
        Pick<
          EventRow,
          | 'id'
          | 'workspace_id'
          | 'title'
          | 'starts_at'
          | 'ends_at'
          | 'is_all_day'
          | 'assignee_user_id'
          | 'series_id'
          | 'series_occurrence_start'
        > & { offset_minutes: number }
      >
    >(
      `SELECT e.id, e.workspace_id, e.title, e.starts_at, e.ends_at, e.is_all_day,
              e.assignee_user_id, e.series_id, e.series_occurrence_start, r.offset_minutes
         FROM reminders r
         JOIN events e ON e.id = r.event_id
        WHERE e.deleted_at IS NULL
          AND e.event_status NOT IN ('COMPLETED', 'NOT_COMPLETED')
          AND e.ends_at > $1
          AND e.starts_at - r.offset_minutes * interval '1 minute' BETWEEN $2::timestamptz - ${MARGIN}
                                                                      AND $1::timestamptz + ${MARGIN}`,
      [now, from],
    )

    const due: Due[] = []
    for (const row of rows) {
      const zone = zones.get(row.workspace_id) ?? APP_TIMEZONE
      const anchor = eventReminderAnchor(
        { startsAt: row.starts_at, isAllDay: row.is_all_day },
        zone,
      )
      const fireAt = reminderFireAt(anchor, row.offset_minutes, zone)
      if (fireAt < from || fireAt > now) continue
      // Eine Ausweichzeile trägt die Adresse ihrer Instanz — derselbe Schlüssel
      // wie vor dem Abweichen, sonst erinnerte sie ein zweites Mal.
      const address =
        row.series_id && row.series_occurrence_start
          ? instanceKeyOf(row.series_id, row.series_occurrence_start)
          : row.id
      due.push({
        workspaceId: row.workspace_id,
        assigneeUserId: row.assignee_user_id,
        title: row.title,
        body: describeReminderWhen(
          { startsAt: row.starts_at, isAllDay: row.is_all_day },
          now,
          zone,
        ),
        link: { entityType: 'EVENT', entityId: address },
        dedupeKey: `reminder:event:${address}:${row.offset_minutes}:${fireAt.toISOString()}`,
      })
    }
    return due
  }

  /**
   * Die gerechneten Instanzen von Serien mit Erinnerungen.
   *
   * Instanzen mit eigener Zeile übernimmt `eventRows` — sie haben seit dem
   * Abweichen ihre eigenen Erinnerungen.
   */
  private async seriesInstances(now: Date, from: Date, zones: Map<string, string>): Promise<Due[]> {
    const series = await this.dataSource.query<SeriesRow[]>(
      `SELECT ${SERIES_SELECT}
         FROM recurrence_series s
        WHERE s.entity_type = 'EVENT'
          AND (s.ends_at IS NULL OR s.ends_at > $1)
          AND EXISTS (SELECT 1 FROM reminders r WHERE r.series_id = s.id)`,
      [from],
    )
    if (series.length === 0) return []

    const ids = series.map((row) => row.id)
    const [exceptionRows, overrideRows] = await Promise.all([
      this.recurrence.exceptionsFor(ids),
      this.recurrence.overrideRowsFor(ids),
    ])
    const overrides = new Map(overrideRows.map((row) => [row.id, row]))
    const exceptions = exceptionRows.map((row) => toExceptionLike(row, overrides))

    const due: Due[] = []
    for (const row of series) {
      const offsets = row.reminder_offsets ?? []
      if (offsets.length === 0) continue
      const zone = zones.get(row.workspace_id) ?? APP_TIMEZONE
      const proto = row.prototype as EventPrototype
      const longest = Math.max(...offsets)
      // Beginne, deren Erinnerung ins Fenster fallen kann — mit Rand für den
      // 9-Uhr-Bezug ganztägiger Instanzen und die Zeitumstellung.
      const window = {
        from: new Date(from.getTime() - 2 * 86_400_000),
        to: new Date(now.getTime() + (longest + 3 * 1440) * 60_000),
      }
      const expansion = expandSeries(toSeriesLike(row), exceptions, window, now)
      for (const occurrence of expansion.occurrences) {
        if (occurrence.isOverridden || occurrence.endsAt <= now) continue
        const anchor = eventReminderAnchor(
          { startsAt: occurrence.startsAt, isAllDay: proto.isAllDay },
          zone,
        )
        for (const offset of offsets) {
          const fireAt = reminderFireAt(anchor, offset, zone)
          if (fireAt < from || fireAt > now) continue
          due.push({
            workspaceId: row.workspace_id,
            assigneeUserId: proto.assigneeUserId,
            title: proto.title,
            body: describeReminderWhen(
              { startsAt: occurrence.startsAt, isAllDay: proto.isAllDay },
              now,
              zone,
            ),
            link: { entityType: 'EVENT', entityId: occurrence.instanceKey },
            dedupeKey: `reminder:event:${occurrence.instanceKey}:${offset}:${fireAt.toISOString()}`,
          })
        }
      }
    }
    return due
  }

  /** Aufgaben mit einer Erinnerung vor der Deadline — nur offene. */
  private async tasks(now: Date, from: Date, zones: Map<string, string>): Promise<Due[]> {
    const rows = await this.dataSource.query<
      Array<{
        id: string
        workspace_id: string
        title: string
        latest_end_at: Date
        reminder_offset_minutes: number
        assignee_user_id: string | null
      }>
    >(
      `SELECT t.id, t.workspace_id, t.title, t.latest_end_at,
              t.reminder_offset_minutes, t.assignee_user_id
         FROM tasks t
         JOIN statuses s ON s.id = t.status_id
        WHERE t.deleted_at IS NULL
          AND t.reminder_offset_minutes IS NOT NULL
          AND t.latest_end_at > $1
          AND s.category NOT IN ('DONE', 'CANCELLED')
          AND t.latest_end_at - t.reminder_offset_minutes * interval '1 minute'
                BETWEEN $2::timestamptz - ${MARGIN} AND $1::timestamptz + ${MARGIN}`,
      [now, from],
    )

    const due: Due[] = []
    for (const row of rows) {
      const zone = zones.get(row.workspace_id) ?? APP_TIMEZONE
      const fireAt = reminderFireAt(
        taskReminderAnchor(row.latest_end_at, zone),
        row.reminder_offset_minutes,
        zone,
      )
      if (fireAt < from || fireAt > now) continue
      due.push({
        workspaceId: row.workspace_id,
        assigneeUserId: row.assignee_user_id,
        title: row.title,
        body: describeDeadlineWhen(row.latest_end_at, now, zone),
        link: { entityType: 'TASK', entityId: row.id },
        dedupeKey: `reminder:task:${row.id}:${row.reminder_offset_minutes}:${fireAt.toISOString()}`,
      })
    }
    return due
  }

  /**
   * Sendungen, die überfällig werden: erwartet, nicht bereit, nicht erhalten
   * — und der erwartete Tag ist {@link SHIPMENT_OVERDUE_DAYS} Tage her.
   *
   * Der Tag ist der des Lieferfensters (wenn der Termin nicht gelöscht ist),
   * sonst `expected_on` — dieselbe Regel wie `shipmentDate`. Erinnert wird um
   * 9:00 des dritten Tages danach, wie bei ganztägigen Terminen.
   *
   * Der Schlüssel trägt den Tag: einmal je erwartetem Tag. Wird das Datum
   * verschoben, darf die Nachfrage erneut kommen — es ist dann eine neue
   * Verspätung. Sendungen haben keine zuständige Person; es erfahren alle
   * Mitglieder davon.
   */
  private async overdueShipments(
    now: Date,
    from: Date,
    zones: Map<string, string>,
  ): Promise<Due[]> {
    const rows = await this.dataSource.query<
      Array<{
        id: string
        workspace_id: string
        title: string
        expected_on: string | null
        event_is_all_day: boolean | null
        event_start_date: string | null
        event_starts_at: Date | null
      }>
    >(
      // Grob vorfiltern (Tag etwa drei Tage vor der Erinnerung, mit Rand für
      // Zonen und Umstellung), genau rechnet danach `resolveWallClock`.
      `SELECT s.id, s.workspace_id, s.title, s.expected_on,
              e.is_all_day AS event_is_all_day, e.start_date AS event_start_date,
              e.starts_at AS event_starts_at
         FROM shipments s
         LEFT JOIN events e ON e.id = s.event_id AND e.deleted_at IS NULL
        WHERE s.deleted_at IS NULL
          AND s.direction = 'IN'
          AND s.done_at IS NULL
          AND s.ready_at IS NULL
          AND COALESCE(e.starts_at, s.expected_on::timestamptz)
                BETWEEN $2::timestamptz - interval '6 days' AND $1::timestamptz`,
      [now, from],
    )

    const due: Due[] = []
    for (const row of rows) {
      const zone = zones.get(row.workspace_id) ?? APP_TIMEZONE
      const day =
        (row.event_starts_at
          ? shipmentEventDate(
              {
                isAllDay: row.event_is_all_day ?? false,
                startDate: row.event_start_date as PlainDate | null,
                startsAt: row.event_starts_at,
              },
              zone,
            )
          : null) ?? (row.expected_on as PlainDate | null)
      if (!day) continue
      const fireAt = overdueFireAt(day, zone)
      if (fireAt < from || fireAt > now) continue
      due.push({
        workspaceId: row.workspace_id,
        assigneeUserId: null,
        title: `Sendung überfällig: ${row.title}`,
        body: `Erwartet am ${describePlainDay(day)} – nachfragen?`,
        link: { entityType: 'SHIPMENT', entityId: row.id },
        dedupeKey: `shipment-overdue:${row.id}:${day}`,
      })
    }
    return due
  }

  /**
   * Wer erinnert wird: die zuständige Person, solange sie Mitglied des
   * Mandanten ist — sonst alle Mitglieder des Mandanten, dem das Objekt gehört.
   */
  private async recipients(item: Due): Promise<string[]> {
    if (item.assigneeUserId) {
      const [row] = await this.dataSource.query<Array<{ ok: boolean }>>(
        `SELECT EXISTS (SELECT 1 FROM workspace_members
                         WHERE workspace_id = $1 AND user_id = $2) AS ok`,
        [item.workspaceId, item.assigneeUserId],
      )
      if (row?.ok) return [item.assigneeUserId]
    }
    const rows = await this.dataSource.query<Array<{ user_id: string }>>(
      `SELECT user_id FROM workspace_members WHERE workspace_id = $1`,
      [item.workspaceId],
    )
    return rows.map((row) => row.user_id)
  }

  private async zones(): Promise<Map<string, string>> {
    const rows = await this.dataSource.query<Array<{ id: string; timezone: string | null }>>(
      `SELECT id, timezone FROM workspaces`,
    )
    return new Map(rows.map((row) => [row.id, row.timezone || APP_TIMEZONE]))
  }
}

/** Der erwartete Tag plus die Karenz, um 9:00 auf der Wanduhr der Zone. */
function overdueFireAt(day: PlainDate, zone: string): Date {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  const wall = addCalendarOffset(
    { year, month, day: date, ...REMINDER_DAY_TIME },
    SHIPMENT_OVERDUE_DAYS,
    'DAY',
  )
  return resolveWallClock(wall, zone)
}

/** «Do, 03.12.» — ein reines Kalenderdatum, ohne Umweg über eine Zone. */
function describePlainDay(day: PlainDate): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  // getUTCDay: 0 = So; die Kürzel beginnen beim Montag.
  const weekday = WEEKDAY_SHORT_DE[(new Date(Date.UTC(year, month - 1, date)).getUTCDay() + 6) % 7]
  return `${weekday}, ${String(date).padStart(2, '0')}.${String(month).padStart(2, '0')}.`
}
