import { describe, expect, it } from 'vitest'
import {
  canEnterRule,
  canTouchObject,
  descendForChild,
  enterRule,
  fromCascadeSnapshot,
  isThrottled,
  recordAction,
  startCascade,
  toCascadeSnapshot,
  type CascadeState,
} from './cascade.js'
import { DEFAULT_AUTOMATION_LIMITS } from './limits.js'

/**
 * Der Schleifen- und Kaskadenschutz.
 *
 * Zwei Fälle verlangt der Plan ausdrücklich als Test: der **Kaskadenabbruch
 * bei Tiefe 3** und der **Zyklus zweier Regeln**. Beide stehen unten, und
 * beide sind der Grund, warum es diese Datei gibt.
 */
const T0 = new Date('2026-09-23T10:00:00Z')

function nach(sekunden: number): Date {
  return new Date(T0.getTime() + sekunden * 1000)
}

function frisch(): CascadeState {
  return startCascade('kaskade-1', T0)
}

describe('Wiedereintritt', () => {
  /*
   * Der Zyklus zweier Regeln — wörtlich aus dem Plan.
   *
   * A löst B aus, B löst A aus. Keine der beiden ist für sich falsch; erst
   * zusammen bilden sie einen Kreis. Die Tiefengrenze allein würde ihn auch
   * fangen, aber erst nach drei Runden und mit drei überflüssigen Läufen.
   * Der Wiedereintritt bricht sofort ab und nennt den Grund.
   */
  it('bricht ab, sobald eine Regel zum zweiten Mal an der Reihe ist', () => {
    let state = frisch()

    expect(canEnterRule(state, 'regel-A', T0)).toBeNull()
    state = enterRule(state, 'regel-A')

    expect(canEnterRule(state, 'regel-B', T0)).toBeNull()
    state = enterRule(state, 'regel-B')

    const verweigert = canEnterRule(state, 'regel-A', T0)
    expect(verweigert?.code).toBe('REENTRY')
    expect(verweigert?.message).toMatch(/Kreis/)
  })

  // Die Sperre gilt je Auslösung, nicht für immer: eine Regel, die gestern
  // gelaufen ist, muss heute wieder laufen dürfen.
  it('lässt dieselbe Regel in einer anderen Kaskade wieder zu', () => {
    const gelaufen = enterRule(frisch(), 'regel-A')
    expect(canEnterRule(gelaufen, 'regel-A', T0)?.code).toBe('REENTRY')
    expect(canEnterRule(startCascade('kaskade-2', T0), 'regel-A', T0)).toBeNull()
  })
})

describe('Tiefe', () => {
  // Der zweite Fall aus dem Plan: eine Kette, in der jede Regel nur einmal
  // vorkommt, wird bei Tiefe 3 abgebrochen.
  it('bricht bei Tiefe 3 ab', () => {
    let state = frisch()
    for (const regel of ['a', 'b', 'c']) {
      expect(canEnterRule(state, regel, T0)).toBeNull()
      state = enterRule(state, regel)
    }
    expect(state.depth).toBe(DEFAULT_AUTOMATION_LIMITS.maxCascadeDepth)

    const verweigert = canEnterRule(state, 'd', T0)
    expect(verweigert?.code).toBe('DEPTH')
  })
})

describe('Aktionen und Berührungen', () => {
  it('lässt ein Objekt dreimal anfassen und dann nicht mehr', () => {
    let state = frisch()
    for (let i = 0; i < DEFAULT_AUTOMATION_LIMITS.maxObjectTouches; i++) {
      expect(canTouchObject(state, 'TASK', 'aufgabe-1', T0)).toBeNull()
      state = recordAction(state, 'TASK', 'aufgabe-1')
    }
    const verweigert = canTouchObject(state, 'TASK', 'aufgabe-1', T0)
    expect(verweigert?.code).toBe('OBJECT_TOUCHES')
  })

  // Die Grenze gilt je Objekt, nicht insgesamt: drei Regeln, die je eine
  // andere Aufgabe ändern, sind völlig in Ordnung.
  it('zählt je Objekt getrennt', () => {
    let state = frisch()
    for (let i = 0; i < 3; i++) state = recordAction(state, 'TASK', 'aufgabe-1')
    expect(canTouchObject(state, 'TASK', 'aufgabe-2', T0)).toBeNull()
    expect(canTouchObject(state, 'EVENT', 'aufgabe-1', T0)).toBeNull()
  })

  it('bricht bei zu vielen Aktionen insgesamt ab', () => {
    let state = frisch()
    for (let i = 0; i < DEFAULT_AUTOMATION_LIMITS.maxActionsPerCascade; i++) {
      state = recordAction(state, 'TASK', `aufgabe-${i}`)
    }
    expect(canTouchObject(state, 'TASK', 'noch-eine', T0)?.code).toBe('ACTIONS')
  })
})

describe('Wanduhr', () => {
  // Die Notbremse für alles, was die anderen vier nicht rechtzeitig merken.
  it('bricht nach dreissig Sekunden ab', () => {
    const state = frisch()
    expect(canEnterRule(state, 'a', nach(29))).toBeNull()
    expect(canEnterRule(state, 'a', nach(30))?.code).toBe('WALLCLOCK')
    expect(canTouchObject(state, 'TASK', 'x', nach(30))?.code).toBe('WALLCLOCK')
  })

  // Sie wiegt schwerer als der Wiedereintritt: läuft die Zeit ab, ist der
  // Grund die Zeit, nicht der Kreis.
  it('wird vor dem Wiedereintritt geprüft', () => {
    let state = frisch()
    state = enterRule(state, 'a')
    expect(canEnterRule(state, 'a', nach(31))?.code).toBe('WALLCLOCK')
  })
})

describe('Drosselung', () => {
  it('greift ab dem zehnten Lauf je Regel und Objekt', () => {
    expect(isThrottled(9)).toBe(false)
    expect(isThrottled(10)).toBe(true)
  })
})

describe('Unveränderlichkeit', () => {
  // Der Zustand wird weitergereicht, nicht verändert: ein Dispatcher, der
  // mehrere Regeln nebeneinander prüft, darf sich nicht selbst die Zählung
  // verstellen.
  it('lässt den übergebenen Zustand unangetastet', () => {
    const state = frisch()
    const nachher = recordAction(enterRule(state, 'a'), 'TASK', 'x')

    expect(state.depth).toBe(0)
    expect(state.ruleChain).toEqual([])
    expect(state.objectTouches).toEqual({})
    expect(nachher.depth).toBe(1)
    expect(nachher.actionsUsed).toBe(1)
  })
})

describe('Über die Jobgrenze', () => {
  it('überlebt den Weg durch die Datenbank unverändert', () => {
    const state = recordAction(enterRule(frisch(), 'a'), 'TASK', 'x')
    const zurueck = fromCascadeSnapshot(JSON.parse(JSON.stringify(toCascadeSnapshot(state))))
    expect(zurueck).toEqual(state)
  })

  // Geschwister sind keine Verschachtelung: die Tiefe wächst erst mit dem
  // Kind, nicht schon, weil eine zweite Regel dieselbe Änderung sieht.
  it('erhöht die Tiefe erst für das Kind', () => {
    const wurzel = frisch()
    const kind = descendForChild(wurzel, 'regel-A')
    expect(wurzel.depth).toBe(0)
    expect(kind.depth).toBe(1)
    expect(kind.ruleChain).toEqual(['regel-A'])
    expect(kind.cascadeId).toBe(wurzel.cascadeId)
  })

  it('lässt ein Kind die Regel seines Elternteils nicht noch einmal auslösen', () => {
    const kind = fromCascadeSnapshot(descendForChild(frisch(), 'regel-A'))
    expect(canEnterRule(kind, 'regel-A', T0)?.code).toBe('REENTRY')
  })
})
