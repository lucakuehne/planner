import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import {
  APP_TIMEZONE,
  endOfLocalDayExclusive,
  endsAtForCount,
  firstOccurrenceStart,
  formatRecurrenceRule,
  nextOccurrences,
  parseInstanceKey,
  planSeriesSplit,
  previousOccurrenceStart,
  settleNotNeeded,
  type EventPrototype,
  type PlainDate,
  type RecurrenceExceptionLike,
  type RecurrenceInputDto,
  type RecurrenceSeriesLike,
} from '@planner/shared'
import { DataSource, In, type EntityManager } from 'typeorm'
import { copySeriesReminders } from '../notifications/reminder-writes'
import { Event } from '../events/event.entity'
import { RecurrenceException } from './recurrence-exception.entity'
import { RecurrenceSeries } from './recurrence-series.entity'

/**
 * Serien schreiben: anlegen, eine Instanz materialisieren, schneiden, löschen.
 *
 * Die Rechnung selbst steht in `@planner/shared` — hier wird nur ausgeführt,
 * was dort geplant wurde, und zwar in **einer** Transaktion. Eine Serie, deren
 * Schnitt zur Hälfte durchgeführt wurde, wäre der schlimmste denkbare Zustand:
 * Termine doppelt oder verschwunden, und keine Möglichkeit, es zu erkennen.
 */
@Injectable()
export class RecurrenceWriteService {
  constructor(private readonly dataSource: DataSource) {}

  /** Löst `<seriesId>@<ISO>` in Serie und Vorkommen auf. */
  async resolveInstance(
    id: string,
    manager?: EntityManager,
  ): Promise<{ series: RecurrenceSeries; occurrenceStart: Date } | null> {
    const parsed = parseInstanceKey(id)
    if (!parsed) return null

    const repo = (manager ?? this.dataSource).getRepository(RecurrenceSeries)
    const series = await repo.findOne({ where: { id: parsed.seriesId } })
    if (!series) throw new NotFoundException('Diese Serie gibt es nicht.')

    return { series, occurrenceStart: parsed.occurrenceStart }
  }

  /**
   * Legt eine Serie an und macht den übergebenen Termin zu ihrem **Anker**.
   *
   * Der Anker bekommt **keine** eigene Zeile. Er stünde sonst neben der
   * gerechneten ersten Instanz und wäre derselbe Termin zweimal.
   */
  async createSeries(
    manager: EntityManager,
    base: {
      workspaceId: string
      anchorStartAt: Date
      anchorEndAt: Date
      prototype: EventPrototype
    },
    input: RecurrenceInputDto,
  ): Promise<RecurrenceSeries> {
    const rrule = formatRecurrenceRule({
      freq: input.rule.freq,
      interval: input.rule.interval,
      byDay: input.rule.byDay,
      byMonthDay: input.rule.byMonthDay,
      byMonth: input.rule.byMonth,
    })
    const timezone = input.timezone ?? APP_TIMEZONE

    const repo = manager.getRepository(RecurrenceSeries)
    const draft = repo.create({
      workspaceId: base.workspaceId,
      entityType: 'EVENT',
      mode: 'RRULE',
      rrule,
      afterCompletionCount: null,
      afterCompletionUnit: null,
      anchorStartAt: base.anchorStartAt,
      anchorEndAt: base.anchorEndAt,
      anchorTimezone: timezone,
      endsAt: null,
      prototype: base.prototype,
      splitFromSeriesId: null,
    })

    draft.endsAt = this.resolveEnd(toSeriesLike(draft), input)

    // Geprueft wird VOR dem Speichern. Sonst schlaegt die Datenbankbedingung
    // zu und aus einer nachvollziehbaren Eingabe wird ein 500er.
    if (firstOccurrenceStart(toSeriesLike(draft), []) === null) {
      throw new BadRequestException('Diese Wiederholung ergibt keinen einzigen Termin.')
    }
    return repo.save(draft)
  }

  /** Ändert Regel und Ende einer bestehenden Serie („alle"). */
  async updateSeries(
    manager: EntityManager,
    series: RecurrenceSeries,
    input: RecurrenceInputDto,
  ): Promise<RecurrenceSeries> {
    series.rrule = formatRecurrenceRule({
      freq: input.rule.freq,
      interval: input.rule.interval,
      byDay: input.rule.byDay,
      byMonthDay: input.rule.byMonthDay,
      byMonth: input.rule.byMonth,
    })
    series.anchorTimezone = input.timezone ?? series.anchorTimezone
    series.endsAt = this.resolveEnd(toSeriesLike(series), input)

    return manager.getRepository(RecurrenceSeries).save(series)
  }

  /**
   * „Nur dieser": macht aus einem gerechneten Vorkommen eine echte Zeile.
   *
   * Erzeugt die Ausweichzeile **und** die Ausnahme, die sie an die Stelle des
   * Vorkommens setzt. Beides zusammen oder gar nicht — eine Zeile ohne
   * Ausnahme stünde neben der weiterhin gerechneten Instanz, also doppelt.
   */
  async materialize(
    manager: EntityManager,
    series: RecurrenceSeries,
    occurrenceStart: Date,
    values: {
      startsAt: Date
      endsAt: Date
      startDate: PlainDate | null
      endDate: PlainDate | null
    },
  ): Promise<Event> {
    const proto = series.prototype as EventPrototype
    const events = manager.getRepository(Event)

    const saved = await events.save(
      events.create({
        workspaceId: series.workspaceId,
        title: proto.title,
        descriptionMd: proto.descriptionMd,
        location: proto.location,
        // Ein endgültig gelöschter Ort steht noch im Prototyp: dann frei.
        placeId: await livePlaceId(manager, series.workspaceId, proto.placeId ?? null),
        // Die Ausweichzeile erbt «Kein Ort» der Serie (Vervollständigen, 5.4).
        notNeeded: settleNotNeeded(
          proto.notNeeded,
          { PLACE: (proto.location ?? '').trim() !== '' },
          'EVENT',
        ),
        startsAt: values.startsAt,
        endsAt: values.endsAt,
        isAllDay: proto.isAllDay,
        startDate: values.startDate,
        endDate: values.endDate,
        travelBeforeMinutes: proto.travelBeforeMinutes,
        travelAfterMinutes: proto.travelAfterMinutes,
        eventStatus: proto.eventStatus,
        blocksCapacity: proto.blocksCapacity,
        // Ältere Prototypen kennen das Feld nicht: fehlend heisst «belegt».
        busy: proto.busy ?? true,
        assigneeUserId: proto.assigneeUserId,
        seriesId: series.id,
        seriesOccurrenceStart: occurrenceStart,
      }),
    )

    await this.upsertException(manager, {
      workspaceId: series.workspaceId,
      seriesId: series.id,
      occurrenceStart,
      kind: 'OVERRIDDEN',
      overrideEntityId: saved.id,
    })
    // Die Ausweichzeile erinnert beim Entstehen wie ihre Serie.
    await copySeriesReminders(manager, series.id, { eventId: saved.id })
    // … und trägt ihre Tags: sonst verlöre sie mit der ersten Einzeländerung
    // Farbe und Platz im Tag-Filter. Nur Tags, die es im Mandanten noch gibt —
    // ein inzwischen gelöschter steht womöglich noch im Prototyp.
    if (proto.tagIds?.length) {
      await manager.query(
        `INSERT INTO taggables (workspace_id, tag_id, entity_type, entity_id)
         SELECT $1, t.id, 'EVENT', $2 FROM tags t
          WHERE t.workspace_id = $1 AND t.id::text = ANY($3::text[])
         ON CONFLICT DO NOTHING`,
        [series.workspaceId, saved.id, proto.tagIds],
      )
    }
    return saved
  }

  /** „Nur dieser" löschen: das Vorkommen fällt aus. */
  async skipOccurrence(
    manager: EntityManager,
    series: RecurrenceSeries,
    occurrenceStart: Date,
  ): Promise<void> {
    // Eine bereits materialisierte Instanz verschwindet mit ihrer Zeile — sie
    // wandert in den Papierkorb, weil sie echter Inhalt ist.
    const existing = await manager.getRepository(RecurrenceException).findOne({
      where: { seriesId: series.id, occurrenceStart },
    })
    if (existing?.overrideEntityId) {
      await manager.getRepository(Event).softDelete({ id: existing.overrideEntityId })
    }

    await this.upsertException(manager, {
      workspaceId: series.workspaceId,
      seriesId: series.id,
      occurrenceStart,
      kind: 'SKIPPED',
      overrideEntityId: null,
    })
  }

  /**
   * Rückgängig von «nur dieser löschen» (Diktat): die Ausnahme SKIPPED fällt
   * weg. Gab es eine Ausweichzeile, kommt sie aus dem Papierkorb zurück und
   * die Ausnahme wird wieder OVERRIDDEN. `ALREADY`: das Vorkommen ist nicht
   * mehr übersprungen; `GONE`: die Ausweichzeile ist endgültig weg.
   */
  async unskipOccurrence(
    manager: EntityManager,
    series: RecurrenceSeries,
    occurrenceStart: Date,
    overrideEntityId: string | null,
  ): Promise<'RESTORED' | 'ALREADY' | 'GONE'> {
    const repo = manager.getRepository(RecurrenceException)
    const existing = await repo.findOne({ where: { seriesId: series.id, occurrenceStart } })
    if (!existing || existing.kind !== 'SKIPPED') return 'ALREADY'
    if (overrideEntityId) {
      const restored = await manager.query<Array<{ id: string }>>(
        `UPDATE events SET deleted_at = NULL, updated_at = now()
          WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NOT NULL
          RETURNING id`,
        [overrideEntityId, series.workspaceId],
      )
      if (restored.length === 0) return 'GONE'
      await repo.update({ id: existing.id }, { kind: 'OVERRIDDEN', overrideEntityId })
      return 'RESTORED'
    }
    await repo.delete({ id: existing.id })
    return 'RESTORED'
  }

  /**
   * „Dieser und alle folgenden": die alte Serie endet, eine neue beginnt.
   *
   * Gibt `null` zurück, wenn vor dem Schnitt nichts übrig bliebe — dann ist
   * „ab hier" in Wahrheit „alle", und der Aufrufer behandelt es auch so. Eine
   * Serie ohne ein einziges Vorkommen wäre eine Leiche im Datenbestand.
   */
  async splitSeries(
    manager: EntityManager,
    series: RecurrenceSeries,
    exceptions: readonly RecurrenceExceptionLike[],
    cutAt: Date,
    changes: { prototype?: EventPrototype; anchorStartAt?: Date; anchorEndAt?: Date },
  ): Promise<RecurrenceSeries | null> {
    const like = toSeriesLike(series)
    if (previousOccurrenceStart(like, exceptions, cutAt) === null) return null

    const plan = planSeriesSplit(like, exceptions, cutAt)

    const seriesRepo = manager.getRepository(RecurrenceSeries)
    const exceptionRepo = manager.getRepository(RecurrenceException)

    // Die Abweichung genau auf dem Schnitt wird vom Schnitt ueberholt: die
    // neue Serie beginnt mit den neuen Werten. Ihre Zeile wird hart entfernt,
    // nicht in den Papierkorb gelegt - sie war nie ein eigener Termin.
    if (plan.exceptionAtCut?.overrideEntityId) {
      await manager.getRepository(Event).delete({ id: plan.exceptionAtCut.overrideEntityId })
    }
    if (plan.exceptionAtCut) {
      await exceptionRepo.delete({ seriesId: series.id, occurrenceStart: cutAt })
    }

    const neu = await seriesRepo.save(
      seriesRepo.create({
        workspaceId: series.workspaceId,
        entityType: series.entityType,
        mode: series.mode,
        rrule: series.rrule,
        afterCompletionCount: series.afterCompletionCount,
        afterCompletionUnit: series.afterCompletionUnit,
        anchorStartAt: changes.anchorStartAt ?? cutAt,
        anchorEndAt:
          changes.anchorEndAt ??
          new Date(
            cutAt.getTime() + (series.anchorEndAt.getTime() - series.anchorStartAt.getTime()),
          ),
        anchorTimezone: series.anchorTimezone,
        endsAt: plan.newEndsAt,
        prototype: changes.prototype ?? series.prototype,
        splitFromSeriesId: series.id,
      }),
    )
    // Die neue Serie erinnert wie die alte — bis jemand es ändert.
    await copySeriesReminders(manager, series.id, { seriesId: neu.id })

    // Die Ausnahmen ab dem Schnitt gehoeren zur neuen Serie - samt ihren
    // Ausweichzeilen, die auf sie zeigen.
    for (const moved of plan.movedExceptions) {
      await exceptionRepo.update(
        { seriesId: series.id, occurrenceStart: moved.occurrenceStart },
        { seriesId: neu.id },
      )
      if (moved.overrideEntityId) {
        await manager
          .getRepository(Event)
          .update({ id: moved.overrideEntityId }, { seriesId: neu.id })
      }
    }

    await seriesRepo.update({ id: series.id }, { endsAt: plan.originalEndsAt })
    return neu
  }

  /**
   * Eine ganze Serie auflösen.
   *
   * Zuerst die Ausweichzeilen aus der Serie **lösen** — sie werden
   * Einzeltermine und landen als solche im Papierkorb —, dann die Serie hart
   * entfernen. Der Fremdschlüssel `ON DELETE RESTRICT` erzwingt genau diese
   * Reihenfolge; wer sie umdreht, bekommt einen Fehler statt verwaister Zeilen.
   */
  async deleteSeries(manager: EntityManager, series: RecurrenceSeries): Promise<void> {
    const events = manager.getRepository(Event)
    const rows = await events.find({ where: { seriesId: series.id } })

    for (const row of rows) {
      await events.update({ id: row.id }, { seriesId: null, seriesOccurrenceStart: null })
      await events.softDelete({ id: row.id })
    }
    await manager.getRepository(RecurrenceException).delete({ seriesId: series.id })
    await manager.getRepository(RecurrenceSeries).delete({ id: series.id })
  }

  /** Die Ausnahmen einer Serie in der Form, die die Rechnung versteht. */
  async exceptionsOf(manager: EntityManager, seriesId: string): Promise<RecurrenceExceptionLike[]> {
    const rows = await manager.getRepository(RecurrenceException).find({ where: { seriesId } })
    const overrideIds = rows.map((row) => row.overrideEntityId).filter((id): id is string => !!id)
    const events: Event[] =
      overrideIds.length > 0
        ? await manager.getRepository(Event).find({ where: { id: In(overrideIds) } })
        : []
    const byId = new Map(events.map((event) => [event.id, event]))

    return rows.map((row) => ({
      seriesId: row.seriesId,
      occurrenceStart: row.occurrenceStart,
      kind: row.kind,
      overrideEntityId: row.overrideEntityId,
      overrideStartsAt: row.overrideEntityId
        ? (byId.get(row.overrideEntityId)?.startsAt ?? null)
        : null,
      overrideEndsAt: row.overrideEntityId
        ? (byId.get(row.overrideEntityId)?.endsAt ?? null)
        : null,
    }))
  }

  /**
   * Die erste Instanz einer Serie ab einem Zeitpunkt — für die Antwort auf
   * „Serie angelegt".
   */
  firstInstanceAfter(series: RecurrenceSeries, from: Date, now: Date) {
    return nextOccurrences(toSeriesLike(series), [], from, 1, now)[0] ?? null
  }

  // ── Intern ─────────────────────────────────────────────────────────────────

  /**
   * Aus der Eingabeform des Editors wird ein Zeitpunkt.
   *
   * „Endet nach zwölf Terminen" ist eine Absicht, keine Speicherform: gehalten
   * wird nur die Grenze. Eine zweite Spalte für die Absicht wäre eine zweite
   * Wahrheit über dasselbe und liefe beim ersten Regelwechsel auseinander.
   */
  private resolveEnd(series: RecurrenceSeriesLike, input: RecurrenceInputDto): Date | null {
    if (input.end.kind === 'NEVER') return null
    if (input.end.kind === 'UNTIL')
      return endOfLocalDayExclusive(input.end.lastDate, series.anchorTimezone)

    const endsAt = endsAtForCount(series, input.end.count)
    if (!endsAt) {
      throw new BadRequestException(`Diese Wiederholung ergibt keine ${input.end.count} Termine.`)
    }
    return endsAt
  }

  private async upsertException(
    manager: EntityManager,
    values: {
      workspaceId: string
      seriesId: string
      occurrenceStart: Date
      kind: 'SKIPPED' | 'OVERRIDDEN'
      overrideEntityId: string | null
    },
  ): Promise<void> {
    const repo = manager.getRepository(RecurrenceException)
    const existing = await repo.findOne({
      where: { seriesId: values.seriesId, occurrenceStart: values.occurrenceStart },
    })
    if (existing) {
      await repo.update(
        { id: existing.id },
        { kind: values.kind, overrideEntityId: values.overrideEntityId },
      )
      return
    }
    await repo.save(repo.create(values))
  }
}

/** Die Entität in der Form, die die Rechnung in `/shared` versteht. */
export function toSeriesLike(series: RecurrenceSeries): RecurrenceSeriesLike {
  const proto = series.prototype as EventPrototype
  return {
    id: series.id,
    entityType: series.entityType,
    mode: series.mode,
    rrule: series.rrule,
    anchorStartAt: series.anchorStartAt,
    anchorEndAt: series.anchorEndAt,
    anchorTimezone: series.anchorTimezone,
    endsAt: series.endsAt,
    afterCompletionCount: series.afterCompletionCount,
    afterCompletionUnit: series.afterCompletionUnit,
    paddingBeforeMinutes: proto.travelBeforeMinutes ?? 0,
    paddingAfterMinutes: proto.travelAfterMinutes ?? 0,
  }
}

/**
 * Der Ort aus einem Prototyp, wenn es ihn noch gibt (auch im Papierkorb, E12).
 * Ein endgültig gelöschter Ort liesse das Einfügen am Fremdschlüssel scheitern.
 */
async function livePlaceId(
  manager: EntityManager,
  workspaceId: string,
  placeId: string | null,
): Promise<string | null> {
  if (!placeId) return null
  const rows = await manager.query<Array<{ id: string }>>(
    `SELECT id FROM shops WHERE id::text = $1 AND workspace_id = $2`,
    [placeId, workspaceId],
  )
  return rows[0]?.id ?? null
}
