import { describe, expect, it } from 'vitest'
import { refreshOutcomeOf } from './client'

describe('refreshOutcomeOf', () => {
  it('erneuert bei 2xx', () => {
    expect(refreshOutcomeOf(200)).toBe('ok')
    expect(refreshOutcomeOf(204)).toBe('ok')
  })

  it('verliert die Sitzung nur, wenn der Server ablehnt', () => {
    expect(refreshOutcomeOf(401)).toBe('denied')
    expect(refreshOutcomeOf(403)).toBe('denied')
    expect(refreshOutcomeOf(400)).toBe('denied')
  })

  it('meldet nicht ab, wenn der Server gerade nicht erreichbar ist', () => {
    expect(refreshOutcomeOf(null)).toBe('unavailable')
    expect(refreshOutcomeOf(502)).toBe('unavailable')
    expect(refreshOutcomeOf(503)).toBe('unavailable')
    expect(refreshOutcomeOf(504)).toBe('unavailable')
    expect(refreshOutcomeOf(429)).toBe('unavailable')
  })
})
