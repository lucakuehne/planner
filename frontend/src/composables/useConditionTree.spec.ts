import type { ConditionGroup, ConditionNode } from '@planner/shared'
import { countConditionNodes, validateConditionTree } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import {
  addChild,
  canAdd,
  changeLeaf,
  depthOf,
  MAX_DEPTH,
  MAX_NODES,
  newGroup,
  newLeaf,
  nodeAt,
  removeAt,
  replaceAt,
  wrapInGroup,
} from './useConditionTree'

const blatt = newLeaf('TASK')

describe('Bedingungsbaum im Editor', () => {
  it('beginnt mit einem gültigen Blatt', () => {
    expect(validateConditionTree(blatt, 'TASK')).toEqual([])
  })

  it('fügt Kinder hinzu, ohne den alten Baum zu verändern', () => {
    const alt = newGroup('TASK')
    const neu = addChild(alt, [], newLeaf('TASK'))
    expect((alt as ConditionGroup).children).toHaveLength(1)
    expect((neu as ConditionGroup).children).toHaveLength(2)
  })

  it('baut einen vierstufigen Baum mit verneinter mittlerer Gruppe', () => {
    let tree: ConditionNode = newGroup('TASK')
    tree = addChild(tree, [], newGroup('TASK')) // Ebene 2 bei [1]
    tree = addChild(tree, [1], newGroup('TASK')) // Ebene 3 bei [1, 1]
    const mitte = nodeAt(tree, [1]) as ConditionGroup
    tree = replaceAt(tree, [1], { ...mitte, negate: true, combinator: 'OR' })
    expect(depthOf(tree)).toBe(4)
    expect(validateConditionTree(tree, 'TASK')).toEqual([])
    expect((nodeAt(tree, [1]) as ConditionGroup).negate).toBe(true)
  })

  // Die fünfte Ebene lässt sich gar nicht erst hinzufügen.
  it('sperrt die fünfte Ebene', () => {
    let tree: ConditionNode = newGroup('TASK')
    tree = addChild(tree, [], newGroup('TASK'))
    expect(canAdd(tree, [1], 'GROUP')).toBe(true) // reicht bis Ebene 4
    tree = addChild(tree, [1], newGroup('TASK'))
    expect(depthOf(tree)).toBe(MAX_DEPTH)
    // Die Gruppe auf Ebene 3 nimmt noch Blätter auf Ebene 4 auf …
    expect(canAdd(tree, [1, 1], 'LEAF')).toBe(true)
    // … aber keine Gruppe mehr: das wäre die fünfte Ebene.
    expect(canAdd(tree, [1, 1], 'GROUP')).toBe(false)
    const zuTief = addChild(tree, [1, 1], newGroup('TASK'))
    expect(validateConditionTree(zuTief, 'TASK').map((p) => p.code)).toContain('TOO_DEEP')
  })

  it('sperrt den 33. Knoten', () => {
    let tree: ConditionNode = newGroup('TASK')
    while (canAdd(tree, [], 'LEAF')) tree = addChild(tree, [], newLeaf('TASK'))
    expect(countConditionNodes(tree)).toBe(MAX_NODES)
    expect(validateConditionTree(tree, 'TASK')).toEqual([])
  })

  it('entfernt eine leer gewordene Gruppe mit', () => {
    let tree: ConditionNode = newGroup('TASK')
    tree = addChild(tree, [], newGroup('TASK'))
    const ohne = removeAt(tree, [1, 0])!
    expect((ohne as ConditionGroup).children).toHaveLength(1)
    expect(removeAt(newGroup('TASK'), [0])).toBeNull()
  })

  it('macht aus einem einzelnen Blatt eine Gruppe', () => {
    expect(wrapInGroup(blatt)).toMatchObject({ kind: 'GROUP', children: [blatt] })
  })

  it('passt den Wert an, wenn der Operator eine Liste oder Tage verlangt', () => {
    const kategorie = changeLeaf('TASK', blatt, { field: 'statusCategory' })
    expect(kategorie.operator).toBe('eq')
    expect(changeLeaf('TASK', kategorie, { operator: 'in' }).value).toEqual([])

    const frist = changeLeaf('TASK', blatt, { field: 'latestEndAt' })
    expect(changeLeaf('TASK', frist, { operator: 'in_less_than' }).value).toBe(3)
    expect(changeLeaf('TASK', frist, { operator: 'is_empty' }).value).toBeNull()
  })

  it('bleibt nach jeder Änderung gültig', () => {
    let leaf = changeLeaf('TASK', blatt, { field: 'estimatedDurationMinutes' })
    // Schon der Feldwechsel allein ergibt einen gültigen Knoten — kein Text in einem Zahlenfeld.
    expect(validateConditionTree(leaf, 'TASK')).toEqual([])
    leaf = changeLeaf('TASK', leaf, { operator: 'gte', value: 60 })
    expect(validateConditionTree(leaf, 'TASK')).toEqual([])
  })

  // „Titel ist Coiffeur" → „Status-Kategorie …": der Text bliebe sonst stehen,
  // und „Status-Kategorie ist nicht Coiffeur" träfe auf jede Aufgabe zu.
  it('beginnt den Wert beim Feldwechsel neu, auch wenn der Operator bleibt', () => {
    const titel = changeLeaf('TASK', blatt, { field: 'title', operator: 'eq', value: 'Coiffeur' })
    const kategorie = changeLeaf('TASK', titel, { field: 'statusCategory' })
    expect(kategorie.value).not.toBe('Coiffeur')
    expect(validateConditionTree(kategorie, 'TASK')).toEqual([])

    const frist = changeLeaf('TASK', titel, { field: 'latestEndAt' })
    expect(frist.value).not.toBe('Coiffeur')
  })
})
