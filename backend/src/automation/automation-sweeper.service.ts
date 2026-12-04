import { Inject, Injectable } from '@nestjs/common'
import { DataSource } from 'typeorm'
import { CONFIG, type AppConfig } from '../config/env'

/**
 * Der Kehrbesen: was der Anstoss nicht erreicht hat, holt er nach.
 *
 * Der Anstoss nach dem Commit ist eine Abkürzung, kein Weg — er darf
 * verloren gehen (Absturz zwischen Commit und `send`, Warteschlange kurz
 * weg). Was trägt, ist die Outbox-Zeile, und diese Klasse findet sie.
 *
 * Reine Datenbankarbeit, ohne Warteschlange: so lässt sie sich im Test
 * direkt aufrufen.
 */
@Injectable()
export class AutomationSweeper {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Zeilen, die seit 30 Sekunden niemand abgeholt hat — oder deren
   * Beanspruchung verwaist ist, weil der Arbeiter mittendrin starb.
   */
  async staleOutboxIds(limit = 100): Promise<string[]> {
    const rows = await this.dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM automation_outbox
        WHERE processed_at IS NULL
          AND created_at < now() - interval '30 seconds'
          AND (claimed_at IS NULL OR claimed_at < now() - interval '5 minutes')
        ORDER BY created_at
        LIMIT $1`,
      [limit],
    )
    return rows.map((row) => row.id)
  }

  /**
   * Schliesst Läufe ab, die hängen geblieben sind.
   *
   * Weil der Lauf in einer eigenen Transaktion entsteht (TX C), ist
   * `RUNNING` von aussen sichtbar — auch dann, wenn der Prozess danach
   * starb. Nach der doppelten Wanduhrzeit kann kein Lauf mehr ehrlich
   * „läuft" heissen. Wiederholt wird die Regel dabei nicht: der Riegel
   * `(outbox_id, rule_id)` hält sie fest.
   */
  async closeStuckRuns(): Promise<number> {
    const seconds = Math.ceil((2 * this.config.automation.cascadeWallclockMs) / 1000)
    const [, count] = await this.dataSource.query<[unknown[], number]>(
      `UPDATE automation_runs
          SET status = 'FAILED',
              error_message = 'Der Lauf wurde unterbrochen (Neustart oder Absturz) und nicht abgeschlossen.',
              finished_at = now(),
              updated_at = now()
        WHERE status = 'RUNNING' AND started_at < now() - make_interval(secs => $1)`,
      [seconds],
    )
    return count
  }

  /**
   * Vorschläge aufräumen.
   *
   * `OFFERED` länger als zehn Minuten: der Tab ist abgestürzt oder wurde
   * geschlossen, ohne abzubrechen — zurück auf `OPEN`, damit er wieder
   * angeboten wird. Nach 90 Tagen verfällt ein Vorschlag.
   */
  async tidyPending(): Promise<void> {
    await this.dataSource.query(
      `UPDATE pending_confirmations
          SET status = 'OPEN', offered_session_id = NULL, offered_at = NULL, updated_at = now()
        WHERE status = 'OFFERED' AND offered_at < now() - interval '10 minutes'`,
    )
    await this.dataSource.query(
      `UPDATE pending_confirmations
          SET status = 'EXPIRED', resolved_at = now(), updated_at = now()
        WHERE status IN ('OPEN', 'OFFERED') AND expires_at < now()`,
    )
  }

  /**
   * Räumt Kaskadenzähler und abgearbeitete Outbox-Zeilen weg.
   *
   * Kaskadenzähler nur, wenn keine offene Zeile und kein offener Termin-
   * Vorschlag mehr zu ihnen gehört — sonst begänne ein später Zweig (ein
   * Vorschlag wird oft erst Tage später gespeichert) mit frischem Budget.
   */
  async prune(): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM automation_cascades c
        WHERE c.started_at < now() - interval '2 days'
          AND NOT EXISTS (
            SELECT 1 FROM automation_outbox o
             WHERE o.cascade_id = c.cascade_id AND o.processed_at IS NULL)
          AND NOT EXISTS (
            SELECT 1 FROM pending_confirmations pc
             WHERE pc.cascade_id = c.cascade_id AND pc.status IN ('OPEN', 'OFFERED'))`,
    )
    await this.dataSource.query(
      `DELETE FROM automation_outbox
        WHERE processed_at IS NOT NULL AND processed_at < now() - interval '7 days'`,
    )
  }
}
