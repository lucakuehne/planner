import { describe, expect, it } from 'vitest'
import {
  formatChangeLine,
  formatChangeValue,
  formatDuration,
  PRIORITY_LABELS,
} from '@/composables/useFormat'

describe('formatDuration', () => {
  it('schreibt Minuten, Stunden und beides zusammen', () => {
    expect(formatDuration(45)).toBe('45 min')
    expect(formatDuration(120)).toBe('2 h')
    expect(formatDuration(135)).toBe('2 h 15 min')
  })

  // Der Gedankenstrich ist die Leerstelle, nicht die Null — deshalb darf er
  // nie mit einem Zusatz wie „verplant" kombiniert werden.
  it('macht aus „nichts" einen Gedankenstrich', () => {
    expect(formatDuration(0)).toBe('—')
    expect(formatDuration(null)).toBe('—')
  })
})

describe('formatChangeValue', () => {
  it('zeigt Minutenfelder als Dauer', () => {
    expect(formatChangeValue(95, 'actualDurationMinutes')).toBe('1 h 35 min')
    expect(formatChangeValue(30, 'travelBeforeMinutes')).toBe('30 min')
  })

  // Hier ist die Null eine Aussage („keine Reisezeit mehr") und keine
  // Leerstelle — ein Gedankenstrich wäre an dieser Stelle gelogen.
  it('behält die Null in Minutenfeldern als Zahl', () => {
    expect(formatChangeValue(0, 'travelBeforeMinutes')).toBe('0 min')
  })

  it('lässt Zahlen ohne Einheit in Ruhe', () => {
    expect(formatChangeValue(3, 'subtasks')).toBe('3')
    expect(formatChangeValue(3)).toBe('3')
  })

  it('zeigt fehlende Werte als Gedankenstrich', () => {
    expect(formatChangeValue(null, 'actualDurationMinutes')).toBe('—')
    expect(formatChangeValue(undefined)).toBe('—')
  })

  it('übersetzt Wahrheitswerte', () => {
    expect(formatChangeValue(true, 'isAllDay')).toBe('ja')
    expect(formatChangeValue(false, 'isAllDay')).toBe('nein')
  })
})

describe('formatChangeValue — Aufzählungen', () => {
  it('zeigt Prioritäten und Terminstatus im Klartext', () => {
    expect(formatChangeValue('URGENT', 'priority')).toBe(PRIORITY_LABELS.URGENT)
    expect(formatChangeValue('COMPLETED', 'status')).toBe('Durchgeführt')
    expect(formatChangeValue('COMPLETED', 'eventStatus')).toBe('Durchgeführt')
    // Ohne Feldbezug bleibt der Wert, wie er ist.
    expect(formatChangeValue('URGENT')).toBe('URGENT')
  })
})

describe('formatChangeLine', () => {
  it('zeigt Listen (moegliche Orte) als Unterschied', () => {
    expect(formatChangeLine('places', ['Hinwil'], ['Hinwil', 'Wetzikon'])).toBe('+ Wetzikon')
    expect(formatChangeLine('places', ['Hinwil'], ['Wetzikon'])).toBe('+ Wetzikon · − Hinwil')
    expect(formatChangeLine('places', [], [])).toBe('—')
  })

  it('zeigt «Nicht nötig» mit den Wörtern der Angaben', () => {
    expect(formatChangeLine('notNeeded', [], ['PLACE'])).toBe('+ Ort')
    expect(formatChangeLine('notNeeded', ['DURATION', 'PLACE'], ['PLACE'])).toBe('− Dauer')
  })

  it('zeigt Einzelwerte als vorher → nachher', () => {
    expect(formatChangeLine('shopId', 'Coop', null)).toBe('Coop → —')
  })

  it('nennt Unverändertes einmal und Wartezeiten über Tage als Tage', () => {
    expect(formatChangeLine('blockedBy', 'Waschen', 'Waschen')).toBe('Waschen')
    expect(formatChangeLine('waitMinutes', 50, 4320)).toBe('50 min → 3 Tage')
    expect(formatChangeLine('waitMinutes', 90, null)).toBe('1 h 30 min → —')
  })
})
