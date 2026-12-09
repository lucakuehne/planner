import { BadRequestException, Controller, Get, Query } from '@nestjs/common'
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger'
import {
  calendarWindowSchema,
  isPlainDate,
  todaySchema,
  type CalendarWindowDto,
  type PlainDate,
  type TodayDto,
} from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiZodResponse } from '../common/api-zod'
import { CalendarService } from './calendar.service'

@ApiTags('Kalender')
@Controller('calendar')
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  /**
   * Die eine Kalenderabfrage: Termine, Faelligkeits-Chips und Tageskennzahlen
   * in einer Antwort.
   */
  @Get('window')
  @ApiOperation({ summary: 'Kalenderfenster abrufen' })
  @ApiQuery({ name: 'from', example: '2026-09-01' })
  @ApiQuery({ name: 'to', example: '2026-09-30' })
  @ApiQuery({ name: 'tagIds', required: false, description: 'Kommagetrennt' })
  @ApiZodResponse(calendarWindowSchema)
  async window(
    @Auth() ctx: AuthContext,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('tagIds') tagIds?: string,
  ): Promise<CalendarWindowDto> {
    return this.calendar.window(ctx, {
      from: assertDate(from, 'from'),
      to: assertDate(to, 'to'),
      tagIds: splitIds(tagIds),
    })
  }

  @Get('today')
  @ApiOperation({ summary: 'Ansicht «Aktuell»: heute und morgen' })
  @ApiQuery({ name: 'date', required: false, example: '2026-09-03' })
  @ApiZodResponse(todaySchema)
  async today(@Auth() ctx: AuthContext, @Query('date') date?: string): Promise<TodayDto> {
    return this.calendar.today(ctx, date ? assertDate(date, 'date') : undefined)
  }
}

function assertDate(value: string | undefined, name: string): PlainDate {
  if (!isPlainDate(value)) {
    throw new BadRequestException(`Der Parameter ${name} muss ein Datum im Format JJJJ-MM-TT sein.`)
  }
  return value
}

function splitIds(value?: string): string[] | undefined {
  if (!value) return undefined
  const ids = value
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
  return ids.length > 0 ? ids : undefined
}
