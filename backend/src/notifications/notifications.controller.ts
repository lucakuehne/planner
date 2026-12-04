import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common'
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger'
import {
  markAllReadResultSchema,
  notificationFilterSchema,
  notificationPageSchema,
  notificationSchema,
  unreadCountSchema,
  type MarkAllReadResultDto,
  type NotificationDto,
  type NotificationFilter,
  type NotificationPageDto,
  type UnreadCountDto,
} from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiZodResponse } from '../common/api-zod'
import { NotificationsService } from './notifications.service'

@ApiTags('Benachrichtigungen')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'Benachrichtigungen, neueste zuerst' })
  @ApiQuery({ name: 'unread', required: false, enum: ['true', 'false'] })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiZodResponse(notificationPageSchema)
  async list(
    @Auth() ctx: AuthContext,
    @Query() query: Record<string, string | undefined>,
  ): Promise<NotificationPageDto> {
    return this.notifications.list(ctx, parseFilter(query))
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Anzahl ungelesener Benachrichtigungen' })
  @ApiZodResponse(unreadCountSchema)
  async unreadCount(@Auth() ctx: AuthContext): Promise<UnreadCountDto> {
    return this.notifications.unreadCount(ctx)
  }

  @Get(':id')
  @ApiOperation({ summary: 'Eine Benachrichtigung abrufen' })
  @ApiZodResponse(notificationSchema)
  async get(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<NotificationDto> {
    return this.notifications.get(ctx, id)
  }

  @Post('read-all')
  @HttpCode(200)
  @ApiOperation({ summary: 'Alle als gelesen markieren' })
  @ApiZodResponse(markAllReadResultSchema)
  async markAllRead(@Auth() ctx: AuthContext): Promise<MarkAllReadResultDto> {
    return this.notifications.markAllRead(ctx)
  }

  @Post(':id/read')
  @HttpCode(200)
  @ApiOperation({ summary: 'Eine Benachrichtigung als gelesen markieren' })
  @ApiZodResponse(notificationSchema)
  async markRead(
    @Auth() ctx: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<NotificationDto> {
    return this.notifications.markRead(ctx, id)
  }
}

/** Ein unlesbarer Filter liefert alles — wie überall sonst. */
function parseFilter(raw: Record<string, string | undefined>): NotificationFilter {
  const result = notificationFilterSchema.safeParse(raw)
  return result.success ? result.data : {}
}
