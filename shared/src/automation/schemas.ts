import { z } from 'zod'
import { DEFAULT_AUTOMATION_LIMITS, type AutomationLimits } from './limits.js'
import {
  CONDITION_OPERATORS,
  DAY_COUNT_OPERATORS,
  findConditionField,
  LIST_OPERATORS,
  supportsOperator,
  VALUELESS_OPERATORS,
  type AutomationEntityType,
  type ConditionOperator,
} from './fields.js'

/**
 * Der Bedingungsbaum — **die einzige Wahrheit** über seine Form.
 *
 * Backend und Frontend leiten ihre Typen per `z.infer` hieraus ab. Der Baum
 * wird als JSONB gespeichert, nicht als rekursive Tabelle: er wird immer als
 * Ganzes gelesen und geschrieben, eine Tabelle brächte nur Join-Aufwand und
 * die Möglichkeit, halbe Bäume zu hinterlassen.
 *
 * **Leere Gruppen gibt es nicht.** Eine Gruppe ohne Kinder wäre keine Aussage,
 * und der Auswerter müsste raten, ob sie „immer" oder „nie" bedeutet. Wer
 * keine Bedingung will, speichert `null` — das ist unmissverständlich.
 */

export const conditionOperatorSchema = z.enum(CONDITION_OPERATORS)

/**
 * Der Wert einer Bedingung.
 *
 * `null` gehört dazu: `is_empty` und `is_not_empty` brauchen keinen Wert, und
 * ein Platzhalterwert wäre eine Behauptung, die niemand aufgestellt hat.
 */
export const conditionValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()).max(50),
  z.null(),
])
export type ConditionValue = z.infer<typeof conditionValueSchema>

export const conditionLeafSchema = z.object({
  kind: z.literal('LEAF'),
  field: z.string().min(1).max(64),
  operator: conditionOperatorSchema,
  value: conditionValueSchema,
})
export type ConditionLeaf = z.infer<typeof conditionLeafSchema>

export interface ConditionGroup {
  kind: 'GROUP'
  combinator: 'AND' | 'OR'
  /** Kehrt das Ergebnis der ganzen Gruppe um. */
  negate: boolean
  children: ConditionNode[]
}

export type ConditionNode = ConditionLeaf | ConditionGroup

/*
 * Die beiden rekursiven Schemata tragen einen festen Namen (`meta.id`).
 *
 * Ohne ihn benennt Zod sie beim Erzeugen der OpenAPI-Beschreibung
 * `__schema0` — ein Name, der sich bei jeder Umsortierung ändert und damit
 * den generierten Frontend-Client bei jedem Lauf neu schreibt. Mit festem
 * Namen wird daraus ein benannter rekursiver Typ statt `unknown`.
 */
export const conditionGroupSchema: z.ZodType<ConditionGroup> = z
  .lazy(() =>
    z.object({
      kind: z.literal('GROUP'),
      combinator: z.enum(['AND', 'OR']),
      negate: z.boolean(),
      children: z
        .array(conditionNodeSchema)
        .min(1)
        .max(DEFAULT_AUTOMATION_LIMITS.maxConditionTreeNodes),
    }),
  )
  .meta({ id: 'ConditionGroup' })

export const conditionNodeSchema: z.ZodType<ConditionNode> = z
  .lazy(() => z.union([conditionLeafSchema, conditionGroupSchema]))
  .meta({ id: 'ConditionNode' })

/** `null` heisst: keine Bedingung, die Regel trifft auf jeden Auslöser zu. */
export const conditionTreeSchema = conditionNodeSchema.nullable()

// ── Prüfung jenseits der Form ────────────────────────────────────────────────

export type ConditionTreeProblem =
  | { code: 'TOO_DEEP'; message: string }
  | { code: 'TOO_MANY_NODES'; message: string }
  | { code: 'UNKNOWN_FIELD'; message: string; field: string }
  | { code: 'OPERATOR_NOT_ALLOWED'; message: string; field: string; operator: ConditionOperator }
  | { code: 'VALUE_MISMATCH'; message: string; field: string; operator: ConditionOperator }

/**
 * Prüft, was ein Zod-Schema nicht ausdrücken kann: Tiefe, Knotenzahl, und ob
 * Feld, Operator und Wert zueinander passen.
 *
 * Das gehört auf den **Schreibpfad**. Eine Regel, die sich speichern lässt und
 * erst beim Auslösen auffliegt, wäre die unangenehmste Sorte Fehler — sie
 * fällt niemandem auf, weil eine Regel, die nicht zutrifft, aussieht wie eine
 * Regel, auf die der Fall nie eingetreten ist.
 */
export function validateConditionTree(
  tree: ConditionNode | null,
  entityType: AutomationEntityType,
  limits: AutomationLimits = DEFAULT_AUTOMATION_LIMITS,
): ConditionTreeProblem[] {
  if (tree === null) return []

  const problems: ConditionTreeProblem[] = []
  let nodes = 0

  const walk = (node: ConditionNode, depth: number): void => {
    nodes += 1
    if (depth > limits.maxConditionTreeDepth) {
      if (!problems.some((p) => p.code === 'TOO_DEEP')) {
        problems.push({
          code: 'TOO_DEEP',
          message: `Der Bedingungsbaum darf höchstens ${limits.maxConditionTreeDepth} Ebenen tief sein.`,
        })
      }
      return
    }

    if (node.kind === 'GROUP') {
      for (const child of node.children) walk(child, depth + 1)
      return
    }

    const field = findConditionField(entityType, node.field)
    if (!field) {
      problems.push({
        code: 'UNKNOWN_FIELD',
        message: `Das Feld „${node.field}" gibt es an diesem Objekt nicht.`,
        field: node.field,
      })
      return
    }
    if (!supportsOperator(field.type, node.operator)) {
      problems.push({
        code: 'OPERATOR_NOT_ALLOWED',
        message: `„${field.label}" lässt diesen Vergleich nicht zu.`,
        field: node.field,
        operator: node.operator,
      })
      return
    }

    const problem = checkValue(node.operator, node.value, field.type)
    if (problem) {
      problems.push({
        code: 'VALUE_MISMATCH',
        message: `${problem} („${field.label}")`,
        field: node.field,
        operator: node.operator,
      })
    }
  }

  walk(tree, 1)

  if (nodes > limits.maxConditionTreeNodes) {
    problems.push({
      code: 'TOO_MANY_NODES',
      message: `Der Bedingungsbaum darf höchstens ${limits.maxConditionTreeNodes} Knoten haben.`,
    })
  }
  return problems
}

function checkValue(
  operator: ConditionOperator,
  value: ConditionValue,
  type: string,
): string | null {
  if (VALUELESS_OPERATORS.includes(operator)) {
    return value === null ? null : 'Dieser Vergleich braucht keinen Wert.'
  }
  if (value === null) return 'Dieser Vergleich braucht einen Wert.'

  if (LIST_OPERATORS.includes(operator)) {
    return Array.isArray(value) && value.length > 0 ? null : 'Erwartet wird eine nicht leere Liste.'
  }
  if (Array.isArray(value)) return 'Dieser Vergleich erwartet einen einzelnen Wert.'

  if (DAY_COUNT_OPERATORS.includes(operator)) {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0
      ? null
      : 'Erwartet wird eine Anzahl Tage.'
  }
  if (type === 'number') {
    return typeof value === 'number' ? null : 'Erwartet wird eine Zahl.'
  }
  if (type === 'boolean') {
    return typeof value === 'boolean' ? null : 'Erwartet wird ja oder nein.'
  }
  return typeof value === 'string' ? null : 'Erwartet wird ein Text.'
}

/** Zählt die Knoten — für die Anzeige im Regel-Builder. */
export function countConditionNodes(tree: ConditionNode | null): number {
  if (tree === null) return 0
  if (tree.kind === 'LEAF') return 1
  return 1 + tree.children.reduce((sum, child) => sum + countConditionNodes(child), 0)
}
