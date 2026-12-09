import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { CONFIG, type AppConfig } from '../../config/env'
import { DICTATION_CLOCK, systemDictationClock } from '../dictation-clock'
import { DICTATION_VOICE_TOKEN_CLIENT, createDeepgramTokenClient } from './deepgram-token-client'
import { DictationVoiceSession } from './dictation-voice-session.entity'
import { DictationVoiceUsageService } from './dictation-voice-usage.service'
import { DictationVoiceController } from './dictation-voice.controller'
import { DictationVoiceService } from './dictation-voice.service'

/**
 * Diktat mit Mikrofon (Deepgram; `docs/spec-diktat-stimme.md`). Eigenes
 * Modul neben dem Aufteilen: Das Mikrofon braucht keinen
 * `ANTHROPIC_API_KEY`. Dieselbe Uhr wie das Diktat (`systemDictationClock`),
 * damit Tests beide zugleich festsetzen. Der Client entsteht in einer
 * Factory aus der geprüften Konfiguration (kein eifriges `forRoot`).
 */
@Module({
  imports: [TypeOrmModule.forFeature([DictationVoiceSession])],
  controllers: [DictationVoiceController],
  providers: [
    { provide: DICTATION_CLOCK, useValue: systemDictationClock },
    {
      provide: DICTATION_VOICE_TOKEN_CLIENT,
      inject: [CONFIG],
      useFactory: (config: AppConfig) => createDeepgramTokenClient(config),
    },
    DictationVoiceUsageService,
    DictationVoiceService,
  ],
})
export class DictationVoiceModule {}
