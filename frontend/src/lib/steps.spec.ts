import type { StatusCategory } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import {
  currentBlockers,
  followsPrevious,
  releasedText,
  stepsHeading,
  stepsSummary,
  titleWithParent,
  waitingText,
} from './steps'

const blocker = (title: string, statusCategory: StatusCategory = 'OPEN') => ({
  id: title,
  title,
  statusCategory,
})

describe('stepsSummary', () => {
  const next = { id: 's2', title: 'Planen', position: 2 }

  it('schweigt ohne Schritte', () => {
    expect(stepsSummary({ subtaskCount: 0, openSubtaskCount: 0, stepFlow: null })).toBeNull()
  })

  it('zählt bei einer Checkliste', () => {
    expect(stepsSummary({ subtaskCount: 5, openSubtaskCount: 3, stepFlow: null })).toBe(
      '2/5 Schritte',
    )
  })

  it('nennt bei einem Ablauf den nächsten Schritt', () => {
    expect(
      stepsSummary({ subtaskCount: 3, openSubtaskCount: 2, stepFlow: { readyCount: 1, next } }),
    ).toBe('Schritt 2/3: Planen')
  })

  it('nennt bei mehreren bereiten nur die Zahl', () => {
    expect(
      stepsSummary({ subtaskCount: 3, openSubtaskCount: 3, stepFlow: { readyCount: 2, next } }),
    ).toBe('2 Schritte bereit')
  })

  it('sagt, wenn alle offenen Schritte warten', () => {
    expect(
      stepsSummary({
        subtaskCount: 3,
        openSubtaskCount: 1,
        stepFlow: { readyCount: 0, next: null },
      }),
    ).toBe('Kein Schritt bereit')
  })

  it('zählt wieder, wenn im Ablauf nichts mehr offen ist', () => {
    expect(
      stepsSummary({
        subtaskCount: 3,
        openSubtaskCount: 0,
        stepFlow: { readyCount: 0, next: null },
      }),
    ).toBe('3/3 Schritte')
  })
})

describe('waitingText', () => {
  it('nennt nur offene Blocker', () => {
    expect(
      waitingText({
        statusCategory: 'OPEN',
        blockedBy: [
          blocker('Planen'),
          blocker('Messen', 'DONE'),
          blocker('Bohren', 'CANCELLED'),
          blocker('Material kaufen', 'ACTIVE'),
        ],
      }),
    ).toBe('nach: Planen, Material kaufen')
  })

  it('schweigt bei bereiten und bei erledigten Schritten', () => {
    expect(
      waitingText({ statusCategory: 'OPEN', blockedBy: [blocker('Planen', 'DONE')] }),
    ).toBeNull()
    expect(waitingText({ statusCategory: 'DONE', blockedBy: [blocker('Planen')] })).toBeNull()
  })
})

describe('currentBlockers', () => {
  it('nennt an einer erledigten Aufgabe nichts mehr', () => {
    const blockedBy = [blocker('Planen')]
    expect(currentBlockers({ statusCategory: 'OPEN', blockedBy })).toEqual(blockedBy)
    expect(currentBlockers({ statusCategory: 'DONE', blockedBy })).toEqual([])
  })
})

describe('titleWithParent', () => {
  it('hängt die Elternaufgabe nur an, wenn es eine gibt', () => {
    expect(titleWithParent('Planen', 'Umzug')).toBe('Planen · Umzug')
    expect(titleWithParent('Planen', null)).toBe('Planen')
  })
})

describe('releasedText', () => {
  const step = (title: string, on: string[], statusCategory: StatusCategory = 'OPEN') => ({
    title,
    statusCategory,
    blockedBy: on.map((name) => blocker(name)),
  })
  const removed = { id: 'Packen', title: 'Packen' }

  it('nennt, wer nach dem Löschen nicht mehr wartet', () => {
    expect(releasedText([step('Packen', ['Planen']), step('Putzen', ['Packen'])], removed)).toBe(
      '«Putzen» wartet nicht mehr auf «Packen».',
    )
    expect(releasedText([step('Putzen', ['Packen']), step('Malen', ['Packen'])], removed)).toBe(
      '«Putzen», «Malen» warten nicht mehr auf «Packen».',
    )
  })

  it('schweigt, wenn niemand Offenes auf ihn wartete', () => {
    expect(
      releasedText([step('Putzen', ['Planen']), step('Malen', ['Packen'], 'DONE')], removed),
    ).toBeNull()
  })
})

describe('stepsHeading', () => {
  const step = (
    estimatedDurationMinutes: number | null,
    statusCategory: StatusCategory = 'OPEN',
  ) => ({
    statusCategory,
    estimatedDurationMinutes,
  })

  it('nennt ohne jede Dauer nur die Zahl', () => {
    expect(stepsHeading([step(null)])).toBe('1 Schritt')
    expect(stepsHeading([step(null), step(null)])).toBe('2 Schritte')
    // Die Dauer eines erledigten Schritts sagt nichts über das, was noch kommt.
    expect(stepsHeading([step(20, 'DONE'), step(null)])).toBe('2 Schritte')
  })

  it('zählt die Dauer der offenen Schritte zusammen', () => {
    expect(stepsHeading([step(60, 'DONE'), step(15), step(20)])).toBe('3 Schritte · noch 35 min')
  })

  it('tut nicht genauer, als es ist', () => {
    expect(stepsHeading([step(35), step(null), step(null, 'DONE')])).toBe(
      '3 Schritte · noch mindestens 35 min, 1 ohne Dauer',
    )
  })
})

describe('followsPrevious', () => {
  const steps = [
    { id: 'a', blockedBy: [blocker('c')] },
    { id: 'b', blockedBy: [blocker('a', 'DONE')] },
    { id: 'c', blockedBy: [blocker('a')] },
  ]

  it('gilt nur für das direkt vorherige Geschwister, auch wenn es erledigt ist', () => {
    expect(followsPrevious(steps, 0)).toBe(false)
    expect(followsPrevious(steps, 1)).toBe(true)
    expect(followsPrevious(steps, 2)).toBe(false)
  })
})
