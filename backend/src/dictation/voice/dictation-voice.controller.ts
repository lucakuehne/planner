import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import {
  dictationVoiceStatusSchema,
  dictationVoiceTokenSchema,
  dictationVoiceUsageRequestSchema,
  type DictationVoiceStatusDto,
  type DictationVoiceTokenDto,
} from '@planner/shared'
import { Auth, type AuthContext } from '../../auth/auth-context'
import { ApiNoContent, ApiZodBody, ApiZodResponse } from '../../common/api-zod'
import { createZodDto } from '../../common/zod-dto'
import { DictationVoiceService } from './dictation-voice.service'

class DictationVoiceUsageDto extends createZodDto(dictationVoiceUsageRequestSchema) {}

/**
 * Diktat mit Mikrofon (Deepgram; `docs/spec-diktat-stimme.md`).
 *
 * Nur für angemeldete Personen (globaler `AuthGuard`); `POST` zusätzlich mit
 * Herkunftsprüfung (globaler `OriginGuard`). Token und Meldung verlangen
 * Schreibrecht (VIEWER → 403), der Status nicht. Fehler kommen als
 * `{ statusCode, message, code }`: 503 `DICTATION_VOICE_DISABLED`, 502
 * `DICTATION_VOICE_UPSTREAM`, 429 `DICTATION_VOICE_RATE_LIMIT` bzw.
 * `DICTATION_VOICE_DAILY_LIMIT`, 404 `DICTATION_VOICE_SESSION_UNKNOWN`.
 */
@ApiTags('Diktat')
@Controller('capture/dictation/voice')
export class DictationVoiceController {
  constructor(private readonly voice: DictationVoiceService) {}

  @Get('status')
  @ApiOperation({ summary: 'Diktat mit Mikrofon: eingerichtet? Grenzen und heutiger Verbrauch' })
  @ApiZodResponse(dictationVoiceStatusSchema)
  async status(@Auth() ctx: AuthContext): Promise<DictationVoiceStatusDto> {
    return this.voice.status(ctx)
  }

  /** Ein kurzlebiger Token samt Sitzung, erlaubter Dauer und Stichwörtern. */
  @Post('token')
  @HttpCode(200)
  @ApiOperation({ summary: 'Diktat mit Mikrofon: kurzlebigen Deepgram-Token holen' })
  @ApiZodResponse(dictationVoiceTokenSchema)
  async token(@Auth() ctx: AuthContext): Promise<DictationVoiceTokenDto> {
    return this.voice.issueToken(ctx)
  }

  /** Die Tondauer einer beendeten Aufnahme; nur die erste Meldung zählt. */
  @Post('usage')
  @HttpCode(204)
  @ApiOperation({ summary: 'Diktat mit Mikrofon: Tondauer einer Aufnahme melden' })
  @ApiZodBody(DictationVoiceUsageDto)
  @ApiNoContent('Gemeldet')
  async usage(@Auth() ctx: AuthContext, @Body() body: DictationVoiceUsageDto): Promise<void> {
    await this.voice.reportUsage(ctx, body)
  }
}
