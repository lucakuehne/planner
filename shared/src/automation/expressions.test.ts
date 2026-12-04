import { describe, expect, it } from 'vitest'
import {
  describeDateExpression,
  evaluateDateExpression,
  isValidDateExpression,
  type ExpressionContext,
} from './expressions.js'

/**
 * Die Ausdruckssprache für relative Daten.
 *
 * Geprüft wird vor allem, dass in **Kalendereinheiten** gerechnet wird: der
 * 31. plus ein Monat und die Zeitumstellung sind die beiden Stellen, an denen
 * Minutenarithmetik danebenliegt.
 */
const ZONE = 'Europe/Zurich'

/** Mittwoch, 23.09.2026, 14:37 Ortszeit. */
const JETZT = new Date('2026-09-23T14:37:00+02:00')

function ctx(over: Partial<ExpressionContext> = {}): ExpressionContext {
  return { now: JETZT, zone: ZONE, ...over }
}

function wert(ausdruck: string, over: Partial<ExpressionContext> = {}): string {
  const result = evaluateDateExpression(ausdruck, ctx(over))
  if (!result.ok) throw new Error(`unerwartet abgelehnt: ${result.reason}`)
  return result.value.toISOString()
}

function grund(ausdruck: string): string {
  const result = evaluateDateExpression(ausdruck, ctx())
  if (result.ok) throw new Error('unerwartet angenommen')
  return result.reason
}

describe('Anker', () => {
  // „Heute" meint den Tag, nicht den Augenblick — sonst bekäme eine Aufgabe
  // „in sechs Wochen" die Uhrzeit, zu der zufällig abgehakt wurde.
  it('setzt „today" auf lokale Mitternacht', () => {
    expect(wert('today')).toBe(new Date('2026-09-23T00:00:00+02:00').toISOString())
  })

  it('behält bei „now" den Augenblick', () => {
    expect(wert('now')).toBe(JETZT.toISOString())
  })

  it('nimmt das Auslöserdatum, wenn eines dasteht', () => {
    const ausloeser = new Date('2026-12-01T09:00:00+01:00')
    expect(wert('trigger_date', { triggerDate: ausloeser })).toBe(
      new Date('2026-12-01T00:00:00+01:00').toISOString(),
    )
  })

  // Ohne Auslöserdatum bleibt die Regel brauchbar, statt zu scheitern.
  it('fällt ohne Auslöserdatum auf heute zurück', () => {
    expect(wert('trigger_date')).toBe(wert('today'))
  })

  it('nimmt ohne Anker „heute" an', () => {
    expect(wert('+0d')).toBe(wert('today'))
  })
})

describe('Versatz', () => {
  it('rechnet Tage, Wochen, Monate und Jahre', () => {
    expect(wert('+3d')).toBe(new Date('2026-09-26T00:00:00+02:00').toISOString())
    expect(wert('+6w')).toBe(new Date('2026-11-04T00:00:00+01:00').toISOString())
    expect(wert('+2m')).toBe(new Date('2026-11-23T00:00:00+01:00').toISOString())
    expect(wert('+1y')).toBe(new Date('2027-09-23T00:00:00+02:00').toISOString())
  })

  it('rechnet auch rückwärts', () => {
    expect(wert('trigger_date - 3d', { triggerDate: new Date('2026-09-23T09:00:00+02:00') })).toBe(
      new Date('2026-09-20T00:00:00+02:00').toISOString(),
    )
  })

  it('verträgt mehrere Versätze hintereinander', () => {
    // Ein Monat vor, drei Tage zurück.
    expect(wert('+1m -3d')).toBe(new Date('2026-10-20T00:00:00+02:00').toISOString())
  })

  it('verträgt Leerzeichen und Grossschreibung', () => {
    expect(wert('TRIGGER_DATE + 2 W', { triggerDate: JETZT })).toBe(
      new Date('2026-10-07T00:00:00+02:00').toISOString(),
    )
  })

  // Der 31. Januar plus ein Monat ist der 28. Februar, nicht der 3. März.
  it('kappt einen Monatsversatz auf den letzten Tag des Zielmonats', () => {
    const januar = new Date('2026-01-31T10:00:00+01:00')
    expect(wert('trigger_date + 1m', { triggerDate: januar })).toBe(
      new Date('2026-02-28T00:00:00+01:00').toISOString(),
    )
    expect(wert('trigger_date + 3m', { triggerDate: januar })).toBe(
      new Date('2026-04-30T00:00:00+02:00').toISOString(),
    )
  })

  // Sechs Wochen ab dem 23.09. führen über die Umstellung am 25.10.: das
  // Ergebnis bleibt lokale Mitternacht, der UTC-Zeitpunkt verschiebt sich.
  it('bleibt über die Zeitumstellung hinweg lokale Mitternacht', () => {
    expect(wert('+6w')).toBe('2026-11-03T23:00:00.000Z')
    expect(wert('today')).toBe('2026-09-22T22:00:00.000Z')
  })
})

describe('Uhrzeit', () => {
  it('setzt eine Uhrzeit auf den Zieltag', () => {
    expect(wert('today + 2w @14:00')).toBe(new Date('2026-10-07T14:00:00+02:00').toISOString())
  })

  // Die Uhrzeit gilt für den Tag, auf den die Versätze führen — über die
  // Umstellung hinweg ist das 09:00 Winterzeit, nicht 09:00 minus eine Stunde.
  it('setzt die Uhrzeit auf der Wanduhr, auch über die Zeitumstellung', () => {
    expect(wert('+6w @09:00')).toBe(new Date('2026-11-04T09:00:00+01:00').toISOString())
  })

  it('bleibt ohne Uhrzeit am Tagesbeginn', () => {
    expect(wert('+6w')).toBe(new Date('2026-11-04T00:00:00+01:00').toISOString())
  })

  it('verträgt die Uhrzeit auch hinter einem Anker allein', () => {
    expect(wert('today @07:30')).toBe(new Date('2026-09-23T07:30:00+02:00').toISOString())
  })

  it('weist eine unlesbare Uhrzeit ab', () => {
    expect(grund('+1d @25:00')).toMatch(/Uhrzeit/)
    expect(grund('+1d @9')).toMatch(/Uhrzeit/)
    expect(grund('@09:00')).toMatch(/Tag/)
  })
})

describe('Abgelehnt wird', () => {
  it('ein leerer Ausdruck', () => {
    expect(grund('')).toMatch(/leer/)
  })

  it('eine unbekannte Einheit', () => {
    expect(grund('+3x')).toMatch(/Versatz/)
  })

  it('Unfug', () => {
    expect(grund('naechsten Dienstag')).toMatch(/Versatz/)
    expect(grund('+')).toMatch(/Versatz/)
    expect(grund('6w')).toMatch(/Versatz/)
  })

  it('und isValidDateExpression sagt dasselbe', () => {
    expect(isValidDateExpression('+6w')).toBe(true)
    expect(isValidDateExpression('trigger_date - 3d')).toBe(true)
    expect(isValidDateExpression('naechsten Dienstag')).toBe(false)
  })
})

describe('describeDateExpression', () => {
  it.each([
    ['+6w', 'heute plus 6 Wochen'],
    ['+1d', 'heute plus 1 Tag'],
    ['trigger_date - 3d', 'dem Auslöserdatum minus 3 Tage'],
    ['today', 'heute'],
    ['now', 'jetzt'],
    ['+1m -3d', 'heute plus 1 Monat minus 3 Tage'],
    ['today + 2w @14:00', 'heute plus 2 Wochen um 14:00'],
  ])('beschreibt „%s" als „%s"', (ausdruck, text) => {
    expect(describeDateExpression(ausdruck)).toBe(text)
  })
})
