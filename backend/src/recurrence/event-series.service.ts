import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import {
  APP_TIMEZONE,
  classifyExceptionsAfterRuleChange,
  expandSeries,
  localDateOf,
  previousOccurrenceStart,
  rekeyExceptions,
  resolveWallClock,
  withWallTime,
  startOfLocalDayOfInstant,
  addLocalDays,
  settleNotNeeded,
  wallClockOf,
  type EventPrototype,
  type PlainDate,
  type RecurrenceOccurrence,
  type SeriesEditScope,
  type UpdateEventRequest,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import { Event } from '../events/event.entity'
import { RecurrenceException } from './recurrence-exception.entity'
import { RecurrenceSeries } from './recurrence-series.entity'
import { RecurrenceWriteService, toSeriesLike } from './recurrence-write.service'

/**
 * Serienbearbeitung: „nur dieser", „dieser und alle folgenden", „alle".
 *
 * Die drei Wirkungsbereiche sind keine Abstufungen desselben, sondern drei
 * verschiedene Vorgänge:
 *
 * - **nur dieser** — aus dem gerechneten Vorkommen wird eine echte Zeile, und
 *   eine Ausnahme setzt sie an seine Stelle.
 * - **dieser und alle folgenden** — ein Schnitt: die alte Serie endet, eine
 *   neue beginnt mit den neuen Werten.
 * - **alle** — Regel und Prototyp der Serie ändern sich; die abweichenden
 *   Termine bleiben, wie der Plan es festhält, unangetastet.
 */
@Injectable()
export class EventSeriesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly writes: RecurrenceWriteService,
  ) {}

  /**
   * Findet das Vorkommen zu einem Instanzschlüssel — und die Zeile, falls es
   * schon eine gibt.
   */
  async resolve(
    id: string,
    manager?: EntityManager,
  ): Promise<{
    series: RecurrenceSeries
    occurrenceStart: Date
    occurrence: RecurrenceOccurrence
    row: Event | null
  }> {
    const em = manager ?? this.dataSource.manager
    const resolved = await this.writes.resolveInstance(id, em)
    if (!resolved) throw new NotFoundException('Diesen Termin gibt es nicht.')

    const { series, occurrenceStart } = resolved
    const exceptions = await this.writes.exceptionsOf(em, series.id)

    // Ein enges Fenster um das Vorkommen genügt: gesucht wird genau eines.
    const expansion = expandSeries(
      toSeriesLike(series),
      exceptions,
      {
        from: new Date(occurrenceStart.getTime() - 1),
        to: new Date(occurrenceStart.getTime() + 1),
      },
      new Date(),
    )
    let occurrence =
      expansion.occurrences.find(
        (o) => o.occurrenceStart.getTime() === occurrenceStart.getTime(),
      ) ?? null

    const exception = exceptions.find(
      (e) => e.occurrenceStart.getTime() === occurrenceStart.getTime(),
    )
    // Ein verschobenes Vorkommen liefert die Expansion nur an seiner *neuen*
    // Zeit; der Schlüssel nennt aber den ursprünglichen Beginn. Deshalb dort
    // nochmals nachsehen, wo die Ausweichzeile heute liegt.
    if (
      !occurrence &&
      exception?.kind === 'OVERRIDDEN' &&
      exception.overrideStartsAt &&
      exception.overrideEndsAt
    ) {
      const moved = expandSeries(
        toSeriesLike(series),
        exceptions,
        {
          from: new Date(exception.overrideStartsAt.getTime() - 1),
          to: new Date(exception.overrideEndsAt.getTime() + 1),
        },
        new Date(),
      )
      occurrence =
        moved.occurrences.find((o) => o.occurrenceStart.getTime() === occurrenceStart.getTime()) ??
        null
    }
    if (!occurrence && exception?.kind === 'SKIPPED') {
      throw new NotFoundException('Dieser Termin der Serie wurde abgesagt.')
    }
    if (!occurrence) {
      throw new NotFoundException('Diesen Termin der Serie gibt es nicht.')
    }

    const row = occurrence.overrideEntityId
      ? await em.getRepository(Event).findOne({ where: { id: occurrence.overrideEntityId } })
      : null

    return { series, occurrenceStart, occurrence, row }
  }

  /**
   * Sorgt dafür, dass es für dieses Vorkommen eine Zeile gibt.
   *
   * Gibt es schon eine, wird sie zurückgegeben; sonst entsteht sie mit den
   * **unveränderten** Werten des Vorkommens. Die eigentliche Änderung läuft
   * danach durch den gewöhnlichen Weg — so gelten dort dieselben Prüfungen und
   * derselbe Verlauf wie bei jedem anderen Termin.
   */
  async materializeFor(
    manager: EntityManager,
    series: RecurrenceSeries,
    occurrence: RecurrenceOccurrence,
    existing: Event | null,
  ): Promise<Event> {
    if (existing) return existing

    const proto = series.prototype as EventPrototype
    const zone = series.anchorTimezone || APP_TIMEZONE
    const startDate: PlainDate | null = proto.isAllDay
      ? localDateOf(occurrence.startsAt, zone)
      : null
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

    return this.writes.materialize(manager, series, occurrence.occurrenceStart, {
      startsAt: occurrence.startsAt,
      endsAt: occurrence.endsAt,
      startDate,
      endDate,
    })
  }

  /**
   * „Dieser und alle folgenden": schneidet die Serie und legt eine neue an.
   *
   * Gibt `null` zurück, wenn der Schnitt den Anfang trifft — dann ist „ab
   * hier" in Wahrheit „alle", und der Aufrufer behandelt es auch so.
   */
  async splitAt(
    manager: EntityManager,
    series: RecurrenceSeries,
    occurrence: RecurrenceOccurrence,
    request: UpdateEventRequest,
  ): Promise<RecurrenceSeries | null> {
    const exceptions = await this.writes.exceptionsOf(manager, series.id)
    if (
      previousOccurrenceStart(toSeriesLike(series), exceptions, occurrence.occurrenceStart) === null
    ) {
      return null
    }

    const prototype = applyToPrototype(series.prototype as EventPrototype, request)
    const anchorStartAt = request.startsAt ? new Date(request.startsAt) : occurrence.occurrenceStart
    const anchorEndAt = request.endsAt
      ? new Date(request.endsAt)
      : new Date(
          anchorStartAt.getTime() + (occurrence.endsAt.getTime() - occurrence.startsAt.getTime()),
        )

    return this.writes.splitSeries(manager, series, exceptions, occurrence.occurrenceStart, {
      prototype,
      anchorStartAt,
      anchorEndAt,
    })
  }

  /**
   * „Alle": Prototyp, Uhrzeit und Regel der ganzen Serie.
   *
   * Zwei Aufräumarbeiten hängen daran, und beide sind der Grund, warum das
   * nicht einfach ein `UPDATE` ist:
   *
   * 1. Wandert die **Uhrzeit**, wandern die Schlüssel der Ausnahmen mit.
   *    Sonst zeigte eine Absage auf einen Zeitpunkt, den die Serie nicht mehr
   *    hervorbringt — der abgesagte Termin wäre wieder da.
   * 2. Ändert sich die **Regel**, trifft sie manche Ausnahmen nicht mehr.
   *    Gestrichene Vorkommen, die es nicht mehr gibt, werden entfernt;
   *    abweichende Termine werden aus der Serie **gelöst** und bleiben als
   *    Einzeltermine bestehen. Sie zu löschen wäre falsch — es sind echte
   *    Termine, die jemand bewusst angelegt hat.
   */
  async updateAll(
    manager: EntityManager,
    series: RecurrenceSeries,
    occurrence: RecurrenceOccurrence,
    request: UpdateEventRequest,
  ): Promise<void> {
    const seriesRepo = manager.getRepository(RecurrenceSeries)
    const exceptionRepo = manager.getRepository(RecurrenceException)
    const zone = series.anchorTimezone || APP_TIMEZONE

    series.prototype = applyToPrototype(series.prototype as EventPrototype, request)

    // ── 1. Die Uhrzeit ───────────────────────────────────────────────────────
    if (request.startsAt) {
      const neu = wallClockOf(new Date(request.startsAt), zone)
      const alt = wallClockOf(occurrence.startsAt, zone)
      const gleich = neu.hour === alt.hour && neu.minute === alt.minute && neu.second === alt.second

      if (!gleich) {
        const exceptions = await this.writes.exceptionsOf(manager, series.id)
        for (const move of rekeyExceptions(exceptions, { zone, newTime: neu })) {
          await exceptionRepo.update(
            { seriesId: series.id, occurrenceStart: move.from },
            { occurrenceStart: move.to },
          )
          await manager
            .getRepository(Event)
            .update(
              { seriesId: series.id, seriesOccurrenceStart: move.from },
              { seriesOccurrenceStart: move.to },
            )
        }

        const ankerWall = wallClockOf(series.anchorStartAt, zone)
        const dauer = series.anchorEndAt.getTime() - series.anchorStartAt.getTime()
        series.anchorStartAt = resolveWallClock(withWallTime(ankerWall, neu), zone)
        series.anchorEndAt = request.endsAt
          ? new Date(
              series.anchorStartAt.getTime() +
                (new Date(request.endsAt).getTime() - new Date(request.startsAt).getTime()),
            )
          : new Date(series.anchorStartAt.getTime() + dauer)
      }
    }

    // ── 2. Die Regel ─────────────────────────────────────────────────────────
    if (request.recurrence) {
      await this.writes.updateSeries(manager, series, request.recurrence)

      const exceptions = await this.writes.exceptionsOf(manager, series.id)
      const fate = classifyExceptionsAfterRuleChange(toSeriesLike(series), exceptions)

      for (const dropped of fate.droppedSkips) {
        await exceptionRepo.delete({
          seriesId: series.id,
          occurrenceStart: dropped.occurrenceStart,
        })
      }
      for (const detached of fate.detachedOverrides) {
        if (detached.overrideEntityId) {
          await manager
            .getRepository(Event)
            .update(
              { id: detached.overrideEntityId },
              { seriesId: null, seriesOccurrenceStart: null },
            )
        }
        await exceptionRepo.delete({
          seriesId: series.id,
          occurrenceStart: detached.occurrenceStart,
        })
      }
    }

    await seriesRepo.save(series)
  }

  /** Löschen nach Wirkungsbereich. */
  async removeScoped(
    manager: EntityManager,
    series: RecurrenceSeries,
    occurrence: RecurrenceOccurrence,
    scope: SeriesEditScope,
  ): Promise<void> {
    if (scope === 'this') {
      await this.writes.skipOccurrence(manager, series, occurrence.occurrenceStart)
      return
    }

    if (scope === 'this_and_future') {
      const exceptions = await this.writes.exceptionsOf(manager, series.id)
      const cut = occurrence.occurrenceStart
      if (previousOccurrenceStart(toSeriesLike(series), exceptions, cut) === null) {
        await this.writes.deleteSeries(manager, series)
        return
      }

      // Alles jenseits des Schnitts gehoert nicht mehr zur Serie: die
      // Ausweichzeilen wandern als Einzeltermine in den Papierkorb, die
      // Ausnahmen verschwinden mit ihnen.
      for (const exception of exceptions) {
        if (exception.occurrenceStart.getTime() < cut.getTime()) continue
        if (exception.overrideEntityId) {
          await manager
            .getRepository(Event)
            .update(
              { id: exception.overrideEntityId },
              { seriesId: null, seriesOccurrenceStart: null },
            )
          await manager.getRepository(Event).softDelete({ id: exception.overrideEntityId })
        }
        await manager
          .getRepository(RecurrenceException)
          .delete({ seriesId: series.id, occurrenceStart: exception.occurrenceStart })
      }
      await manager.getRepository(RecurrenceSeries).update({ id: series.id }, { endsAt: cut })
      return
    }

    await this.writes.deleteSeries(manager, series)
  }

  /** Die Serie hinter einer Zeile — oder `null`, wenn es ein Einzeltermin ist. */
  async seriesOf(manager: EntityManager, event: Event): Promise<RecurrenceSeries | null> {
    if (!event.seriesId) return null
    const series = await manager
      .getRepository(RecurrenceSeries)
      .findOne({ where: { id: event.seriesId } })
    if (!series) throw new BadRequestException('Die Serie dieses Termins fehlt.')
    return series
  }
}

/**
 * Überträgt die geänderten Felder auf den Prototyp.
 *
 * Nur das Nicht-Zeitliche: wann eine Instanz liegt, sagen Regel und Anker.
 */
export function applyToPrototype(
  proto: EventPrototype,
  request: UpdateEventRequest,
): EventPrototype {
  return {
    ...proto,
    title: request.title ?? proto.title,
    descriptionMd:
      request.descriptionMd !== undefined ? request.descriptionMd : proto.descriptionMd,
    location: request.location !== undefined ? request.location : proto.location,
    // Kommt aufgelöst aus dem `EventsService` (`resolvePlace`): mit Ort trägt
    // `location` dessen Namen, ein freier Ort löst die Verknüpfung.
    placeId: request.placeId !== undefined ? request.placeId : (proto.placeId ?? null),
    travelBeforeMinutes: request.travelBeforeMinutes ?? proto.travelBeforeMinutes,
    travelAfterMinutes: request.travelAfterMinutes ?? proto.travelAfterMinutes,
    eventStatus: request.status ?? proto.eventStatus,
    blocksCapacity: request.blocksCapacity ?? proto.blocksCapacity,
    busy: request.busy ?? proto.busy ?? true,
    assigneeUserId:
      request.assigneeUserId !== undefined ? request.assigneeUserId : proto.assigneeUserId,
    tagIds: request.tagIds ?? proto.tagIds,
    // «Kein Ort» der Serie; ein Ort löscht die Marke (E8).
    notNeeded: settleNotNeeded(
      request.notNeeded ?? proto.notNeeded,
      {
        PLACE:
          ((request.location !== undefined ? request.location : proto.location) ?? '').trim() !==
          '',
      },
      'EVENT',
    ),
  }
}
