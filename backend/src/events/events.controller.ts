import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common'
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger'
import {
  createEventSchema,
  eventFilterSchema,
  eventPageSchema,
  eventSchema,
  eventStatusSchema,
  seriesEditScopeSchema,
  updateEventSchema,
  type EventDto,
  type EventPageDto,
  type SeriesEditScope,
} from '@planner/shared'
import { z } from 'zod'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiNoContent, ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { EventsService } from './events.service'
import { ParseEventIdPipe } from './parse-event-id.pipe'

class CreateEventDto extends createZodDto(createEventSchema) {}
class UpdateEventDto extends createZodDto(updateEventSchema) {}
class SetEventStatusDto extends createZodDto(z.object({ status: eventStatusSchema })) {}

/**
 * Der Wirkungsbereich einer Serienänderung.
 *
 * Vorgabe ist `this` — die vorsichtigste Auslegung. Wer nichts angibt, ändert
 * einen einzelnen Termin und nicht versehentlich eine ganze Reihe.
 */
const SCOPE_DOC = 'Bei Serien: this | this_and_future | all (Vorgabe: this)'

function parseScope(raw?: string): SeriesEditScope {
  const parsed = seriesEditScopeSchema.safeParse(raw)
  return parsed.success ? parsed.data : 'this'
}

@ApiTags('Termine')
@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  @ApiOperation({ summary: 'Termine filtern und auflisten' })
  @ApiQuery({ name: 'filter', required: false, description: 'JSON-kodierter Filter' })
  @ApiZodResponse(eventPageSchema)
  async list(@Auth() ctx: AuthContext, @Query('filter') filter?: string): Promise<EventPageDto> {
    return this.events.list(ctx, parseFilter(filter))
  }

  @Get(':id')
  @ApiOperation({ summary: 'Termin abrufen' })
  @ApiZodResponse(eventSchema)
  async get(
    @Auth() ctx: AuthContext,
    @Param('id', ParseEventIdPipe) id: string,
  ): Promise<EventDto> {
    return this.events.get(ctx, id)
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Termin anlegen' })
  @ApiZodBody(CreateEventDto)
  @ApiZodResponse(eventSchema, { status: 201 })
  async create(@Auth() ctx: AuthContext, @Body() body: CreateEventDto): Promise<EventDto> {
    return this.events.create(ctx, body)
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Termin aendern' })
  @ApiQuery({ name: 'scope', required: false, description: SCOPE_DOC })
  @ApiZodBody(UpdateEventDto)
  @ApiZodResponse(eventSchema)
  async update(
    @Auth() ctx: AuthContext,
    @Param('id', ParseEventIdPipe) id: string,
    @Body() body: UpdateEventDto,
    @Query('scope') scope?: string,
  ): Promise<EventDto> {
    return this.events.update(ctx, id, body, parseScope(scope))
  }

  /** Kurzweg fuer den Abschnitt "Nachtragen" der Heute-Ansicht. */
  @Post(':id/status')
  @ApiOperation({ summary: 'Termin-Ausgang nachtragen' })
  @ApiQuery({ name: 'scope', required: false, description: SCOPE_DOC })
  @ApiZodBody(SetEventStatusDto)
  @ApiZodResponse(eventSchema)
  async setStatus(
    @Auth() ctx: AuthContext,
    @Param('id', ParseEventIdPipe) id: string,
    @Body() body: SetEventStatusDto,
    @Query('scope') scope?: string,
  ): Promise<EventDto> {
    return this.events.setStatus(ctx, id, body.status, parseScope(scope))
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Termin in den Papierkorb legen' })
  @ApiQuery({ name: 'scope', required: false, description: SCOPE_DOC })
  @ApiNoContent('Termin in den Papierkorb gelegt')
  async remove(
    @Auth() ctx: AuthContext,
    @Param('id', ParseEventIdPipe) id: string,
    @Query('scope') scope?: string,
  ): Promise<void> {
    await this.events.remove(ctx, id, parseScope(scope))
  }
}

function parseFilter(raw?: string) {
  if (!raw) return {}
  try {
    return eventFilterSchema.parse(JSON.parse(raw))
  } catch {
    return {}
  }
}
