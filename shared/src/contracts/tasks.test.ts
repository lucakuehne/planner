import { describe, expect, it } from 'vitest'
import { createTaskSchema, taskFilterSchema, updateTaskSchema } from './tasks.js'

/**
 * Priorität weg, eigene Reihenfolge (`docs/entwurf-orte-reihenfolge-nachfragen.md`, R1a).
 */
describe('Aufgaben ohne Priorität', () => {
  // Ein Gerät vor dem Neuladen und gespeicherte Diktat-Ergebnisse schicken
  // die Priorität noch eine Weile mit: angenommen und still verworfen.
  it('verwirft eine mitgeschickte Priorität still', () => {
    const create = createTaskSchema.parse({ title: 'Auto waschen', priority: 'HIGH' })
    expect('priority' in create).toBe(false)
    const update = updateTaskSchema.parse({ priority: 'URGENT', title: 'Neu' })
    expect(update).toEqual({ title: 'Neu' })
  })

  it('liest die alte Sortierung «priority» als eigene Reihenfolge', () => {
    expect(taskFilterSchema.parse({ sort: 'priority' }).sort).toBe('manual')
    expect(taskFilterSchema.parse({ sort: 'dueDate' }).sort).toBe('dueDate')
    expect(taskFilterSchema.safeParse({ sort: 'wichtig' }).success).toBe(false)
  })

  it('verwirft einen alten Prioritätsfilter, statt den ganzen Filter zu verlieren', () => {
    const filter = taskFilterSchema.parse({ priorities: ['HIGH'], query: 'Garten' })
    expect(filter).toEqual({ query: 'Garten' })
  })

  it('kennt «vor» und «hinter» beim Umsortieren', () => {
    expect(updateTaskSchema.parse({ sortBeforeTaskId: null })).toEqual({ sortBeforeTaskId: null })
    expect(updateTaskSchema.parse({ sortAfterTaskId: 'a' })).toEqual({ sortAfterTaskId: 'a' })
  })
})
