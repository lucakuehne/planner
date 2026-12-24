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
  completeTaskSchema,
  createDependencySchema,
  createTaskSchema,
  taskFilterSchema,
  taskPageSchema,
  taskSchema,
  updateDependencySchema,
  updateTaskSchema,
  type TaskDto,
  type TaskPageDto,
} from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiNoContent, ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { TasksService } from './tasks.service'

class CreateTaskDto extends createZodDto(createTaskSchema) {}
class UpdateTaskDto extends createZodDto(updateTaskSchema) {}
class CompleteTaskDto extends createZodDto(completeTaskSchema) {}
class CreateDependencyDto extends createZodDto(createDependencySchema) {}
class UpdateDependencyDto extends createZodDto(updateDependencySchema) {}

@ApiTags('Aufgaben')
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  /**
   * Filter kommen als JSON im Query-Parameter `filter`.
   *
   * Es gibt keine gespeicherten Ansichten, also muss der Filter in der
   * Adresszeile stehen und teilbar sein. Ein Dutzend Einzelparameter waere
   * dort unlesbar und beim Umgang mit Mehrfachwerten fehleranfaellig.
   */
  @Get()
  @ApiOperation({ summary: 'Aufgaben filtern und auflisten' })
  @ApiQuery({ name: 'filter', required: false, description: 'JSON-kodierter Filter' })
  @ApiZodResponse(taskPageSchema)
  async list(@Auth() ctx: AuthContext, @Query('filter') filter?: string): Promise<TaskPageDto> {
    return this.tasks.list(ctx, parseFilter(filter))
  }

  @Get(':id')
  @ApiOperation({ summary: 'Aufgabe abrufen' })
  @ApiZodResponse(taskSchema)
  async get(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<TaskDto> {
    return this.tasks.get(ctx, id)
  }

  @Get(':id/subtasks')
  @ApiOperation({ summary: 'Schritte auflisten' })
  @ApiZodResponse(taskSchema, { isArray: true })
  async subtasks(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<TaskDto[]> {
    return this.tasks.subtasks(ctx, id)
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Aufgabe anlegen' })
  @ApiZodBody(CreateTaskDto)
  @ApiZodResponse(taskSchema, { status: 201 })
  async create(@Auth() ctx: AuthContext, @Body() body: CreateTaskDto): Promise<TaskDto> {
    return this.tasks.create(ctx, body)
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Aufgabe ändern' })
  @ApiZodBody(UpdateTaskDto)
  @ApiZodResponse(taskSchema)
  async update(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateTaskDto,
  ): Promise<TaskDto> {
    return this.tasks.update(ctx, id, body)
  }

  /**
   * Abschliessen.
   *
   * Antwortet mit 409 und `code: OPEN_SUBTASKS`, wenn noch offene
   * Schritte existieren — damit die Oberfläche fragen kann, statt
   * stillschweigend mitzuschliessen.
   */
  @Post(':id/complete')
  @ApiOperation({ summary: 'Aufgabe abschliessen' })
  @ApiZodBody(CompleteTaskDto)
  @ApiZodResponse(taskSchema)
  async complete(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CompleteTaskDto,
  ): Promise<TaskDto> {
    return this.tasks.complete(ctx, id, body)
  }

  @Post(':id/reopen')
  @ApiOperation({ summary: 'Aufgabe wieder öffnen' })
  @ApiZodResponse(taskSchema)
  async reopen(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<TaskDto> {
    return this.tasks.reopen(ctx, id)
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Aufgabe in den Papierkorb legen' })
  @ApiNoContent('Aufgabe in den Papierkorb gelegt')
  async remove(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.tasks.remove(ctx, id)
  }

  // ── Abhängigkeiten ─────────────────────────────────────────────────────────

  @Post(':id/dependencies')
  @HttpCode(201)
  @ApiOperation({ summary: 'Abhängigkeit hinzufügen („blockiert durch")' })
  @ApiZodBody(CreateDependencyDto)
  @ApiZodResponse(taskSchema, { status: 201 })
  async addDependency(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateDependencyDto,
  ): Promise<TaskDto> {
    return this.tasks.addDependency(ctx, id, body)
  }

  @Patch(':id/dependencies/:blockedByTaskId')
  @ApiOperation({ summary: 'Wartezeit nach einem Vorgänger ändern' })
  @ApiZodBody(UpdateDependencyDto)
  @ApiZodResponse(taskSchema)
  async updateDependency(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('blockedByTaskId', ParseUUIDPipe) blockedByTaskId: string,
    @Body() body: UpdateDependencyDto,
  ): Promise<TaskDto> {
    return this.tasks.updateDependency(ctx, id, blockedByTaskId, body.waitMinutes)
  }

  @Delete(':id/dependencies/:blockedByTaskId')
  @ApiOperation({ summary: 'Abhängigkeit entfernen' })
  @ApiZodResponse(taskSchema)
  async removeDependency(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('blockedByTaskId', ParseUUIDPipe) blockedByTaskId: string,
  ): Promise<TaskDto> {
    return this.tasks.removeDependency(ctx, id, blockedByTaskId)
  }
}

/** Verwandelt den JSON-Query-Parameter in einen geprüften Filter. */
function parseFilter(raw?: string) {
  if (!raw) return {}
  try {
    return taskFilterSchema.parse(JSON.parse(raw))
  } catch {
    // Ein kaputter Filter soll nicht die ganze Ansicht sprengen, aber auch
    // nicht stillschweigend alles zeigen — deshalb der leere Filter.
    return {}
  }
}
