import { Inject, Injectable } from '@nestjs/common'
import {
  anchorFieldOf,
  anchorWindowFor,
  APP_TIMEZONE,
  fireInstantOf,
  isTimeTriggerConfig,
  TIME_TRIGGERS,
  type AutomationEntityType,
  type TimeTriggerConfig,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import { CONFIG, type AppConfig } from '../config/env'
import type { TimedFire } from './automation-dispatcher.service'
import { AutomationRule } from './automation-rule.entity'

/** Die Spalte hinter einem Ankerfeld — eine feste Liste, nie aus der Konfiguration zusammengesetzt. */
const ANCHOR_COLUMNS: Record<AutomationEntityType, Record<string, string>> = {
  TASK: {
    earliestStartAt: 'earliest_start_at',
    latestStartAt: 'latest_start_at',
    latestEndAt: 'latest_end_at',
  },
  EVENT: {
    startsAt: 'starts_at',
    endsAt: 'ends_at',
  },
}

interface Slot {
  entityId: string
  fireAt: Date
}

export interface TimeScanResult {
  /** Fällige Auslösungen, die noch keinen Lauf haben — je eine wird zu einem Auftrag. */
  fires: TimedFire[]
  /** Wie viele Regeln einen Sammeleintrag `TOO_LATE` bekommen haben. */
  tooLateRules: number
}

/**
 * Der minütliche Sucher der Zeitauslöser.
 *
 * **Er entscheidet nichts, er findet nur.** Für jede eingeschaltete Regel
 * mit Zeitauslöser rechnet er, welche Objekte im Fenster fällig sind, und
 * gibt die zurück, für die es noch keinen Lauf gibt. Ob die Regel dann
 * wirklich läuft, entscheidet der Dispatcher mit denselben Toren wie immer.
 *
 * **Die Fenster rechnet TypeScript**, über die Wanduhr-Helfer aus `/shared`.
 * Die Datenbank grenzt nur grob vor und vergleicht Zeitpunkte; ein
 * `interval '3 days'` auf `timestamptz` rechnete mit 72 Stunden und läge
 * über die Zeitumstellung eine Stunde daneben.
 *
 * Zwei Fenster je Regel:
 * - **fällig**: die letzten 24 Stunden bis jetzt — aber nicht vor dem
 *   Zeitpunkt, seit dem die Regel so scharf ist. Wer nach einem kurzen
 *   Ausfall wiederkommt, holt genau das Verpasste nach; der eindeutige
 *   Zeitschlitz verhindert, dass etwas doppelt läuft.
 * - **verfallen**: zwischen dem letzten Blick des Suchers und dem Beginn des
 *   Nachholfensters. Dieses Stück gibt es nur nach einem Ausfall von mehr als
 *   24 Stunden; es bekommt **einen** Eintrag je Regel, mit der Anzahl.
 */
@Injectable()
export class TimeTriggerFinder {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  async scan(now: Date = new Date()): Promise<TimeScanResult> {
    const catchUpMs = this.config.automation.missedTriggerCatchUpHours * 3_600_000
    const dueFrom = new Date(now.getTime() - catchUpMs)
    const fires: TimedFire[] = []
    let tooLateRules = 0

    await this.dataSource.transaction(async (manager) => {
      // Die eine Zeile, gesperrt: zwei Sucher gleichzeitig sähen dasselbe
      // Verfallene und schrieben es doppelt. Beim allerersten Blick gilt
      // „jetzt" — was vor dem ersten Start lag, ist nicht verpasst.
      await manager.query(
        `INSERT INTO automation_time_scan (id, scanned_until) VALUES (true, $1)
         ON CONFLICT (id) DO NOTHING`,
        [now],
      )
      const [state] = await manager.query<Array<{ scanned_until: Date }>>(
        `SELECT scanned_until FROM automation_time_scan WHERE id FOR UPDATE`,
      )
      const lastSeen = state!.scanned_until

      const rules = await manager
        .getRepository(AutomationRule)
        .createQueryBuilder('r')
        .where('r.enabled')
        .andWhere('r.trigger_type IN (:...types)', { types: TIME_TRIGGERS })
        .orderBy('r.sort_order', 'ASC')
        .addOrderBy('r.created_at', 'ASC')
        .getMany()

      const zones = new Map<string, string>()
      for (const rule of rules) {
        const config = rule.triggerConfig
        if (!isTimeTriggerConfig(config)) continue
        let zone = zones.get(rule.workspaceId)
        if (!zone) {
          zone = await this.zoneOf(manager, rule.workspaceId)
          zones.set(rule.workspaceId, zone)
        }

        const from = latest(dueFrom, rule.armedAt)
        if (from <= now) {
          const due = await this.slots(manager, rule, config, zone, { from, to: now })
          const taken = await this.takenSlots(manager, rule.id, from, now)
          for (const slot of due) {
            if (taken.has(slotKey(slot.entityId, slot.fireAt))) continue
            fires.push({
              workspaceId: rule.workspaceId,
              userId: rule.ownerUserId,
              ruleId: rule.id,
              entityType: rule.entityType,
              entityId: slot.entityId,
              fireSlot: slot.fireAt.toISOString(),
            })
          }
        }

        // Verfallen: strikt nach dem letzten Blick (was genau dort lag, sah
        // der letzte Sucher noch), strikt vor dem Nachholfenster.
        const lateFrom = latest(lastSeen, rule.armedAt)
        if (lateFrom < dueFrom) {
          const missed = (
            await this.slots(manager, rule, config, zone, { from: lateFrom, to: dueFrom })
          ).filter(
            (slot) =>
              slot.fireAt > lastSeen && slot.fireAt >= rule.armedAt && slot.fireAt < dueFrom,
          )
          const taken = await this.takenSlots(manager, rule.id, lateFrom, dueFrom)
          const open = missed
            .filter((slot) => !taken.has(slotKey(slot.entityId, slot.fireAt)))
            .sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime())
          if (open.length > 0) {
            await this.recordTooLate(manager, rule, open[0]!, open.length)
            tooLateRules += 1
          }
        }
      }

      await manager.query(
        `UPDATE automation_time_scan
            SET scanned_until = GREATEST(scanned_until, $1), updated_at = now()
          WHERE id`,
        [now],
      )
    })

    return { fires, tooLateRules }
  }

  /**
   * Die Zeitschlitze einer Regel in einem Fenster.
   *
   * Nur Zeilen: eine unveränderte Serieninstanz hat keine, also weder eine
   * `entity_id` für den Zeitschlitz noch ein Objekt, das eine Aktion ändern
   * könnte. Das ist eine bekannte Lücke — der Regel-Builder sagt es.
   */
  private async slots(
    manager: EntityManager,
    rule: AutomationRule,
    config: TimeTriggerConfig,
    zone: string,
    window: { from: Date; to: Date },
  ): Promise<Slot[]> {
    const field = anchorFieldOf(config)
    const column = ANCHOR_COLUMNS[rule.entityType][field]
    if (!column) return []

    const anchors = anchorWindowFor(config, window, zone)
    const table = rule.entityType === 'TASK' ? 'tasks' : 'events'
    const allDay = rule.entityType === 'EVENT' ? 'o.is_all_day' : 'false'
    const params: unknown[] = [rule.workspaceId, anchors.from, anchors.to]
    // GLOBAL: jedes Objekt des Mandanten; OBJECT: nur das eine.
    let scope = ''
    if (rule.scope === 'OBJECT') {
      params.push(rule.targetTaskId ?? rule.targetEventId)
      scope = `AND o.id = $${params.length}`
    }

    const rows = await manager.query<Array<{ id: string; anchor: Date; is_all_day: boolean }>>(
      `SELECT o.id, o.${column} AS anchor, ${allDay} AS is_all_day
         FROM ${table} o
        WHERE o.workspace_id = $1
          AND o.deleted_at IS NULL
          AND o.${column} BETWEEN $2 AND $3
          ${scope}`,
      params,
    )

    const slots: Slot[] = []
    for (const row of rows) {
      const fireAt = fireInstantOf(
        config,
        rule.entityType,
        { [field]: row.anchor, isAllDay: row.is_all_day },
        zone,
      )
      if (fireAt && fireAt >= window.from && fireAt <= window.to) {
        slots.push({ entityId: row.id, fireAt })
      }
    }
    return slots
  }

  /** Welche Zeitschlitze der Regel im Fenster schon einen Lauf haben — gleich welchen Ausgangs. */
  private async takenSlots(
    manager: EntityManager,
    ruleId: string,
    from: Date,
    to: Date,
  ): Promise<Set<string>> {
    const rows = await manager.query<Array<{ entity_id: string; fire_slot: Date }>>(
      `SELECT entity_id, fire_slot FROM automation_runs
        WHERE rule_id = $1 AND fire_slot BETWEEN $2 AND $3`,
      [ruleId, from, to],
    )
    return new Set(rows.map((row) => slotKey(row.entity_id, row.fire_slot)))
  }

  /**
   * Ein Eintrag je Regel, am frühesten verfallenen Objekt, mit der Anzahl.
   *
   * Er belegt dessen Zeitschlitz — die übrigen liegen ohnehin hinter dem
   * Nachholfenster und kommen nie wieder in Reichweite.
   */
  private async recordTooLate(
    manager: EntityManager,
    rule: AutomationRule,
    first: Slot,
    count: number,
  ): Promise<void> {
    await manager.query(
      `INSERT INTO automation_runs (
         workspace_id, rule_id, rule_name, cascade_id, trigger_type,
         entity_type, entity_id, fire_slot, status, stop_reason, missed_count,
         run_as_user_id, finished_at)
       VALUES ($1, $2, $3, gen_random_uuid(), $4, $5, $6, $7, 'SKIPPED', 'TOO_LATE', $8,
               $9, now())
       ON CONFLICT DO NOTHING`,
      [
        rule.workspaceId,
        rule.id,
        rule.name,
        rule.triggerType,
        rule.entityType,
        first.entityId,
        first.fireAt,
        count,
        rule.ownerUserId,
      ],
    )
  }

  private async zoneOf(manager: EntityManager, workspaceId: string): Promise<string> {
    const rows = await manager.query<Array<{ timezone: string | null }>>(
      'SELECT timezone FROM workspaces WHERE id = $1',
      [workspaceId],
    )
    return rows[0]?.timezone || APP_TIMEZONE
  }
}

function latest(a: Date, b: Date): Date {
  return a.getTime() >= b.getTime() ? a : b
}

function slotKey(entityId: string, fireAt: Date): string {
  return `${entityId}|${fireAt.getTime()}`
}
