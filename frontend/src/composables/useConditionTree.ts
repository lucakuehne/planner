import type {
  AutomationEntityType,
  ConditionGroup,
  ConditionLeaf,
  ConditionNode,
  ConditionOperator,
  ConditionValue,
} from '@planner/shared'
import {
  conditionFieldsFor,
  countConditionNodes,
  DAY_COUNT_OPERATORS,
  DEFAULT_AUTOMATION_LIMITS,
  findConditionField,
  LIST_OPERATORS,
  operatorsFor,
  VALUELESS_OPERATORS,
} from '@planner/shared'

/**
 * Der Bedingungsbaum im Editor: reine, unveränderliche Operationen.
 *
 * Adressiert wird über einen **Pfad** aus Kind-Indizes (`[]` = Wurzel,
 * `[1, 0]` = erstes Kind des zweiten Kinds). Jede Operation liefert einen
 * neuen Baum und lässt den alten unberührt — so kann Vue die Änderung sicher
 * erkennen, und Rückgängig im Formular wäre ein einfacher Stapel.
 *
 * Die Grenzen (Tiefe, Knotenzahl) sperren die Knöpfe, **bevor** jemand
 * speichert: eine Meldung erst beim Speichern hiesse, einen Baum zu bauen,
 * der sich dann nicht speichern lässt.
 */

export type Path = readonly number[]

export const MAX_DEPTH = DEFAULT_AUTOMATION_LIMITS.maxConditionTreeDepth
export const MAX_NODES = DEFAULT_AUTOMATION_LIMITS.maxConditionTreeNodes

/** Ein neues Blatt mit dem ersten Feld und seinem ersten Operator. */
export function newLeaf(entityType: AutomationEntityType): ConditionLeaf {
  const field = conditionFieldsFor(entityType)[0]!
  const operator = operatorsFor(field.type)[0]!
  return {
    kind: 'LEAF',
    field: field.key,
    operator,
    value: defaultValue(entityType, field.key, operator),
  }
}

export function newGroup(entityType: AutomationEntityType): ConditionGroup {
  return { kind: 'GROUP', combinator: 'AND', negate: false, children: [newLeaf(entityType)] }
}

/**
 * Der passende Anfangswert für Feld und Operator.
 *
 * Ohne Wert bei „ist leer", eine Zahl bei den relativen Datumsoperatoren
 * (Tage, nicht Datum), eine Liste bei „ist eines von" — sonst meldete der
 * Server den Baum sofort als ungültig.
 */
export function defaultValue(
  entityType: AutomationEntityType,
  fieldKey: string,
  operator: ConditionOperator,
): ConditionValue {
  if (VALUELESS_OPERATORS.includes(operator)) return null
  if (LIST_OPERATORS.includes(operator)) return []
  if (DAY_COUNT_OPERATORS.includes(operator)) return 3
  const field = findConditionField(entityType, fieldKey)
  switch (field?.type) {
    case 'number':
      return 0
    case 'boolean':
      return true
    case 'enum':
      return field.options?.[0] ?? ''
    default:
      return ''
  }
}

/** Die Tiefe eines Knotens: ein Blatt ist 1, eine Gruppe 1 plus ihr tiefstes Kind. */
export function depthOf(node: ConditionNode): number {
  if (node.kind === 'LEAF') return 1
  return 1 + Math.max(0, ...node.children.map(depthOf))
}

/** Der Knoten unter einem Pfad. */
export function nodeAt(tree: ConditionNode, path: Path): ConditionNode {
  let node = tree
  for (const index of path) {
    if (node.kind !== 'GROUP') throw new Error('Pfad führt durch ein Blatt.')
    node = node.children[index]!
  }
  return node
}

/** Ersetzt den Knoten unter einem Pfad. */
export function replaceAt(tree: ConditionNode, path: Path, next: ConditionNode): ConditionNode {
  if (path.length === 0) return next
  if (tree.kind !== 'GROUP') throw new Error('Pfad führt durch ein Blatt.')
  const [head, ...rest] = path
  return {
    ...tree,
    children: tree.children.map((child, index) =>
      index === head ? replaceAt(child, rest, next) : child,
    ),
  }
}

/**
 * Darf in die Gruppe unter `path` noch ein Knoten dieser Art?
 *
 * Eine Gruppe in Tiefe *t* fügt ein Blatt in Tiefe *t+1* hinzu, eine neue
 * Gruppe samt ihrem ersten Blatt reicht bis *t+2* und zählt zwei Knoten.
 */
export function canAdd(tree: ConditionNode, path: Path, kind: 'LEAF' | 'GROUP'): boolean {
  const groupDepth = path.length + 1
  const reaches = kind === 'LEAF' ? groupDepth + 1 : groupDepth + 2
  const added = kind === 'LEAF' ? 1 : 2
  return reaches <= MAX_DEPTH && countConditionNodes(tree) + added <= MAX_NODES
}

export function addChild(tree: ConditionNode, path: Path, child: ConditionNode): ConditionNode {
  const group = nodeAt(tree, path)
  if (group.kind !== 'GROUP') throw new Error('Nur Gruppen haben Kinder.')
  return replaceAt(tree, path, { ...group, children: [...group.children, child] })
}

/**
 * Entfernt den Knoten unter `path`.
 *
 * Eine Gruppe ohne Kinder gibt es nicht (sie wäre keine Aussage) — wird ihr
 * letztes Kind entfernt, verschwindet sie mit. Die Wurzel verschwindet nie
 * auf diesem Weg: ohne Bedingung heisst `null`, und das wählt man bewusst.
 */
export function removeAt(tree: ConditionNode, path: Path): ConditionNode | null {
  if (path.length === 0) return null
  const parentPath = path.slice(0, -1)
  const parent = nodeAt(tree, parentPath)
  if (parent.kind !== 'GROUP') throw new Error('Pfad führt durch ein Blatt.')
  const children = parent.children.filter((_, index) => index !== path.at(-1))
  if (children.length === 0) return removeAt(tree, parentPath)
  return replaceAt(tree, parentPath, { ...parent, children })
}

/** Wandelt ein einzelnes Blatt an der Wurzel in eine Gruppe, damit weitere dazukommen können. */
export function wrapInGroup(tree: ConditionNode): ConditionGroup {
  return tree.kind === 'GROUP'
    ? tree
    : { kind: 'GROUP', combinator: 'AND', negate: false, children: [tree] }
}

/**
 * Wechselt Feld oder Operator eines Blatts — und passt den Wert an, wenn er
 * nicht mehr passt (aus „enthält Text" wird bei „ist eines von" eine Liste).
 */
export function changeLeaf(
  entityType: AutomationEntityType,
  leaf: ConditionLeaf,
  patch: { field?: string; operator?: ConditionOperator; value?: ConditionValue },
): ConditionLeaf {
  const field = patch.field ?? leaf.field
  const type = findConditionField(entityType, field)?.type
  let operator = patch.operator ?? leaf.operator
  if (type && !operatorsFor(type).includes(operator)) operator = operatorsFor(type)[0]!
  // Ein anderes Feld heisst ein anderer Werttyp: „Coiffeur" passt als Text,
  // aber nicht als Datum oder Status-Kategorie — der Wert beginnt neu. Nur ein
  // anderer Operator am selben Feld behält den Wert, wenn er noch passt.
  const fieldChanged = patch.field !== undefined && patch.field !== leaf.field
  const operatorChanged = patch.operator !== undefined
  const value =
    patch.value !== undefined
      ? patch.value
      : fieldChanged || (operatorChanged && !fits(leaf.value, operator))
        ? defaultValue(entityType, field, operator)
        : leaf.value
  return { kind: 'LEAF', field, operator, value }
}

function fits(value: ConditionValue, operator: ConditionOperator): boolean {
  if (VALUELESS_OPERATORS.includes(operator)) return value === null
  if (LIST_OPERATORS.includes(operator)) return Array.isArray(value)
  if (DAY_COUNT_OPERATORS.includes(operator)) return typeof value === 'number'
  return value !== null && !Array.isArray(value)
}
