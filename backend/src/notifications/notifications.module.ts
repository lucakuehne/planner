import { Module } from '@nestjs/common'
import { CalendarModule } from '../calendar/calendar.module'
import { RecurrenceModule } from '../recurrence/recurrence.module'
import { BriefingService } from './briefing.service'
import { NotificationsController } from './notifications.controller'
import { NotificationsService } from './notifications.service'
import { ReminderScanner } from './reminder-scanner.service'
import { StepReadyService } from './step-ready.service'

/**
 * Das Benachrichtigungszentrum — und was hineinschreibt: der Erinnerungs-
 * Sucher, das Morgen-Briefing und das Ende einer Wartezeit. Die Regel-Hinweise kommen aus der
 * Automatisierung, die diesen Dienst importiert.
 */
@Module({
  imports: [CalendarModule, RecurrenceModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, ReminderScanner, BriefingService, StepReadyService],
  exports: [NotificationsService, ReminderScanner, BriefingService, StepReadyService],
})
export class NotificationsModule {}
