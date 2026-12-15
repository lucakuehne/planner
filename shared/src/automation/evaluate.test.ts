import { describe, expect, it } from 'vitest'
import { evaluateConditionTree, type ConditionContext } from './evaluate.js'
import type { ConditionNode } from './schemas.js'
import type { ConditionOperator } from './fields.js'

/**
 * Die Auswertung des Bedingungsbaums.
 *
 * Zwei Dinge stehen hier im Mittelpunkt, weil an ihnen die Engine hängt:
 * `negate` auf einer Gruppe, und die relativen Datumsoperatoren an der
 * **Tagesgrenze** — beides verlangt der Plan ausdrücklich als Test.
 */
const ZONE = 'Europe/Zurich'

/** Mittwoch, 23.09.2026, 14:00 Ortszeit. */
const JETZT = new Date('2026-09-23T14:00:00+02:00')

function ctx(fields: Record<string, unknown>): ConditionContext {
  return { fields, now: JETZT, zone: ZONE }
}

function leaf(field: string, operator: ConditionOperator, value: unknown = null): ConditionNode {
  return { kind: 'LEAF', field, operator, value: value as never }
}

function group(combinator: 'AND' | 'OR', children: ConditionNode[], negate = false): ConditionNode {
  return { kind: 'GROUP', combinator, negate, children }
}

describe('Grundfälle', () => {
  it('ohne Bedingung trifft die Regel immer zu', () => {
    expect(evaluateConditionTree(null, ctx({}))).toBe(true)
  })

  it('vergleicht Text ohne Rücksicht auf Gross- und Kleinschreibung', () => {
    const c = ctx({ title: 'Coiffeur-Termin abmachen' })
    expect(evaluateConditionTree(leaf('title', 'contains', 'coiffeur'), c)).toBe(true)
    expect(evaluateConditionTree(leaf('title', 'contains', 'zahnarzt'), c)).toBe(false)
    expect(evaluateConditionTree(leaf('title', 'starts_with', 'Coiffeur'), c)).toBe(true)
  })

  it('vergleicht Zahlen', () => {
    const c = ctx({ estimatedDurationMinutes: 90 })
    expect(evaluateConditionTree(leaf('estimatedDurationMinutes', 'gt', 60), c)).toBe(true)
    expect(evaluateConditionTree(leaf('estimatedDurationMinutes', 'lte', 90), c)).toBe(true)
    expect(evaluateConditionTree(leaf('estimatedDurationMinutes', 'lt', 90), c)).toBe(false)
  })

  it('vergleicht Aufzählungswerte auch als Liste', () => {
    const c = ctx({ statusCategory: 'ACTIVE' })
    expect(evaluateConditionTree(leaf('statusCategory', 'eq', 'ACTIVE'), c)).toBe(true)
    expect(evaluateConditionTree(leaf('statusCategory', 'in', ['ACTIVE', 'BLOCKED']), c)).toBe(true)
    expect(evaluateConditionTree(leaf('statusCategory', 'not_in', ['ACTIVE']), c)).toBe(false)
  })

  it('prüft Wahrheitswerte', () => {
    expect(evaluateConditionTree(leaf('isOverdue', 'eq', true), ctx({ isOverdue: true }))).toBe(
      true,
    )
    expect(evaluateConditionTree(leaf('isOverdue', 'eq', false), ctx({ isOverdue: true }))).toBe(
      false,
    )
  })
})

describe('Tags', () => {
  const c = ctx({ tagIds: ['arzt', 'dringend'] })

  it('trifft bei mindestens einem, allen oder keinem', () => {
    expect(evaluateConditionTree(leaf('tagIds', 'has_any', ['arzt', 'haushalt']), c)).toBe(true)
    expect(evaluateConditionTree(leaf('tagIds', 'has_all', ['arzt', 'dringend']), c)).toBe(true)
    expect(evaluateConditionTree(leaf('tagIds', 'has_all', ['arzt', 'haushalt']), c)).toBe(false)
    expect(evaluateConditionTree(leaf('tagIds', 'has_none', ['haushalt']), c)).toBe(true)
    expect(evaluateConditionTree(leaf('tagIds', 'has_none', ['arzt']), c)).toBe(false)
  })

  it('behandelt eine leere Liste als leer', () => {
    const leer = ctx({ tagIds: [] })
    expect(evaluateConditionTree(leaf('tagIds', 'is_empty'), leer)).toBe(true)
    expect(evaluateConditionTree(leaf('tagIds', 'has_any', ['arzt']), leer)).toBe(false)
  })
})

describe('Leere Felder', () => {
  it('erkennt leer und gesetzt', () => {
    expect(evaluateConditionTree(leaf('latestEndAt', 'is_empty'), ctx({ latestEndAt: null }))).toBe(
      true,
    )
    expect(evaluateConditionTree(leaf('title', 'is_empty'), ctx({ title: '   ' }))).toBe(true)
    expect(
      evaluateConditionTree(leaf('latestEndAt', 'is_not_empty'), ctx({ latestEndAt: null })),
    ).toBe(false)
  })

  // Sonst gälte „Status-Kategorie ist nicht Aktiv" auch für ein leeres
  // Feld — und das meint niemand, der die Regel schreibt.
  it('lässt ein leeres Feld keinen inhaltlichen Vergleich erfüllen', () => {
    const c = ctx({ statusCategory: null })
    expect(evaluateConditionTree(leaf('statusCategory', 'eq', 'ACTIVE'), c)).toBe(false)
    expect(evaluateConditionTree(leaf('statusCategory', 'neq', 'ACTIVE'), c)).toBe(false)
  })

  it('behandelt ein gar nicht vorhandenes Feld wie ein leeres', () => {
    expect(evaluateConditionTree(leaf('gibtsNicht', 'is_empty'), ctx({}))).toBe(true)
    expect(evaluateConditionTree(leaf('gibtsNicht', 'eq', 'x'), ctx({}))).toBe(false)
  })
})

describe('Gruppen', () => {
  const c = ctx({ statusCategory: 'ACTIVE', isOverdue: false, tagIds: ['arzt'] })

  it('verknüpft mit UND und ODER', () => {
    expect(
      evaluateConditionTree(
        group('AND', [leaf('statusCategory', 'eq', 'ACTIVE'), leaf('isOverdue', 'eq', false)]),
        c,
      ),
    ).toBe(true)
    expect(
      evaluateConditionTree(
        group('AND', [leaf('statusCategory', 'eq', 'ACTIVE'), leaf('isOverdue', 'eq', true)]),
        c,
      ),
    ).toBe(false)
    expect(
      evaluateConditionTree(
        group('OR', [leaf('statusCategory', 'eq', 'OPEN'), leaf('isOverdue', 'eq', false)]),
        c,
      ),
    ).toBe(true)
  })

  // Vom Plan ausdrücklich verlangt.
  it('kehrt eine Gruppe mit negate um', () => {
    const drin = group('AND', [leaf('statusCategory', 'eq', 'ACTIVE')])
    expect(evaluateConditionTree(drin, c)).toBe(true)
    expect(
      evaluateConditionTree(group('AND', [leaf('statusCategory', 'eq', 'ACTIVE')], true), c),
    ).toBe(false)
  })

  it('verschachtelt bis in die vierte Ebene', () => {
    const baum = group('AND', [
      leaf('statusCategory', 'eq', 'ACTIVE'),
      group('OR', [
        leaf('isOverdue', 'eq', true),
        group('AND', [leaf('tagIds', 'has_any', ['arzt']), leaf('statusCategory', 'neq', 'OPEN')]),
      ]),
    ])
    expect(evaluateConditionTree(baum, c)).toBe(true)
  })

  // Die Umkehrung wirkt auf die GANZE Gruppe, nicht auf jedes Kind einzeln:
  // „nicht (A und B)" ist etwas anderes als „nicht A und nicht B".
  it('kehrt die ganze Gruppe um, nicht die einzelnen Bedingungen', () => {
    const baum = group(
      'AND',
      [leaf('statusCategory', 'eq', 'ACTIVE'), leaf('isOverdue', 'eq', true)],
      true,
    )
    // A trifft zu, B nicht -> UND ist falsch -> negiert wahr.
    expect(evaluateConditionTree(baum, c)).toBe(true)
  })
})

// ── Die Tagesgrenze ──────────────────────────────────────────────────────────

describe('Relative Datumsoperatoren', () => {
  /*
   * Der Fall, den der Plan ausdrücklich als Test verlangt.
   *
   * Gerechnet wird in KALENDERTAGEN, nicht in 24-Stunden-Schritten. Heute ist
   * Mittwoch 14:00. Ein Termin morgen um 08:00 liegt in einem Tag — obwohl
   * zwischen beiden nur 18 Stunden liegen. Würde in Millisekunden gerechnet,
   * käme null heraus, und die Regel spränge mitten am Tag um.
   */
  const morgenFrueh = '2026-09-24T08:00:00+02:00'
  const heuteSpaet = '2026-09-23T23:30:00+02:00'
  const uebermorgen = '2026-09-25T09:00:00+02:00'

  it('zählt den morgigen Termin als einen Tag, auch wenn 18 Stunden dazwischen liegen', () => {
    const c = ctx({ latestEndAt: morgenFrueh })
    expect(evaluateConditionTree(leaf('latestEndAt', 'in_less_than', 2), c)).toBe(true)
    expect(evaluateConditionTree(leaf('latestEndAt', 'in_less_than', 1), c)).toBe(false)
    expect(evaluateConditionTree(leaf('latestEndAt', 'in_more_than', 0), c)).toBe(true)
  })

  it('zählt heute als null Tage, unabhängig von der Uhrzeit', () => {
    const c = ctx({ latestEndAt: heuteSpaet })
    expect(evaluateConditionTree(leaf('latestEndAt', 'in_less_than', 1), c)).toBe(true)
    expect(evaluateConditionTree(leaf('latestEndAt', 'in_more_than', 0), c)).toBe(false)
  })

  it('rechnet übermorgen als zwei Tage', () => {
    const c = ctx({ latestEndAt: uebermorgen })
    expect(evaluateConditionTree(leaf('latestEndAt', 'in_more_than', 1), c)).toBe(true)
    expect(evaluateConditionTree(leaf('latestEndAt', 'in_less_than', 2), c)).toBe(false)
  })

  it('zählt rückwärts für Vergangenes', () => {
    const gestern = ctx({ startsAt: '2026-09-22T09:00:00+02:00' })
    expect(evaluateConditionTree(leaf('startsAt', 'days_ago_less_than', 2), gestern)).toBe(true)
    expect(evaluateConditionTree(leaf('startsAt', 'days_ago_more_than', 1), gestern)).toBe(false)

    const langeHer = ctx({ startsAt: '2026-09-01T09:00:00+02:00' })
    expect(evaluateConditionTree(leaf('startsAt', 'days_ago_more_than', 14), langeHer)).toBe(true)
  })

  // Zukunft ist nicht Vergangenheit: ein morgiger Termin liegt null Tage
  // zurück und darf „liegt weniger als 5 Tage zurück" nicht erfüllen.
  it('verwechselt Zukunft nicht mit Vergangenheit', () => {
    const c = ctx({ latestEndAt: uebermorgen })
    expect(evaluateConditionTree(leaf('latestEndAt', 'days_ago_less_than', 5), c)).toBe(false)
    expect(evaluateConditionTree(leaf('latestEndAt', 'days_ago_more_than', 0), c)).toBe(false)
  })

  // Über die Zeitumstellung hinweg bleibt ein Kalendertag ein Kalendertag,
  // auch wenn er 23 oder 25 Stunden hat.
  it('rechnet über die Zeitumstellung hinweg in Kalendertagen', () => {
    const c: ConditionContext = {
      fields: { latestEndAt: '2026-10-26T09:00:00+01:00' },
      now: new Date('2026-10-24T09:00:00+02:00'),
      zone: ZONE,
    }
    expect(evaluateConditionTree(leaf('latestEndAt', 'in_less_than', 3), c)).toBe(true)
    expect(evaluateConditionTree(leaf('latestEndAt', 'in_more_than', 1), c)).toBe(true)
    expect(evaluateConditionTree(leaf('latestEndAt', 'in_more_than', 2), c)).toBe(false)
  })
})

describe('Absolute Datumsvergleiche', () => {
  const c = ctx({ startsAt: '2026-09-23T10:00:00+02:00' })

  it('vergleicht vorher, nachher und am selben Tag', () => {
    expect(evaluateConditionTree(leaf('startsAt', 'before', '2026-09-24T00:00:00+02:00'), c)).toBe(
      true,
    )
    expect(evaluateConditionTree(leaf('startsAt', 'after', '2026-09-24T00:00:00+02:00'), c)).toBe(
      false,
    )
    // „am selben Tag" meint den Kalendertag, nicht denselben Zeitpunkt.
    expect(evaluateConditionTree(leaf('startsAt', 'on', '2026-09-23T22:00:00+02:00'), c)).toBe(true)
    expect(evaluateConditionTree(leaf('startsAt', 'on', '2026-09-24T10:00:00+02:00'), c)).toBe(
      false,
    )
  })

  it('bleibt bei unlesbaren Daten falsch, statt zu werfen', () => {
    expect(evaluateConditionTree(leaf('startsAt', 'before', 'kein-datum'), c)).toBe(false)
  })
})
