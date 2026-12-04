import { describe, expect, it } from 'vitest'
import { instanceKeyOf, isInstanceKey, parseInstanceKey } from './instance-key.js'

/**
 * Die Adresse einer Serieninstanz.
 *
 * Der Schlüssel muss zwei Dinge können: dieselbe Instanz immer gleich
 * benennen, und sich zuverlässig von einer gewöhnlichen ID unterscheiden
 * lassen. Am zweiten Punkt hängt die ganze API — `PATCH /events/:id` muss
 * wissen, ob hinter `:id` schon eine Zeile steht.
 */

const SERIE = '018f3a4c-0000-7000-8000-000000000001'
const ZEIT = new Date('2026-09-07T07:00:00.000Z')
const KEY = `${SERIE}@2026-09-07T07:00:00.000Z`

describe('instanceKeyOf', () => {
  it('setzt Serie und Vorkommen zusammen', () => {
    expect(instanceKeyOf(SERIE, ZEIT)).toBe(KEY)
  })

  it('schreibt denselben Zeitpunkt immer gleich', () => {
    expect(instanceKeyOf(SERIE, new Date('2026-09-07T09:00:00+02:00'))).toBe(KEY)
  })
})

describe('parseInstanceKey', () => {
  it('zerlegt die Adresse wieder', () => {
    expect(parseInstanceKey(KEY)).toEqual({ seriesId: SERIE, occurrenceStart: ZEIT })
  })

  it('ist die Umkehrung von instanceKeyOf', () => {
    const zurück = parseInstanceKey(instanceKeyOf(SERIE, ZEIT))
    expect(zurück?.occurrenceStart.getTime()).toBe(ZEIT.getTime())
  })

  // Eine schlichte UUID ist keine Instanzadresse - genau daran unterscheidet
  // die API eine bestehende Zeile von einer erst zu erzeugenden.
  it('weist eine gewöhnliche ID ab', () => {
    expect(parseInstanceKey(SERIE)).toBeNull()
    expect(isInstanceKey(SERIE)).toBe(false)
    expect(isInstanceKey(KEY)).toBe(true)
  })

  // Sonst hätte dieselbe Instanz zwei Namen, und jede Zwischenspeicherung
  // hielte sie doppelt.
  it('lässt nur die kanonische Schreibweise gelten', () => {
    expect(parseInstanceKey(`${SERIE}@2026-09-07T07:00:00Z`)).toBeNull()
    expect(parseInstanceKey(`${SERIE}@2026-09-07T09:00:00+02:00`)).toBeNull()
  })

  it('weist Unfug ab', () => {
    expect(parseInstanceKey('')).toBeNull()
    expect(parseInstanceKey('@')).toBeNull()
    expect(parseInstanceKey(`@2026-09-07T07:00:00.000Z`)).toBeNull()
    expect(parseInstanceKey(`${SERIE}@`)).toBeNull()
    expect(parseInstanceKey(`${SERIE}@kein-datum`)).toBeNull()
  })
})
