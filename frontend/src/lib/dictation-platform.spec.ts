import { describe, expect, it } from 'vitest'
import {
  ariaShortcut,
  DICTATION_PLATFORM_HINTS,
  dictationHintFor,
  dictationPlatformOf,
  shortcutLabel,
  submitKeyModeOf,
  type DictationPlatform,
} from './dictation-platform'

/** Feste, erfundene User-Agents (nur der Aufbau entspricht den echten). */
const UA = {
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  ipadOld:
    'Mozilla/5.0 (iPad; CPU OS 12_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1 Mobile/15E148 Safari/604.1',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  android:
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  windowsEdge:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  chromeOs:
    'Mozilla/5.0 (X11; CrOS x86_64 15917.71.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
}

describe('dictationPlatformOf', () => {
  it('erkennt das iPhone', () => {
    expect(dictationPlatformOf({ userAgent: UA.iphone, maxTouchPoints: 5 })).toBe('IOS')
  })

  it('erkennt ein altes iPad an «iPad»', () => {
    expect(dictationPlatformOf({ userAgent: UA.ipadOld, maxTouchPoints: 5 })).toBe('IOS')
  })

  it('erkennt iPadOS, das sich als Mac meldet, an den Touch-Punkten', () => {
    expect(dictationPlatformOf({ userAgent: UA.mac, maxTouchPoints: 5 })).toBe('IOS')
  })

  it('ein Mac ohne Touch bleibt ein Mac', () => {
    expect(dictationPlatformOf({ userAgent: UA.mac, maxTouchPoints: 0 })).toBe('MAC')
    expect(dictationPlatformOf({ userAgent: UA.mac })).toBe('MAC')
  })

  it('erkennt Android, Windows und Linux', () => {
    expect(dictationPlatformOf({ userAgent: UA.android, maxTouchPoints: 5 })).toBe('ANDROID')
    expect(dictationPlatformOf({ userAgent: UA.windowsEdge, maxTouchPoints: 0 })).toBe('WINDOWS')
    expect(dictationPlatformOf({ userAgent: UA.linuxFirefox, maxTouchPoints: 0 })).toBe('OTHER')
  })

  it('ChromeOS ist OTHER', () => {
    expect(dictationPlatformOf({ userAgent: UA.chromeOs, maxTouchPoints: 0 })).toBe('OTHER')
  })

  it('userAgentData.platform gewinnt über einen widersprechenden User-Agent', () => {
    expect(dictationPlatformOf({ userAgent: UA.mac, userAgentData: { platform: 'Windows' } })).toBe(
      'WINDOWS',
    )
    expect(
      dictationPlatformOf({ userAgent: UA.windowsEdge, userAgentData: { platform: 'Chrome OS' } }),
    ).toBe('OTHER')
    expect(
      dictationPlatformOf({
        userAgent: UA.linuxFirefox,
        userAgentData: { platform: 'Android', mobile: true },
      }),
    ).toBe('ANDROID')
    expect(
      dictationPlatformOf({ userAgent: UA.windowsEdge, userAgentData: { platform: 'macOS' } }),
    ).toBe('MAC')
  })

  it('leeres userAgentData.platform zählt nicht', () => {
    expect(
      dictationPlatformOf({ userAgent: UA.windowsEdge, userAgentData: { platform: '' } }),
    ).toBe('WINDOWS')
    expect(dictationPlatformOf({ userAgent: UA.android, userAgentData: null })).toBe('ANDROID')
  })

  it('ohne navigator: OTHER', () => {
    expect(dictationPlatformOf(null)).toBe('OTHER')
    expect(dictationPlatformOf(undefined)).toBe('OTHER')
  })
})

describe('DICTATION_PLATFORM_HINTS', () => {
  const platforms: DictationPlatform[] = ['IOS', 'ANDROID', 'MAC', 'WINDOWS', 'OTHER']

  it('hat für jede Plattform einen Text, keinen mit Eszett', () => {
    for (const platform of platforms) {
      const hint = DICTATION_PLATFORM_HINTS[platform]
      expect(hint.length).toBeGreaterThan(10)
      expect(hint).not.toContain(String.fromCharCode(0xdf))
    }
  })

  it('nennt den Weg je Plattform', () => {
    expect(DICTATION_PLATFORM_HINTS.IOS).toContain('Deutsch (Schweiz)')
    expect(DICTATION_PLATFORM_HINTS.WINDOWS).toContain('Windows-Taste + H')
    expect(DICTATION_PLATFORM_HINTS.MAC).toContain('fn')
  })
})

describe('submitKeyModeOf', () => {
  it('nur Touch: die Eingabetaste teilt auf', () => {
    expect(submitKeyModeOf({ coarse: true, anyFine: false })).toBe('ENTER')
  })

  it('Touch mit Trackpad (iPad mit Tastatur): Strg/⌘ + Enter', () => {
    expect(submitKeyModeOf({ coarse: true, anyFine: true })).toBe('MOD_ENTER')
  })

  it('Maus: Strg/⌘ + Enter', () => {
    expect(submitKeyModeOf({ coarse: false, anyFine: true })).toBe('MOD_ENTER')
    expect(submitKeyModeOf({ coarse: false, anyFine: false })).toBe('MOD_ENTER')
  })
})

describe('shortcutLabel und ariaShortcut', () => {
  it('Apple-Tastatur (Mac, iPad mit Magic Keyboard): ⌘ + Enter, sonst Strg + Enter', () => {
    expect(shortcutLabel('MAC')).toBe('⌘ + Enter')
    expect(shortcutLabel('IOS')).toBe('⌘ + Enter')
    expect(shortcutLabel('WINDOWS')).toBe('Strg + Enter')
    expect(shortcutLabel('ANDROID')).toBe('Strg + Enter')
    expect(shortcutLabel('OTHER')).toBe('Strg + Enter')
  })

  it('aria-keyshortcuts passt dazu', () => {
    expect(ariaShortcut('MAC')).toBe('Meta+Enter')
    expect(ariaShortcut('IOS')).toBe('Meta+Enter')
    expect(ariaShortcut('WINDOWS')).toBe('Control+Enter')
    expect(ariaShortcut('OTHER')).toBe('Control+Enter')
  })
})

describe('dictationHintFor', () => {
  it('ohne Mikrofon nur der Weg des Geräts', () => {
    expect(dictationHintFor('WINDOWS', false)).toBe(DICTATION_PLATFORM_HINTS.WINDOWS)
  })

  it('mit bereitem Mikrofon zuerst der Knopf, dann kurz der Weg des Geräts', () => {
    expect(dictationHintFor('IOS', true)).toBe(
      'Tippe auf das Mikrofon und sprich alles in einem Zug. Oder: die Diktierfunktion der Tastatur.',
    )
    expect(dictationHintFor('WINDOWS', true)).toBe(
      'Klicke auf das Mikrofon und sprich alles in einem Zug. Oder: Windows-Taste + H.',
    )
    expect(dictationHintFor('MAC', true)).toMatch(/^Klicke auf das Mikrofon/)
    expect(dictationHintFor('ANDROID', true)).toMatch(/^Tippe auf das Mikrofon/)
  })

  it('mit gesperrtem Knopf nur der ausführliche Weg des Geräts', () => {
    expect(dictationHintFor('IOS', false)).toBe(DICTATION_PLATFORM_HINTS.IOS)
  })
})
