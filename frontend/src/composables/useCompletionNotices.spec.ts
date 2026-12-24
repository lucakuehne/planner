import { beforeEach, describe, expect, it, vi } from 'vitest'

const reopen = vi.fn(async (_id: string) => undefined)
const setStatus = vi.fn(async (_input: { id: string; status: string }) => undefined)
const shown: Array<{
  title: string
  body: string
  action?: { label: string; run: () => unknown }
}> = []

// Die Hooks brauchen sonst einen Query-Client; hier zählt nur, was sie aufrufen.
vi.mock('@/api/queries', () => ({
  useReopenTask: () => ({ mutateAsync: reopen }),
  useSetEventStatus: () => ({ mutateAsync: setStatus }),
}))
vi.mock('@/composables/useNotices', () => ({
  showNotice: (title: string, body: string, action?: { label: string; run: () => unknown }) => {
    shown.push({ title, body, action })
  },
}))

const { completionFactsOf, completionNoticeText, useCompletionNotices } =
  await import('@/composables/useCompletionNotices')

type Facts = Parameters<typeof completionNoticeText>[0]

function facts(overrides: Partial<Facts> = {}): Facts {
  return { id: 't1', shopId: null, shipmentCount: 0, shopOpenItemCount: null, ...overrides }
}

describe('completionNoticeText', () => {
  it('schweigt ohne Laden und ohne Pakete — wie bisher', () => {
    expect(completionNoticeText(facts())).toBeNull()
  })

  it('meldet einen Einkauf allein', () => {
    expect(completionNoticeText(facts({ shopId: 's1', shopOpenItemCount: 0 }))).toEqual({
      title: 'Einkauf erledigt',
      body: '',
    })
  })

  it('nennt die offenen Artikel des Ladens', () => {
    expect(completionNoticeText(facts({ shopId: 's1', shopOpenItemCount: 3 }))).toEqual({
      title: 'Einkauf erledigt',
      body: '3 Artikel noch offen',
    })
  })

  it('setzt Laden, Pakete und offene Artikel zu einem Hinweis zusammen', () => {
    expect(
      completionNoticeText(facts({ shopId: 's1', shipmentCount: 2, shopOpenItemCount: 1 })),
    ).toEqual({
      title: 'Einkauf erledigt',
      body: '2 Pakete als abgeholt/abgegeben markiert · 1 Artikel noch offen',
    })
  })

  it('meldet Pakete auch an einem Gang ohne Laden', () => {
    expect(completionNoticeText(facts({ shipmentCount: 1 }))).toEqual({
      title: '1 Paket als abgeholt/abgegeben markiert',
      body: '',
    })
  })

  it('weiss aus der Fristsperre, ob abgeholt oder abgegeben wurde', () => {
    expect(
      completionNoticeText(facts({ shipmentCount: 1, deadlineLockLabel: 'aus Abholfrist' }))?.title,
    ).toBe('1 Paket als abgeholt markiert')
    expect(
      completionNoticeText(facts({ shipmentCount: 3, deadlineLockLabel: 'aus Abgabefrist' }))
        ?.title,
    ).toBe('3 Pakete als abgegeben markiert')
  })

  it('zählt offene Artikel nur mit Laden', () => {
    // Ohne Laden liefert der Server ohnehin `null`; eine Zahl dort wäre ein Fehler.
    expect(completionNoticeText(facts({ shipmentCount: 1, shopOpenItemCount: 4 }))?.body).toBe('')
  })
})

describe('completionNoticeText, letzter Schritt eines Ablaufs', () => {
  const parent = (statusCategory: 'OPEN' | 'DONE') => ({
    id: 'p1',
    title: 'Umzug',
    statusCategory,
    latestEndAt: null,
  })

  it('meldet, dass sich die Aufgabe selbst abgeschlossen hat', () => {
    expect(
      completionNoticeText(facts({ parent: parent('OPEN') }), { parent: parent('DONE') }),
    ).toEqual({ title: 'Alle Schritte erledigt', body: '«Umzug» ist abgeschlossen.' })
  })

  it('schweigt, wenn sie offen blieb oder schon vorher erledigt war', () => {
    expect(
      completionNoticeText(facts({ parent: parent('OPEN') }), { parent: parent('OPEN') }),
    ).toBeNull()
    expect(
      completionNoticeText(facts({ parent: parent('DONE') }), { parent: parent('DONE') }),
    ).toBeNull()
  })

  it('hängt den Hinweis zum Gang an, statt zweimal zu melden', () => {
    expect(
      completionNoticeText(facts({ parent: parent('OPEN'), shopId: 's1', shipmentCount: 1 }), {
        parent: parent('DONE'),
      }),
    ).toEqual({
      title: 'Alle Schritte erledigt',
      body: '«Umzug» ist abgeschlossen. · Einkauf erledigt · 1 Paket als abgeholt/abgegeben markiert',
    })
  })
})

describe('completionFactsOf', () => {
  it('nimmt nur die Felder des Hinweises mit', () => {
    const task = {
      ...facts({ shopId: 's1', shipmentCount: 1, shopOpenItemCount: 2 }),
      title: 'Einkauf Coop',
    }
    expect(completionFactsOf(task)).toEqual({
      id: 't1',
      shopId: 's1',
      shipmentCount: 1,
      shopOpenItemCount: 2,
      deadlineLockLabel: null,
      parent: null,
    })
  })
})

describe('useCompletionNotices', () => {
  beforeEach(() => {
    shown.length = 0
    reopen.mockClear()
    setStatus.mockClear()
  })

  it('zeigt nach einem Einkauf einen Hinweis mit Rückgängig, das wieder öffnet', async () => {
    const { announceCompletion } = useCompletionNotices()
    announceCompletion(facts({ id: 'gang', shopId: 's1', shopOpenItemCount: 2 }))
    expect(shown).toHaveLength(1)
    expect(shown[0]!.title).toBe('Einkauf erledigt')
    expect(shown[0]!.action?.label).toBe('Rückgängig')
    await shown[0]!.action!.run()
    expect(reopen).toHaveBeenCalledWith('gang')
  })

  it('öffnet mit Rückgängig den Schritt, nicht die Elternaufgabe', async () => {
    const parent = {
      id: 'p1',
      title: 'Umzug',
      statusCategory: 'OPEN' as const,
      latestEndAt: null,
    }
    useCompletionNotices().announceCompletion(facts({ id: 'schritt', parent }), {
      parent: { ...parent, statusCategory: 'DONE' },
    })
    expect(shown).toHaveLength(1)
    await shown[0]!.action!.run()
    expect(reopen).toHaveBeenCalledWith('schritt')
  })

  it('zeigt nichts für eine gewöhnliche Aufgabe', () => {
    useCompletionNotices().announceCompletion(facts())
    expect(shown).toHaveLength(0)
  })

  it('meldet ein Lieferfenster als erhalten und setzt den alten Status zurück', async () => {
    const { announceEventCompleted } = useCompletionNotices()
    announceEventCompleted({ id: 'e1', shipmentId: 'sh1', title: 'Lieferung: Monitor' }, 'PLANNED')
    expect(shown).toHaveLength(1)
    expect(shown[0]!.title).toBe('Sendung als erhalten markiert')
    await shown[0]!.action!.run()
    expect(setStatus).toHaveBeenCalledWith({ id: 'e1', status: 'PLANNED' })
  })

  it('schweigt bei Terminen ohne Sendung und bei schon durchgeführten', () => {
    const { announceEventCompleted } = useCompletionNotices()
    announceEventCompleted({ id: 'e1', shipmentId: null, title: 'Coiffeur' }, 'PLANNED')
    announceEventCompleted({ id: 'e2', shipmentId: 'sh1', title: 'Lieferung' }, 'COMPLETED')
    expect(shown).toHaveLength(0)
  })
})
