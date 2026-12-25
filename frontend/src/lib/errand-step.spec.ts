import type { TaskDto } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import { undatedErrandSteps } from './errand-step'

const parent = (latestEndAt: string | null = null) => ({
  id: 'p',
  title: 'Kabel verlegen',
  statusCategory: 'OPEN' as const,
  latestEndAt,
})

function step(id: string, overrides: Partial<TaskDto> = {}): TaskDto {
  return {
    id,
    title: id,
    shopId: 'baumarkt',
    parent: parent(),
    statusCategory: 'OPEN',
    seriesId: null,
    earliestStartAt: null,
    latestStartAt: null,
    latestEndAt: null,
    plannedMinutes: 0,
    ...overrides,
  } as TaskDto
}
const ids = (tasks: TaskDto[]) => undatedErrandSteps(tasks, 'baumarkt').map((task) => task.id)

describe('undatedErrandSteps', () => {
  it('nimmt nur offene Schritte dieses Orts ohne jedes Datum', () => {
    const day = '2026-12-30T23:00:00.000Z'
    expect(
      ids([
        step('passt'),
        step('blockiert', { statusCategory: 'BLOCKED' }),
        step('anderer Ort', { shopId: 'coop' }),
        step('nur möglicher Ort', { shopId: null }),
        step('eigene Aufgabe', { parent: null }),
        step('erledigt', { statusCategory: 'DONE' }),
        step('Aufgabe erledigt', { parent: { ...parent(), statusCategory: 'DONE' } }),
        step('Serie', { seriesId: 's' }),
        step('ab', { earliestStartAt: day }),
        step('spätestens beginnen', { latestStartAt: day }),
        step('bis', { latestEndAt: day }),
        step('im Kalender', { plannedMinutes: 30 }),
      ]),
    ).toEqual(['passt', 'blockiert'])
  })

  it('stellt die dringendste Aufgabe voran, ohne Frist zuletzt', () => {
    expect(
      ids([
        step('offen'),
        step('später', { parent: parent('2027-01-31T23:00:00.000Z') }),
        step('bald', { parent: parent('2026-12-31T23:00:00.000Z') }),
      ]),
    ).toEqual(['bald', 'später', 'offen'])
  })
})
