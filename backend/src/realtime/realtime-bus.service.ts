import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import type { RealtimeEvent } from '@planner/shared'
import { Client } from 'pg'
import { DataSource } from 'typeorm'
import { CONFIG, type AppConfig } from '../config/env'

/** Der Kanal auf dem Postgres-Bus. */
const CHANNEL = 'planner_realtime'

/**
 * Eine Nachricht auf dem Bus.
 *
 * `userIds`: an wen. `preferredSessionId`: welcher Tab zuerst — für
 * Termin-Vorschläge, die im Tab der auslösenden Änderung aufgehen sollen.
 */
export interface BusMessage {
  userIds: string[]
  event: RealtimeEvent
  preferredSessionId?: string | null
}

/**
 * Der Bus zwischen Prozessen: Postgres `LISTEN`/`NOTIFY`.
 *
 * Die Live-Verbindungen hängen am HTTP-Prozess, geändert wird aber auch im
 * Job-Prozess (Regeln). Über den Bus erreicht eine Änderung aus einem
 * Prozess die Browser, die an einem anderen hängen.
 *
 * **Eigene Verbindung ausserhalb des TypeORM-Pools:** eine Verbindung, die
 * `LISTEN` hält, darf nicht in einen Pool zurückgegeben werden — die nächste
 * Abfrage bekäme sonst fremde Benachrichtigungen mit.
 */
@Injectable()
export class RealtimeBus implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Echtzeit')
  private readonly handlers: Array<(message: BusMessage) => void> = []
  private listener: Client | null = null
  private closing = false

  constructor(
    private readonly dataSource: DataSource,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.connect()
  }

  async onModuleDestroy(): Promise<void> {
    this.closing = true
    await this.listener?.end().catch(() => undefined)
    this.listener = null
  }

  onMessage(handler: (message: BusMessage) => void): void {
    this.handlers.push(handler)
  }

  /**
   * Veröffentlicht nach dem Commit. Ein Fehler hier wird geschluckt: eine
   * verpasste Live-Aktualisierung kostet einen Klick, eine gescheiterte
   * Anfrage eine Änderung.
   */
  async publish(message: BusMessage): Promise<void> {
    if (message.userIds.length === 0) return
    try {
      await this.dataSource.query('SELECT pg_notify($1, $2)', [CHANNEL, JSON.stringify(message)])
    } catch (error) {
      this.logger.warn(`Veröffentlichen gescheitert: ${String(error)}`)
    }
  }

  private async connect(): Promise<void> {
    const client = new Client({ connectionString: this.config.database.url })
    client.on('notification', (notification) => {
      if (notification.channel !== CHANNEL || !notification.payload) return
      let message: BusMessage
      try {
        message = JSON.parse(notification.payload) as BusMessage
      } catch {
        return
      }
      for (const handler of this.handlers) {
        try {
          handler(message)
        } catch (error) {
          this.logger.warn(`Zustellung gescheitert: ${String(error)}`)
        }
      }
    })
    // Bricht die Verbindung weg (Datenbankneustart), neu verbinden — sonst
    // bliebe die Live-Aktualisierung still und niemand merkte es.
    client.on('error', (error) => this.logger.warn(`Bus-Verbindung: ${error.message}`))
    client.on('end', () => {
      if (this.closing) return
      this.listener = null
      setTimeout(() => void this.connect().catch(() => undefined), 2_000)
    })
    await client.connect()
    await client.query(`LISTEN ${CHANNEL}`)
    this.listener = client
  }
}
