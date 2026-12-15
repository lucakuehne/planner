import { Injectable } from '@nestjs/common'
import {
  APP_TIMEZONE,
  addLocalDays,
  describeAfterCompletion,
  describeRecurrence,
  describeRecurrenceEnd,
  expandSeries,
  localDateOf,
  missingEventFields,
  normalizeNotNeeded,
  occupiedInterval,
  startOfLocalDayOfInstant,
  parseRecurrenceRule,
  type EventDto,
  type EventPrototype,
  type PlainDate,
  type RecurrenceExceptionLike,
  type RecurrenceInfoDto,
  type RecurrenceOccurrence,
  type RecurrenceSeriesLike,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import type { Scope } from '../common/access-scope.service'
import { firstTagColor } from '../common/tag-color'
import { EVENT_JOINS, EVENT_SELECT, type EventRow } from '../events/events.service'

/** Eine Serie samt ihrer Erinnerungen, wie der Kalender sie zum Zeichnen braucht. */
export interface SeriesRow {
  id: string
  workspace_id: string
  entity_type: string
  mode: string
  rrule: string | null
  after_completion_count: number | null
  after_completion_unit: string | null
  anchor_start_at: Date
  anchor_end_at: Date
  anchor_timezone: string
  ends_at: Date | null
  prototype: EventPrototype
  /** Die Vorlaufzeiten der Serie — sie gelten für jede gerechnete Instanz. */
  reminder_offsets: number[] | null
  /**
   * Zustand des Orts aus `prototype.placeId`: `null`, wenn es ihn (nicht mehr)
   * gibt — dann bleibt `location` als freier Ort.
   */
  place_state: 'ALIVE' | 'DELETED' | null
  created_at: Date
  updated_at: Date
}

export interface ExceptionRow {
  series_id: string
  occurrence_start: Date
  kind: string
  override_entity_id: string | null
}

/**
 * Die Spalten einer Serie. Braucht nur den Alias `s` —
 * `SELECT ${SERIES_SELECT} FROM recurrence_series s WHERE …`.
 */
export const SERIES_SELECT = `
  s.*,
  (SELECT array_agg(r.offset_minutes ORDER BY r.offset_minutes) FROM reminders r
    WHERE r.series_id = s.id) AS reminder_offsets,
  (SELECT CASE WHEN sp.deleted_at IS NULL THEN 'ALIVE' ELSE 'DELETED' END
     FROM shops sp WHERE sp.id::text = s.prototype->>'placeId') AS place_state
`

/** Die Tags eines Mandanten nach Id — Name und Farbe, für `firstTagColor`. */
export type TagColorMap = ReadonlyMap<string, { name: string; color: string }>

/**
 * Lädt die Tags eines Mandanten für die Farbe gerechneter Serieninstanzen.
 *
 * Einmal je Abfrage statt je Instanz: eine Instanz hat keine Zeile, ihre Tags
 * stehen im Prototyp — die Farbe wird also hier und nicht in SQL bestimmt.
 */
export async function tagColorsOf(
  db: Pick<EntityManager, 'query'>,
  workspaceId: string,
): Promise<TagColorMap> {
  const rows = await db.query<Array<{ id: string; name: string; color: string }>>(
    `SELECT id, name, color FROM tags WHERE workspace_id = $1`,
    [workspaceId],
  )
  return new Map(rows.map((row) => [row.id, { name: row.name, color: row.color }]))
}

/**
 * Serien lesen und zu Terminen ausrechnen.
 *
 * Getrennt vom `EventsService`, weil hier etwas anderes passiert: dort werden
 * Zeilen geladen, hier werden Termine **erzeugt**, die es als Zeile gar nicht
 * gibt. Die Rechnung selbst steht in `@planner/shared` — hier wird nur
 * beschafft, was sie braucht, und hinterher ein DTO daraus gemacht.
 */
@Injectable()
export class RecurrenceReadService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Alle Serien, die ein Fenster berühren **könnten**.
   *
   * Zwei Gründe, warum eine Serie in Frage kommt:
   *
   * (a) Ihre Regel kann ins Fenster reichen — Anker davor, Ende danach.
   * (b) Eine ihrer **Abweichungen** wurde ins Fenster hineinverschoben, auch
   *     aus einer längst beendeten Serie heraus. Das ist der Fall, den man am
   *     leichtesten übersieht: ohne (b) verschwindet ein Termin, den jemand
   *     bewusst hierher gezogen hat.
   *
   * Grob gefiltert wird hier, genau nachgerechnet wird in der Expansion.
   */
  async seriesForWindow(
    scope: Scope,
    from: Date,
    to: Date,
    filter: { tagIds?: string[] } = {},
  ): Promise<SeriesRow[]> {
    const params: unknown[] = [scope.workspaceId, from, to]
    let where = `s.entity_type = 'EVENT' AND s.mode = 'RRULE'
      AND s.workspace_id = $1
      AND (
        ( s.anchor_start_at <= ($3::timestamptz + interval '1 day')
          AND (s.ends_at IS NULL OR s.ends_at > ($2::timestamptz - interval '1 day')) )
        OR EXISTS ( SELECT 1 FROM events o
                     WHERE o.series_id = s.id AND o.deleted_at IS NULL
                       AND o.ends_at   >= ($2::timestamptz - interval '1 day')
                       AND o.starts_at <= ($3::timestamptz + interval '1 day') )
      )`

    if (filter.tagIds?.length) {
      params.push(filter.tagIds)
      // Die Tags einer gerechneten Instanz stehen im Prototyp, die einer
      // Ausweichzeile in `taggables`. Beide Wege muessen greifen.
      where += ` AND ( s.prototype->'tagIds' ?| $${params.length}::text[]
                       OR EXISTS (SELECT 1 FROM events o
                                    JOIN taggables tg ON tg.entity_type = 'EVENT'
                                                     AND tg.entity_id = o.id
                                   WHERE o.series_id = s.id AND o.deleted_at IS NULL
                                     AND tg.tag_id = ANY($${params.length}::uuid[])) )`
    }

    return this.dataSource.query<SeriesRow[]>(
      `SELECT ${SERIES_SELECT} FROM recurrence_series s WHERE ${where}`,
      params,
    )
  }

  /** Die Tags des Mandanten für `expandAll` — einmal je Kalenderabfrage. */
  tagColors(workspaceId: string): Promise<TagColorMap> {
    return tagColorsOf(this.dataSource, workspaceId)
  }

  /**
   * Die Ausnahmen der gegebenen Serien — **ohne** Fensterparameter.
   *
   * Es gibt hier nichts zu filtern, also kann auch niemand falsch filtern.
   * Eine nach Fenster gefilterte Ausnahmeliste wäre genau der Weg, auf dem
   * eine ins Fenster hineinverschobene Instanz verlorengeht.
   */
  async exceptionsFor(seriesIds: readonly string[]): Promise<ExceptionRow[]> {
    if (seriesIds.length === 0) return []
    return this.dataSource.query<ExceptionRow[]>(
      `SELECT series_id, occurrence_start, kind, override_entity_id
         FROM recurrence_exceptions WHERE series_id = ANY($1::uuid[])`,
      [seriesIds],
    )
  }

  /** Die Ausweichzeilen der gegebenen Serien, als fertige Rohzeilen. */
  async overrideRowsFor(seriesIds: readonly string[]): Promise<EventRow[]> {
    if (seriesIds.length === 0) return []
    return this.dataSource.query<EventRow[]>(
      `SELECT ${EVENT_SELECT} ${EVENT_JOINS}
        WHERE e.series_id = ANY($1::uuid[]) AND e.deleted_at IS NULL`,
      [seriesIds],
    )
  }
}

/** Die Serie in der Form, die die Expansion versteht. */
export function toSeriesLike(row: SeriesRow): RecurrenceSeriesLike {
  return {
    id: row.id,
    entityType: row.entity_type as 'EVENT' | 'TASK',
    mode: row.mode as 'RRULE' | 'AFTER_COMPLETION',
    rrule: row.rrule,
    anchorStartAt: row.anchor_start_at,
    anchorEndAt: row.anchor_end_at,
    anchorTimezone: row.anchor_timezone,
    endsAt: row.ends_at,
    afterCompletionCount: row.after_completion_count,
    afterCompletionUnit: (row.after_completion_unit as never) ?? null,
    paddingBeforeMinutes: row.prototype.travelBeforeMinutes ?? 0,
    paddingAfterMinutes: row.prototype.travelAfterMinutes ?? 0,
  }
}

export function toExceptionLike(
  row: ExceptionRow,
  overrideRows: Map<string, EventRow>,
): RecurrenceExceptionLike {
  const override = row.override_entity_id ? overrideRows.get(row.override_entity_id) : undefined
  return {
    seriesId: row.series_id,
    occurrenceStart: row.occurrence_start,
    kind: row.kind as 'SKIPPED' | 'OVERRIDDEN',
    overrideEntityId: row.override_entity_id,
    overrideStartsAt: override?.starts_at ?? null,
    overrideEndsAt: override?.ends_at ?? null,
  }
}

/** Was ein Termin über seine Serie mitbringt. */
export function toRecurrenceInfo(row: SeriesRow): RecurrenceInfoDto {
  const parsed = parseRecurrenceRule(row.rrule ?? '')
  const series = toSeriesLike(row)
  const end = describeRecurrenceEnd(series)

  return {
    seriesId: row.id,
    mode: series.mode,
    rule: parsed.ok
      ? {
          freq: parsed.parts.freq,
          interval: parsed.parts.interval,
          byDay: parsed.parts.byDay.map((d) => ({ weekday: d.weekday, nth: d.nth })),
          byMonthDay: parsed.parts.byMonthDay,
          byMonth: parsed.parts.byMonth,
        }
      : null,
    end:
      end.kind === 'NEVER'
        ? { kind: 'NEVER' }
        : end.kind === 'COUNT'
          ? { kind: 'COUNT', count: end.count as number }
          : { kind: 'UNTIL', lastDate: end.lastDate as PlainDate },
    afterCompletion:
      series.afterCompletionCount && series.afterCompletionUnit
        ? { count: series.afterCompletionCount, unit: series.afterCompletionUnit }
        : null,
    timezone: row.anchor_timezone,
    text:
      series.mode === 'RRULE'
        ? describeRecurrence(row.rrule ?? '')
        : describeAfterCompletion(
            series.afterCompletionCount ?? 1,
            series.afterCompletionUnit ?? 'WEEK',
          ),
  }
}

/**
 * Eine gerechnete Instanz als Termin.
 *
 * Alles Nicht-Zeitliche kommt aus dem Prototyp, die Zeiten aus dem Vorkommen.
 *
 * Zwei Festlegungen stecken hier drin:
 *
 * - `entityId` ist `null`. Kommentare, Verlauf und Papierkorb hängen an einer
 *   Zeile, und die gibt es noch nicht. Die Oberfläche erkennt daran, was hier
 *   noch nicht geht.
 * - `needsFollowUp` ist **immer** `false`. Eine nicht materialisierte Instanz
 *   im Abschnitt „Nachtragen" wäre eine Falle: jedes Nachtragen erzeugte eine
 *   Ausweichzeile, und nach einem Urlaub stünden dort zwanzig Einträge, die
 *   allein durch das Wegklicken zwanzig Zeilen anlegen.
 *
 * `tags` sind die Tags des Mandanten (`tagColorsOf`): die Farbe ist die des
 * ersten Prototyp-Tags nach Name, wie bei einer Zeile.
 */
export function virtualEventDto(
  series: SeriesRow,
  occurrence: RecurrenceOccurrence,
  info: RecurrenceInfoDto,
  tags: TagColorMap,
): EventDto {
  const proto = series.prototype
  const zone = series.anchor_timezone || APP_TIMEZONE

  const startDate: PlainDate | null = proto.isAllDay ? localDateOf(occurrence.startsAt, zone) : null
  const endDate: PlainDate | null = proto.isAllDay
    ? localDateOf(
        addLocalDays(
          startOfLocalDayOfInstant(occurrence.startsAt, zone),
          Math.max(0, proto.allDayDays - 1),
          zone,
        ),
        zone,
      )
    : null

  const occupied = occupiedInterval(
    {
      id: occurrence.instanceKey,
      startsAt: occurrence.startsAt,
      endsAt: occurrence.endsAt,
      isAllDay: proto.isAllDay,
      startDate,
      endDate,
      travelBeforeMinutes: proto.travelBeforeMinutes,
      travelAfterMinutes: proto.travelAfterMinutes,
      status: proto.eventStatus,
      blocksCapacity: proto.blocksCapacity,
    },
    zone,
  )

  return {
    id: occurrence.instanceKey,
    entityId: null,
    seriesId: series.id,
    seriesOccurrenceStart: occurrence.occurrenceStart.toISOString(),
    recurrence: info,

    color: firstTagColor(proto.tagIds, tags),
    title: proto.title,
    descriptionMd: proto.descriptionMd,
    location: proto.location,
    placeId: series.place_state ? (proto.placeId ?? null) : null,
    placeDeleted: series.place_state === 'DELETED',

    startsAt: occurrence.startsAt.toISOString(),
    endsAt: occurrence.endsAt.toISOString(),
    isAllDay: proto.isAllDay,
    startDate,
    endDate,

    travelBeforeMinutes: proto.travelBeforeMinutes,
    travelAfterMinutes: proto.travelAfterMinutes,
    occupiesFrom: occupied.start.toISOString(),
    occupiesTo: occupied.end.toISOString(),

    status: proto.eventStatus,
    statusSetAt: null,
    blocksCapacity: proto.blocksCapacity,
    // Ältere Prototypen kennen das Feld nicht: fehlend heisst belegt.
    busy: proto.busy ?? true,
    // Ein Lieferfenster ist nie eine Serieninstanz.
    shipmentId: null,

    assigneeUserId: proto.assigneeUserId,
    assigneeDisplayName: null,
    tagIds: proto.tagIds,
    reminderOffsets: series.reminder_offsets ?? [],
    commentCount: 0,

    needsFollowUp: false,

    // Vervollständigen: die Marke und der Ort der Serie (Prototyp).
    missing: missingEventFields(
      {
        endsAt: occurrence.endsAt,
        isAllDay: proto.isAllDay,
        busy: proto.busy ?? true,
        isDeliveryWindow: false,
        location: proto.location,
        notNeeded: proto.notNeeded ?? [],
        series: { endsAt: series.ends_at },
      },
      new Date(),
    ),
    notNeeded: normalizeNotNeeded(proto.notNeeded, 'EVENT'),

    createdAt: series.created_at.toISOString(),
    updatedAt: series.updated_at.toISOString(),
  }
}

/**
 * Alle Instanzen der gegebenen Serien in einem Fenster, als fertige DTOs.
 *
 * `tags`: die Tags des Mandanten (`RecurrenceReadService.tagColors`), für die
 * Farbe der gerechneten Instanzen.
 */
export function expandAll(
  seriesRows: readonly SeriesRow[],
  exceptions: readonly ExceptionRow[],
  overrideRows: readonly EventRow[],
  window: { from: Date; to: Date },
  now: Date,
  tags: TagColorMap,
): { virtual: EventDto[]; overrideIds: Set<string>; truncatedSeriesIds: string[] } {
  const byId = new Map(overrideRows.map((row) => [row.id, row]))
  const likes = exceptions.map((row) => toExceptionLike(row, byId))

  const virtual: EventDto[] = []
  const overrideIds = new Set<string>()
  const truncatedSeriesIds: string[] = []

  for (const row of seriesRows) {
    const info = toRecurrenceInfo(row)
    const result = expandSeries(toSeriesLike(row), likes, window, now)
    if (result.truncated) truncatedSeriesIds.push(row.id)

    for (const occurrence of result.occurrences) {
      if (occurrence.isOverridden && occurrence.overrideEntityId) {
        // Die Ausweichzeile traegt die Wahrheit - sie laeuft durch den
        // gewoehnlichen Mapper und braucht hier nur die Markierung.
        overrideIds.add(occurrence.overrideEntityId)
        continue
      }
      virtual.push(virtualEventDto(row, occurrence, info, tags))
    }
  }

  return { virtual, overrideIds, truncatedSeriesIds }
}
