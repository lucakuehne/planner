import { Injectable } from '@nestjs/common'
import {
  addLocalDays,
  APP_TIMEZONE,
  localDateOf,
  nextAfterCompletion,
  nextShopTripDate,
  settleNotNeeded,
  slotStart,
  startOfLocalDay,
  type AfterCompletionInputDto,
  type IsoWeekday,
  type PlanSlot,
  type TaskPrototype,
} from '@planner/shared'
import { IsNull, type EntityManager } from 'typeorm'
import { placeTask } from '../common/sort-order'
import { existingPlaceIds, replaceTaskPlaces } from '../tasks/task-places'
import { Task } from '../tasks/task.entity'
import { TimeBlock } from '../time-blocks/time-block.entity'
import { RecurrenceSeries } from './recurrence-series.entity'

/**
 * „X nach Erledigung" an einer Aufgabe.
 *
 * Eine **eingebaute Funktion**, keine Automatisierungsregel — so steht es im
 * Plan, und zwar aus zwei Gründen: sie muss auch dann wirken, wenn nie jemand
 * eine Regel anlegt, und sie darf nicht in die Kaskadenzählung der späteren
 * Engine fallen.
 *
 * Anders als bei Terminen sind Aufgaben-Instanzen **echte Zeilen**. Eine
 * Aufgabe hat einen Status, Unteraufgaben, Kommentare und Zeitblöcke; nichts
 * davon liesse sich an einem gerechneten Vorkommen festmachen. Die nächste
 * Zeile entsteht deshalb erst beim Abhaken — und genau das verhindert den
 * Stau überfälliger Instanzen, den ein fester Rhythmus erzeugen würde.
 */
@Injectable()
export class TaskSeriesService {
  /** Legt die Serie einer wiederkehrenden Aufgabe an und hängt sie daran. */
  async attach(
    manager: EntityManager,
    task: Task,
    input: AfterCompletionInputDto,
    /** Wochentag-Einrastung und Zeitblock eines wiederkehrenden Einkaufs. */
    planSlot?: PlanSlot | null,
    /** Die möglichen Orte der Aufgabe; fehlt die Angabe, werden sie gelesen. */
    placeIds?: readonly string[],
  ): Promise<RecurrenceSeries> {
    const places =
      placeIds ??
      (
        await manager.query<Array<{ shop_id: string }>>(
          `SELECT shop_id FROM task_places WHERE task_id = $1 ORDER BY shop_id`,
          [task.id],
        )
      ).map((row) => row.shop_id)
    const repo = manager.getRepository(RecurrenceSeries)
    const prototype: TaskPrototype = {
      title: task.title,
      descriptionMd: task.descriptionMd,
      estimatedDurationMinutes: task.estimatedDurationMinutes,
      assigneeUserId: task.assigneeUserId,
      tagIds: [],
      reminderOffsetMinutes: task.reminderOffsetMinutes,
      dueOffsetDays: input.dueOffsetDays,
      // Der Nachfolger entsteht aus dem Prototyp — ohne den Laden ginge der
      // nächste Wocheneinkauf nirgendwohin.
      shopId: task.shopId ?? null,
      // Ebenso die möglichen Orte (Entwurf Orte, 5.2).
      placeIds: [...places],
      // «Ignorieren» gilt für die Serie (Vervollständigen, E13).
      notNeeded: [...(task.notNeeded ?? [])],
      planSlot: planSlot ? normalizePlanSlot(planSlot) : null,
    }

    const anchor = task.earliestStartAt ?? task.createdAt ?? new Date()
    const series = await repo.save(
      repo.create({
        workspaceId: task.workspaceId,
        entityType: 'TASK',
        mode: 'AFTER_COMPLETION',
        rrule: null,
        afterCompletionCount: input.offset.count,
        afterCompletionUnit: input.offset.unit,
        anchorStartAt: anchor,
        anchorEndAt: anchor,
        anchorTimezone: APP_TIMEZONE,
        endsAt: null,
        prototype,
        splitFromSeriesId: null,
      }),
    )

    await manager
      .getRepository(Task)
      .update({ id: task.id }, { seriesId: series.id, seriesOccurrenceStart: anchor })
    return series
  }

  /** Löst eine Aufgabe von ihrer Serie — und entfernt die Serie, wenn sie leer wird. */
  async detach(manager: EntityManager, task: Task): Promise<void> {
    if (!task.seriesId) return
    const seriesId = task.seriesId

    await manager
      .getRepository(Task)
      .update({ id: task.id }, { seriesId: null, seriesOccurrenceStart: null })

    const rest = await manager
      .getRepository(Task)
      .count({ where: { seriesId, deletedAt: IsNull() } })
    if (rest === 0) await manager.getRepository(RecurrenceSeries).delete({ id: seriesId })
  }

  /**
   * Ändert Abstand und Deadline-Versatz einer bestehenden Serie.
   *
   * `planSlot` bleibt (der Prototyp wird gespreizt): wer beim Wocheneinkauf
   * «alle 2 Wochen» einstellt, behält Wochentag und Uhrzeit.
   */
  async retune(
    manager: EntityManager,
    series: RecurrenceSeries,
    input: AfterCompletionInputDto,
  ): Promise<void> {
    const prototype = series.prototype as TaskPrototype
    await manager.getRepository(RecurrenceSeries).update(
      { id: series.id },
      {
        afterCompletionCount: input.offset.count,
        afterCompletionUnit: input.offset.unit,
        prototype: { ...prototype, dueOffsetDays: input.dueOffsetDays },
      },
    )
  }

  /**
   * Erzeugt die nächste Instanz — beim Abhaken, in derselben Transaktion.
   *
   * Zusammen zu committen ist hier kein Luxus: bräche der Nachfolger nach dem
   * Abschluss weg, wäre die Kette stillschweigend gerissen, und niemand
   * bemerkte es, bis der Termin ausbleibt.
   *
   * Gibt `null` zurück, wenn es schon eine offene Instanz gibt. Der
   * Eindeutigkeitsindex `ux_tasks_open_series_instance` sichert das zusätzlich
   * ab — zweimaliges Abhaken erzeugt zwei verschiedene Schlüssel und liefe
   * sonst durch.
   *
   * Die Schritte legt danach der Aufrufer an (`TasksService`): aus der Vorlage
   * `templateId`, die der Nachfolger mitnimmt. Alle Felder der Aufgabe selbst
   * kommen aus dem Prototyp, nie aus der Vorlage.
   */
  async spawnNext(
    manager: EntityManager,
    series: RecurrenceSeries,
    completedAt: Date,
    /** `series_occurrence_start` der abgehakten Instanz — der Bezug der Einrastung. */
    previousOccurrenceStart?: Date | null,
    /** Die abgehakte Aufgabe: ihr Platz in der Reihenfolge geht an die Folgeaufgabe. */
    predecessorId?: string | null,
    /** Die lebende Vorlage der abgehakten Instanz. */
    templateId?: string | null,
  ): Promise<Task | null> {
    if (series.mode !== 'AFTER_COMPLETION') return null
    if (!series.afterCompletionCount || !series.afterCompletionUnit) return null

    const tasks = manager.getRepository(Task)
    // `IsNull()` und nicht `null`: TypeORM lässt eine schlichte `null` in der
    // Bedingung stillschweigend fallen — die Abfrage zählte dann ALLE Aufgaben
    // der Serie, und nach dem ersten Abhaken entstünde nie wieder eine.
    const offen = await tasks.count({
      where: { seriesId: series.id, completedAt: IsNull(), deletedAt: IsNull() },
    })
    if (offen > 0) return null

    const proto = series.prototype as TaskPrototype
    const zone = series.anchorTimezone || APP_TIMEZONE
    const planSlot = proto.planSlot ?? null
    // Die Einrastung rechnet in Wochen; hat jemand die Serie auf Tage oder
    // Monate umgestellt, gilt wieder die schlichte Rechnung.
    const { occurrenceStart, latestEndAt } =
      planSlot && series.afterCompletionUnit === 'WEEK'
        ? nextShopTrip(
            planSlot,
            series.afterCompletionCount,
            completedAt,
            previousOccurrenceStart,
            {
              zone,
              dueOffsetDays: proto.dueOffsetDays,
            },
          )
        : nextAfterCompletion(
            completedAt,
            { count: series.afterCompletionCount, unit: series.afterCompletionUnit },
            zone,
            proto.dueOffsetDays,
          )

    // Der Status kommt aus dem Status-Set des Mandanten, nicht aus dem
    // Prototyp: das Set kann sich seit dem Anlegen geändert haben.
    const statusRows = await manager.query<Array<{ id: string }>>(
      `SELECT s.id FROM statuses s
         JOIN status_sets ss ON ss.id = s.status_set_id
        WHERE ss.workspace_id = $1 AND ss.is_default AND ss.deleted_at IS NULL
          AND s.category = 'OPEN'
        ORDER BY s.sort_order ASC LIMIT 1`,
      [series.workspaceId],
    )
    const statusId = statusRows[0]?.id
    if (!statusId) return null

    // Die Folgeaufgabe übernimmt den Platz der erledigten (eigene Reihenfolge).
    const sortOrder = await this.successorPlace(manager, series.workspaceId, predecessorId ?? null)

    const successor = await tasks.save(
      tasks.create({
        workspaceId: series.workspaceId,
        shopId: await this.usableShopId(manager, series.workspaceId, proto.shopId ?? null),
        title: proto.title,
        descriptionMd: proto.descriptionMd,
        statusId,
        assigneeUserId: proto.assigneeUserId,
        earliestStartAt: occurrenceStart,
        latestEndAt,
        estimatedDurationMinutes: proto.estimatedDurationMinutes,
        reminderOffsetMinutes: proto.reminderOffsetMinutes,
        // Die Marken der Serie, ohne die für Angaben mit Wert (Löschregel).
        notNeeded: settleNotNeeded(proto.notNeeded, {
          DURATION: proto.estimatedDurationMinutes !== null,
          DEADLINE: proto.dueOffsetDays !== null,
          PLACE: Boolean(proto.shopId) || (proto.placeIds ?? []).length > 0,
        }),
        sortOrder,
        templateId: templateId ?? null,
        seriesId: series.id,
        seriesOccurrenceStart: await this.freeOccurrenceKey(manager, series.id, occurrenceStart),
      }),
    )

    // Die möglichen Orte aus dem Prototyp, soweit es sie noch gibt.
    const placeIds = await existingPlaceIds(manager, series.workspaceId, proto.placeIds ?? [])
    if (placeIds.length > 0) {
      await replaceTaskPlaces(manager, series.workspaceId, successor.id, placeIds)
    }

    /*
     * Mit Uhrzeit bekommt der Nachfolger seinen Zeitblock gleich mit — in
     * derselben Transaktion, damit der nächste Einkauf schon im Kalender
     * steht. `removeUntouchedSuccessor` erkennt diesen Block am Zeitpunkt
     * seines Entstehens und hält ihn nicht für Arbeit am Nachfolger.
     */
    if (planSlot?.startTime) {
      const blocks = manager.getRepository(TimeBlock)
      const startsAt = slotStart(localDateOf(occurrenceStart, zone), planSlot.startTime, zone)
      await blocks.save(
        blocks.create({
          workspaceId: series.workspaceId,
          taskId: successor.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + planSlot.durationMinutes * 60_000),
        }),
      )
    }
    return successor
  }

  /**
   * Der Schlüssel der neuen Instanz (`ux_tasks_series_occurrence`).
   *
   * Gerechnet wird ab dem Tag des Abhakens. Zwei Instanzen, die am selben Tag
   * erledigt werden, ergeben deshalb dasselbe Datum — zu Recht, aber der
   * Schlüssel darf je Serie nur einmal vorkommen. Ist er vergeben, rückt er um
   * Millisekunden weiter: Der Kalendertag, an dem der Wocheneinkauf einrastet,
   * bleibt gleich, und das sichtbare Datum steht in `earliest_start_at`.
   *
   * Aufgaben im Papierkorb zählen mit, obwohl der Index sie auslässt: Sonst
   * scheiterte ihr Wiederherstellen am inzwischen neu vergebenen Schlüssel.
   */
  private async freeOccurrenceKey(
    manager: EntityManager,
    seriesId: string,
    occurrenceStart: Date,
  ): Promise<Date> {
    const rows = await manager.query<Array<{ key: Date }>>(
      `SELECT series_occurrence_start AS key FROM tasks
        WHERE series_id = $1 AND series_occurrence_start >= $2`,
      [seriesId, occurrenceStart],
    )
    const taken = new Set(rows.map((row) => row.key.getTime()))
    let key = occurrenceStart.getTime()
    while (taken.has(key)) key += 1
    return new Date(key)
  }

  /**
   * Der Platz der Folgeaufgabe in der eigenen Reihenfolge
   * (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 2.2 und 6.2).
   *
   * Sie übernimmt den Wert der erledigten Vorgängerin, und die Vorgängerin
   * rückt ans Ende ihrer Gruppe. So rutscht «Blumen giessen» nicht bei jedem
   * Abhaken ans Ende, und es halbiert sich keine Lücke. Geschrieben wird roh
   * und ohne `updated_at`.
   *
   * Ohne Vorgängerin auf oberster Ebene (Unteraufgabe, gelöscht, fehlend)
   * kommt die Folgeaufgabe wie jede neue Aufgabe ans Ende.
   */
  private async successorPlace(
    manager: EntityManager,
    workspaceId: string,
    predecessorId: string | null,
  ): Promise<string> {
    const group = { workspaceId, parentTaskId: null }
    if (predecessorId) {
      const rows = await manager.query<Array<{ parent_task_id: string | null }>>(
        `SELECT parent_task_id FROM tasks WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
        [predecessorId, workspaceId],
      )
      if (rows[0] && rows[0].parent_task_id === null) {
        // Das Ende ohne die Vorgängerin selbst; erst danach ihren (womöglich
        // eben neu verteilten) Wert lesen.
        const end = await placeTask(manager, { ...group, taskId: predecessorId }, {})
        const [own] = await manager.query<Array<{ sort_order: string }>>(
          `SELECT sort_order FROM tasks WHERE id = $1`,
          [predecessorId],
        )
        await manager.query(`UPDATE tasks SET sort_order = $2 WHERE id = $1`, [
          predecessorId,
          end.sortOrder,
        ])
        return own!.sort_order
      }
    }
    return String((await placeTask(manager, group, {})).sortOrder)
  }

  /**
   * Räumt einen **unberührten** Nachfolger weg, wenn die Aufgabe wieder
   * geöffnet wird.
   *
   * Unberührt heisst: nie geändert, keine Zeitblöcke, keine Kommentare, keine
   * eigenen Schritte. Ein Schritt berührt die Zeile des Nachfolgers nicht — er
   * ist trotzdem Arbeit an ihm, und er verschwände mit ihm.
   *
   * Die aus der Vorlage **mitgelieferten** Schritte (dieselbe Transaktion,
   * dieselbe `created_at`) zählen nicht, solange auch sie niemand angefasst hat:
   * nicht geändert, erledigt oder gelöscht, ohne Zeitblock, Kommentar und
   * Sendung. Orte und Abhängigkeiten hinterlassen an der Aufgabe keine Spur,
   * wohl aber im Verlauf; deshalb zählt dort jeder Eintrag ausser «created».
   * Umsortieren ist wie überall keine Änderung, und reine Tag-Änderungen stehen
   * nicht im Verlauf. Ein herausgelöster oder endgültig gelöschter Schritt
   * hängt nicht mehr am Nachfolger und zählt darum auch nicht.
   *
   * Entfernt wird hier nicht: der Aufrufer legt den Nachfolger samt Schritten
   * in den Papierkorb und meldet es, damit Verlauf und offene Ansichten stimmen.
   *
   * Wer am Nachfolger schon gearbeitet hat, soll ihn **nicht** verlieren —
   * sonst verschwände Arbeit durch einen Klick, der bloss „doch noch nicht
   * fertig" bedeuten sollte. Beide offen stehen lassen geht aber auch nicht:
   * eine wiederkehrende Aufgabe hat genau eine offene Instanz, und der
   * Eindeutigkeitsindex `ux_tasks_open_series_instance` hält das fest. Bleibt
   * als einziger ehrlicher Ausgang die Absage — mit dem Hinweis, was zu tun
   * ist. Sie meldet `blocked`, der Aufrufer macht daraus einen 409.
   *
   * `{ removed: false, blocked: false }` heisst schlicht: es gab keinen
   * Nachfolger. Das ist der Normalfall beim zweiten Wiederöffnen und darf
   * nicht als Konflikt durchgehen.
   */
  async removeUntouchedSuccessor(
    manager: EntityManager,
    series: RecurrenceSeries,
    exceptTaskId: string,
  ): Promise<{ removed: Task | null; blocked: boolean }> {
    const tasks = manager.getRepository(Task)
    // Gesperrt prüfen, Eltern vor Schritten: Eine reine Feldänderung nimmt die
    // Graph-Sperre nicht und ginge sonst zwischen Prüfen und Weglegen verloren.
    for (const column of ['id', 'parent_task_id']) {
      await manager.query(
        `SELECT id FROM tasks
          WHERE ${column} IN (SELECT o.id FROM tasks o
                               WHERE o.series_id = $1 AND o.id <> $2
                                 AND o.completed_at IS NULL AND o.deleted_at IS NULL)
          ORDER BY id FOR UPDATE`,
        [series.id, exceptTaskId],
      )
    }
    const kandidaten = await tasks.find({
      where: { seriesId: series.id, completedAt: IsNull(), deletedAt: IsNull() },
    })

    let blocked = false
    /*
     * Ein Wocheneinkauf mit Uhrzeit bekommt seinen Zeitblock vom System, im
     * selben Augenblick wie der Nachfolger selbst. Dieser Block ist keine
     * Arbeit am Nachfolger — zählte er, gäbe jedes Wieder-Öffnen eines
     * solchen Einkaufs 409 `SUCCESSOR_IN_USE`. Erkannt wird er daran, dass
     * er höchstens eine Sekunde nach der Aufgabe entstand und seither nicht
     * verschoben wurde (verschoben hat ihn jemand, und das ist Planung).
     */
    const systemBlocks = Boolean((series.prototype as TaskPrototype).planSlot?.startTime)

    for (const kandidat of kandidaten) {
      if (kandidat.id === exceptTaskId) continue
      if (kandidat.updatedAt.getTime() - kandidat.createdAt.getTime() > 1000) {
        blocked = true
        continue
      }

      const spuren = await manager.query<Array<{ count: string }>>(
        `SELECT (SELECT count(*) FROM time_blocks b
                  WHERE b.task_id = t.id
                    AND NOT ($2::boolean
                         AND b.created_at <= t.created_at + interval '1 second'
                         AND b.updated_at <= b.created_at + interval '1 second'))
              + (SELECT count(*) FROM comments
                  WHERE entity_type = 'TASK' AND entity_id = t.id)
              + (SELECT count(*) FROM tasks c
                  WHERE c.parent_task_id = t.id
                    AND CASE WHEN c.created_at <> t.created_at THEN c.deleted_at IS NULL
                        ELSE c.deleted_at IS NOT NULL OR c.completed_at IS NOT NULL
                          OR c.updated_at > c.created_at + interval '1 second'
                          OR EXISTS (SELECT 1 FROM time_blocks cb WHERE cb.task_id = c.id)
                          OR EXISTS (SELECT 1 FROM comments cc
                                      WHERE cc.entity_type = 'TASK' AND cc.entity_id = c.id)
                          OR EXISTS (SELECT 1 FROM shipments cs
                                      WHERE cs.task_id = c.id AND cs.deleted_at IS NULL)
                          OR EXISTS (SELECT 1 FROM activity_log cl
                                      WHERE cl.entity_type = 'TASK' AND cl.entity_id = c.id
                                        AND cl.action <> 'created')
                        END) AS count
           FROM tasks t WHERE t.id = $1`,
        [kandidat.id, systemBlocks],
      )
      if (Number(spuren[0]?.count ?? 0) > 0) {
        blocked = true
        continue
      }

      // Die Blöcke des Systems gehen mit: sonst hingen sie an einer Aufgabe
      // im Papierkorb und belegten weiter den Kalender.
      await manager.query(`DELETE FROM time_blocks WHERE task_id = $1`, [kandidat.id])
      return { removed: kandidat, blocked: false }
    }
    return { removed: null, blocked }
  }

  /**
   * Der Laden aus dem Prototyp, wenn es ihn noch gibt.
   *
   * Auch einer im Papierkorb bleibt verknüpft (ein Wiederherstellen verbindet
   * den Einkauf wieder). Wurde er endgültig gelöscht, scheiterte das Einfügen
   * am Fremdschlüssel — und mit ihm das ganze Abhaken.
   */
  private async usableShopId(
    manager: EntityManager,
    workspaceId: string,
    shopId: string | null,
  ): Promise<string | null> {
    if (!shopId) return null
    const rows = await manager.query<Array<{ id: string }>>(
      `SELECT id FROM shops WHERE id::text = $1 AND workspace_id = $2`,
      [shopId, workspaceId],
    )
    return rows[0]?.id ?? null
  }
}

/** Aufsteigend und ohne Doppel — so steht der Rhythmus einheitlich im Prototyp. */
function normalizePlanSlot(slot: PlanSlot): PlanSlot {
  const weekdays = [...new Set(slot.weekdays)].sort((a, b) => a - b) as IsoWeekday[]
  return { weekdays, startTime: slot.startTime, durationMinutes: slot.durationMinutes }
}

/**
 * Der nächste Wocheneinkauf: auf einem der gewählten Wochentage, gezählt ab
 * dem späteren von «abgehakt am» und «geplant am» (`nextShopTripDate`).
 *
 * Beginn und Deadline in Speicherform: Beginn = 00:00 Ortszeit, Deadline =
 * exklusive Grenze nach `dueOffsetDays` Kalendertagen. Direkt gerechnet und
 * nicht über die Normalisierung der Aufgaben — die ist für Eingaben gedacht.
 */
function nextShopTrip(
  slot: PlanSlot,
  intervalWeeks: number,
  completedAt: Date,
  previousOccurrenceStart: Date | null | undefined,
  options: { zone: string; dueOffsetDays: number | null },
): { occurrenceStart: Date; latestEndAt: Date | null } {
  const { zone, dueOffsetDays } = options
  const day = nextShopTripDate({
    completedOn: localDateOf(completedAt, zone),
    occurrenceOn: previousOccurrenceStart ? localDateOf(previousOccurrenceStart, zone) : null,
    weekdays: slot.weekdays,
    intervalWeeks,
  })
  const occurrenceStart = startOfLocalDay(day, zone)
  const latestEndAt =
    dueOffsetDays === null ? null : addLocalDays(occurrenceStart, dueOffsetDays + 1, zone)
  return { occurrenceStart, latestEndAt }
}
