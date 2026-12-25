import type { DictationTemplateChoice } from '../contracts/dictation.js'
import { duplicateKey } from './duplicates.js'

/**
 * Passt der Titel einer diktierten Aufgabe zum Namen einer Vorlage mit
 * Schritten (`docs/entwurf-mehrteilige-aufgaben.md`, 8.3)? Verglichen wird nur
 * hier, nie durch die KI: Sie kennt die Vorlagen nicht.
 */

export interface TemplateCandidate {
  id: string
  name: string
  stepCount: number
  /** ISO-Zeitpunkt der letzten Änderung. */
  updatedAt: string
}

export interface TemplateMatch {
  id: string
  name: string
  stepCount: number
  /** Gleich, von Artikeln und Schreibweise abgesehen; sonst nur ein Teiltreffer. */
  exact: boolean
}

const ARTICLES = new Set('der die das den dem des ein eine einen einem einer eines'.split(' '))

const wordsOf = (text: string) =>
  duplicateKey(text)
    .split(' ')
    .filter((word) => word !== '' && !ARTICLES.has(word))

/**
 * Exakt vor Teiltreffer. Teiltreffer: Alle Wörter des Titels stehen im Namen,
 * oder der Name hat mindestens zwei und alle stehen im Titel. Unter mehreren
 * exakten gewinnt die gleiche Schreibweise, dann die zuletzt geänderte; unter
 * mehreren Teiltreffern die mit den meisten gemeinsamen Wörtern, und bei
 * Gleichstand gibt es keinen Vorschlag: Raten wäre schlimmer.
 */
export function matchTemplate(
  title: string,
  templates: readonly TemplateCandidate[],
): TemplateMatch | null {
  const said = wordsOf(title)
  if (said.length === 0) return null
  const found = (template: TemplateCandidate, exact: boolean): TemplateMatch => ({
    id: template.id,
    name: template.name,
    stepCount: template.stepCount,
    exact,
  })

  const sameSpelling = (template: TemplateCandidate) =>
    Number(duplicateKey(template.name) === duplicateKey(title))
  const [same] = templates
    .filter((template) => wordsOf(template.name).join(' ') === said.join(' '))
    .sort(
      (a, b) =>
        sameSpelling(b) - sameSpelling(a) ||
        Date.parse(b.updatedAt) - Date.parse(a.updatedAt) ||
        (a.id < b.id ? -1 : 1),
    )
  if (same) return found(same, true)

  const inTitle = new Set(said)
  const partial = templates
    .map((template) => {
      const name = new Set(wordsOf(template.name))
      const shared = [...name].filter((word) => inTitle.has(word)).length
      const fits = shared === inTitle.size || (name.size >= 2 && shared === name.size)
      return { template, shared: fits ? shared : 0 }
    })
    .filter(({ shared }) => shared > 0)
    .sort((a, b) => b.shared - a.shared)
  const [best, next] = partial
  if (!best || best.shared === next?.shared) return null
  return found(best.template, false)
}

/** Der gemerkte Vorschlag nach einer Änderung des Titels: Er bleibt nur, wenn er gleich gut passt. */
export function keepTemplate(
  template: DictationTemplateChoice | null,
  before: string,
  after: string,
): DictationTemplateChoice | null {
  if (template === null) return null
  const only = [{ ...template, updatedAt: '' }]
  const now = matchTemplate(after, only)
  return now !== null && now.exact === matchTemplate(before, only)?.exact ? template : null
}
