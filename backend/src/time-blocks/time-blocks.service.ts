import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import type { CreateTimeBlockRequest, TimeBlockDto, UpdateTimeBlockRequest } from '@planner/shared'
import { instanceKeyOf, parseInstanceKey } from '@planner/shared'
import { DataSource, IsNull } from 'typeorm'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { firstTagColor, tagColorSql } from '../common/tag-color'
import { tagColorsOf, type TagColorMap } from '../recurrence/recurrence-read.service'
import { RecurrenceSeries } from '../recurrence/recurrence-series.entity'
import { Task } from '../tasks/task.entity'
import { TimeBlock } from './time-block.entity'

/** Ein Block samt der Angaben, die der Kalender zum Zeichnen braucht. */
export interface TimeBlockRow {
  id: string
  workspace_id: string
  task_id: string | null
  series_id: string | null
  series_occurrence_start: Date | null
  starts_at: Date
  ends_at: Date
  title: string
  parent_title: string | null
  /** Farbe des ersten Tags der Aufgabe; bei einem Serienblock immer `null`. */
  task_color: string | null
  /** Die Tags des Serienprototyps — nur beim Serienast gesetzt. */
  series_tag_ids: string[] | null
  status_category: string | null
  created_at: Date
  updated_at: Date
}

/**
 * Der Titel kommt aus der Aufgabe **oder** aus dem Serienprototyp.
 * `COALESCE` statt zweier Abfragen: beide Äste des Bogens tragen dieselben
 * Angaben, nur an anderer Stelle.
 *
 * Die Farbe ist die des ersten Tags. Beim Aufgabenast rechnet sie die
 * Datenbank; beim Serienast stehen die Tags nur im Prototyp (`jsonb`), dort
 * rechnet `firstTagColor` nach dem Laden — dieselbe Regel, ohne sie ein
 * zweites Mal in SQL nachzubauen.
 */
export const TIME_BLOCK_SELECT = `
  b.id, b.workspace_id, b.task_id, b.series_id, b.series_occurrence_start, b.starts_at, b.ends_at,
  b.created_at, b.updated_at,
  COALESCE(t.title, rs.prototype->>'title') AS title,
  par.title AS parent_title,
  ${tagColorSql('TASK', 't.id')} AS task_color,
  CASE WHEN rs.id IS NULL THEN NULL
       ELSE ARRAY(SELECT jsonb_array_elements_text(COALESCE(rs.prototype->'tagIds', '[]'::jsonb)))
  END AS series_tag_ids,
  s.category AS status_category
`

export const TIME_BLOCK_JOINS = `
  FROM time_blocks b
  LEFT JOIN tasks t ON t.id = b.task_id
  LEFT JOIN tasks par ON par.id = t.parent_task_id
  LEFT JOIN recurrence_series rs ON rs.id = b.series_id
  LEFT JOIN statuses s ON s.id = t.status_id
`

/**
 * Zeitblöcke anlegen, verschieben und löschen.
 *
 * Bewusst schlank: es gibt kein „Block bearbeiten"-Formular, nur Ziehen und
 * Grössenändern im Kalender. Verschieben und Grössenänderung sind dieselbe
 * Operation — beides setzt Anfang und Ende neu.
 *
 * **Ein Block hängt entweder an einer Aufgabe oder an einer Serieninstanz.**
 * Der zweite Fall ist die Vorgabe aus dem Plan: eine noch nicht
 * materialisierte Instanz in den Kalender zu ziehen darf keine Ausweichzeile
 * erzeugen. Der Block merkt sich deshalb den **ursprünglichen** Beginn des
 * Vorkommens und überlebt damit jeden späteren Schnitt durch die Serie.
 */
@Injectable()
export class TimeBlocksService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
  ) {}

  async create(ctx: AuthContext, request: CreateTimeBlockRequest): Promise<TimeBlockDto> {
    const scope = await this.scopes.forUser(ctx)
    const { startsAt, endsAt } = this.assertOrder(request.startsAt, request.endsAt)
    const repo = this.dataSource.getRepository(TimeBlock)

    if (request.taskId) {
      const task = await this.loadTask(request.taskId)
      scope.assertCanWrite(task.workspaceId)
      const saved = await repo.save(
        repo.create({ workspaceId: task.workspaceId, taskId: task.id, startsAt, endsAt }),
      )
      return this.get(ctx, saved.id)
    }

    const parsed = parseInstanceKey(request.instanceKey ?? '')
    if (!parsed) throw new BadRequestException('Das ist keine gültige Serieninstanz.')

    const series = await this.loadSeries(parsed.seriesId)
    scope.assertCanWrite(series.workspaceId)
    const saved = await repo.save(
      repo.create({
        workspaceId: series.workspaceId,
        seriesId: series.id,
        seriesOccurrenceStart: parsed.occurrenceStart,
        startsAt,
        endsAt,
      }),
    )
    return this.get(ctx, saved.id)
  }

  async update(
    ctx: AuthContext,
    blockId: string,
    request: UpdateTimeBlockRequest,
  ): Promise<TimeBlockDto> {
    const scope = await this.scopes.forUser(ctx)
    const block = await this.loadBlock(scope, blockId)

    const { startsAt, endsAt } = this.assertOrder(
      request.startsAt ?? block.startsAt.toISOString(),
      request.endsAt ?? block.endsAt.toISOString(),
    )

    await this.dataSource.getRepository(TimeBlock).update({ id: blockId }, { startsAt, endsAt })
    return this.get(ctx, blockId)
  }

  async remove(ctx: AuthContext, blockId: string): Promise<void> {
    const scope = await this.scopes.forUser(ctx)
    await this.loadBlock(scope, blockId)
    // Hart geloescht, nicht in den Papierkorb: ein Zeitblock ist eine
    // Planungsnotiz, kein Inhalt. Wer ihn wegzieht, will ihn weg haben.
    await this.dataSource.getRepository(TimeBlock).delete({ id: blockId })
  }

  async get(ctx: AuthContext, blockId: string): Promise<TimeBlockDto> {
    const scope = await this.scopes.forUser(ctx)
    const rows = await this.dataSource.query<TimeBlockRow[]>(
      `SELECT ${TIME_BLOCK_SELECT} ${TIME_BLOCK_JOINS} WHERE b.id = $1`,
      [blockId],
    )
    const row = rows[0]
    if (!row) throw new NotFoundException('Diesen Zeitblock gibt es nicht.')

    scope.assertCanRead(row.workspace_id)
    return (await this.toDtos(scope, rows))[0]!
  }

  /**
   * Alle Blöcke, die ein Zeitfenster berühren. Trägt die Kalenderabfrage.
   *
   * Der Mandantenfilter steht hier wie überall ausgeschrieben statt über den
   * Query-Builder: die Abfrage verbindet mehrere Tabellen und wäre als Builder
   * länger als als SQL.
   *
   * Mit `tagIds` nur die Blöcke, deren Aufgabe (oder Serie) einen der Tags
   * trägt — derselbe Filter wie für Termine und Fälligkeiten. Sonst zeigte
   * der gefilterte Kalender fremde Arbeitszeit, und die Tagesauslastung
   * zählte sie mit.
   */
  async inWindow(
    scope: Scope,
    from: Date,
    to: Date,
    filter: { tagIds?: string[] } = {},
  ): Promise<TimeBlockDto[]> {
    const params: unknown[] = [to, from, scope.workspaceId]
    let tagClause = ''
    if (filter.tagIds?.length) {
      params.push(filter.tagIds)
      const n = `$${params.length}`
      tagClause = `AND (
            (b.task_id IS NOT NULL AND EXISTS (
               SELECT 1 FROM taggables tg
                WHERE tg.entity_type = 'TASK' AND tg.entity_id = b.task_id
                  AND tg.tag_id = ANY(${n}::uuid[])))
         OR (b.series_id IS NOT NULL
             AND jsonb_typeof(rs.prototype->'tagIds') = 'array'
             AND (rs.prototype->'tagIds') ?| ${n}::text[]))`
    }
    const rows = await this.dataSource.query<TimeBlockRow[]>(
      `SELECT ${TIME_BLOCK_SELECT} ${TIME_BLOCK_JOINS}
         WHERE b.starts_at < $1 AND b.ends_at > $2
           AND (b.task_id IS NULL OR t.deleted_at IS NULL)
           AND b.workspace_id = $3
           ${tagClause}
         ORDER BY b.starts_at ASC`,
      params,
    )
    return this.toDtos(scope, rows)
  }

  /**
   * Geplante Minuten je Aufgabe.
   *
   * Grundlage für den Vorschlag der Ist-Dauer beim Abhaken: wer drei Blöcke à
   * zwei Stunden gelegt hat, bekommt sechs Stunden vorgeschlagen und muss
   * nicht rechnen. Serienblöcke zählen hier nicht mit — sie hängen an keiner
   * Aufgabe, die man abhaken könnte.
   */
  async plannedMinutes(taskIds: readonly string[]): Promise<Map<string, number>> {
    if (taskIds.length === 0) return new Map()
    const rows = await this.dataSource.query<Array<{ task_id: string; minutes: string }>>(
      `SELECT task_id, ROUND(SUM(EXTRACT(EPOCH FROM (ends_at - starts_at))) / 60) AS minutes
         FROM time_blocks WHERE task_id = ANY($1::uuid[]) GROUP BY task_id`,
      [taskIds],
    )
    return new Map(rows.map((row) => [row.task_id, Number(row.minutes)]))
  }

  /**
   * Zeilen zu Verträgen — mit **einer** Tag-Abfrage für alle Serienblöcke,
   * und nur, wenn es überhaupt einen gibt.
   *
   * Nur die Tags des eigenen Mandanten: eine Tag-Id im Prototyp, die es hier
   * nicht (mehr) gibt, färbt nichts.
   */
  private async toDtos(scope: Scope, rows: TimeBlockRow[]): Promise<TimeBlockDto[]> {
    const tags: TagColorMap = rows.some((row) => row.series_id)
      ? await tagColorsOf(this.dataSource, scope.workspaceId)
      : new Map()

    return rows.map((row) =>
      toDto(row, row.series_id ? firstTagColor(row.series_tag_ids ?? [], tags) : row.task_color),
    )
  }

  private assertOrder(startsAt: string, endsAt: string): { startsAt: Date; endsAt: Date } {
    const start = new Date(startsAt)
    const end = new Date(endsAt)
    if (end.getTime() <= start.getTime()) {
      throw new BadRequestException('Ein Zeitblock muss nach seinem Beginn enden.')
    }
    return { startsAt: start, endsAt: end }
  }

  /** Lädt einen Block zum Schreiben: eigener Mandant, Schreibrecht, Aufgabe nicht im Papierkorb. */
  private async loadBlock(scope: Scope, blockId: string): Promise<TimeBlock> {
    const block = await this.dataSource.getRepository(TimeBlock).findOne({ where: { id: blockId } })
    if (!block) throw new NotFoundException('Diesen Zeitblock gibt es nicht.')

    scope.assertCanWrite(block.workspaceId)
    // Ein Block an einer Aufgabe im Papierkorb ist im Kalender unsichtbar und
    // lässt sich deshalb auch nicht verschieben.
    if (block.taskId) await this.loadTask(block.taskId)

    return block
  }

  private async loadTask(taskId: string): Promise<Task> {
    const task = await this.dataSource
      .getRepository(Task)
      .findOne({ where: { id: taskId, deletedAt: IsNull() } })
    if (!task) throw new NotFoundException('Diese Aufgabe gibt es nicht.')
    return task
  }

  private async loadSeries(seriesId: string): Promise<RecurrenceSeries> {
    const series = await this.dataSource
      .getRepository(RecurrenceSeries)
      .findOne({ where: { id: seriesId } })
    if (!series) throw new NotFoundException('Diese Serie gibt es nicht.')
    return series
  }
}

export function toDto(row: TimeBlockRow, color: string | null): TimeBlockDto {
  return {
    id: row.id,
    taskId: row.task_id,
    instanceKey:
      row.series_id && row.series_occurrence_start
        ? instanceKeyOf(row.series_id, row.series_occurrence_start)
        : null,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    title: row.title,
    parentTitle: row.parent_title,
    color,
    // Eine Serieninstanz kennt kein „erledigt" — dafür gibt es den
    // Terminstatus, und der hängt an der Instanz, nicht am Block.
    isDone: row.status_category === 'DONE' || row.status_category === 'CANCELLED',
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }
}
