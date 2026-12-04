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
import { createTagSchema, tagSchema, updateTagSchema, type TagDto } from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiNoContent, ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { TagsService } from './tags.service'

class CreateTagDto extends createZodDto(createTagSchema) {}
class UpdateTagDto extends createZodDto(updateTagSchema) {}

@ApiTags('Tags')
@Controller('tags')
export class TagsController {
  constructor(private readonly tags: TagsService) {}

  @Get()
  @ApiOperation({ summary: 'Tags mit Verwendungszahlen auflisten' })
  @ApiZodResponse(tagSchema, { isArray: true })
  async list(@Auth() ctx: AuthContext): Promise<TagDto[]> {
    return this.tags.list(ctx)
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Tag anlegen' })
  @ApiZodBody(CreateTagDto)
  @ApiZodResponse(tagSchema, { status: 201 })
  async create(@Auth() ctx: AuthContext, @Body() body: CreateTagDto): Promise<TagDto> {
    return this.tags.create(ctx, body)
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Tag aendern' })
  @ApiZodBody(UpdateTagDto)
  @ApiZodResponse(tagSchema)
  async update(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateTagDto,
  ): Promise<TagDto> {
    return this.tags.update(ctx, id, body)
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Tag loeschen (entfernt ihn ueberall)' })
  @ApiNoContent('Tag geloescht')
  async remove(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.tags.remove(ctx, id)
  }
}
