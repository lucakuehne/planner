import { Module } from '@nestjs/common'
import { AutomationModule } from '../automation/automation.module'
import { DictationModule } from '../dictation/dictation.module'
import { NotificationsModule } from '../notifications/notifications.module'
import { JobsService } from './jobs.service'

@Module({
  imports: [AutomationModule, NotificationsModule, DictationModule],
  providers: [JobsService],
  exports: [JobsService],
})
export class JobsModule {}
