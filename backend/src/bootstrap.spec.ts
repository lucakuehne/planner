import { describe, expect, it } from 'vitest'
import { contentSecurityDirectives } from './bootstrap'

/**
 * Die CSP gilt nur in Produktion; Dev und die API-Tests laufen ohne. Darum
 * hier die bedingte Freigabe für Deepgram (`docs/spec-diktat-stimme.md`):
 * ohne Schlüssel kein fremdes Ziel, mit Schlüssel genau die Live-Verbindung.
 */
describe('contentSecurityDirectives', () => {
  const withVoice = (enabled: boolean) => ({ dictation: { voice: { enabled } } })

  it('erlaubt ohne Deepgram-Schlüssel nur die eigene Herkunft', () => {
    expect(contentSecurityDirectives(withVoice(false)).connectSrc).toEqual(["'self'"])
  })

  it('erlaubt mit Schlüssel zusätzlich genau wss://api.deepgram.com', () => {
    expect(contentSecurityDirectives(withVoice(true)).connectSrc).toEqual([
      "'self'",
      'wss://api.deepgram.com',
    ])
  })

  it('lässt keine Skripte von fremden Herkünften zu', () => {
    expect(contentSecurityDirectives(withVoice(true)).scriptSrc).toEqual(["'self'"])
  })
})
