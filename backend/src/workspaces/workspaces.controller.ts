import { Body, Controller, Get, Patch } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { updateWorkspaceSchema, workspaceSchema, type WorkspaceDto } from '@planner/shared'
import { z } from 'zod'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { WorkspacesService } from './workspaces.service'

class UpdateWorkspaceDto extends createZodDto(updateWorkspaceSchema) {}

@ApiTags('Mandanten')
@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get()
  @ApiOperation({ summary: 'Alle eigenen Mandanten — heute genau einer' })
  @ApiZodResponse(z.array(workspaceSchema))
  async list(@Auth() ctx: AuthContext): Promise<WorkspaceDto[]> {
    return this.workspaces.list(ctx)
  }

  @Get('current')
  @ApiOperation({ summary: 'Der Mandant der Sitzung' })
  @ApiZodResponse(workspaceSchema)
  async current(@Auth() ctx: AuthContext): Promise<WorkspaceDto> {
    return this.workspaces.current(ctx)
  }

  @Patch('current')
  @ApiOperation({ summary: 'Den Mandanten der Sitzung umbenennen' })
  @ApiZodBody(UpdateWorkspaceDto)
  @ApiZodResponse(workspaceSchema)
  async update(@Auth() ctx: AuthContext, @Body() body: UpdateWorkspaceDto): Promise<WorkspaceDto> {
    return this.workspaces.update(ctx, body)
  }
}
