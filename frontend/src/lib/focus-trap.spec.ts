import { describe, expect, it } from 'vitest'
import {
  FOCUSABLE_SELECTOR,
  focusPosition,
  isOpenDialog,
  isSegmentedInput,
  nextTabMove,
  noticesInCycle,
  stepTarget,
  MODAL_DIALOG_SELECTOR,
  stackLayer,
  topOpenDialog,
  trapTarget,
  type DialogLike,
} from './focus-trap'

const item = (index: number) => ({ kind: 'ITEM', index }) as const
const between = (before: number) => ({ kind: 'BETWEEN', before }) as const
const outside = { kind: 'OUTSIDE' } as const

describe('trapTarget: ein Fenster ohne Meldungen', () => {
  const only = [5]

  it('vorwärts am Ende: zum ersten', () => {
    expect(trapTarget(item(4), only, false)).toBe(0)
  })

  it('rückwärts am Anfang: zum letzten', () => {
    expect(trapTarget(item(0), only, true)).toBe(4)
  })

  it('in der Mitte: der Browser macht es (Datumsfelder, select, details)', () => {
    expect(trapTarget(item(2), only, false)).toBeNull()
    expect(trapTarget(item(2), only, true)).toBeNull()
    expect(trapTarget(item(0), only, false)).toBeNull()
    expect(trapTarget(item(4), only, true)).toBeNull()
  })

  it('ein einziges Element: bleibt darauf', () => {
    expect(trapTarget(item(0), [1], false)).toBe(0)
    expect(trapTarget(item(0), [1], true)).toBe(0)
  })

  it('ohne Elemente: null', () => {
    expect(trapTarget(outside, [0], false)).toBeNull()
    expect(trapTarget(between(0), [0, 0], true)).toBeNull()
  })
})

describe('trapTarget: Fokus nicht auf einem Element', () => {
  it('auf body (Klick auf eine nicht fokussierbare Stelle): zurück ins Fenster', () => {
    expect(trapTarget(outside, [5], false)).toBe(0)
    expect(trapTarget(outside, [5], true)).toBe(4)
  })

  it('noch in einem verdeckten Fenster darunter: ebenso', () => {
    expect(trapTarget(outside, [3, 2], false)).toBe(0)
    expect(trapTarget(outside, [3, 2], true)).toBe(4)
  })

  it('auf dem Fenster selbst oder der Überschrift: vorwärts zum ersten, rückwärts zum letzten', () => {
    expect(trapTarget(between(0), [5], false)).toBe(0)
    expect(trapTarget(between(0), [5], true)).toBe(4)
  })

  it('zwischen zwei Elementen im Fenster: der Browser macht es', () => {
    expect(trapTarget(between(2), [5], false)).toBeNull()
    expect(trapTarget(between(2), [5], true)).toBeNull()
  })

  it('hinter dem letzten Element des Fensters: vorwärts zum Anfang bzw. zu den Meldungen', () => {
    expect(trapTarget(between(5), [5], false)).toBe(0)
    expect(trapTarget(between(5), [5], true)).toBeNull()
    expect(trapTarget(between(3), [3, 2], false)).toBe(3)
  })
})

describe('trapTarget: Fenster und Meldungen («Rückgängig»)', () => {
  // Drei Elemente im Fenster (0–2), zwei Knöpfe in den Meldungen (3–4).
  const segments = [3, 2]

  it('vom letzten im Fenster vorwärts zur ersten Meldung (im DOM nicht benachbart)', () => {
    expect(trapTarget(item(2), segments, false)).toBe(3)
  })

  it('von der letzten Meldung vorwärts zum ersten im Fenster', () => {
    expect(trapTarget(item(4), segments, false)).toBe(0)
  })

  it('von der ersten Meldung rückwärts zum letzten im Fenster', () => {
    expect(trapTarget(item(3), segments, true)).toBe(2)
  })

  it('vom ersten im Fenster rückwärts zur letzten Meldung', () => {
    expect(trapTarget(item(0), segments, true)).toBe(4)
  })

  it('innerhalb der Meldungen: der Browser macht es', () => {
    expect(trapTarget(item(3), segments, false)).toBeNull()
    expect(trapTarget(item(4), segments, true)).toBeNull()
  })

  it('ohne Elemente im Fenster: nur die Meldungen', () => {
    expect(trapTarget(item(1), [0, 2], false)).toBe(0)
    expect(trapTarget(item(0), [0, 2], true)).toBe(1)
  })
})

describe('stackLayer', () => {
  it('der z-index des äussersten Vorfahren zählt', () => {
    // Serien-Rückfrage (z-60) im Termin (z-50): Ebene des Termins.
    expect(stackLayer(['60', 'auto', '50', 'auto', 'auto'])).toBe(50)
    expect(stackLayer(['70', 'auto', 'auto'])).toBe(70)
  })

  it('ohne z-index: 0', () => {
    expect(stackLayer(['auto', 'auto'])).toBe(0)
    expect(stackLayer([])).toBe(0)
  })
})

describe('Selektoren', () => {
  it('lässt Elemente mit tabindex -1 aus', () => {
    expect(FOCUSABLE_SELECTOR).toContain('[tabindex]:not([tabindex="-1"])')
    expect(FOCUSABLE_SELECTOR).toContain('button:not([disabled])')
  })

  it('nimmt das summary von «Satzteil und Gründe» auf', () => {
    expect(FOCUSABLE_SELECTOR).toContain('details > summary:first-of-type')
  })

  it('nur modale Fenster fangen den Fokus', () => {
    expect(MODAL_DIALOG_SELECTOR).toContain('[role="dialog"][aria-modal="true"]')
    expect(MODAL_DIALOG_SELECTOR).toContain('[role="alertdialog"][aria-modal="true"]')
  })
})

/** Ein nachgebautes Element: `inert`/`aria-hidden` an sich oder einem Vorfahren, sichtbar oder nicht. */
function fakeDialog(
  name: string,
  options: { inert?: boolean; hidden?: boolean; shown?: boolean; layer?: number },
) {
  return {
    name,
    layer: options.layer ?? 50,
    closest: (selector: string) =>
      (selector === '[inert]' && options.inert) ||
      (selector === '[aria-hidden="true"]' && options.hidden)
        ? {}
        : null,
    getClientRects: () => ({ length: options.shown === false ? 0 : 1 }),
  } satisfies DialogLike & { name: string; layer: number }
}

describe('isOpenDialog und topOpenDialog', () => {
  it('geschlossen gerendert (inert, aria-hidden, verborgen) zählt nicht', () => {
    expect(isOpenDialog(fakeDialog('blatt', { inert: true, hidden: true }))).toBe(false)
    expect(isOpenDialog(fakeDialog('diktat', { inert: true }))).toBe(false)
    expect(isOpenDialog(fakeDialog('versteckt', { hidden: true }))).toBe(false)
    expect(isOpenDialog(fakeDialog('ab md verborgen', { shown: false }))).toBe(false)
    expect(isOpenDialog(fakeDialog('termin', {}))).toBe(true)
  })

  it('ohne Ebene: der letzte offene im DOM liegt oben', () => {
    const list = [
      fakeDialog('blatt', { inert: true }),
      fakeDialog('diktat', {}),
      fakeDialog('aufgabe', {}),
      fakeDialog('zu', { shown: false }),
    ]
    expect(topOpenDialog(list)?.name).toBe('aufgabe')
    expect(topOpenDialog([fakeDialog('blatt', { inert: true })])).toBeNull()
  })

  it('mit Ebene: die höchste gewinnt, bei Gleichstand der spätere im DOM', () => {
    const layer = (dialog: { layer: number }) => dialog.layer
    // Duplikat-Vorschau (z-70) steht im DOM vor den Details (z-50), liegt aber darüber.
    const preview = [
      fakeDialog('diktat', { layer: 50 }),
      fakeDialog('vorschau', { layer: 70 }),
      fakeDialog('details', { layer: 50 }),
    ]
    expect(topOpenDialog(preview, layer)?.name).toBe('vorschau')
    // Sendung und Artikel auf derselben Ebene: der spätere.
    const same = [fakeDialog('sendung', { layer: 50 }), fakeDialog('artikel', { layer: 50 })]
    expect(topOpenDialog(same, layer)?.name).toBe('artikel')
    // Ein geschlossener Folge-Rahmen (z-55) zählt nicht.
    const stacked = [
      fakeDialog('sendung', { layer: 50 }),
      fakeDialog('bereit', { layer: 55, shown: false }),
    ]
    expect(topOpenDialog(stacked, layer)?.name).toBe('sendung')
  })
})

describe('stepTarget: jeder Schritt selbst (Safari steuert ab Werk nur Textfelder an)', () => {
  it('vorwärts zum nächsten, nach dem letzten zum ersten', () => {
    expect(stepTarget(item(0), [5], false)).toBe(1)
    expect(stepTarget(item(2), [5], false)).toBe(3)
    expect(stepTarget(item(4), [5], false)).toBe(0)
  })

  it('rückwärts zum vorigen, vor dem ersten zum letzten', () => {
    expect(stepTarget(item(3), [5], true)).toBe(2)
    expect(stepTarget(item(0), [5], true)).toBe(4)
  })

  it('über die Meldungen hinweg im Kreis', () => {
    expect(stepTarget(item(2), [3, 2], false)).toBe(3)
    expect(stepTarget(item(4), [3, 2], false)).toBe(0)
    expect(stepTarget(item(3), [3, 2], true)).toBe(2)
  })

  it('auf body oder in einem verdeckten Fenster: zum ersten bzw. letzten', () => {
    expect(stepTarget(outside, [3, 2], false)).toBe(0)
    expect(stepTarget(outside, [3, 2], true)).toBe(4)
  })

  it('zwischen Elementen im Fenster: zum nächsten bzw. vorigen', () => {
    expect(stepTarget(between(0), [5], false)).toBe(0)
    expect(stepTarget(between(0), [5], true)).toBe(4)
    expect(stepTarget(between(2), [5], false)).toBe(2)
    expect(stepTarget(between(2), [5], true)).toBe(1)
  })

  it('hinter dem letzten Element des Fensters: zu den Meldungen bzw. zum Anfang', () => {
    expect(stepTarget(between(3), [3, 2], false)).toBe(3)
    expect(stepTarget(between(5), [5], false)).toBe(0)
    expect(stepTarget(between(5), [5], true)).toBe(4)
  })

  it('ein unbekannter Index: zum ersten bzw. letzten', () => {
    expect(stepTarget(item(9), [5], false)).toBe(0)
    expect(stepTarget(item(-1), [5], true)).toBe(4)
  })

  it('ohne Elemente: null', () => {
    expect(stepTarget(outside, [0, 0], false)).toBeNull()
  })
})

describe('nextTabMove', () => {
  it('sonst immer selbst gesetzt, auch in der Mitte', () => {
    expect(nextTabMove(item(1), [5], false)).toEqual({ kind: 'FOCUS', index: 2 })
    expect(nextTabMove(item(1), [5], true)).toEqual({ kind: 'FOCUS', index: 0 })
  })

  it('im Datumsfeld macht es in der Mitte der Browser (Tag, Monat, Jahr)', () => {
    expect(nextTabMove(item(1), [5], false, true)).toEqual({ kind: 'BROWSER' })
    expect(nextTabMove(item(1), [5], true, true)).toEqual({ kind: 'BROWSER' })
  })

  it('ein Datumsfeld am Rand fängt trotzdem', () => {
    expect(nextTabMove(item(4), [5], false, true)).toEqual({ kind: 'FOCUS', index: 0 })
    expect(nextTabMove(item(0), [5], true, true)).toEqual({ kind: 'FOCUS', index: 4 })
  })

  it('ein Fenster ohne Tab-Ziel: aufs Fenster selbst, nie in die Seite', () => {
    expect(nextTabMove(outside, [0], false)).toEqual({ kind: 'ROOT' })
    expect(nextTabMove(between(0), [0, 0], true)).toEqual({ kind: 'ROOT' })
    expect(nextTabMove(outside, [0], false, true)).toEqual({ kind: 'ROOT' })
  })
})

describe('isSegmentedInput', () => {
  it('Datum und Zeit haben eigene Tab-Schritte', () => {
    for (const type of ['date', 'time', 'datetime-local', 'month', 'week', 'DATE']) {
      expect(isSegmentedInput(type)).toBe(true)
    }
  })

  it('Text, Zahl und Kontrollkästchen nicht', () => {
    for (const type of ['text', 'number', 'checkbox', 'search', 'email']) {
      expect(isSegmentedInput(type)).toBe(false)
    }
  })
})

describe('focusPosition', () => {
  it('auf einem Element des Kreises: ITEM, auch auf einer Meldung ausserhalb', () => {
    expect(focusPosition({ index: 2, inside: true, before: 2 })).toEqual(item(2))
    expect(focusPosition({ index: 5, inside: false, before: 0 })).toEqual(item(5))
  })

  it('auf dem Fenster selbst: BETWEEN mit nichts davor', () => {
    expect(focusPosition({ index: -1, inside: true, before: 0 })).toEqual(between(0))
  })

  it('auf einer Überschrift mitten im Fenster: BETWEEN mit den Elementen davor', () => {
    expect(focusPosition({ index: -1, inside: true, before: 3 })).toEqual(between(3))
  })

  it('auf body oder im Fenster darunter: OUTSIDE', () => {
    expect(focusPosition({ index: -1, inside: false, before: 0 })).toEqual(outside)
  })
})

describe('noticesInCycle', () => {
  it('Meldungen (60) über einem Fenster (50) gehören zum Kreis', () => {
    expect(noticesInCycle(60, 50)).toBe(true)
  })

  it('unter der Duplikat-Vorschau (70) oder gleich hoch nicht', () => {
    expect(noticesInCycle(60, 70)).toBe(false)
    expect(noticesInCycle(60, 60)).toBe(false)
  })

  it('ohne Meldungen nicht', () => {
    expect(noticesInCycle(null, 50)).toBe(false)
  })
})
