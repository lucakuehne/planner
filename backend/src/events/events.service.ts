import { assertAssignable } from '../common/assignee'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import {
  APP_TIMEZONE,
  buildSignals,
  DEFAULT_EVENT_STATUS,
  diffFields,
  instanceKeyOf,
  isInstanceKey,
  missingEventFields,
  normalizeNotNeeded,
  sameFields,
  settleNotNeeded,
  occupiedInterval,
  validateEventTiming,
  type CreateEventRequest,
  type EventDto,
  type EventFilter,
  type EventPageDto,
  type EventStatus,
  type PlainDate,
  type EventPrototype,
  type RecurrenceInfoDto,
  type SeriesEditScope,
  type UpdateEventRequest,
} from '@planner/shared'
import { DataSource, IsNull, type EntityManager } from 'typeorm'
import type { ActivityChange } from '../activity/activity-log.entity'
import { ActivityService } from '../activity/activity.service'
import { ChangeFeedService, type WriteContext } from '../activity/change-feed.service'
import type { AuthContext } from '../auth/auth-context'
import { PENDING_VISIBLE } from '../automation/pending-visibility'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { containsPattern } from '../common/like'
import { tagColorSql } from '../common/tag-color'
import { replaceReminders } from '../notifications/reminder-writes'
import { ShipmentEffectsService } from '../procurement/shipment-effects.service'
import { EventSeriesService } from '../recurrence/event-series.service'
import {
  SERIES_SELECT,
  tagColorsOf,
  toRecurrenceInfo,
  virtualEventDto,
  type SeriesRow,
} from '../recurrence/recurrence-read.service'
import { RecurrenceSeries } from '../recurrence/recurrence-series.entity'
import { RecurrenceWriteService } from '../recurrence/recurrence-write.service'
import { TagsService } from '../tags/tags.service'
import { lockTaskGraph, lockTasksWithParents } from '../tasks/task-lock'
import { Event } from './event.entity'

/** Rohform inklusive der berechneten Spalten (Farbe, Zuständige, Zähler). */
export interface EventRow {
  id: string
  workspace_id: string
  title: string
  description_md: string | null
  location: string | null
  place_id: string | null
  /** `true`, wenn der verknüpfte Ort im Papierkorb liegt; `null` ohne Ort. */
  place_deleted: boolean | null
  starts_at: Date
  ends_at: Date
  is_all_day: boolean
  start_date: string | null
  end_date: string | null
  travel_before_minutes: number
  travel_after_minutes: number
  event_status: EventStatus
  status_set_at: Date | null
  blocks_capacity: boolean
  busy: boolean
  assignee_user_id: string | null
  series_id: string | null
  series_occurrence_start: Date | null
  created_at: Date
  updated_at: Date
  /** Die Farbe des ersten Tags nach Name — `null` ohne Tag. */
  color: string | null
  assignee_display_name: string | null
  comment_count: string
  reminder_offsets: number[] | null
  /** Die Sendung, deren Lieferfenster dieser Termin ist — `null` sonst. */
  shipment_id: string | null
  /** «Kein Ort · nicht mehr fragen» (Vervollständigen). */
  not_needed: string[] | null
  /** Ende der Serie (`null`: ohne Ende) — nur bei Ausweichzeilen gelesen. */
  series_ends_at?: Date | null
}

export const EVENT_SELECT = `
  e.*,
  ${tagColorSql('EVENT', 'e.id')} AS color,
  au.display_name AS assignee_display_name,
  (SELECT count(*) FROM comments cm
    WHERE cm.entity_type = 'EVENT' AND cm.entity_id = e.id AND cm.deleted_at IS NULL)
    AS comment_count,
  (SELECT array_agg(r.offset_minutes ORDER BY r.offset_minutes) FROM reminders r
    WHERE r.event_id = e.id) AS reminder_offsets,
  -- Lieferfenster: höchstens eine nicht gelöschte Sendung je Termin
  -- (ux_shipments_event); eine Sendung im Papierkorb zählt nicht.
  (SELECT sp.id FROM shipments sp
    WHERE sp.event_id = e.id AND sp.deleted_at IS NULL LIMIT 1) AS shipment_id,
  (SELECT pl.deleted_at IS NOT NULL FROM shops pl WHERE pl.id = e.place_id) AS place_deleted,
  (SELECT rs.ends_at FROM recurrence_series rs WHERE rs.id = e.series_id) AS series_ends_at
`

export const EVENT_JOINS = `
  FROM events e
  LEFT JOIN users au ON au.id = e.assignee_user_id
`

const LOGGED_FIELDS = [
  'title',
  'descriptionMd',
  'location',
  'startsAt',
  'endsAt',
  'isAllDay',
  'eventStatus',
  'travelBeforeMinutes',
  'travelAfterMinutes',
  'assigneeUserId',
  'busy',
] as const

@Injectable()
export class EventsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly changeFeed: ChangeFeedService,
    private readonly tags: TagsService,
    private readonly seriesWrites: RecurrenceWriteService,
    private readonly seriesEdits: EventSeriesService,
    private readonly effects: ShipmentEffectsService,
  ) {}

  async list(ctx: AuthContext, filter: EventFilter): Promise<EventPageDto> {
    const scope = await this.scopes.forUser(ctx)
    const limit = filter.limit ?? 50
    const { where, params } = this.buildFilter(scope, filter)

    const rows = await this.dataSource.query<EventRow[]>(
      `SELECT ${EVENT_SELECT} ${EVENT_JOINS} WHERE ${where}
        ORDER BY e.starts_at ASC LIMIT ${limit + 1}`,
      params,
    )
    const hasMore = rows.length > limit
    const page = hasMore ? rows.slice(0, limit) : rows

    const total = await this.dataSource.query<Array<{ count: string }>>(
      `SELECT count(*) AS count ${EVENT_JOINS} WHERE ${where}`,
      params,
    )

    return {
      items: await this.decorate(page),
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
      total: Number(total[0]?.count ?? 0),
    }
  }

  /**
   * Termin-**Zeilen** eines Arbeitsbereichs als DTOs — der Lesepfad der
   * Automatisierung.
   *
   * Nur gespeicherte Zeilen, keine gerechneten Serieninstanzen: eine Regel
   * reagiert auf Schreibvorgänge, und ein nur gerechnetes Vorkommen hat nie
   * einen gehabt.
   */
  async forAutomation(
    workspaceId: string,
    options: { ids?: string[]; limit: number },
  ): Promise<{ items: EventDto[]; total: number }> {
    const params: unknown[] = [workspaceId]
    const where = ['e.workspace_id = $1', 'e.deleted_at IS NULL']
    if (options.ids) {
      params.push(options.ids)
      where.push(`e.id = ANY($${params.length}::uuid[])`)
    }
    const clause = where.join(' AND ')

    const [rows, total] = await Promise.all([
      this.dataSource.query<EventRow[]>(
        `SELECT ${EVENT_SELECT} ${EVENT_JOINS} WHERE ${clause}
          ORDER BY e.starts_at DESC, e.id LIMIT ${Math.max(0, Math.floor(options.limit))}`,
        params,
      ),
      this.dataSource.query<Array<{ count: string }>>(
        `SELECT count(*) AS count ${EVENT_JOINS} WHERE ${clause}`,
        params,
      ),
    ])
    return { items: await this.decorate(rows), total: Number(total[0]?.count ?? 0) }
  }

  async get(ctx: AuthContext, eventId: string): Promise<EventDto> {
    const scope = await this.scopes.forUser(ctx)
    if (isInstanceKey(eventId)) return this.getInstance(scope, eventId)

    const rows = await this.dataSource.query<EventRow[]>(
      `SELECT ${EVENT_SELECT} ${EVENT_JOINS} WHERE e.id = $1 AND e.deleted_at IS NULL`,
      [eventId],
    )
    const row = rows[0]
    if (!row) throw new NotFoundException('Diesen Termin gibt es nicht.')
    scope.assertCanRead(row.workspace_id)

    const [dto] = await this.decorate([row])
    return dto!
  }

  async create(ctx: AuthContext, request: CreateEventRequest): Promise<EventDto> {
    const scope = await this.scopes.forUser(ctx)
    // Angelegt wird immer im eigenen Mandanten — wer dort nur lesen darf, nicht.
    scope.assertCanWrite(scope.workspaceId)
    const workspaceId = scope.workspaceId

    const timing = this.resolveTiming(request, null)
    await assertAssignable(this.dataSource.manager, workspaceId, request.assigneeUserId)
    request = await this.resolvePlace(this.dataSource, workspaceId, request, null)

    if (request.pendingConfirmationId && request.recurrence) {
      throw new BadRequestException(
        'Ein Vorschlag wird als einzelner Termin angelegt, nicht als Serie.',
      )
    }

    /*
     * Mit Wiederholung entsteht KEINE Zeile, sondern eine Serie.
     *
     * Der angelegte Termin ist ihr Anker: seine Uhrzeit und seine Laenge
     * gelten fuer alle Instanzen. Eine eigene Zeile bekaeme er sonst neben der
     * gerechneten ersten Instanz - derselbe Termin zweimal.
     */
    if (request.recurrence) {
      // Geprüft VOR dem Commit: eine Serie ohne einen einzigen Termin darf gar
      // nicht erst gespeichert werden — die Ausnahme rollt sie zurück.
      const first = await this.changeFeed.inTransaction(async (wc) => {
        const series = await this.seriesWrites.createSeries(
          wc.manager,
          {
            workspaceId,
            anchorStartAt: timing.startsAt,
            anchorEndAt: timing.endsAt,
            prototype: this.toPrototype(request, timing),
          },
          request.recurrence!,
        )
        if (request.reminderOffsets?.length) {
          await replaceReminders(
            wc.manager,
            { seriesId: series.id },
            workspaceId,
            request.reminderOffsets,
          )
        }
        const erste = this.seriesWrites.firstInstanceAfter(series, series.anchorStartAt, new Date())
        if (!erste) {
          throw new BadRequestException('Diese Wiederholung ergibt keinen einzigen Termin.')
        }
        await this.changeFeed.record(ctx, wc, {
          entityType: 'EVENT_SERIES',
          entityId: series.id,
          action: 'created',
          workspaceId,
        })
        return erste
      })
      return this.getInstance(scope, first.instanceKey)
    }

    const eventId = await this.changeFeed.inTransaction(async (wc) => {
      const manager = wc.manager
      // Aus einem Vorschlag: zuerst den Auftrag sperren und prüfen — scheitert
      // danach irgendetwas, bleibt er offen.
      const pending = request.pendingConfirmationId
        ? await this.lockPending(ctx, wc, request.pendingConfirmationId, workspaceId)
        : null
      const event = await this.insertRow(ctx, wc, workspaceId, request, timing)

      if (pending) {
        await manager.query(
          `UPDATE pending_confirmations
              SET status = 'COMPLETED', completed_entity_id = $2, resolved_at = now(),
                  updated_at = now()
            WHERE id = $1`,
          [pending.id, event.id],
        )
        // Nur an den Empfänger: der Vorschlag gehört ihm allein, andere
        // Mitglieder des Mandanten dürfen nicht einmal erfahren, dass es ihn gab.
        wc.realtime.push({
          userIds: [ctx.userId],
          event: {
            entity_type: 'PENDING_CONFIRMATION',
            entity_id: pending.id,
            op: 'updated',
            workspace_id: pending.workspaceId,
          },
        })
      }
      return event.id
    })

    return this.get(ctx, eventId)
  }

  /**
   * Sperrt einen Vorschlag für den Abschluss und übernimmt seine Kaskade.
   *
   * Der Termin entsteht, weil ein Mensch gespeichert hat — Herkunft `USER`,
   * er darf also Regeln auslösen. Aber mit **Tiefe und Regelkette des
   * Auftrags**: sonst wäre jeder Termin-Vorschlag ein Schlupfloch durch den
   * Schleifenschutz. Die Wanduhr beginnt neu — zwischen Auslösen und
   * Speichern können Tage liegen.
   */
  private async lockPending(
    ctx: AuthContext,
    wc: WriteContext,
    pendingId: string,
    workspaceId: string,
  ): Promise<{ id: string; workspaceId: string }> {
    const rows = /^[0-9a-f-]{36}$/i.test(pendingId)
      ? await wc.manager.query<
          Array<{
            id: string
            user_id: string
            status: string
            workspace_id: string
            cascade_id: string
            cascade_depth: number
            cascade_rule_chain: string[]
          }>
        >(
          // Nur ein Vorschlag aus dem Mandanten, in dem der Termin entsteht.
          `SELECT pc.id, pc.user_id, pc.status, pc.workspace_id, pc.cascade_id,
                  pc.cascade_depth, pc.cascade_rule_chain
             FROM pending_confirmations pc
            WHERE pc.id = $1 AND pc.workspace_id = $2 AND ${PENDING_VISIBLE}
              FOR UPDATE OF pc`,
          [pendingId, workspaceId],
        )
      : []
    const row = rows[0]
    if (!row || row.user_id !== ctx.userId) {
      throw new NotFoundException('Diesen Vorschlag gibt es nicht.')
    }
    if (row.status !== 'OPEN' && row.status !== 'OFFERED') {
      throw new ConflictException('Dieser Vorschlag ist schon erledigt.')
    }

    const now = new Date()
    wc.cascade = {
      cascadeId: row.cascade_id,
      depth: row.cascade_depth,
      ruleChain: row.cascade_rule_chain ?? [],
      actionsUsed: 0,
      objectTouches: {},
      startedAtIso: now.toISOString(),
    }
    await wc.manager.query('UPDATE automation_cascades SET started_at = $2 WHERE cascade_id = $1', [
      row.cascade_id,
      now,
    ])
    return { id: row.id, workspaceId: row.workspace_id }
  }

  /**
   * Termin ändern — bei einer Serieninstanz mit Wirkungsbereich.
   *
   * Der Aufbau ist bewusst so: „nur dieser" **materialisiert** zuerst und
   * läuft danach durch denselben Weg wie jeder andere Termin. So gelten
   * dieselben Prüfungen, derselbe Verlauf und dieselbe Fehlerbehandlung —
   * statt einer zweiten, fast gleichen Änderungslogik daneben. Beides in
   * **einer** Transaktion: scheitert die Änderung, gibt es auch keine
   * Ausweichzeile.
   */
  async update(
    ctx: AuthContext,
    eventId: string,
    request: UpdateEventRequest,
    editScope: SeriesEditScope = 'this',
  ): Promise<EventDto> {
    const scope = await this.scopes.forUser(ctx)

    if (isInstanceKey(eventId)) {
      return this.updateInstance(ctx, scope, eventId, request, editScope)
    }
    const row = await this.loadWritable(scope, eventId)
    // Eine Ausweichzeile ist Teil ihrer Serie: „alle" und „ab hier" muessen
    // auch dann greifen, wenn jemand sie ueber ihre UUID anspricht.
    if (row.seriesId && row.seriesOccurrenceStart && editScope !== 'this') {
      return this.updateInstance(
        ctx,
        scope,
        instanceKeyOf(row.seriesId, row.seriesOccurrenceStart),
        request,
        editScope,
      )
    }

    await this.changeFeed.inTransaction((wc) => this.applyRowUpdate(ctx, wc, row, request))
    return this.get(ctx, eventId)
  }

  /**
   * Anlegen eines **Einzeltermins** in einer bestehenden Transaktion — der Weg
   * der Lieferfenster (nur ohne `recurrence`).
   *
   * Dieselben Prüfungen wie beim Anlegen von Hand; gelesen wird über den
   * Manager der Transaktion. Serien und Vorschläge haben hier nichts zu
   * suchen: eine Serie hat keine Zeile, an der eine Sendung hängen könnte,
   * und ein Vorschlag gehört dem Menschen, der ihn bestätigt.
   */
  async createWithin(
    ctx: AuthContext,
    wc: WriteContext,
    request: CreateEventRequest,
  ): Promise<Event> {
    if (request.recurrence) {
      throw new BadRequestException('Hier entsteht nur ein einzelner Termin, keine Serie.')
    }
    if (request.pendingConfirmationId) {
      throw new BadRequestException('Ein Vorschlag wird nur von Hand bestätigt.')
    }
    const scope = await this.scopes.forUser(ctx, wc.manager)
    scope.assertCanWrite(scope.workspaceId)
    const timing = this.resolveTiming(request, null)
    await assertAssignable(wc.manager, scope.workspaceId, request.assigneeUserId)
    const placed = await this.resolvePlace(wc.manager, scope.workspaceId, request, null)
    return this.insertRow(ctx, wc, scope.workspaceId, placed, timing)
  }

  /**
   * Der Kern des Anlegens: Zeile, Tags, Erinnerungen, Meldung. Liefert die
   * **gespeicherte** Zeile — bei ganztägigen Terminen setzt ein Trigger Beginn
   * und Ende, und wer weiterrechnet, soll diese Werte sehen.
   */
  private async insertRow(
    ctx: AuthContext,
    wc: WriteContext,
    workspaceId: string,
    request: CreateEventRequest,
    timing: Pick<Event, 'startsAt' | 'endsAt' | 'isAllDay' | 'startDate' | 'endDate'>,
  ): Promise<Event> {
    const manager = wc.manager
    const repo = manager.getRepository(Event)
    const event = await repo.save(
      repo.create({
        workspaceId,
        title: request.title,
        descriptionMd: request.descriptionMd ?? null,
        location: request.location ?? null,
        placeId: request.placeId ?? null,
        // «Kein Ort» nur ohne Ort (Löschregel, E8).
        notNeeded: settleNotNeeded(
          request.notNeeded,
          { PLACE: hasLocation(request.location) },
          'EVENT',
        ),
        ...timing,
        travelBeforeMinutes: request.travelBeforeMinutes ?? 0,
        travelAfterMinutes: request.travelAfterMinutes ?? 0,
        eventStatus: request.status ?? DEFAULT_EVENT_STATUS,
        statusSetAt: this.isFinalStatus(request.status) ? new Date() : null,
        blocksCapacity: request.blocksCapacity ?? false,
        busy: request.busy ?? true,
        assigneeUserId: request.assigneeUserId ?? null,
      }),
    )

    if (request.tagIds?.length) {
      await this.tags.setTags(manager, {
        workspaceId,
        entityType: 'EVENT',
        entityId: event.id,
        tagIds: request.tagIds,
      })
    }
    if (request.reminderOffsets?.length) {
      await replaceReminders(manager, { eventId: event.id }, workspaceId, request.reminderOffsets)
    }

    // Zurückgelesen: bei ganztägigen Terminen setzt ein Datenbank-Trigger
    // Beginn und Ende — gemeldet wird, was gespeichert ist.
    const stored = await repo.findOneByOrFail({ id: event.id })
    await this.changeFeed.record(ctx, wc, {
      entityType: 'EVENT',
      entityId: event.id,
      action: 'created',
      workspaceId,
      signals: buildSignals({
        entityType: 'EVENT',
        entityId: event.id,
        op: 'CREATED',
        changes: [],
        triggerDate: stored.startsAt.toISOString(),
      }),
    })
    return stored
  }

  /**
   * Ändern einer Termin-**Zeile** in einer bestehenden Transaktion — der Weg
   * der Regel-Aktionen.
   *
   * Nur Zeilen: eine Regel wirkt auf das, was einen Schreibvorgang hatte, und
   * ein nur gerechnetes Serienvorkommen hatte nie einen.
   */
  async updateWithin(
    ctx: AuthContext,
    wc: WriteContext,
    eventId: string,
    request: UpdateEventRequest,
  ): Promise<void> {
    const scope = await this.scopes.forUser(ctx, wc.manager)
    const row = await this.loadWritable(scope, eventId, wc.manager)
    await this.applyRowUpdate(ctx, wc, row, request)
  }

  private async applyRowUpdate(
    ctx: AuthContext,
    wc: WriteContext,
    event: Event,
    request: UpdateEventRequest,
  ): Promise<void> {
    const eventId = event.id
    await assertAssignable(wc.manager, event.workspaceId, request.assigneeUserId)
    request = await this.resolvePlace(wc.manager, event.workspaceId, request, event)

    const patch: Partial<Event> = {}
    if (request.placeId !== undefined && request.placeId !== event.placeId) {
      patch.placeId = request.placeId
    }
    for (const field of ['title', 'descriptionMd', 'location', 'assigneeUserId'] as const) {
      if (request[field] !== undefined) Object.assign(patch, { [field]: request[field] })
    }
    if (request.travelBeforeMinutes !== undefined) {
      patch.travelBeforeMinutes = request.travelBeforeMinutes
    }
    if (request.travelAfterMinutes !== undefined) {
      patch.travelAfterMinutes = request.travelAfterMinutes
    }
    if (request.blocksCapacity !== undefined) patch.blocksCapacity = request.blocksCapacity
    if (request.busy !== undefined) patch.busy = request.busy

    /*
     * Statuswechsel.
     *
     * Uebergaenge sind absichtlich NICHT erzwungen: ein Termin muss auch
     * direkt als „Durchgefuehrt" nacherfassbar sein, ohne vorher „Geplant"
     * gewesen zu sein.
     */
    if (request.status && request.status !== event.eventStatus) {
      patch.eventStatus = request.status
      patch.statusSetAt = this.isFinalStatus(request.status) ? new Date() : null
      /*
       * Hängt an diesem Termin eine Sendung mit Gang, sperrt die Folge 4 auch
       * deren Aufgabe. Die eine Sperr-Reihenfolge aller Pfade ist Aufgabe →
       * Termin → Sendung: die Aufgabe (samt Elternaufgabe) deshalb **vor**
       * dem Schreiben des Termins sperren. Sonst könnte ein gleichzeitiges Abhaken des Gangs
       * (sperrt Aufgabe, dann Termin) mit diesem Pfad verklemmen. Die
       * Graph-Sperre auch ohne Gang: Ihn könnte die Sendung eben erst bekommen.
       */
      await lockTaskGraph(wc.manager, event.workspaceId)
      const errands = await wc.manager.query<Array<{ task_id: string }>>(
        `SELECT task_id FROM shipments
          WHERE event_id = $1 AND deleted_at IS NULL AND task_id IS NOT NULL`,
        [eventId],
      )
      await lockTasksWithParents(
        wc.manager,
        errands.map((row) => row.task_id),
      )
    }

    const timingRequested =
      request.isAllDay !== undefined ||
      request.startsAt !== undefined ||
      request.endsAt !== undefined ||
      request.startDate !== undefined ||
      request.endDate !== undefined

    if (timingRequested) Object.assign(patch, this.resolveTiming(request, event))

    // «Kein Ort» (Vervollständigen, E8): ein Ort löscht die Marke.
    const notNeededBefore = normalizeNotNeeded(event.notNeeded, 'EVENT')
    const notNeededAfter = settleNotNeeded(
      request.notNeeded ?? notNeededBefore,
      { PLACE: hasLocation(patch.location !== undefined ? patch.location : event.location) },
      'EVENT',
    )
    if (!sameFields(notNeededAfter, notNeededBefore)) patch.notNeeded = notNeededAfter

    const changes = ActivityService.diff(event, patch, [...LOGGED_FIELDS])
    if (patch.notNeeded) {
      changes.push({ field: 'notNeeded', from: notNeededBefore, to: notNeededAfter })
    }

    {
      const manager = wc.manager
      const tagsBefore =
        request.tagIds !== undefined
          ? ((await this.tags.tagIdsFor('EVENT', [eventId], manager)).get(eventId) ?? [])
          : null

      if (Object.keys(patch).length > 0) {
        await manager.getRepository(Event).update({ id: eventId }, patch)
      }
      if (request.tagIds !== undefined) {
        await this.tags.setTags(manager, {
          workspaceId: event.workspaceId,
          entityType: 'EVENT',
          entityId: eventId,
          tagIds: request.tagIds,
        })
      }
      if (request.reminderOffsets !== undefined) {
        await replaceReminders(manager, { eventId }, event.workspaceId, request.reminderOffsets)
      }

      await this.recordUpdated(ctx, wc, event, changes, tagsBefore, request.tagIds)

      /*
       * Ein Lieferfenster auf «Durchgeführt» erledigt seine Sendung, zurück
       * öffnet es sie wieder (Folge 4). Nach dem Schreiben des Termins: die
       * Zeile ist damit schon gesperrt, und die Sperr-Reihenfolge Termin →
       * Sendung bleibt gewahrt.
       */
      if (patch.eventStatus !== undefined) {
        await this.effects.onEventStatusChanged(
          ctx,
          wc,
          eventId,
          event.eventStatus,
          patch.eventStatus,
        )
      }
    }
  }

  /** Kurzweg für den Abschnitt „Nachtragen" der Heute-Ansicht. */
  async setStatus(
    ctx: AuthContext,
    eventId: string,
    status: EventStatus,
    editScope: SeriesEditScope = 'this',
  ): Promise<EventDto> {
    return this.update(ctx, eventId, { status }, editScope)
  }

  async remove(
    ctx: AuthContext,
    eventId: string,
    editScope: SeriesEditScope = 'this',
  ): Promise<void> {
    const scope = await this.scopes.forUser(ctx)

    let key = eventId
    if (!isInstanceKey(eventId)) {
      const row = await this.loadWritable(scope, eventId)
      if (!row.seriesId || !row.seriesOccurrenceStart) {
        await this.changeFeed.inTransaction((wc) => this.removeRowWithin(ctx, wc, row))
        return
      }
      key = instanceKeyOf(row.seriesId, row.seriesOccurrenceStart)
    }

    await this.changeFeed.inTransaction((wc) =>
      this.removeOccurrenceWithin(ctx, wc, scope, key, editScope),
    )
  }

  /**
   * Löschen in einer bestehenden Transaktion (Diktat), immer «nur dieser»
   * (E1 in `docs/spec-diktat-aendern.md`): eine Zeile ohne Serie in den
   * Papierkorb, ein Serienvorkommen (Instanzschlüssel oder Ausweichzeile)
   * wird übersprungen. Liefert, was für «Rückgängig» nötig ist.
   */
  async removeWithin(
    ctx: AuthContext,
    wc: WriteContext,
    key: string,
  ): Promise<
    | { kind: 'row'; id: string }
    | {
        kind: 'occurrence'
        seriesId: string
        occurrenceStart: string
        overrideEntityId: string | null
      }
  > {
    const scope = await this.scopes.forUser(ctx, wc.manager)
    let instanceKey = key
    if (!isInstanceKey(key)) {
      const row = await this.loadWritable(scope, key, wc.manager)
      if (!row.seriesId || !row.seriesOccurrenceStart) {
        await this.removeRowWithin(ctx, wc, row)
        return { kind: 'row', id: row.id }
      }
      instanceKey = instanceKeyOf(row.seriesId, row.seriesOccurrenceStart)
    }
    const resolved = await this.removeOccurrenceWithin(ctx, wc, scope, instanceKey, 'this')
    return {
      kind: 'occurrence',
      seriesId: resolved.series.id,
      occurrenceStart: resolved.occurrenceStart.toISOString(),
      overrideEntityId: resolved.row?.id ?? null,
    }
  }

  private async removeRowWithin(ctx: AuthContext, wc: WriteContext, row: Event): Promise<void> {
    const eventId = row.id
    // Erst den Termin sperren, dann (über die Folge) die Sendung — die
    // eine Sperr-Reihenfolge aller Pfade.
    await wc.manager.query(`SELECT id FROM events WHERE id = $1 FOR UPDATE`, [eventId])
    // Ein Lieferfenster gibt sein Datum an die Sendung zurück, bevor es
    // in den Papierkorb geht; sonst wüsste die Sendung nicht mehr, wann.
    await this.effects.onEventDeleted(ctx, wc, eventId)
    await wc.manager.getRepository(Event).softDelete({ id: eventId })
    await this.changeFeed.record(ctx, wc, {
      entityType: 'EVENT',
      entityId: eventId,
      action: 'deleted',
      workspaceId: row.workspaceId,
    })
  }

  private async removeOccurrenceWithin(
    ctx: AuthContext,
    wc: WriteContext,
    scope: Scope,
    key: string,
    editScope: SeriesEditScope,
  ) {
    const resolved = await this.seriesEdits.resolve(key, wc.manager)
    scope.assertCanWrite(resolved.series.workspaceId)
    await this.seriesEdits.removeScoped(wc.manager, resolved.series, resolved.occurrence, editScope)
    await this.changeFeed.record(ctx, wc, {
      entityType: 'EVENT_SERIES',
      entityId: resolved.series.id,
      action: editScope === 'all' ? 'series_deleted' : 'instance_deleted',
      workspaceId: resolved.series.workspaceId,
    })
    return resolved
  }

  /**
   * Rückgängig von «nur dieser löschen» (Diktat): das Vorkommen kommt
   * zurück, eine Ausweichzeile aus dem Papierkorb samt Ausnahme OVERRIDDEN.
   */
  async restoreOccurrenceWithin(
    ctx: AuthContext,
    wc: WriteContext,
    seriesId: string,
    occurrenceStart: Date,
    overrideEntityId: string | null,
  ): Promise<'RESTORED' | 'ALREADY' | 'GONE'> {
    const scope = await this.scopes.forUser(ctx, wc.manager)
    const series = await wc.manager
      .getRepository(RecurrenceSeries)
      .findOne({ where: { id: seriesId } })
    if (!series) return 'GONE'
    scope.assertCanWrite(series.workspaceId)
    const outcome = await this.seriesWrites.unskipOccurrence(
      wc.manager,
      series,
      occurrenceStart,
      overrideEntityId,
    )
    if (outcome === 'RESTORED') {
      await this.changeFeed.record(ctx, wc, {
        entityType: 'EVENT_SERIES',
        entityId: series.id,
        action: 'instance_restored',
        workspaceId: series.workspaceId,
      })
    }
    return outcome
  }

  // ── Serieninstanzen ────────────────────────────────────────────────────────

  /** Eine Instanz als Termin — gerechnet oder aus ihrer Ausweichzeile. */
  private async getInstance(scope: Scope, key: string): Promise<EventDto> {
    const resolved = await this.seriesEdits.resolve(key)
    scope.assertCanRead(resolved.series.workspaceId)

    const seriesRow = await this.seriesRow(resolved.series.id)
    const info = toRecurrenceInfo(seriesRow)

    if (resolved.row) {
      const rows = await this.dataSource.query<EventRow[]>(
        `SELECT ${EVENT_SELECT} ${EVENT_JOINS} WHERE e.id = $1 AND e.deleted_at IS NULL`,
        [resolved.row.id],
      )
      const [dto] = await this.decorate(rows, undefined, new Map([[seriesRow.id, info]]))
      if (dto) return dto
    }
    // Die Farbe einer gerechneten Instanz kommt aus den Tags ihres Prototyps.
    const tags = await tagColorsOf(this.dataSource, seriesRow.workspace_id)
    return virtualEventDto(seriesRow, resolved.occurrence, info, tags)
  }

  /**
   * «Nur dieser» ändern in einer bestehenden Transaktion (Diktat): eine
   * Zeile direkt, ein Serienvorkommen (Instanzschlüssel) materialisiert wie
   * im Kalender. Liefert die UUID der geänderten Zeile.
   */
  async updateOccurrenceWithin(
    ctx: AuthContext,
    wc: WriteContext,
    key: string,
    request: UpdateEventRequest,
  ): Promise<string> {
    const scope = await this.scopes.forUser(ctx, wc.manager)
    if (!isInstanceKey(key)) {
      const row = await this.loadWritable(scope, key, wc.manager)
      await this.applyRowUpdate(ctx, wc, row, request)
      return row.id
    }
    const manager = wc.manager
    // Vor dem Materialisieren: Das schreibt schon einen Termin (`applyRowUpdate`).
    if (request.status !== undefined) await lockTaskGraph(manager, scope.workspaceId)
    const resolved = await this.seriesEdits.resolve(key, manager)
    scope.assertCanWrite(resolved.series.workspaceId)
    await assertAssignable(manager, resolved.series.workspaceId, request.assigneeUserId)
    const row = await this.seriesEdits.materializeFor(
      manager,
      resolved.series,
      resolved.occurrence,
      resolved.row,
    )
    const fresh = await manager.getRepository(Event).findOneByOrFail({ id: row.id })
    await this.applyRowUpdate(ctx, wc, fresh, request)
    return row.id
  }

  private async updateInstance(
    ctx: AuthContext,
    scope: Scope,
    key: string,
    request: UpdateEventRequest,
    editScope: SeriesEditScope,
  ): Promise<EventDto> {
    const outcome = await this.changeFeed.inTransaction(async (wc) => {
      const manager = wc.manager
      // Vor dem Materialisieren, siehe `updateOccurrenceWithin`.
      if (request.status !== undefined) await lockTaskGraph(manager, scope.workspaceId)
      const resolved = await this.seriesEdits.resolve(key, manager)
      scope.assertCanWrite(resolved.series.workspaceId)
      await assertAssignable(manager, resolved.series.workspaceId, request.assigneeUserId)
      /*
       * Die Serie meldet sich im Verlauf — aber nicht bei den Regeln. Eine
       * Serienänderung hat keine Zeile, an der eine Regel etwas tun könnte;
       * „nur dieser" dagegen läuft durch `applyRowUpdate` und meldet dort
       * genau einmal.
       */
      const recordSeries = (action: string): Promise<void> =>
        this.changeFeed.record(ctx, wc, {
          entityType: 'EVENT_SERIES',
          entityId: resolved.series.id,
          action,
          workspaceId: resolved.series.workspaceId,
        })

      if (editScope === 'this') {
        const row = await this.seriesEdits.materializeFor(
          manager,
          resolved.series,
          resolved.occurrence,
          resolved.row,
        )
        // Derselbe Weg wie jede Zeile, in derselben Transaktion: scheitert
        // die Änderung (etwa Ende vor Beginn), rollt auch die
        // Materialisierung zurück — sonst bliebe eine Ausweichzeile stehen,
        // die „alle" nie wieder erreicht.
        // Frisch gelesen: vorbelegte Spalten und Trigger-Werte stehen erst in
        // der gespeicherten Zeile, und der Verlauf vergleicht gegen sie.
        const fresh = await manager.getRepository(Event).findOneByOrFail({ id: row.id })
        await this.applyRowUpdate(ctx, wc, fresh, request)
        return { kind: 'row' as const, id: row.id }
      }

      // Serie: der Ort gegen den Prototyp aufgelöst (Wirkungsbereich wie die
      // übrigen Felder).
      const proto = resolved.series.prototype as EventPrototype
      request = await this.resolvePlace(manager, resolved.series.workspaceId, request, {
        placeId: proto.placeId ?? null,
        location: proto.location,
      })

      if (editScope === 'this_and_future') {
        const neu = await this.seriesEdits.splitAt(
          manager,
          resolved.series,
          resolved.occurrence,
          request,
        )
        if (neu) {
          if (request.reminderOffsets !== undefined) {
            await replaceReminders(
              manager,
              { seriesId: neu.id },
              neu.workspaceId,
              request.reminderOffsets,
            )
          }
          await recordSeries('series_split')
          const first = this.seriesWrites.firstInstanceAfter(neu, neu.anchorStartAt, new Date())
          return { kind: 'instance' as const, key: first?.instanceKey ?? key }
        }
        // Kein Vorgaenger: „ab hier" ist in Wahrheit „alle".
      }

      await this.seriesEdits.updateAll(manager, resolved.series, resolved.occurrence, request)
      if (request.reminderOffsets !== undefined) {
        await replaceReminders(
          manager,
          { seriesId: resolved.series.id },
          resolved.series.workspaceId,
          request.reminderOffsets,
        )
      }
      await recordSeries('series_updated')
      const first = this.seriesWrites.firstInstanceAfter(
        resolved.series,
        resolved.occurrence.occurrenceStart,
        new Date(),
      )
      return { kind: 'instance' as const, key: first?.instanceKey ?? key }
    })

    if (outcome.kind === 'row') return this.get(ctx, outcome.id)
    return this.getInstance(scope, outcome.key)
  }

  /**
   * Meldet eine Terminänderung — aus der **gespeicherten** Zeile.
   *
   * Nicht aus dem Patch: bei ganztägigen Terminen setzt ein Datenbank-Trigger
   * Beginn, Ende und Reisezeit, und eine Regel muss sehen, was wirklich
   * gespeichert ist, nicht was gemeint war.
   */
  private async recordUpdated(
    ctx: AuthContext,
    wc: WriteContext,
    before: Event,
    changes: ActivityChange[],
    tagsBefore: string[] | null,
    tagsAfter: string[] | undefined,
  ): Promise<void> {
    const after = await wc.manager.getRepository(Event).findOneByOrFail({ id: before.id })
    const signalChanges = diffFields(signalFieldsOf(before), signalFieldsOf(after), [
      ...EVENT_SIGNAL_FIELDS,
    ])
    if (tagsBefore !== null) {
      // Entdoppelt wie in `setTags`: [a, a] statt [a] ist keine Änderung.
      signalChanges.push(
        ...diffFields({ tagIds: tagsBefore }, { tagIds: [...new Set(tagsAfter ?? [])] }, [
          'tagIds',
        ]),
      )
    }
    if (changes.length === 0 && signalChanges.length === 0) return

    await this.changeFeed.record(ctx, wc, {
      entityType: 'EVENT',
      entityId: before.id,
      action: 'updated',
      changes,
      logActivity: changes.length > 0,
      workspaceId: after.workspaceId,
      signals: buildSignals({
        entityType: 'EVENT',
        entityId: before.id,
        op: 'UPDATED',
        changes: signalChanges,
        triggerDate: after.startsAt.toISOString(),
      }),
    })
  }

  private async seriesRow(seriesId: string): Promise<SeriesRow> {
    const rows = await this.dataSource.query<SeriesRow[]>(
      `SELECT ${SERIES_SELECT} FROM recurrence_series s WHERE s.id = $1`,
      [seriesId],
    )
    const row = rows[0]
    if (!row) throw new NotFoundException('Diese Serie gibt es nicht.')
    return row
  }

  /** Aus den Feldern eines Termins wird der Prototyp seiner Serie. */
  private toPrototype(
    request: CreateEventRequest,
    timing: Pick<Event, 'startsAt' | 'endsAt' | 'isAllDay' | 'startDate' | 'endDate'>,
  ): EventPrototype {
    const days =
      timing.isAllDay && timing.startDate && timing.endDate
        ? Math.max(
            1,
            Math.round(
              (Date.parse(`${timing.endDate}T00:00:00Z`) -
                Date.parse(`${timing.startDate}T00:00:00Z`)) /
                86_400_000,
            ) + 1,
          )
        : 1

    return {
      title: request.title,
      descriptionMd: request.descriptionMd ?? null,
      location: request.location ?? null,
      placeId: request.placeId ?? null,
      notNeeded: settleNotNeeded(
        request.notNeeded,
        { PLACE: hasLocation(request.location) },
        'EVENT',
      ),
      isAllDay: timing.isAllDay,
      allDayDays: days,
      travelBeforeMinutes: request.travelBeforeMinutes ?? 0,
      travelAfterMinutes: request.travelAfterMinutes ?? 0,
      eventStatus: request.status ?? DEFAULT_EVENT_STATUS,
      blocksCapacity: request.blocksCapacity ?? false,
      busy: request.busy ?? true,
      assigneeUserId: request.assigneeUserId ?? null,
      tagIds: request.tagIds ?? [],
    }
  }

  // ── Intern ─────────────────────────────────────────────────────────────────

  /**
   * Bringt die beiden Darstellungsformen auseinander.
   *
   * Ganztägig arbeitet mit Kalenderdaten, zeitgebunden mit Zeitstempeln — eine
   * Mischung ist immer ein Fehler. Bei ganztägigen Terminen leitet ein
   * Datenbank-Trigger `startsAt`/`endsAt` aus den Daten ab; die hier gesetzten
   * Werte sind nur Platzhalter, damit die NOT-NULL-Bedingung hält.
   */
  private resolveTiming(
    request: CreateEventRequest | UpdateEventRequest,
    current: Event | null,
  ): Pick<Event, 'startsAt' | 'endsAt' | 'isAllDay' | 'startDate' | 'endDate'> {
    const wasAllDay = current?.isAllDay ?? false
    const isAllDay = request.isAllDay ?? wasAllDay

    /*
     * Geerbt wird nur innerhalb derselben Darstellungsform.
     *
     * Wechselt ein Termin von ganztaegig auf zeitgebunden, duerfen seine alten
     * Kalenderdaten nicht mitwandern - sonst meldet die Pruefung einen
     * Widerspruch, den der Benutzer gar nicht geschickt hat. Ein AUSDRUECKLICH
     * mitgeschickter Widerspruch wird dagegen weiterhin abgelehnt.
     */
    const formChanged = isAllDay !== wasAllDay
    const inherit = <T>(requested: T | undefined, previous: T | null): T | null =>
      requested !== undefined ? requested : formChanged ? null : previous

    const startDate = inherit(request.startDate, current?.startDate ?? null) as PlainDate | null
    const endDate = inherit(request.endDate, current?.endDate ?? null) as PlainDate | null

    const startsAtRaw = inherit(request.startsAt, null)
    const startsAt = startsAtRaw
      ? new Date(startsAtRaw)
      : formChanged
        ? null
        : (current?.startsAt ?? null)
    const endsAtRaw = inherit(request.endsAt, null)
    const endsAt = endsAtRaw ? new Date(endsAtRaw) : formChanged ? null : (current?.endsAt ?? null)

    /*
     * Geprueft werden die ANGEFRAGTEN Werte, nicht die bereits bereinigten.
     *
     * Wuerde hier `isAllDay ? startDate : null` uebergeben, koennte die
     * Pruefung eine widerspruechliche Eingabe (Uhrzeit UND Kalenderdatum) gar
     * nicht mehr sehen - die eigene Normalisierung haette den Fehler
     * stillschweigend weggeraeumt.
     */
    const problems = validateEventTiming({
      isAllDay,
      startsAt,
      endsAt,
      startDate,
      endDate,
      travelBeforeMinutes: request.travelBeforeMinutes,
      travelAfterMinutes: request.travelAfterMinutes,
    })
    if (problems.length > 0) throw new BadRequestException(problems.join(' '))

    if (isAllDay) {
      return {
        isAllDay: true,
        startDate: startDate!,
        endDate: endDate ?? startDate!,
        // Platzhalter: der Trigger `trg_events_derive_all_day` ueberschreibt sie.
        startsAt: startsAt ?? new Date(),
        endsAt: endsAt ?? new Date(),
      }
    }

    return {
      isAllDay: false,
      startDate: null,
      endDate: null,
      startsAt: startsAt!,
      endsAt: endsAt!,
    }
  }

  /**
   * Der Ort eines Termins (Entwurf Orte, 5.3 und 6.3): `location` trägt immer
   * den angezeigten Text.
   *
   * - Mit `placeId`: `location` wird der Name des Orts. Neu verknüpft wird nur
   *   ein Ort ausserhalb des Papierkorbs; der bisherige bleibt auch aus dem
   *   Papierkorb erlaubt (E12).
   * - `placeId: null`: Verknüpfung lösen; `location` wie geschickt (oder wie
   *   bisher — dann bleibt der Name als freier Ort).
   * - Nur `location`: ein **geänderter** Text ist ein freier Ort und löst die
   *   Verknüpfung; derselbe Text (ältere Geräte schicken ihn bei jedem
   *   Speichern mit) lässt sie stehen.
   */
  private async resolvePlace<T extends CreateEventRequest | UpdateEventRequest>(
    db: Pick<EntityManager, 'query'>,
    workspaceId: string,
    request: T,
    current: { placeId: string | null; location: string | null } | null,
  ): Promise<T> {
    if (typeof request.placeId === 'string') {
      const keep = current?.placeId === request.placeId
      const rows = /^[0-9a-f-]{36}$/i.test(request.placeId)
        ? await db.query<Array<{ id: string; name: string }>>(
            `SELECT id, name FROM shops
              WHERE id = $1 AND workspace_id = $2 AND ($3::boolean OR deleted_at IS NULL)`,
            [request.placeId, workspaceId, keep],
          )
        : []
      const place = rows[0]
      if (!place) throw new NotFoundException('Diesen Ort gibt es nicht.')
      return { ...request, placeId: place.id, location: place.name }
    }
    if (request.placeId === null || request.location === undefined || !current?.placeId) {
      return request
    }
    const same = (request.location ?? '').trim() === (current.location ?? '').trim()
    return same ? { ...request, location: current.location } : { ...request, placeId: null }
  }

  private isFinalStatus(status?: EventStatus): boolean {
    return status === 'COMPLETED' || status === 'NOT_COMPLETED'
  }

  private async loadWritable(
    scope: Scope,
    eventId: string,
    db: Pick<EntityManager, 'getRepository'> = this.dataSource,
  ): Promise<Event> {
    const event = await db
      .getRepository(Event)
      .findOne({ where: { id: eventId, deletedAt: IsNull() } })
    if (!event) throw new NotFoundException('Diesen Termin gibt es nicht.')
    scope.assertCanWrite(event.workspaceId)
    return event
  }

  /**
   * `recurrenceInfo` bildet Serien-ID auf die Angaben ihrer Serie ab.
   *
   * Optional, weil die meisten Ladepfade keine Serien anfassen. Fehlt der
   * Eintrag, bleibt `recurrence` schlicht `null` — eine Ausweichzeile ohne
   * Serienangaben ist immer noch ein gültiger Termin.
   */
  async decorate(
    rows: EventRow[],
    manager?: EntityManager,
    recurrenceInfo?: Map<string, RecurrenceInfoDto>,
  ): Promise<EventDto[]> {
    if (rows.length === 0) return []
    const tagIds = await this.tags.tagIdsFor(
      'EVENT',
      rows.map((row) => row.id),
      manager,
    )
    const now = new Date()
    return rows.map((row) =>
      toEventDto(
        row,
        tagIds.get(row.id) ?? [],
        now,
        row.series_id ? (recurrenceInfo?.get(row.series_id) ?? null) : null,
      ),
    )
  }

  private buildFilter(scope: Scope, filter: EventFilter): { where: string; params: unknown[] } {
    const params: unknown[] = []
    const clauses: string[] = ['e.deleted_at IS NULL']
    const add = (value: unknown): string => {
      params.push(value)
      return `$${params.length}`
    }

    clauses.push(`e.workspace_id = ${add(scope.workspaceId)}`)

    if (filter.statuses?.length) {
      clauses.push(`e.event_status = ANY(${add(filter.statuses)}::text[])`)
    }
    if (filter.assigneeUserIds?.length) {
      clauses.push(`e.assignee_user_id = ANY(${add(filter.assigneeUserIds)}::uuid[])`)
    }
    if (filter.tagIds?.length) {
      clauses.push(
        `(SELECT count(DISTINCT tg.tag_id) FROM taggables tg
           WHERE tg.entity_type = 'EVENT' AND tg.entity_id = e.id
             AND tg.tag_id = ANY(${add(filter.tagIds)}::uuid[])) = ${add(filter.tagIds.length)}`,
      )
    }
    if (filter.from) clauses.push(`e.ends_at >= ${add(new Date(filter.from))}`)
    if (filter.to) clauses.push(`e.starts_at <= ${add(new Date(filter.to))}`)
    if (filter.onlyNeedsFollowUp) {
      clauses.push(`e.ends_at < now() AND e.event_status IN ('PROVISIONAL', 'PLANNED')`)
    }
    if (filter.query) {
      // Teilwort-Treffer im Titel wie bei den Aufgaben: der Volltext kennt nur ganze Woerter.
      const q = add(filter.query)
      const like = add(containsPattern(filter.query))
      clauses.push(
        `(e.search_tsv @@ websearch_to_tsquery('german_unaccent', ${q})
          OR lower(e.title) LIKE ${like}
          OR EXISTS (SELECT 1 FROM comments cm
                      WHERE cm.entity_type = 'EVENT' AND cm.entity_id = e.id
                        AND cm.deleted_at IS NULL
                        AND cm.search_tsv @@ websearch_to_tsquery('german_unaccent', ${q})))`,
      )
    }

    return { where: clauses.join(' AND '), params }
  }
}

/** Wandelt eine Rohzeile in das DTO. Auch von der Kalenderabfrage benutzt. */
export function toEventDto(
  row: EventRow,
  tagIds: string[],
  now: Date,
  recurrence: RecurrenceInfoDto | null = null,
): EventDto {
  const occupied = occupiedInterval(
    {
      id: row.id,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      isAllDay: row.is_all_day,
      startDate: row.start_date as PlainDate | null,
      endDate: row.end_date as PlainDate | null,
      travelBeforeMinutes: row.travel_before_minutes,
      travelAfterMinutes: row.travel_after_minutes,
      status: row.event_status,
      blocksCapacity: row.blocks_capacity,
      busy: row.busy,
    },
    APP_TIMEZONE,
  )

  return {
    // Eine Ausweichzeile behaelt die Adresse ihrer Instanz. Sonst wechselte
    // jeder Deeplink in dem Moment, in dem jemand den Termin verschiebt.
    id:
      row.series_id && row.series_occurrence_start
        ? instanceKeyOf(row.series_id, row.series_occurrence_start)
        : row.id,
    entityId: row.id,
    seriesId: row.series_id,
    seriesOccurrenceStart: row.series_occurrence_start?.toISOString() ?? null,
    recurrence,

    color: row.color,
    title: row.title,
    descriptionMd: row.description_md,
    location: row.location,
    placeId: row.place_id,
    placeDeleted: row.place_deleted === true,

    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    isAllDay: row.is_all_day,
    startDate: row.start_date,
    endDate: row.end_date,

    travelBeforeMinutes: row.travel_before_minutes,
    travelAfterMinutes: row.travel_after_minutes,
    // Serverseitig vorberechnet, damit Kalender und Auslastung nicht jeder
    // fuer sich rechnen und dabei auseinanderlaufen.
    occupiesFrom: occupied.start.toISOString(),
    occupiesTo: occupied.end.toISOString(),

    status: row.event_status,
    statusSetAt: row.status_set_at?.toISOString() ?? null,
    blocksCapacity: row.blocks_capacity,
    busy: row.busy,
    shipmentId: row.shipment_id ?? null,

    assigneeUserId: row.assignee_user_id,
    assigneeDisplayName: row.assignee_display_name,
    tagIds,
    reminderOffsets: row.reminder_offsets ?? [],
    commentCount: Number(row.comment_count),

    // Vergangen und noch nicht nachgetragen: gehoert in den Abschnitt
    // „Nachtragen" der Heute-Ansicht.
    needsFollowUp:
      row.ends_at.getTime() < now.getTime() &&
      (row.event_status === 'PROVISIONAL' || row.event_status === 'PLANNED'),

    // Vervollständigen (Entwurf Orte, 6.6): dieselbe Regel wie die Zählung.
    missing: missingEventFields(
      {
        endsAt: row.ends_at,
        isAllDay: row.is_all_day,
        busy: row.busy,
        isDeliveryWindow: row.shipment_id !== null && row.shipment_id !== undefined,
        location: row.location,
        notNeeded: row.not_needed ?? [],
        series: row.series_id ? { endsAt: row.series_ends_at ?? null } : null,
      },
      now,
    ),
    notNeeded: normalizeNotNeeded(row.not_needed, 'EVENT'),

    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }
}

/** Die Felder eines Termins, die eine Regel als Änderung sehen kann — im Katalognamen. */
const EVENT_SIGNAL_FIELDS = [
  'title',
  'descriptionMd',
  'location',
  'status',
  'assigneeUserId',
  'isAllDay',
  'blocksCapacity',
  'startsAt',
  'endsAt',
  'travelBeforeMinutes',
  'travelAfterMinutes',
] as const

function signalFieldsOf(event: Event): Record<string, unknown> {
  return {
    title: event.title,
    descriptionMd: event.descriptionMd,
    location: event.location,
    status: event.eventStatus,
    assigneeUserId: event.assigneeUserId,
    isAllDay: event.isAllDay,
    blocksCapacity: event.blocksCapacity,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    travelBeforeMinutes: event.travelBeforeMinutes,
    travelAfterMinutes: event.travelAfterMinutes,
  }
}

/** Hat der Termin einen Ort (nicht leerer Text)? */
export function hasLocation(location: string | null | undefined): boolean {
  return (location ?? '').trim() !== ''
}
