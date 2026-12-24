import { describe, expect, it } from 'vitest'
import type { StatusCategory } from '../constants.js'
import {
  backwardEdges,
  isStepReady,
  openBlockersOf,
  openEffort,
  stepFlowOf,
  type StepInput,
} from './steps.js'

function step(
  id: string,
  options: {
    status?: StatusCategory
    minutes?: number | null
    after?: Array<Pick<StepInput, 'id' | 'title' | 'statusCategory'>>
  } = {},
): StepInput {
  return {
    id,
    title: id.toUpperCase(),
    statusCategory: options.status ?? 'OPEN',
    estimatedDurationMinutes: options.minutes ?? null,
    blockedBy: (options.after ?? []).map(({ id, title, statusCategory }) => ({
      id,
      title,
      statusCategory,
    })),
  }
}

describe('stepFlowOf', () => {
  it('ist ohne Schritte und ohne Kante zwischen Schritten null', () => {
    expect(stepFlowOf([])).toBeNull()
    expect(stepFlowOf([step('a'), step('b')])).toBeNull()
    // Eine Kante nach aussen macht aus der Checkliste keinen Ablauf.
    expect(stepFlowOf([step('a'), step('b', { after: [step('fremd')] })])).toBeNull()
  })

  it('nennt den ersten bereiten Schritt mit seiner Position über alle Schritte', () => {
    const a = step('a', { status: 'DONE' })
    const b = step('b', { after: [a] })
    const c = step('c', { after: [b] })
    expect(stepFlowOf([a, b, c])).toEqual({
      readyCount: 1,
      next: { id: 'b', title: 'B', position: 2 },
    })
  })

  it('zählt mehrere bereite Schritte', () => {
    const a = step('a')
    expect(stepFlowOf([a, step('b', { after: [a] }), step('c')])).toEqual({
      readyCount: 2,
      next: { id: 'a', title: 'A', position: 1 },
    })
  })

  it('ein abgebrochener Blocker blockiert nicht', () => {
    const a = step('a', { status: 'CANCELLED' })
    expect(stepFlowOf([a, step('b', { after: [a] })])?.next?.id).toBe('b')
  })

  it('ein Blocker ausserhalb der Geschwister zählt mit', () => {
    const a = step('a', { status: 'DONE' })
    const b = step('b', { after: [a, step('fremd', { status: 'ACTIVE' })] })
    expect(stepFlowOf([a, b])).toEqual({ readyCount: 0, next: null })
  })

  it('sind alle erledigt, ist nichts bereit', () => {
    const a = step('a', { status: 'DONE' })
    expect(stepFlowOf([a, step('b', { status: 'DONE', after: [a] })])).toEqual({
      readyCount: 0,
      next: null,
    })
  })
})

describe('openBlockersOf und isStepReady', () => {
  it('nennt nur offene Blocker', () => {
    const waiting = step('x', {
      after: [step('a', { status: 'DONE' }), step('b'), step('c', { status: 'CANCELLED' })],
    })
    expect(openBlockersOf(waiting).map((blocker) => blocker.id)).toEqual(['b'])
    expect(isStepReady(waiting)).toBe(false)
  })

  it('ein erledigter Schritt ist nicht bereit', () => {
    expect(isStepReady(step('a', { status: 'DONE' }))).toBe(false)
    expect(isStepReady(step('a', { status: 'ACTIVE' }))).toBe(true)
  })
})

describe('backwardEdges', () => {
  it('findet nur Kanten, deren Blocker weiter unten steht', () => {
    const b = step('b')
    const a = step('a', { after: [b] })
    const c = step('c', { after: [b, step('fremd')] })
    expect(backwardEdges([a, b, c])).toEqual([{ step: a, blocker: b }])
    expect(backwardEdges([b, a, c])).toEqual([])
  })

  it('schweigt, sobald niemand mehr wartet', () => {
    const done = step('b', { status: 'DONE' })
    expect(backwardEdges([step('a', { after: [done] }), done])).toEqual([])
    const open = step('b')
    expect(backwardEdges([step('a', { status: 'DONE', after: [open] }), open])).toEqual([])
  })
})

describe('openEffort', () => {
  it('summiert die offenen Schritte', () => {
    expect(
      openEffort([
        step('a', { minutes: 60, status: 'DONE' }),
        step('b', { minutes: 15 }),
        step('c', { minutes: 20 }),
      ]),
    ).toEqual({ minutes: 35, missing: 0 })
  })

  it('zählt offene Schritte ohne Dauer', () => {
    expect(openEffort([step('a', { minutes: 35 }), step('b')])).toEqual({ minutes: 35, missing: 1 })
  })

  it('ist ohne jede offene Dauer null', () => {
    expect(openEffort([])).toBeNull()
    expect(openEffort([step('a'), step('b', { minutes: 10, status: 'DONE' })])).toBeNull()
  })
})
