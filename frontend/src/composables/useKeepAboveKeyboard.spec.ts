import { describe, expect, it } from 'vitest'
import { keyboardOverlap, splitOverlap } from './useKeepAboveKeyboard'

/*
 * Wie weit die Knöpfe unter einem Feld hinter der Bildschirmtastatur liegen
 * (`docs/spec-erfassen.md`, 21). iPhone 13 hochkant: Fenster 844 px hoch,
 * mit Tastatur sichtbar etwa 460 px.
 */
describe('keyboardOverlap', () => {
  const viewport = { offsetTop: 0, height: 460 }

  it('ist 0, wenn die Knöpfe ganz über der Tastatur stehen', () => {
    expect(keyboardOverlap(400, viewport)).toBe(0)
    expect(keyboardOverlap(452, viewport)).toBe(0)
  })

  it('misst, wie weit sie darunter ragen, mit 8 px Abstand', () => {
    expect(keyboardOverlap(600, viewport)).toBe(148)
    expect(keyboardOverlap(453.2, viewport)).toBe(2)
  })

  it('rechnet einen schon gerollten Ausschnitt mit', () => {
    // iOS hat den sichtbaren Ausschnitt um 200 px nach unten geschoben.
    expect(keyboardOverlap(600, { offsetTop: 200, height: 460 })).toBe(0)
  })

  it('zählt klebende Leisten unten als verdeckt', () => {
    expect(keyboardOverlap(400, viewport, 80)).toBe(28)
  })
})

describe('splitOverlap', () => {
  it('lässt den Vorfahren rollen, solange er Platz hat', () => {
    expect(splitOverlap(100, 300)).toEqual({ parent: 100, page: 0 })
  })

  it('gibt den Rest an die Seite, wenn der Vorfahre am Ende steht', () => {
    expect(splitOverlap(100, 40.6)).toEqual({ parent: 40, page: 60 })
    expect(splitOverlap(100, 0)).toEqual({ parent: 0, page: 100 })
  })
})
