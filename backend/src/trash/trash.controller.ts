import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common'
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger'
import {
  TRASH_PATHS,
  trashEntityTypeOfPath,
  trashEntrySchema,
  type TrashEntityType,
  type TrashEntryDto,
} from '@planner/shared'
import { z } from 'zod'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiNoContent, ApiZodResponse } from '../common/api-zod'
import { TrashService } from './trash.service'

/** Die Pfadteile aus `shared` — so kennt der erzeugte Client genau diese Werte. */
const TRASH_PATH_VALUES = Object.values(TRASH_PATHS)

@ApiTags('Papierkorb')
@Controller('trash')
export class TrashController {
  constructor(private readonly trash: TrashService) {}

  @Get()
  @ApiOperation({ summary: 'Papierkorb auflisten' })
  @ApiZodResponse(trashEntrySchema, { isArray: true })
  async list(@Auth() ctx: AuthContext): Promise<TrashEntryDto[]> {
    return this.trash.list(ctx)
  }

  @Post(':entityType/:entityId/restore')
  @ApiParam({ name: 'entityType', enum: TRASH_PATH_VALUES })
  @ApiOperation({ summary: 'Eintrag wiederherstellen' })
  @ApiZodResponse(z.object({ restored: z.boolean() }))
  async restore(
    @Auth() ctx: AuthContext,
    @Param('entityType') entityType: string,
    @Param('entityId', ParseUUIDPipe) entityId: string,
  ): Promise<{ restored: boolean }> {
    await this.trash.restore(ctx, toEntityType(entityType), entityId)
    return { restored: true }
  }

  @Delete(':entityType/:entityId')
  @HttpCode(204)
  @ApiParam({ name: 'entityType', enum: TRASH_PATH_VALUES })
  @ApiOperation({ summary: 'Eintrag endgültig entfernen' })
  @ApiNoContent('Eintrag endgültig entfernt')
  async purge(
    @Auth() ctx: AuthContext,
    @Param('entityType') entityType: string,
    @Param('entityId', ParseUUIDPipe) entityId: string,
  ): Promise<void> {
    await this.trash.purge(ctx, toEntityType(entityType), entityId)
  }

  @Post('empty')
  @ApiOperation({ summary: 'Papierkorb leeren' })
  @ApiZodResponse(z.object({ removed: z.number() }))
  async empty(@Auth() ctx: AuthContext): Promise<{ removed: number }> {
    return this.trash.empty(ctx)
  }
}

/**
 * Pfad oder Typname, Gross/Klein egal. Alles andere ist ein Fehler der
 * Anfrage — früher wurde jeder unbekannte Pfad still zur Aufgabe.
 */
function toEntityType(value: string): TrashEntityType {
  const type = trashEntityTypeOfPath(value)
  if (!type) {
    throw new BadRequestException(
      `Unbekannter Papierkorb-Typ «${value}». Erlaubt: ${TRASH_PATH_VALUES.join(', ')}.`,
    )
  }
  return type
}
