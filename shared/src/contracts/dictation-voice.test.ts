import { describe, expect, it } from 'vitest'
import {
  VOICE_KEYTERM_MAX_COUNT,
  dictationVoiceTokenSchema,
  dictationVoiceUsageRequestSchema,
} from './dictation-voice.js'

const SESSION = '0b6f6c1e-8a4f-4d5e-9c3b-2a1d0e9f8c7b'

describe('dictationVoiceTokenSchema', () => {
  const token = {
    accessToken: 'jwt.erfunden',
    expiresIn: 60,
    sessionId: SESSION,
    maxSeconds: 300,
    keyterms: ['Landi', 'Digitec'],
  }

  it('nimmt eine gültige Antwort', () => {
    expect(dictationVoiceTokenSchema.parse(token)).toEqual(token)
  })

  it(`lehnt mehr als ${VOICE_KEYTERM_MAX_COUNT} Stichwörter ab`, () => {
    const many = Array.from({ length: VOICE_KEYTERM_MAX_COUNT + 1 }, (_, i) => `Laden ${i}`)
    expect(dictationVoiceTokenSchema.safeParse({ ...token, keyterms: many }).success).toBe(false)
    expect(dictationVoiceTokenSchema.safeParse({ ...token, keyterms: many.slice(1) }).success).toBe(
      true,
    )
  })

  it('verlangt maxSeconds ≥ 1 und eine uuid', () => {
    expect(dictationVoiceTokenSchema.safeParse({ ...token, maxSeconds: 0 }).success).toBe(false)
    expect(dictationVoiceTokenSchema.safeParse({ ...token, sessionId: 'x' }).success).toBe(false)
  })
})

describe('dictationVoiceUsageRequestSchema', () => {
  it.each([
    [0, true],
    [300, true],
    [3630, true],
    [3631, false],
    [-1, false],
    [1.5, false],
  ])('seconds = %s → %s', (seconds, ok) => {
    expect(
      dictationVoiceUsageRequestSchema.safeParse({ sessionId: SESSION, seconds }).success,
    ).toBe(ok)
  })
})
