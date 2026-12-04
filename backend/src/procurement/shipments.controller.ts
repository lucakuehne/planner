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
  createReturnSchema,
  createShipmentSchema,
  deliveryWindowSchema,
  markShipmentReadySchema,
  mergeShipmentSchema,
  planErrandSchema,
  setShipmentDoneSchema,
  shipmentActionResultSchema,
  shipmentFilterSchema,
  shipmentPageSchema,
  shipmentSchema,
  splitShipmentSchema,
  updateShipmentSchema,
  type ShipmentActionResultDto,
  type ShipmentDto,
  type ShipmentFilter,
  type ShipmentPageDto,
} from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiNoContent, ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { ShipmentsService } from './shipments.service'

class CreateShipmentDto extends createZodDto(createShipmentSchema) {}
class UpdateShipmentDto extends createZodDto(updateShipmentSchema) {}
class SplitShipmentDto extends createZodDto(splitShipmentSchema) {}
class MergeShipmentDto extends createZodDto(mergeShipmentSchema) {}
class PlanErrandDto extends createZodDto(planErrandSchema) {}
class MarkShipmentReadyDto extends createZodDto(markShipmentReadySchema) {}
class SetShipmentDoneDto extends createZodDto(setShipmentDoneSchema) {}
class CreateReturnDto extends createZodDto(createReturnSchema) {}
class DeliveryWindowDto extends createZodDto(deliveryWindowSchema) {}

/**
 * Sendungen.
 *
 * Jede Handlung antwortet mit `ShipmentActionResultDto`: der Sendung, einer
 * allenfalls neu entstandenen, den betroffenen Artikeln und dem `undo`, mit
 * dem die Oberfläche «Rückgängig» anbietet. Anlegen ist **nicht** idempotent
 * (die Oberfläche sperrt den Knopf); alle Zustandswechsel sind es über den
 * Zielzustand.
 */
@ApiTags('Besorgen')
@Controller('procurement/shipments')
export class ShipmentsController {
  constructor(private readonly shipments: ShipmentsService) {}

  @Get()
  @ApiOperation({ summary: 'Sendungen auflisten (Reiter, Suche, Gang, Artikel)' })
  @ApiQuery({ name: 'filter', required: false, description: 'JSON-kodierter Filter' })
  @ApiZodResponse(shipmentPageSchema)
  async list(@Auth() ctx: AuthContext, @Query('filter') filter?: string): Promise<ShipmentPageDto> {
    return this.shipments.list(ctx, parseFilter(filter))
  }

  @Get(':id')
  @ApiOperation({ summary: 'Sendung lesen' })
  @ApiZodResponse(shipmentSchema)
  async get(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ShipmentDto> {
    return this.shipments.get(ctx, id)
  }

  /** 409 `ITEM_ACQUIRED`, wenn eine eingehende Sendung einen besorgten Artikel enthält. */
  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Sendung anlegen' })
  @ApiZodBody(CreateShipmentDto)
  @ApiZodResponse(shipmentActionResultSchema, { status: 201 })
  async create(
    @Auth() ctx: AuthContext,
    @Body() body: CreateShipmentDto,
  ): Promise<ShipmentActionResultDto> {
    return this.shipments.create(ctx, body)
  }

  /** 409 `WRONG_DIRECTION` bei richtungsfremden Feldern, `ITEM_ACQUIRED` (IN). */
  @Patch(':id')
  @ApiOperation({ summary: 'Sendung ändern' })
  @ApiZodBody(UpdateShipmentDto)
  @ApiZodResponse(shipmentSchema)
  async update(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateShipmentDto,
  ): Promise<ShipmentDto> {
    return this.shipments.update(ctx, id, body)
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Sendung in den Papierkorb legen' })
  @ApiNoContent('Sendung in den Papierkorb gelegt')
  async remove(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.shipments.remove(ctx, id)
  }

  /** 409 `SHIPMENT_DONE`; 400 Artikel nicht in der Sendung, `ORDER_REF_REQUIRED`. */
  @Post(':id/split')
  @HttpCode(201)
  @ApiOperation({ summary: 'Sendung aufteilen' })
  @ApiZodBody(SplitShipmentDto)
  @ApiZodResponse(shipmentActionResultSchema, { status: 201 })
  async split(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SplitShipmentDto,
  ): Promise<ShipmentActionResultDto> {
    return this.shipments.split(ctx, id, body)
  }

  /** Nur für «Rückgängig» des Aufteilens. 409 `SHIPMENT_DONE`, `WRONG_DIRECTION`. */
  @Post(':id/merge')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sendung zusammenführen (Rückgängig des Aufteilens)' })
  @ApiZodBody(MergeShipmentDto)
  @ApiZodResponse(shipmentActionResultSchema)
  async merge(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: MergeShipmentDto,
  ): Promise<ShipmentActionResultDto> {
    return this.shipments.merge(ctx, id, body)
  }

  /** 409 `SHIPMENT_DONE`, `WRONG_DIRECTION` (eingehend, aber nicht bereit). */
  @Post(':id/plan-errand')
  @HttpCode(200)
  @ApiOperation({ summary: 'Abholen bzw. Abgeben einplanen' })
  @ApiZodBody(PlanErrandDto)
  @ApiZodResponse(shipmentActionResultSchema)
  async planErrand(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PlanErrandDto,
  ): Promise<ShipmentActionResultDto> {
    return this.shipments.planErrand(ctx, id, body)
  }

  /** Idempotent. */
  @Delete(':id/errand')
  @HttpCode(200)
  @ApiOperation({ summary: 'Abholen bzw. Abgeben nicht mehr einplanen' })
  @ApiZodResponse(shipmentActionResultSchema)
  async unplanErrand(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ShipmentActionResultDto> {
    return this.shipments.unplanErrand(ctx, id)
  }

  /** 409 `WRONG_DIRECTION`, `SHIPMENT_DONE`. */
  @Post(':id/ready')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sendung liegt zur Abholung bereit' })
  @ApiZodBody(MarkShipmentReadyDto)
  @ApiZodResponse(shipmentActionResultSchema)
  async markReady(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: MarkShipmentReadyDto,
  ): Promise<ShipmentActionResultDto> {
    return this.shipments.markReady(ctx, id, body)
  }

  /** Idempotent. */
  @Post(':id/unready')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sendung doch nicht bereit' })
  @ApiZodResponse(shipmentActionResultSchema)
  async unready(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ShipmentActionResultDto> {
    return this.shipments.unready(ctx, id)
  }

  /** Idempotent über den Zielzustand. */
  @Post(':id/done')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sendung erhalten bzw. abgegeben — oder zurücknehmen' })
  @ApiZodBody(SetShipmentDoneDto)
  @ApiZodResponse(shipmentActionResultSchema)
  async setDone(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetShipmentDoneDto,
  ): Promise<ShipmentActionResultDto> {
    return this.shipments.setDone(ctx, id, body)
  }

  /** 409 `WRONG_DIRECTION`, wenn die Quelle keine eingehende Sendung ist. */
  @Post(':id/return')
  @HttpCode(201)
  @ApiOperation({ summary: 'Rücksendung anlegen' })
  @ApiZodBody(CreateReturnDto)
  @ApiZodResponse(shipmentActionResultSchema, { status: 201 })
  async createReturn(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateReturnDto,
  ): Promise<ShipmentActionResultDto> {
    return this.shipments.createReturn(ctx, id, body)
  }

  /** Anlegen oder ändern. 409 `WRONG_DIRECTION`, `SHIPMENT_DONE`. */
  @Post(':id/delivery-window')
  @HttpCode(200)
  @ApiOperation({ summary: 'Lieferfenster setzen' })
  @ApiZodBody(DeliveryWindowDto)
  @ApiZodResponse(shipmentActionResultSchema)
  async setDeliveryWindow(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DeliveryWindowDto,
  ): Promise<ShipmentActionResultDto> {
    return this.shipments.setDeliveryWindow(ctx, id, body)
  }

  /** Idempotent; der Tag des Fensters wandert nach «erwartet am». */
  @Delete(':id/delivery-window')
  @HttpCode(200)
  @ApiOperation({ summary: 'Lieferfenster entfernen' })
  @ApiZodResponse(shipmentActionResultSchema)
  async removeDeliveryWindow(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ShipmentActionResultDto> {
    return this.shipments.removeDeliveryWindow(ctx, id)
  }
}

/** Verwandelt den JSON-Query-Parameter in einen geprüften Filter. */
function parseFilter(raw?: string): ShipmentFilter {
  if (!raw) return {}
  try {
    return shipmentFilterSchema.parse(JSON.parse(raw))
  } catch {
    // Wie bei Aufgaben: ein kaputter Filter sprengt die Ansicht nicht.
    return {}
  }
}
