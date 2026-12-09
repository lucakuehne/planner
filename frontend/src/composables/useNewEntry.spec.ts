import { afterEach, describe, expect, it, vi } from 'vitest'
import { LAST_KIND_KEY } from '@/lib/new-entry'

/**
 * Der Zustand des Fensters «Neu erfassen» (`docs/spec-plus-neu.md`, 4.2).
 *
 * Modulweit; jeder Test lädt das Modul frisch, damit Zähler und Zustand leer
 * sind. Ohne `window` (Node) gibt es keinen Speicher, «zuletzt» heisst dann
 * Aufgabe.
 */
async function load() {
  vi.resetModules()
  return import('./useNewEntry')
}

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial))
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => Array.from(data.keys())[index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useNewEntry', () => {
  it('öffnet mit der gewünschten Art und einer Kopie des Kontexts', async () => {
    const { useNewEntry, openNewEntry } = await load()
    const context = { tagId: 't1', day: '2026-12-10' }
    openNewEntry('event', context)
    const { request } = useNewEntry()
    expect(request.value).toEqual({ id: 1, kind: 'event', context })
    expect(request.value?.context).not.toBe(context)
  })

  it('zählt die Nummer bei jedem Öffnen hoch (frisches Formular)', async () => {
    const { useNewEntry, openNewEntry } = await load()
    openNewEntry('task')
    openNewEntry('task')
    expect(useNewEntry().request.value?.id).toBe(2)
  })

  it('schliesst: der Zustand ist danach leer', async () => {
    const { useNewEntry, openNewEntry, closeNewEntry } = await load()
    openNewEntry('item')
    closeNewEntry()
    expect(useNewEntry().request.value).toBeNull()
  })

  it('«zuletzt» ohne window heisst Aufgabe', async () => {
    const { useNewEntry, openNewEntry } = await load()
    openNewEntry('zuletzt')
    expect(useNewEntry().request.value?.kind).toBe('task')
  })

  it('«zuletzt» nimmt die gemerkte Art, `rememberKind` schreibt sie', async () => {
    const storage = memoryStorage({ [LAST_KIND_KEY]: 'shipment' })
    vi.stubGlobal('window', { localStorage: storage })
    const { useNewEntry, openNewEntry, rememberKind } = await load()
    openNewEntry('zuletzt')
    expect(useNewEntry().request.value?.kind).toBe('shipment')
    rememberKind('event')
    expect(storage.getItem(LAST_KIND_KEY)).toBe('event')
  })

  it('übersteht einen Speicher, dessen Eigenschaft schon beim Lesen wirft', async () => {
    const throwing = {}
    Object.defineProperty(throwing, 'localStorage', {
      get() {
        throw new Error('SecurityError')
      },
    })
    vi.stubGlobal('window', throwing)
    const { useNewEntry, openNewEntry, rememberKind } = await load()
    expect(() => rememberKind('item')).not.toThrow()
    openNewEntry('zuletzt')
    expect(useNewEntry().request.value?.kind).toBe('task')
  })
})
