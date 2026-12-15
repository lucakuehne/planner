import { Controller, Get, Query } from '@nestjs/common'
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger'
import {
  completenessQueueSchema,
  completenessSummarySchema,
  type CompletenessQueueDto,
  type CompletenessSummaryDto,
} from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiZodResponse } from '../common/api-zod'
import { CompletenessService } from './completeness.service'

/**
 * Vervollständigen (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 6.5): nur
 * Lesen. Antworten gehen über die PATCH-Endpunkte von Aufgabe, Termin
 * (Wirkungsbereich «alle») und Artikel.
 */
@ApiTags('Vervollständigen')
@Controller('completeness')
export class CompletenessController {
  constructor(private readonly completeness: CompletenessService) {}

  @Get('summary')
  @ApiOperation({ summary: 'Wie viele Einträge unvollständig sind (Einträge, nicht Angaben)' })
  @ApiZodResponse(completenessSummarySchema)
  async summary(@Auth() ctx: AuthContext): Promise<CompletenessSummaryDto> {
    return this.completeness.summary(ctx)
  }

  @Get('queue')
  @ApiOperation({ summary: 'Die unvollständigen Einträge in der Reihenfolge des Durchgangs' })
  @ApiQuery({ name: 'limit', required: false, description: 'Vorgabe 200, höchstens 500' })
  @ApiZodResponse(completenessQueueSchema)
  async queue(
    @Auth() ctx: AuthContext,
    @Query('limit') limit?: string,
  ): Promise<CompletenessQueueDto> {
    const parsed = Number(limit)
    return this.completeness.queue(ctx, Number.isFinite(parsed) && parsed > 0 ? parsed : 200)
  }
}
