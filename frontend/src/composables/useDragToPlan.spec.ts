import type { PlainDate, TaskDto } from '@planner/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { blockForSlot, snapMinutes, useDragToPlan } from './useDragToPlan'

/**
 * Was beim Abwurf einer Aufgabe in eine Stunde entsteht.
 *
 * Geprüft wird die Rechnung, nicht die Geste — die braucht einen Browser.
 * Die Zeiten sind Europe/Zurich; im Dezember gilt UTC+1.
 */
const DAY = '2026-12-02' as PlainDate

describe('snapMinutes', () => {
  it('rundet auf die Viertelstunde', () => {
    expect(snapMinutes(9 * 60 + 7)).toBe(9 * 60)
    expect(snapMinutes(9 * 60 + 8)).toBe(9 * 60 + 15)
  })

  it('bleibt im Tag und laesst unten eine Viertelstunde stehen', () => {
    expect(snapMinutes(-20)).toBe(0)
    // Ganz unten losgelassen waere sonst 24:00 — ein Block ohne Dauer.
    expect(snapMinutes(1440)).toBe(1440 - 15)
  })
})

describe('blockForSlot', () => {
  it('nimmt die geschaetzte Dauer', () => {
    expect(blockForSlot({ estimatedDurationMinutes: 90 }, { date: DAY, minutes: 9 * 60 })).toEqual({
      startsAt: '2026-12-02T08:00:00.000Z',
      endsAt: '2026-12-02T09:30:00.000Z',
    })
  })

  it('gibt ohne Schaetzung eine Stunde', () => {
    for (const estimatedDurationMinutes of [null, 0]) {
      expect(blockForSlot({ estimatedDurationMinutes }, { date: DAY, minutes: 14 * 60 })).toEqual({
        startsAt: '2026-12-02T13:00:00.000Z',
        endsAt: '2026-12-02T14:00:00.000Z',
      })
    }
  })

  it('kappt am Tagesende', () => {
    expect(
      blockForSlot({ estimatedDurationMinutes: 180 }, { date: DAY, minutes: 23 * 60 }),
    ).toEqual({ startsAt: '2026-12-02T22:00:00.000Z', endsAt: '2026-12-02T23:00:00.000Z' })
  })

  it('laesst am kurzen Tag der Zeitumstellung den Block im Tag', () => {
    // 29.3.2026 hat 23 Stunden. Die unterste Rasterstunde laege sonst hinter
    // dem Tagesende, und der Block haette eine negative Dauer.
    const block = blockForSlot(
      { estimatedDurationMinutes: 60 },
      { date: '2026-03-29' as PlainDate, minutes: 23 * 60 + 45 },
    )
    expect(block.endsAt).toBe('2026-03-29T22:00:00.000Z')
    expect(new Date(block.startsAt).getTime()).toBeLessThan(new Date(block.endsAt).getTime())
  })
})

/**
 * Die Geste selbst, mit nachgebautem Fenster statt Browser — es zählt nur,
 * wann ein Klick die Aufgabe noch öffnen darf und wann nicht.
 */
describe('useDragToPlan — Klick und Zug', () => {
  const listeners = new Map<string, Set<(event: unknown) => void>>()
  const timers: Array<() => void> = []

  function fire(type: string, event: Record<string, unknown>): void {
    for (const listener of [...(listeners.get(type) ?? [])]) listener({ type, ...event })
  }

  function pointer(x: number, y: number) {
    return { pointerId: 1, clientX: x, clientY: y, cancelable: false }
  }

  beforeEach(() => {
    listeners.clear()
    timers.length = 0
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type)!.add(listener)
      },
      removeEventListener: (type: string, listener: (event: unknown) => void) => {
        listeners.get(type)?.delete(listener)
      },
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      setTimeout: (callback: () => void) => {
        timers.push(callback)
        return 0
      },
      getSelection: () => null,
      scrollBy: () => {},
      innerHeight: 800,
    })
    vi.stubGlobal('document', {
      body: { classList: { add: () => {}, remove: () => {} } },
      elementsFromPoint: () => [],
      elementFromPoint: () => null,
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function setup() {
    const onDrop = vi.fn()
    const scope = effectScope()
    const drag = scope.run(() => useDragToPlan({ onDrop }))!
    const task = { id: 't1', estimatedDurationMinutes: null } as TaskDto
    drag.start({ isPrimary: true, button: 0, ...pointer(100, 100) } as PointerEvent, task)
    return { drag, onDrop, scope }
  }

  function flushTimers(): void {
    for (const callback of timers.splice(0)) callback()
  }

  it('laesst einen Klick ohne Bewegung durch', () => {
    const { drag } = setup()
    fire('pointermove', pointer(102, 101))
    expect(drag.dragging.value).toBeNull()
    fire('pointerup', pointer(102, 101))
    expect(drag.consumeClick()).toBe(false)
  })

  it('verschluckt den Klick nach einem Zug', () => {
    const { drag } = setup()
    fire('pointermove', pointer(140, 100))
    expect(drag.dragging.value).not.toBeNull()
    fire('pointerup', pointer(102, 100))
    expect(drag.consumeClick()).toBe(true)
  })

  it('verschluckt nach Esc den Klick beim Loslassen', () => {
    // Sonst oeffnete das Loslassen ueber dem Eintrag die Aufgabe, obwohl man
    // gerade abgebrochen hat.
    const { drag, onDrop } = setup()
    fire('pointermove', pointer(140, 100))
    fire('keydown', { key: 'Escape' })
    expect(drag.dragging.value).toBeNull()
    fire('pointerup', pointer(102, 100))
    expect(onDrop).not.toHaveBeenCalled()
    expect(drag.consumeClick()).toBe(true)
  })

  it('oeffnet nach Esc und Loslassen den naechsten Klick wieder', () => {
    const { drag } = setup()
    fire('pointermove', pointer(140, 100))
    fire('keydown', { key: 'Escape' })
    fire('pointerup', pointer(102, 100))
    flushTimers()
    expect(drag.consumeClick()).toBe(false)
    // Und das Warten auf das Loslassen haengt nicht mehr am Fenster.
    expect(listeners.get('pointerup')?.size ?? 0).toBe(0)
  })

  it('laesst nach Esc vor der Schwelle den Klick durch', () => {
    const { drag } = setup()
    fire('keydown', { key: 'Escape' })
    fire('pointerup', pointer(100, 100))
    expect(drag.consumeClick()).toBe(false)
  })

  it('raeumt beim Verlassen der Ansicht alle Lauscher ab', () => {
    const { scope } = setup()
    fire('pointermove', pointer(140, 100))
    fire('keydown', { key: 'Escape' })
    scope.stop()
    for (const set of listeners.values()) expect(set.size).toBe(0)
  })
})
