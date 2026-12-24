import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * Die gespeicherte Ansicht je Bereich.
 *
 * Das Modul liest den Speicher beim Laden — deshalb wird es für jeden Fall
 * frisch geladen, nachdem ein Ersatz für `window.localStorage` gesetzt ist.
 * Die Tests laufen ohne Browser.
 */
async function ladeMit(stored: Record<string, unknown>, schmal = false) {
  const values = new Map<string, string>([['planner.ansicht', JSON.stringify(stored)]])
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
    matchMedia: () => ({ matches: schmal }),
  })
  vi.resetModules()
  const { useViewPreference } = await import('./useViewPreference')
  return useViewPreference()
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useViewPreference', () => {
  it('fuehrt ein gespeichertes „planen" in den Kalender', async () => {
    // „Planen" ist im Aufgaben-Kalender aufgegangen. Wer zuletzt dort war,
    // soll nicht ploetzlich in der Liste landen.
    const preference = await ladeMit({ aufgaben: 'planen', termine: 'kalender' })
    expect(preference.viewOf('aufgaben')).toBe('kalender')
    expect(preference.routeNameFor('aufgaben')).toBe('aufgaben-kalender')
  })

  it('behaelt eine gueltige Ansicht', async () => {
    const preference = await ladeMit({ aufgaben: 'kanban' })
    expect(preference.viewOf('aufgaben')).toBe('kanban')
  })

  it('verwirft, was es nicht mehr gibt, zugunsten der Vorgabe', async () => {
    const preference = await ladeMit({ version: 2, aufgaben: 'gibtesnicht', termine: 'kanban' })
    expect(preference.viewOf('aufgaben')).toBe('liste')
    expect(preference.viewOf('termine')).toBe('kalender')
  })

  it('merkt sich „planen" nicht mehr', async () => {
    const preference = await ladeMit({})
    preference.remember('aufgaben', 'planen' as never)
    expect(preference.viewOf('aufgaben')).toBe('liste')
  })
})

describe('Terminliste (12.2026)', () => {
  it('beginnt am Handy mit der Liste, am Computer mit dem Kalender', async () => {
    expect((await ladeMit({}, true)).viewOf('termine')).toBe('liste')
    expect((await ladeMit({}, false)).viewOf('termine')).toBe('kalender')
  })

  it('uebergeht ein altes „kalender" der Termine — damals gab es nichts zu waehlen', async () => {
    // Fassung 1 schrieb bei jedem Besuch `termine: "kalender"`; das ist keine
    // Wahl und darf die Liste am Handy nicht verdraengen.
    const handy = await ladeMit({ aufgaben: 'kanban', termine: 'kalender' }, true)
    expect(handy.viewOf('termine')).toBe('liste')
    // Die Wahl bei den Aufgaben bleibt gespeichert; am Handy gibt es das
    // Kanban aber nicht (24.12.2026), dort gilt die Liste.
    expect(handy.viewOf('aufgaben')).toBe('liste')
  })

  it('behaelt eine Wahl aus Fassung 2 — auch den Kalender am Handy', async () => {
    const handy = await ladeMit({ version: 2, termine: 'kalender' }, true)
    expect(handy.viewOf('termine')).toBe('kalender')
    const computer = await ladeMit({ version: 2, termine: 'liste' }, false)
    expect(computer.viewOf('termine')).toBe('liste')
  })

  it('merkt sich die Wahl', async () => {
    const preference = await ladeMit({}, true)
    preference.remember('termine', 'kalender')
    expect(preference.routeNameFor('termine')).toBe('termine-kalender')
  })
})

describe('Kein Kanban am Handy (24.12.2026)', () => {
  it('führt ein gemerktes Kanban am Handy in die Liste, am Computer bleibt es', async () => {
    const handy = await ladeMit({ version: 2, aufgaben: 'kanban' }, true)
    expect(handy.viewOf('aufgaben')).toBe('liste')
    expect(handy.routeNameFor('aufgaben')).toBe('aufgaben-liste')
    const computer = await ladeMit({ version: 2, aufgaben: 'kanban' }, false)
    expect(computer.routeNameFor('aufgaben')).toBe('aufgaben-kanban')
  })

  it('behält den Kalender der Aufgaben am Handy', async () => {
    const handy = await ladeMit({ version: 2, aufgaben: 'kalender' }, true)
    expect(handy.routeNameFor('aufgaben')).toBe('aufgaben-kalender')
  })
})

describe('Kanban bleibt gemerkt (24.12.2026)', () => {
  it('überschreibt ein gemerktes Kanban nicht mit der Liste der Umleitung am Handy', async () => {
    const preference = await ladeMit({ version: 2, aufgaben: 'kanban' }, true)
    preference.remember('aufgaben', 'liste')
    vi.stubGlobal('window', { ...window, matchMedia: () => ({ matches: false }) })
    expect(preference.routeNameFor('aufgaben')).toBe('aufgaben-kanban')
  })

  it('merkt sich am Handy eine andere Ansicht trotzdem', async () => {
    const preference = await ladeMit({ version: 2, aufgaben: 'kanban' }, true)
    preference.remember('aufgaben', 'kalender')
    expect(preference.routeNameFor('aufgaben')).toBe('aufgaben-kalender')
  })
})
