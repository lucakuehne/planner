import { NotFoundException } from '@nestjs/common'
import type { EntityManager } from 'typeorm'

/**
 * Zuständig sein kann nur, wer Mitglied des Mandanten ist.
 *
 * Ohne diese Prüfung liesse sich eine beliebige Benutzer-Id eintragen: eine
 * Person aus einem fremden Mandanten würde zugewiesen (und ihr Name käme in
 * der Antwort zurück), eine unbekannte Id endete im Fremdschlüssel als 500.
 * 404 wie bei fremden Tags und Elternaufgaben — ob es die Person anderswo
 * gibt, verrät die Antwort nicht.
 *
 * Verglichen wird als Text: die Id ist im Vertrag nur ein String, und ein
 * Cast nach `uuid` würde an einer kaputten Id selbst mit 500 scheitern.
 */
export async function assertAssignable(
  manager: EntityManager,
  workspaceId: string,
  userId: string | null | undefined,
): Promise<void> {
  if (!userId) return
  const rows = await manager.query<unknown[]>(
    `SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id::text = $2`,
    [workspaceId, userId],
  )
  if (rows.length === 0) {
    throw new NotFoundException('Diese Person gibt es in diesem Mandanten nicht.')
  }
}
