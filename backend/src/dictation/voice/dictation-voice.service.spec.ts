import { HttpException, Logger } from '@nestjs/common'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type AuthContext } from '../../auth/auth-context'
import { Scope } from '../../common/access-scope.service'
import { loadConfig } from '../../config/env'
import {
  DeepgramGrantError,
  VoiceNetworkBlockedError,
  type DeepgramTokenClient,
} from './deepgram-token-client'
import { VOICE_LOCK_SQL } from './dictation-voice-usage.service'
import { VOICE_TOKENS_PER_MINUTE, DictationVoiceService } from './dictation-voice.service'

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  PUBLIC_BASE_URL: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  NODE_ENV: 'test',
} satisfies NodeJS.ProcessEnv

const FAKE_KEY = 'dg-test-nicht-echt'
const USER = '00000000-0000-4000-8000-000000000001'
const WS = '00000000-0000-4000-8000-000000000002'
const SESSION = '00000000-0000-4000-8000-000000000003'
const NOW = new Date('2026-12-02T08:15:00.000Z')

const ctx = (userId = USER) => ({ userId }) as AuthContext

let warn: ReturnType<typeof vi.spyOn>

// Warnungen bei gescheitertem Token nicht in die Testausgabe schreiben, aber prüfbar halten.
beforeEach(() => {
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
})

function setup(
  options: {
    enabled?: boolean
    grant?: DeepgramTokenClient['grant']
    used?: number
    env?: NodeJS.ProcessEnv
    role?: 'OWNER' | 'VIEWER'
    shops?: string[]
    tags?: string[]
  } = {},
) {
  const config = loadConfig({
    ...base,
    DEEPGRAM_API_KEY: options.enabled === false ? '' : FAKE_KEY,
    ...options.env,
  })
  const grant = vi.fn(
    options.grant ?? (async () => ({ accessToken: 'jwt.erfunden', expiresIn: 60 })),
  )
  const clock = { now: vi.fn(() => new Date(NOW.getTime())), sleep: async () => {} }
  const manager = { query: vi.fn(async () => []) }
  const dataSource = {
    transaction: vi.fn(async (fn: (m: typeof manager) => Promise<unknown>) => fn(manager)),
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM shops'))
        return (options.shops ?? []).map((name) => ({ id: name, name }))
      if (sql.includes('FROM tags')) return (options.tags ?? []).map((name) => ({ id: name, name }))
      return []
    }),
  }
  const usage = {
    usedToday: vi.fn(async () => options.used ?? 0),
    reserve: vi.fn(async () => SESSION),
    report: vi.fn(async () => 'UPDATED' as const),
    release: vi.fn(async () => undefined),
  }
  const scopes = { forUser: vi.fn(async () => new Scope(USER, WS, options.role ?? 'OWNER')) }
  const service = new DictationVoiceService(
    config,
    { grant },
    clock,
    dataSource as never,
    scopes as never,
    usage as never,
  )
  return { service, grant, clock, usage, manager, dataSource }
}

async function httpError(promise: Promise<unknown>): Promise<{ status: number; body: any }> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException)
    const http = error as HttpException
    return { status: http.getStatus(), body: http.getResponse() }
  }
  throw new Error('hätte scheitern müssen')
}

describe('DictationVoiceService.status', () => {
  it('meldet Grenzen und Verbrauch, nie den Schlüssel', async () => {
    const { service } = setup({ used: 120 })
    const status = await service.status(ctx())
    expect(status).toEqual({
      enabled: true,
      maxSeconds: 300,
      dailySeconds: 3600,
      usedSecondsToday: 120,
    })
    expect(JSON.stringify(status).includes(FAKE_KEY)).toBe(false)
  })

  it('ohne Schlüssel: enabled false, ohne Zählung', async () => {
    const { service, usage } = setup({ enabled: false })
    expect((await service.status(ctx())).enabled).toBe(false)
    expect(usage.usedToday).not.toHaveBeenCalled()
  })
})

describe('DictationVoiceService.issueToken', () => {
  it('gibt Token, Sitzung, erlaubte Dauer und Stichwörter zurück', async () => {
    const { service, grant, usage, manager } = setup({
      shops: ['Landi', 'Digitec'],
      tags: ['Garten'],
    })
    await expect(service.issueToken(ctx())).resolves.toEqual({
      accessToken: 'jwt.erfunden',
      expiresIn: 60,
      sessionId: SESSION,
      maxSeconds: 300,
      keyterms: ['Landi', 'Digitec', 'Garten'],
    })
    expect(grant).toHaveBeenCalledTimes(1)
    expect(manager.query).toHaveBeenCalledWith(VOICE_LOCK_SQL)
    expect(usage.reserve).toHaveBeenCalledWith(manager, {
      workspaceId: WS,
      userId: USER,
      seconds: 300,
      now: NOW,
    })
  })

  it('ohne Schlüssel: 503 DICTATION_VOICE_DISABLED, ohne Aufruf', async () => {
    const { service, grant, usage } = setup({ enabled: false })
    const error = await httpError(service.issueToken(ctx()))
    expect(error.status).toBe(503)
    expect(error.body.code).toBe('DICTATION_VOICE_DISABLED')
    expect(grant).not.toHaveBeenCalled()
    expect(usage.reserve).not.toHaveBeenCalled()
  })

  it('VIEWER: 403, ohne Reservierung', async () => {
    const { service, usage, grant } = setup({ role: 'VIEWER' })
    const error = await httpError(service.issueToken(ctx()))
    expect(error.status).toBe(403)
    expect(usage.reserve).not.toHaveBeenCalled()
    expect(grant).not.toHaveBeenCalled()
  })

  it('nimmt den kleineren Wert aus Grenze und Rest des Tages', async () => {
    const { service, usage } = setup({ used: 3600 - 125 })
    const token = await service.issueToken(ctx())
    expect(token.maxSeconds).toBe(125)
    expect(usage.reserve).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ seconds: 125 }),
    )
  })

  it('Rest unter 10 s: 429 DICTATION_VOICE_DAILY_LIMIT mit den Minuten', async () => {
    const { service, usage, grant } = setup({ used: 3600 - 9 })
    const error = await httpError(service.issueToken(ctx()))
    expect(error.status).toBe(429)
    expect(error.body.code).toBe('DICTATION_VOICE_DAILY_LIMIT')
    expect(error.body.message).toMatch(/60 Minuten/)
    expect(usage.reserve).not.toHaveBeenCalled()
    expect(grant).not.toHaveBeenCalled()
  })

  it('0 Minuten am Tag sperren das Mikrofon', async () => {
    const { service } = setup({ env: { DICTATION_VOICE_DAILY_MINUTES: '0' } })
    expect((await httpError(service.issueToken(ctx()))).body.code).toBe(
      'DICTATION_VOICE_DAILY_LIMIT',
    )
  })

  it.each([
    ['REJECTED', /Rolle Member/],
    ['HTTP', /keinen Token/],
    ['TIMEOUT', /nicht rechtzeitig/],
    ['NETWORK', /nicht erreichbar/],
    ['INVALID_RESPONSE', /unerwartete Antwort/],
  ] as const)(
    'Deepgram-Fehler %s → 502, Reservierung auf 0, Log ohne Schlüssel und Stichwörter',
    async (failure, message) => {
      const { service, usage } = setup({
        shops: ['Geheimladen'],
        grant: async () => {
          throw new DeepgramGrantError(failure, failure === 'REJECTED' ? 401 : undefined)
        },
      })
      const error = await httpError(service.issueToken(ctx()))
      expect(error.status).toBe(502)
      expect(error.body.code).toBe('DICTATION_VOICE_UPSTREAM')
      expect(error.body.message).toMatch(message)
      expect(JSON.stringify(error.body).includes(FAKE_KEY)).toBe(false)
      expect(usage.release).toHaveBeenCalledWith(expect.anything(), SESSION)
      const logged = JSON.stringify(warn.mock.calls)
      expect(logged.includes(FAKE_KEY)).toBe(false)
      expect(logged.includes('Geheimladen')).toBe(false)
    },
  )

  it('lässt die Testfalle als sie selbst durch und gibt die Reservierung frei', async () => {
    const { service, usage } = setup({
      grant: async () => {
        throw new VoiceNetworkBlockedError()
      },
    })
    await expect(service.issueToken(ctx())).rejects.toBeInstanceOf(VoiceNetworkBlockedError)
    expect(usage.release).toHaveBeenCalledTimes(1)
  })

  it(`bremst nach ${VOICE_TOKENS_PER_MINUTE} Token pro Person und Minute`, async () => {
    const { service, grant, clock } = setup()
    for (let i = 0; i < VOICE_TOKENS_PER_MINUTE; i++) await service.issueToken(ctx())

    const blocked = await httpError(service.issueToken(ctx()))
    expect(blocked.status).toBe(429)
    expect(blocked.body.code).toBe('DICTATION_VOICE_RATE_LIMIT')
    expect(grant).toHaveBeenCalledTimes(VOICE_TOKENS_PER_MINUTE)

    // Andere Person ist nicht betroffen.
    await expect(service.issueToken(ctx('andere'))).resolves.toBeDefined()

    // Nach einer Minute geht es wieder.
    clock.now.mockReturnValue(new Date(NOW.getTime() + 60_000))
    await expect(service.issueToken(ctx())).resolves.toBeDefined()
  })
})

describe('DictationVoiceService.reportUsage', () => {
  it('reicht die Meldung mit Person und Uhr weiter', async () => {
    const { service, usage } = setup()
    await service.reportUsage(ctx(), { sessionId: SESSION, seconds: 42 })
    expect(usage.report).toHaveBeenCalledWith(expect.anything(), {
      sessionId: SESSION,
      userId: USER,
      seconds: 42,
      now: NOW,
    })
  })

  it('unbekannte oder fremde Sitzung: 404 DICTATION_VOICE_SESSION_UNKNOWN', async () => {
    const { service, usage } = setup()
    usage.report.mockResolvedValueOnce('UNKNOWN' as never)
    const error = await httpError(service.reportUsage(ctx(), { sessionId: SESSION, seconds: 1 }))
    expect(error.status).toBe(404)
    expect(error.body.code).toBe('DICTATION_VOICE_SESSION_UNKNOWN')
  })

  it('eine spätere Meldung ändert nichts und ist kein Fehler', async () => {
    const { service, usage } = setup()
    usage.report.mockResolvedValueOnce('IGNORED' as never)
    await expect(
      service.reportUsage(ctx(), { sessionId: SESSION, seconds: 1 }),
    ).resolves.toBeUndefined()
  })
})
