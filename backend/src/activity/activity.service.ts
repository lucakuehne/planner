import { Injectable } from '@nestjs/common'
import { DataSource, type EntityManager } from 'typeorm'
import type { AuthContext } from '../auth/auth-context'
import { ActivityLog, type ActivityChange, type ActivityEntityType } from './activity-log.entity'

export interface ActivityEntry {
  entityType: ActivityEntityType
  entityId: string
  /** `created`, `updated`, `completed`, `restored`, `commented`, … */
  action: string
  changes?: ActivityChange[]
}

/**
 * Schreibt den Verlauf.
 *
 * Spätestens mit der Automatisierungs-Engine ist das Protokoll unverzichtbar:
 * ohne es sucht man Änderungen blind, die niemand bewusst ausgelöst hat.
 * Deshalb entsteht es schon jetzt, nicht erst dann.
 */
@Injectable()
export class ActivityService {
  constructor(private readonly dataSource: DataSource) {}

  async record(ctx: AuthContext, entry: ActivityEntry, manager?: EntityManager): Promise<void> {
    const repo = (manager ?? this.dataSource).getRepository(ActivityLog)
    // save() statt insert(): insert() typisiert jsonb-Inhalte als
    // DeepPartial und vertraegt die `unknown`-Werte der Feldaenderungen nicht.
    await repo.save(
      repo.create({
        workspaceId: ctx.workspaceId,
        entityType: entry.entityType,
        entityId: entry.entityId,
        action: entry.action,
        actorUserId: ctx.userId,
        changes: entry.changes ?? [],
      }),
    )
  }

  /** Verlauf eines Objekts, neueste zuerst. */
  async forEntity(
    ctx: AuthContext,
    entityType: ActivityEntityType,
    entityId: string,
    limit = 50,
  ): Promise<
    Array<{
      id: string
      action: string
      changes: ActivityChange[]
      actorDisplayName: string | null
      automationRunId: string | null
      automationRuleName: string | null
      createdAt: string
    }>
  > {
    const rows = await this.dataSource.getRepository(ActivityLog).find({
      where: { workspaceId: ctx.workspaceId, entityType, entityId },
      relations: { actor: true, automationRun: true },
      order: { createdAt: 'DESC' },
      take: limit,
    })

    // Eine Regeländerung sieht im Verlauf nicht wie eine Handänderung aus:
    // sie nennt die Regel und führt zu ihrem Lauf.
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      changes: row.changes,
      actorDisplayName: row.actor?.displayName ?? null,
      automationRunId: row.automationRunId,
      automationRuleName: row.automationRun?.ruleName ?? null,
      createdAt: row.createdAt.toISOString(),
    }))
  }

  /**
   * Vergleicht zwei Zustände und liefert die Unterschiede.
   *
   * Bewusst nur die tatsächlich geänderten Felder: ein Protokolleintrag, der
   * bei jedem Speichern alle Felder auflistet, ist beim Nachvollziehen
   * wertlos.
   */
  static diff<T extends object>(
    before: T,
    after: Partial<T>,
    fields: Array<keyof T>,
  ): ActivityChange[] {
    const changes: ActivityChange[] = []
    for (const field of fields) {
      if (after[field] === undefined) continue
      const from = before[field]
      const to = after[field]
      if (!Object.is(normalize(from), normalize(to))) {
        changes.push({ field: String(field), from: normalize(from), to: normalize(to) })
      }
    }
    return changes
  }
}

/** Datumswerte vergleichbar und protokollierbar machen. */
function normalize(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString()
  return value
}
