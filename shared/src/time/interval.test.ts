import { describe, expect, it } from 'vitest'
import {
  clipTo,
  durationMinutes,
  findOverlappingPairs,
  intersect,
  isEmpty,
  makeInterval,
  overlaps,
  union,
  unionMinutes,
} from './interval.js'

const iv = (from: string, to: string) =>
  makeInterval(new Date(`2026-09-03T${from}:00Z`), new Date(`2026-09-03T${to}:00Z`))

describe('makeInterval', () => {
  it('lehnt ein Ende vor dem Beginn ab', () => {
    expect(() => iv('10:00', '09:00')).toThrow(RangeError)
  })

  it('erlaubt ein leeres Intervall', () => {
    expect(isEmpty(iv('10:00', '10:00'))).toBe(true)
  })
})

describe('overlaps', () => {
  it('erkennt echte Ueberschneidung', () => {
    expect(overlaps(iv('09:00', '10:30'), iv('10:00', '11:00'))).toBe(true)
  })

  it('wertet Beruehrung an der Grenze NICHT als Ueberschneidung', () => {
    expect(overlaps(iv('09:00', '10:00'), iv('10:00', '11:00'))).toBe(false)
  })

  it('erkennt vollstaendige Einschachtelung', () => {
    expect(overlaps(iv('09:00', '12:00'), iv('10:00', '11:00'))).toBe(true)
  })
})

describe('intersect / clipTo', () => {
  it('liefert die Schnittmenge', () => {
    const result = intersect(iv('09:00', '11:00'), iv('10:00', '12:00'))
    expect(result).not.toBeNull()
    expect(durationMinutes(result!)).toBe(60)
  })

  it('liefert null bei blosser Beruehrung', () => {
    expect(intersect(iv('09:00', '10:00'), iv('10:00', '11:00'))).toBeNull()
  })

  it('beschneidet ein Intervall auf ein Fenster', () => {
    const clipped = clipTo(iv('08:00', '18:00'), iv('09:00', '12:00'))
    expect(durationMinutes(clipped!)).toBe(180)
  })
})

describe('union', () => {
  it('verschmilzt ueberlappende Intervalle', () => {
    const merged = union([iv('09:00', '10:30'), iv('10:00', '11:00')])
    expect(merged).toHaveLength(1)
    expect(durationMinutes(merged[0]!)).toBe(120)
  })

  it('verschmilzt aneinandergrenzende Intervalle', () => {
    const merged = union([iv('09:00', '10:00'), iv('10:00', '11:00')])
    expect(merged).toHaveLength(1)
    expect(durationMinutes(merged[0]!)).toBe(120)
  })

  it('laesst disjunkte Intervalle getrennt und sortiert sie', () => {
    const merged = union([iv('14:00', '15:00'), iv('09:00', '10:00')])
    expect(merged).toHaveLength(2)
    expect(merged[0]!.start.toISOString()).toBe('2026-09-03T09:00:00.000Z')
  })

  it('ignoriert leere Intervalle', () => {
    expect(union([iv('10:00', '10:00')])).toHaveLength(0)
  })

  it('veraendert die Eingabe nicht', () => {
    const a = iv('09:00', '10:30')
    const before = a.end.toISOString()
    union([a, iv('10:00', '11:00')])
    expect(a.end.toISOString()).toBe(before)
  })
})

describe('unionMinutes', () => {
  it('zaehlt ueberlappende Zeit nur einmal — nicht als Summe', () => {
    // Zwei Termine je 90 Minuten mit 30 Minuten Ueberschneidung:
    // Summe waere 180, die Vereinigungsmenge ist 150.
    expect(unionMinutes([iv('09:00', '10:30'), iv('10:00', '11:30')])).toBe(150)
  })

  it('summiert disjunkte Intervalle', () => {
    expect(unionMinutes([iv('09:00', '10:00'), iv('14:00', '15:30')])).toBe(150)
  })

  it('liefert 0 fuer eine leere Liste', () => {
    expect(unionMinutes([])).toBe(0)
  })
})

describe('findOverlappingPairs', () => {
  it('findet genau die kollidierenden Paare', () => {
    const items = [
      { id: 'a', ...iv('09:00', '10:30') },
      { id: 'b', ...iv('10:00', '11:00') },
      { id: 'c', ...iv('14:00', '15:00') },
    ]
    const pairs = findOverlappingPairs(items, (i) => ({ start: i.start, end: i.end }))
    expect(pairs).toHaveLength(1)
    expect([pairs[0]![0].id, pairs[0]![1].id].sort()).toEqual(['a', 'b'])
  })

  it('findet mehrere Kollisionen desselben Elements', () => {
    const items = [
      { id: 'lang', ...iv('09:00', '17:00') },
      { id: 'x', ...iv('10:00', '11:00') },
      { id: 'y', ...iv('12:00', '13:00') },
    ]
    const pairs = findOverlappingPairs(items, (i) => ({ start: i.start, end: i.end }))
    expect(pairs).toHaveLength(2)
  })

  it('meldet nichts bei blosser Beruehrung', () => {
    const items = [
      { id: 'a', ...iv('09:00', '10:00') },
      { id: 'b', ...iv('10:00', '11:00') },
    ]
    expect(findOverlappingPairs(items, (i) => ({ start: i.start, end: i.end }))).toHaveLength(0)
  })
})
