import { describe, expect, it } from 'vitest'
import { loadConfig } from './env'

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  PUBLIC_BASE_URL: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
} satisfies NodeJS.ProcessEnv

describe('loadConfig', () => {
  it('nimmt die Vorgabewerte, wenn nur das Pflichtminimum gesetzt ist', () => {
    const c = loadConfig({ ...base })
    expect(c.nodeEnv).toBe('development')
    expect(c.port).toBe(3000)
    expect(c.trash.retentionDays).toBe(30)
    expect(c.auth.accessTokenTtl).toBe('15m')
    // Ohne FRONTEND_DIR bleibt das Backend reine API (Entwicklung mit Vite).
    expect(c.frontendDir).toBe('')
  })

  it('meldet fehlende Pflichtwerte mit allen betroffenen Feldern auf einmal', () => {
    let message = ''
    try {
      loadConfig({})
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).toContain('DATABASE_URL')
    expect(message).toContain('JWT_ACCESS_SECRET')
    expect(message).toContain('JWT_REFRESH_SECRET')
  })

  it('lehnt zu kurze Geheimnisse ab', () => {
    expect(() => loadConfig({ ...base, JWT_ACCESS_SECRET: 'kurz' })).toThrow(/JWT_ACCESS_SECRET/)
  })

  it('deaktiviert E-Mail, solange kein SMTP-Host gesetzt ist', () => {
    expect(loadConfig({ ...base }).mail.enabled).toBe(false)
    expect(loadConfig({ ...base, SMTP_HOST: 'smtp.example.com' }).mail.enabled).toBe(true)
  })

  it('aktiviert Web-Push nur, wenn beide VAPID-Schluessel vorliegen', () => {
    expect(loadConfig({ ...base }).push.enabled).toBe(false)
    expect(loadConfig({ ...base, VAPID_PUBLIC_KEY: 'x' }).push.enabled).toBe(false)
    expect(
      loadConfig({ ...base, VAPID_PUBLIC_KEY: 'x', VAPID_PRIVATE_KEY: 'y' }).push.enabled,
    ).toBe(true)
  })

  it('entfernt einen abschliessenden Schraegstrich aus der Basis-URL', () => {
    expect(loadConfig({ ...base, PUBLIC_BASE_URL: 'http://x.test/' }).publicBaseUrl).toBe(
      'http://x.test',
    )
  })

  it('lehnt Dauerangaben in falschem Format ab', () => {
    expect(() => loadConfig({ ...base, ACCESS_TOKEN_TTL: 'fuenf Minuten' })).toThrow(
      /ACCESS_TOKEN_TTL/,
    )
    expect(loadConfig({ ...base, ACCESS_TOKEN_TTL: '900' }).auth.accessTokenTtl).toBe('900')
  })

  it('uebernimmt die Automatisierungs-Grenzwerte aus @planner/shared', () => {
    expect(loadConfig({ ...base }).automation.maxCascadeDepth).toBe(3)
    expect(loadConfig({ ...base, RULE_MAX_CASCADE_DEPTH: '5' }).automation.maxCascadeDepth).toBe(5)
  })

  it('schaltet die Ortssuche per PLACE_SEARCH_ENABLED (Vorgabe an)', () => {
    expect(loadConfig({ ...base }).placeSearch.enabled).toBe(true)
    expect(loadConfig({ ...base, PLACE_SEARCH_ENABLED: 'false' }).placeSearch.enabled).toBe(false)
    expect(() => loadConfig({ ...base, PLACE_SEARCH_ENABLED: 'ja' })).toThrow(
      /PLACE_SEARCH_ENABLED/,
    )
  })

  describe('Diktat-Erfassung', () => {
    // Erfunden; die echte .env liest dieser Test nie (loadConfig bekommt ein eigenes Objekt).
    const FAKE_KEY = 'sk-ant-test-nicht-echt'

    it('ist ohne Schlüssel deaktiviert', () => {
      const c = loadConfig({ ...base })
      expect(c.dictation.enabled).toBe(false)
      expect(c.dictation.apiKey).toBe('')
      expect(c.dictation.model).toBe('claude-sonnet-5-5')
      expect(c.dictation.dailyLimit).toBe(50)
      // Nur Leerraum zählt als leer.
      expect(loadConfig({ ...base, ANTHROPIC_API_KEY: '   ' }).dictation.enabled).toBe(false)
    })

    it('ist mit Schlüssel aktiv und übernimmt Modell und Tageslimit', () => {
      const c = loadConfig({
        ...base,
        ANTHROPIC_API_KEY: FAKE_KEY,
        DICTATION_MODEL: 'claude-sonnet-5-5',
        DICTATION_DAILY_LIMIT: '0',
      })
      expect(c.dictation.enabled).toBe(true)
      expect(c.dictation.apiKey).toBe(FAKE_KEY)
      expect(c.dictation.dailyLimit).toBe(0)
    })

    it('lehnt ein nicht getestetes Modell und ein unsinniges Tageslimit ab', () => {
      expect(() => loadConfig({ ...base, DICTATION_MODEL: 'claude-haiku-5-5' })).toThrow(
        /Ungültige Konfiguration[\s\S]*DICTATION_MODEL/,
      )
      expect(() => loadConfig({ ...base, DICTATION_DAILY_LIMIT: '1001' })).toThrow(
        /DICTATION_DAILY_LIMIT/,
      )
      expect(() => loadConfig({ ...base, DICTATION_DAILY_LIMIT: '-1' })).toThrow(
        /DICTATION_DAILY_LIMIT/,
      )
    })

    it('nennt den Schlüssel in keiner Fehlermeldung', () => {
      let message = ''
      try {
        loadConfig({ ...base, ANTHROPIC_API_KEY: FAKE_KEY, DICTATION_MODEL: 'erfunden' })
      } catch (e) {
        message = (e as Error).message
      }
      expect(message).toContain('DICTATION_MODEL')
      expect(message.includes(FAKE_KEY)).toBe(false)
    })
  })

  describe('Diktat mit Mikrofon (Deepgram)', () => {
    // Erfunden; die echte .env liest dieser Test nie.
    const FAKE_DEEPGRAM_KEY = 'dg-test-nicht-echt'

    it('ist ohne Schlüssel aus (auch bei nur Leerraum), mit Vorgaben 300 s und 60 min', () => {
      const c = loadConfig({ ...base })
      expect(c.dictation.voice).toEqual({
        enabled: false,
        apiKey: '',
        maxSeconds: 300,
        dailySeconds: 3600,
      })
      expect(loadConfig({ ...base, DEEPGRAM_API_KEY: '   ' }).dictation.voice.enabled).toBe(false)
    })

    it('ist mit Schlüssel aktiv und unabhängig vom Aufteilen', () => {
      const c = loadConfig({ ...base, DEEPGRAM_API_KEY: ` ${FAKE_DEEPGRAM_KEY} ` })
      expect(c.dictation.voice.enabled).toBe(true)
      expect(c.dictation.voice.apiKey === FAKE_DEEPGRAM_KEY).toBe(true)
      expect(c.dictation.enabled).toBe(false)
    })

    it('nimmt die Grenzen aus der Umgebung, 0 Minuten sperren', () => {
      const c = loadConfig({
        ...base,
        DICTATION_VOICE_MAX_SECONDS: '120',
        DICTATION_VOICE_DAILY_MINUTES: '0',
      })
      expect(c.dictation.voice.maxSeconds).toBe(120)
      expect(c.dictation.voice.dailySeconds).toBe(0)
      const edge = loadConfig({
        ...base,
        DICTATION_VOICE_MAX_SECONDS: '3600',
        DICTATION_VOICE_DAILY_MINUTES: '1440',
      })
      expect(edge.dictation.voice.maxSeconds).toBe(3600)
      expect(edge.dictation.voice.dailySeconds).toBe(86_400)
    })

    it.each([
      ['DICTATION_VOICE_MAX_SECONDS', '29'],
      ['DICTATION_VOICE_MAX_SECONDS', '3601'],
      ['DICTATION_VOICE_DAILY_MINUTES', '-1'],
      ['DICTATION_VOICE_DAILY_MINUTES', '1441'],
    ])('lehnt %s = %s ab', (name, value) => {
      expect(() => loadConfig({ ...base, [name]: value })).toThrow(new RegExp(name))
    })
  })

  describe('in Produktion', () => {
    const prod = { ...base, NODE_ENV: 'production', PUBLIC_BASE_URL: 'https://planner.test' }

    it('akzeptiert eine gueltige Produktionskonfiguration', () => {
      expect(loadConfig(prod).isProduction).toBe(true)
    })

    it('lehnt die Beispiel-Geheimnisse ab', () => {
      expect(() =>
        loadConfig({ ...prod, JWT_ACCESS_SECRET: 'dev-only-access-secret-bitte-ersetzen' }),
      ).toThrow(/Beispielwert/)
    })

    it('lehnt identische Zugriffs- und Erneuerungsgeheimnisse ab', () => {
      const same = 'c'.repeat(32)
      expect(() =>
        loadConfig({ ...prod, JWT_ACCESS_SECRET: same, JWT_REFRESH_SECRET: same }),
      ).toThrow(/unterschiedlich/)
    })

    it('verlangt HTTPS, weil Push und PWA sonst nicht funktionieren', () => {
      expect(() => loadConfig({ ...prod, PUBLIC_BASE_URL: 'http://planner.test' })).toThrow(/https/)
    })
  })
})
