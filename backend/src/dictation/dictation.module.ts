import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { CalendarModule } from '../calendar/calendar.module'
import { CONFIG, type AppConfig } from '../config/env'
import { EventsModule } from '../events/events.module'
import { ProcurementModule } from '../procurement/procurement.module'
import { TasksModule } from '../tasks/tasks.module'
import { TrashModule } from '../trash/trash.module'
import { DICTATION_CLOCK, systemDictationClock } from './dictation-clock'
import { DictationChangeService } from './dictation-change.service'
import { DictationCommitService } from './dictation-commit.service'
import { DictationDuplicatesService } from './dictation-duplicates.service'
import { DictationChange } from './dictation-change.entity'
import { DictationEntry } from './dictation-entry.entity'
import { DICTATION_MODEL_CLIENT, createDictationModelClient } from './dictation-model-client'
import { DictationParseService } from './dictation-parse.service'
import { DictationResult } from './dictation-result.entity'
import { DictationResultsService } from './dictation-results.service'
import { DictationRun } from './dictation-run.entity'
import { DictationRunsService } from './dictation-runs.service'
import { DictationTargetsService } from './dictation-targets.service'
import { DictationTemplatesService } from './dictation-templates.service'
import { DictationController } from './dictation.controller'
import { DictationSample } from './samples/dictation-sample.entity'
import { DictationSamplesController } from './samples/dictation-samples.controller'
import { DictationSamplesService } from './samples/dictation-samples.service'

/**
 * Diktat-Erfassung, Stufe 1 (`docs/spec-diktat.md`, 4.1).
 *
 * Kein Ringbezug: `JobsModule → DictationModule → ProcurementModule →
 * TasksModule/EventsModule → ProcurementCoreModule`. Keine eifrigen
 * `forRoot`-Aufrufe: der Client entsteht in einer Factory aus der geprüften
 * Konfiguration.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      DictationRun,
      DictationResult,
      DictationEntry,
      DictationChange,
      DictationSample,
    ]),
    TasksModule,
    EventsModule,
    ProcurementModule,
    CalendarModule,
    TrashModule,
  ],
  controllers: [DictationController, DictationSamplesController],
  providers: [
    { provide: DICTATION_CLOCK, useValue: systemDictationClock },
    {
      provide: DICTATION_MODEL_CLIENT,
      inject: [CONFIG],
      useFactory: (config: AppConfig) => createDictationModelClient(config),
    },
    DictationRunsService,
    DictationResultsService,
    DictationDuplicatesService,
    DictationTargetsService,
    DictationTemplatesService,
    DictationChangeService,
    DictationParseService,
    DictationCommitService,
    DictationSamplesService,
  ],
  exports: [DictationResultsService, DictationSamplesService],
})
export class DictationModule {}
