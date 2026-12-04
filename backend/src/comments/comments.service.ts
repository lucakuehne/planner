import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import type { TaggableEntityType } from '@planner/shared'
import { DataSource, IsNull, type EntityManager } from 'typeorm'
import { ActivityService } from '../activity/activity.service'
import { ChangeFeedService, type WriteContext } from '../activity/change-feed.service'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { Comment } from './comment.entity'

export interface CommentDto {
  id: string
  bodyMd: string
  authorUserId: string | null
  authorDisplayName: string | null
  createdAt: string
  updatedAt: string
  /** Darf der Aufrufer diesen Kommentar ändern oder löschen? */
  canEdit: boolean
}

/** Ein Eintrag im Verlauf, wie die Oberfläche ihn zeigt. */
export interface ActivityEntryDto {
  id: string
  action: string
  changes: Array<{ field: string; from: unknown; to: unknown }>
  actorDisplayName: string | null
  /** Stammt die Änderung von einer Regel: ihr Lauf und ihr Name. */
  automationRunId: string | null
  automationRuleName: string | null
  createdAt: string
}

@Injectable()
export class CommentsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly activity: ActivityService,
    private readonly changeFeed: ChangeFeedService,
  ) {}

  async list(
    ctx: AuthContext,
    entityType: TaggableEntityType,
    entityId: string,
  ): Promise<CommentDto[]> {
    const scope = await this.scopes.forUser(ctx)
    await this.assertReadable(scope, entityType, entityId)

    const comments = await this.dataSource.getRepository(Comment).find({
      where: { entityType, entityId, deletedAt: IsNull() },
      relations: { author: true },
      order: { createdAt: 'ASC' },
    })

    return comments.map((comment) => ({
      id: comment.id,
      bodyMd: comment.bodyMd,
      authorUserId: comment.authorUserId,
      authorDisplayName: comment.author?.displayName ?? null,
      createdAt: comment.createdAt.toISOString(),
      updatedAt: comment.updatedAt.toISOString(),
      // Auch unter mehreren Mitgliedern bearbeitet jeder nur die eigenen
      // Kommentare - fremde Beiträge umzuschreiben wäre ein Vertrauensbruch.
      canEdit: comment.authorUserId === scope.userId,
    }))
  }

  async create(
    ctx: AuthContext,
    entityType: TaggableEntityType,
    entityId: string,
    bodyMd: string,
  ): Promise<CommentDto> {
    const scope = await this.scopes.forUser(ctx)
    const workspaceId = await this.assertWritable(scope, entityType, entityId)

    // Kommentar und Verlaufseintrag in einer Transaktion: ein Eintrag
    // „kommentiert" ohne Kommentar wäre eine falsche Spur.
    const comment = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Comment)
      const saved = await repo.save(
        repo.create({ workspaceId, entityType, entityId, authorUserId: scope.userId, bodyMd }),
      )
      await this.activity.record(ctx, { entityType, entityId, action: 'commented' }, manager)
      return saved
    })
    const all = await this.list(ctx, entityType, entityId)
    return all.find((entry) => entry.id === comment.id)!
  }

  /**
   * Kommentieren in einer bestehenden Transaktion — der Weg der Regel-Aktion
   * „Kommentar schreiben". Verfasst im Namen des Regelinhabers, und der
   * Verlaufseintrag trägt den Lauf, damit er nicht wie eine Handänderung
   * aussieht.
   */
  async createWithin(
    ctx: AuthContext,
    wc: WriteContext,
    entityType: TaggableEntityType,
    entityId: string,
    bodyMd: string,
  ): Promise<Comment> {
    const scope = await this.scopes.forUser(ctx, wc.manager)
    const owner = await this.ownerOf(entityType, entityId, wc.manager)
    scope.assertCanWrite(owner.workspaceId)

    const repo = wc.manager.getRepository(Comment)
    const saved = await repo.save(
      repo.create({
        workspaceId: owner.workspaceId,
        entityType,
        entityId,
        authorUserId: scope.userId,
        bodyMd,
      }),
    )
    await this.changeFeed.record(ctx, wc, {
      entityType,
      entityId,
      action: 'commented',
      workspaceId: owner.workspaceId,
    })
    return saved
  }

  async update(ctx: AuthContext, commentId: string, bodyMd: string): Promise<CommentDto> {
    const scope = await this.scopes.forUser(ctx)
    const comment = await this.loadOwn(scope, commentId)
    await this.dataSource.getRepository(Comment).update({ id: commentId }, { bodyMd })

    const all = await this.list(ctx, comment.entityType, comment.entityId)
    return all.find((entry) => entry.id === commentId)!
  }

  async remove(ctx: AuthContext, commentId: string): Promise<void> {
    const scope = await this.scopes.forUser(ctx)
    await this.loadOwn(scope, commentId)
    await this.dataSource.getRepository(Comment).softDelete({ id: commentId })
  }

  /** Der Verlauf eines Objekts — Feldänderungen und ausgelöste Aktionen. */
  async activityFor(
    ctx: AuthContext,
    entityType: TaggableEntityType,
    entityId: string,
  ): Promise<ActivityEntryDto[]> {
    const scope = await this.scopes.forUser(ctx)
    await this.assertReadable(scope, entityType, entityId)
    return this.activity.forEntity(ctx, entityType, entityId)
  }

  // ── Intern ─────────────────────────────────────────────────────────────────

  private async loadOwn(scope: Scope, commentId: string): Promise<Comment> {
    const comment = await this.dataSource
      .getRepository(Comment)
      .findOne({ where: { id: commentId, deletedAt: IsNull() } })
    if (!comment) throw new NotFoundException('Diesen Kommentar gibt es nicht.')
    scope.assertCanWrite(comment.workspaceId)
    if (comment.authorUserId !== scope.userId) {
      throw new ForbiddenException('Fremde Kommentare lassen sich nicht ändern.')
    }
    return comment
  }

  /**
   * Prüft den Zugriff über den Mandanten des Objekts.
   *
   * Kommentare haben keine eigene Berechtigung: wer die Aufgabe oder den
   * Termin sehen darf, sieht auch die Kommentare dazu.
   */
  private async assertReadable(
    scope: Scope,
    entityType: TaggableEntityType,
    entityId: string,
  ): Promise<string> {
    const owner = await this.ownerOf(entityType, entityId)
    scope.assertCanRead(owner.workspaceId)
    return owner.workspaceId
  }

  private async assertWritable(
    scope: Scope,
    entityType: TaggableEntityType,
    entityId: string,
  ): Promise<string> {
    const owner = await this.ownerOf(entityType, entityId)
    scope.assertCanWrite(owner.workspaceId)
    return owner.workspaceId
  }

  private async ownerOf(
    entityType: TaggableEntityType,
    entityId: string,
    db: Pick<EntityManager, 'query'> = this.dataSource,
  ): Promise<{ workspaceId: string }> {
    const table = entityType === 'TASK' ? 'tasks' : 'events'
    const rows = await db.query<Array<{ workspace_id: string }>>(
      `SELECT workspace_id FROM ${table} WHERE id = $1 AND deleted_at IS NULL`,
      [entityId],
    )
    const row = rows[0]
    if (!row) throw new NotFoundException('Dieses Objekt gibt es nicht.')
    return { workspaceId: row.workspace_id }
  }
}
