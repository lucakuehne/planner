import { describe, expect, it } from 'vitest'
import {
  conditionTreeSchema,
  countConditionNodes,
  validateConditionTree,
  type ConditionNode,
} from './schemas.js'
import type { ConditionOperator } from './fields.js'

/**
 * Der Bedingungsbaum als Vertrag.
 *
 * Geprüft wird vor allem, was **nicht** gespeichert werden darf. Eine Regel,
 * die sich anlegen lässt und dann nie zutrifft, sieht aus wie eine Regel, auf
 * die der Fall nur noch nicht eingetreten ist — das ist die unangenehmste
 * Sorte Fehler, weil sie niemandem auffällt.
 */

function leaf(field: string, operator: ConditionOperator, value: unknown = null): ConditionNode {
  return { kind: 'LEAF', field, operator, value: value as never }
}

function group(children: ConditionNode[]): ConditionNode {
  return { kind: 'GROUP', combinator: 'AND', negate: false, children }
}

/** Ein Baum mit `tiefe` Ebenen, jeweils eine Gruppe um ein Blatt. */
function tief(tiefe: number): ConditionNode {
  let node: ConditionNode = leaf('title', 'is_not_empty')
  for (let i = 1; i < tiefe; i++) node = group([node])
  return node
}

describe('Form', () => {
  it('nimmt einen gültigen Baum an', () => {
    const baum = group([
      leaf('statusCategory', 'eq', 'ACTIVE'),
      leaf('tagIds', 'has_any', ['arzt']),
    ])
    expect(conditionTreeSchema.safeParse(baum).success).toBe(true)
  })

  it('nimmt „keine Bedingung" an', () => {
    expect(conditionTreeSchema.safeParse(null).success).toBe(true)
  })

  // Eine Gruppe ohne Kinder wäre keine Aussage, und der Auswerter müsste
  // raten, ob sie „immer" oder „nie" bedeutet.
  it('weist eine leere Gruppe ab', () => {
    expect(conditionTreeSchema.safeParse(group([])).success).toBe(false)
  })

  it('weist unbekannte Operatoren ab', () => {
    expect(
      conditionTreeSchema.safeParse({
        kind: 'LEAF',
        field: 'title',
        operator: 'ungefaehr',
        value: 'x',
      }).success,
    ).toBe(false)
  })
})

describe('validateConditionTree', () => {
  it('lässt einen sauberen Baum durch', () => {
    const baum = group([
      leaf('statusCategory', 'eq', 'ACTIVE'),
      leaf('latestEndAt', 'in_less_than', 3),
    ])
    expect(validateConditionTree(baum, 'TASK')).toEqual([])
  })

  it('erkennt ein Feld, das es an diesem Objekt nicht gibt', () => {
    const problems = validateConditionTree(leaf('erfundenesFeld', 'eq', 'x'), 'TASK')
    expect(problems).toHaveLength(1)
    expect(problems[0]!.code).toBe('UNKNOWN_FIELD')
  })

  // `statusCategory` gibt es nur an der Aufgabe. Eine Regel auf Terminen, die danach
  // fragt, würde nie zutreffen.
  it('trennt die Felder der beiden Objektarten', () => {
    expect(validateConditionTree(leaf('statusCategory', 'eq', 'ACTIVE'), 'TASK')).toEqual([])
    expect(validateConditionTree(leaf('statusCategory', 'eq', 'ACTIVE'), 'EVENT')[0]?.code).toBe(
      'UNKNOWN_FIELD',
    )
    expect(validateConditionTree(leaf('location', 'contains', 'Bern'), 'EVENT')).toEqual([])
  })

  it('erkennt einen Operator, der zum Feldtyp nicht passt', () => {
    const problems = validateConditionTree(leaf('statusCategory', 'contains', 'ACT'), 'TASK')
    expect(problems[0]?.code).toBe('OPERATOR_NOT_ALLOWED')
  })

  it('verlangt bei relativen Datumsoperatoren eine Anzahl Tage', () => {
    expect(validateConditionTree(leaf('latestEndAt', 'in_less_than', 3), 'TASK')).toEqual([])
    expect(validateConditionTree(leaf('latestEndAt', 'in_less_than', '3'), 'TASK')[0]?.code).toBe(
      'VALUE_MISMATCH',
    )
    expect(validateConditionTree(leaf('latestEndAt', 'in_less_than', -1), 'TASK')[0]?.code).toBe(
      'VALUE_MISMATCH',
    )
  })

  it('verlangt bei Listenoperatoren eine nicht leere Liste', () => {
    expect(validateConditionTree(leaf('tagIds', 'has_any', ['arzt']), 'TASK')).toEqual([])
    expect(validateConditionTree(leaf('tagIds', 'has_any', []), 'TASK')[0]?.code).toBe(
      'VALUE_MISMATCH',
    )
    expect(validateConditionTree(leaf('tagIds', 'has_any', 'arzt'), 'TASK')[0]?.code).toBe(
      'VALUE_MISMATCH',
    )
  })

  it('verlangt bei „ist leer" keinen Wert', () => {
    expect(validateConditionTree(leaf('latestEndAt', 'is_empty'), 'TASK')).toEqual([])
    expect(validateConditionTree(leaf('latestEndAt', 'is_empty', 'x'), 'TASK')[0]?.code).toBe(
      'VALUE_MISMATCH',
    )
  })

  it('verlangt sonst einen Wert', () => {
    expect(validateConditionTree(leaf('statusCategory', 'eq', null), 'TASK')[0]?.code).toBe(
      'VALUE_MISMATCH',
    )
  })

  it('hält die Tiefengrenze ein', () => {
    expect(validateConditionTree(tief(4), 'TASK')).toEqual([])
    expect(validateConditionTree(tief(5), 'TASK')[0]?.code).toBe('TOO_DEEP')
  })

  it('hält die Knotengrenze ein', () => {
    const viele = group(Array.from({ length: 31 }, () => leaf('title', 'is_not_empty')))
    expect(validateConditionTree(viele, 'TASK')).toEqual([])

    const zuViele = group(Array.from({ length: 32 }, () => leaf('title', 'is_not_empty')))
    expect(
      zuViele && validateConditionTree(zuViele, 'TASK').some((p) => p.code === 'TOO_MANY_NODES'),
    ).toBe(true)
  })

  it('lässt „keine Bedingung" durch', () => {
    expect(validateConditionTree(null, 'TASK')).toEqual([])
  })
})

describe('countConditionNodes', () => {
  it('zählt Gruppen mit', () => {
    expect(countConditionNodes(null)).toBe(0)
    expect(countConditionNodes(leaf('title', 'is_not_empty'))).toBe(1)
    expect(countConditionNodes(group([leaf('a', 'is_empty'), leaf('b', 'is_empty')]))).toBe(3)
  })
})
