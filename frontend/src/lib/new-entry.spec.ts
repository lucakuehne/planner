import { describe, expect, it } from 'vitest'
import {
  LAST_KIND_KEY,
  NEW_ENTRY_KINDS,
  NEW_ENTRY_LABELS,
  dialogInputsFor,
  isNewEntryKind,
  kindForKey,
  readLastKind,
  writeLastKind,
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
}

describe('Arten', () => {
  it('stehen in der Reihenfolge Termin, Aufgabe, Besorgung, Sendung', () => {
    expect(NEW_ENTRY_KINDS.map((kind) => NEW_ENTRY_LABELS[kind])).toEqual([
      'Termin',
      'Aufgabe',
      'Besorgung',
      'Sendung',
    ])
  })

  it('erkennt nur die vier Arten', () => {
    expect(isNewEntryKind('event')).toBe(true)
    expect(isNewEntryKind('shipment')).toBe(true)
    expect(isNewEntryKind('Termin')).toBe(false)
    expect(isNewEntryKind(null)).toBe(false)
    expect(isNewEntryKind(3)).toBe(false)
  })
})

describe('readLastKind', () => {
  it('liest einen gültigen Wert', () => {
    expect(readLastKind(memoryStorage({ [LAST_KIND_KEY]: 'item' }))).toBe('item')
  })

  it('nimmt Aufgabe, wenn nichts gemerkt ist', () => {
    expect(readLastKind(memoryStorage())).toBe('task')
  })

  it('nimmt Aufgabe bei einem ungültigen Wert', () => {
    expect(readLastKind(memoryStorage({ [LAST_KIND_KEY]: 'kuchen' }))).toBe('task')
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

  it('wirft nie, auch nicht ohne Speicher', () => {
    expect(() => writeLastKind(throwingStorage, 'event')).not.toThrow()
    expect(() => writeLastKind(null, 'event')).not.toThrow()
  })
})

describe('kindForKey', () => {
  it('geht mit rechts und unten vor', () => {
    expect(kindForKey('event', 'ArrowRight')).toBe('task')
    expect(kindForKey('task', 'ArrowDown')).toBe('item')
  })

  it('geht mit links und oben zurück', () => {
    expect(kindForKey('item', 'ArrowLeft')).toBe('task')
    expect(kindForKey('task', 'ArrowUp')).toBe('event')
  })

  it('läuft an beiden Enden um', () => {
    expect(kindForKey('shipment', 'ArrowRight')).toBe('event')
    expect(kindForKey('event', 'ArrowLeft')).toBe('shipment')
  })

  it('springt mit Home und End an die Enden', () => {
    expect(kindForKey('item', 'Home')).toBe('event')
    expect(kindForKey('task', 'End')).toBe('shipment')
  })

  it('kennt andere Tasten nicht', () => {
    expect(kindForKey('task', 'Enter')).toBeNull()
    expect(kindForKey('task', ' ')).toBeNull()
    expect(kindForKey('task', 'Tab')).toBeNull()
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
