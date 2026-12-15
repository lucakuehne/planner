import { openItemCondition } from '../procurement/item-mapper'

/**
 * Die Bedingungen «unvollständig» in SQL
 * (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 6.6).
 *
 * Dieselbe Regel wie `missingTaskFields`, `missingEventFields` und
 * `missingItemFields` in `/shared` — der Vergleichstest
 * (`test/completeness.api-spec.ts`) prüft beide auf denselben Fällen. Wer hier
 * etwas ändert, ändert dort mit.
 *
 * Parameter: `$1` Mandant, `$2` Jetzt (für «Ende in der Zukunft»).
 */

/**
 * Aufgaben: Alias `t` (tasks), `s` (statuses), `rs` (recurrence_series, LEFT
 * JOIN über `t.series_id`), `gs` (Gang-Ort, auch im Papierkorb). Je fehlender
 * Angabe eine Spalte.
 */
export const TASK_MISSING_COLUMNS = `
  (t.estimated_duration_minutes IS NULL
     AND NOT ('DURATION' = ANY(t.not_needed))) AS missing_duration,
  ((CASE WHEN rs.id IS NOT NULL THEN (rs.prototype->>'dueOffsetDays') IS NULL
         ELSE t.latest_end_at IS NULL END)
     AND NOT ('DEADLINE' = ANY(t.not_needed))
     -- Gesperrte Frist (Gang einer offenen Sendung): sie folgt der Sendung,
     -- eine Antwort scheiterte mit 409. Wie deadline_lock_direction.
     AND NOT EXISTS (SELECT 1 FROM shipments sl
                      WHERE sl.task_id = t.id AND sl.task_generated
                        AND sl.deleted_at IS NULL AND sl.done_at IS NULL)) AS missing_deadline,
  (t.shop_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM task_places tp WHERE tp.task_id = t.id)
     AND NOT ('PLACE' = ANY(t.not_needed))) AS missing_place
`

export const TASK_FROM = `
  FROM tasks t
  JOIN statuses s ON s.id = t.status_id
  LEFT JOIN recurrence_series rs ON rs.id = t.series_id
  LEFT JOIN shops gs ON gs.id = t.shop_id
 WHERE t.workspace_id = $1 AND t.deleted_at IS NULL AND t.parent_task_id IS NULL
   AND s.category NOT IN ('DONE', 'CANCELLED')
`

/** Termine ohne Serie (Einzeltermine und aus der Serie gelöste Zeilen). Alias `e`. */
export const EVENT_INCOMPLETE = `
  e.workspace_id = $1 AND e.deleted_at IS NULL AND e.series_id IS NULL
  AND e.ends_at > $2 AND e.busy AND NOT e.is_all_day
  AND NOT EXISTS (SELECT 1 FROM shipments sp WHERE sp.event_id = e.id AND sp.deleted_at IS NULL)
  AND btrim(COALESCE(e.location, '')) = ''
  AND NOT ('PLACE' = ANY(e.not_needed))
`

/**
 * Terminserien, einmal je Serie über den Prototyp, solange sie läuft.
 * Ausweichzeilen zählen nicht einzeln. Alias `r`.
 */
export const EVENT_SERIES_INCOMPLETE = `
  r.workspace_id = $1 AND r.entity_type = 'EVENT'
  AND (r.ends_at IS NULL OR r.ends_at > $2)
  AND COALESCE((r.prototype->>'busy')::boolean, true)
  AND NOT COALESCE((r.prototype->>'isAllDay')::boolean, false)
  AND btrim(COALESCE(r.prototype->>'location', '')) = ''
  AND NOT COALESCE(r.prototype->'notNeeded' ? 'PLACE', false)
`

/** Besorgungen im Zustand OPEN ohne Orte (auch keine im Papierkorb). Alias `pi`. */
export const ITEM_INCOMPLETE = `
  pi.workspace_id = $1 AND ${openItemCondition('pi')}
  AND NOT EXISTS (SELECT 1 FROM procurement_item_shops ps WHERE ps.item_id = pi.id)
  AND NOT ('PLACE' = ANY(pi.not_needed))
`
