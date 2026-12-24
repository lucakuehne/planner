import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import {
  mapStatusByCategory,
  validateStatusSet,
  type StatusRef,
  type StatusSetDto,
  type StatusSetInput,
} from '@planner/shared'
import { DataSource, IsNull, type EntityManager } from 'typeorm'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService } from '../common/access-scope.service'
import { SORT_ORDER_START, toSortNumber } from '../common/sort-order'
import { lockTaskGraph } from '../tasks/task-lock'
import { recomputeReadiness } from '../tasks/task-readiness'
import { StatusSet } from './status-set.entity'
import { Status } from './status.entity'

/**
 * Das Status-Set des Mandanten.
 *
 * Es gibt genau **ein** Set je Mandant (`is_default AND deleted_at IS NULL`),
 * und es gilt für alle Aufgaben. Deshalb nur Lesen und Ersetzen — Anlegen
 * und Löschen von Sets gibt es nicht.
 */
@Injectable()
export class StatusSetsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
  ) {}

  async get(ctx: AuthContext): Promise<StatusSetDto> {
    const scope = await this.scopes.forUser(ctx)
    return toDto(await workspaceStatusSet(this.dataSource.manager, scope.workspaceId))
  }

  /**
   * Ersetzt Name und Status des Sets.
   *
   * Status mit bekannter Id bleiben erhalten (Aufgaben behalten sie), Status
   * ohne Id kommen neu dazu, fehlende fallen weg. Aufgaben in einem
   * weggefallenen Status wandern über die Kategorie auf einen verbleibenden
   * (`mapStatusByCategory`) — in derselben Transaktion, damit nie eine
   * Aufgabe auf einen gelöschten Status zeigt.
   */
  async replace(ctx: AuthContext, request: StatusSetInput): Promise<StatusSetDto> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)
    assertValid(request)

    await this.dataSource.transaction(async (manager) => {
      await lockTaskGraph(manager, scope.workspaceId)
      const existing = await workspaceStatusSet(manager, scope.workspaceId, true)
      const existingIds = new Set(existing.statuses.map((status) => status.id))

      const requestedIds = request.statuses
        .map((status) => status.id)
        .filter((id): id is string => Boolean(id))
      if (new Set(requestedIds).size !== requestedIds.length) {
        throw new BadRequestException('Jeder Status darf nur einmal vorkommen.')
      }
      // Eine unbekannte Id ist ein neuer Status — die Oberfläche kennt nur
      // die Ids dieses Sets, eine fremde kann nichts überschreiben.
      const keptIds = new Set(requestedIds.filter((id) => existingIds.has(id)))
      const removed = existing.statuses.filter((status) => !keptIds.has(status.id))

      await manager.getRepository(StatusSet).update({ id: existing.id }, { name: request.name })

      // Erst alle alten Namen beiseite: sonst scheitern Tauschen („Offen" ↔
      // „Neu") und Wiederverwenden eines entfernten Namens am eindeutigen
      // Index, bevor der alte Status weg ist. Die Id ist als Platzhalter
      // eindeutig und gültig lang.
      await manager.query(`UPDATE statuses SET name = id::text WHERE status_set_id = $1`, [
        existing.id,
      ])

      const statusRepo = manager.getRepository(Status)
      for (const [index, status] of request.statuses.entries()) {
        // Die Reihenfolge im Array ist die Anzeigereihenfolge; die
        // Oberfläche soll keine Sortierzahlen verwalten müssen.
        const sortOrder = String((index + 1) * SORT_ORDER_START)
        if (status.id && keptIds.has(status.id)) {
          await statusRepo.update(
            { id: status.id, statusSetId: existing.id },
            { name: status.name, color: status.color, category: status.category, sortOrder },
          )
        } else {
          await statusRepo.insert(
            statusRepo.create({
              workspaceId: scope.workspaceId,
              statusSetId: existing.id,
              name: status.name,
              color: status.color,
              category: status.category,
              sortOrder,
            }),
          )
        }
      }

      if (removed.length > 0) {
        const remaining = toStatusRefs(
          await statusRepo.find({ where: { statusSetId: existing.id } }),
        ).filter((status) => !removed.some((gone) => gone.id === status.id))

        // Auch Aufgaben im Papierkorb: der Fremdschlüssel kennt keinen
        // Papierkorb, und wiederhergestellt bräuchten sie ohnehin einen Status.
        for (const status of removed) {
          const target = mapStatusByCategory({ category: status.category }, remaining).status
          await manager.query(
            `UPDATE tasks SET status_id = $1, updated_at = now()
              WHERE workspace_id = $2 AND status_id = $3`,
            [target.id, scope.workspaceId, status.id],
          )
        }
        await statusRepo.delete(removed.map((status) => status.id))
      }

      // Erledigt heisst Kategorie DONE. Hat sich die Kategorie eines Status
      // geändert oder ist eine Aufgabe umgezogen, folgt das Erledigt-Datum.
      await manager.query(
        `UPDATE tasks t
            SET completed_at = CASE WHEN s.category = 'DONE' THEN now() ELSE NULL END,
                completed_by_steps = false,
                updated_at = now()
           FROM statuses s
          WHERE s.id = t.status_id
            AND t.workspace_id = $1
            AND (s.category = 'DONE') <> (t.completed_at IS NOT NULL)`,
        [scope.workspaceId],
      )

      // Mit den Kategorien verschiebt sich, wer worauf wartet. Ohne Auftrag:
      // Die minütliche Kontrolle meldet den seltenen Fall auch so.
      const waiting = await manager.query<Array<{ id: string }>>(
        `SELECT DISTINCT task_id AS id FROM task_dependencies
          WHERE workspace_id = $1 AND wait_minutes IS NOT NULL`,
        [scope.workspaceId],
      )
      await recomputeReadiness(
        { manager, readyJobs: [] },
        waiting.map((row) => row.id),
      )
    })

    return this.get(ctx)
  }
}

/**
 * Das Status-Set eines Mandanten mit seinen Status.
 *
 * Für andere Dienste exportiert: wer einen Status prüfen oder vorbelegen
 * muss, braucht genau dieses Set. `lock` sperrt die Zeile des Sets für die
 * laufende Transaktion — zwei gleichzeitige Ersetzungen liefen sonst über
 * denselben Ausgangsstand.
 */
export async function workspaceStatusSet(
  manager: EntityManager,
  workspaceId: string,
  lock = false,
): Promise<StatusSet> {
  if (lock) {
    await manager.query(
      `SELECT id FROM status_sets
        WHERE workspace_id = $1 AND is_default AND deleted_at IS NULL
          FOR UPDATE`,
      [workspaceId],
    )
  }
  const set = await manager.getRepository(StatusSet).findOne({
    where: { workspaceId, isDefault: true, deletedAt: IsNull() },
    relations: { statuses: true },
  })
  // Kann nur fehlen, wenn die Einrichtung des Mandanten nie lief.
  if (!set) throw new NotFoundException('Dieser Mandant hat kein Status-Set.')
  return set
}

/**
 * Prüft die Mindestanforderungen mit derselben Funktion, die auch das
 * Frontend benutzt — so lauten die Meldungen überall gleich.
 */
function assertValid(request: StatusSetInput): void {
  const problems = validateStatusSet(request.statuses)
  if (problems.length > 0) throw new BadRequestException(problems.join(' '))

  const names = request.statuses.map((status) => status.name.trim().toLowerCase())
  if (new Set(names).size !== names.length) {
    throw new BadRequestException('Innerhalb eines Status-Sets muss jeder Name eindeutig sein.')
  }
}

function toDto(set: StatusSet): StatusSetDto {
  return {
    id: set.id,
    name: set.name,
    statuses: sortStatuses(set.statuses).map((status) => ({
      id: status.id,
      name: status.name,
      color: status.color,
      category: status.category,
      sortOrder: toSortNumber(status.sortOrder),
    })),
  }
}

/** Nach `sortOrder`, nicht nach Ladereihenfolge der Beziehung. */
function sortStatuses(statuses: Status[]): Status[] {
  return [...(statuses ?? [])].sort((a, b) => toSortNumber(a.sortOrder) - toSortNumber(b.sortOrder))
}

/** Für andere Dienste: die Status des Mandanten als `StatusRef`. */
export function toStatusRefs(statuses: Status[]): StatusRef[] {
  return sortStatuses(statuses).map((status) => ({
    id: status.id,
    name: status.name,
    category: status.category,
    sortOrder: toSortNumber(status.sortOrder),
  }))
}
