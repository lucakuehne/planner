import {
  describeAfterCompletion,
  describePlanSlot,
  isOverdue,
  missingTaskFields,
  normalizeNotNeeded,
  suggestLatestStart,
  type PlanSlot,
  type ShipmentDirection,
  type StepFlowDto,
  type TaskBlockerDto,
  type StatusCategory,
  type TaskDto,
  type TaskPlaceDto,
  type TaskRefDto,
  type CalendarUnit,
} from '@planner/shared'
import { toSortNumber } from '../common/sort-order'
import { tagColorSql } from '../common/tag-color'

/**
 * Rohform einer Aufgabe samt der Felder aus den verknüpften Tabellen.
 *
 * Bewusst eine flache Zeile statt geladener Beziehungen: die Listenansicht
 * holt hunderte Aufgaben, und `relations: { status: true, assignee: true }`
 * würde daraus dieselbe Zahl an Einzelabfragen oder einen aufgeblähten
 * Ergebnisbaum machen.
 */
export interface TaskRow {
  id: string
  workspace_id: string
  parent_task_id: string | null
  title: string
  description_md: string | null
  status_id: string
  assignee_user_id: string | null
  earliest_start_at: Date | null
  latest_start_at: Date | null
  latest_end_at: Date | null
  estimated_duration_minutes: number | null
  actual_duration_minutes: number | null
  reminder_offset_minutes: number | null
  completed_at: Date | null
  ready_at: Date | null
  sort_order: string
  created_at: Date
  updated_at: Date

  /** Die Farbe des ersten Tags nach Name — `null` ohne Tag. */
  color: string | null
  status_name: string
  status_color: string
  status_category: StatusCategory
  assignee_display_name: string | null
  parent_title: string | null
  parent_category: StatusCategory | null
  parent_latest_end_at: Date | null

  subtask_count: string
  open_subtask_count: string
  comment_count: string
  planned_minutes: string | null
  series_id: string | null
  series_after_completion_count: number | null
  series_after_completion_unit: CalendarUnit | null
  series_due_offset_days: number | null
  /** `jsonb` aus dem Prototyp; fehlt bei alten Prototypen oder ohne Einrastung. */
  series_plan_slot: PlanSlot | null

  /** Spalte der Aufgabe — kann auf einen gelöschten Laden zeigen. */
  shop_id: string | null
  /** Nur bei nicht gelöschtem Laden gesetzt. */
  shop_name: string | null
  shop_kind: 'STORE' | 'ONLINE' | null
  shop_alive: boolean
  shipment_count: string
  shop_open_item_count: string | null
  /** Richtung der Sendung, deren Frist die Deadline vorgibt — `null` ohne Sperre. */
  deadline_lock_direction: ShipmentDirection | null
  /** «Ignorieren» (Vervollständigen). */
  not_needed: string[] | null
  /** Die Serie gibt es (`series_id` kann auf eine fehlende zeigen). */
  series_alive?: boolean
  /** Spalte der Aufgabe; Name und Zahl der Schritte nur bei einer lebenden Vorlage. */
  template_id: string | null
  template_name: string | null
  template_step_count: number | null
}

export interface TaskRelations {
  tagIds: Map<string, string[]>
  /** Mögliche Orte je Aufgabe (`loadTaskPlaces`). */
  places: Map<string, TaskPlaceDto[]>
  blockedBy: Map<string, TaskBlockerDto[]>
  blocks: Map<string, TaskRefDto[]>
  /** Nur Abläufe; eine Checkliste fehlt. */
  stepFlow: Map<string, StepFlowDto>
}

export function toTaskDto(row: TaskRow, relations: TaskRelations, now: Date): TaskDto {
  const estimated = row.estimated_duration_minutes
  const plannedMinutes = row.planned_minutes === null ? null : Number(row.planned_minutes)
  // Nur mit Serie: eine gelöste Aufgabe trägt keinen Rhythmus mehr.
  const planSlot = row.series_id ? (row.series_plan_slot ?? null) : null
  const places = relations.places.get(row.id) ?? []
  const notNeeded = normalizeNotNeeded(row.not_needed)

  return {
    id: row.id,
    color: row.color,
    parentTaskId: row.parent_task_id,
    parent:
      row.parent_task_id !== null && row.parent_title !== null && row.parent_category !== null
        ? {
            id: row.parent_task_id,
            title: row.parent_title,
            statusCategory: row.parent_category,
            latestEndAt: iso(row.parent_latest_end_at),
          }
        : null,
    title: row.title,
    descriptionMd: row.description_md,

    statusId: row.status_id,
    statusName: row.status_name,
    statusColor: row.status_color,
    statusCategory: row.status_category,

    earliestStartAt: iso(row.earliest_start_at),
    latestStartAt: iso(row.latest_start_at),
    latestEndAt: iso(row.latest_end_at),
    estimatedDurationMinutes: estimated,
    actualDurationMinutes: row.actual_duration_minutes,

    // Reine Vorbelegung des Formularfelds, nie gespeichert: `latestStartAt`
    // bleibt eigenstaendig, weil es externe Fristen abbilden kann.
    suggestedLatestStartAt: iso(
      suggestLatestStart({
        latestEndAt: row.latest_end_at,
        estimatedDurationMinutes: estimated,
      }),
    ),
    // Summe der geplanten Zeitbloecke als Vorschlag fuer die Ist-Dauer beim
    // Abhaken — wer drei Bloecke à zwei Stunden gelegt hat, soll nicht rechnen.
    suggestedActualDurationMinutes: plannedMinutes && plannedMinutes > 0 ? plannedMinutes : null,
    // Dieselbe Zahl ohne Deutung: die Planungsansicht braucht sie, um
    // "schon verplant" von "noch offen" zu unterscheiden.
    plannedMinutes: plannedMinutes ?? 0,

    reminderOffsetMinutes: row.reminder_offset_minutes,
    assigneeUserId: row.assignee_user_id,
    assigneeDisplayName: row.assignee_display_name,

    // Die Wiederholung gehoert zur Aufgabe, nicht zu einer Serienansicht:
    // sie steht im selben Dialog wie Titel und Datum.
    afterCompletion:
      row.series_after_completion_count && row.series_after_completion_unit
        ? { count: row.series_after_completion_count, unit: row.series_after_completion_unit }
        : null,
    afterCompletionDueOffsetDays: row.series_due_offset_days,
    // Ein Wocheneinkauf liest sich als «jeden Do, 17:30», nicht als «1 Woche
    // nach dem Abhaken» — die Einrastung ist das, was der Mensch gewählt hat.
    recurrenceText:
      planSlot && row.series_after_completion_count
        ? describePlanSlot(planSlot, row.series_after_completion_count)
        : row.series_after_completion_count && row.series_after_completion_unit
          ? describeAfterCompletion(
              row.series_after_completion_count,
              row.series_after_completion_unit,
            )
          : null,
    seriesId: row.series_id,
    planSlot,
    template:
      row.template_id !== null && row.template_name !== null
        ? { id: row.template_id, name: row.template_name, stepCount: row.template_step_count ?? 0 }
        : null,

    places,
    // Ein gelöschter Laden verschwindet aus dem DTO; die Spalte bleibt stehen,
    // damit Wiederherstellen den Gang wieder verbindet.
    shopId: row.shop_alive ? row.shop_id : null,
    shopName: row.shop_alive ? row.shop_name : null,
    shopKind: row.shop_alive ? row.shop_kind : null,
    deadlineLocked: row.deadline_lock_direction !== null,
    deadlineLockLabel:
      row.deadline_lock_direction === null
        ? null
        : row.deadline_lock_direction === 'IN'
          ? 'aus Abholfrist'
          : 'aus Abgabefrist',
    shipmentCount: Number(row.shipment_count),
    shopOpenItemCount:
      row.shop_alive && row.shop_open_item_count !== null ? Number(row.shop_open_item_count) : null,

    tagIds: relations.tagIds.get(row.id) ?? [],
    blockedBy: relations.blockedBy.get(row.id) ?? [],
    readyAt: iso(row.ready_at),
    blocks: relations.blocks.get(row.id) ?? [],
    subtaskCount: Number(row.subtask_count),
    openSubtaskCount: Number(row.open_subtask_count),
    stepFlow: relations.stepFlow.get(row.id) ?? null,
    commentCount: Number(row.comment_count),

    // Ueberfaellig heisst nur: die exklusive Grenze ist erreicht. Bewusst
    // keine Bewertung, ob die Aufgabe noch zu schaffen gewesen waere.
    // Vervollständigen (Entwurf Orte, 6.6): dieselbe Regel wie die Zählung.
    // Der Gang-Ort zählt auch, wenn er im Papierkorb liegt (E12).
    missing: missingTaskFields({
      statusCategory: row.status_category,
      parentTaskId: row.parent_task_id,
      estimatedDurationMinutes: estimated,
      latestEndAt: row.latest_end_at,
      series:
        row.series_id && row.series_alive !== false
          ? { dueOffsetDays: row.series_due_offset_days }
          : null,
      deadlineLocked: row.deadline_lock_direction !== null,
      hasPlace: row.shop_id !== null || places.length > 0,
      notNeeded,
    }),
    notNeeded,

    isOverdue: row.completed_at === null && isOverdue(row.latest_end_at, now),
    completedAt: iso(row.completed_at),
    sortOrder: toSortNumber(row.sort_order),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }
}

function iso(value: Date | null): string | null {
  return value === null ? null : value.toISOString()
}

/**
 * Die Spaltenliste der Aufgabenabfrage.
 *
 * An einer Stelle, weil `list`, `get` und die Heute-Ansicht dieselbe Form
 * liefern müssen — sonst fehlt in einer Ansicht plötzlich ein Zählwert.
 */
export const TASK_SELECT = `
  t.*,
  ${tagColorSql('TASK', 't.id')} AS color,
  s.name     AS status_name,
  s.color    AS status_color,
  s.category AS status_category,
  au.display_name AS assignee_display_name,
  par.title     AS parent_title,
  pars.category AS parent_category,
  par.latest_end_at AS parent_latest_end_at,
  (SELECT count(*) FROM tasks c WHERE c.parent_task_id = t.id AND c.deleted_at IS NULL)
    AS subtask_count,
  (SELECT count(*) FROM tasks c
     JOIN statuses cs ON cs.id = c.status_id
    WHERE c.parent_task_id = t.id AND c.deleted_at IS NULL
      AND cs.category NOT IN ('DONE', 'CANCELLED')) AS open_subtask_count,
  (SELECT count(*) FROM comments cm
    WHERE cm.entity_type = 'TASK' AND cm.entity_id = t.id AND cm.deleted_at IS NULL)
    AS comment_count,
  -- Ab Stufe 2: die Summe der geplanten Zeitbloecke. Sie traegt zweierlei —
  -- den Vorschlag fuer die Ist-Dauer beim Abhaken und die Unterscheidung
  -- "schon verplant" in der Planungsansicht.
  (SELECT ROUND(SUM(EXTRACT(EPOCH FROM (tb.ends_at - tb.starts_at))) / 60)
     FROM time_blocks tb WHERE tb.task_id = t.id) AS planned_minutes,
  -- Ab Stufe 3: „X nach Erledigung". Mitgelesen statt nachgeladen, damit der
  -- Dialog die Wiederholung ohne zweite Abfrage zeigen kann.
  rs.after_completion_count AS series_after_completion_count,
  rs.after_completion_unit  AS series_after_completion_unit,
  (rs.prototype->>'dueOffsetDays')::int AS series_due_offset_days,
  (rs.id IS NOT NULL) AS series_alive,
  tpl.name AS template_name,
  CASE WHEN tpl.id IS NULL THEN NULL ELSE (
    SELECT count(*)::int FROM template_items tpi
     WHERE tpi.template_id = tpl.id AND tpi.parent_item_id IS NOT NULL
  ) END AS template_step_count,
  -- Besorgen: die Wochentag-Einrastung eines Wocheneinkaufs, der Laden (nur
  -- nicht gelöscht) und was an diesem Gang noch hängt.
  rs.prototype->'planSlot' AS series_plan_slot,
  sh.name AS shop_name,
  sh.kind AS shop_kind,
  (sh.id IS NOT NULL) AS shop_alive,
  (SELECT count(*) FROM shipments sp
    WHERE sp.task_id = t.id AND sp.deleted_at IS NULL AND sp.done_at IS NULL)
    AS shipment_count,
  -- Artikel im Zustand OPEN, die den Laden an irgendeiner Stelle führen:
  -- nicht besorgt, nicht bestellt, nicht unterwegs (offene IN-Sendung), nicht
  -- auf dem Rückweg (offene Rücksendung). Sendungen im Papierkorb zählen nicht.
  CASE WHEN sh.id IS NULL THEN NULL ELSE (
    SELECT count(*) FROM procurement_items pi
     WHERE pi.workspace_id = t.workspace_id
       AND pi.deleted_at IS NULL AND pi.acquired_at IS NULL
       AND NOT (pi.ordered_at IS NOT NULL AND pi.ordered_at >= pi.listed_at)
       AND EXISTS (SELECT 1 FROM procurement_item_shops pis
                    WHERE pis.item_id = pi.id AND pis.shop_id = sh.id)
       AND NOT EXISTS (SELECT 1 FROM shipment_items si
                         JOIN shipments sx ON sx.id = si.shipment_id
                        WHERE si.item_id = pi.id
                          AND sx.deleted_at IS NULL AND sx.done_at IS NULL
                          AND (sx.direction = 'IN' OR sx.out_kind = 'RETURN'))
  ) END AS shop_open_item_count,
  -- Deadline-Sperre: offene, nicht gelöschte Sendungen, für die diese Aufgabe
  -- erzeugt wurde. Die mit der frühesten Frist bestimmt die Beschriftung
  -- (wie ShipmentEffectsService.deadlineLockOf).
  (SELECT sp.direction FROM shipments sp
    WHERE sp.task_id = t.id AND sp.task_generated
      AND sp.deleted_at IS NULL AND sp.done_at IS NULL
    ORDER BY COALESCE(sp.pickup_until, sp.send_by) ASC NULLS LAST, sp.id
    LIMIT 1) AS deadline_lock_direction
`

export const TASK_JOINS = `
  FROM tasks t
  LEFT JOIN recurrence_series rs ON rs.id = t.series_id
  LEFT JOIN templates tpl ON tpl.id = t.template_id AND tpl.deleted_at IS NULL
  JOIN statuses s ON s.id = t.status_id
  LEFT JOIN users au ON au.id = t.assignee_user_id
  LEFT JOIN shops sh ON sh.id = t.shop_id AND sh.deleted_at IS NULL
  LEFT JOIN tasks par ON par.id = t.parent_task_id
  LEFT JOIN statuses pars ON pars.id = par.status_id
`

/**
 * «Ist ein Ablauf»: Zwischen zwei Schritten der Aufgabe `t` besteht eine
 * Abhängigkeit, beide nicht gelöscht. `t` ist der Alias der Elternaufgabe.
 */
export function hasStepEdgeSql(t: string): string {
  return `EXISTS (SELECT 1 FROM task_dependencies sd
                   JOIN tasks sa ON sa.id = sd.task_id
                   JOIN tasks sb ON sb.id = sd.blocked_by_task_id
                  WHERE sa.parent_task_id = ${t}.id AND sa.deleted_at IS NULL
                    AND sb.parent_task_id = ${t}.id AND sb.deleted_at IS NULL)`
}

/** «Die Wartezeit läuft noch» (nur bei einer offenen Aufgabe von Belang). */
export function isWaitingSql(t: string): string {
  return `(${t}.ready_at IS NOT NULL AND ${t}.ready_at > now())`
}

/** «Hat einen offenen Schritt». */
export function hasOpenStepSql(t: string): string {
  return `EXISTS (SELECT 1 FROM tasks so JOIN statuses sos ON sos.id = so.status_id
                  WHERE so.parent_task_id = ${t}.id AND so.deleted_at IS NULL
                    AND sos.category NOT IN ('DONE', 'CANCELLED'))`
}

/** «Wartet»: ein offener, nicht gelöschter Blocker, ob Geschwister oder nicht. */
export function hasOpenBlockerSql(t: string): string {
  return `EXISTS (SELECT 1 FROM task_dependencies bd
                   JOIN tasks bt ON bt.id = bd.blocked_by_task_id AND bt.deleted_at IS NULL
                   JOIN statuses bs ON bs.id = bt.status_id
                  WHERE bd.task_id = ${t}.id AND bs.category NOT IN ('DONE', 'CANCELLED'))`
}
