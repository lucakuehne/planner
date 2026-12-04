import { Module } from '@nestjs/common'
import { EventsModule } from '../events/events.module'
import { ProcurementCoreModule } from '../procurement/procurement-core.module'
import { CalendarController } from './calendar.controller'
import { CalendarService } from './calendar.service'

@Module({
  imports: [EventsModule, ProcurementCoreModule],
  controllers: [CalendarController],
  providers: [CalendarService],
  exports: [CalendarService],
})
export class CalendarModule {}
