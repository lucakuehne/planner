import { describe, expect, it } from 'vitest'
import { KEYBOARD_MIN_INSET_PX, keyboardLikelyUp } from './useKeyboardInset'

describe('keyboardLikelyUp', () => {
  it('ein paar Pixel (Zoom, Bildlaufleiste, Rundung bei 125 %) sind keine Tastatur', () => {
    expect(keyboardLikelyUp(0)).toBe(false)
    expect(keyboardLikelyUp(1)).toBe(false)
    expect(keyboardLikelyUp(17)).toBe(false)
    expect(keyboardLikelyUp(KEYBOARD_MIN_INSET_PX)).toBe(false)
  })

  it('eine Bildschirmtastatur ist deutlich höher', () => {
    expect(keyboardLikelyUp(KEYBOARD_MIN_INSET_PX + 1)).toBe(true)
    expect(keyboardLikelyUp(320)).toBe(true)
  })
})
