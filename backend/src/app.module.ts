import { Module } from '@nestjs/common'
import { APP_GUARD, APP_PIPE } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthGuard } from './auth/auth.guard'
import { ActivityModule } from './activity/activity.module'
import { AuthModule } from './auth/auth.module'
import { AutomationModule } from './automation/automation.module'
import { CalendarModule } from './calendar/calendar.module'
import { CapacityModule } from './capacity/capacity.module'
import { RecurrenceModule } from './recurrence/recurrence.module'
import { TimeBlocksModule } from './time-blocks/time-blocks.module'
import { CommentsModule } from './comments/comments.module'
import { CommonModule } from './common/common.module'
import { CompletenessModule } from './completeness/completeness.module'
import { DictationModule } from './dictation/dictation.module'
import { DictationVoiceModule } from './dictation/voice/dictation-voice.module'
import { OriginGuard } from './common/origin.guard'
import { ZodValidationPipe } from './common/zod-dto'
import { AppConfigModule } from './config/config.module'
import { buildDataSourceOptions } from './database/data-source'
import { EventsModule } from './events/events.module'
import { HealthController } from './health/health.controller'
import { JobsModule } from './jobs/jobs.module'
import { NotificationsModule } from './notifications/notifications.module'
import { PlaceSearchModule } from './place-search/place-search.module'
import { ProcurementModule } from './procurement/procurement.module'
import { RealtimeModule } from './realtime/realtime.module'
import { SettingsModule } from './settings/settings.module'
import { StatusSetsModule } from './status-sets/status-sets.module'
import { TagsModule } from './tags/tags.module'
import { TasksModule } from './tasks/tasks.module'
import { TemplatesModule } from './templates/templates.module'
import { TrashModule } from './trash/trash.module'
import { WorkspacesModule } from './workspaces/workspaces.module'

@Module({
  imports: [
    AppConfigModule,
    /*
     * forRootAsync und NICHT forRoot.
     *
     * `forRoot(buildDataSourceOptions())` wertet den Aufruf bereits beim
     * IMPORT dieser Datei aus. Alles, was die Umgebung erst danach setzt,
     * kommt zu spät — die Integrationstests haben dadurch gegen die
     * Entwicklungsdatenbank gearbeitet statt gegen ihren Container und
     * dessen Daten geleert. Mit useFactory wird erst bei der Modulinitiali-
     * sierung gelesen, also nachdem der Testaufbau DATABASE_URL gesetzt hat.
     *
     * Es ist dieselbe Optionsfunktion wie in der TypeORM-CLI, damit Anwendung
     * und Migrationen nie mit unterschiedlichen Einstellungen laufen.
     */
    TypeOrmModule.forRootAsync({ useFactory: () => buildDataSourceOptions() }),
    CommonModule,
    ActivityModule,
    AuthModule,
    WorkspacesModule,
    StatusSetsModule,
    TagsModule,
    TasksModule,
    EventsModule,
    CapacityModule,
    RecurrenceModule,
    TimeBlocksModule,
    CalendarModule,
    CommentsModule,
    TrashModule,
    CompletenessModule,
    TemplatesModule,
    ProcurementModule,
    PlaceSearchModule,
    DictationModule,
    DictationVoiceModule,
    NotificationsModule,
    SettingsModule,
    AutomationModule,
    JobsModule,
    RealtimeModule,
  ],
  controllers: [HealthController],
  providers: [
    // Reihenfolge zaehlt: die Herkunftspruefung laeuft vor der Anmeldung,
    // damit eine fremde Herkunft gar nicht erst bis zum Token kommt.
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_PIPE, useClass: ZodValidationPipe },
  ],
})
export class AppModule {}
