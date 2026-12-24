import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common'
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger'
import {
  dictationSampleDetailSchema,
  dictationSampleExportSchema,
  dictationSampleListSchema,
  dictationSampleRequestSchema,
  dictationSampleStoredSchema,
  dictationSampleUpdateSchema,
  dictationSamplesDeletedSchema,
  type DictationSampleDetail,
  type DictationSampleExport,
  type DictationSampleList,
  type DictationSampleStored,
  type DictationSamplesDeleted,
} from '@planner/shared'
import { Auth, type AuthContext } from '../../auth/auth-context'
import { ApiNoContent, ApiZodBody, ApiZodResponse } from '../../common/api-zod'
import { createZodDto } from '../../common/zod-dto'
import { DictationSamplesService } from './dictation-samples.service'

class DictationSampleDto extends createZodDto(dictationSampleRequestSchema) {}
class DictationSampleUpdateDto extends createZodDto(dictationSampleUpdateSchema) {}

/**
 * Aufbewahrte Diktate (`docs/entwurf-mehrteilige-aufgaben.md`, 9): getrennt
 * vom Übernehmen, damit ein Fehler hier dort nie stört. Jede Person sieht und
 * löscht nur ihre eigenen. Geht auch ohne Schlüssel für die KI.
 */
@ApiTags('Diktat')
@Controller('capture/dictation/samples')
export class DictationSamplesController {
  constructor(private readonly samples: DictationSamplesService) {}

  /** `stored: false` bei ausgeschaltetem Schalter (ausser mit `flagged`) oder unbekanntem Lauf. */
  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Ein abgeschlossenes Diktat zum Verbessern aufbewahren' })
  @ApiZodBody(DictationSampleDto)
  @ApiZodResponse(dictationSampleStoredSchema)
  async store(
    @Auth() ctx: AuthContext,
    @Body() body: DictationSampleDto,
  ): Promise<DictationSampleStored> {
    return this.samples.store(ctx, body)
  }

  @Get()
  @ApiOperation({ summary: 'Eigene aufbewahrte Diktate, neueste zuerst' })
  @ApiQuery({ name: 'offset', required: false, type: Number })
  @ApiZodResponse(dictationSampleListSchema)
  async list(
    @Auth() ctx: AuthContext,
    @Query('offset', new ParseIntPipe({ optional: true })) offset?: number,
  ): Promise<DictationSampleList> {
    return this.samples.list(ctx, Math.max(0, offset ?? 0))
  }

  @Get('export')
  @ApiOperation({ summary: 'Eigene Messfälle im Format der Messreihe' })
  @ApiZodResponse(dictationSampleExportSchema)
  async export(@Auth() ctx: AuthContext): Promise<DictationSampleExport> {
    return this.samples.export(ctx)
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ein eigenes aufbewahrtes Diktat mit allen Karten' })
  @ApiZodResponse(dictationSampleDetailSchema)
  async detail(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DictationSampleDetail> {
    return this.samples.detail(ctx, id)
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Behalten bzw. als Messfall markieren' })
  @ApiZodBody(DictationSampleUpdateDto)
  @ApiZodResponse(dictationSampleDetailSchema)
  async update(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DictationSampleUpdateDto,
  ): Promise<DictationSampleDetail> {
    return this.samples.update(ctx, id, body)
  }

  @Delete()
  @ApiOperation({ summary: 'Alle eigenen aufbewahrten Diktate endgültig löschen' })
  @ApiZodResponse(dictationSamplesDeletedSchema)
  async removeAll(@Auth() ctx: AuthContext): Promise<DictationSamplesDeleted> {
    return { deleted: await this.samples.removeAll(ctx) }
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Ein eigenes aufbewahrtes Diktat endgültig löschen' })
  @ApiNoContent('Gelöscht')
  async remove(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.samples.remove(ctx, id)
  }
}
