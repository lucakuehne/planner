import { describe, expect, it } from 'vitest'
import {
  ENTRY_KINDS,
  ENTRY_LABELS,
  ENTRY_SLUGS,
  LAST_KIND_KEY,
  LEGACY_QUICK_CAPTURE_KEY,
  NEW_ENTRY_KINDS,
  availableKind,
  dialogInputsFor,
  entryFromQuery,
  entryRouteQuery,
  entryTabId,
  isEntryKind,
  kindForKey,
  readLastKind,
  textOnLeave,
  wantsKeyboard,
  writeLastKind,
  type EntryKind,
} from './new-entry'

/** Ein Speicher im Arbeitsspeicher, wie `localStorage`. */
function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
  }
}

/** Ein Speicher, der wie im privaten Fenster bei jedem Zugriff wirft. */
const throwingStorage = {
  getItem: (): string | null => {
    throw new Error('SecurityError')
  },
  setItem: (): void => {
    throw new Error('QuotaExceededError')
  },
  removeItem: (): void => {
    throw new Error('SecurityError')
  },
}

describe('Arten', () => {
  it('stehen in der Reihenfolge Diktat, Termin, Aufgabe, Besorgung, Sendung', () => {
    expect(ENTRY_KINDS.map((kind) => ENTRY_LABELS[kind])).toEqual([
      'Diktat',
      'Termin',
      'Aufgabe',
      'Besorgung',
      'Sendung',
    ])
    expect(NEW_ENTRY_KINDS.map((kind) => ENTRY_LABELS[kind])).toEqual([
      'Termin',
      'Aufgabe',
      'Besorgung',
      'Sendung',
    ])
  })

  it('Reiter-Ids hängen am Inhalt', () => {
    expect(entryTabId('p1', 'item')).toBe('p1-reiter-item')
  })

  it('erkennt die Arten', () => {
    expect(isEntryKind('dictation')).toBe(true)
    expect(isEntryKind('shipment')).toBe(true)
    expect(isEntryKind('Termin')).toBe(false)
    expect(isEntryKind(null)).toBe(false)
    expect(isEntryKind(3)).toBe(false)
  })

  it('hat für jede Art eine eigene Adresse', () => {
    const slugs = ENTRY_KINDS.map((kind) => ENTRY_SLUGS[kind])
    expect(new Set(slugs).size).toBe(ENTRY_KINDS.length)
  })
})

describe('readLastKind', () => {
  it('liest einen gültigen Wert, auch das Diktat', () => {
    expect(readLastKind(memoryStorage({ [LAST_KIND_KEY]: 'item' }))).toBe('item')
    expect(readLastKind(memoryStorage({ [LAST_KIND_KEY]: 'dictation' }))).toBe('dictation')
  })

  it('nimmt Aufgabe, wenn nichts gemerkt ist', () => {
    expect(readLastKind(memoryStorage())).toBe('task')
  })

  it('nimmt Aufgabe bei einem ungültigen Wert', () => {
    expect(readLastKind(memoryStorage({ [LAST_KIND_KEY]: 'kuchen' }))).toBe('task')
  })

  it('liest den alten Speicher der Schnellerfassung nicht', () => {
    expect(readLastKind(memoryStorage({ [LEGACY_QUICK_CAPTURE_KEY]: 'item' }))).toBe('task')
  })

  it('nimmt Aufgabe, wenn der Speicher wirft oder fehlt', () => {
    expect(readLastKind(throwingStorage)).toBe('task')
    expect(readLastKind(null)).toBe('task')
  })
})

describe('writeLastKind', () => {
  it('schreibt unter dem eigenen Schlüssel', () => {
    const storage = memoryStorage()
    writeLastKind(storage, 'shipment')
    expect(storage.data.get(LAST_KIND_KEY)).toBe('shipment')
    expect(readLastKind(storage)).toBe('shipment')
  })

  it('entfernt den alten Schlüssel der Schnellerfassung', () => {
    const storage = memoryStorage({ [LEGACY_QUICK_CAPTURE_KEY]: 'dictation' })
    writeLastKind(storage, 'dictation')
    expect(storage.data.has(LEGACY_QUICK_CAPTURE_KEY)).toBe(false)
    expect(storage.data.get(LAST_KIND_KEY)).toBe('dictation')
  })

  it('wirft nie, auch nicht ohne Speicher oder ohne `removeItem`', () => {
    expect(() => writeLastKind(throwingStorage, 'event')).not.toThrow()
    expect(() => writeLastKind(null, 'event')).not.toThrow()
    expect(() => writeLastKind({ setItem: () => undefined }, 'event')).not.toThrow()
  })
})

describe('kindForKey', () => {
  const five = ENTRY_KINDS
  const four: readonly EntryKind[] = ENTRY_KINDS.filter((kind) => kind !== 'dictation')

  it('geht mit rechts und unten vor', () => {
    expect(kindForKey('event', 'ArrowRight', five)).toBe('task')
    expect(kindForKey('task', 'ArrowDown', five)).toBe('item')
    expect(kindForKey('dictation', 'ArrowRight', five)).toBe('event')
  })

  it('geht mit links und oben zurück', () => {
    expect(kindForKey('item', 'ArrowLeft', five)).toBe('task')
    expect(kindForKey('event', 'ArrowUp', five)).toBe('dictation')
  })

  it('läuft an beiden Enden um', () => {
    expect(kindForKey('shipment', 'ArrowRight', five)).toBe('dictation')
    expect(kindForKey('dictation', 'ArrowLeft', five)).toBe('shipment')
    expect(kindForKey('shipment', 'ArrowRight', four)).toBe('event')
    expect(kindForKey('event', 'ArrowLeft', four)).toBe('shipment')
  })

  it('springt mit Home und End an die Enden', () => {
    expect(kindForKey('item', 'Home', five)).toBe('dictation')
    expect(kindForKey('item', 'Home', four)).toBe('event')
    expect(kindForKey('task', 'End', five)).toBe('shipment')
  })

  it('überspringt ein verborgenes Diktat', () => {
    expect(kindForKey('event', 'ArrowLeft', four)).toBe('shipment')
    expect(kindForKey('dictation', 'ArrowRight', four)).toBe('event')
  })

  it('kennt andere Tasten nicht', () => {
    expect(kindForKey('task', 'Enter', five)).toBeNull()
    expect(kindForKey('task', ' ', five)).toBeNull()
    expect(kindForKey('task', 'Tab', four)).toBeNull()
    expect(kindForKey('task', 'ArrowRight', [])).toBeNull()
  })
})

describe('availableKind', () => {
  it('fällt ohne Diktat auf Aufgabe zurück', () => {
    expect(availableKind('dictation', false)).toBe('task')
    expect(availableKind('dictation', true)).toBe('dictation')
  })

  it('lässt die übrigen Arten stehen', () => {
    for (const kind of NEW_ENTRY_KINDS) {
      expect(availableKind(kind, false)).toBe(kind)
      expect(availableKind(kind, true)).toBe(kind)
    }
  })
})

describe('entryRouteQuery und entryFromQuery', () => {
  it('gehen hin und zurück', () => {
    for (const kind of ENTRY_KINDS) {
      const context = { tagId: 'tag-1', day: '2026-12-14' }
      const query = entryRouteQuery(kind, context)
      expect(entryFromQuery(query)).toEqual({ kind, context })
    }
  })

  it('schreiben deutsche Werte', () => {
    expect(entryRouteQuery('item', { tagId: 't', day: '2026-12-09' })).toEqual({
      art: 'besorgung',
      tag: 't',
      datum: '2026-12-09',
    })
  })

  it('lassen leere Werte weg', () => {
    expect(entryRouteQuery('task', { tagId: '', day: null })).toEqual({ art: 'aufgabe' })
    expect(entryFromQuery({ art: 'termin', tag: '', datum: '' })).toEqual({
      kind: 'event',
      context: {},
    })
  })

  it('lesen eine ungültige oder fehlende Art als `null`', () => {
    expect(entryFromQuery({ art: 'kuchen' }).kind).toBeNull()
    expect(entryFromQuery({ art: 'task' }).kind).toBeNull()
    expect(entryFromQuery({}).kind).toBeNull()
  })

  it('lassen ein ungültiges Datum weg', () => {
    expect(entryFromQuery({ art: 'termin', datum: '2026-02-30' }).context).toEqual({})
    expect(entryFromQuery({ art: 'termin', datum: 'morgen' }).context).toEqual({})
    expect(entryRouteQuery('event', { day: '14.12.2026' })).toEqual({ art: 'termin' })
  })

  it('nehmen bei Listen den ersten Wert', () => {
    expect(entryFromQuery({ art: ['diktat', 'termin'], tag: ['a', 'b'] })).toEqual({
      kind: 'dictation',
      context: { tagId: 'a' },
    })
  })
})

describe('wantsKeyboard', () => {
  it('bei Aufgabe, Besorgung und Sendung immer', () => {
    for (const kind of ['task', 'item', 'shipment'] as const) {
      expect(wantsKeyboard(kind, false)).toBe(true)
      expect(wantsKeyboard(kind, true)).toBe(true)
    }
  })

  it('beim Diktat nur ohne Prüfliste', () => {
    expect(wantsKeyboard('dictation', false)).toBe(true)
    expect(wantsKeyboard('dictation', true)).toBe(false)
  })

  it('beim Termin nie', () => {
    expect(wantsKeyboard('event', false)).toBe(false)
    expect(wantsKeyboard('event', true)).toBe(false)
  })
})

describe('textOnLeave', () => {
  const state = { expanded: false, lineText: 'Milch @coop', formTitle: 'Milch' }

  it('merkt beim Diktat nichts', () => {
    expect(textOnLeave('dictation', state)).toBeNull()
    expect(textOnLeave('dictation', { ...state, expanded: true })).toBeNull()
  })

  it('nimmt beim Termin den Titel des Formulars', () => {
    expect(textOnLeave('event', state)).toBe('Milch')
  })

  it('nimmt bei der Kurzschrift die Zeile, aufgeklappt den Titel des Formulars', () => {
    for (const kind of ['task', 'item', 'shipment'] as const) {
      expect(textOnLeave(kind, state)).toBe('Milch @coop')
      expect(textOnLeave(kind, { ...state, expanded: true })).toBe('Milch')
    }
  })
})

describe('dialogInputsFor', () => {
  it('legt den getrimmten Titel je Art ins richtige Feld', () => {
    expect(dialogInputsFor('task', {}, '  Milch  ')).toEqual({
      kind: 'task',
      defaultTagId: null,
      defaultTitle: 'Milch',
    })
    expect(dialogInputsFor('event', {}, '  Milch  ')).toEqual({
      kind: 'event',
      prefill: { title: 'Milch' },
    })
    expect(dialogInputsFor('item', {}, '  Milch  ')).toEqual({
      kind: 'item',
      draft: { name: 'Milch' },
    })
    expect(dialogInputsFor('shipment', {}, '  Milch  ')).toEqual({
      kind: 'shipment',
      draft: { title: 'Milch' },
    })
  })

  it('gibt bei leerem Titel keinen Titel mit', () => {
    expect(dialogInputsFor('task', {}, '   ')).toEqual({
      kind: 'task',
      defaultTagId: null,
      defaultTitle: null,
    })
    expect(dialogInputsFor('item', {}, '')).toEqual({ kind: 'item', draft: { name: '' } })
    expect(dialogInputsFor('shipment', {}, ' ')).toEqual({ kind: 'shipment', draft: {} })
  })

  it('gibt dem Termin ohne Titel, Tag und Datum keine Vorbelegung (wie bisher auf Heute)', () => {
    expect(dialogInputsFor('event', {}, '')).toEqual({ kind: 'event', prefill: null })
    expect(dialogInputsFor('event', { tagId: null, day: null }, ' ')).toEqual({
      kind: 'event',
      prefill: null,
    })
  })

  it('gibt den Tag nur Aufgabe und Termin mit', () => {
    const context = { tagId: 'tag-1' }
    expect(dialogInputsFor('task', context, '')).toMatchObject({ defaultTagId: 'tag-1' })
    expect(dialogInputsFor('event', context, '')).toEqual({
      kind: 'event',
      prefill: { tagIds: ['tag-1'] },
    })
    expect(dialogInputsFor('item', context, '')).toEqual({ kind: 'item', draft: { name: '' } })
    expect(dialogInputsFor('shipment', context, '')).toEqual({ kind: 'shipment', draft: {} })
  })

  it('setzt den Anker-Tag des Kalenders nur beim Termin', () => {
    const context = { tagId: 'tag-1', day: '2026-12-14' }
    expect(dialogInputsFor('event', context, 'Coiffeur')).toEqual({
      kind: 'event',
      prefill: { title: 'Coiffeur', tagIds: ['tag-1'], day: '2026-12-14' },
    })
    // Die Aufgabe bekommt wie bisher kein Datum.
    expect(dialogInputsFor('task', context, 'Coiffeur')).toEqual({
      kind: 'task',
      defaultTagId: 'tag-1',
      defaultTitle: 'Coiffeur',
    })
  })

  it('liefert jedes Mal ein neues Objekt', () => {
    const first = dialogInputsFor('event', { day: '2026-12-14' }, '')
    const second = dialogInputsFor('event', { day: '2026-12-14' }, '')
    expect(first).toEqual(second)
    expect(first).not.toBe(second)
  })
})
