import { describe, expect, it } from 'vitest'
import { matchTemplate, type TemplateCandidate } from './template-match.js'

const template = (id: string, name: string, day = 1): TemplateCandidate => ({
  id,
  name,
  stepCount: 3,
  updatedAt: `2026-12-0${day}T08:00:00.000Z`,
})
const match = (title: string, ...templates: TemplateCandidate[]) => {
  const found = matchTemplate(title, templates)
  return found && [found.id, found.exact]
}

describe('matchTemplate', () => {
  it('genau, von Artikeln, Umlauten und Satzzeichen abgesehen', () => {
    expect(match('Die Wäsche waschen!', template('a', 'Waesche waschen'))).toEqual(['a', true])
    expect(match('Wäsche waschen', template('a', 'Auto waschen'))).toBeNull()
  })
  it('Teiltreffer in beide Richtungen, aber kein einzelnes Wort im Titel', () => {
    expect(match('Wäsche', template('a', 'Wäsche waschen'))).toEqual(['a', false])
    expect(match('Heute die Wäsche waschen', template('a', 'Wäsche waschen'))).toEqual(['a', false])
    expect(match('Wäsche beim Nachbarn holen', template('a', 'Wäsche'))).toBeNull()
    expect(match('Wäsche', template('a', 'Bettwäsche waschen'))).toBeNull()
  })
  it('mehrere Teiltreffer: am meisten gemeinsam, bei Gleichstand keiner', () => {
    const [a, b] = [template('a', 'Bad putzen'), template('b', 'Bad gründlich putzen')]
    expect(match('Am Samstag Bad gründlich putzen', a, b)).toEqual(['b', false])
    expect(match('Bad', a, b)).toBeNull()
  })
  it('mehrere genaue: gleiche Schreibweise, dann die jüngste, dann die id', () => {
    expect(
      match('Das Bad putzen', template('a', 'Bad putzen', 5), template('b', 'Das Bad putzen')),
    ).toEqual(['b', true])
    expect(match('Bad', template('a', 'Bad', 1), template('b', 'Bad', 2))).toEqual(['b', true])
    expect(match('Bad', template('b', 'Bad'), template('a', 'Bad'))).toEqual(['a', true])
  })
  it('genau geht vor, und nur Artikel sind kein Titel', () => {
    expect(
      match('Bad putzen', template('a', 'Bad putzen im Keller'), template('b', 'Bad putzen')),
    ).toEqual(['b', true])
    expect(match('Die', template('a', 'Die'))).toBeNull()
  })
})
