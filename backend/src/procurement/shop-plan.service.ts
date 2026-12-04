import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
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
import { ChangeFeedService } from '../activity/change-feed.service'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService } from '../common/access-scope.service'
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
 */
@Injectable()
export class ShopPlanService {
  constructor(
    private readonly scopes: AccessScopeService,
    private readonly changeFeed: ChangeFeedService,
    private readonly tasks: TasksService,
  ) {}

  /** 400 `WEEKDAY_MISMATCH`, wenn das Datum auf keinem der Wochentage liegt. */
  async plan(ctx: AuthContext, shopId: string, request: PlanShopTripRequest): Promise<TaskDto> {
    const taskId = await this.changeFeed.inTransaction(async (wc) => {
      const manager = wc.manager
      const scope = await this.scopes.forUser(ctx, manager)
      const shop = await manager.getRepository(Shop).findOne({ where: { id: shopId } })
      if (!shop) throw new NotFoundException('Diesen Laden gibt es nicht.')
      scope.assertCanWrite(shop.workspaceId)

      const repeat = request.repeat ?? null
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
      const task = await this.tasks.createWithin(
        ctx,
        wc,
        {
          title: request.title ?? shopTripTitle(shop.name),
          shopId: shop.id,
          earliestStartAt: day,
          latestEndAt: day,
          estimatedDurationMinutes: duration,
          afterCompletion: repeat
            ? { offset: { count: repeat.intervalWeeks, unit: 'WEEK' }, dueOffsetDays: 0 }
            : null,
        },
        { planSlot },
      )

      // Mit Uhrzeit steht der Einkauf gleich im Kalender; ohne bleibt er
      // unter «Zu planen», wie jede Aufgabe ohne Zeitblock.
      if (startTime) {
        const startsAt = slotStart(request.date, startTime)
        const blocks = manager.getRepository(TimeBlock)
        await blocks.save(
          blocks.create({
            workspaceId: task.workspaceId,
            taskId: task.id,
            startsAt,
            endsAt: new Date(startsAt.getTime() + duration * 60_000),
          }),
        )
      }
      return task.id
    })

    // Erst nach dem Commit lesen: `get` liest über die eigene Verbindung und
    // sähe die noch nicht bestätigte Aufgabe nicht.
    return this.tasks.get(ctx, taskId)
  }
}

/** Aufsteigend und ohne Doppel — so steht der Rhythmus einheitlich im Prototyp. */
function normalizeWeekdays(days: readonly IsoWeekday[]): IsoWeekday[] {
  return [...new Set(days)].sort((a, b) => a - b)
}
