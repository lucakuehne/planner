import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common'
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger'
import {
  automationRunFilterSchema,
  automationRunPageSchema,
  automationRunSchema,
  undoResultSchema,
  undoRunRequestSchema,
  type AutomationRunDto,
  type AutomationRunFilter,
  type AutomationRunPageDto,
  type UndoResultDto,
} from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { AutomationRunsService } from './automation-runs.service'

class UndoRunDto extends createZodDto(undoRunRequestSchema) {}

@ApiTags('Automatisierung')
@Controller('automation/runs')
export class AutomationRunsController {
  constructor(private readonly runs: AutomationRunsService) {}

  @Get()
  @ApiOperation({ summary: 'Ausführungsprotokoll, neueste zuerst' })
  @ApiQuery({ name: 'ruleId', required: false })
  @ApiQuery({ name: 'cascadeId', required: false })
  @ApiQuery({ name: 'entityId', required: false })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED', 'BLOCKED'],
  })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiZodResponse(automationRunPageSchema)
  async list(
    @Auth() ctx: AuthContext,
    @Query() query: Record<string, string | undefined>,
  ): Promise<AutomationRunPageDto> {
    return this.runs.list(ctx, parseFilter(query))
  }

  @Get(':id')
  @ApiOperation({ summary: 'Einen Lauf mit seinen Änderungen abrufen' })
  @ApiZodResponse(automationRunSchema)
  async get(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AutomationRunDto> {
    return this.runs.get(ctx, id)
  }

  /**
   * Zurücknehmen. Antwortet mit 409 und den betroffenen Feldern, wenn seit
   * der Regel jemand von Hand geändert hat — `force` setzt trotzdem zurück.
   */
  @Post(':id/undo')
  @HttpCode(200)
  @ApiOperation({ summary: 'Lauf ganz oder teilweise rückgängig machen' })
  @ApiZodBody(UndoRunDto)
  @ApiZodResponse(undoResultSchema)
  async undo(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UndoRunDto,
  ): Promise<UndoResultDto> {
    return this.runs.undo(ctx, id, body)
  }
}

/** Ein unlesbarer Filter liefert alles — wie überall sonst. */
function parseFilter(raw: Record<string, string | undefined>): AutomationRunFilter {
  const result = automationRunFilterSchema.safeParse({
    ...raw,
    ...(raw.limit ? { limit: Number(raw.limit) } : {}),
  })
  return result.success ? result.data : {}
}
