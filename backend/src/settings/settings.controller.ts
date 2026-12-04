import { Body, Controller, Get, Patch } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { updateUserSettingsSchema, userSettingsSchema, type UserSettingsDto } from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { SettingsService } from './settings.service'

class UpdateSettingsDto extends createZodDto(updateUserSettingsSchema) {}

@ApiTags('Einstellungen')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @ApiOperation({ summary: 'Eigene Einstellungen' })
  @ApiZodResponse(userSettingsSchema)
  async get(@Auth() ctx: AuthContext): Promise<UserSettingsDto> {
    return this.settings.get(ctx)
  }

  @Patch()
  @ApiOperation({ summary: 'Eigene Einstellungen ändern' })
  @ApiZodBody(UpdateSettingsDto)
  @ApiZodResponse(userSettingsSchema)
  async update(
    @Auth() ctx: AuthContext,
    @Body() body: UpdateSettingsDto,
  ): Promise<UserSettingsDto> {
    return this.settings.update(ctx, body)
  }
}
