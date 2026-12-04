import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * Die gespeicherte Ansicht je Bereich.
 *
 * Das Modul liest den Speicher beim Laden — deshalb wird es für jeden Fall
 * frisch geladen, nachdem ein Ersatz für `window.localStorage` gesetzt ist.
 * Die Tests laufen ohne Browser.
 */
async function ladeMit(stored: Record<string, unknown>) {
  const values = new Map<string, string>([['planner.ansicht', JSON.stringify(stored)]])
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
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
    const preference = await ladeMit({ aufgaben: 'gibtesnicht', termine: 'liste' })
    expect(preference.viewOf('aufgaben')).toBe('liste')
    expect(preference.viewOf('termine')).toBe('kalender')
  })

  it('merkt sich „planen" nicht mehr', async () => {
    const preference = await ladeMit({})
    preference.remember('aufgaben', 'planen' as never)
    expect(preference.viewOf('aufgaben')).toBe('liste')
  })
})
