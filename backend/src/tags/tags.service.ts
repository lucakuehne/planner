import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import type {
  CreateTagRequest,
  TagDto,
  TaggableEntityType,
  UpdateTagRequest,
} from '@planner/shared'
import { DataSource, In, type EntityManager } from 'typeorm'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { Tag, Taggable } from './tag.entity'

/** Vorschlagsfarben für neue Tags, damit nicht alles grau ist. */
const PALETTE = [
  '#EF4444',
  '#F97316',
  '#EAB308',
  '#22C55E',
  '#14B8A6',
  '#3B82F6',
  '#8B5CF6',
  '#EC4899',
]

@Injectable()
export class TagsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
  ) {}

  async list(ctx: AuthContext): Promise<TagDto[]> {
    const scope = await this.scopes.forUser(ctx)

    /*
     * Die Zählungen kommen aus einer Abfrage über `taggables`.
     * Das ist der einzige Grund für die polymorphe Tabelle: „alles mit
     * @Telefon" soll Aufgaben und Termine in einem Zug liefern. Zwei
     * getrennte Join-Tabellen bräuchten dafür jedes Mal eine UNION.
     */
    const rows = await this.dataSource.query<
      Array<{ id: string; name: string; color: string; task_count: string; event_count: string }>
    >(
      `SELECT t.id, t.name, t.color,
              count(*) FILTER (WHERE tg.entity_type = 'TASK')  AS task_count,
              count(*) FILTER (WHERE tg.entity_type = 'EVENT') AS event_count
         FROM tags t
         LEFT JOIN taggables tg ON tg.tag_id = t.id
        WHERE t.workspace_id = $1
        GROUP BY t.id, t.name, t.color
        ORDER BY lower(t.name)`,
      [scope.workspaceId],
    )

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      color: row.color,
      taskCount: Number(row.task_count),
      eventCount: Number(row.event_count),
    }))
  }

  async create(ctx: AuthContext, request: CreateTagRequest): Promise<TagDto> {
    const scope = await this.scopes.forUser(ctx)
    // Tags sind die Ordnung des Mandanten — wer nur lesen darf, ordnet nicht um.
    scope.assertCanWrite(scope.workspaceId)
    const repo = this.dataSource.getRepository(Tag)

    const existingCount = await repo.count({ where: { workspaceId: scope.workspaceId } })
    const tag = await repo
      .save(
        repo.create({
          workspaceId: scope.workspaceId,
          name: request.name,
          color: request.color ?? PALETTE[existingCount % PALETTE.length]!,
        }),
      )
      .catch((error: unknown) => {
        if ((error as { code?: string }).code === '23505') {
          throw new ConflictException(`Einen Tag namens „${request.name}“ gibt es bereits.`)
        }
        throw error
      })

    return { id: tag.id, name: tag.name, color: tag.color, taskCount: 0, eventCount: 0 }
  }

  async update(ctx: AuthContext, tagId: string, request: UpdateTagRequest): Promise<TagDto> {
    const scope = await this.scopes.forUser(ctx)
    const tag = await this.load(scope, tagId)
    scope.assertCanWrite(tag.workspaceId)

    await this.dataSource
      .getRepository(Tag)
      .update(
        { id: tagId },
        {
          ...(request.name && { name: request.name }),
          ...(request.color && { color: request.color }),
        },
      )
      .catch((error: unknown) => {
        if ((error as { code?: string }).code === '23505') {
          throw new ConflictException(`Einen Tag namens „${request.name}“ gibt es bereits.`)
        }
        throw error
      })

    const all = await this.list(ctx)
    return all.find((tag) => tag.id === tagId)!
  }

  /**
   * Löschen entfernt den Tag überall.
   *
   * Bewusst ohne Rückfrage nach der Verwendung: ein Tag trägt keine eigenen
   * Daten, das Entfernen ist die Aktion selbst. Die Zuweisungen verschwinden
   * per CASCADE.
   */
  async remove(ctx: AuthContext, tagId: string): Promise<void> {
    const scope = await this.scopes.forUser(ctx)
    const tag = await this.load(scope, tagId)
    scope.assertCanWrite(tag.workspaceId)
    await this.dataSource.getRepository(Tag).delete({ id: tagId })
  }

  // ── Zuweisung ──────────────────────────────────────────────────────────────

  /**
   * Setzt die Tags eines Objekts auf genau die übergebene Liste.
   *
   * Ersetzend statt additiv, weil die Oberfläche immer den Gesamtzustand
   * schickt. Läuft in der Transaktion des Aufrufers mit, damit ein
   * fehlgeschlagenes Speichern keine halb gesetzten Tags hinterlässt.
   */
  async setTags(
    manager: EntityManager,
    params: {
      workspaceId: string
      entityType: TaggableEntityType
      entityId: string
      tagIds: string[]
    },
  ): Promise<void> {
    const { workspaceId, entityType, entityId, tagIds } = params
    const unique = [...new Set(tagIds)]

    if (unique.length > 0) {
      const found = await manager
        .getRepository(Tag)
        .count({ where: { id: In(unique), workspaceId } })
      if (found !== unique.length) {
        throw new NotFoundException('Mindestens einer der angegebenen Tags gibt es nicht.')
      }
    }

    const repo = manager.getRepository(Taggable)
    await repo.delete({ entityType, entityId })
    if (unique.length > 0) {
      await repo.insert(
        unique.map((tagId) => repo.create({ workspaceId, tagId, entityType, entityId })),
      )
    }
  }

  /** Tag-Ids je Objekt — für die Listendarstellung ohne N+1-Abfragen. */
  async tagIdsFor(
    entityType: TaggableEntityType,
    entityIds: string[],
    manager?: EntityManager,
  ): Promise<Map<string, string[]>> {
    if (entityIds.length === 0) return new Map()

    const rows = await (manager ?? this.dataSource).query<
      Array<{ entity_id: string; tag_id: string }>
    >(
      `SELECT entity_id, tag_id FROM taggables
        WHERE entity_type = $1 AND entity_id = ANY($2::uuid[])`,
      [entityType, entityIds],
    )

    const map = new Map<string, string[]>()
    for (const row of rows) {
      const list = map.get(row.entity_id)
      if (list) list.push(row.tag_id)
      else map.set(row.entity_id, [row.tag_id])
    }
    return map
  }

  private async load(scope: Scope, tagId: string): Promise<Tag> {
    const tag = await this.dataSource
      .getRepository(Tag)
      .findOne({ where: { id: tagId, workspaceId: scope.workspaceId } })
    if (!tag) throw new NotFoundException('Diesen Tag gibt es nicht.')
    return tag
  }
}
