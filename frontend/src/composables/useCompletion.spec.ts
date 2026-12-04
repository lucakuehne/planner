import { describe, expect, it } from 'vitest'
import {
  suggestedActualMinutes,
  timeSummary,
  type CompletionFacts,
} from '@/composables/useCompletion'

function facts(overrides: Partial<CompletionFacts> = {}): CompletionFacts {
  return {
    actualDurationMinutes: null,
    estimatedDurationMinutes: null,
    plannedMinutes: 0,
    suggestedActualDurationMinutes: null,
    ...overrides,
  }
}

describe('suggestedActualMinutes', () => {
  it('fragt nicht, wenn es nichts zu vergleichen gibt', () => {
    expect(suggestedActualMinutes(facts())).toBeNull()
  })

  it('nimmt die Schätzung, wenn nichts eingeplant ist', () => {
    expect(suggestedActualMinutes(facts({ estimatedDurationMinutes: 90 }))).toBe(90)
  })

  it('nimmt die geplante Zeit statt der Schätzung', () => {
    expect(
      suggestedActualMinutes(
        facts({ estimatedDurationMinutes: 90, suggestedActualDurationMinutes: 120 }),
      ),
    ).toBe(120)
  })

  it('fragt auch ohne Schätzung, sobald Zeitblöcke liegen', () => {
    expect(suggestedActualMinutes(facts({ suggestedActualDurationMinutes: 45 }))).toBe(45)
  })

  // Der Korrekturfall: wieder geöffnet, erneut abgehakt. Die einmal gemessene
  // Zahl darf nicht durch einen Vorschlag überschrieben werden.
  it('schlägt die bereits erfasste Ist-Dauer vor', () => {
    expect(
      suggestedActualMinutes(
        facts({
          actualDurationMinutes: 75,
          estimatedDurationMinutes: 90,
          suggestedActualDurationMinutes: 120,
        }),
      ),
    ).toBe(75)
  })
})

describe('timeSummary', () => {
  it('schweigt, solange nichts geplant und nichts gebraucht wurde', () => {
    expect(timeSummary(facts({ estimatedDurationMinutes: 90 }))).toBeNull()
  })

  it('nennt die eingeplante Zeit allein', () => {
    expect(timeSummary(facts({ plannedMinutes: 120 }))).toBe('2 h eingeplant')
  })

  it('vergleicht die Ist-Dauer mit der Schätzung', () => {
    expect(timeSummary(facts({ actualDurationMinutes: 135, estimatedDurationMinutes: 90 }))).toBe(
      '2 h 15 min gebraucht — 45 min über der Schätzung',
    )
  })

  it('nennt auch die Unterschreitung', () => {
    expect(timeSummary(facts({ actualDurationMinutes: 60, estimatedDurationMinutes: 90 }))).toBe(
      '1 h gebraucht — 30 min unter der Schätzung',
    )
  })

  // Punktlandung: „0 min über der Schätzung" wäre eine Zahl ohne Aussage.
  it('lässt den Vergleich weg, wenn die Schätzung genau aufging', () => {
    expect(timeSummary(facts({ actualDurationMinutes: 90, estimatedDurationMinutes: 90 }))).toBe(
      '1 h 30 min gebraucht',
    )
  })

  it('lässt den Vergleich weg, wenn nie geschätzt wurde', () => {
    expect(timeSummary(facts({ actualDurationMinutes: 90 }))).toBe('1 h 30 min gebraucht')
  })

  it('stellt Geplantes und Gebrauchtes nebeneinander', () => {
    expect(
      timeSummary(
        facts({ plannedMinutes: 120, actualDurationMinutes: 90, estimatedDurationMinutes: 120 }),
      ),
    ).toBe('2 h eingeplant · 1 h 30 min gebraucht — 30 min unter der Schätzung')
  })
})
