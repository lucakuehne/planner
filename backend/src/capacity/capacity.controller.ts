import { Body, Controller, Get, Put } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import {
  capacityProfileInputSchema,
  capacityProfileSchema,
  type CapacityProfileDto,
} from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { CapacityService } from './capacity.service'

class CapacityProfileInputDto extends createZodDto(capacityProfileInputSchema) {}

/**
 * `PUT`, nicht `PATCH`: ein Profil ist eine ganze Woche und wird als Ganzes
 * ersetzt. Ein leeres `slots`-Array löscht es — „keine Obergrenze" ist ein
 * gültiger Zustand und muss erreichbar bleiben.
 */
@ApiTags('Kapazität')
@Controller('capacity')
export class CapacityController {
  constructor(private readonly capacity: CapacityService) {}

  @Get('global')
  @ApiOperation({ summary: 'Tagesobergrenze lesen' })
  @ApiZodResponse(capacityProfileSchema)
  async getGlobal(@Auth() ctx: AuthContext): Promise<CapacityProfileDto> {
    return this.capacity.getGlobal(ctx)
  }

  @Put('global')
  @ApiOperation({ summary: 'Tagesobergrenze setzen' })
  @ApiZodBody(CapacityProfileInputDto)
  @ApiZodResponse(capacityProfileSchema)
  async setGlobal(
    @Auth() ctx: AuthContext,
    @Body() body: CapacityProfileInputDto,
  ): Promise<CapacityProfileDto> {
    return this.capacity.setGlobal(ctx, body)
  }
}
