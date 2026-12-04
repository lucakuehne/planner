import { describe, expect, it } from 'vitest'
import { nextAfterCompletion } from './after-completion.js'

/**
 * „X nach Erledigung".
 *
 * Geprüft wird vor allem, dass in **Kalendereinheiten** gerechnet wird und
 * nicht in Minuten: der 31. plus ein Monat und die Zeitumstellung sind die
 * beiden Stellen, an denen Minutenarithmetik danebenliegt.
 */
const ZONE = 'Europe/Zurich'

describe('nextAfterCompletion', () => {
  it('rechnet ab dem Abschlusstag, nicht ab dem alten Termin', () => {
    const { occurrenceStart } = nextAfterCompletion(
      new Date('2026-04-15T16:42:00+02:00'),
      { count: 6, unit: 'WEEK' },
      ZONE,
    )
    // Sechs Wochen nach dem 15.04. ist der 27.05., lokale Mitternacht.
    expect(occurrenceStart.toISOString()).toBe(new Date('2026-05-27T00:00:00+02:00').toISOString())
  })

  // Der 31. Januar plus drei Monate ist der 30. April — nicht der 3. Mai.
  it('kappt einen Monatsversatz auf den letzten Tag des Zielmonats', () => {
    const { occurrenceStart } = nextAfterCompletion(
      new Date('2026-01-31T10:00:00+01:00'),
      { count: 3, unit: 'MONTH' },
      ZONE,
    )
    expect(occurrenceStart.toISOString()).toBe(new Date('2026-04-30T00:00:00+02:00').toISOString())
  })

  it('trifft im Schaltjahr den 29. Februar', () => {
    const { occurrenceStart } = nextAfterCompletion(
      new Date('2028-01-31T10:00:00+01:00'),
      { count: 1, unit: 'MONTH' },
      ZONE,
    )
    expect(occurrenceStart.toISOString()).toBe(new Date('2028-02-29T00:00:00+01:00').toISOString())
  })

  // Über die Umstellung hinweg bleibt es lokale Mitternacht; der UTC-Zeitpunkt
  // verschiebt sich um eine Stunde. Minutenarithmetik landete bei 23:00.
  it('bleibt über die Zeitumstellung hinweg lokale Mitternacht', () => {
    const { occurrenceStart } = nextAfterCompletion(
      new Date('2026-03-20T10:00:00+01:00'),
      { count: 14, unit: 'DAY' },
      ZONE,
    )
    expect(occurrenceStart.toISOString()).toBe(new Date('2026-04-03T00:00:00+02:00').toISOString())
    expect(occurrenceStart.toISOString()).toBe('2026-04-02T22:00:00.000Z')
  })

  it('lässt die Deadline weg, wenn keine gewünscht ist', () => {
    expect(
      nextAfterCompletion(new Date('2026-04-15T10:00:00+02:00'), { count: 1, unit: 'WEEK' }, ZONE)
        .latestEndAt,
    ).toBeNull()
  })

  // Drei Tage Zeit heisst: der dritte Tag zählt mit. Die Grenze ist exklusiv,
  // liegt also auf Mitternacht des vierten.
  it('macht aus „drei Tage Zeit" eine exklusive Grenze', () => {
    const { occurrenceStart, latestEndAt } = nextAfterCompletion(
      new Date('2026-04-15T10:00:00+02:00'),
      { count: 1, unit: 'WEEK' },
      ZONE,
      3,
    )
    expect(occurrenceStart.toISOString()).toBe(new Date('2026-04-22T00:00:00+02:00').toISOString())
    expect(latestEndAt?.toISOString()).toBe(new Date('2026-04-26T00:00:00+02:00').toISOString())
  })

  it('gibt bei null Tagen Zeit denselben Tag', () => {
    const { latestEndAt } = nextAfterCompletion(
      new Date('2026-04-15T10:00:00+02:00'),
      { count: 1, unit: 'WEEK' },
      ZONE,
      0,
    )
    expect(latestEndAt?.toISOString()).toBe(new Date('2026-04-23T00:00:00+02:00').toISOString())
  })

  it('rechnet auch Jahre', () => {
    const { occurrenceStart } = nextAfterCompletion(
      new Date('2026-06-01T10:00:00+02:00'),
      { count: 1, unit: 'YEAR' },
      ZONE,
    )
    expect(occurrenceStart.toISOString()).toBe(new Date('2027-06-01T00:00:00+02:00').toISOString())
  })
})
