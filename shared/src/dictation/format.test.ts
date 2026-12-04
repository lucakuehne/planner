import { describe, expect, it } from 'vitest'
import { formatDictationDay } from './format.js'

const HEUTE = '2026-12-02'

describe('formatDictationDay', () => {
  it('zeigt Wochentag und Tag ohne Jahr im laufenden Jahr', () => {
    expect(formatDictationDay('2026-12-03', HEUTE)).toBe('Do 03.12.')
    expect(formatDictationDay('2026-12-02', HEUTE)).toBe('Mi 02.12.')
    expect(formatDictationDay('2026-01-05', HEUTE)).toBe('Mo 05.01.')
  })

  it('zeigt das Jahr, wenn der Tag in einem anderen Jahr liegt', () => {
    expect(formatDictationDay('2027-01-15', HEUTE)).toBe('Fr 15.01.2027')
    expect(formatDictationDay('2027-11-28', HEUTE)).toBe('So 28.11.2027')
    expect(formatDictationDay('2025-12-31', HEUTE)).toBe('Mi 31.12.2025')
  })
})
