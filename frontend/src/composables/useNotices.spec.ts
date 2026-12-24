import type { ShipmentActionResultDto } from '@planner/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { errandNotice } from '@/components/procurement/errandNotice'
import {
  ACTION_LIFETIME_MS,
  LIFETIME_MS,
  dismissNotice,
  holdNotice,
  releaseNotice,
  runNoticeAction,
  showNotice,
  useNotices,
} from './useNotices'

/**
 * Knöpfe in Hinweisen («Rückgängig») und der Text nach «Abholen einplanen».
 */
afterEach(() => {
  for (const notice of useNotices().notices.value) dismissNotice(notice.id)
})

describe('showNotice', () => {
  it('liefert die Kennung, mit der sich genau dieser Hinweis schliessen lässt', () => {
    const first = showNotice('Diktat', '3 eigene Aufgaben')
    showNotice('Diktat', 'anderer')
    dismissNotice(first)
    expect(useNotices().notices.value.map((notice) => notice.body)).toEqual(['anderer'])
  })
})

describe('runNoticeAction', () => {
  it('meldet ein gescheitertes «Rückgängig» mit neuem Hinweis statt still', async () => {
    showNotice('Besorgen', 'Einkauf abgeschlossen', {
      label: 'Rückgängig',
      run: async () => {
        throw new ApiError(403, 'Dafür fehlen die Rechte.')
      },
    })
    const { notices } = useNotices()
    await runNoticeAction(notices.value[0]!)
    expect(notices.value.map((n) => n.body)).toEqual(['Dafür fehlen die Rechte.'])
  })

  it('ohne Servermeldung ein allgemeiner Text', async () => {
    showNotice('Besorgen', 'Einkauf abgeschlossen', {
      label: 'Rückgängig',
      run: async () => {
        throw new TypeError('Failed to fetch')
      },
    })
    const { notices } = useNotices()
    await runNoticeAction(notices.value[0]!)
    expect(notices.value.map((n) => n.body)).toEqual(['Das liess sich nicht rückgängig machen.'])
  })

  it('schliesst den Hinweis bei Erfolg ohne weiteren', async () => {
    const run = vi.fn(async () => {})
    showNotice('Besorgen', 'x', { label: 'Rückgängig', run })
    const { notices } = useNotices()
    await runNoticeAction(notices.value[0]!)
    expect(run).toHaveBeenCalledOnce()
    expect(notices.value).toEqual([])
  })
})

describe('Lebensdauer', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('mit Knopf 30 s statt 10 s; gehalten bleibt er, losgelassen läuft die Zeit neu', () => {
    vi.useFakeTimers()
    showNotice('Diktat', 'ohne Knopf')
    showNotice('Diktat', '1 verschoben', { label: 'Rückgängig', run: () => {} })
    const { notices } = useNotices()
    vi.advanceTimersByTime(LIFETIME_MS)
    expect(notices.value.map((n) => n.body)).toEqual(['1 verschoben'])
    const id = notices.value[0]!.id
    holdNotice(id)
    vi.advanceTimersByTime(ACTION_LIFETIME_MS * 2)
    expect(notices.value).toHaveLength(1)
    releaseNotice(id)
    vi.advanceTimersByTime(ACTION_LIFETIME_MS - 1)
    expect(notices.value).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(notices.value).toEqual([])
  })
})

describe('errandNotice', () => {
  function result(task: { tripDate: string | null; latestEndAt: string | null }) {
    return {
      taskId: 't1',
      taskCreated: false,
      shipment: { task: { id: 't1', title: 'Post', statusCategory: 'OPEN', ...task } },
    } as unknown as ShipmentActionResultDto
  }

  it('nennt den Tag des Gangs, nicht den Tag der Deadline', () => {
    // Gang ab Montag 07.12., Deadline Freitag 11.12. (exklusiv: Sa 00:00).
    const text = errandNotice(
      result({ tripDate: '2026-12-07', latestEndAt: '2026-12-11T23:00:00.000Z' }),
      'x',
    )
    expect(text).toBe('An den Gang am Mo angehängt')
  })

  it('ohne Tag allgemein', () => {
    expect(errandNotice(result({ tripDate: null, latestEndAt: null }), 'x')).toBe(
      'An einen Gang angehängt',
    )
  })
})
