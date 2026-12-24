import {
  DICTATION_DEFAULT_DAILY_LIMIT,
  DICTATION_MODELS,
  DICTATION_VOICE_DEFAULT_DAILY_MINUTES,
  DICTATION_VOICE_DEFAULT_MAX_SECONDS,
  VOICE_MAX_SECONDS_LIMIT,
  resolveAutomationLimits,
  type AutomationLimits,
  type DictationModel,
} from '@planner/shared'
import { z } from 'zod'

/**
 * Vollstaendige Beschreibung der Laufzeitkonfiguration.
 *
 * Wird beim Start EINMAL geprueft und schlaegt bei fehlenden Werten sofort
 * fehl. Kein `process.env`-Zugriff irgendwo sonst im Code — sonst faellt eine
 * fehlende Variable erst auf, wenn der betroffene Codepfad zufaellig laeuft.
 */

/** Dauerangaben wie `15m`, `30d`, `12h`, `900s` oder eine reine Sekundenzahl. */
const duration = z
  .string()
  .regex(/^\d+(?:ms|s|m|h|d)?$/, 'Erwartet wird z.B. 15m, 30d, 12h, 900s oder 900')

const rawSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // Bewusst NICHT `PORT`: den setzen Entwicklungswerkzeuge und
  // Hosting-Umgebungen ungefragt, was die API auf den Port des
  // Vite-Servers gezogen hat.
  // 0 ist zulaessig und bedeutet "beliebiger freier Port" - genau das
  // brauchen die Integrationstests, damit parallele Laeufe sich nicht
  // gegenseitig den Port wegnehmen.
  API_PORT: z.coerce.number().int().min(0).max(65535).default(3000),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL ist erforderlich'),

  PUBLIC_BASE_URL: z
    .string()
    .min(1)
    .refine(
      (v) => /^https?:\/\//.test(v),
      'PUBLIC_BASE_URL muss mit http:// oder https:// beginnen',
    ),

  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET muss mindestens 16 Zeichen haben'),
  JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET muss mindestens 16 Zeichen haben'),
  ACCESS_TOKEN_TTL: duration.default('15m'),
  REFRESH_TOKEN_TTL: duration.default('30d'),
  INVITATION_TTL: duration.default('7d'),

  VAPID_PUBLIC_KEY: z.string().default(''),
  VAPID_PRIVATE_KEY: z.string().default(''),
  VAPID_SUBJECT: z.string().default(''),

  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().positive().max(65535).default(587),
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),
  SMTP_FROM: z.string().default(''),

  /**
   * Verzeichnis des gebauten Frontends. Gesetzt (im Container), liefert das
   * Backend die PWA unter derselben Herkunft wie die API aus. Leer (in der
   * Entwicklung) bleibt es reine API; das Frontend kommt dann von Vite.
   */
  FRONTEND_DIR: z.string().trim().default(''),

  UPLOAD_DIR: z.string().default('./uploads'),
  MAX_UPLOAD_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(25 * 1024 * 1024),

  TRASH_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
  /**
   * Hintergrundarbeit (pg-boss): Dispatcher, Kehrbesen, Zeitauslöser.
   * `false` schaltet die Warteschlange ab — die Integrationstests rufen den
   * Dispatcher direkt auf, statt auf einen Arbeiter zu warten.
   */
  JOBS_ENABLED: z.enum(['true', 'false']).default('true'),

  /**
   * Diktat-Erfassung (Claude). Leer = ausgeschaltet. Der Schlüssel wird nur
   * hier gelesen und verlässt den Server nie; kein anderer Code liest
   * `process.env.ANTHROPIC_*`.
   */
  ANTHROPIC_API_KEY: z.string().trim().default(''),
  /** Nur getestete Modelle; ein anderes scheitert beim Start. */
  DICTATION_MODEL: z.enum(DICTATION_MODELS).default('claude-sonnet-5-5'),
  /** Höchstens so viele Diktate pro Tag, für die ganze Installation. 0 sperrt. */
  DICTATION_DAILY_LIMIT: z.coerce
    .number()
    .int()
    .min(0)
    .max(1000)
    .default(DICTATION_DEFAULT_DAILY_LIMIT),

  /**
   * Diktat mit Mikrofon (Deepgram; `docs/spec-diktat-stimme.md`). Leer =
   * kein Mikrofon-Knopf. Der Schlüssel wird nur hier gelesen und verlässt den
   * Server nie; das Gerät bekommt nur kurzlebige Token
   * (`src/dictation/voice/`). Er braucht bei Deepgram die Rolle Member.
   */
  DEEPGRAM_API_KEY: z.string().trim().default(''),
  /** Höchstens so lange eine Aufnahme, in Sekunden. */
  DICTATION_VOICE_MAX_SECONDS: z.coerce
    .number()
    .int()
    .min(30)
    .max(VOICE_MAX_SECONDS_LIMIT)
    .default(DICTATION_VOICE_DEFAULT_MAX_SECONDS),
  /** Höchstens so viele Minuten pro Zürcher Tag, ganze Installation. 0 sperrt das Mikrofon. */
  DICTATION_VOICE_DAILY_MINUTES: z.coerce
    .number()
    .int()
    .min(0)
    .max(1440)
    .default(DICTATION_VOICE_DEFAULT_DAILY_MINUTES),

  /**
   * Ortssuche beim Anlegen eines Orts (OpenStreetMap: Photon, Rückfall
   * Nominatim; `docs/spec-ortssuche.md`). Ohne Schlüssel; es geht nur der
   * getippte Suchtext an den Dienst. `false` schaltet sie ab (dann tippt man
   * Name und Adresse selbst).
   */
  PLACE_SEARCH_ENABLED: z.enum(['true', 'false']).default('true'),
})

export type RawEnv = z.infer<typeof rawSchema>

export interface AppConfig {
  nodeEnv: RawEnv['NODE_ENV']
  isProduction: boolean
  isTest: boolean
  port: number
  publicBaseUrl: string

  database: { url: string }

  auth: {
    accessSecret: string
    refreshSecret: string
    accessTokenTtl: string
    refreshTokenTtl: string
    invitationTtl: string
  }

  /** Web-Push ist nur nutzbar, wenn beide VAPID-Schluessel gesetzt sind. */
  push: { enabled: boolean; publicKey: string; privateKey: string; subject: string }

  /**
   * E-Mail bleibt deaktiviert, solange kein SMTP-Host konfiguriert ist.
   * Der Kanal existiert als Schnittstelle, es steht aber kein Zugang bereit.
   */
  mail: {
    enabled: boolean
    host: string
    port: number
    user: string
    password: string
    from: string
  }

  /** Gebautes Frontend; leer = nur API (Entwicklung mit Vite). */
  frontendDir: string

  uploads: { dir: string; maxBytes: number }
  trash: { retentionDays: number }
  automation: AutomationLimits
  jobs: { enabled: boolean }
  /** Ortssuche über OpenStreetMap (ohne Schlüssel). */
  placeSearch: { enabled: boolean }

  /** Diktat-Erfassung: nur mit Schlüssel aktiv. Der Schlüssel verlässt den Server nie. */
  dictation: {
    enabled: boolean
    apiKey: string
    model: DictationModel
    dailyLimit: number
    /** Diktat mit Mikrofon (Deepgram): nur mit Schlüssel aktiv, unabhängig vom Aufteilen. */
    voice: {
      enabled: boolean
      apiKey: string
      /** Höchstdauer einer Aufnahme in Sekunden. */
      maxSeconds: number
      /** Tageskontingent der Installation in Sekunden (Zürcher Tag). */
      dailySeconds: number
    }
  }
}

/** In Produktion nicht erlaubte Platzhalterwerte aus `.env.example`. */
const PLACEHOLDER_SECRETS = new Set([
  'dev-only-access-secret-bitte-ersetzen',
  'dev-only-refresh-secret-bitte-ersetzen',
])

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = rawSchema.safeParse(env)

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(Wurzel)'}: ${i.message}`)
      .join('\n')
    throw new Error(`Ungültige Konfiguration:\n${details}`)
  }

  const e = parsed.data
  const isProduction = e.NODE_ENV === 'production'

  if (isProduction) {
    for (const [name, value] of [
      ['JWT_ACCESS_SECRET', e.JWT_ACCESS_SECRET],
      ['JWT_REFRESH_SECRET', e.JWT_REFRESH_SECRET],
    ] as const) {
      if (PLACEHOLDER_SECRETS.has(value)) {
        throw new Error(`${name} trägt noch den Beispielwert — in Produktion nicht zulässig.`)
      }
    }
    if (e.JWT_ACCESS_SECRET === e.JWT_REFRESH_SECRET) {
      throw new Error('JWT_ACCESS_SECRET und JWT_REFRESH_SECRET müssen unterschiedlich sein.')
    }
    if (!e.PUBLIC_BASE_URL.startsWith('https://')) {
      throw new Error(
        'PUBLIC_BASE_URL muss in Produktion https:// sein — Web-Push und die ' +
          'PWA-Installation funktionieren ohne TLS nicht.',
      )
    }
  }

  return {
    nodeEnv: e.NODE_ENV,
    isProduction,
    isTest: e.NODE_ENV === 'test',
    port: e.API_PORT,
    publicBaseUrl: e.PUBLIC_BASE_URL.replace(/\/+$/, ''),

    database: { url: e.DATABASE_URL },

    auth: {
      accessSecret: e.JWT_ACCESS_SECRET,
      refreshSecret: e.JWT_REFRESH_SECRET,
      accessTokenTtl: e.ACCESS_TOKEN_TTL,
      refreshTokenTtl: e.REFRESH_TOKEN_TTL,
      invitationTtl: e.INVITATION_TTL,
    },

    push: {
      enabled: e.VAPID_PUBLIC_KEY !== '' && e.VAPID_PRIVATE_KEY !== '',
      publicKey: e.VAPID_PUBLIC_KEY,
      privateKey: e.VAPID_PRIVATE_KEY,
      subject: e.VAPID_SUBJECT,
    },

    mail: {
      enabled: e.SMTP_HOST !== '',
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      user: e.SMTP_USER,
      password: e.SMTP_PASSWORD,
      from: e.SMTP_FROM,
    },

    frontendDir: e.FRONTEND_DIR,

    uploads: { dir: e.UPLOAD_DIR, maxBytes: e.MAX_UPLOAD_BYTES },
    trash: { retentionDays: e.TRASH_RETENTION_DAYS },
    automation: resolveAutomationLimits(env as Record<string, string | undefined>),
    jobs: { enabled: e.JOBS_ENABLED === 'true' },
    placeSearch: { enabled: e.PLACE_SEARCH_ENABLED === 'true' },

    dictation: {
      enabled: e.ANTHROPIC_API_KEY !== '',
      apiKey: e.ANTHROPIC_API_KEY,
      model: e.DICTATION_MODEL,
      dailyLimit: e.DICTATION_DAILY_LIMIT,
      voice: {
        enabled: e.DEEPGRAM_API_KEY !== '',
        apiKey: e.DEEPGRAM_API_KEY,
        maxSeconds: e.DICTATION_VOICE_MAX_SECONDS,
        dailySeconds: e.DICTATION_VOICE_DAILY_MINUTES * 60,
      },
    },
  }
}

export const CONFIG = Symbol('APP_CONFIG')
