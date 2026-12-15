import { Injectable } from '@nestjs/common'
import {
  COMPLETENESS_QUEUE_MAX,
  nextOccurrences,
  normalizeNotNeeded,
  type CalendarUnit,
  type CompletenessEntryDto,
  type CompletenessField,
  type CompletenessPlaceDto,
  type CompletenessQueueDto,
  type CompletenessSummaryDto,
  type ShopKind,
} from '@planner/shared'
import { DataSource, In } from 'typeorm'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService } from '../common/access-scope.service'
import { RecurrenceSeries } from '../recurrence/recurrence-series.entity'
import { RecurrenceWriteService, toSeriesLike } from '../recurrence/recurrence-write.service'
import { loadTaskPlaces } from '../tasks/task-places'
import {
  EVENT_INCOMPLETE,
  EVENT_SERIES_INCOMPLETE,
  ITEM_INCOMPLETE,
  TASK_FROM,
  TASK_MISSING_COLUMNS,
} from './completeness-sql'

/** Wie weit voraus Termine im Durchgang zuerst kommen (2.3, Entscheid 10). */
const SOON_DAYS = 14
/** Aufgaben, die so frisch sind, kommen vor den übrigen («die weisst du noch am besten»). */
const RECENT_DAYS = 7
const DAY_MS = 86_400_000

interface TaskQueueRow {
  id: string
  title: string
  series_id: string | null
  created_at: Date
  earliest_start_at: Date | null
  latest_end_at: Date | null
  estimated_duration_minutes: number | null
  not_needed: string[]
  shop_id: string | null
  shop_name: string | null
  shop_kind: ShopKind | null
  shop_deleted: boolean | null
  after_completion_count: number | null
  after_completion_unit: CalendarUnit | null
  deadline_locked: boolean
  missing_duration: boolean
  missing_deadline: boolean
  missing_place: boolean
}

interface EventQueueRow {
  id: string
  title: string
  starts_at: Date
  created_at: Date
  not_needed: string[]
}

interface ItemQueueRow {
  id: string
  name: string
  created_at: Date
  listed_at: Date
  not_needed: string[]
}

/**
 * Vervollständigen (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 6.5,
 * Paket V1): die Zahl unvollständiger Einträge (E10: der Server rechnet) und
 * die Warteschlange des Durchgangs. Nur Lesen — geantwortet wird über die
 * bestehenden PATCH-Endpunkte, damit Regeln, Verlauf, Echtzeit und
 * Rückgängig wie gewohnt wirken.
 */
@Injectable()
export class CompletenessService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly seriesWrites: RecurrenceWriteService,
  ) {}

  async summary(ctx: AuthContext, now: Date = new Date()): Promise<CompletenessSummaryDto> {
    const scope = await this.scopes.forUser(ctx)
    const workspaceId = scope.workspaceId
    const [tasks, events, series, items] = await Promise.all([
      this.count(
        `SELECT count(*) AS n FROM (SELECT ${TASK_MISSING_COLUMNS} ${TASK_FROM}) m
          WHERE m.missing_duration OR m.missing_deadline OR m.missing_place`,
        [workspaceId],
      ),
      this.count(`SELECT count(*) AS n FROM events e WHERE ${EVENT_INCOMPLETE}`, [
        workspaceId,
        now,
      ]),
      this.count(`SELECT count(*) AS n FROM recurrence_series r WHERE ${EVENT_SERIES_INCOMPLETE}`, [
        workspaceId,
        now,
      ]),
      this.count(`SELECT count(*) AS n FROM procurement_items pi WHERE ${ITEM_INCOMPLETE}`, [
        workspaceId,
      ]),
    ])
    return { count: tasks + events + series + items, tasks, events: events + series, items }
  }

  /**
   * Die Warteschlange in der Reihenfolge des Durchgangs (2.3, Entscheid 10):
   * Termine der nächsten 14 Tage (nach Datum), Aufgaben der letzten 7 Tage
   * (neueste zuerst), die übrigen Aufgaben in eigener Reihenfolge,
   * Besorgungen (neueste zuerst), spätere Termine.
   *
   * Übersprungenes ordnet das Gerät selbst nach hinten (E9): Die Liste ist
   * vollständig bis `limit`, und lange Ausschlusslisten in der Adresse
   * entfallen.
   */
  async queue(
    ctx: AuthContext,
    limit: number = 200,
    now: Date = new Date(),
  ): Promise<CompletenessQueueDto> {
    const scope = await this.scopes.forUser(ctx)
    const workspaceId = scope.workspaceId
    const cap = Math.max(1, Math.min(COMPLETENESS_QUEUE_MAX, Math.floor(limit)))

    const [tasks, events, series, items] = await Promise.all([
      this.taskEntries(workspaceId),
      this.dataSource.query<EventQueueRow[]>(
        `SELECT e.id, e.title, e.starts_at, e.created_at, e.not_needed
           FROM events e WHERE ${EVENT_INCOMPLETE}
          ORDER BY e.starts_at, e.id`,
        [workspaceId, now],
      ),
      this.seriesEntries(workspaceId, now),
      this.dataSource.query<ItemQueueRow[]>(
        `SELECT pi.id, pi.name, pi.created_at, pi.listed_at, pi.not_needed
           FROM procurement_items pi WHERE ${ITEM_INCOMPLETE}
          ORDER BY pi.listed_at DESC, pi.id`,
        [workspaceId],
      ),
    ])

    const eventEntries: CompletenessEntryDto[] = [
      ...events.map((row) =>
        entry({
          entityType: 'EVENT',
          id: row.id,
          seriesId: null,
          title: row.title,
          missing: ['PLACE'],
          notNeeded: normalizeNotNeeded(row.not_needed, 'EVENT'),
          startsAt: row.starts_at.toISOString(),
          createdAt: row.created_at.toISOString(),
        }),
      ),
      ...series,
    ].sort((a, b) => Date.parse(a.startsAt!) - Date.parse(b.startsAt!))

    const soonLimit = now.getTime() + SOON_DAYS * DAY_MS
    const soon = eventEntries.filter((e) => Date.parse(e.startsAt!) <= soonLimit)
    const later = eventEntries.filter((e) => Date.parse(e.startsAt!) > soonLimit)

    const recentLimit = now.getTime() - RECENT_DAYS * DAY_MS
    const recentTasks = tasks
      .filter((t) => Date.parse(t.createdAt) >= recentLimit)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    const otherTasks = tasks.filter((t) => Date.parse(t.createdAt) < recentLimit)

    const itemEntries = items.map((row) =>
      entry({
        entityType: 'PROCUREMENT_ITEM',
        id: row.id,
        seriesId: null,
        title: row.name,
        missing: ['PLACE'],
        notNeeded: normalizeNotNeeded(row.not_needed, 'PROCUREMENT_ITEM'),
        createdAt: row.created_at.toISOString(),
      }),
    )

    const all = [...soon, ...recentTasks, ...otherTasks, ...itemEntries, ...later]
    return { items: all.slice(0, cap), total: all.length }
  }

  private async count(sql: string, params: unknown[]): Promise<number> {
    const rows = await this.dataSource.query<Array<{ n: string }>>(sql, params)
    return Number(rows[0]?.n ?? 0)
  }

  /** Offene Aufgaben der obersten Ebene mit fehlenden Angaben, in eigener Reihenfolge. */
  private async taskEntries(workspaceId: string): Promise<CompletenessEntryDto[]> {
    const rows = await this.dataSource.query<TaskQueueRow[]>(
      `SELECT * FROM (
         SELECT t.id, t.title, t.series_id, t.created_at, t.sort_order,
                t.earliest_start_at, t.latest_end_at, t.estimated_duration_minutes,
                t.not_needed, t.shop_id,
                gs.name AS shop_name, gs.kind AS shop_kind,
                (gs.deleted_at IS NOT NULL) AS shop_deleted,
                rs.after_completion_count, rs.after_completion_unit,
                EXISTS (SELECT 1 FROM shipments sp
                         WHERE sp.task_id = t.id AND sp.task_generated
                           AND sp.deleted_at IS NULL AND sp.done_at IS NULL) AS deadline_locked,
                ${TASK_MISSING_COLUMNS}
         ${TASK_FROM}
       ) m
       WHERE m.missing_duration OR m.missing_deadline OR m.missing_place
       ORDER BY m.sort_order, m.id`,
      [workspaceId],
    )
    const places = await loadTaskPlaces(
      this.dataSource,
      rows.map((row) => row.id),
    )

    return rows.map((row) => {
      const missing: CompletenessField[] = []
      if (row.missing_duration) missing.push('DURATION')
      if (row.missing_deadline) missing.push('DEADLINE')
      if (row.missing_place) missing.push('PLACE')
      const own: CompletenessPlaceDto[] = (places.get(row.id) ?? []).map((place) => ({
        id: place.id,
        name: place.name,
        kind: place.kind,
        deleted: place.deleted,
      }))
      const trip: CompletenessPlaceDto[] =
        row.shop_id && row.shop_name
          ? [
              {
                id: row.shop_id,
                name: row.shop_name,
                kind: row.shop_kind ?? 'STORE',
                deleted: row.shop_deleted === true,
              },
            ]
          : []
      return entry({
        entityType: 'TASK',
        id: row.id,
        seriesId: row.series_id,
        title: row.title,
        missing,
        notNeeded: normalizeNotNeeded(row.not_needed, 'TASK'),
        startsAt: row.earliest_start_at?.toISOString() ?? null,
        latestEndAt: row.latest_end_at?.toISOString() ?? null,
        estimatedDurationMinutes: row.estimated_duration_minutes,
        places: [...trip, ...own],
        afterCompletion:
          row.series_id && row.after_completion_count && row.after_completion_unit
            ? { count: row.after_completion_count, unit: row.after_completion_unit }
            : null,
        deadlineLocked: row.deadline_locked,
        createdAt: row.created_at.toISOString(),
      })
    })
  }

  /**
   * Terminserien ohne Ort: ein Eintrag je Serie, adressiert über den
   * Instanzschlüssel ihres nächsten Vorkommens (geantwortet wird mit «alle»).
   * Eine Serie ohne künftiges Vorkommen (alles abgesagt) bleibt draussen.
   */
  private async seriesEntries(workspaceId: string, now: Date): Promise<CompletenessEntryDto[]> {
    const ids = await this.dataSource.query<Array<{ id: string }>>(
      `SELECT r.id FROM recurrence_series r WHERE ${EVENT_SERIES_INCOMPLETE}`,
      [workspaceId, now],
    )
    if (ids.length === 0) return []
    const manager = this.dataSource.manager
    const series = await manager
      .getRepository(RecurrenceSeries)
      .find({ where: { id: In(ids.map((row) => row.id)) } })

    const out: CompletenessEntryDto[] = []
    for (const one of series) {
      const exceptions = await this.seriesWrites.exceptionsOf(manager, one.id)
      const [next] = nextOccurrences(toSeriesLike(one), exceptions, now, 1, now)
      if (!next) continue
      const proto = one.prototype as { title?: string; notNeeded?: string[] }
      out.push(
        entry({
          entityType: 'EVENT',
          id: next.instanceKey,
          seriesId: one.id,
          title: proto.title ?? '',
          missing: ['PLACE'],
          notNeeded: normalizeNotNeeded(proto.notNeeded, 'EVENT'),
          startsAt: next.startsAt.toISOString(),
          createdAt: one.createdAt.toISOString(),
        }),
      )
    }
    return out
  }
}

/** Ein Eintrag mit Vorgaben für das, was die Art nicht kennt. */
function entry(
  fields: Pick<
    CompletenessEntryDto,
    'entityType' | 'id' | 'seriesId' | 'title' | 'missing' | 'notNeeded' | 'createdAt'
  > &
    Partial<CompletenessEntryDto>,
): CompletenessEntryDto {
  return {
    key: `${fields.entityType}:${fields.seriesId ?? fields.id}`,
    startsAt: null,
    latestEndAt: null,
    estimatedDurationMinutes: null,
    places: [],
    location: null,
    afterCompletion: null,
    deadlineLocked: false,
    ...fields,
  }
}
