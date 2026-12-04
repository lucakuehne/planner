import type { StatusSetDto, TaskDto } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import { canMoveCards, columnKeyOf, statusColumns } from './useBoardColumns'

/**
 * Die Spaltenlogik des Boards.
 *
 * Zwei Dinge, die auf dem Schirm leicht falsch aussehen, ohne aufzufallen:
 * Spalten in Lieferreihenfolge statt in der vom Benutzer gewählten, und
 * Karten, die sich ziehen lassen, obwohl der Server den Zug ablehnen wird.
 */
const VOLL: StatusSetDto = {
  id: 'set-1',
  name: 'Standard',
  statuses: [
    { id: 's-done', name: 'Erledigt', color: '#16A34A', category: 'DONE', sortOrder: 30 },
    { id: 's-open', name: 'Backlog', color: '#6B7280', category: 'OPEN', sortOrder: 10 },
    { id: 's-ready', name: 'Bereit', color: '#2563EB', category: 'OPEN', sortOrder: 20 },
  ],
}

describe('statusColumns', () => {
  it('ordnet nach sortOrder, nicht nach Eingabereihenfolge', () => {
    expect(statusColumns(VOLL).map((column) => column.label)).toEqual([
      'Backlog',
      'Bereit',
      'Erledigt',
    ])
  })

  it('führt Id, Farbe und Kategorie mit', () => {
    const [first] = statusColumns(VOLL)
    expect(first).toEqual({ key: 's-open', label: 'Backlog', color: '#6B7280', category: 'OPEN' })
  })

  it('verändert das gelieferte Set nicht', () => {
    // Das Set liegt im Abfrage-Zwischenspeicher; ein Sortieren an Ort und
    // Stelle verschöbe es für jede andere Ansicht mit.
    statusColumns(VOLL)
    expect(VOLL.statuses[0]!.id).toBe('s-done')
  })
})

describe('columnKeyOf', () => {
  it('legt die Aufgabe in die Spalte ihres Status', () => {
    const task = { id: 't-1', statusId: 's-ready', statusCategory: 'OPEN' } as TaskDto
    expect(columnKeyOf(task)).toBe('s-ready')
  })
})

describe('canMoveCards', () => {
  it('lässt Besitzer und Mitglieder ziehen', () => {
    expect(canMoveCards('OWNER')).toBe(true)
    expect(canMoveCards('MEMBER')).toBe(true)
  })

  it('sperrt, wer nur lesen darf', () => {
    // Sonst liesse sich die Karte ziehen und der Server lehnte sie danach ab.
    expect(canMoveCards('VIEWER')).toBe(false)
  })

  it('sperrt, solange die Rolle nicht bekannt ist', () => {
    expect(canMoveCards(undefined)).toBe(false)
  })
})
