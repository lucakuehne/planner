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
  createShopSchema,
  planShopTripSchema,
  shopModeSchema,
  shopSchema,
  taskSchema,
  updateShopSchema,
  type ShopDto,
  type ShopModeDto,
  type TaskDto,
} from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiNoContent, ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { ShopPlanService } from './shop-plan.service'
import { ShopsService } from './shops.service'

class CreateShopDto extends createZodDto(createShopSchema) {}
class UpdateShopDto extends createZodDto(updateShopSchema) {}
class PlanShopTripDto extends createZodDto(planShopTripSchema) {}

@ApiTags('Besorgen')
@Controller('procurement/shops')
export class ShopsController {
  constructor(
    private readonly shops: ShopsService,
    private readonly plans: ShopPlanService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Orte auflisten (nach Name)' })
  @ApiZodResponse(shopSchema, { isArray: true })
  async list(@Auth() ctx: AuthContext): Promise<ShopDto[]> {
    return this.shops.list(ctx)
  }

  /** 409 `SHOP_NAME_TAKEN`, wenn es den Namen im Mandanten schon gibt. */
  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Ort anlegen' })
  @ApiZodBody(CreateShopDto)
  @ApiZodResponse(shopSchema, { status: 201 })
  async create(@Auth() ctx: AuthContext, @Body() body: CreateShopDto): Promise<ShopDto> {
    return this.shops.create(ctx, body)
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Ort ändern' })
  @ApiZodBody(UpdateShopDto)
  @ApiZodResponse(shopSchema)
  async update(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateShopDto,
  ): Promise<ShopDto> {
    return this.shops.update(ctx, id, body)
  }

  /** Artikel rücken auf ihren nächsten Laden; der Laden bleibt im Papierkorb. */
  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Ort in den Papierkorb legen' })
  @ApiNoContent('Ort in den Papierkorb gelegt')
  async remove(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.shops.remove(ctx, id)
  }

  @Get(':id/mode')
  @ApiOperation({ summary: 'Ladenmodus: Artikel, Pakete am Ort und der Gang' })
  @ApiZodResponse(shopModeSchema)
  async mode(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ShopModeDto> {
    return this.shops.mode(ctx, id)
  }

  /**
   * Einkauf einplanen — einmalig oder wiederkehrend.
   *
   * 400 `WEEKDAY_MISMATCH`, wenn das Datum auf keinem der gewählten Wochentage
   * liegt; 409 `STEP_NOT_PLANNABLE`, wenn der Schritt aus `stepId` nicht mehr
   * offen und undatiert ist.
   */
  @Post(':id/plan')
  @HttpCode(201)
  @ApiOperation({ summary: 'Einkauf einplanen' })
  @ApiZodBody(PlanShopTripDto)
  @ApiZodResponse(taskSchema, { status: 201 })
  async plan(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PlanShopTripDto,
  ): Promise<TaskDto> {
    return this.plans.plan(ctx, id, body)
  }
}
