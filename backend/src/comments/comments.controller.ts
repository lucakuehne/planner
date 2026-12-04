import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common'
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger'
import type { TaggableEntityType } from '@planner/shared'
import { z } from 'zod'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiNoContent, ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { CommentsService, type ActivityEntryDto, type CommentDto } from './comments.service'

const commentBodySchema = z.object({
  bodyMd: z.string().trim().min(1, 'Ein Kommentar darf nicht leer sein.').max(20000),
})
class CommentBodyDto extends createZodDto(commentBodySchema) {}

const commentSchema = z.object({
  id: z.string(),
  bodyMd: z.string(),
  authorUserId: z.string().nullable(),
  authorDisplayName: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  canEdit: z.boolean(),
})

const activitySchema = z.object({
  id: z.string(),
  action: z.string(),
  changes: z.array(z.object({ field: z.string(), from: z.unknown(), to: z.unknown() })),
  actorDisplayName: z.string().nullable(),
  automationRunId: z.string().nullable(),
  automationRuleName: z.string().nullable(),
  createdAt: z.string(),
})

const ENTITY_PATHS = ['tasks', 'events'] as const

@ApiTags('Kommentare')
@Controller()
export class CommentsController {
  constructor(private readonly comments: CommentsService) {}

  @Get(':entityType/:entityId/comments')
  @ApiParam({ name: 'entityType', enum: ENTITY_PATHS })
  @ApiOperation({ summary: 'Kommentare eines Objekts' })
  @ApiZodResponse(commentSchema, { isArray: true })
  async list(
    @Auth() ctx: AuthContext,
    @Param('entityType') entityType: string,
    @Param('entityId', ParseUUIDPipe) entityId: string,
  ): Promise<CommentDto[]> {
    return this.comments.list(ctx, toEntityType(entityType), entityId)
  }

  @Post(':entityType/:entityId/comments')
  @HttpCode(201)
  @ApiParam({ name: 'entityType', enum: ENTITY_PATHS })
  @ApiOperation({ summary: 'Kommentar schreiben' })
  @ApiZodBody(CommentBodyDto)
  @ApiZodResponse(commentSchema, { status: 201 })
  async create(
    @Auth() ctx: AuthContext,
    @Param('entityType') entityType: string,
    @Param('entityId', ParseUUIDPipe) entityId: string,
    @Body() body: CommentBodyDto,
  ): Promise<CommentDto> {
    return this.comments.create(ctx, toEntityType(entityType), entityId, body.bodyMd)
  }

  /** Der Verlauf: Feldänderungen und später auch Regelausführungen. */
  @Get(':entityType/:entityId/activity')
  @ApiParam({ name: 'entityType', enum: ENTITY_PATHS })
  @ApiOperation({ summary: 'Verlauf eines Objekts' })
  @ApiZodResponse(activitySchema, { isArray: true })
  async activity(
    @Auth() ctx: AuthContext,
    @Param('entityType') entityType: string,
    @Param('entityId', ParseUUIDPipe) entityId: string,
  ): Promise<ActivityEntryDto[]> {
    return this.comments.activityFor(ctx, toEntityType(entityType), entityId)
  }

  @Patch('comments/:id')
  @ApiOperation({ summary: 'Eigenen Kommentar ändern' })
  @ApiZodBody(CommentBodyDto)
  @ApiZodResponse(commentSchema)
  async update(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CommentBodyDto,
  ): Promise<CommentDto> {
    return this.comments.update(ctx, id, body.bodyMd)
  }

  @Delete('comments/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Eigenen Kommentar löschen' })
  @ApiNoContent('Kommentar gelöscht')
  async remove(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.comments.remove(ctx, id)
  }
}

/** Die Pfadform ist klein und im Plural, intern gilt der Enum-Wert. */
function toEntityType(value: string): TaggableEntityType {
  return value.toLowerCase().startsWith('event') ? 'EVENT' : 'TASK'
}
