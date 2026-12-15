import { describe, expect, it } from 'vitest'
import type {
  DictationFlag,
  DictationTargetQuery,
  DictationTargetSnapshot,
} from '../contracts/dictation.js'
import {
  markSameTarget,
  rankTargets,
  scoreCandidate,
  targetTokens,
  titleScore,
  type TargetCandidateInput,
} from './targets.js'

/** Alle Fälle: heute ist Mi 02.12.2026. */
const TODAY_START = '2026-12-01T23:00:00.000Z'

const query = (partial: Partial<DictationTargetQuery>): DictationTargetQuery => ({
  title: '',
  day: null,
  dayFlexible: false,
  time: null,
  shop: null,
  ...partial,
})

function eventCandidate(
  id: string,
  title: string,
  day: string,
  extra: Partial<TargetCandidateInput> = {},
): TargetCandidateInput {
  const snapshot: DictationTargetSnapshot = {
    kind: 'EVENT',
    title,
    allDay: false,
    date: day,
    endDate: null,
    startTime: '14:00',
    endTime: '15:00',
    location: null,
    placeId: null,
    status: 'PLANNED',
    seriesId: extra.seriesId ?? null,
    deliveryWindow: false,
  }
  return {
    entityKind: 'EVENT',
    entityId: id,
    label: `Termin ${title}`,
    snapshot,
    days: [day],
    startTime: '14:00',
    shops: [],
    seriesId: null,
    startsAt: `${day}T13:00:00.000Z`,
    createdAt: '2026-11-01T10:00:00.000Z',
    ...extra,
  }
}

function itemCandidate(id: string, title: string, shops: string[] = []): TargetCandidateInput {
  return {
    entityKind: 'ITEM',
    entityId: id,
    label: `Besorgung ${title}`,
    snapshot: {
      kind: 'ITEM',
      title,
      quantity: null,
      neededBy: null,
      shops: shops.map((name, i) => ({ shopId: `s${i}`, name })),
      acquired: false,
    },
    days: [],
    startTime: null,
    shops,
    seriesId: null,
    startsAt: null,
    createdAt: '2026-11-01T10:00:00.000Z',
  }
}

describe('targetTokens', () => {
  it('lässt Füllwörter weg, faltet Umlaute', () => {
    expect(targetTokens('Das Nachtessen mit Marco')).toEqual(['nachtessen', 'marco'])
    expect(targetTokens('Rüebli')).toEqual(['rueebli'])
  })

  it('besteht alles aus Füllwörtern, gelten alle Wörter', () => {
    expect(targetTokens('mit dem')).toEqual(['mit', 'dem'])
  })
})

describe('titleScore', () => {
  it('gleicher Schlüssel: 1.0', () => {
    expect(titleScore('Zahnarzt', 'zahnarzt')).toBe(1)
    expect(titleScore('Rüebli', 'Ruebli')).toBe(1)
    expect(titleScore('Olivenöl', 'Olivenoel')).toBe(1)
    expect(titleScore('Rüebli', 'Rüebli!')).toBe(1)
  })

  it('Wortanfang mit mindestens 4 Zeichen: 0.85', () => {
    expect(titleScore('Physio', 'Physiotherapie')).toBe(0.85)
    expect(titleScore('Zahnarzt', 'Zahnarzttermin')).toBe(0.85)
  })

  it('ein Teil des Titels als Wortanfang: auch 0.85 («Velo» ist Anfang von «Velopumpe»)', () => {
    expect(titleScore('Velopumpe', 'Velo Pumpe zurückbringen')).toBe(0.85)
    expect(titleScore('Zahnärztin', 'Zahnarzt')).toBe(0.85)
  })

  it('ohne Leerzeichen enthalten, nicht am Wortanfang: 0.75', () => {
    expect(titleScore('Pumpe', 'Velopumpe')).toBe(0.75)
  })

  it('Trigramme, wenn es knapp ähnlich ist', () => {
    const score = titleScore('Nachtesen', 'Nachtessen')
    expect(score).toBeGreaterThanOrEqual(0.45)
    expect(score).toBeLessThan(0.85)
  })

  it('nichts Gemeinsames: 0', () => {
    expect(titleScore('Steuern', 'Velopumpe')).toBe(0)
  })

  it('Teiltreffer ist kleiner als ein voller Treffer', () => {
    const partial = titleScore('Offerte Maler', 'Offerte für Küche')
    expect(partial).toBeGreaterThan(0.45)
    expect(partial).toBeLessThan(0.85)
  })
})

describe('scoreCandidate', () => {
  const physio = eventCandidate('e1', 'Physio', '2026-12-03')

  it('Tag trifft: +0.25, anderer Tag: −0.3', () => {
    expect(scoreCandidate(query({ title: 'Physio', day: '2026-12-03' }), physio)).toBe(1.25)
    expect(scoreCandidate(query({ title: 'Physio', day: '2026-12-04' }), physio)).toBe(0.7)
  })

  it('Wochentag gesagt: auch die Woche davor zählt', () => {
    const q = query({ title: 'Physio', day: '2026-12-10', dayFlexible: true })
    expect(scoreCandidate(q, physio)).toBe(1.25)
  })

  it('Kandidat ohne Datum: −0.1', () => {
    expect(
      scoreCandidate(query({ title: 'Milch', day: '2026-12-03' }), itemCandidate('i', 'Milch')),
    ).toBe(0.9)
  })

  it('Uhrzeit gleich +0.15, anders −0.15', () => {
    expect(scoreCandidate(query({ title: 'Physio', time: '14:00' }), physio)).toBe(1.15)
    expect(scoreCandidate(query({ title: 'Physio', time: '10:00' }), physio)).toBe(0.85)
  })

  it('Laden trifft +0.15, anderer Laden −0.2', () => {
    const oil = itemCandidate('i', 'Olivenöl', ['Coop'])
    expect(scoreCandidate(query({ title: 'Olivenöl', shop: 'Coop' }), oil)).toBe(1.15)
    expect(scoreCandidate(query({ title: 'Olivenöl', shop: 'Migros' }), oil)).toBe(0.8)
  })

  it('ein schwacher Titel wird nie durch Hinweise gerettet', () => {
    const q = query({ title: 'Steuern', day: '2026-12-03', time: '14:00' })
    expect(scoreCandidate(q, physio)).toBe(0)
  })
})

describe('rankTargets', () => {
  const base = { targetKind: null, op: 'UPDATE' as const, todayStart: TODAY_START }

  it('genau einer: FOUND', () => {
    const r = rankTargets({ ...base, query: query({ title: 'Physio' }) }, [
      eventCandidate('e1', 'Physio', '2026-12-03'),
    ])
    expect(r).toMatchObject({ targetState: 'FOUND', targetId: 'e1' })
  })

  it('Löschen und Erledigen: ein einzelner schwacher Kandidat verlangt die Wahl', () => {
    const weak = [itemCandidate('i', 'Milch', ['Coop'])]
    const q = query({ title: 'Milch', day: '2026-12-03', shop: 'Migros' })
    expect(scoreCandidate(q, weak[0]!)).toBeCloseTo(0.7)
    expect(rankTargets({ ...base, query: q }, weak)).toMatchObject({
      targetState: 'FOUND',
      targetId: 'i',
    })
    for (const op of ['DELETE', 'DONE'] as const) {
      expect(rankTargets({ ...base, op, query: q }, weak)).toMatchObject({
        targetState: 'AMBIGUOUS',
        targetId: null,
      })
    }
    // Ein starker einzelner bleibt gewählt.
    expect(
      rankTargets({ ...base, op: 'DELETE', query: query({ title: 'Milch' }) }, weak),
    ).toMatchObject({ targetState: 'FOUND', targetId: 'i' })
  })

  it('zwei nah beieinander: AMBIGUOUS ohne Wahl', () => {
    const r = rankTargets({ ...base, query: query({ title: 'Physio' }) }, [
      eventCandidate('e1', 'Physio', '2026-12-03'),
      eventCandidate('e2', 'Physio', '2026-12-08'),
    ])
    expect(r).toMatchObject({ targetState: 'AMBIGUOUS', targetId: null })
    expect(r.candidates.map((c) => c.entityId)).toEqual(['e1', 'e2'])
  })

  it('klar vorne: FOUND', () => {
    const r = rankTargets({ ...base, query: query({ title: 'Physio', day: '2026-12-08' }) }, [
      eventCandidate('e1', 'Physio', '2026-12-03'),
      eventCandidate('e2', 'Physio', '2026-12-08'),
    ])
    expect(r).toMatchObject({ targetState: 'FOUND', targetId: 'e2' })
  })

  it('keiner: NONE; leere Anfrage: NONE', () => {
    expect(
      rankTargets({ ...base, query: query({ title: 'Steuern' }) }, [
        eventCandidate('e1', 'Physio', '2026-12-03'),
      ]),
    ).toEqual({ candidates: [], targetState: 'NONE', targetId: null })
    expect(rankTargets({ ...base, query: query({ title: ' ' }) }, []).targetState).toBe('NONE')
  })

  it('Art-Filter', () => {
    const r = rankTargets({ ...base, targetKind: 'ITEM', query: query({ title: 'Physio' }) }, [
      eventCandidate('e1', 'Physio', '2026-12-03'),
    ])
    expect(r.targetState).toBe('NONE')
  })

  it('Serien zusammengefasst: nur das nächste Vorkommen, mit Zusatz im Label', () => {
    const r = rankTargets({ ...base, query: query({ title: 'Training' }) }, [
      eventCandidate('s@2', 'Training', '2026-12-10', { seriesId: 's' }),
      eventCandidate('s@1', 'Training', '2026-12-03', { seriesId: 's' }),
    ])
    expect(r.candidates).toHaveLength(1)
    expect(r.candidates[0]).toMatchObject({ entityId: 's@1' })
    expect(r.candidates[0]!.label).toContain('(Serie, nur dieser Termin)')
    expect(r.targetState).toBe('FOUND')
  })

  it('höchstens 5, bei Gleichstand der nächste Beginn zuerst', () => {
    const many = [9, 4, 7, 5, 8, 6].map((d) => eventCandidate(`e${d}`, 'Probe', `2026-12-0${d}`))
    const r = rankTargets({ ...base, query: query({ title: 'Probe' }) }, many)
    expect(r.candidates.map((c) => c.entityId)).toEqual(['e4', 'e5', 'e6', 'e7', 'e8'])
  })
})

describe('markSameTarget', () => {
  it('zweite Karte auf denselben Eintrag: rot; anderer Kandidat: Marke fällt', () => {
    const draft = (targetId: string) => ({
      kind: 'CHANGE' as const,
      title: 'Physio',
      fragment: '',
      flags: [] as DictationFlag[],
      hints: [],
      duplicate: null,
      op: 'DELETE' as const,
      targetKind: null,
      query: query({ title: 'Physio' }),
      candidates: [],
      targetState: 'FOUND' as const,
      targetId,
      changes: {} as never,
    })
    const cards = markSameTarget([
      { entryId: 'a', draft: draft('e1') },
      { entryId: 'b', draft: draft('e1') },
    ])
    expect(cards[1]!.draft.flags.map((f) => f.code)).toEqual(['TARGET_SAME'])
    const again = markSameTarget([
      cards[0]!,
      { ...cards[1]!, draft: { ...cards[1]!.draft, targetId: 'e2' } },
    ])
    expect(again[1]!.draft.flags).toEqual([])
  })
})
