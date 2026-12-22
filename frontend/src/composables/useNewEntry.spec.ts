import { afterEach, describe, expect, it, vi } from 'vitest'
import { RETIRED_KIND_KEYS } from '@/lib/new-entry'

/**
 * Der Zustand von «Neu erfassen» (`docs/spec-erfassen.md`, 5.3 und 20).
 *
 * Modulweit; jeder Test lädt das Modul frisch, damit Zähler und Zustand leer
 * sind. Ohne `window` (Node) gibt es keinen Speicher und kein breites
 * Layout; die Tests bauen beides bei Bedarf nach.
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

/** Ein Fenster mit Speicher und `matchMedia`: breit (ab `md`) oder schmal. */
function stubWindow(options: { wide: boolean; storage?: Storage }): void {
  vi.stubGlobal('window', {
    localStorage: options.storage ?? memoryStorage(),
    matchMedia: (query: string) => ({
      matches: query === '(min-width: 768px)' ? options.wide : false,
    }),
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('openNewEntry, breit (Fenster)', () => {
  it('öffnet ohne Angabe mit dem Diktat', async () => {
    stubWindow({ wide: true })
    const { useNewEntry, openNewEntry } = await load()
    openNewEntry()
    expect(useNewEntry().request.value).toMatchObject({ id: 1, kind: 'dictation', context: {} })
  })

  it('öffnet ein gezieltes Formular mit einer Kopie des Kontexts, ohne Navigation', async () => {
    stubWindow({ wide: true })
    const { useNewEntry, openNewEntry, configureNewEntry } = await load()
    const navigate = vi.fn()
    configureNewEntry({ navigate, dictationHasCards: () => false })
    const context = { tagId: 't1', day: '2026-12-10' }
    openNewEntry('event', context)
    const { request } = useNewEntry()
    expect(request.value).toEqual({ id: 1, kind: 'event', context, returnTo: null })
    expect(request.value?.context).not.toBe(context)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('zählt die Nummer bei jedem Öffnen hoch (frisches Formular)', async () => {
    stubWindow({ wide: true })
    const { useNewEntry, openNewEntry } = await load()
    openNewEntry('task')
    openNewEntry('manual')
    expect(useNewEntry().request.value).toMatchObject({ id: 2, kind: 'manual' })
  })

  it('schliesst: der Zustand ist danach leer', async () => {
    stubWindow({ wide: true })
    const { useNewEntry, openNewEntry, closeNewEntry } = await load()
    openNewEntry('item')
    closeNewEntry()
    expect(useNewEntry().request.value).toBeNull()
  })
})

describe('openNewEntry, schmal (Seite)', () => {
  it('navigiert zur Seite mit deutscher Abfrage, ohne Fenster', async () => {
    stubWindow({ wide: false })
    const { useNewEntry, openNewEntry, configureNewEntry } = await load()
    const navigate = vi.fn()
    configureNewEntry({ navigate, dictationHasCards: () => false })
    openNewEntry('event', { tagId: 't1', day: '2026-12-10' })
    expect(navigate).toHaveBeenCalledWith({
      name: 'erfassen',
      query: { art: 'termin', tag: 't1', datum: '2026-12-10' },
    })
    expect(useNewEntry().request.value).toBeNull()
  })

  it('ohne Angabe auf das Diktat', async () => {
    stubWindow({ wide: false })
    const { openNewEntry, configureNewEntry } = await load()
    const navigate = vi.fn()
    configureNewEntry({ navigate, dictationHasCards: () => false })
    openNewEntry()
    expect(navigate).toHaveBeenCalledWith({ name: 'erfassen', query: { art: 'diktat' } })
  })

  it('ohne Umgebung geschieht nichts, und nichts stürzt ab', async () => {
    stubWindow({ wide: false })
    const { useNewEntry, openNewEntry } = await load()
    expect(() => openNewEntry('task')).not.toThrow()
    expect(useNewEntry().request.value).toBeNull()
  })

  it('nach dem Abmelden der Umgebung ebenso', async () => {
    stubWindow({ wide: false })
    const { openNewEntry, configureNewEntry } = await load()
    const navigate = vi.fn()
    const unregister = configureNewEntry({ navigate, dictationHasCards: () => false })
    unregister()
    openNewEntry('task')
    expect(navigate).not.toHaveBeenCalled()
  })
})

describe('Runder Knopf', () => {
  it('öffnet immer das Diktat und liest den Kontext erst beim Tipp', async () => {
    stubWindow({ wide: false })
    const { openFromDefaults, registerEntryDefaults, configureNewEntry } = await load()
    const navigate = vi.fn()
    configureNewEntry({ navigate, dictationHasCards: () => false })
    let day = '2026-12-10'
    registerEntryDefaults(() => ({ day }))
    day = '2026-12-17'
    openFromDefaults()
    expect(navigate).toHaveBeenCalledWith({
      name: 'erfassen',
      query: { art: 'diktat', datum: '2026-12-17' },
    })
  })

  it('ohne Anmeldung das Diktat ohne Kontext', async () => {
    stubWindow({ wide: false })
    const { openFromDefaults, configureNewEntry } = await load()
    const navigate = vi.fn()
    configureNewEntry({ navigate, dictationHasCards: () => false })
    openFromDefaults()
    expect(navigate).toHaveBeenCalledWith({ name: 'erfassen', query: { art: 'diktat' } })
  })

  it('meldet nur die eigene Anmeldung ab', async () => {
    stubWindow({ wide: true })
    const { openFromDefaults, registerEntryDefaults, useNewEntry } = await load()
    const unregisterOld = registerEntryDefaults(() => ({ tagId: 'alt' }))
    registerEntryDefaults(() => ({ tagId: 'neu' }))
    unregisterOld()
    openFromDefaults()
    expect(useNewEntry().request.value).toMatchObject({
      kind: 'dictation',
      context: { tagId: 'neu' },
    })
  })
})

describe('Keine Erinnerung an die zuletzt genutzte Art', () => {
  it('eine früher gemerkte Art ändert nichts, und das Einrichten räumt sie weg', async () => {
    const storage = memoryStorage({
      'planner.neuErfassen.art': 'shipment',
      'planner.quickCapture.mode': 'item',
    })
    stubWindow({ wide: true, storage })
    const { useNewEntry, openNewEntry, configureNewEntry } = await load()
    configureNewEntry({ navigate: vi.fn(), dictationHasCards: () => false })
    for (const key of RETIRED_KIND_KEYS) expect(storage.getItem(key)).toBeNull()
    openNewEntry()
    expect(useNewEntry().request.value?.kind).toBe('dictation')
  })

  it('ohne window wird kein Fenster geöffnet, und nichts stürzt ab', async () => {
    const { useNewEntry, openNewEntry } = await load()
    expect(() => openNewEntry()).not.toThrow()
    expect(useNewEntry().request.value).toBeNull()
  })

  it('übersteht einen Speicher, dessen Eigenschaft schon beim Lesen wirft', async () => {
    const throwing = {
      matchMedia: (query: string) => ({ matches: query === '(min-width: 768px)' }),
    }
    Object.defineProperty(throwing, 'localStorage', {
      get() {
        throw new Error('SecurityError')
      },
    })
    vi.stubGlobal('window', throwing)
    const { useNewEntry, openNewEntry, configureNewEntry } = await load()
    expect(() =>
      configureNewEntry({ navigate: vi.fn(), dictationHasCards: () => false }),
    ).not.toThrow()
    openNewEntry()
    expect(useNewEntry().request.value?.kind).toBe('dictation')
  })
})
