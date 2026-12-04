import { describe, expect, it } from 'vitest'
import type { StatusCategory } from '../constants.js'
import {
  canTransitionStatus,
  firstStatusOfCategory,
  isClosed,
  isOpen,
  mapStatusByCategory,
  validateStatusSet,
  type BlockerRef,
  type StatusRef,
} from './status.js'

const status = (id: string, category: StatusCategory, sortOrder: number): StatusRef => ({
  id,
  name: id,
  category,
  sortOrder,
})

const blocker = (title: string, category: StatusCategory): BlockerRef => ({
  taskId: `t-${title}`,
  title,
  category,
})

describe('isOpen / isClosed', () => {
  it('wertet DONE und CANCELLED als abgeschlossen', () => {
    expect(isClosed('DONE')).toBe(true)
    expect(isClosed('CANCELLED')).toBe(true)
  })

  it('wertet alles andere als offen — auch BLOCKED', () => {
    for (const category of ['OPEN', 'ACTIVE', 'BLOCKED'] as const) {
      expect(isOpen(category), category).toBe(true)
    }
  })
})

describe('canTransitionStatus', () => {
  it('erlaubt den Wechsel ohne Abhaengigkeiten', () => {
    expect(canTransitionStatus({ targetCategory: 'DONE', blockers: [] })).toEqual({
      allowed: true,
      overridden: false,
    })
  })

  it('sperrt den Wechsel auf ACTIVE bei offenem Blocker', () => {
    const verdict = canTransitionStatus({
      targetCategory: 'ACTIVE',
      blockers: [blocker('Offerte einholen', 'OPEN')],
    })
    expect(verdict.allowed).toBe(false)
    if (!verdict.allowed) {
      expect(verdict.reason).toContain('Offerte einholen')
      expect(verdict.blockers).toHaveLength(1)
    }
  })

  it('sperrt auch den Wechsel auf DONE', () => {
    expect(
      canTransitionStatus({ targetCategory: 'DONE', blockers: [blocker('A', 'ACTIVE')] }).allowed,
    ).toBe(false)
  })

  it('laesst den Rueckweg in offene Kategorien immer zu', () => {
    // Eine blockierte Aufgabe wieder auf "Offen" zu setzen darf nie scheitern.
    for (const target of ['OPEN', 'BLOCKED', 'CANCELLED'] as const) {
      expect(
        canTransitionStatus({ targetCategory: target, blockers: [blocker('A', 'OPEN')] }).allowed,
        target,
      ).toBe(true)
    }
  })

  it('ignoriert bereits abgeschlossene Blocker', () => {
    expect(
      canTransitionStatus({
        targetCategory: 'DONE',
        blockers: [blocker('A', 'DONE'), blocker('B', 'CANCELLED')],
      }).allowed,
    ).toBe(true)
  })

  it('wertet einen BLOCKED-Blocker als offen', () => {
    // Eine blockierte Vorgaengeraufgabe ist nicht erledigt - die Sperre bleibt.
    expect(
      canTransitionStatus({ targetCategory: 'DONE', blockers: [blocker('A', 'BLOCKED')] }).allowed,
    ).toBe(false)
  })

  it('laesst sich bewusst uebergehen und meldet das', () => {
    const verdict = canTransitionStatus({
      targetCategory: 'DONE',
      blockers: [blocker('A', 'OPEN')],
      override: true,
    })
    expect(verdict).toEqual({ allowed: true, overridden: true })
  })

  it('benennt bei mehreren Blockern alle', () => {
    const verdict = canTransitionStatus({
      targetCategory: 'DONE',
      blockers: [blocker('A', 'OPEN'), blocker('B', 'ACTIVE'), blocker('C', 'DONE')],
    })
    expect(verdict.allowed).toBe(false)
    if (!verdict.allowed) {
      expect(verdict.blockers).toHaveLength(2)
      expect(verdict.reason).toContain('2 offene Aufgaben')
    }
  })
})

describe('mapStatusByCategory', () => {
  const targetSet = [
    status('backlog', 'OPEN', 10),
    status('spaeter', 'OPEN', 5),
    status('laeuft', 'ACTIVE', 20),
    status('fertig', 'DONE', 30),
  ]

  it('trifft dieselbe Kategorie und nimmt den ersten nach Reihenfolge', () => {
    const result = mapStatusByCategory({ category: 'OPEN' }, targetSet)
    expect(result.exact).toBe(true)
    // sortOrder 5 vor 10 - nicht die Reihenfolge im Array.
    expect(result.status.id).toBe('spaeter')
  })

  it('bildet ACTIVE und DONE genau ab', () => {
    expect(mapStatusByCategory({ category: 'ACTIVE' }, targetSet).status.id).toBe('laeuft')
    expect(mapStatusByCategory({ category: 'DONE' }, targetSet).status.id).toBe('fertig')
  })

  it('faellt auf den ersten OPEN-Status zurueck, wenn die Kategorie fehlt', () => {
    // Das Zielset kennt weder BLOCKED noch CANCELLED.
    const result = mapStatusByCategory({ category: 'BLOCKED' }, targetSet)
    expect(result.exact).toBe(false)
    expect(result.status.id).toBe('spaeter')
  })

  it('lehnt ein leeres Zielset ab', () => {
    expect(() => mapStatusByCategory({ category: 'OPEN' }, [])).toThrow()
  })
})

describe('validateStatusSet', () => {
  it('akzeptiert ein Set mit OPEN und DONE', () => {
    expect(validateStatusSet([{ category: 'OPEN' }, { category: 'DONE' }])).toEqual([])
  })

  it('beanstandet ein fehlendes DONE', () => {
    expect(validateStatusSet([{ category: 'OPEN' }])).toHaveLength(1)
  })

  it('beanstandet ein fehlendes OPEN', () => {
    expect(validateStatusSet([{ category: 'DONE' }])).toHaveLength(1)
  })

  it('beanstandet ein leeres Set dreifach', () => {
    expect(validateStatusSet([])).toHaveLength(3)
  })
})

describe('firstStatusOfCategory', () => {
  it('waehlt nach Reihenfolge, nicht nach Array-Position', () => {
    const set = [status('b', 'OPEN', 20), status('a', 'OPEN', 10)]
    expect(firstStatusOfCategory(set, 'OPEN')?.id).toBe('a')
  })

  it('liefert undefined, wenn die Kategorie fehlt', () => {
    expect(firstStatusOfCategory([status('a', 'OPEN', 1)], 'DONE')).toBeUndefined()
  })
})
