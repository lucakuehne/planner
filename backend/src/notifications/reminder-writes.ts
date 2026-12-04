import type { EntityManager } from 'typeorm'

/**
 * Die Vorlaufzeiten eines Termins oder einer Serie ersetzen — in der
 * Transaktion des Aufrufers.
 *
 * Eine einfache Funktion statt eines Dienstes: sie wird aus dem Termin- und
 * dem Serienpfad gerufen, und ein Dienst dafür hiesse, dass sich die Module
 * gegenseitig importieren.
 */
export async function replaceReminders(
  manager: Pick<EntityManager, 'query'>,
  target: { eventId: string } | { seriesId: string },
  workspaceId: string,
  offsets: readonly number[],
): Promise<void> {
  const column = 'eventId' in target ? 'event_id' : 'series_id'
  const id = 'eventId' in target ? target.eventId : target.seriesId
  await manager.query(`DELETE FROM reminders WHERE ${column} = $1`, [id])
  const unique = [...new Set(offsets)].sort((a, b) => a - b)
  if (unique.length === 0) return
  await manager.query(
    `INSERT INTO reminders (workspace_id, ${column}, offset_minutes)
     SELECT $1, $2, unnest($3::int[])`,
    [workspaceId, id, unique],
  )
}

/**
 * Die Erinnerungen einer Serie auf eine neue Zeile oder Serie übertragen.
 *
 * Eine Ausweichzeile erinnert beim Entstehen wie ihre Serie — und ist ab da
 * eigenständig, wie bei jedem anderen Feld. Ebenso die neue Serie nach
 * „dieser und alle folgenden".
 */
export async function copySeriesReminders(
  manager: Pick<EntityManager, 'query'>,
  fromSeriesId: string,
  to: { eventId: string } | { seriesId: string },
): Promise<void> {
  const column = 'eventId' in to ? 'event_id' : 'series_id'
  const id = 'eventId' in to ? to.eventId : to.seriesId
  await manager.query(
    `INSERT INTO reminders (workspace_id, ${column}, offset_minutes)
     SELECT workspace_id, $2, offset_minutes FROM reminders WHERE series_id = $1
     ON CONFLICT DO NOTHING`,
    [fromSeriesId, id],
  )
}
