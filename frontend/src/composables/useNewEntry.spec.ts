import { afterEach, describe, expect, it, vi } from 'vitest'
import { LAST_KIND_KEY } from '@/lib/new-entry'

/**
 * Der Zustand von «Neu erfassen» (`docs/spec-erfassen.md`, 5.3).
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
  it('öffnet mit der gewünschten Art und einer Kopie des Kontexts, ohne Navigation', async () => {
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
    openNewEntry('dictation')
    expect(useNewEntry().request.value).toMatchObject({ id: 2, kind: 'dictation' })
  })

  it('schliesst: der Zustand ist danach leer', async () => {
    stubWindow({ wide: true })
    const { useNewEntry, openNewEntry, closeNewEntry } = await load()
    openNewEntry('item')
    closeNewEntry()
    expect(useNewEntry().request.value).toBeNull()
  })

  it('«zuletzt» nimmt die gemerkte Art (auch Diktat), `rememberKind` schreibt sie', async () => {
    const storage = memoryStorage({ [LAST_KIND_KEY]: 'dictation' })
    stubWindow({ wide: true, storage })
    const { useNewEntry, openNewEntry, rememberKind } = await load()
    openNewEntry('zuletzt')
    expect(useNewEntry().request.value?.kind).toBe('dictation')
    rememberKind('event')
    expect(storage.getItem(LAST_KIND_KEY)).toBe('event')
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

  it('«zuletzt» löst die gemerkte Art vor der Navigation auf', async () => {
    stubWindow({ wide: false, storage: memoryStorage({ [LAST_KIND_KEY]: 'shipment' }) })
    const { openNewEntry, configureNewEntry } = await load()
    const navigate = vi.fn()
    configureNewEntry({ navigate, dictationHasCards: () => false })
    openNewEntry('zuletzt')
    expect(navigate).toHaveBeenCalledWith({ name: 'erfassen', query: { art: 'sendung' } })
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

describe('Vorgabe für den runden Knopf', () => {
  it('liest den Getter erst beim Tipp', async () => {
    stubWindow({ wide: false })
    const { openFromDefaults, registerEntryDefaults, configureNewEntry } = await load()
    const navigate = vi.fn()
    configureNewEntry({ navigate, dictationHasCards: () => false })
    let day = '2026-12-10'
    registerEntryDefaults(() => ({ kind: 'event', context: { day } }))
    day = '2026-12-17'
    openFromDefaults()
    expect(navigate).toHaveBeenCalledWith({
      name: 'erfassen',
      query: { art: 'termin', datum: '2026-12-17' },
    })
  })

  it('ohne Anmeldung «zuletzt» und kein Kontext', async () => {
    stubWindow({ wide: false, storage: memoryStorage({ [LAST_KIND_KEY]: 'item' }) })
    const { openFromDefaults, configureNewEntry } = await load()
    const navigate = vi.fn()
    configureNewEntry({ navigate, dictationHasCards: () => false })
    openFromDefaults()
    expect(navigate).toHaveBeenCalledWith({ name: 'erfassen', query: { art: 'besorgung' } })
  })

  it('meldet nur die eigene Anmeldung ab', async () => {
    stubWindow({ wide: true })
    const { openFromDefaults, registerEntryDefaults, useNewEntry } = await load()
    const unregisterOld = registerEntryDefaults(() => ({ kind: 'task', context: {} }))
    registerEntryDefaults(() => ({ kind: 'shipment', context: {} }))
    unregisterOld()
    openFromDefaults()
    expect(useNewEntry().request.value?.kind).toBe('shipment')
  })
})

describe('Speicher', () => {
  it('«zuletzt» ohne window heisst Aufgabe (Fenster wird nicht geöffnet)', async () => {
    const { useNewEntry, openNewEntry } = await load()
    openNewEntry('zuletzt')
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
    const { useNewEntry, openNewEntry, rememberKind } = await load()
    expect(() => rememberKind('item')).not.toThrow()
    openNewEntry('zuletzt')
    expect(useNewEntry().request.value?.kind).toBe('task')
  })
})
