import { describe, expect, it } from 'vitest'
import {
  InvalidDurationError,
  addDuration,
  parseDurationMs,
  parseDurationSeconds,
} from './duration.js'

describe('parseDurationMs', () => {
  it('versteht alle unterstuetzten Einheiten', () => {
    expect(parseDurationMs('250ms')).toBe(250)
    expect(parseDurationMs('30s')).toBe(30_000)
    expect(parseDurationMs('15m')).toBe(900_000)
    expect(parseDurationMs('12h')).toBe(43_200_000)
    expect(parseDurationMs('30d')).toBe(2_592_000_000)
  })

  it('nimmt eine Zahl ohne Einheit als Sekunden', () => {
    expect(parseDurationMs('900')).toBe(900_000)
  })

  it('ignoriert umgebende Leerzeichen', () => {
    expect(parseDurationMs('  15m  ')).toBe(900_000)
  })

  it('akzeptiert 0', () => {
    expect(parseDurationMs('0')).toBe(0)
    expect(parseDurationMs('0d')).toBe(0)
  })

  it('lehnt alles ab, was nicht genau dem Muster entspricht', () => {
    for (const bad of ['', '15 m', '-5m', '1.5h', '15min', 'm15', '15M', 'fuenf', '1e3s']) {
      expect(() => parseDurationMs(bad), bad).toThrow(InvalidDurationError)
    }
  })
})

describe('parseDurationSeconds', () => {
  it('rundet auf ganze Sekunden ab', () => {
    expect(parseDurationSeconds('1500ms')).toBe(1)
    expect(parseDurationSeconds('15m')).toBe(900)
  })
})

describe('addDuration', () => {
  it('addiert die Dauer auf den Ausgangszeitpunkt', () => {
    const from = new Date('2026-09-03T10:00:00Z')
    expect(addDuration(from, '15m').toISOString()).toBe('2026-09-03T10:15:00.000Z')
    expect(addDuration(from, '30d').toISOString()).toBe('2026-10-03T10:00:00.000Z')
  })

  it('rechnet in echter verstrichener Zeit, nicht in Ortszeit', () => {
    // Ueber die Zeitumstellung hinweg: 1 Tag = exakt 24h Realzeit.
    const from = new Date('2026-03-28T23:00:00Z')
    expect(addDuration(from, '1d').toISOString()).toBe('2026-03-29T23:00:00.000Z')
  })
})
