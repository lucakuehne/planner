import { revertRequest, type DictationTargetSnapshot, type TouchedField } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import { removeAppendedNote, undoDecision } from './dictation-change.service'

const before: Extract<DictationTargetSnapshot, { kind: 'EVENT' }> = {
  kind: 'EVENT',
  title: 'Physio',
  allDay: false,
  date: '2026-12-03',
  endDate: null,
  startTime: '14:00',
  endTime: '15:00',
  location: null,
  placeId: null,
  status: 'PLANNED',
  seriesId: null,
  deliveryWindow: false,
}
const after = { ...before, date: '2026-12-07', startTime: '10:00', endTime: '11:00' }

describe('undoDecision', () => {
  it('UPDATE: noch so → zurück; von Hand geändert → Konflikt; weg → GONE', () => {
    expect(undoDecision('UPDATE', after, { after, touched: ['timing'] })).toBe('UNDO')
    expect(
      undoDecision('UPDATE', { ...after, startTime: '11:00' }, { after, touched: ['timing'] }),
    ).toBe('CONFLICT')
    // Ein anderes Feld (Ort) blockiert nicht.
    expect(
      undoDecision('UPDATE', { ...after, location: 'Praxis' }, { after, touched: ['timing'] }),
    ).toBe('UNDO')
    expect(undoDecision('UPDATE', null, { after, touched: ['timing'] })).toBe('GONE')
  })

  it('UPDATE mit Notiz: angehängter Teil nicht mehr am Ende → Konflikt', () => {
    expect(
      undoDecision('UPDATE', after, { after, touched: ['note'] }, { noteStillThere: false }),
    ).toBe('CONFLICT')
  })

  it('DONE: schon wieder offen → ALREADY; anderer Zustand → Konflikt', () => {
    const done = { ...before, status: 'COMPLETED' as const }
    expect(undoDecision('DONE', done, { after: done, touched: ['status'] })).toBe('UNDO')
    expect(undoDecision('DONE', before, { after: done, touched: ['status'] })).toBe('ALREADY')
    const task: DictationTargetSnapshot = {
      kind: 'TASK',
      title: 'x',
      fromDate: null,
      dueDate: null,
      estimatedMinutes: null,
      places: [],
      errand: false,
      openSteps: [],
      parent: null,
      statusCategory: 'DONE',
    }
    expect(
      undoDecision(
        'DONE',
        { ...task, statusCategory: 'CANCELLED' },
        { after: task, touched: ['status'] },
      ),
    ).toBe('UNDO')
  })

  // Rückgängig-Angaben von vor dem Wegfall der Priorität (bis 24 Stunden alt):
  // `priority` in `touched` wird übersprungen, der Rest gilt.
  it('überspringt eine frühere Priorität in den Rückgängig-Angaben', () => {
    const task: DictationTargetSnapshot = {
      kind: 'TASK',
      title: 'Miete zahlen',
      fromDate: null,
      dueDate: '2026-12-31',
      estimatedMinutes: null,
      places: [],
      errand: false,
      openSteps: [],
      parent: null,
      statusCategory: 'OPEN',
    }
    const legacy = ['priority', 'title'] as unknown as TouchedField[]
    expect(undoDecision('UPDATE', task, { after: task, touched: legacy })).toBe('UNDO')
    const action = revertRequest({ ...task, title: 'Miete' }, legacy)
    expect(action).toEqual({
      kind: 'TASK',
      op: 'UPDATE',
      update: { title: 'Miete' },
      noteAppend: null,
    })
  })

  it('DELETE: im Papierkorb → zurück; schon da → ALREADY; endgültig weg → GONE', () => {
    expect(undoDecision('DELETE', null, { after: null, touched: [] }, { inTrash: true })).toBe(
      'UNDO',
    )
    expect(undoDecision('DELETE', before, { after: null, touched: [] }, { inTrash: false })).toBe(
      'ALREADY',
    )
    expect(undoDecision('DELETE', null, { after: null, touched: [] }, { inTrash: false })).toBe(
      'GONE',
    )
  })

  it('«liegt bereit»: nur solange bereit und nicht erledigt', () => {
    const ready: DictationTargetSnapshot = {
      kind: 'SHIPMENT',
      title: 'Paket',
      shipmentType: 'READY',
      done: false,
      expectedOn: null,
      pickupUntil: null,
      sendBy: null,
      tracking: null,
      merchant: null,
      pickupPlace: null,
    }
    expect(undoDecision('UPDATE', ready, { after: ready, touched: ['ready'] })).toBe('UNDO')
    expect(
      undoDecision('UPDATE', { ...ready, done: true }, { after: ready, touched: ['ready'] }),
    ).toBe('CONFLICT')
  })
})

describe('removeAppendedNote', () => {
  it('entfernt genau das Angehängte', () => {
    expect(removeAppendedNote('Alt\n\nBadetuch', 'Badetuch')).toBe('Alt')
    expect(removeAppendedNote('Badetuch', 'Badetuch')).toBeNull()
    expect(removeAppendedNote('Badetuch und mehr', 'Badetuch')).toBe(false)
  })
})
