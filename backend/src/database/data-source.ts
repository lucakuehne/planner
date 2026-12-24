import 'reflect-metadata'
import { types as pgTypes } from 'pg'
import { loadDotEnv } from '../config/load-dotenv'
import { DataSource, type DataSourceOptions, type LoggerOptions } from 'typeorm'
import { loadConfig } from '../config/env'
import { SnakeNamingStrategy } from './snake-naming.strategy'

import { ActivityLog } from '../activity/activity-log.entity'
import { AutomationAction } from '../automation/automation-action.entity'
import { AutomationCascade } from '../automation/automation-cascade.entity'
import { AutomationTimeScan } from '../automation/automation-time-scan.entity'
import { Notification } from '../notifications/notification.entity'
import { ProcurementItem, ProcurementItemShop } from '../procurement/procurement-item.entity'
import { Shipment, ShipmentItem } from '../procurement/shipment.entity'
import { Shop } from '../procurement/shop.entity'
import { Reminder } from '../notifications/reminder.entity'
import { AutomationOutbox } from '../automation/automation-outbox.entity'
import { AutomationRule } from '../automation/automation-rule.entity'
import { AutomationRunChange } from '../automation/automation-run-change.entity'
import { AutomationRun } from '../automation/automation-run.entity'
import { PendingConfirmation } from '../automation/pending-confirmation.entity'
import { CapacityProfile } from '../capacity/capacity-profile.entity'
import { CapacitySlot } from '../capacity/capacity-slot.entity'
import { RecurrenceException } from '../recurrence/recurrence-exception.entity'
import { RecurrenceSeries } from '../recurrence/recurrence-series.entity'
import { TimeBlock } from '../time-blocks/time-block.entity'
import { Invitation } from '../auth/invitation.entity'
import { RefreshToken } from '../auth/refresh-token.entity'
import { Comment } from '../comments/comment.entity'
import { DictationEntry } from '../dictation/dictation-entry.entity'
import { DictationChange } from '../dictation/dictation-change.entity'
import { DictationResult } from '../dictation/dictation-result.entity'
import { DictationRun } from '../dictation/dictation-run.entity'
import { DictationSample } from '../dictation/samples/dictation-sample.entity'
import { DictationVoiceSession } from '../dictation/voice/dictation-voice-session.entity'
import { Event } from '../events/event.entity'
import { StatusSet } from '../status-sets/status-set.entity'
import { Status } from '../status-sets/status.entity'
import { Tag, Taggable } from '../tags/tag.entity'
import { TaskPlace } from '../tasks/task-place.entity'
import { Task, TaskDependency, TaskDependencyBridge } from '../tasks/task.entity'
import { TemplateItem } from '../templates/template-item.entity'
import { Template } from '../templates/template.entity'
import { UserSettings } from '../users/user-settings.entity'
import { User } from '../users/user.entity'
import { WorkspaceMember } from '../users/workspace-member.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { QuietDictationLogger } from './quiet-dictation-logger'

/**
 * Alle Entitaeten explizit aufgelistet statt per Glob.
 *
 * Globs loesen relativ zu `__dirname` auf und verhalten sich unter ts-node,
 * `nest build` und im Container jeweils anders — das ist eine der
 * zuverlaessigsten Quellen fuer "Entity metadata not found" im Betrieb.
 */
/*
 * `date`-Spalten als Zeichenkette lesen, nicht als JavaScript-Date.
 *
 * Der pg-Treiber wandelt DATE standardmaessig in ein Date-Objekt um und
 * bindet es dabei an die Zeitzone des Servers - genau die Bindung, die echte
 * Kalenderdaten vermeiden sollen. Ein ganztaegiger Termin am 3. April wuerde
 * so je nach Serverzeitzone zum 2. oder 3. April.
 *
 * 1082 ist die OID des Typs `date`.
 */
pgTypes.setTypeParser(1082, (value: string) => value)

export const ENTITIES = [
  Workspace,
  User,
  UserSettings,
  WorkspaceMember,
  RefreshToken,
  Invitation,
  StatusSet,
  Status,
  Tag,
  Taggable,
  Task,
  TaskDependency,
  TaskDependencyBridge,
  TaskPlace,
  Event,
  Comment,
  ActivityLog,
  CapacityProfile,
  CapacitySlot,
  TimeBlock,
  RecurrenceSeries,
  RecurrenceException,
  Template,
  TemplateItem,
  AutomationRule,
  AutomationAction,
  AutomationRun,
  AutomationRunChange,
  PendingConfirmation,
  AutomationOutbox,
  AutomationCascade,
  AutomationTimeScan,
  Notification,
  Reminder,
  Shop,
  ProcurementItem,
  ProcurementItemShop,
  Shipment,
  ShipmentItem,
  DictationRun,
  DictationResult,
  DictationEntry,
  DictationChange,
  DictationVoiceSession,
  DictationSample,
]

export function buildDataSourceOptions(env: NodeJS.ProcessEnv = process.env): DataSourceOptions {
  loadDotEnv()
  const config = loadConfig(env)
  const logging: LoggerOptions = config.isProduction
    ? ['error', 'warn', 'migration']
    : ['error', 'warn']

  return {
    type: 'postgres',
    url: config.database.url,
    entities: ENTITIES,
    migrations: [`${__dirname}/migrations/*.{ts,js}`],
    namingStrategy: new SnakeNamingStrategy(),
    // Niemals `synchronize`. Schemaaenderungen laufen ausschliesslich
    // ueber Migrationen, auch in der Entwicklung.
    synchronize: false,
    migrationsRun: false,
    logging,
    // Wie der Standard, aber nie Diktattext im Protokoll.
    logger: new QuietDictationLogger(logging),
    // Zeitstempel kommen als UTC zurueck; die Umrechnung macht die UI-Grenze.
    //
    // Pool mit Obergrenze und Wartezeit: ohne `connectionTimeoutMillis`
    // wartet eine Anfrage bei leerem Pool unbegrenzt — ein Stillstand, den
    // niemand bemerkt. So scheitert sie nach zehn Sekunden sichtbar.
    extra: { timezone: 'UTC', max: 20, connectionTimeoutMillis: 10_000 },
  }
}

/** Wird von der TypeORM-CLI fuer Migrationen benutzt. */
export default new DataSource(buildDataSourceOptions())
