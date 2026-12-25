import { describe, expect, it } from 'vitest'
import {
  ENTRY_KINDS,
  ENTRY_LABELS,
  ENTRY_SLUGS,
  ENTRY_TABS,
  NEW_ENTRY_KINDS,
  RETIRED_KIND_KEYS,
  availableKind,
  dialogInputsFor,
  entryFromQuery,
  entryRouteQuery,
  entryTabId,
  forgetLastKind,
  isEntryKind,
  isFormKind,
  gridKindForKey,
  kindForKey,
  tabOf,
  textOnLeave,
  wantsKeyboard,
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
  removeItem: (): void => {
    throw new Error('SecurityError')
  },
}

describe('Arten und Reiter', () => {
  it('haben zwei Reiter: Sprechen zuerst, dann Manuell', () => {
    expect(ENTRY_TABS.map((tab) => ENTRY_LABELS[tab])).toEqual(['Sprechen', 'Manuell'])
  })

  it('zeigen unter «Manuell» Termin, Aufgabe, Besorgung, Sendung', () => {
    expect(NEW_ENTRY_KINDS.map((kind) => ENTRY_LABELS[kind])).toEqual([
      'Termin',
      'Aufgabe',
      'Besorgung',
      'Sendung',
    ])
    expect(ENTRY_KINDS).toEqual(['dictation', 'manual', ...NEW_ENTRY_KINDS])
  })

  it('ordnen jede Art ihrem Reiter zu', () => {
    expect(tabOf('dictation')).toBe('dictation')
    expect(tabOf('manual')).toBe('manual')
    for (const kind of NEW_ENTRY_KINDS) expect(tabOf(kind)).toBe('manual')
  })

  it('Reiter-Ids hängen am Inhalt', () => {
    expect(entryTabId('p1', 'manual')).toBe('p1-reiter-manual')
  })

  it('erkennt die Arten', () => {
    expect(isEntryKind('dictation')).toBe(true)
    expect(isEntryKind('manual')).toBe(true)
    expect(isEntryKind('shipment')).toBe(true)
    expect(isEntryKind('Termin')).toBe(false)
    expect(isEntryKind(null)).toBe(false)
    expect(isEntryKind(3)).toBe(false)
  })

  it('erkennt die Formular-Arten', () => {
    for (const kind of NEW_ENTRY_KINDS) expect(isFormKind(kind)).toBe(true)
    expect(isFormKind('dictation')).toBe(false)
    expect(isFormKind('manual')).toBe(false)
    expect(isFormKind(undefined)).toBe(false)
  })

  it('hat für jede Art eine eigene Adresse', () => {
    const slugs = ENTRY_KINDS.map((kind) => ENTRY_SLUGS[kind])
    expect(new Set(slugs).size).toBe(ENTRY_KINDS.length)
    expect(ENTRY_SLUGS.manual).toBe('manuell')
  })
})

describe('forgetLastKind', () => {
  it('entfernt die frühere Erinnerung und den Schlüssel der Schnellerfassung', () => {
    const storage = memoryStorage({
      'planner.neuErfassen.art': 'shipment',
      'planner.quickCapture.mode': 'item',
      andere: 'bleibt',
    })
    forgetLastKind(storage)
    for (const key of RETIRED_KIND_KEYS) expect(storage.data.has(key)).toBe(false)
    expect(storage.data.get('andere')).toBe('bleibt')
  })

  it('wirft nie, auch nicht ohne Speicher oder ohne `removeItem`', () => {
    expect(() => forgetLastKind(throwingStorage)).not.toThrow()
    expect(() => forgetLastKind(null)).not.toThrow()
    expect(() => forgetLastKind({})).not.toThrow()
  })
})

describe('kindForKey', () => {
  const kinds = NEW_ENTRY_KINDS

  it('geht mit rechts und unten vor', () => {
    expect(kindForKey('event', 'ArrowRight', kinds)).toBe('task')
    expect(kindForKey('task', 'ArrowDown', kinds)).toBe('item')
    expect(kindForKey('dictation', 'ArrowRight', ENTRY_TABS)).toBe('manual')
  })

  it('geht mit links und oben zurück', () => {
    expect(kindForKey('item', 'ArrowLeft', kinds)).toBe('task')
    expect(kindForKey('manual', 'ArrowUp', ENTRY_TABS)).toBe('dictation')
  })

  it('läuft an beiden Enden um', () => {
    expect(kindForKey('shipment', 'ArrowRight', kinds)).toBe('event')
    expect(kindForKey('event', 'ArrowLeft', kinds)).toBe('shipment')
    expect(kindForKey('manual', 'ArrowRight', ENTRY_TABS)).toBe('dictation')
  })

  it('springt mit Home und End an die Enden', () => {
    expect(kindForKey('item', 'Home', kinds)).toBe('event')
    expect(kindForKey('task', 'End', kinds)).toBe('shipment')
  })

  it('beginnt ausserhalb der sichtbaren am Anfang bzw. Ende', () => {
    expect(kindForKey('dictation', 'ArrowRight', ['manual'] as const)).toBe('manual')
    expect(kindForKey('dictation', 'ArrowLeft', ['manual'] as const)).toBe('manual')
  })

  it('kennt andere Tasten nicht', () => {
    expect(kindForKey('task', 'Enter', kinds)).toBeNull()
    expect(kindForKey('task', ' ', kinds)).toBeNull()
    expect(kindForKey('task', 'Tab', kinds)).toBeNull()
    expect(kindForKey('task', 'ArrowRight', [])).toBeNull()
  })
})

describe('gridKindForKey', () => {
  const kinds = NEW_ENTRY_KINDS

  it('bleibt mit hoch und runter in der Spalte', () => {
    expect(gridKindForKey('event', 'ArrowDown', kinds, 2)).toBe('item')
    expect(gridKindForKey('item', 'ArrowUp', kinds, 2)).toBe('event')
    expect(gridKindForKey('task', 'ArrowDown', kinds, 2)).toBe('shipment')
  })

  it('springt am Rand ans andere Ende der Spalte', () => {
    expect(gridKindForKey('item', 'ArrowDown', kinds, 2)).toBe('event')
    expect(gridKindForKey('task', 'ArrowUp', kinds, 2)).toBe('shipment')
  })

  it('läuft mit links, rechts, Home und End der Reihe nach', () => {
    expect(gridKindForKey('task', 'ArrowRight', kinds, 2)).toBe('item')
    expect(gridKindForKey('item', 'ArrowLeft', kinds, 2)).toBe('task')
    expect(gridKindForKey('item', 'Home', kinds, 2)).toBe('event')
    expect(gridKindForKey('task', 'Enter', kinds, 2)).toBeNull()
  })
})

describe('availableKind', () => {
  it('fällt ohne Diktat auf die Auswahl unter «Manuell» zurück', () => {
    expect(availableKind('dictation', false)).toBe('manual')
    expect(availableKind('dictation', true)).toBe('dictation')
  })

  it('lässt die Auswahl und die Formulare stehen', () => {
    for (const kind of ['manual', ...NEW_ENTRY_KINDS] as const) {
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
    expect(entryRouteQuery('manual', {})).toEqual({ art: 'manuell' })
    expect(entryFromQuery({ art: 'manuell' }).kind).toBe('manual')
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

  it('beim Diktat nie (24.12.2026: die Tastatur verdeckte Mikrofon und «Aufteilen»)', () => {
    expect(wantsKeyboard('dictation', false)).toBe(false)
    expect(wantsKeyboard('dictation', true)).toBe(false)
  })

  it('beim Termin und bei der Auswahl unter «Manuell» nie', () => {
    expect(wantsKeyboard('event', false)).toBe(false)
    expect(wantsKeyboard('event', true)).toBe(false)
    expect(wantsKeyboard('manual', false)).toBe(false)
    expect(wantsKeyboard('manual', true)).toBe(false)
  })
})

describe('textOnLeave', () => {
  const state = { formTitle: 'Milch' }

  it('merkt beim Diktat und in der Auswahl nichts', () => {
    expect(textOnLeave('dictation', state)).toBeNull()
    expect(textOnLeave('manual', state)).toBeNull()
  })

  it('nimmt bei jeder Formular-Art den Titel des Formulars', () => {
    for (const kind of ['event', 'task', 'item', 'shipment'] as const) {
      expect(textOnLeave(kind, state)).toBe('Milch')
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
