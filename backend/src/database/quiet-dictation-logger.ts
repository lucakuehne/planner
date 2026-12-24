import { AdvancedConsoleLogger, type LoggerOptions, type QueryRunner } from 'typeorm'

/**
 * Der übliche TypeORM-Logger, ausser bei den Tabellen des Diktats: TypeORM
 * schreibt zu jeder gescheiterten Abfrage ihre Parameter ins Protokoll, und
 * dort stünden dann Diktattext und Karten. Sie fallen hier weg; Abfrage und
 * Fehler bleiben.
 */
export class QuietDictationLogger extends AdvancedConsoleLogger {
  constructor(options: LoggerOptions) {
    super(options)
  }

  override logQuery(query: string, parameters?: unknown[], queryRunner?: QueryRunner): void {
    super.logQuery(query, withoutContent(query, parameters), queryRunner)
  }

  override logQueryError(
    error: string,
    query: string,
    parameters?: unknown[],
    queryRunner?: QueryRunner,
  ): void {
    super.logQueryError(error, query, withoutContent(query, parameters), queryRunner)
  }
}

function withoutContent(query: string, parameters?: unknown[]): unknown[] | undefined {
  return /\bdictation_/.test(query) ? undefined : parameters
}
