import type { AutomationEntityType } from '@planner/shared'
import type { EntityManager } from 'typeorm'

/**
 * Die Werte einzelner Felder eines Objekts, so wie das Protokoll sie führt.
 *
 * **Eine** Stelle für Dispatcher und Rückgängig: was beim Ausführen als
 * „nachher" festgehalten wird, und was beim Zurücknehmen als „jetzt"
 * verglichen wird, muss dieselbe Form haben — sonst meldete jedes Undo einen
 * Konflikt, den es nicht gibt. Zeitpunkte als ISO-Text, Tags sortiert,
 * fehlende Werte als `null`.
 *
 * Gelesen wird aus der **gespeicherten Zeile**: bei ganztägigen Terminen
 * setzt ein Datenbank-Trigger Beginn und Ende, und das Protokoll muss sehen,
 * was wirklich steht, nicht was gemeint war.
 *
 * `null` statt Werten, wenn es das Objekt nicht (mehr) gibt oder es im
 * Papierkorb liegt.
 */
export async function readFieldValues(
  manager: Pick<EntityManager, 'query'>,
  target: { entityType: AutomationEntityType; entityId: string },
  fields: readonly string[],
): Promise<Record<string, unknown> | null> {
  const table = target.entityType === 'TASK' ? 'tasks' : 'events'
  const [row] = await manager.query<Array<Record<string, unknown>>>(
    `SELECT * FROM ${table} WHERE id = $1 AND deleted_at IS NULL`,
    [target.entityId],
  )
  if (!row) return null

  const values: Record<string, unknown> = {}
  for (const field of fields) {
    if (field === 'tagIds') {
      const tags = await manager.query<Array<{ tag_id: string }>>(
        `SELECT tag_id FROM taggables WHERE entity_type = $1 AND entity_id = $2 ORDER BY tag_id`,
        [target.entityType, target.entityId],
      )
      values.tagIds = tags.map((tag) => tag.tag_id)
      continue
    }
    const column =
      target.entityType === 'EVENT' && field === 'status' ? 'event_status' : snake(field)
    const value = row[column]
    values[field] = value instanceof Date ? value.toISOString() : (value ?? null)
  }
  return values
}

/** Gleich im Sinne des Protokolls: nach derselben Normalisierung. */
export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

function snake(field: string): string {
  return field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
}
