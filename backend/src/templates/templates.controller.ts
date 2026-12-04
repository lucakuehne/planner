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
  createTemplateSchema,
  templateFilterSchema,
  templateFromEntitySchema,
  templateSchema,
  updateTemplateSchema,
  type CreateTemplateRequest,
  type TemplateDto,
  type TemplateFilter,
} from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiNoContent, ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto, ZodSchemaPipe } from '../common/zod-dto'
import { TemplatesService } from './templates.service'

/** Eine Vereinigung nach Objektart — deshalb keine Klasse, sondern Schema-Pipe am Parameter. */
const CreateTemplateBody = createZodDto(createTemplateSchema)
class UpdateTemplateDto extends createZodDto(updateTemplateSchema) {}
class TemplateFromEntityDto extends createZodDto(templateFromEntitySchema) {}

@ApiTags('Vorlagen')
@Controller('templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  @ApiOperation({ summary: 'Vorlagen auflisten' })
  @ApiQuery({ name: 'entityType', required: false, enum: ['TASK', 'EVENT'] })
  @ApiZodResponse(templateSchema, { isArray: true })
  async list(
    @Auth() ctx: AuthContext,
    @Query('entityType') entityType?: string,
  ): Promise<TemplateDto[]> {
    return this.templates.list(ctx, parseFilter({ entityType }))
  }

  @Get(':id')
  @ApiOperation({ summary: 'Vorlage abrufen' })
  @ApiZodResponse(templateSchema)
  async get(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<TemplateDto> {
    return this.templates.get(ctx, id)
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Vorlage anlegen' })
  @ApiZodBody(CreateTemplateBody)
  @ApiZodResponse(templateSchema, { status: 201 })
  async create(
    @Auth() ctx: AuthContext,
    @Body(new ZodSchemaPipe(createTemplateSchema)) body: CreateTemplateRequest,
  ): Promise<TemplateDto> {
    return this.templates.create(ctx, body)
  }

  @Post('from-entity')
  @HttpCode(201)
  @ApiOperation({ summary: 'Vorlage aus einer Aufgabe oder einem Termin machen' })
  @ApiZodBody(TemplateFromEntityDto)
  @ApiZodResponse(templateSchema, { status: 201 })
  async fromEntity(
    @Auth() ctx: AuthContext,
    @Body() body: TemplateFromEntityDto,
  ): Promise<TemplateDto> {
    return this.templates.fromEntity(ctx, body)
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Vorlage ändern' })
  @ApiZodBody(UpdateTemplateDto)
  @ApiZodResponse(templateSchema)
  async update(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateTemplateDto,
  ): Promise<TemplateDto> {
    return this.templates.update(ctx, id, body)
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Vorlage löschen' })
  @ApiNoContent('Vorlage gelöscht')
  async remove(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.templates.remove(ctx, id)
  }
}

/** Ein unlesbarer Filter liefert alles — wie bei Aufgaben und Terminen, nie einen Fehler. */
function parseFilter(raw: Record<string, string | undefined>): TemplateFilter {
  const result = templateFilterSchema.safeParse(raw)
  return result.success ? result.data : {}
}
