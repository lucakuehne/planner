import type { ShipmentActionResultDto } from '@planner/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { errandNotice } from '@/components/procurement/errandNotice'
import { dismissNotice, runNoticeAction, showNotice, useNotices } from './useNotices'

/**
 * Knöpfe in Hinweisen («Rückgängig») und der Text nach «Abholen einplanen».
 */
afterEach(() => {
  for (const notice of useNotices().notices.value) dismissNotice(notice.id)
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
