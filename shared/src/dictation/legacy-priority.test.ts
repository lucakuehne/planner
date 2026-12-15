import { describe, expect, it } from 'vitest'
import { dictationResultPayloadSchema } from '../contracts/dictation.js'
import { dictationModelEntrySchema, storedModelEntrySchema } from './model-entry.js'
import { modelEntry } from './__fixtures__/entwurf.js'

/**
 * Gespeichertes von vor dem Wegfall der Priorität (`docs/entwurf-orte-
 * reihenfolge-nachfragen.md`, 10.1): Ergebnisse (24 h) und Geräte-Entwürfe
 * (7 Tage) mit `priority` bleiben lesbar; das Feld fällt still weg.
 */
const legacyEntry = {
  ...modelEntry({ kind: 'TASK', title: 'Miete zahlen' }),
  unsure: ['priority', 'title'],
  priority: 'URGENT',
}

describe('Gespeichertes mit Priorität', () => {
  it('die strenge Form (an die KI) kennt die Priorität nicht mehr', () => {
    expect(dictationModelEntrySchema.safeParse(legacyEntry).success).toBe(false)
  })

  it('die gespeicherte Form liest sie ohne das Feld', () => {
    const parsed = storedModelEntrySchema.parse(legacyEntry)
    expect('priority' in parsed).toBe(false)
    expect(parsed.unsure).toEqual(['title'])
  })

  it('ein ganzes gespeichertes Ergebnis bleibt lesbar', () => {
    const payload = {
      dictatedAt: '2026-12-02T08:15:00.000Z',
      today: '2026-12-02',
      truncated: false,
      cards: [
        {
          entryId: '6f1c1d2e-1a2b-4c3d-8e9f-0a1b2c3d4e5f',
          draft: {
            kind: 'TASK',
            title: 'Miete zahlen',
            fragment: 'Miete zahlen, dringend',
            flags: [{ field: 'priority', level: 'UNSURE', code: 'MODEL_UNSURE', detail: null }],
            hints: [],
            duplicate: null,
            description: null,
            fromDate: null,
            dueDate: '2026-12-31',
            estimatedMinutes: null,
            priority: 'URGENT',
            tagIds: [],
          },
          modelEntry: legacyEntry,
        },
      ],
    }
    const result = dictationResultPayloadSchema.safeParse(payload)
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true)
    const card = result.data!.cards[0]!
    expect('priority' in card.draft).toBe(false)
    expect('priority' in card.modelEntry).toBe(false)
    // Die Marke «KI unsicher» auf der Priorität fiele sonst als gelbe Marke
    // ohne bearbeitbares Feld auf.
    expect(card.draft.kind === 'TASK' && card.draft.flags).toEqual([])
  })
})
