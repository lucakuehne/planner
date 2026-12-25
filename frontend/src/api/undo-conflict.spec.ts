import { describe, expect, it } from 'vitest'
import { undoConflictOf } from './queries'

describe('undoConflictOf', () => {
  it('nimmt nur den Konflikt der Felder als Ergebnis', () => {
    const conflict = { status: 'CONFLICT', conflicts: [] }
    expect(undoConflictOf(409, conflict)).toBe(conflict)
    expect(undoConflictOf(409, { code: 'SUCCESSOR_IN_USE', message: 'x' })).toBeNull()
    expect(undoConflictOf(409, undefined)).toBeNull()
    expect(undoConflictOf(201, { status: 'UNDONE' })).toBeNull()
  })
})
