import type { EntityManager } from 'typeorm'

/**
 * Wer erinnert wird: die zuständige Person, solange sie Mitglied des
 * Mandanten ist — sonst alle Mitglieder des Mandanten, dem das Objekt gehört.
 */
export async function reminderRecipients(
  db: Pick<EntityManager, 'query'>,
  { workspaceId, assigneeUserId }: { workspaceId: string; assigneeUserId: string | null },
): Promise<string[]> {
  if (assigneeUserId) {
    const [row] = await db.query<Array<{ ok: boolean }>>(
      `SELECT EXISTS (SELECT 1 FROM workspace_members
                       WHERE workspace_id = $1 AND user_id = $2) AS ok`,
      [workspaceId, assigneeUserId],
    )
    if (row?.ok) return [assigneeUserId]
  }
  const rows = await db.query<Array<{ user_id: string }>>(
    `SELECT user_id FROM workspace_members WHERE workspace_id = $1`,
    [workspaceId],
  )
  return rows.map((row) => row.user_id)
}
