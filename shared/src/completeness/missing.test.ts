import { describe, expect, it } from 'vitest'
import {
  missingEventFields,
  missingItemFields,
  missingTaskFields,
  normalizeNotNeeded,
  sameFields,
  settleNotNeeded,
  type EventCompletenessInput,
  type TaskCompletenessInput,
} from './missing.js'

const NOW = new Date('2026-12-15T10:00:00Z')

const task = (over: Partial<TaskCompletenessInput> = {}): TaskCompletenessInput => ({
  statusCategory: 'OPEN',
  parentTaskId: null,
  estimatedDurationMinutes: null,
  latestEndAt: null,
  series: null,
  hasPlace: false,
  notNeeded: [],
  ...over,
})

const event = (over: Partial<EventCompletenessInput> = {}): EventCompletenessInput => ({
  endsAt: '2026-12-16T10:00:00Z',
  isAllDay: false,
  busy: true,
  isDeliveryWindow: false,
  location: null,
  notNeeded: [],
  series: null,
  ...over,
})

describe('missingTaskFields', () => {
  it('nennt Dauer, Frist und Ort in der Reihenfolge der Fragen', () => {
    expect(missingTaskFields(task())).toEqual(['DURATION', 'DEADLINE', 'PLACE'])
  })

  it('zählt gesetzte Angaben nicht', () => {
    expect(
      missingTaskFields(
        task({ estimatedDurationMinutes: 30, latestEndAt: '2026-12-20T23:00:00Z', hasPlace: true }),
      ),
    ).toEqual([])
  })

  it('lässt ignorierte Angaben weg', () => {
    expect(missingTaskFields(task({ notNeeded: ['PLACE', 'DURATION'] }))).toEqual(['DEADLINE'])
  })

  it('nimmt bei Serien die Frist aus dem Prototyp, nicht vom Vorkommen', () => {
    expect(
      missingTaskFields(
        task({ latestEndAt: '2026-12-20T23:00:00Z', series: { dueOffsetDays: null } }),
      ),
    ).toContain('DEADLINE')
    expect(missingTaskFields(task({ series: { dueOffsetDays: 0 } }))).not.toContain('DEADLINE')
  })

  it('fragt eine gesperrte Frist (Gang einer offenen Sendung) nie', () => {
    expect(missingTaskFields(task({ deadlineLocked: true }))).toEqual(['DURATION', 'PLACE'])
  })

  it('zählt Erledigte, Abgebrochene, Gelöschte und Unteraufgaben nie', () => {
    expect(missingTaskFields(task({ statusCategory: 'DONE' }))).toEqual([])
    expect(missingTaskFields(task({ statusCategory: 'CANCELLED' }))).toEqual([])
    expect(missingTaskFields(task({ deleted: true }))).toEqual([])
    expect(missingTaskFields(task({ parentTaskId: 'eltern' }))).toEqual([])
    expect(missingTaskFields(task({ statusCategory: 'BLOCKED' }))).toHaveLength(3)
  })
})

describe('missingEventFields', () => {
  it('fragt bei einem künftigen Termin ohne Ort', () => {
    expect(missingEventFields(event(), NOW)).toEqual(['PLACE'])
    expect(missingEventFields(event({ location: '   ' }), NOW)).toEqual(['PLACE'])
  })

  it('nicht bei Ort, Vergangenem, Ganztägigem, «belegt keine Zeit» oder Lieferfenster', () => {
    expect(missingEventFields(event({ location: 'bei Anna' }), NOW)).toEqual([])
    expect(missingEventFields(event({ endsAt: '2026-12-15T09:00:00Z' }), NOW)).toEqual([])
    expect(missingEventFields(event({ isAllDay: true }), NOW)).toEqual([])
    expect(missingEventFields(event({ busy: false }), NOW)).toEqual([])
    expect(missingEventFields(event({ isDeliveryWindow: true }), NOW)).toEqual([])
    expect(missingEventFields(event({ deleted: true }), NOW)).toEqual([])
    expect(missingEventFields(event({ notNeeded: ['PLACE'] }), NOW)).toEqual([])
  })

  it('zählt eine Serie, solange sie läuft — auch über ein vergangenes Vorkommen', () => {
    const past = { endsAt: '2026-12-01T10:00:00Z' }
    expect(missingEventFields(event({ ...past, series: { endsAt: null } }), NOW)).toEqual(['PLACE'])
    expect(
      missingEventFields(event({ ...past, series: { endsAt: '2027-01-01T00:00:00Z' } }), NOW),
    ).toEqual(['PLACE'])
    expect(missingEventFields(event({ series: { endsAt: '2026-12-10T00:00:00Z' } }), NOW)).toEqual(
      [],
    )
  })
})

describe('missingItemFields', () => {
  it('fragt nur offene Artikel ohne Ort', () => {
    const base = { state: 'OPEN' as const, hasPlace: false, notNeeded: [] }
    expect(missingItemFields(base)).toEqual(['PLACE'])
    expect(missingItemFields({ ...base, hasPlace: true })).toEqual([])
    expect(missingItemFields({ ...base, state: 'ON_THE_WAY' })).toEqual([])
    expect(missingItemFields({ ...base, state: 'ACQUIRED' })).toEqual([])
    // Bestellt: nichts mehr zu kaufen, also auch kein Ort zu fragen.
    expect(missingItemFields({ ...base, state: 'ORDERED' })).toEqual([])
    expect(missingItemFields({ ...base, notNeeded: ['PLACE'] })).toEqual([])
  })
})

describe('Ignoriert-Marken', () => {
  it('normalisiert auf die Angaben der Art, ohne Doppel, in fester Reihenfolge', () => {
    expect(normalizeNotNeeded(['PLACE', 'DURATION', 'PLACE', 'X'])).toEqual(['DURATION', 'PLACE'])
    expect(normalizeNotNeeded(['DURATION', 'PLACE'], 'EVENT')).toEqual(['PLACE'])
    expect(normalizeNotNeeded(null)).toEqual([])
  })

  it('löscht die Marke einer Angabe, die einen Wert hat (Löschregel)', () => {
    expect(settleNotNeeded(['DURATION', 'PLACE'], { PLACE: true })).toEqual(['DURATION'])
    expect(settleNotNeeded(['PLACE'], { PLACE: false }, 'PROCUREMENT_ITEM')).toEqual(['PLACE'])
  })

  it('vergleicht ohne Reihenfolge', () => {
    expect(sameFields(['A', 'B'], ['B', 'A'])).toBe(true)
    expect(sameFields(['A'], ['A', 'B'])).toBe(false)
  })
})
