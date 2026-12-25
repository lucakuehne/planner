import { Injectable } from '@nestjs/common'
import { type TemplateCandidate } from '@planner/shared'
import { DataSource } from 'typeorm'
import { type Scope } from '../common/access-scope.service'

/**
 * Aufgaben-Vorlagen mit Schritten für den Vorschlag auf der Karte
 * (`docs/entwurf-mehrteilige-aufgaben.md`, 8.3). Verglichen wird im Code
 * (`matchTemplate`), nie in SQL nach Namen. **Nichts davon geht an die KI.**
 */
@Injectable()
export class DictationTemplatesService {
  constructor(private readonly dataSource: DataSource) {}

  async candidates(scope: Scope): Promise<TemplateCandidate[]> {
    const rows = await this.dataSource.query<
      Array<{ id: string; name: string; updated_at: Date | string; step_count: number }>
    >(
      `SELECT t.id, t.name, t.updated_at, count(i.id)::int AS step_count
         FROM templates t
         JOIN template_items i ON i.template_id = t.id AND i.parent_item_id IS NOT NULL
        WHERE t.workspace_id = $1 AND t.entity_type = 'TASK' AND t.deleted_at IS NULL
        GROUP BY t.id`,
      [scope.workspaceId],
    )
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      stepCount: row.step_count,
      updatedAt: new Date(row.updated_at).toISOString(),
    }))
  }
}
