import { describe, expect, it } from 'vitest'
import type { StatusCategory } from '../constants.js'
import {
  backwardEdges,
  isStepReady,
  openBlockersOf,
  openEffort,
  stepFlowAt,
  stepFlowOf as stepFlowOfAt,
  type StepInput,
} from './steps.js'

const NOW = new Date('2026-12-24T10:00:00.000Z')
const stepFlowOf = (steps: readonly StepInput[], now = NOW) => stepFlowOfAt(steps, now)
const minutes = (count: number) => new Date(NOW.getTime() + count * 60_000).toISOString()

function step(
  id: string,
  options: {
    status?: StatusCategory
    minutes?: number | null
    readyAt?: string
    after?: Array<Pick<StepInput, 'id' | 'title' | 'statusCategory'>>
  } = {},
): StepInput {
  return {
    id,
    title: id.toUpperCase(),
    statusCategory: options.status ?? 'OPEN',
    estimatedDurationMinutes: options.minutes ?? null,
    readyAt: options.readyAt ?? null,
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
      waiting: [],
    })
  })

  it('zählt mehrere bereite Schritte', () => {
    const a = step('a')
    expect(stepFlowOf([a, step('b', { after: [a] }), step('c')])).toEqual({
      readyCount: 2,
      next: { id: 'a', title: 'A', position: 1 },
      waiting: [],
    })
  })

  it('ein abgebrochener Blocker blockiert nicht', () => {
    const a = step('a', { status: 'CANCELLED' })
    expect(stepFlowOf([a, step('b', { after: [a] })])?.next?.id).toBe('b')
  })

  it('ein Blocker ausserhalb der Geschwister zählt mit', () => {
    const a = step('a', { status: 'DONE' })
    const b = step('b', { after: [a, step('fremd', { status: 'ACTIVE' })] })
    expect(stepFlowOf([a, b])).toEqual({ readyCount: 0, next: null, waiting: [] })
  })

  it('sind alle erledigt, ist nichts bereit', () => {
    const a = step('a', { status: 'DONE' })
    expect(stepFlowOf([a, step('b', { status: 'DONE', after: [a] })])).toEqual({
      readyCount: 0,
      next: null,
      waiting: [],
    })
  })

  it('trennt bereite von wartenden: nach Zeit, dann nach Position', () => {
    const a = step('a', { status: 'DONE' })
    const steps = [
      a,
      step('b', { after: [a], readyAt: minutes(50) }),
      step('c', { after: [a], readyAt: minutes(20) }),
      step('d', { after: [a], readyAt: minutes(20) }),
      step('e', { after: [a], readyAt: minutes(0) }),
      // Blockiert schlägt wartend; erledigt wartet nicht.
      step('f', { after: [a, step('fremd')], readyAt: minutes(20) }),
      step('g', { after: [a], status: 'DONE', readyAt: minutes(20) }),
    ]
    expect(stepFlowOf(steps)).toEqual({
      readyCount: 1,
      next: { id: 'e', title: 'E', position: 5 },
      waiting: [
        { id: 'c', title: 'C', position: 3, readyAt: minutes(20) },
        { id: 'd', title: 'D', position: 4, readyAt: minutes(20) },
        { id: 'b', title: 'B', position: 2, readyAt: minutes(50) },
      ],
    })
  })
})

describe('stepFlowAt', () => {
  const at = (count: number, seconds = 0) => new Date(Date.parse(minutes(count)) + seconds * 1000)
  const a = step('a', { status: 'DONE' })
  const steps = [
    a,
    step('b', { after: [a], readyAt: minutes(50) }),
    step('c', { after: [a] }),
    step('d', { after: [a], readyAt: minutes(20) }),
  ]
  const flow = stepFlowOf(steps)!

  it('ändert vorher nichts und springt auf die volle Minute um', () => {
    expect(stepFlowAt(flow, at(20, -1))).toBe(flow)
    expect(stepFlowAt(flow, at(20))).toMatchObject({ readyCount: 2, next: { id: 'c' } })
    expect(stepFlowAt(flow, at(20)).waiting.map((entry) => entry.id)).toEqual(['b'])
    // Die kleinste Position gewinnt, auch gegen den bisher nächsten.
    expect(stepFlowAt(flow, at(60))).toEqual({
      readyCount: 3,
      next: { id: 'b', title: 'B', position: 2 },
      waiting: [],
    })
  })

  it('ergibt dasselbe wie frisch gerechnet', () => {
    for (const count of [0, 19, 20, 21, 50, 51]) {
      expect(stepFlowAt(flow, at(count))).toEqual(stepFlowOf(steps, at(count)))
    }
  })
})

describe('openBlockersOf und isStepReady', () => {
  it('nennt nur offene Blocker', () => {
    const waiting = step('x', {
      after: [step('a', { status: 'DONE' }), step('b'), step('c', { status: 'CANCELLED' })],
    })
    expect(openBlockersOf(waiting).map((blocker) => blocker.id)).toEqual(['b'])
    expect(isStepReady(waiting, NOW)).toBe(false)
  })

  it('ein erledigter Schritt ist nicht bereit', () => {
    expect(isStepReady(step('a', { status: 'DONE' }), NOW)).toBe(false)
    expect(isStepReady(step('a', { status: 'ACTIVE' }), NOW)).toBe(true)
  })

  it('ein wartender auch nicht, bis die Zeit um ist', () => {
    const waiting = step('a', { readyAt: minutes(5) })
    expect(isStepReady(waiting, NOW)).toBe(false)
    expect(isStepReady(waiting, new Date(minutes(5)))).toBe(true)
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
