import { describe, expect, it } from 'vitest'
import { isNeededSoon } from '../procurement/hints.js'
import { createEventSchema, eventWritableFields, updateEventSchema } from './events.js'
import { createShopSchema, updateShopSchema } from './procurement.js'
import { eventTemplatePayloadSchema, taskTemplatePayloadSchema } from './templates.js'
import {
  createTaskSchema,
  MAX_TASK_PLACES,
  taskFilterSchema,
  taskWritableFields,
  updateTaskSchema,
} from './tasks.js'

/**
 * Orte (`docs/entwurf-orte-reihenfolge-nachfragen.md`, O1–O3): die Verträge.
 */
describe('Orte im Vertrag', () => {
  it('Orte: Adresse und Website, Website nur mit http(s)', () => {
    expect(
      createShopSchema.parse({
        name: 'PrepMyMeal',
        kind: 'ONLINE',
        websiteUrl: ' https://prepmymeal.ch ',
      }),
    ).toEqual({ name: 'PrepMyMeal', kind: 'ONLINE', websiteUrl: 'https://prepmymeal.ch' })
    expect(createShopSchema.safeParse({ name: 'X', websiteUrl: 'prepmymeal.ch' }).success).toBe(
      false,
    )
    expect(createShopSchema.safeParse({ name: 'X', address: 'a'.repeat(301) }).success).toBe(false)
    expect(updateShopSchema.parse({ address: null, websiteUrl: null })).toEqual({
      address: null,
      websiteUrl: null,
    })
  })

  it('Aufgaben: mögliche Orte bis 10, Filter nach Ort', () => {
    const ids = Array.from({ length: MAX_TASK_PLACES }, (_, i) => `id-${i}`)
    expect(createTaskSchema.parse({ title: 'Auto waschen', placeIds: ids }).placeIds).toEqual(ids)
    expect(updateTaskSchema.safeParse({ placeIds: [...ids, 'zu-viel'] }).success).toBe(false)
    expect(taskFilterSchema.parse({ placeId: 'p' })).toEqual({ placeId: 'p' })
  })

  it('Orte sind keine Regelfelder (wie der Gang-Ort)', () => {
    expect('placeIds' in taskWritableFields).toBe(false)
    expect('shopId' in taskWritableFields).toBe(false)
    expect('placeId' in eventWritableFields).toBe(false)
  })

  it('Termine: Ort aus der Liste oder frei', () => {
    expect(createEventSchema.parse({ title: 'Coiffeur', placeId: 'p' }).placeId).toBe('p')
    expect(updateEventSchema.parse({ placeId: null, location: 'bei Anna' })).toEqual({
      placeId: null,
      location: 'bei Anna',
    })
  })

  it('Vorlagen tragen Orte gezielt', () => {
    expect(taskTemplatePayloadSchema.parse({ placeIds: ['a', 'b'] })).toEqual({
      placeIds: ['a', 'b'],
    })
    expect(eventTemplatePayloadSchema.parse({ placeId: 'p', location: 'Coop' })).toEqual({
      placeId: 'p',
      location: 'Coop',
    })
  })

  it('«bald gebraucht» für Online-Orte: bis in drei Tagen oder vorbei', () => {
    expect(isNeededSoon('2026-12-04', '2026-12-01')).toBe(true)
    expect(isNeededSoon('2026-11-20', '2026-12-01')).toBe(true)
    expect(isNeededSoon('2026-12-05', '2026-12-01')).toBe(false)
    expect(isNeededSoon(null, '2026-12-01')).toBe(false)
  })
})
