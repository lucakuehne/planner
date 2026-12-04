import { Body, Controller, Get, Put } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { statusSetInputSchema, statusSetSchema, type StatusSetDto } from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { StatusSetsService } from './status-sets.service'

class StatusSetInputDto extends createZodDto(statusSetInputSchema) {}

/** Das eine Status-Set des Mandanten — es gilt für alle Aufgaben. */
@ApiTags('Status-Set')
@Controller('status-set')
export class StatusSetsController {
  constructor(private readonly statusSets: StatusSetsService) {}

  @Get()
  @ApiOperation({ summary: 'Status-Set des Mandanten' })
  @ApiZodResponse(statusSetSchema)
  async get(@Auth() ctx: AuthContext): Promise<StatusSetDto> {
    return this.statusSets.get(ctx)
  }

  @Put()
  @ApiOperation({
    summary: 'Status-Set ersetzen',
    description:
      'Status mit Id bleiben erhalten, ohne Id kommen neu dazu, fehlende fallen weg. ' +
      'Aufgaben in einem weggefallenen Status wandern über die Kategorie auf einen verbleibenden.',
  })
  @ApiZodBody(StatusSetInputDto)
  @ApiZodResponse(statusSetSchema)
  async replace(@Auth() ctx: AuthContext, @Body() body: StatusSetInputDto): Promise<StatusSetDto> {
    return this.statusSets.replace(ctx, body)
  }
}
