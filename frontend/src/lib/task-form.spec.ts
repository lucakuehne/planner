import type { TaskDto } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import {
  followServer,
  hasUnsavedTemplateFields,
  sameValue,
  taskFormState,
  unchangedBodyKeys,
} from './task-form'

const task = (over: Partial<TaskDto> = {}): TaskDto =>
  ({
    title: 'Umzug',
    descriptionMd: null,
    statusId: 'offen',
    earliestStartAt: null,
    latestStartAt: null,
    latestEndAt: '2026-11-02T23:00:00.000Z',
    estimatedDurationMinutes: 30,
    tagIds: [],
    reminderOffsetMinutes: null,
    places: [],
    notNeeded: [],
    afterCompletion: null,
    afterCompletionDueOffsetDays: null,
    ...over,
  }) as TaskDto

describe('taskFormState', () => {
  it('zeigt die Deadline als letzten Tag, nicht als Grenze danach', () => {
    expect(taskFormState(task()).latestEndAt).toBe('2026-11-02')
  })

  it('ist ohne Aufgabe leer', () => {
    expect(taskFormState(null)).toMatchObject({
      title: '',
      reminderOffsets: [],
      afterCompletion: null,
    })
  })
})

describe('sameValue', () => {
  it('vergleicht den Inhalt', () => {
    expect(sameValue(['a'], ['a'])).toBe(true)
    expect(sameValue(['a'], ['a', 'b'])).toBe(false)
    expect(sameValue({ offset: { count: 1 } }, { offset: { count: 1 } })).toBe(true)
    expect(sameValue({ offset: { count: 1 } }, null)).toBe(false)
    expect(sameValue('', null)).toBe(false)
  })
})

describe('followServer', () => {
  it('zieht Unberührtes nach und lässt Getipptes stehen', () => {
    const before = taskFormState(task())
    const fresh = taskFormState(
      task({ title: 'Umzug Bern', latestEndAt: null, statusId: 'erledigt' }),
    )
    const next = followServer({ ...before, title: 'Mein Umzug' }, before, fresh)
    expect(next).toEqual({ ...fresh, title: 'Mein Umzug' })
  })
})

describe('hasUnsavedTemplateFields', () => {
  it('zählt nur, was eine Vorlage trägt', () => {
    const before = taskFormState(task())
    expect(hasUnsavedTemplateFields({ ...before }, before)).toBe(false)
    expect(hasUnsavedTemplateFields({ ...before, latestEndAt: '', statusId: 'x' }, before)).toBe(
      false,
    )
    expect(hasUnsavedTemplateFields({ ...before, estimatedDurationMinutes: '90' }, before)).toBe(
      true,
    )
    expect(hasUnsavedTemplateFields({ ...before, placeIds: ['a'] }, before)).toBe(true)
  })
})

describe('unchangedBodyKeys', () => {
  const before = taskFormState(task())

  it('nennt alles, woran nichts geändert wurde', () => {
    const keys = unchangedBodyKeys({ ...before, title: 'Neu' }, before)
    expect(keys).not.toContain('title')
    expect(keys).toEqual(expect.arrayContaining(['latestEndAt', 'placeIds', 'afterCompletion']))
  })

  it('schickt die Erinnerung mit, wenn die Deadline wegfällt', () => {
    expect(unchangedBodyKeys({ ...before, latestEndAt: '' }, before)).not.toContain(
      'reminderOffsetMinutes',
    )
  })
})
