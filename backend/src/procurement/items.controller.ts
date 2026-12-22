import {
  BadRequestException,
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
  acquireItemSchema,
  createProcurementItemSchema,
  orderItemsResultSchema,
  orderItemsSchema,
  itemSuggestionSchema,
  procurementItemFilterSchema,
  procurementItemListSchema,
  procurementItemSchema,
  procurementItemWriteResultSchema,
  updateProcurementItemSchema,
  type ItemSuggestionDto,
  type OrderItemsResultDto,
  type ProcurementItemDto,
  type ProcurementItemFilter,
  type ProcurementItemListDto,
  type ProcurementItemWriteResultDto,
} from '@planner/shared'
import { z } from 'zod'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiNoContent, ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { ItemsService } from './items.service'

class CreateProcurementItemDto extends createZodDto(createProcurementItemSchema) {}
class UpdateProcurementItemDto extends createZodDto(updateProcurementItemSchema) {}
class AcquireItemDto extends createZodDto(acquireItemSchema) {}
class OrderItemsDto extends createZodDto(orderItemsSchema) {}

const suggestQuerySchema = z.string().trim().min(1).max(100)

@ApiTags('Besorgen')
@Controller('procurement/items')
export class ItemsController {
  constructor(private readonly items: ItemsService) {}

  /**
   * Die Einkaufsliste: alle offenen Artikel plus die neuesten besorgten.
   * Filter als JSON im Query-Parameter `filter`, wie bei Aufgaben.
   */
  @Get()
  @ApiOperation({ summary: 'Einkaufsliste lesen' })
  @ApiQuery({ name: 'filter', required: false, description: 'JSON-kodierter Filter' })
  @ApiZodResponse(procurementItemListSchema)
  async list(
    @Auth() ctx: AuthContext,
    @Query('filter') filter?: string,
  ): Promise<ProcurementItemListDto> {
    return this.items.list(ctx, parseFilter(filter))
  }

  /**
   * Autovervollständigung beim Erfassen.
   *
   * Vor `:id` deklariert: sonst nähme die Route mit dem Parameter «suggest»
   * als Id, und `ParseUUIDPipe` antwortete mit 400.
   */
  @Get('suggest')
  @ApiOperation({ summary: 'Artikel vorschlagen (höchstens 10)' })
  @ApiQuery({ name: 'q', required: true, description: 'Suchtext, 1 bis 100 Zeichen' })
  @ApiZodResponse(itemSuggestionSchema, { isArray: true })
  async suggest(@Auth() ctx: AuthContext, @Query('q') q?: string): Promise<ItemSuggestionDto[]> {
    const parsed = suggestQuerySchema.safeParse(q ?? '')
    if (!parsed.success) {
      throw new BadRequestException('Der Suchtext muss 1 bis 100 Zeichen lang sein.')
    }
    return this.items.suggest(ctx, parsed.data)
  }

  @Get(':id')
  @ApiOperation({ summary: 'Artikel lesen' })
  @ApiZodResponse(procurementItemSchema)
  async get(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ProcurementItemDto> {
    return this.items.get(ctx, id)
  }

  /**
   * Gibt es einen besorgten Artikel gleichen Namens, kommt **dieser** wieder
   * auf die Liste (`relisted: true`) — auch dann 201.
   */
  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Artikel auf die Liste setzen' })
  @ApiZodBody(CreateProcurementItemDto)
  @ApiZodResponse(procurementItemWriteResultSchema, { status: 201 })
  async create(
    @Auth() ctx: AuthContext,
    @Body() body: CreateProcurementItemDto,
  ): Promise<ProcurementItemWriteResultDto> {
    return this.items.create(ctx, body)
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Artikel ändern' })
  @ApiZodBody(UpdateProcurementItemDto)
  @ApiZodResponse(procurementItemSchema)
  async update(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateProcurementItemDto,
  ): Promise<ProcurementItemDto> {
    return this.items.update(ctx, id, body)
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Artikel in den Papierkorb legen' })
  @ApiNoContent('Artikel in den Papierkorb gelegt')
  async remove(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.items.remove(ctx, id)
  }

  /**
   * «Bestellt bei …» ohne Sendung bzw. «Wieder offen», für mehrere Artikel.
   * Idempotent: es zählt nur der Zielzustand; `changedItemIds` nennt, was
   * sich geändert hat (darauf zielt das Rückgängig).
   */
  @Post('order')
  @HttpCode(200)
  @ApiOperation({ summary: 'Artikel als bestellt markieren oder wieder offen setzen' })
  @ApiZodBody(OrderItemsDto)
  @ApiZodResponse(orderItemsResultSchema)
  async order(@Auth() ctx: AuthContext, @Body() body: OrderItemsDto): Promise<OrderItemsResultDto> {
    return this.items.order(ctx, body)
  }

  /** Abhaken bzw. zurücknehmen. Idempotent: es zählt nur der Zielzustand. */
  @Post(':id/acquire')
  @HttpCode(200)
  @ApiOperation({ summary: 'Artikel abhaken oder Haken zurücknehmen' })
  @ApiZodBody(AcquireItemDto)
  @ApiZodResponse(procurementItemSchema)
  async acquire(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AcquireItemDto,
  ): Promise<ProcurementItemDto> {
    return this.items.acquire(ctx, id, body)
  }

  /** Idempotent: ein Artikel, der schon auf der Liste steht, bleibt, wie er ist. */
  @Post(':id/relist')
  @HttpCode(200)
  @ApiOperation({ summary: 'Artikel wieder auf die Liste setzen' })
  @ApiZodResponse(procurementItemSchema)
  async relist(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ProcurementItemDto> {
    return this.items.relist(ctx, id)
  }
}

/** Verwandelt den JSON-Query-Parameter in einen geprüften Filter. */
function parseFilter(raw?: string): ProcurementItemFilter {
  if (!raw) return {}
  try {
    return procurementItemFilterSchema.parse(JSON.parse(raw))
  } catch {
    // Wie bei Aufgaben: ein kaputter Filter sprengt die Ansicht nicht, zeigt
    // aber auch nichts Gefiltertes vor.
    return {}
  }
}
