import { readTemplateStep, type StepTemplatePayload } from '@planner/shared'
import type { EntityManager } from 'typeorm'
import { redistribute } from '../common/sort-order'
import { Task, TaskDependency } from './task.entity'

/**
 * Schritte aus einer Vorlage (`docs/entwurf-mehrteilige-aufgaben.md`, 6.5) —
 * der eine Weg für alle: Anlegen von Hand, Regeln, Diktat und die Folgeaufgabe
 * einer Wiederholung. Diktierte Schritte entstehen über denselben Plan. Ohne
 * Dienste, denn `TasksModule` darf `TemplatesModule` nicht importieren.
 *
 * Der Aufrufer hält die Graph-Sperre (`task-lock.ts`); darunter ändert niemand
 * die Schritte einer Vorlage.
 */

type Db = Pick<EntityManager, 'query'>

/** Ein Schritt, der mit seiner Aufgabe entsteht; mit `shopId` ein Einkaufsgang. */
export type StepPlan = StepTemplatePayload & { shopId?: string | null }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Eine lebende Aufgaben-Vorlage des Mandanten; sonst `null`. */
export async function findTaskTemplate(
  db: Db,
  workspaceId: string,
  templateId: string,
): Promise<{ id: string; stepCount: number } | null> {
  if (!UUID.test(templateId)) return null
  const [row] = await db.query<Array<{ id: string; step_count: number }>>(
    `SELECT t.id,
            (SELECT count(*)::int FROM template_items i
              WHERE i.template_id = t.id AND i.parent_item_id IS NOT NULL) AS step_count
       FROM templates t
      WHERE t.id = $1 AND t.workspace_id = $2 AND t.entity_type = 'TASK'
        AND t.deleted_at IS NULL`,
    [templateId, workspaceId],
  )
  return row ? { id: row.id, stepCount: row.step_count } : null
}

/** Die Angaben der Vorlage für die Aufgabe (den Termin) selbst; `null`, wenn es sie nicht gibt. */
export async function templateRootPayload(
  db: Db,
  workspaceId: string,
  templateId: string,
): Promise<Record<string, unknown> | null> {
  if (!UUID.test(templateId)) return null
  const [row] = await db.query<Array<{ payload: Record<string, unknown> }>>(
    `SELECT i.payload FROM templates t
       JOIN template_items i ON i.template_id = t.id AND i.position = 0
      WHERE t.id = $1 AND t.workspace_id = $2 AND t.deleted_at IS NULL`,
    [templateId, workspaceId],
  )
  return row?.payload ?? null
}

/**
 * Mögliche Orte aus einer Vorlage: Ein Ort im Papierkorb oder ein endgültig
 * gelöschter fällt weg, statt das Anlegen scheitern zu lassen.
 */
export async function livingPlaceIds(
  db: Db,
  workspaceId: string,
  placeIds: readonly string[],
): Promise<string[]> {
  if (placeIds.length === 0) return []
  const rows = await db.query<Array<{ id: string }>>(
    `SELECT id FROM shops
      WHERE id::text = ANY($1::text[]) AND workspace_id = $2 AND deleted_at IS NULL`,
    [placeIds, workspaceId],
  )
  const alive = new Set(rows.map((row) => row.id))
  return placeIds.filter((id) => alive.has(id))
}

/** Legt die Schritte der Vorlage an, in ihrem heutigen Stand (`addStepsWithin`). */
export async function addTemplateStepsWithin(
  manager: EntityManager,
  parent: Pick<Task, 'id' | 'workspaceId'>,
  templateId: string,
  options: { openStatusId: string; tagIds: readonly string[] },
): Promise<Task[]> {
  const rows = await manager.query<Array<{ payload: Record<string, unknown> }>>(
    `SELECT i.payload FROM template_items i
       JOIN templates t ON t.id = i.template_id
      WHERE t.id = $1 AND t.workspace_id = $2 AND t.entity_type = 'TASK' AND t.deleted_at IS NULL
        AND i.parent_item_id IS NOT NULL
      ORDER BY i.position`,
    [templateId, parent.workspaceId],
  )
  const plan = rows.map((row, index) => readTemplateStep(row.payload, index === 0))
  return addStepsWithin(manager, parent, plan, options)
}

/**
 * Legt Schritte unter eine **eben entstandene** Aufgabe, samt Orten, Tags der
 * Eltern und Abhängigkeiten. Beim ersten ist `afterPrevious` nie gesetzt.
 *
 * Gleich viele Abfragen bei 2 wie bei 30 Schritten. `ready_at` bleibt leer: Ein
 * neuer Schritt hat keinen oder einen offenen Vorgänger. Melden muss der
 * Aufrufer, nach dem Eintrag der Eltern.
 */
export async function addStepsWithin(
  manager: EntityManager,
  parent: Pick<Task, 'id' | 'workspaceId'>,
  plan: readonly StepPlan[],
  { openStatusId, tagIds }: { openStatusId: string; tagIds: readonly string[] },
): Promise<Task[]> {
  if (plan.length === 0) return []
  const { workspaceId } = parent
  const repo = manager.getRepository(Task)
  const sortOrders = redistribute(plan.length)
  const steps = await repo.save(
    plan.map((step, index) =>
      repo.create({
        workspaceId,
        parentTaskId: parent.id,
        title: step.title,
        descriptionMd: step.descriptionMd ?? null,
        statusId: openStatusId,
        estimatedDurationMinutes: step.estimatedDurationMinutes ?? null,
        shopId: step.shopId ?? null,
        sortOrder: String(sortOrders[index]),
      }),
    ),
  )

  await addPlaces(manager, workspaceId, steps, plan)
  if (tagIds.length > 0) {
    await manager.query(
      `INSERT INTO taggables (workspace_id, tag_id, entity_type, entity_id)
       SELECT $1, tag.id, 'TASK', step.id
         FROM unnest($2::uuid[]) AS tag (id) CROSS JOIN unnest($3::uuid[]) AS step (id)`,
      [workspaceId, [...new Set(tagIds)], steps.map((step) => step.id)],
    )
  }

  const edges = plan.flatMap((step, index) =>
    step.afterPrevious
      ? [
          {
            workspaceId,
            taskId: steps[index]!.id,
            blockedByTaskId: steps[index - 1]!.id,
            isOwn: true,
            waitMinutes: step.waitMinutesAfterPrevious,
            ownWaitMinutes: step.waitMinutesAfterPrevious,
          },
        ]
      : [],
  )
  if (edges.length > 0) await manager.getRepository(TaskDependency).insert(edges)
  return steps
}

/** Ein Ort im Papierkorb oder ein endgültig gelöschter fällt still weg, wie bei der Vorlage selbst. */
async function addPlaces(
  db: Db,
  workspaceId: string,
  steps: readonly Task[],
  plan: readonly StepTemplatePayload[],
): Promise<void> {
  const pairs = plan.flatMap((step, index) =>
    [...new Set(step.placeIds ?? [])].map((placeId) => ({ taskId: steps[index]!.id, placeId })),
  )
  if (pairs.length === 0) return
  await db.query(
    `INSERT INTO task_places (task_id, shop_id, workspace_id)
     SELECT pair.task_id, s.id, $1
       FROM unnest($2::uuid[], $3::text[]) AS pair (task_id, place_id)
       JOIN shops s ON s.id::text = pair.place_id
      WHERE s.workspace_id = $1 AND s.deleted_at IS NULL`,
    [workspaceId, pairs.map((pair) => pair.taskId), pairs.map((pair) => pair.placeId)],
  )
}
