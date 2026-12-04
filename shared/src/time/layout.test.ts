import { describe, expect, it } from 'vitest'
import { makeInterval } from './interval.js'
import { fractionOf, layoutOverlapping, snapFraction, type Placeable } from './layout.js'

const day = makeInterval(new Date('2026-09-03T00:00:00Z'), new Date('2026-09-04T00:00:00Z'))

const item = (id: string, from: string, to: string): Placeable => ({
  id,
  start: new Date(`2026-09-03T${from}:00Z`),
  end: new Date(`2026-09-03T${to}:00Z`),
})

describe('fractionOf', () => {
  it('bildet Mitternacht auf 0 und Mittag auf 0.5 ab', () => {
    expect(fractionOf(new Date('2026-09-03T00:00:00Z'), day)).toBe(0)
    expect(fractionOf(new Date('2026-09-03T12:00:00Z'), day)).toBe(0.5)
  })
})

describe('layoutOverlapping', () => {
  it('gibt einem einzelnen Termin die volle Breite', () => {
    const [placed] = layoutOverlapping([item('a', '09:00', '10:00')], day)
    expect(placed!.left).toBe(0)
    expect(placed!.width).toBe(1)
    expect(placed!.top).toBeCloseTo(9 / 24)
    expect(placed!.height).toBeCloseTo(1 / 24)
  })

  it('teilt zwei ueberlappende Termine haelftig auf', () => {
    const placed = layoutOverlapping(
      [item('a', '09:00', '10:30'), item('b', '10:00', '11:00')],
      day,
    )
    expect(placed.map((p) => p.width)).toEqual([0.5, 0.5])
    expect(placed.map((p) => p.left).sort()).toEqual([0, 0.5])
  })

  it('laesst nacheinander liegende Termine je volle Breite behalten', () => {
    // Beruehrung ist keine Ueberschneidung.
    const placed = layoutOverlapping(
      [item('a', '09:00', '10:00'), item('b', '10:00', '11:00')],
      day,
    )
    expect(placed.every((p) => p.width === 1)).toBe(true)
  })

  it('bildet getrennte Cluster und macht frueh nicht schmaler wegen spaet', () => {
    // Am Morgen zwei, am Abend drei ueberlappende Termine.
    const placed = layoutOverlapping(
      [
        item('m1', '08:00', '09:00'),
        item('m2', '08:30', '09:30'),
        item('a1', '18:00', '20:00'),
        item('a2', '18:30', '20:30'),
        item('a3', '19:00', '21:00'),
      ],
      day,
    )
    const byId = Object.fromEntries(placed.map((p) => [p.item.id, p.width]))
    expect(byId.m1).toBe(0.5)
    expect(byId.m2).toBe(0.5)
    expect(byId.a1).toBeCloseTo(1 / 3)
  })

  it('nutzt eine frei gewordene Spalte wieder', () => {
    // c beginnt erst, nachdem a vorbei ist - es darf dessen Spalte belegen.
    const placed = layoutOverlapping(
      [item('a', '09:00', '10:00'), item('b', '09:30', '12:00'), item('c', '10:00', '11:00')],
      day,
    )
    const byId = Object.fromEntries(placed.map((p) => [p.item.id, p]))
    expect(byId.a!.left).toBe(0)
    expect(byId.c!.left).toBe(0)
    expect(byId.b!.left).toBe(0.5)
  })

  it('beschneidet Termine, die ueber das Fenster hinausragen', () => {
    const overnight: Placeable = {
      id: 'x',
      start: new Date('2026-09-02T22:00:00Z'),
      end: new Date('2026-09-03T02:00:00Z'),
    }
    const [placed] = layoutOverlapping([overnight], day)
    expect(placed!.top).toBe(0)
    expect(placed!.height).toBeCloseTo(2 / 24)
  })

  it('ignoriert leere Termine', () => {
    expect(layoutOverlapping([item('a', '09:00', '09:00')], day)).toHaveLength(0)
  })
})

describe('snapFraction', () => {
  it('rundet auf das naechste Vielfache der Rasterung', () => {
    // 15 Minuten auf einen 24h-Tag sind 1/96. 0.51 entspricht 12:14:24,
    // naechster Rasterpunkt ist 12:15 = 0.5104.
    expect(snapFraction(0.51, day, 15)).toBeCloseTo(0.5104, 4)
    // 0.5 ist exakt 12:00 und liegt bereits auf dem Raster.
    expect(snapFraction(0.5, day, 15)).toBeCloseTo(0.5, 6)
    // 0.502 entspricht 12:02:53 - naeher an 12:00 als an 12:15.
    expect(snapFraction(0.502, day, 15)).toBeCloseTo(0.5, 6)
  })

  it('laesst den Wert bei unbrauchbarer Rasterung unveraendert', () => {
    expect(snapFraction(0.37, day, 0)).toBe(0.37)
  })
})
