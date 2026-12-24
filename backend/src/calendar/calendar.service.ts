import { BadRequestException, Injectable } from '@nestjs/common'
import {
  APP_TIMEZONE,
  computeDayLoad,
  eachLocalDate,
  endOfLocalDayExclusive,
  localDateOf,
  nextLocalDate,
  startOfLocalDay,
  type AgendaDayDto,
  type CalendarDayDto,
  type CalendarWindowDto,
  type CapacityProfileDto,
  type DueChipDto,
  type EventDto,
  type PlainDate,
  type ScheduledEvent,
  type StepWaitDto,
  type TimeBlockDto,
  type TodayDto,
} from '@planner/shared'
import { DataSource } from 'typeorm'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { tagColorSql } from '../common/tag-color'
import { CapacityService } from '../capacity/capacity.service'
import { ProcurementReadService } from '../procurement/procurement-read.service'
import { hasOpenBlockerSql, isWaitingSql } from '../tasks/task-mapper'
import { TimeBlocksService } from '../time-blocks/time-blocks.service'
import { EVENT_JOINS, EVENT_SELECT, EventsService, type EventRow } from '../events/events.service'
import {
  expandAll,
  RecurrenceReadService,
  toRecurrenceInfo,
} from '../recurrence/recurrence-read.service'

/** Fällt eine Aufgabe in das Fenster? Rohform der Chip-Abfrage. */
interface DueRow {
  id: string
  title: string
  parent_title: string | null
  latest_end_at: Date
  color: string | null
  status_category: string
  estimated_duration_minutes: number | null
}

/**
 * Die Spalten eines Fälligkeits-Chips. Die Farbe ist die des ersten Tags der
 * Aufgabe — `null` ohne Tag, dann zeichnet die Oberfläche neutral.
 */
const DUE_COLUMNS = `t.id, t.title,
  (SELECT p.title FROM tasks p WHERE p.id = t.parent_task_id) AS parent_title, t.latest_end_at, ${tagColorSql('TASK', 't.id')} AS color,
  s.category AS status_category, t.estimated_duration_minutes`

/**
 * «Aktuell» zeigt einen Schritt erst, wenn er dran ist: kein offener Vorgänger
 * und keine laufende Wartezeit. Aufgaben der obersten Ebene bleiben sichtbar.
 */
const NOT_A_WAITING_STEP = `NOT (t.parent_task_id IS NOT NULL
  AND (${hasOpenBlockerSql('t')} OR ${isWaitingSql('t')}))`

/** Höchstens ein Vierteljahr auf einmal — sonst wird die Antwort unbrauchbar gross. */
const MAX_WINDOW_DAYS = 100

@Injectable()
export class CalendarService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly events: EventsService,
    private readonly capacity: CapacityService,
    private readonly timeBlocks: TimeBlocksService,
    private readonly recurrence: RecurrenceReadService,
    private readonly procurement: ProcurementReadService,
  ) {}

  /**
   * Die **eine** Kalenderabfrage.
   *
   * Termine, Fälligkeits-Chips und die Tageskennzahlen kommen bewusst
   * gemeinsam: drei getrennte Abfragen würden dreimal über dieselben Daten
   * laufen und könnten — bei einer Änderung dazwischen — unterschiedliche
   * Stände liefern.
   */
  async window(
    ctx: AuthContext,
    params: { from: PlainDate; to: PlainDate; tagIds?: string[] },
  ): Promise<CalendarWindowDto> {
    const scope = await this.scopes.forUser(ctx)
    const days = eachLocalDate(params.from, params.to)

    if (days.length === 0) {
      throw new BadRequestException('Das Ende des Zeitfensters liegt vor seinem Beginn.')
    }
    if (days.length > MAX_WINDOW_DAYS) {
      throw new BadRequestException(
        `Das Zeitfenster darf höchstens ${MAX_WINDOW_DAYS} Tage umfassen.`,
      )
    }

    const from = startOfLocalDay(params.from)
    const to = endOfLocalDayExclusive(params.to)

    const today = localDateOf(new Date(), APP_TIMEZONE)
    const [events, timeBlocks, dueChips, shipmentChips, profile] = await Promise.all([
      this.eventsInWindow(scope, from, to, params),
      this.timeBlocks.inWindow(scope, from, to, params),
      this.dueChipsInWindow(scope, from, to, params),
      // Derselbe Tag-Filter wie bei den Fälligkeits-Chips: mit Tags gefiltert
      // bleibt die Liste leer, Sendungen tragen keine Tags.
      this.procurement.shipmentChips(scope, params.from, params.to, today, params),
      this.capacity.forWorkspace(scope.workspaceId),
    ])

    return {
      from: from.toISOString(),
      to: to.toISOString(),
      days: this.dayLoads(days, events, timeBlocks, profile),
      events,
      timeBlocks,
      dueChips,
      shipmentChips,
    }
  }

  /**
   * Die Ansicht «Aktuell»: alles, was heute ansteht, die Termine zum
   * Nachtragen — und der Folgetag mit Terminen und Fälligem.
   *
   * Überfällig, Nachtragen und Besorgen stehen nur bei heute: sie hängen am
   * Jetzt, nicht an einem Kalendertag.
   */
  async today(ctx: AuthContext, date?: PlainDate): Promise<TodayDto> {
    const scope = await this.scopes.forUser(ctx)
    const today = date ?? localDateOf(new Date(), APP_TIMEZONE)
    const tomorrow = nextLocalDate(today)

    // Das Profil läuft parallel zu den übrigen Abfragen; beide Tage warten darauf.
    const profile = this.capacity.forWorkspace(scope.workspaceId)
    const [day, next, overdueTasks, stepWaits, needsFollowUp, procurement] = await Promise.all([
      this.agendaDay(scope, today, profile),
      this.agendaDay(scope, tomorrow, profile),
      this.overdueChips(scope, startOfLocalDay(today)),
      this.stepWaits(scope, endOfLocalDayExclusive(tomorrow)),
      this.needsFollowUp(scope),
      this.procurement.today(scope, today),
    ])

    return {
      date: today,
      events: day.events,
      dueTasks: day.dueTasks,
      overdueTasks,
      stepWaits,
      needsFollowUp,
      capacity: day.capacity,
      procurement,
      tomorrow: next,
    }
  }

  /** Termine, Fälliges und Auslastung eines Kalendertages. */
  private async agendaDay(
    scope: Scope,
    date: PlainDate,
    profile: Promise<CapacityProfileDto | null>,
  ): Promise<AgendaDayDto> {
    const from = startOfLocalDay(date)
    const to = endOfLocalDayExclusive(date)
    const [events, timeBlocks, dueTasks, capacityProfile] = await Promise.all([
      this.eventsInWindow(scope, from, to, {}),
      this.timeBlocks.inWindow(scope, from, to),
      this.dueChipsInWindow(scope, from, to, {}, { hideWaitingSteps: true }),
      profile,
    ])
    return {
      date,
      events,
      dueTasks,
      capacity: this.dayLoads([date], events, timeBlocks, capacityProfile)[0]!,
    }
  }

  /**
   * Alle Termine, die `[from, to)` berühren, samt gerechneten Serieninstanzen
   * und Ausweichzeilen, ohne Tag-Filter. Nicht gelöschte Termine jeden
   * Status.
   *
   * Für die Duplikatprüfung des Diktats: `EventsService.list` liefert nur
   * gespeicherte Zeilen, keine Serieninstanzen (Befund B-1). Wie im Kalender
   * zählt der Reisezeit-Puffer zum Fenster; wer reine Termintage braucht,
   * rechnet sie selbst (`eventCandidateDays`). Ohne Grenze für die Fenster-
   * länge: der Aufrufer teilt in Läufe von höchstens 31 Tagen.
   */
  async eventsBetween(scope: Scope, from: Date, to: Date): Promise<EventDto[]> {
    return this.eventsInWindow(scope, from, to, {})
  }

  // ── Intern ─────────────────────────────────────────────────────────────────

  private async eventsInWindow(
    scope: Scope,
    from: Date,
    to: Date,
    filter: { tagIds?: string[] },
  ): Promise<EventDto[]> {
    const params: unknown[] = [scope.workspaceId, from, to]
    let where = `e.deleted_at IS NULL
      /* Ausweichzeilen kommen NICHT aus diesem Zweig: sie sind Teil der
         Serienexpansion und wuerden hier ein zweites Mal erscheinen. */
      AND e.series_id IS NULL
      AND e.workspace_id = $1
      /* Grosszuegig filtern und den Reisezeit-Puffer danach genau nachrechnen:
         ein Puffer kann einen Termin ins Fenster ziehen, deshalb hier ein Tag
         Reserve auf beiden Seiten. */
      AND e.ends_at >= ($2::timestamptz - interval '1 day')
      AND e.starts_at <= ($3::timestamptz + interval '1 day')`

    if (filter.tagIds?.length) {
      params.push(filter.tagIds)
      where += ` AND EXISTS (SELECT 1 FROM taggables tg
                   WHERE tg.entity_type = 'EVENT' AND tg.entity_id = e.id
                     AND tg.tag_id = ANY($${params.length}::uuid[]))`
    }

    const rows = await this.dataSource.query<EventRow[]>(
      `SELECT ${EVENT_SELECT} ${EVENT_JOINS} WHERE ${where} ORDER BY e.starts_at ASC`,
      params,
    )

    // ── Die Serien ───────────────────────────────────────────────────────────
    const seriesRows = await this.recurrence.seriesForWindow(scope, from, to, {
      tagIds: filter.tagIds,
    })
    const seriesIds = seriesRows.map((row) => row.id)
    const [exceptions, overrideRows, tags] = await Promise.all([
      this.recurrence.exceptionsFor(seriesIds),
      this.recurrence.overrideRowsFor(seriesIds),
      this.recurrence.tagColors(scope.workspaceId),
    ])

    const now = new Date()
    const expansion = expandAll(seriesRows, exceptions, overrideRows, { from, to }, now, tags)
    const info = new Map(seriesRows.map((row) => [row.id, toRecurrenceInfo(row)]))

    // Nur die Ausweichzeilen, die die Expansion auch geliefert hat: eine
    // Zeile, deren Instanz hinter dem Serienende liegt, gehoert nicht dazu.
    const wanted = overrideRows.filter((row) => expansion.overrideIds.has(row.id))
    const dtos = [
      ...(await this.events.decorate(rows)),
      ...(await this.events.decorate(wanted, undefined, info)),
      ...expansion.virtual,
    ]

    // Feinschnitt auf das echte Fenster, jetzt inklusive Puffer.
    return dtos
      .filter(
        (event) =>
          new Date(event.occupiesFrom).getTime() < to.getTime() &&
          from.getTime() < new Date(event.occupiesTo).getTime(),
      )
      .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())
  }

  private async dueChipsInWindow(
    scope: Scope,
    from: Date,
    to: Date,
    filter: { tagIds?: string[] },
    options: { hideWaitingSteps?: boolean } = {},
  ): Promise<DueChipDto[]> {
    const params: unknown[] = [scope.workspaceId, from, to]
    let where = `t.deleted_at IS NULL AND t.completed_at IS NULL
      AND t.latest_end_at IS NOT NULL
      AND t.workspace_id = $1
      AND t.latest_end_at > $2 AND t.latest_end_at <= $3`
    if (options.hideWaitingSteps) where += ` AND ${NOT_A_WAITING_STEP}`

    if (filter.tagIds?.length) {
      params.push(filter.tagIds)
      where += ` AND EXISTS (SELECT 1 FROM taggables tg
                   WHERE tg.entity_type = 'TASK' AND tg.entity_id = t.id
                     AND tg.tag_id = ANY($${params.length}::uuid[]))`
    }

    const rows = await this.dataSource.query<DueRow[]>(
      `SELECT ${DUE_COLUMNS}
         FROM tasks t
         JOIN statuses s ON s.id = t.status_id
        WHERE ${where} AND s.category NOT IN ('DONE', 'CANCELLED')
        ORDER BY t.latest_end_at ASC, t.sort_order ASC, t.id ASC`,
      params,
    )
    return rows.map((row) => this.toChip(row))
  }

  /** Überfällig: die exklusive Deadline liegt vor dem Beginn des Tages. */
  private async overdueChips(scope: Scope, before: Date): Promise<DueChipDto[]> {
    const rows = await this.dataSource.query<DueRow[]>(
      `SELECT ${DUE_COLUMNS}
         FROM tasks t
         JOIN statuses s ON s.id = t.status_id
        WHERE t.deleted_at IS NULL AND t.completed_at IS NULL
          AND t.latest_end_at IS NOT NULL AND t.latest_end_at <= $2
          AND t.workspace_id = $1
          AND ${NOT_A_WAITING_STEP}
          AND s.category NOT IN ('DONE', 'CANCELLED')
        ORDER BY t.latest_end_at ASC, t.sort_order ASC, t.id ASC
        LIMIT 100`,
      [scope.workspaceId, before],
    )
    return rows.map((row) => this.toChip(row))
  }

  /**
   * Offene Aufgaben mit einer Wartezeit, die vor `before` endet oder schon
   * vorbei ist. Ob sie noch läuft, entscheidet das Gerät; später Endendes nennt
   * die Aufgabe selbst.
   */
  private async stepWaits(scope: Scope, before: Date): Promise<StepWaitDto[]> {
    const rows = await this.dataSource.query<
      Array<{
        id: string
        title: string
        parent_task_id: string | null
        parent_title: string | null
        after_title: string
        ready_at: Date
        planned_at: Date | null
      }>
    >(
      `SELECT t.id, t.title, t.parent_task_id, p.title AS parent_title, t.ready_at,
              after.title AS after_title,
              COALESCE(t.earliest_start_at,
                       (SELECT min(tb.starts_at) FROM time_blocks tb WHERE tb.task_id = t.id))
                AS planned_at
         FROM tasks t
         JOIN statuses s ON s.id = t.status_id
         LEFT JOIN tasks p ON p.id = t.parent_task_id
         LEFT JOIN statuses ps ON ps.id = p.status_id
         JOIN LATERAL (
              SELECT b.title
                FROM task_dependencies d
                JOIN tasks b ON b.id = d.blocked_by_task_id AND b.deleted_at IS NULL
                JOIN statuses bs ON bs.id = b.status_id
               WHERE d.task_id = t.id AND d.wait_minutes IS NOT NULL
                 AND bs.category = 'DONE' AND b.completed_at IS NOT NULL
               ORDER BY b.completed_at + d.wait_minutes * interval '1 minute' DESC, b.id
               LIMIT 1) after ON true
        WHERE t.workspace_id = $1 AND t.deleted_at IS NULL
          AND t.ready_at IS NOT NULL AND t.ready_at < $2
          AND s.category NOT IN ('DONE', 'CANCELLED')
          AND (p.id IS NULL
               OR (p.deleted_at IS NULL AND ps.category NOT IN ('DONE', 'CANCELLED')))
        ORDER BY t.ready_at, t.sort_order, t.id`,
      [scope.workspaceId, before],
    )
    return rows.map((row) => ({
      taskId: row.id,
      title: row.title,
      parentId: row.parent_task_id,
      parentTitle: row.parent_title,
      afterTitle: row.after_title,
      readyAt: row.ready_at.toISOString(),
      plannedFor: row.planned_at ? localDateOf(row.planned_at, APP_TIMEZONE) : null,
    }))
  }

  /**
   * Vergangene Termine ohne nachgetragenen Ausgang.
   *
   * Bewusst auf sieben Tage begrenzt: „Durchgeführt" wird von Hand gesetzt,
   * und eine Liste, die nach einem Urlaub dreissig Einträge lang ist, trägt
   * niemand mehr nach.
   *
   * **Nur echte Zeilen.** Eine noch nicht materialisierte Serieninstanz steht
   * hier nie: jedes Nachtragen erzeugte sonst eine Ausweichzeile, und eine
   * wöchentliche Serie füllte den Abschnitt allein durch Zeitablauf. Wer eine
   * Instanz bewusst geändert hat, hat eine Zeile — die erscheint.
   */
  private async needsFollowUp(scope: Scope): Promise<EventDto[]> {
    const rows = await this.dataSource.query<EventRow[]>(
      `SELECT ${EVENT_SELECT} ${EVENT_JOINS}
        WHERE e.deleted_at IS NULL
          AND e.workspace_id = $1
          AND e.event_status IN ('PROVISIONAL', 'PLANNED')
          AND e.ends_at < now()
          AND e.ends_at >= now() - interval '7 days'
        ORDER BY e.ends_at DESC`,
      [scope.workspaceId],
    )
    return this.events.decorate(rows)
  }

  /**
   * Belegung und Kapazität je Tag.
   *
   * Gerechnet wird ausschliesslich mit `computeDayLoad` aus
   * `@planner/shared` — derselben Funktion, die das Frontend benutzt. Zwei
   * getrennte Rechnungen würden unweigerlich auseinanderlaufen, und die
   * Abweichung fiele erst auf, wenn der Balken im Kalender eine andere Zahl
   * zeigt als die Antwort des Servers.
   */
  private dayLoads(
    days: PlainDate[],
    events: EventDto[],
    timeBlocks: TimeBlockDto[],
    profile: CapacityProfileDto | null,
  ): CalendarDayDto[] {
    const scheduled = events.map(toScheduledEvent)
    const blocks = timeBlocks.map((block) => ({
      id: block.id,
      startsAt: new Date(block.startsAt),
      endsAt: new Date(block.endsAt),
    }))
    const globalProfile = profile ? { slots: profile.slots } : null

    return days.map((date) => {
      const load = computeDayLoad({
        day: date,
        events: scheduled,
        timeBlocks: blocks,
        globalProfile,
      })

      return {
        date,
        capacityMinutes: load.capacityMinutes,
        occupiedMinutes: load.occupiedMinutes,
        isOverloaded: load.isOverloaded,
      }
    })
  }

  private toChip(row: DueRow): DueChipDto {
    return {
      taskId: row.id,
      title: row.title,
      parentTitle: row.parent_title,
      // Die Deadline ist die EXKLUSIVE Grenze - der Chip gehoert an den Tag
      // davor, also auf den letzten Tag, an dem die Aufgabe zu erledigen ist.
      date: localDateOf(new Date(row.latest_end_at.getTime() - 1), APP_TIMEZONE),
      color: row.color,
      statusCategory: row.status_category,
      isOverdue: row.latest_end_at.getTime() <= Date.now(),
      estimatedDurationMinutes: row.estimated_duration_minutes,
    }
  }
}

/**
 * Vom Vertrags-Termin zur Rechengrösse.
 *
 * `computeDayLoad` bildet den Reisezeit-Puffer selbst ab, deshalb gehen die
 * rohen Zeiten hinein und nicht die bereits erweiterten `occupiesFrom`/`-To`.
 * Sonst zählte der Puffer zweimal.
 */
function toScheduledEvent(event: EventDto): ScheduledEvent {
  return {
    id: event.id,
    startsAt: new Date(event.startsAt),
    endsAt: new Date(event.endsAt),
    isAllDay: event.isAllDay,
    startDate: event.startDate,
    endDate: event.endDate,
    travelBeforeMinutes: event.travelBeforeMinutes,
    travelAfterMinutes: event.travelAfterMinutes,
    status: event.status,
    blocksCapacity: event.blocksCapacity,
    // «Belegt keine Zeit» (Lieferfenster): bleibt als Überschneidung sichtbar,
    // zählt aber nicht zur Auslastung (`countsTowardLoad`).
    busy: event.busy,
  }
}
