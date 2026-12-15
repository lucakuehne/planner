import { describe, expect, it } from 'vitest'
import { createTaskSchema, taskFilterSchema, updateTaskSchema } from './tasks.js'

/**
 * Priorität weg, eigene Reihenfolge (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * R1a), seit dem Aufräumen A1 ohne Sonderfälle: Die Verträge kennen die
 * Priorität nicht mehr; unbekannte Felder streift zod ab.
 */
describe('Aufgaben ohne Priorität', () => {
  // Ein altes Gerät vor dem Neuladen kann die Priorität noch mitschicken:
  // Sie fällt als unbekanntes Feld weg, der Rest gilt.
  it('streift eine mitgeschickte Priorität ab', () => {
    const create = createTaskSchema.parse({ title: 'Auto waschen', priority: 'HIGH' })
    expect('priority' in create).toBe(false)
    const update = updateTaskSchema.parse({ priority: 'URGENT', title: 'Neu' })
    expect(update).toEqual({ title: 'Neu' })
  })

  it('kennt nur die heutigen Sortierungen; «priority» liest das Gerät als eigene Reihenfolge', () => {
    expect(taskFilterSchema.parse({ sort: 'dueDate' }).sort).toBe('dueDate')
    expect(taskFilterSchema.safeParse({ sort: 'priority' }).success).toBe(false)
    expect(taskFilterSchema.safeParse({ sort: 'wichtig' }).success).toBe(false)
  })

  it('ein alter Prioritätsfilter fällt weg, statt den ganzen Filter zu verlieren', () => {
    const filter = taskFilterSchema.parse({ priorities: ['HIGH'], query: 'Garten' })
    expect(filter).toEqual({ query: 'Garten' })
  })

  it('der alte Ortsfilter `shopId` heisst nur noch `placeId`', () => {
    expect(taskFilterSchema.parse({ shopId: 'a' })).toEqual({})
    expect(taskFilterSchema.parse({ placeId: 'a' })).toEqual({ placeId: 'a' })
  })

  it('kennt «vor» und «hinter» beim Umsortieren', () => {
    expect(updateTaskSchema.parse({ sortBeforeTaskId: null })).toEqual({ sortBeforeTaskId: null })
    expect(updateTaskSchema.parse({ sortAfterTaskId: 'a' })).toEqual({ sortAfterTaskId: 'a' })
  })
})
