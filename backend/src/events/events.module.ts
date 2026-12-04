import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { ProcurementCoreModule } from '../procurement/procurement-core.module'
import { Event } from './event.entity'
import { EventsController } from './events.controller'
import { EventsService } from './events.service'

@Module({
  imports: [TypeOrmModule.forFeature([Event]), ProcurementCoreModule],
  controllers: [EventsController],
  providers: [EventsService],
  exports: [EventsService],
})
export class EventsModule {}
