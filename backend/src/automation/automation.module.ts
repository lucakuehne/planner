import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { CommentsModule } from '../comments/comments.module'
import { NotificationsModule } from '../notifications/notifications.module'
import { EventsModule } from '../events/events.module'
import { TasksModule } from '../tasks/tasks.module'
import { AutomationAction } from './automation-action.entity'
import { AutomationCascade } from './automation-cascade.entity'
import { AutomationDispatcher } from './automation-dispatcher.service'
import { AutomationOutbox } from './automation-outbox.entity'
import { AutomationRule } from './automation-rule.entity'
import { AutomationRunChange } from './automation-run-change.entity'
import { AutomationRun } from './automation-run.entity'
import { AutomationRulesController } from './automation-rules.controller'
import { AutomationRunsController } from './automation-runs.controller'
import { AutomationRunsService } from './automation-runs.service'
import { AutomationRulesService } from './automation-rules.service'
import { AutomationSweeper } from './automation-sweeper.service'
import { PendingConfirmation } from './pending-confirmation.entity'
import { PendingConfirmationsController } from './pending-confirmations.controller'
import { PendingConfirmationsService } from './pending-confirmations.service'
import { TimeTriggerFinder } from './time-trigger-finder.service'

/**
 * Die Automatisierung: Regeln, später Dispatcher, Protokoll und „Zu bestätigen".
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      AutomationRule,
      AutomationAction,
      AutomationRun,
      AutomationRunChange,
      PendingConfirmation,
      AutomationOutbox,
      AutomationCascade,
    ]),
    TasksModule,
    EventsModule,
    CommentsModule,
    NotificationsModule,
  ],
  controllers: [
    AutomationRulesController,
    PendingConfirmationsController,
    AutomationRunsController,
  ],
  providers: [
    AutomationRulesService,
    AutomationRunsService,
    AutomationDispatcher,
    AutomationSweeper,
    PendingConfirmationsService,
    TimeTriggerFinder,
  ],
  exports: [AutomationRulesService, AutomationDispatcher, AutomationSweeper, TimeTriggerFinder],
})
export class AutomationModule {}
