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
  Query,
} from '@nestjs/common'
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger'
import {
  automationRuleFilterSchema,
  automationRuleSchema,
  createAutomationRuleSchema,
  rulePreviewRequestSchema,
  rulePreviewSchema,
  updateAutomationRuleSchema,
  type AutomationRuleDto,
  type AutomationRuleFilter,
  type RulePreviewDto,
} from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiNoContent, ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { AutomationRulesService } from './automation-rules.service'

class CreateRuleDto extends createZodDto(createAutomationRuleSchema) {}
class UpdateRuleDto extends createZodDto(updateAutomationRuleSchema) {}
class RulePreviewRequestDto extends createZodDto(rulePreviewRequestSchema) {}

@ApiTags('Automatisierung')
@Controller('automation/rules')
export class AutomationRulesController {
  constructor(private readonly rules: AutomationRulesService) {}

  @Get()
  @ApiOperation({ summary: 'Regeln auflisten' })
  @ApiQuery({ name: 'scope', required: false, enum: ['GLOBAL', 'OBJECT'] })
  @ApiQuery({ name: 'entityType', required: false, enum: ['TASK', 'EVENT'] })
  @ApiQuery({ name: 'targetEntityId', required: false })
  @ApiZodResponse(automationRuleSchema, { isArray: true })
  async list(
    @Auth() ctx: AuthContext,
    @Query('scope') scope?: string,
    @Query('entityType') entityType?: string,
    @Query('targetEntityId') targetEntityId?: string,
  ): Promise<AutomationRuleDto[]> {
    return this.rules.list(ctx, parseFilter({ scope, entityType, targetEntityId }))
  }

  /**
   * Die Live-Vorschau des Regel-Builders — ohne gespeicherte Regel.
   *
   * Ohne `:id`, weil sie während des Tippens antworten muss, bevor es eine
   * Regel gibt. Vor `:id` deklariert, damit „preview" nie als Id gelesen wird.
   */
  @Post('preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'Vorschau: auf wie viele Objekte träfe die Bedingung heute zu?' })
  @ApiZodBody(RulePreviewRequestDto)
  @ApiZodResponse(rulePreviewSchema)
  async preview(
    @Auth() ctx: AuthContext,
    @Body() body: RulePreviewRequestDto,
  ): Promise<RulePreviewDto> {
    return this.rules.preview(ctx, body)
  }

  @Get(':id')
  @ApiOperation({ summary: 'Regel abrufen' })
  @ApiZodResponse(automationRuleSchema)
  async get(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AutomationRuleDto> {
    return this.rules.get(ctx, id)
  }

  @Post(':id/preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'Vorschau einer gespeicherten Regel' })
  @ApiZodResponse(rulePreviewSchema)
  async previewSaved(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RulePreviewDto> {
    return this.rules.previewSaved(ctx, id)
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Regel anlegen' })
  @ApiZodBody(CreateRuleDto)
  @ApiZodResponse(automationRuleSchema, { status: 201 })
  async create(@Auth() ctx: AuthContext, @Body() body: CreateRuleDto): Promise<AutomationRuleDto> {
    return this.rules.create(ctx, body)
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Regel ändern' })
  @ApiZodBody(UpdateRuleDto)
  @ApiZodResponse(automationRuleSchema)
  async update(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateRuleDto,
  ): Promise<AutomationRuleDto> {
    return this.rules.update(ctx, id, body)
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Regel löschen' })
  @ApiNoContent('Regel gelöscht')
  async remove(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.rules.remove(ctx, id)
  }
}

/** Ein unlesbarer Filter liefert alles — wie bei Aufgaben, Terminen und Vorlagen. */
function parseFilter(raw: Record<string, string | undefined>): AutomationRuleFilter {
  const result = automationRuleFilterSchema.safeParse(raw)
  return result.success ? result.data : {}
}
