import { describe, expect, it } from 'vitest'
import {
  applyMove,
  availableCommands,
  canReorder,
  dropRequest,
  gapAt,
  moveRequest,
  normalizeTaskSort,
  orderedBy,
} from './task-order'

const ids = ['a', 'b', 'c', 'd']

describe('Sortierung aus der Adresse', () => {
  it('nimmt die eigene Reihenfolge als Standard und für alte Adressen', () => {
    expect(normalizeTaskSort(undefined)).toBe('manual')
    expect(normalizeTaskSort('priority')).toBe('manual')
    expect(normalizeTaskSort('quatsch')).toBe('manual')
    expect(normalizeTaskSort('dueDate')).toBe('dueDate')
  })

  it('erlaubt Ziehen nur in der eigenen Reihenfolge', () => {
    expect(canReorder('manual')).toBe(true)
    expect(canReorder('dueDate')).toBe(false)
  })
})

describe('Menü und Alt + Pfeil', () => {
  it('springt über die sichtbare Nachbarin', () => {
    expect(moveRequest(ids, 'c', 'up')).toEqual({ sortBeforeTaskId: 'b' })
    expect(moveRequest(ids, 'b', 'down')).toEqual({ sortAfterTaskId: 'c' })
  })

  it('meint mit ganz oben und unten die ganze Gruppe', () => {
    expect(moveRequest(ids, 'c', 'top')).toEqual({ sortAfterTaskId: null })
    expect(moveRequest(ids, 'b', 'bottom')).toEqual({ sortBeforeTaskId: null })
  })

  it('tut am Rand nichts', () => {
    expect(moveRequest(ids, 'a', 'up')).toBeNull()
    expect(moveRequest(ids, 'd', 'down')).toBeNull()
    expect(moveRequest(ids, 'x', 'up')).toBeNull()
  })

  it('bietet nur an, was etwas bewirkt', () => {
    expect(availableCommands(ids, 'a')).toEqual(['down', 'bottom'])
    expect(availableCommands(ids, 'b')).toEqual(['top', 'up', 'down', 'bottom'])
    expect(availableCommands(ids, 'd')).toEqual(['top', 'up'])
    expect(availableCommands(['a'], 'a')).toEqual([])
  })
})

describe('Ziehen', () => {
  it('legt hinter die sichtbare Aufgabe über der Lücke', () => {
    // d zwischen a und b fallen lassen: Lücke 1 in [a, b, c].
    expect(dropRequest(ids, 'd', 1)).toEqual({ sortAfterTaskId: 'a' })
  })

  it('legt ganz oben vor die erste sichtbare', () => {
    expect(dropRequest(ids, 'c', 0)).toEqual({ sortBeforeTaskId: 'a' })
  })

  it('erkennt den gleichen Platz', () => {
    expect(dropRequest(ids, 'b', 1)).toBeNull()
    expect(dropRequest(['a'], 'a', 0)).toBeNull()
  })

  it('legt in eine andere Board-Spalte auch an den alten Index', () => {
    expect(dropRequest(['x', 'y'], 'z', 0, { sameList: false })).toEqual({ sortBeforeTaskId: 'x' })
    expect(dropRequest([], 'z', 0, { sameList: false })).toBeNull()
  })

  it('findet die Lücke über die Mitten der Zeilen', () => {
    const middles = [10, 30, 50]
    expect(gapAt(middles, 5)).toBe(0)
    expect(gapAt(middles, 20)).toBe(1)
    expect(gapAt(middles, 60)).toBe(3)
  })
})

describe('Optimistisch anzeigen', () => {
  it('ordnet wie der Server', () => {
    expect(applyMove(ids, 'd', { sortAfterTaskId: 'a' })).toEqual(['a', 'd', 'b', 'c'])
    expect(applyMove(ids, 'a', { sortBeforeTaskId: 'd' })).toEqual(['b', 'c', 'a', 'd'])
    expect(applyMove(ids, 'c', { sortAfterTaskId: null })).toEqual(['c', 'a', 'b', 'd'])
    expect(applyMove(ids, 'a', { sortBeforeTaskId: null })).toEqual(['b', 'c', 'd', 'a'])
    expect(applyMove(ids, 'a', { sortAfterTaskId: 'fremd' })).toEqual(ids)
  })

  it('sortiert Elemente nach der gemerkten Reihenfolge', () => {
    const items = ids.map((id) => ({ id }))
    expect(orderedBy(items, ['c', 'a']).map((item) => item.id)).toEqual(['c', 'a', 'b', 'd'])
  })
})
