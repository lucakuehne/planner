import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common'
import PgBoss from 'pg-boss'
import { ChangeFeedService, type ReadyJob } from '../activity/change-feed.service'
import { AutomationDispatcher, type TimedFire } from '../automation/automation-dispatcher.service'
import { AutomationSweeper } from '../automation/automation-sweeper.service'
import { TimeTriggerFinder } from '../automation/time-trigger-finder.service'
import { BriefingService } from '../notifications/briefing.service'
import { NotificationsService } from '../notifications/notifications.service'
import { ReminderScanner } from '../notifications/reminder-scanner.service'
import { StepReadyService } from '../notifications/step-ready.service'
import { CONFIG, type AppConfig } from '../config/env'
import { DictationResultsService } from '../dictation/dictation-results.service'
import { DictationSamplesService } from '../dictation/samples/dictation-samples.service'

/** Die Warteschlangen. pg-boss 11 verlangt, dass es sie gibt, bevor etwas hineingeht. */
export const QUEUES = {
  dispatch: 'automation.dispatch',
  sweep: 'automation.sweep',
  timeTriggers: 'automation.time_triggers',
  dispatchTimed: 'automation.dispatch.timed',
  reminders: 'reminders.scan',
  taskReady: 'task-ready',
  briefing: 'briefing.daily',
  dictationCleanup: 'dictation.cleanup',
} as const

interface DispatchJob {
  outboxId: string
}

interface TaskReadyJob {
  taskId: string
  /** ISO. Stimmt es nicht mehr mit der Aufgabe überein, tut der Auftrag nichts. */
  readyAt: string
}

/**
 * Die Hintergrundarbeit: pg-boss mit eigenem Schema in derselben Datenbank.
 *
 * **Die Warteschlange trägt nichts, was nicht auch in der Outbox steht.** Sie
 * ist nur der schnelle Weg dorthin; ginge ein Auftrag verloren, holte ihn der
 * minütliche Kehrbesen nach. Deshalb darf ein Fehler beim Einstellen nie die
 * Anfrage scheitern lassen, die die Änderung gemacht hat.
 *
 * Eigenes Schema `pgboss`: die Tabellen der Warteschlange gehören nicht zu
 * den Fachdaten, und `schema:log` sieht nur `public`.
 */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Hintergrund')
  private boss: PgBoss | null = null
  private dispatchWorker: string | null = null
  private timedWorker: string | null = null

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly changeFeed: ChangeFeedService,
    private readonly dispatcher: AutomationDispatcher,
    private readonly sweeper: AutomationSweeper,
    private readonly timeTriggers: TimeTriggerFinder,
    private readonly reminders: ReminderScanner,
    private readonly briefing: BriefingService,
    private readonly notifications: NotificationsService,
    private readonly stepReady: StepReadyService,
    private readonly dictationResults: DictationResultsService,
    private readonly dictationSamples: DictationSamplesService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.jobs.enabled) {
      this.logger.log('Hintergrundarbeit abgeschaltet (JOBS_ENABLED=false).')
      return
    }

    const boss = new PgBoss({
      connectionString: this.config.database.url,
      schema: 'pgboss',
      application_name: 'planner-jobs',
    })
    boss.on('error', (error) => this.logger.error(`pg-boss: ${error.message}`))
    await boss.start()

    await boss.createQueue(QUEUES.dispatch, {
      retryLimit: 3,
      retryBackoff: true,
      expireInSeconds: 120,
    })
    await boss.createQueue(QUEUES.sweep, { policy: 'singleton', expireInSeconds: 60 })
    await boss.createQueue(QUEUES.timeTriggers, { policy: 'singleton', expireInSeconds: 60 })
    await boss.createQueue(QUEUES.reminders, { policy: 'singleton', expireInSeconds: 60 })
    await boss.createQueue(QUEUES.briefing, { policy: 'singleton', expireInSeconds: 60 })
    await boss.createQueue(QUEUES.dictationCleanup, { policy: 'singleton', expireInSeconds: 60 })
    // `exclusive`: je Zeitschlitz höchstens ein wartender oder laufender
    // Auftrag. Findet der Sucher denselben Schlitz eine Minute später noch
    // einmal, weil der erste Auftrag noch wartet, entsteht kein zweiter. Der
    // eigentliche Riegel bleibt der eindeutige Schlüssel am Lauf.
    await boss.createQueue(QUEUES.dispatchTimed, {
      policy: 'exclusive',
      retryLimit: 3,
      retryBackoff: true,
      expireInSeconds: 120,
    })

    // `exclusive`: je Aufgabe und Zeitpunkt höchstens ein wartender Auftrag.
    await boss.createQueue(QUEUES.taskReady, {
      policy: 'exclusive',
      retryLimit: 3,
      retryBackoff: true,
      expireInSeconds: 120,
    })

    // Rücklesekontrolle: fehlt eine Warteschlange, verschwände jeder Auftrag
    // an sie wortlos. Lieber jetzt laut scheitern.
    for (const name of Object.values(QUEUES)) {
      if (!(await boss.getQueue(name))) {
        throw new Error(`Die Warteschlange „${name}" liess sich nicht anlegen.`)
      }
    }

    this.dispatchWorker = await boss.work<DispatchJob>(
      QUEUES.dispatch,
      { batchSize: 1, pollingIntervalSeconds: 1 },
      async (jobs) => {
        for (const job of jobs) await this.dispatcher.processOutbox(job.data.outboxId)
      },
    )
    await boss.work(QUEUES.sweep, { batchSize: 1 }, async () => {
      await this.sweep()
    })
    await boss.schedule(QUEUES.sweep, '* * * * *')

    this.timedWorker = await boss.work<TimedFire>(
      QUEUES.dispatchTimed,
      { batchSize: 1, pollingIntervalSeconds: 1 },
      async (jobs) => {
        for (const job of jobs) await this.dispatcher.processTimed(job.data)
      },
    )
    await boss.work(QUEUES.timeTriggers, { batchSize: 1 }, async () => {
      await this.findDueTimeTriggers()
    })
    await boss.schedule(QUEUES.timeTriggers, '* * * * *')

    // Erinnerungen und Briefing: jede Minute nachsehen. Einmalig macht sie der
    // Schlüssel am Benachrichtigungszentrum, nicht der Takt.
    await boss.work(QUEUES.reminders, { batchSize: 1 }, async () => {
      try {
        await this.reminders.scan()
      } finally {
        await this.sweepReady()
      }
    })
    await boss.schedule(QUEUES.reminders, '* * * * *')
    await boss.work<TaskReadyJob>(QUEUES.taskReady, { batchSize: 1 }, async (jobs) => {
      for (const job of jobs) {
        await this.stepReady.fire(job.data.taskId, new Date(job.data.readyAt))
      }
    })
    await boss.work(QUEUES.briefing, { batchSize: 1 }, async () => {
      await this.briefing.scan()
    })
    await boss.schedule(QUEUES.briefing, '* * * * *')

    // Diktat: abgelaufene Ergebnisse (älter als 24 Stunden) stündlich zur
    // Minute 7 löschen, dazu aufbewahrte Diktate nach der Frist der Person.
    // Protokoll und Idempotenz-Zeilen bleiben.
    await boss.work(QUEUES.dictationCleanup, { batchSize: 1 }, async () => {
      const purged = await this.dictationResults.purgeExpired()
      if (purged > 0) this.logger.log(`${purged} abgelaufene Diktat-Ergebnisse gelöscht.`)
      const samples = await this.dictationSamples.purgeExpired()
      if (samples > 0) this.logger.log(`${samples} aufbewahrte Diktate nach Ablauf gelöscht.`)
    })
    await boss.schedule(QUEUES.dictationCleanup, '7 * * * *')

    this.boss = boss
    this.changeFeed.onCommitted((ids) => void this.enqueue(ids))
    this.changeFeed.onReadyJobs((ready) => void this.enqueueReady(ready))
    this.logger.log('Hintergrundarbeit läuft.')
  }

  async onApplicationShutdown(): Promise<void> {
    await this.boss?.stop({ graceful: true, timeout: 10_000 })
    this.boss = null
  }

  /** Stellt Outbox-Zeilen zur Abarbeitung ein. Nie ein Fehler nach aussen. */
  async enqueue(outboxIds: readonly string[]): Promise<void> {
    const boss = this.boss
    if (!boss) return
    for (const outboxId of outboxIds) {
      try {
        await boss.send(QUEUES.dispatch, { outboxId }, { singletonKey: outboxId })
      } catch (error) {
        this.logger.warn(
          `Anstoss für ${outboxId} verloren — der Kehrbesen holt ihn nach: ${String(error)}`,
        )
      }
    }
    // Den Arbeiter im selben Prozess sofort wecken, statt bis zur nächsten
    // Abfrage zu warten: ein Termin-Vorschlag soll aufgehen, solange die
    // Person noch hinschaut.
    if (this.dispatchWorker && outboxIds.length > 0) boss.notifyWorker(this.dispatchWorker)
  }

  /** Das Ende einer Wartezeit auf die Minute einstellen. Nie ein Fehler nach aussen. */
  private async enqueueReady(ready: readonly ReadyJob[]): Promise<void> {
    const boss = this.boss
    if (!boss) return
    for (const { taskId, readyAt } of ready) {
      const data: TaskReadyJob = { taskId, readyAt: readyAt.toISOString() }
      try {
        await boss.send(QUEUES.taskReady, data, {
          startAfter: readyAt,
          singletonKey: `${taskId}:${data.readyAt}`,
        })
      } catch (error) {
        this.logger.warn(
          `Auftrag für Aufgabe ${taskId} verloren — die minütliche Kontrolle meldet sie: ${String(error)}`,
        )
      }
    }
  }

  /** Das Netz unter den Aufträgen; ein Fehler hier trifft die Erinnerungen nicht. */
  private async sweepReady(): Promise<void> {
    try {
      await this.stepReady.sweep()
    } catch (error) {
      this.logger.warn(`Wartezeiten nicht geprüft, in einer Minute wieder: ${String(error)}`)
    }
  }

  /**
   * Der minütliche Sucher: fällige Zeitauslösungen finden und je eine als
   * Auftrag einstellen. Geht ein Auftrag verloren, findet ihn der nächste
   * Durchlauf wieder — solange er im Nachholfenster liegt und keinen Lauf hat.
   */
  private async findDueTimeTriggers(): Promise<void> {
    const boss = this.boss
    if (!boss) return
    const { fires, tooLateRules } = await this.timeTriggers.scan()
    if (tooLateRules > 0) {
      this.logger.warn(`${tooLateRules} Regeln mit verfallenen Zeitauslösungen nach einem Ausfall.`)
    }
    for (const fire of fires) {
      try {
        await boss.send(QUEUES.dispatchTimed, fire, {
          singletonKey: `${fire.ruleId}:${fire.entityId}:${fire.fireSlot}`,
        })
      } catch (error) {
        this.logger.warn(
          `Zeitauslösung ${fire.ruleId} verloren — der nächste Durchlauf holt sie: ${String(error)}`,
        )
      }
    }
    if (this.timedWorker && fires.length > 0) boss.notifyWorker(this.timedWorker)
  }

  private async sweep(): Promise<void> {
    await this.enqueue(await this.sweeper.staleOutboxIds())
    const closed = await this.sweeper.closeStuckRuns()
    if (closed > 0) this.logger.warn(`${closed} hängende Läufe als gescheitert abgeschlossen.`)
    await this.sweeper.tidyPending()
    await this.sweeper.prune()
    await this.notifications.prune()
  }
}
