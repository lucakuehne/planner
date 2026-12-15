import { HttpException, Inject, Injectable, Logger } from '@nestjs/common'
import {
  VOICE_MIN_SECONDS,
  type DictationVoiceErrorCode,
  type DictationVoiceStatusDto,
  type DictationVoiceTokenDto,
  type DictationVoiceUsageRequest,
} from '@planner/shared'
import { DataSource } from 'typeorm'
import { type AuthContext } from '../../auth/auth-context'
import { AccessScopeService } from '../../common/access-scope.service'
import { CONFIG, type AppConfig } from '../../config/env'
import { DICTATION_CLOCK, type DictationClock } from '../dictation-clock'
import { loadContextNames } from '../dictation-context-names'
import {
  DICTATION_VOICE_TOKEN_CLIENT,
  DeepgramGrantError,
  VoiceDisabledError,
  type DeepgramGrantFailure,
  type DeepgramTokenClient,
} from './deepgram-token-client'
import { selectKeyterms } from './dictation-voice-keyterms'
import { DictationVoiceUsageService, VOICE_LOCK_SQL } from './dictation-voice-usage.service'

/**
 * Diktat mit Mikrofon (`docs/spec-diktat-stimme.md`): Status, kurzlebige
 * Deepgram-Token samt Stichwörtern, Zählung der Minuten.
 *
 * Ton und Text gehen direkt vom Gerät zu Deepgram, nie über den Server. Der
 * Server sieht nur, wer wann einen Token wollte und wie viele Sekunden
 * gemeldet wurden. Ins Log kommen nur Art und Status eines Grant-Fehlers,
 * nie Schlüssel, Token, Stichwörter oder Sekunden je Person.
 *
 * Die Bremse (höchstens `VOICE_TOKENS_PER_MINUTE` Token pro Person und
 * Minute) lebt nur im Speicher; das Tageskontingent in der Datenbank.
 */

export const VOICE_TOKENS_PER_MINUTE = 30
const WINDOW_MS = 60_000

const STATUS: Record<DictationVoiceErrorCode, number> = {
  DICTATION_VOICE_DISABLED: 503,
  DICTATION_VOICE_UPSTREAM: 502,
  DICTATION_VOICE_RATE_LIMIT: 429,
  DICTATION_VOICE_DAILY_LIMIT: 429,
  DICTATION_VOICE_SESSION_UNKNOWN: 404,
}

const UPSTREAM_MESSAGES: Record<DeepgramGrantFailure, string> = {
  REJECTED:
    'Deepgram lehnt den Schlüssel ab. Bitte DEEPGRAM_API_KEY prüfen (der Schlüssel braucht die Rolle Member).',
  HTTP: 'Deepgram hat keinen Token ausgegeben. Bitte später nochmals versuchen.',
  TIMEOUT: 'Deepgram hat nicht rechtzeitig geantwortet. Bitte nochmals versuchen.',
  NETWORK: 'Deepgram ist vom Server aus nicht erreichbar. Bitte später nochmals versuchen.',
  INVALID_RESPONSE: 'Deepgram hat eine unerwartete Antwort geschickt.',
}

const DISABLED_MESSAGE = 'Das Mikrofon ist auf dem Server nicht eingerichtet.'

export function dictationVoiceError(code: DictationVoiceErrorCode, message: string): HttpException {
  const statusCode = STATUS[code]
  return new HttpException({ statusCode, message, code }, statusCode)
}

/** «Das Mikrofon ist für heute aufgebraucht (60 Minuten). …» */
export function voiceDailyLimitMessage(dailySeconds: number): string {
  const minutes = Math.round(dailySeconds / 60)
  return `Das Mikrofon ist für heute aufgebraucht (${minutes} Minuten). Tippen oder die Diktierfunktion des Geräts gehen weiterhin.`
}

@Injectable()
export class DictationVoiceService {
  private readonly logger = new Logger('DiktatMikrofon')
  /** Zeitpunkte der letzten Token-Anfragen je Person (nur im Speicher). */
  private readonly recent = new Map<string, number[]>()

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(DICTATION_VOICE_TOKEN_CLIENT) private readonly client: DeepgramTokenClient,
    @Inject(DICTATION_CLOCK) private readonly clock: DictationClock,
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly usage: DictationVoiceUsageService,
  ) {}

  /** Jede Rolle. Ohne Schlüssel `enabled: false`; nie der Schlüssel selbst. */
  async status(ctx: AuthContext): Promise<DictationVoiceStatusDto> {
    await this.scopes.forUser(ctx)
    const voice = this.config.dictation.voice
    return {
      enabled: voice.enabled,
      maxSeconds: voice.maxSeconds,
      dailySeconds: voice.dailySeconds,
      usedSecondsToday: voice.enabled
        ? await this.usage.usedToday(this.dataSource, this.clock.now())
        : 0,
    }
  }

  /**
   * Ein kurzlebiger Token für die Verbindung vom Gerät zu Deepgram. Prüft
   * und reserviert das Tageskontingent unter einem Riegel, holt dann den
   * Token (ausserhalb der Transaktion). Scheitert Deepgram, zählt die
   * Reservierung nichts.
   */
  async issueToken(ctx: AuthContext): Promise<DictationVoiceTokenDto> {
    const voice = this.config.dictation.voice
    if (!voice.enabled) throw dictationVoiceError('DICTATION_VOICE_DISABLED', DISABLED_MESSAGE)
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)
    this.countAttempt(ctx.userId)

    const now = this.clock.now()
    const reserved = await this.dataSource.transaction(async (manager) => {
      await manager.query(VOICE_LOCK_SQL)
      const used = await this.usage.usedToday(manager, now)
      const rest = voice.dailySeconds - used
      if (rest < VOICE_MIN_SECONDS) {
        throw dictationVoiceError(
          'DICTATION_VOICE_DAILY_LIMIT',
          voiceDailyLimitMessage(voice.dailySeconds),
        )
      }
      const maxSeconds = Math.min(voice.maxSeconds, rest)
      const sessionId = await this.usage.reserve(manager, {
        workspaceId: scope.workspaceId,
        userId: ctx.userId,
        seconds: maxSeconds,
        now,
      })
      return { sessionId, maxSeconds }
    })

    try {
      const names = await loadContextNames(this.dataSource, scope.workspaceId)
      const keyterms = selectKeyterms({
        shops: names.recentShops.map((shop) => shop.name),
        tags: names.tags.map((tag) => tag.name),
      })
      const token = await this.client.grant()
      return { ...token, ...reserved, keyterms }
    } catch (error) {
      // Kein Token, keine Kosten: die Reservierung zählt nichts.
      await this.usage.release(this.dataSource, reserved.sessionId).catch(() => undefined)
      if (error instanceof VoiceDisabledError) {
        throw dictationVoiceError('DICTATION_VOICE_DISABLED', DISABLED_MESSAGE)
      }
      if (error instanceof DeepgramGrantError) {
        // Nur Art und Status, nie der Schlüssel oder der Antwortkörper.
        this.logger.warn(
          `Token fehlgeschlagen: ${error.failure}${error.status ? ` (HTTP ${error.status})` : ''}`,
        )
        throw dictationVoiceError('DICTATION_VOICE_UPSTREAM', UPSTREAM_MESSAGES[error.failure])
      }
      throw error
    }
  }

  /** Die Tondauer einer beendeten Aufnahme; nur die erste Meldung zählt. */
  async reportUsage(ctx: AuthContext, request: DictationVoiceUsageRequest): Promise<void> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)
    const outcome = await this.usage.report(this.dataSource, {
      sessionId: request.sessionId,
      userId: ctx.userId,
      seconds: request.seconds,
      now: this.clock.now(),
    })
    if (outcome === 'UNKNOWN') {
      throw dictationVoiceError(
        'DICTATION_VOICE_SESSION_UNKNOWN',
        'Diese Aufnahme ist dem Server nicht bekannt.',
      )
    }
  }

  /** Höchstens 30 Anfragen pro Person in 60 Sekunden; jede zählt, auch eine gescheiterte. */
  private countAttempt(userId: string): void {
    const now = this.clock.now().getTime()
    for (const [key, stamps] of this.recent) {
      const fresh = stamps.filter((t) => now - t < WINDOW_MS)
      if (fresh.length === 0) this.recent.delete(key)
      else this.recent.set(key, fresh)
    }
    const mine = this.recent.get(userId) ?? []
    if (mine.length >= VOICE_TOKENS_PER_MINUTE) {
      throw dictationVoiceError(
        'DICTATION_VOICE_RATE_LIMIT',
        'Zu viele Versuche. Bitte eine Minute warten.',
      )
    }
    mine.push(now)
    this.recent.set(userId, mine)
  }
}
