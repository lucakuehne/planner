import { describe, expect, it } from 'vitest'
import { agendaTasks } from './current-view'

const task = (id: string, isOverdue = false) => ({ id, isOverdue })
const chips = (...ids: string[]) => ids.map((taskId) => ({ taskId }))

describe('agendaTasks', () => {
  it('ordnet heute, ueberfaellig und morgen nach den Chips zu', () => {
    const result = agendaTasks(
      { overdue: chips('alt'), dueToday: chips('heute'), dueTomorrow: chips('morgen') },
      [task('morgen'), task('heute'), task('alt', true), task('anderes')],
    )
    expect(result.overdue.map((t) => t.id)).toEqual(['alt'])
    expect(result.dueToday.map((t) => t.id)).toEqual(['heute'])
    expect(result.dueTomorrow.map((t) => t.id)).toEqual(['morgen'])
  })

  it('stellt heute Faelliges mit verstrichener Frist zu ueberfaellig, nicht zu morgen', () => {
    const result = agendaTasks(
      { overdue: [], dueToday: chips('frueh', 'spaet'), dueTomorrow: [] },
      [task('frueh', true), task('spaet')],
    )
    expect(result.overdue.map((t) => t.id)).toEqual(['frueh'])
    expect(result.dueToday.map((t) => t.id)).toEqual(['spaet'])
    expect(result.dueTomorrow).toEqual([])
  })

  it('folgt der Reihenfolge der Chips, nicht der der Aufgabenliste', () => {
    const result = agendaTasks({ overdue: [], dueToday: [], dueTomorrow: chips('b', 'a') }, [
      task('a'),
      task('b'),
    ])
    expect(result.dueTomorrow.map((t) => t.id)).toEqual(['b', 'a'])
  })

  it('zeigt eine Aufgabe nie zweimal', () => {
    const result = agendaTasks(
      { overdue: chips('x'), dueToday: chips('x', 'y'), dueTomorrow: chips('y', 'z') },
      [task('x', true), task('y'), task('z')],
    )
    expect(result.overdue.map((t) => t.id)).toEqual(['x'])
    expect(result.dueToday.map((t) => t.id)).toEqual(['y'])
    expect(result.dueTomorrow.map((t) => t.id)).toEqual(['z'])
  })

  it('laesst Chips ohne geladene Aufgabe still weg', () => {
    const result = agendaTasks({ overdue: [], dueToday: chips('fehlt'), dueTomorrow: [] }, [])
    expect(result).toEqual({ overdue: [], dueToday: [], dueTomorrow: [] })
  })
})
