import { describe, expect, it } from 'vitest'
import type { StepWaitDto } from '@planner/shared'
import { agendaTasks, readySteps, runningWaits, runningWaitText } from './current-view'

const task = (id: string, isOverdue = false) => ({ id, isOverdue })
const chips = (...ids: string[]) => ids.map((taskId) => ({ taskId }))

describe('agendaTasks', () => {
  it('ordnet heute, ueberfaellig und morgen nach den Chips zu', () => {
    const result = agendaTasks(
      {
        overdue: chips('alt'),
        dueToday: chips('heute'),
        dueTomorrow: chips('morgen'),
        ready: [],
        running: [],
      },
      [task('morgen'), task('heute'), task('alt', true), task('anderes')],
    )
    expect(result.overdue.map((t) => t.id)).toEqual(['alt'])
    expect(result.dueToday.map((t) => t.id)).toEqual(['heute'])
    expect(result.dueTomorrow.map((t) => t.id)).toEqual(['morgen'])
  })

  it('stellt heute Faelliges mit verstrichener Frist zu ueberfaellig, nicht zu morgen', () => {
    const result = agendaTasks(
      { overdue: [], dueToday: chips('frueh', 'spaet'), dueTomorrow: [], ready: [], running: [] },
      [task('frueh', true), task('spaet')],
    )
    expect(result.overdue.map((t) => t.id)).toEqual(['frueh'])
    expect(result.dueToday.map((t) => t.id)).toEqual(['spaet'])
    expect(result.dueTomorrow).toEqual([])
  })

  it('folgt der Reihenfolge der Chips, nicht der der Aufgabenliste', () => {
    const result = agendaTasks(
      { overdue: [], dueToday: [], dueTomorrow: chips('b', 'a'), ready: [], running: [] },
      [task('a'), task('b')],
    )
    expect(result.dueTomorrow.map((t) => t.id)).toEqual(['b', 'a'])
  })

  it('zeigt eine Aufgabe nie zweimal', () => {
    const result = agendaTasks(
      {
        overdue: chips('x'),
        dueToday: chips('x', 'y'),
        dueTomorrow: chips('y', 'z'),
        ready: [],
        running: [],
      },
      [task('x', true), task('y'), task('z')],
    )
    expect(result.overdue.map((t) => t.id)).toEqual(['x'])
    expect(result.dueToday.map((t) => t.id)).toEqual(['y'])
    expect(result.dueTomorrow.map((t) => t.id)).toEqual(['z'])
  })

  it('laesst Chips ohne geladene Aufgabe still weg', () => {
    const result = agendaTasks(
      { overdue: [], dueToday: chips('fehlt'), dueTomorrow: [], ready: [], running: [] },
      [],
    )
    expect(result).toEqual({ overdue: [], dueToday: [], ready: [], dueTomorrow: [] })
  })

  it('reiht Bereites hinter heute Faelliges, vor morgen und nie doppelt', () => {
    const result = agendaTasks(
      {
        overdue: [],
        dueToday: chips('heute', 'beides'),
        ready: chips('beides', 'bereit', 'morgen', 'spaet'),
        dueTomorrow: chips('morgen'),
        running: [],
      },
      [task('heute'), task('beides'), task('bereit'), task('morgen'), task('spaet', true)],
    )
    expect(result.dueToday.map((t) => t.id)).toEqual(['heute', 'beides'])
    expect(result.ready.map((t) => t.id)).toEqual(['bereit', 'morgen'])
    expect(result.overdue.map((t) => t.id)).toEqual(['spaet'])
    expect(result.dueTomorrow).toEqual([])
  })

  it('laesst weg, was schon in einer laufenden Wartezeile steht', () => {
    const result = agendaTasks(
      {
        overdue: [],
        dueToday: chips('streichen'),
        ready: [],
        dueTomorrow: chips('streichen'),
        running: chips('streichen'),
      },
      [task('streichen')],
    )
    expect(result).toEqual({ overdue: [], dueToday: [], ready: [], dueTomorrow: [] })
  })
})

describe('Wartezeiten', () => {
  // 11:10 in Zürich.
  const READY = '2026-12-24T10:10:00.000Z'
  const at = (time: string) => new Date(`2026-12-24T${time}Z`)
  const wait = (over: Partial<StepWaitDto> = {}): StepWaitDto => ({
    taskId: 'trockner',
    title: 'In den Trockner',
    parentId: 'waesche',
    parentTitle: 'Wäsche waschen',
    afterTitle: 'Waschen',
    readyAt: READY,
    plannedFor: null,
    ...over,
  })

  it('springt genau auf readyAt von «läuft» zu «bereit»', () => {
    const before = at('10:09:59.999')
    expect(runningWaits([wait()], before)).toHaveLength(1)
    expect(readySteps([wait()], before, '2026-12-24')).toEqual([])
    expect(runningWaits([wait()], at('10:10:00.000'))).toEqual([])
    expect(readySteps([wait()], at('10:10:00.000'), '2026-12-24')).toHaveLength(1)
  })

  it('fasst Schritte derselben Aufgabe zur selben Zeit zusammen, die frueheste Zeile zuerst', () => {
    const lines = runningWaits(
      [
        wait({ taskId: 'spaeter', title: 'Falten', readyAt: '2026-12-24T12:00:00.000Z' }),
        wait(),
        wait({ taskId: 'buegeln', title: 'Bügeln' }),
      ],
      at('10:00:00.000'),
    )
    expect(lines.map((line) => line.tasks.map((entry) => entry.taskId))).toEqual([
      ['trockner', 'buegeln'],
      ['spaeter'],
    ])
    expect(lines[0]).toMatchObject({ openId: 'waesche', title: 'Wäsche waschen' })
    expect(runningWaitText(lines[0]!, at('08:00:00.000'))).toBe(
      'läuft bis 11:10 · danach: In den Trockner, Bügeln',
    )
  })

  it('nennt ohne Elternaufgabe den Vorgänger und oeffnet die Aufgabe selbst', () => {
    const [line] = runningWaits(
      [
        wait({
          taskId: 'streichen',
          title: 'Streichen',
          parentId: null,
          parentTitle: null,
          afterTitle: 'Grundieren',
        }),
      ],
      at('10:00:00.000'),
    )
    expect(line).toMatchObject({ openId: 'streichen', title: 'Grundieren' })
  })

  it('zaehlt erst unter 60 Minuten herunter und nennt einen anderen Tag', () => {
    const line = { readyAt: READY, tasks: [{ taskId: 'trockner', title: 'Trockner' }] }
    expect(runningWaitText(line, at('09:10:00.000'))).toBe('läuft bis 11:10 · danach: Trockner')
    expect(runningWaitText(line, at('09:23:00.000'))).toBe(
      'läuft bis 11:10 · danach: Trockner · noch 47 min',
    )
    expect(runningWaitText(line, at('10:09:30.000'))).toContain('noch 1 min')
    expect(
      runningWaitText({ ...line, readyAt: '2026-12-25T07:10:00.000Z' }, at('09:00:00.000')),
    ).toBe('läuft bis Fr. 25.12., 08:10 · danach: Trockner')
  })

  it('zeigt Bereites mit eigenem spaeterem Tag noch nicht', () => {
    const ids = (plannedFor: string | null) =>
      readySteps([wait({ plannedFor })], at('12:00:00.000'), '2026-12-24')
    expect(ids('2026-12-25')).toEqual([])
    expect(ids('2026-12-24')).toHaveLength(1)
    expect(ids('2026-12-20')).toHaveLength(1)
  })
})
