import type { StatusCategory } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import { ApiError, toApiError } from '@/api/client'
import {
  currentBlockers,
  followsPrevious,
  overrideQuestion,
  removedStepNotes,
  startedEarlyText,
  startedWaitNotes,
  stepNoteText,
  stepOrderText,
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

// 11:10 in Zürich, eine Stunde nach NOW.
const READY = '2026-12-24T10:10:00.000Z'
const NOW = new Date('2026-12-24T09:10:00.000Z')

/** Ein Schritt, dessen Vorgänger als Titel (offen) oder fertige Blocker kommen. */
const step = (
  title: string,
  on: Array<string | ReturnType<typeof blocker>> = [],
  over: { statusCategory?: StatusCategory; readyAt?: string | null } = {},
) => ({
  id: title,
  title,
  statusCategory: 'OPEN' as StatusCategory,
  readyAt: null,
  blockedBy: on.map((entry) => (typeof entry === 'string' ? blocker(entry) : entry)),
  ...over,
})

describe('stepsSummary', () => {
  const next = { id: 's2', title: 'Planen', position: 2 }

  const summary = (task: Parameters<typeof stepsSummary>[0], now = NOW) => stepsSummary(task, now)

  it('schweigt ohne Schritte', () => {
    expect(summary({ subtaskCount: 0, openSubtaskCount: 0, stepFlow: null })).toBeNull()
  })

  it('zählt bei einer Checkliste', () => {
    expect(summary({ subtaskCount: 5, openSubtaskCount: 3, stepFlow: null })).toEqual({
      text: '2/5 Schritte',
      ready: null,
    })
  })

  it('nennt bei einem Ablauf den nächsten Schritt', () => {
    expect(
      summary({
        subtaskCount: 3,
        openSubtaskCount: 2,
        stepFlow: { readyCount: 1, next, waiting: [] },
      }),
    ).toEqual({ text: 'Schritt 2/3: Planen', ready: null })
  })

  it('nennt bei mehreren bereiten nur die Zahl', () => {
    expect(
      summary({
        subtaskCount: 3,
        openSubtaskCount: 3,
        stepFlow: { readyCount: 2, next, waiting: [] },
      }),
    ).toEqual({ text: '2 Schritte bereit', ready: null })
  })

  it('sagt, wenn alle offenen Schritte warten', () => {
    expect(
      summary({
        subtaskCount: 3,
        openSubtaskCount: 1,
        stepFlow: { readyCount: 0, next: null, waiting: [] },
      }),
    ).toEqual({ text: 'Kein Schritt bereit', ready: null })
  })

  it('zählt wieder, wenn im Ablauf nichts mehr offen ist', () => {
    expect(
      summary({
        subtaskCount: 3,
        openSubtaskCount: 0,
        stepFlow: { readyCount: 0, next: null, waiting: [] },
      }),
    ).toEqual({ text: '3/3 Schritte', ready: null })
  })

  describe('mit Wartezeit', () => {
    const waiting = { id: 's2', title: 'In den Trockner', position: 2, readyAt: READY }
    const task = {
      subtaskCount: 3,
      openSubtaskCount: 2,
      stepFlow: { readyCount: 0, next: null, waiting: [waiting] },
    }

    it('nennt den frühesten wartenden Schritt mit «ab»', () => {
      expect(summary(task)).toEqual({ text: 'Schritt 2/3: In den Trockner', ready: 'ab 11:10' })
      expect(summary(task, new Date('2026-12-23T09:00:00.000Z'))?.ready).toBe(
        'ab Do. 24.12., 11:10',
      )
    })

    it('springt auf readyAt um, ohne neue Antwort', () => {
      expect(summary(task, new Date(READY))).toEqual({
        text: 'Schritt 2/3: In den Trockner',
        ready: null,
      })
    })

    it('ein bereiter Schritt geht dem wartenden vor, gezählt wird nur Bereites', () => {
      const ready = { id: 's3', title: 'Bügeln', position: 3 }
      const both = { ...task, stepFlow: { readyCount: 1, next: ready, waiting: [waiting] } }
      expect(summary(both)).toEqual({ text: 'Schritt 3/3: Bügeln', ready: null })
      expect(summary(both, new Date(READY))).toEqual({ text: '2 Schritte bereit', ready: null })
    })
  })
})

describe('waitingText', () => {
  it('nennt nur offene Blocker', () => {
    expect(
      waitingText(
        step('Montieren', [
          'Planen',
          blocker('Messen', 'DONE'),
          blocker('Bohren', 'CANCELLED'),
          blocker('Material kaufen', 'ACTIVE'),
        ]),
        NOW,
      ),
    ).toBe('nach: Planen, Material kaufen')
  })

  it('nennt nach den Vorgängern die Zeit, bis sie um ist', () => {
    const waiting = step('Trockner', [blocker('Waschen', 'DONE')], { readyAt: READY })
    expect(waitingText(waiting, NOW)).toBe('ab 11:10')
    expect(waitingText(waiting, new Date(READY))).toBeNull()
    expect(waitingText({ ...waiting, statusCategory: 'DONE' }, NOW)).toBeNull()
  })

  it('schweigt bei bereiten und bei erledigten Schritten', () => {
    expect(waitingText(step('Malen', [blocker('Planen', 'DONE')]), NOW)).toBeNull()
    expect(waitingText(step('Malen', ['Planen'], { statusCategory: 'DONE' }), NOW)).toBeNull()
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

describe('removedStepNotes', () => {
  const removed = { id: 'B', title: 'B' }
  const texts = (before: ReturnType<typeof step>[], after: ReturnType<typeof step>[]) =>
    removedStepNotes(before, after, removed, NOW).map((note) => stepNoteText(note, after, NOW))

  it('nennt, worauf der Nachfolger jetzt wartet', () => {
    expect(
      texts([step('A'), step('B', ['A']), step('C', ['B'])], [step('A'), step('C', ['A'])]),
    ).toEqual(['«C» wartet jetzt auf «A».'])
    expect(
      texts(
        [step('B', ['A', 'A2']), step('C', ['B']), step('D', ['B'])],
        [step('C', ['A', 'A2']), step('D', ['A', 'A2'])],
      ),
    ).toEqual(['«C» wartet jetzt auf «A» und «A2».', '«D» wartet jetzt auf «A» und «A2».'])
  })

  it('nennt die Zeit, wenn der Vorgänger erledigt ist und seine Wartezeit noch läuft', () => {
    expect(
      texts(
        [step('B', [blocker('A', 'DONE')], { readyAt: READY }), step('C', ['B'])],
        [step('C', [blocker('A', 'DONE')], { readyAt: READY })],
      ),
    ).toEqual(['«C» ist ab 11:10 bereit.'])
  })

  it('meldet, wenn mit dem gelöschten auch die laufende Wartezeit wegfällt', () => {
    const waiting = step('C', [blocker('B', 'DONE')], { readyAt: READY })
    expect(texts([waiting], [step('C', [blocker('A', 'DONE')])])).toEqual(['«C» ist jetzt bereit.'])
  })

  it('nennt, wer nicht mehr wartet', () => {
    expect(texts([step('B'), step('C', ['B'])], [step('C')])).toEqual([
      '«C» wartet nicht mehr auf «B».',
    ])
    expect(texts([step('B'), step('C', ['B']), step('D', ['B'])], [step('C'), step('D')])).toEqual([
      '«C», «D» warten nicht mehr auf «B».',
    ])
  })

  it('meldet auch, wenn ein erledigter Schritt geht und dessen offener Vorgänger nachrückt', () => {
    expect(texts([step('C', [blocker('B', 'DONE')])], [step('C', ['A'])])).toEqual([
      '«C» wartet jetzt auf «A».',
    ])
  })

  it('schweigt, wenn sich für niemanden etwas ändert', () => {
    expect(texts([step('C', ['A'])], [step('C', ['A'])])).toEqual([])
    expect(texts([step('C', [blocker('B', 'DONE')])], [step('C')])).toEqual([])
    expect(
      texts(
        [step('C', ['B'], { statusCategory: 'DONE' })],
        [step('C', [], { statusCategory: 'DONE' })],
      ),
    ).toEqual([])
  })
})

describe('startedWaitNotes', () => {
  it('nennt nur Nachfolger des Abgehakten, deren Wartezeit läuft', () => {
    const done = blocker('Waschen', 'DONE')
    expect(
      startedWaitNotes(
        [
          step('Trockner', [done], { readyAt: READY }),
          step('Falten', ['Trockner']),
          step('Aufhängen', [done]),
          step('Anderes', [blocker('Kochen', 'DONE')], { readyAt: READY }),
        ],
        'Waschen',
        NOW,
      ),
    ).toEqual([{ waitingId: 'Trockner' }])
  })
})

describe('stepNoteText', () => {
  const note = { waitingId: 'Trockner' }
  const done = [blocker('Waschen', 'DONE')]

  it('folgt der geänderten Wartezeit und schweigt, wenn sie um ist', () => {
    const later = '2026-12-24T10:40:00.000Z'
    const steps = (readyAt: string | null) => [step('Trockner', done, { readyAt })]
    expect(stepNoteText(note, steps(READY), NOW)).toBe('«Trockner» ist ab 11:10 bereit.')
    expect(stepNoteText(note, steps(later), NOW)).toBe('«Trockner» ist ab 11:40 bereit.')
    expect(stepNoteText(note, steps(READY), new Date(READY))).toBe('')
    expect(stepNoteText(note, [], NOW)).toBe('')
  })
})

describe('startedEarlyText', () => {
  const waiting = step('Trockner', [], { readyAt: READY })

  it('weist nur beim Wechsel auf «in Arbeit» darauf hin', () => {
    expect(startedEarlyText(waiting, 'ACTIVE', NOW)).toBe('«Trockner» ist erst ab 11:10 bereit.')
    expect(startedEarlyText(waiting, 'DONE', NOW)).toBeNull()
    expect(startedEarlyText({ ...waiting, statusCategory: 'ACTIVE' }, 'ACTIVE', NOW)).toBeNull()
    expect(startedEarlyText(waiting, 'ACTIVE', new Date(READY))).toBeNull()
  })
})

describe('overrideQuestion', () => {
  it('fragt mit der Uhrzeit aus der Antwort', () => {
    const error = toApiError(409, {
      message: 'Erst ab 11:10 bereit.',
      code: 'WAITING_UNTIL',
      readyAt: READY,
    })
    const expected = {
      message: 'Erst ab 11:10 bereit. Trotzdem erledigen?',
      confirm: 'Trotzdem erledigen',
    }
    expect(overrideQuestion(error, NOW, 'Trotzdem verschieben')).toEqual({
      ...expected,
      until: READY,
    })
    // Die Uhr des Geräts geht vor: Die Frage bleibt, statt gleich zu verschwinden.
    expect(overrideQuestion(error, new Date(READY), 'Trotzdem verschieben')).toEqual({
      ...expected,
      until: null,
    })
  })

  it('übernimmt bei offenen Vorgängern den Text des Servers und schweigt sonst', () => {
    expect(
      overrideQuestion(
        new ApiError(409, 'Wartet auf A.', {}, 'BLOCKED_BY_DEPENDENCY'),
        NOW,
        'Trotzdem verschieben',
      ),
    ).toEqual({ message: 'Wartet auf A.', confirm: 'Trotzdem verschieben', until: null })
    expect(overrideQuestion(new ApiError(409, 'Offen.', {}, 'OPEN_SUBTASKS'), NOW, '')).toBeNull()
    expect(overrideQuestion(new Error('Netz'), NOW, '')).toBeNull()
  })
})

describe('stepsHeading', () => {
  const timed = (
    estimatedDurationMinutes: number | null,
    statusCategory: StatusCategory = 'OPEN',
  ) => ({
    statusCategory,
    estimatedDurationMinutes,
  })

  it('nennt ohne jede Dauer nur die Zahl', () => {
    expect(stepsHeading([timed(null)])).toBe('1 Schritt')
    expect(stepsHeading([timed(null), timed(null)])).toBe('2 Schritte')
    // Die Dauer eines erledigten Schritts sagt nichts über das, was noch kommt.
    expect(stepsHeading([timed(20, 'DONE'), timed(null)])).toBe('2 Schritte')
  })

  it('zählt die Dauer der offenen Schritte zusammen', () => {
    expect(stepsHeading([timed(60, 'DONE'), timed(15), timed(20)])).toBe('3 Schritte · noch 35 min')
  })

  it('tut nicht genauer, als es ist', () => {
    expect(stepsHeading([timed(35), timed(null), timed(null, 'DONE')])).toBe(
      '3 Schritte · noch mindestens 35 min, 1 ohne Dauer',
    )
  })
})

describe('stepOrderText', () => {
  it('sagt nichts, wenn der Schritt lose ist', () => {
    expect([null, 0, 90].map(stepOrderText)).toEqual([
      '',
      'nach vorherigem',
      'nach vorherigem · Wartezeit 1 h 30 min',
    ])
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
