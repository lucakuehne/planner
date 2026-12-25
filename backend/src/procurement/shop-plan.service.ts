import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import {
  DEFAULT_SHOP_TRIP_MINUTES,
  isoWeekdayOf,
  shopTripTitle,
  slotStart,
  startOfLocalDay,
  type IsoWeekday,
  type PlanShopTripRequest,
  type PlanSlot,
  type TaskDto,
} from '@planner/shared'
import type { EntityManager } from 'typeorm'
import { ChangeFeedService } from '../activity/change-feed.service'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService } from '../common/access-scope.service'
import { lockTaskWithParent } from '../tasks/task-lock'
import { TasksService } from '../tasks/tasks.service'
import { TimeBlock } from '../time-blocks/time-block.entity'
import { Shop } from './shop.entity'

/**
 * Einen Einkauf einplanen — einmalig oder als Wocheneinkauf.
 *
 * Ein Einkauf ist eine gewöhnliche Aufgabe mit Laden: er erscheint unter
 * «Fällig», im Board und im Kalender wie jede andere. Wiederkehrend heisst
 * «X Wochen nach Erledigung» plus Wochentag-Einrastung (`planSlot`), weil
 * Aufgaben keinen festen Rhythmus kennen (Spez. 0, Befund 1).
 *
 * Steht der Gang schon als Schritt ohne Datum in einer Aufgabe («Einkauf
 * Baumarkt» in «Kabel verlegen»), bekommt mit `stepId` dieser Schritt Tag und
 * Uhrzeit, statt dass ein zweiter Gang entsteht.
 */
@Injectable()
export class ShopPlanService {
  constructor(
    private readonly scopes: AccessScopeService,
    private readonly changeFeed: ChangeFeedService,
    private readonly tasks: TasksService,
  ) {}

  /**
   * 400 `WEEKDAY_MISMATCH`, wenn das Datum auf keinem der Wochentage liegt;
   * 409 `STEP_NOT_PLANNABLE`, wenn der Schritt nicht mehr offen und undatiert ist.
   */
  async plan(ctx: AuthContext, shopId: string, request: PlanShopTripRequest): Promise<TaskDto> {
    const taskId = await this.changeFeed.inTransaction(async (wc) => {
      const manager = wc.manager
      const scope = await this.scopes.forUser(ctx, manager)
      const shop = await manager.getRepository(Shop).findOne({ where: { id: shopId } })
      if (!shop) throw new NotFoundException('Diesen Ort gibt es nicht.')
      scope.assertCanWrite(shop.workspaceId)

      const repeat = request.repeat ?? null
      const stepId = request.stepId ?? null
      if (repeat && stepId) {
        throw new BadRequestException({
          message: 'Ein Schritt wiederholt sich nicht für sich allein.',
          code: 'STEP_CANNOT_REPEAT',
        })
      }
      const weekdays = repeat ? normalizeWeekdays(repeat.weekdays) : []
      /*
       * Der erste Einkauf muss selbst auf dem Rhythmus liegen: sonst rastet
       * der Nachfolger auf einen anderen Tag ein als den, den man gerade
       * gewählt hat, und «jeden Do» begänne an einem Dienstag.
       */
      if (repeat && !weekdays.includes(isoWeekdayOf(request.date) as IsoWeekday)) {
        throw new BadRequestException({
          message: 'Das Datum liegt nicht auf einem der Wochentage.',
          code: 'WEEKDAY_MISMATCH',
        })
      }

      const duration = request.durationMinutes ?? shop.defaultMinutes ?? DEFAULT_SHOP_TRIP_MINUTES
      const startTime = request.startTime ?? null
      const planSlot: PlanSlot | null = repeat
        ? { weekdays, startTime, durationMinutes: duration }
        : null

      /*
       * Beide Grenzen als Beginn des gewählten Tages: `createWithin`
       * normalisiert `latestEndAt` selbst zur exklusiven Grenze (Folgetag
       * 00:00). Wer hier schon das Tagesende übergäbe, landete einen Tag zu
       * spät. Deadline am selben Tag: ein verpasster Einkauf wird überfällig.
       */
      const day = startOfLocalDay(request.date).toISOString()
      const dates = {
        earliestStartAt: day,
        latestEndAt: day,
        estimatedDurationMinutes: duration,
      }
      let taskId: string
      if (stepId) {
        await assertPlannableStep(manager, shop, stepId)
        await this.tasks.updateWithin(ctx, wc, stepId, {
          ...dates,
          ...(request.title === undefined ? {} : { title: request.title }),
        })
        taskId = stepId
      } else {
        const task = await this.tasks.createWithin(
          ctx,
          wc,
          {
            title: request.title ?? shopTripTitle(shop.name),
            shopId: shop.id,
            ...dates,
            afterCompletion: repeat
              ? { offset: { count: repeat.intervalWeeks, unit: 'WEEK' }, dueOffsetDays: 0 }
              : null,
          },
          { planSlot },
        )
        taskId = task.id
      }

      // Mit Uhrzeit steht der Einkauf gleich im Kalender; ohne bleibt er
      // unter «Zu planen», wie jede Aufgabe ohne Zeitblock.
      if (startTime) {
        const startsAt = slotStart(request.date, startTime)
        const blocks = manager.getRepository(TimeBlock)
        await blocks.save(
          blocks.create({
            workspaceId: shop.workspaceId,
            taskId,
            startsAt,
            endsAt: new Date(startsAt.getTime() + duration * 60_000),
          }),
        )
      }
      return taskId
    })

    // Erst nach dem Commit lesen: `get` liest über die eigene Verbindung und
    // sähe die noch nicht bestätigte Aufgabe nicht.
    return this.tasks.get(ctx, taskId)
  }
}

/**
 * Nur ein offener Schritt dieses Orts ohne jedes Datum und ohne Zeitblock, in
 * einer offenen Aufgabe. Sonst überschriebe ein veralteter Stand auf dem Gerät
 * eine Planung, die inzwischen anderswo entstand. Erst sperren, dann prüfen.
 */
async function assertPlannableStep(
  manager: EntityManager,
  shop: Shop,
  stepId: string,
): Promise<void> {
  await lockTaskWithParent(manager, stepId)
  const rows = await manager.query<unknown[]>(
    `SELECT 1 FROM tasks t
       JOIN statuses st ON st.id = t.status_id AND st.category NOT IN ('DONE', 'CANCELLED')
       JOIN tasks p ON p.id = t.parent_task_id AND p.deleted_at IS NULL
       JOIN statuses pst ON pst.id = p.status_id AND pst.category NOT IN ('DONE', 'CANCELLED')
      WHERE t.id = $1 AND t.workspace_id = $2 AND t.shop_id = $3
        AND t.deleted_at IS NULL AND t.series_id IS NULL
        AND t.earliest_start_at IS NULL AND t.latest_start_at IS NULL AND t.latest_end_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM time_blocks tb WHERE tb.task_id = t.id)`,
    [stepId, shop.workspaceId, shop.id],
  )
  if (rows.length === 0) {
    throw new ConflictException({
      message: 'Dieser Schritt ist inzwischen geplant, erledigt oder gelöscht.',
      code: 'STEP_NOT_PLANNABLE',
    })
  }
}

/** Aufsteigend und ohne Doppel — so steht der Rhythmus einheitlich im Prototyp. */
function normalizeWeekdays(days: readonly IsoWeekday[]): IsoWeekday[] {
  return [...new Set(days)].sort((a, b) => a - b)
}
