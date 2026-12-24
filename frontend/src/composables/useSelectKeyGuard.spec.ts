import { describe, expect, it } from 'vitest'
import { useSelectKeyGuard } from './useSelectKeyGuard'

/** Drückt eine Taste; `true`, wenn sie beim Auswahlfeld ankommt. */
function press(guard: ReturnType<typeof useSelectKeyGuard>, key: string, altKey = false): boolean {
  let arrives = true
  const event = {
    key,
    altKey,
    ctrlKey: false,
    metaKey: false,
    preventDefault: () => (arrives = false),
  }
  guard.listeners.keydown(event as unknown as KeyboardEvent)
  return arrives
}

describe('useSelectKeyGuard', () => {
  it('schluckt geschlossen, was den Wert wechselte', () => {
    const guard = useSelectKeyGuard()
    for (const key of ['ArrowDown', 'ArrowUp', 'End', 'a', '1']) {
      expect(press(guard, key), key).toBe(false)
    }
    expect(press(guard, 'Tab')).toBe(true)
  })

  it('lässt geöffnet alles durch, bis gewählt oder geschlossen ist', () => {
    const guard = useSelectKeyGuard()
    for (const open of [
      () => press(guard, 'ArrowDown', true),
      () => press(guard, ' '),
      () => guard.listeners.pointerdown(),
    ]) {
      open()
      expect(press(guard, 'ArrowDown')).toBe(true)
      guard.closed()
      expect(press(guard, 'ArrowDown')).toBe(false)
    }
    press(guard, 'F4')
    press(guard, 'Escape')
    expect(press(guard, 'ArrowDown')).toBe(false)
  })
})
