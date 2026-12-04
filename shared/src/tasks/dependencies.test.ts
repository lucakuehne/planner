import { describe, expect, it } from 'vitest'
import { detectDependencyCycle, transitiveBlockers, type DependencyEdge } from './dependencies.js'

/** `a` wartet auf `b`. */
const edge = (taskId: string, blockedByTaskId: string): DependencyEdge => ({
  taskId,
  blockedByTaskId,
})

describe('detectDependencyCycle', () => {
  it('erlaubt eine unabhaengige neue Kante', () => {
    expect(detectDependencyCycle([], edge('B', 'A'))).toEqual({ ok: true })
  })

  it('lehnt die Selbstabhaengigkeit ab', () => {
    const result = detectDependencyCycle([], edge('A', 'A'))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toContain('sich selbst')
  })

  it('erkennt den direkten Kreis', () => {
    // A wartet bereits auf B; B soll nun auf A warten.
    const result = detectDependencyCycle([edge('A', 'B')], edge('B', 'A'))
    expect(result.ok).toBe(false)
    // Der Pfad schliesst den Kreis, damit die Meldung ihn benennen kann.
    if (!result.ok) expect(result.path).toEqual(['B', 'A', 'B'])
  })

  it('erkennt einen Kreis ueber drei Aufgaben', () => {
    const existing = [edge('A', 'B'), edge('B', 'C')]
    const result = detectDependencyCycle(existing, edge('C', 'A'))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.path).toEqual(['C', 'A', 'B', 'C'])
  })

  it('benennt den Kreis mit Titeln statt mit Ids', () => {
    const titles = new Map([
      ['A', 'Offerte einholen'],
      ['B', 'Auftrag erteilen'],
    ])
    const result = detectDependencyCycle([edge('A', 'B')], edge('B', 'A'), titles)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toContain('Auftrag erteilen → Offerte einholen')
    }
  })

  it('erlaubt eine Raute — mehrere Wege sind kein Kreis', () => {
    //   D wartet auf B und C, beide warten auf A.
    const existing = [edge('B', 'A'), edge('C', 'A'), edge('D', 'B')]
    expect(detectDependencyCycle(existing, edge('D', 'C'))).toEqual({ ok: true })
  })

  it('erlaubt eine zweite Kante zwischen denselben Aufgaben nicht faelschlich als Kreis', () => {
    expect(detectDependencyCycle([edge('B', 'A')], edge('B', 'A'))).toEqual({ ok: true })
  })

  it('bleibt bei einem bereits vorhandenen Kreis im Altbestand abbruchsicher', () => {
    // Sollte es durch einen frueheren Fehler bereits einen Kreis geben, darf
    // die Pruefung nicht endlos laufen.
    const broken = [edge('A', 'B'), edge('B', 'A')]
    const result = detectDependencyCycle(broken, edge('C', 'A'))
    expect(result.ok).toBe(true)
  })

  it('erkennt einen Kreis ueber eine laengere Kette', () => {
    const chain = [edge('A', 'B'), edge('B', 'C'), edge('C', 'D'), edge('D', 'E')]
    expect(detectDependencyCycle(chain, edge('E', 'A')).ok).toBe(false)
    // Eine Kante, die den Kreis NICHT schliesst, bleibt erlaubt.
    expect(detectDependencyCycle(chain, edge('E', 'F')).ok).toBe(true)
  })
})

describe('transitiveBlockers', () => {
  it('sammelt die ganze Kette', () => {
    const edges = [edge('A', 'B'), edge('B', 'C'), edge('C', 'D')]
    expect([...transitiveBlockers(edges, 'A')].sort()).toEqual(['B', 'C', 'D'])
  })

  it('liefert eine leere Menge ohne Abhaengigkeiten', () => {
    expect(transitiveBlockers([], 'A').size).toBe(0)
  })

  it('zaehlt einen mehrfach erreichbaren Blocker nur einmal', () => {
    const edges = [edge('D', 'B'), edge('D', 'C'), edge('B', 'A'), edge('C', 'A')]
    expect([...transitiveBlockers(edges, 'D')].sort()).toEqual(['A', 'B', 'C'])
  })

  it('laeuft bei einem Kreis im Altbestand nicht endlos', () => {
    const broken = [edge('A', 'B'), edge('B', 'A')]
    expect([...transitiveBlockers(broken, 'A')].sort()).toEqual(['A', 'B'])
  })
})
