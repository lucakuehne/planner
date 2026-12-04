import { Global, Module } from '@nestjs/common'
import { EventSeriesService } from './event-series.service'
import { RecurrenceReadService } from './recurrence-read.service'
import { RecurrenceWriteService } from './recurrence-write.service'
import { TaskSeriesService } from './task-series.service'

/**
 * Wiederholungen.
 *
 * `@Global`, weil Serien an drei Stellen gebraucht werden — Kalender, Termine,
 * Aufgaben — und sie überall dieselbe Rechnung machen müssen. Ein
 * Modul-Import je Verwender wäre hier nur Umschreibarbeit.
 */
@Global()
@Module({
  providers: [RecurrenceReadService, RecurrenceWriteService, EventSeriesService, TaskSeriesService],
  exports: [RecurrenceReadService, RecurrenceWriteService, EventSeriesService, TaskSeriesService],
})
export class RecurrenceModule {}
