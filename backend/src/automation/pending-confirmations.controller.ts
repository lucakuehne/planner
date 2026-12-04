import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import {
  pendingConfirmationSchema,
  pendingCountSchema,
  type PendingConfirmationDto,
  type PendingCountDto,
} from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiZodResponse } from '../common/api-zod'
import { PendingConfirmationsService } from './pending-confirmations.service'

@ApiTags('Automatisierung')
@Controller('automation/pending')
export class PendingConfirmationsController {
  constructor(private readonly pending: PendingConfirmationsService) {}

  @Get()
  @ApiOperation({ summary: 'Offene Termin-Vorschläge der angemeldeten Person' })
  @ApiZodResponse(pendingConfirmationSchema, { isArray: true })
  async list(@Auth() ctx: AuthContext): Promise<PendingConfirmationDto[]> {
    return this.pending.list(ctx)
  }

  /** Vor `:id` deklariert, damit „count" nie als Id gelesen wird. */
  @Get('count')
  @ApiOperation({ summary: 'Anzahl offener Termin-Vorschläge — für das Abzeichen' })
  @ApiZodResponse(pendingCountSchema)
  async count(@Auth() ctx: AuthContext): Promise<PendingCountDto> {
    return this.pending.count(ctx)
  }

  @Get(':id')
  @ApiOperation({ summary: 'Termin-Vorschlag abrufen' })
  @ApiZodResponse(pendingConfirmationSchema)
  async get(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PendingConfirmationDto> {
    return this.pending.get(ctx, id)
  }

  @Post(':id/release')
  @HttpCode(200)
  @ApiOperation({ summary: 'Dialog ohne Speichern geschlossen — der Vorschlag wartet wieder' })
  @ApiZodResponse(pendingConfirmationSchema)
  async release(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PendingConfirmationDto> {
    return this.pending.release(ctx, id)
  }

  @Post(':id/dismiss')
  @HttpCode(200)
  @ApiOperation({ summary: 'Vorschlag verwerfen' })
  @ApiZodResponse(pendingConfirmationSchema)
  async dismiss(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PendingConfirmationDto> {
    return this.pending.dismiss(ctx, id)
  }
}
