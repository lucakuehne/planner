import { Global, Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AutomationOutbox } from '../automation/automation-outbox.entity'
import { ActivityLog } from './activity-log.entity'
import { ActivityService } from './activity.service'
import { ChangeFeedService } from './change-feed.service'

/**
 * Global: nahezu jedes Fachmodul schreibt in den Verlauf — und meldet über
 * den `ChangeFeedService` seine Änderungen an die Automatisierung.
 */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([ActivityLog, AutomationOutbox])],
  providers: [ActivityService, ChangeFeedService],
  exports: [ActivityService, ChangeFeedService],
})
export class ActivityModule {}
