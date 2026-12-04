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
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import {
  createTimeBlockSchema,
  timeBlockSchema,
  updateTimeBlockSchema,
  type TimeBlockDto,
} from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiNoContent, ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { TimeBlocksService } from './time-blocks.service'

class CreateTimeBlockDto extends createZodDto(createTimeBlockSchema) {}
class UpdateTimeBlockDto extends createZodDto(updateTimeBlockSchema) {}

@ApiTags('Zeitbloecke')
@Controller('time-blocks')
export class TimeBlocksController {
  constructor(private readonly blocks: TimeBlocksService) {}

  @Get(':id')
  @ApiOperation({ summary: 'Zeitblock lesen' })
  @ApiZodResponse(timeBlockSchema)
  async get(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<TimeBlockDto> {
    return this.blocks.get(ctx, id)
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Zeitblock anlegen' })
  @ApiZodBody(CreateTimeBlockDto)
  @ApiZodResponse(timeBlockSchema, { status: 201 })
  async create(@Auth() ctx: AuthContext, @Body() body: CreateTimeBlockDto): Promise<TimeBlockDto> {
    return this.blocks.create(ctx, body)
  }

  /** Verschieben und Groessenaenderung sind dieselbe Operation. */
  @Patch(':id')
  @ApiOperation({ summary: 'Zeitblock verschieben oder in der Groesse aendern' })
  @ApiZodBody(UpdateTimeBlockDto)
  @ApiZodResponse(timeBlockSchema)
  async update(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateTimeBlockDto,
  ): Promise<TimeBlockDto> {
    return this.blocks.update(ctx, id, body)
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Zeitblock entfernen' })
  @ApiNoContent()
  async remove(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.blocks.remove(ctx, id)
  }
}
