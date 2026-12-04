import { Injectable } from '@nestjs/common'
import type { UpdateWorkspaceRequest, WorkspaceDto, WorkspaceRole } from '@planner/shared'
import { DataSource } from 'typeorm'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService } from '../common/access-scope.service'

interface WorkspaceRow {
  id: string
  name: string
  timezone: string
  role: WorkspaceRole
}

/**
 * Die Mandanten einer Person.
 *
 * Heute hat jede Person genau einen. Die Liste liefert trotzdem alle, in
 * denen sie Mitglied ist, und markiert den der Sitzung — ein Umschalter
 * braucht später nur noch eine Oberfläche und einen Endpunkt, der die
 * Sitzung auf einen anderen Mandanten setzt.
 */
@Injectable()
export class WorkspacesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
  ) {}

  async list(ctx: AuthContext): Promise<WorkspaceDto[]> {
    const rows = await this.dataSource.query<WorkspaceRow[]>(
      `SELECT w.id, w.name, w.timezone, wm.role
         FROM workspace_members wm
         JOIN workspaces w ON w.id = wm.workspace_id
        WHERE wm.user_id = $1
        ORDER BY wm.created_at, w.id`,
      [ctx.userId],
    )
    return rows.map((row) => toDto(row, ctx.workspaceId))
  }

  async current(ctx: AuthContext): Promise<WorkspaceDto> {
    const scope = await this.scopes.forUser(ctx)
    const [row] = await this.dataSource.query<WorkspaceRow[]>(
      `SELECT id, name, timezone, $2::text AS role FROM workspaces WHERE id = $1`,
      [scope.workspaceId, scope.role],
    )
    return toDto(row!, ctx.workspaceId)
  }

  /** Umbenennen — nur wer schreiben darf. */
  async update(ctx: AuthContext, request: UpdateWorkspaceRequest): Promise<WorkspaceDto> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)
    await this.dataSource.query(
      `UPDATE workspaces SET name = $2, updated_at = now() WHERE id = $1`,
      [scope.workspaceId, request.name],
    )
    return this.current(ctx)
  }
}

function toDto(row: WorkspaceRow, currentId: string): WorkspaceDto {
  return {
    id: row.id,
    name: row.name,
    timezone: row.timezone,
    role: row.role,
    isCurrent: row.id === currentId,
  }
}
