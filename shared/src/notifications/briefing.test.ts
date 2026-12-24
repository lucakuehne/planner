import { describe, expect, it } from 'vitest'
import {
  BRIEFING_LIST_LIMIT,
  composeBriefing,
  describeProcurementBriefing,
  type BriefingSource,
} from './briefing.js'
import type { ProcurementSummaryDto } from '../contracts/procurement.js'

const nichtsZuBesorgen: ProcurementSummaryDto = {
  dueItems: 0,
  arrivingToday: [],
  pickups: [],
  sendsDue: [],
  overdue: 0,
}

const leer: BriefingSource = {
  date: '2026-11-02',
  events: [],
  dueTasks: [],
  overdueTasks: [],
  capacity: { capacityMinutes: null, occupiedMinutes: 0, isOverloaded: false },
}

describe('describeProcurementBriefing', () => {
  it('nennt nur, was ansteht, in fester Reihenfolge', () => {
    expect(
      describeProcurementBriefing({
        dueItems: 3,
        arrivingToday: [{ id: 's1', title: 'Monitor' }],
        pickups: [
          { id: 's2', title: 'Paket', place: 'Post', until: null },
          { id: 's3', title: 'Schuhe', place: null, until: '2026-11-04' },
        ],
        sendsDue: [],
        overdue: 1,
      }),
    ).toBe('Besorgen: 1 Paket kommt, 2 abholen, 1 überfällig, 3 Artikel fällig')
  })

  it('spricht von mehreren Paketen in der Mehrzahl', () => {
    expect(
      describeProcurementBriefing({
        ...nichtsZuBesorgen,
        arrivingToday: [
          { id: 'a', title: 'A' },
          { id: 'b', title: 'B' },
        ],
        sendsDue: [{ id: 'c', title: 'C', date: null }],
      }),
    ).toBe('Besorgen: 2 Pakete kommen, 1 aufgeben')
  })

  it('schweigt, wenn nichts ansteht', () => {
    expect(describeProcurementBriefing(nichtsZuBesorgen)).toBeNull()
  })
})

describe('composeBriefing', () => {
  it('nennt Bereites neben Fälligem', () => {
    const briefing = composeBriefing({
      ...leer,
      dueTasks: [{ taskId: 't1', title: 'Offerte' }],
      readyTasks: [{ taskId: 't2', title: 'Zusammenlegen', parentTitle: 'Wäsche waschen' }],
    })
    expect(briefing.body).toBe('1 Aufgabe fällig · 1 Aufgabe bereit')
    expect(briefing.payload).toMatchObject({
      dueCount: 1,
      readyCount: 1,
      readyTasks: [{ id: 't2', title: 'Zusammenlegen', parentTitle: 'Wäsche waschen' }],
    })
  })

  it('hängt die Besorgen-Zeile an und legt die Lage in die Nutzlast', () => {
    const procurement = { ...nichtsZuBesorgen, overdue: 2 }
    const briefing = composeBriefing({ ...leer, procurement })
    expect(briefing.body).toBe('Besorgen: 2 überfällig')
    expect(briefing.payload.procurement).toEqual(procurement)
  })

  it('lässt die Zeile bei lauter Nullen weg', () => {
    const briefing = composeBriefing({ ...leer, procurement: nichtsZuBesorgen })
    expect(briefing.body).toBe('Nichts geplant, nichts fällig.')
    expect(briefing.payload.procurement).toEqual(nichtsZuBesorgen)
  })

  it('setzt ohne Besorgen-Lage null in die Nutzlast', () => {
    expect(composeBriefing(leer).payload.procurement).toBeNull()
  })

  it('nennt Datum, Termine, Fälliges, Überfälliges und die Auslastung', () => {
    const briefing = composeBriefing({
      ...leer,
      events: [
        { id: 'e2', title: 'Zahnarzt', startsAt: '2026-11-02T13:00:00.000Z', isAllDay: false },
        { id: 'e1', title: 'Rapport', startsAt: '2026-11-02T08:00:00.000Z', isAllDay: false },
      ],
      dueTasks: [{ taskId: 't1', title: 'Offerte' }],
      overdueTasks: [
        { taskId: 't2', title: 'Steuern', date: '2026-10-30' },
        { taskId: 't3', title: 'Reifen', date: '2026-10-31' },
      ],
      capacity: { capacityMinutes: 480, occupiedMinutes: 330, isOverloaded: false },
    })
    expect(briefing.title).toBe('Dein Tag: Montag, 2. November')
    expect(briefing.body).toBe(
      '2 Termine, der erste um 09:00 · 1 Aufgabe fällig · 2 überfällig · 5 h 30 min von 8 h verplant',
    )
    // Chronologisch, nicht in der gelieferten Reihenfolge.
    expect(briefing.payload.events.map((e) => e.title)).toEqual(['Rapport', 'Zahnarzt'])
  })

  it('sagt an einem leeren Tag genau das', () => {
    expect(composeBriefing(leer).body).toBe('Nichts geplant, nichts fällig.')
  })

  it('meldet ohne Kapazität nur die verplante Zeit, und eine Überlastung ausdrücklich', () => {
    expect(
      composeBriefing({
        ...leer,
        capacity: { capacityMinutes: null, occupiedMinutes: 90, isOverloaded: false },
      }).body,
    ).toBe('1 h 30 min verplant')
    expect(
      composeBriefing({
        ...leer,
        capacity: { capacityMinutes: 240, occupiedMinutes: 300, isOverloaded: true },
      }).body,
    ).toBe('5 h von 4 h verplant — überlastet')
  })

  it('nennt bei einem Schritt die Aufgabe dazu', () => {
    const { payload } = composeBriefing({
      ...leer,
      dueTasks: [{ taskId: 't1', title: 'Karton kaufen', parentTitle: 'Umzug' }],
      overdueTasks: [{ taskId: 't2', title: 'Steuern', date: '2026-10-30' }],
    })
    expect(payload.dueTasks[0]).toEqual({ id: 't1', title: 'Karton kaufen', parentTitle: 'Umzug' })
    expect(payload.overdueTasks[0]!.parentTitle).toBeNull()
  })

  it('begrenzt die Listen, zählt aber alles', () => {
    const viele = Array.from({ length: 12 }, (_, i) => ({ taskId: `t${i}`, title: `Aufgabe ${i}` }))
    const briefing = composeBriefing({ ...leer, dueTasks: viele })
    expect(briefing.payload.dueTasks).toHaveLength(BRIEFING_LIST_LIMIT)
    expect(briefing.payload.dueCount).toBe(12)
    expect(briefing.body).toBe('12 Aufgaben fällig')
  })

  it('nennt bei nur ganztägigen Terminen keine erste Uhrzeit', () => {
    const briefing = composeBriefing({
      ...leer,
      events: [{ id: 'e', title: 'Ferien', startsAt: '2026-11-01T23:00:00.000Z', isAllDay: true }],
    })
    expect(briefing.body).toBe('1 Termin')
  })
})
