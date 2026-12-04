import { describe, expect, it } from 'vitest'
import { buildSignals, diffFields } from './signals.js'
import { triggerMatches } from './triggers.js'

/**
 * Welche Signale ein Schreibvorgang erzeugt.
 *
 * Geprüft wird auch das Zusammenspiel mit `triggerMatches`: ein Signal, das
 * erzeugt wird, aber zu keinem Auslöser passt, wäre so wertlos wie eines,
 * das fehlt.
 */
const basis = { entityType: 'TASK' as const, entityId: 't1', triggerDate: null }

describe('buildSignals', () => {
  it('meldet das Anlegen und sonst nichts', () => {
    const signals = buildSignals({ ...basis, op: 'CREATED', changes: [] })
    expect(signals.map((s) => s.trigger)).toEqual(['ENTITY_CREATED'])
  })

  it('meldet beim Abhaken Erledigung, Statuswechsel und Feldänderung', () => {
    const signals = buildSignals({
      ...basis,
      op: 'COMPLETED',
      changes: [
        { field: 'statusId', from: 's-offen', to: 's-erledigt' },
        { field: 'statusCategory', from: 'OPEN', to: 'DONE' },
      ],
    })
    expect(signals.map((s) => s.trigger)).toEqual([
      'TASK_COMPLETED',
      'STATUS_CHANGED',
      'FIELD_CHANGED',
    ])

    const nachKategorie = triggerMatches(
      { type: 'STATUS_CHANGED', match: 'CATEGORY', from: null, to: ['DONE'] },
      signals[1]!,
    )
    expect(nachKategorie.fires).toBe(true)
    expect(triggerMatches({ type: 'TASK_COMPLETED' }, signals[0]!).fires).toBe(true)
  })

  it('meldet eine Feldänderung ohne Statuswechsel nur als Feldänderung', () => {
    const signals = buildSignals({
      ...basis,
      op: 'UPDATED',
      changes: [{ field: 'priority', from: 'LOW', to: 'HIGH' }],
    })
    expect(signals.map((s) => s.trigger)).toEqual(['FIELD_CHANGED'])
    expect(triggerMatches({ type: 'FIELD_CHANGED', fields: ['priority'] }, signals[0]!).fires).toBe(
      true,
    )
  })

  it('meldet nichts, wenn sich nichts geändert hat', () => {
    expect(buildSignals({ ...basis, op: 'UPDATED', changes: [] })).toEqual([])
  })

  it('meldet bei Terminen den Terminstatus unter seinem Katalognamen', () => {
    const signals = buildSignals({
      entityType: 'EVENT',
      entityId: 'e1',
      op: 'UPDATED',
      triggerDate: null,
      changes: [{ field: 'status', from: 'PLANNED', to: 'COMPLETED' }],
    })
    expect(signals.map((s) => s.trigger)).toEqual(['EVENT_STATUS_CHANGED', 'FIELD_CHANGED'])
    expect(
      triggerMatches({ type: 'EVENT_STATUS_CHANGED', from: null, to: ['COMPLETED'] }, signals[0]!)
        .fires,
    ).toBe(true)
  })

  // Eine Regel „Aufgabe wird erledigt" darf nicht bei jeder Bearbeitung einer
  // erledigten Aufgabe noch einmal greifen.
  it('meldet keine Erledigung für eine Änderung an einer erledigten Aufgabe', () => {
    const signals = buildSignals({
      ...basis,
      op: 'UPDATED',
      changes: [{ field: 'title', from: 'a', to: 'b' }],
    })
    expect(signals.some((s) => s.trigger === 'TASK_COMPLETED')).toBe(false)
  })
})

describe('diffFields', () => {
  it('vergleicht Zeitpunkte nach ihrem Wert, nicht nach dem Objekt', () => {
    const t = '2026-11-04T13:00:00.000Z'
    expect(diffFields({ startsAt: new Date(t) }, { startsAt: new Date(t) }, ['startsAt'])).toEqual(
      [],
    )
    expect(
      diffFields({ startsAt: new Date(t) }, { startsAt: '2026-11-04T14:00:00.000Z' }, ['startsAt']),
    ).toEqual([{ field: 'startsAt', from: t, to: '2026-11-04T14:00:00.000Z' }])
  })

  it('sieht in einer umsortierten Tag-Liste keine Änderung', () => {
    expect(diffFields({ tagIds: ['a', 'b'] }, { tagIds: ['b', 'a'] }, ['tagIds'])).toEqual([])
    expect(diffFields({ tagIds: ['a'] }, { tagIds: ['a', 'b'] }, ['tagIds'])).toHaveLength(1)
  })

  it('übergeht Felder, die im neuen Zustand nicht vorkommen', () => {
    expect(diffFields({ title: 'a' }, {}, ['title'])).toEqual([])
  })
})
