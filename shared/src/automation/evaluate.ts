import { APP_TIMEZONE } from '../time/timezone.js'
import { localDateOf } from '../time/timezone.js'
import type { ConditionNode, ConditionValue } from './schemas.js'
import type { ConditionOperator } from './fields.js'

/**
 * Die Auswertung des Bedingungsbaums.
 *
 * **Dieselbe Funktion für beides:** der Dispatcher prüft damit, ob eine Regel
 * zutrifft, und der Regel-Builder zeigt damit „diese Regel trifft aktuell auf
 * 7 Aufgaben zu". Zwei Auswertungen wären die sichere Quelle für eine
 * Vorschau, die etwas anderes verspricht als die Engine tut — und das fiele
 * erst auf, wenn eine Regel im Betrieb nicht greift.
 *
 * Rein: keine Uhr, kein I/O. `now` kommt von aussen, sonst liesse sich die
 * Tagesgrenze nicht prüfen.
 */

export interface ConditionContext {
  /**
   * Die Feldwerte des Objekts, flach — im Regelfall schlicht das DTO.
   *
   * Ein fehlendes Feld gilt als leer und nicht als Fehler: eine Regel soll
   * nicht deshalb abstürzen, weil ein Objekt ein optionales Feld nicht hat.
   */
  fields: Record<string, unknown>
  now: Date
  zone?: string
}

export function evaluateConditionTree(tree: ConditionNode | null, ctx: ConditionContext): boolean {
  // Keine Bedingung heisst: der Auslöser allein entscheidet.
  if (tree === null) return true
  return evaluateNode(tree, ctx)
}

function evaluateNode(node: ConditionNode, ctx: ConditionContext): boolean {
  if (node.kind === 'LEAF') return evaluateLeaf(node.field, node.operator, node.value, ctx)

  const results = node.children.map((child) => evaluateNode(child, ctx))
  const combined = node.combinator === 'AND' ? results.every(Boolean) : results.some(Boolean)
  return node.negate ? !combined : combined
}

function evaluateLeaf(
  field: string,
  operator: ConditionOperator,
  value: ConditionValue,
  ctx: ConditionContext,
): boolean {
  const actual = ctx.fields[field]

  switch (operator) {
    case 'is_empty':
      return isEmpty(actual)
    case 'is_not_empty':
      return !isEmpty(actual)
  }

  // Ein leeres Feld erfüllt keinen inhaltlichen Vergleich. Sonst gälte
  // „Priorität ist nicht HOCH" auch für eine Aufgabe ohne Priorität — und das
  // meint niemand, der die Regel schreibt.
  if (isEmpty(actual)) return false

  switch (operator) {
    case 'eq':
      return equals(actual, value)
    case 'neq':
      return !equals(actual, value)

    case 'contains':
      return text(actual).includes(text(value))
    case 'not_contains':
      return !text(actual).includes(text(value))
    case 'starts_with':
      return text(actual).startsWith(text(value))

    case 'gt':
      return num(actual) > num(value)
    case 'gte':
      return num(actual) >= num(value)
    case 'lt':
      return num(actual) < num(value)
    case 'lte':
      return num(actual) <= num(value)

    case 'in':
      return list(value).includes(String(actual))
    case 'not_in':
      return !list(value).includes(String(actual))

    case 'has_any':
      return list(actual).some((entry) => list(value).includes(entry))
    case 'has_all':
      return list(value).every((entry) => list(actual).includes(entry))
    case 'has_none':
      return !list(actual).some((entry) => list(value).includes(entry))

    case 'before':
      return time(actual) < time(value)
    case 'after':
      return time(actual) > time(value)
    case 'on':
      return sameDay(actual, value, ctx.zone ?? APP_TIMEZONE)

    // ── Die relativen Datumsoperatoren ──────────────────────────────────────
    //
    // Gerechnet wird in **Kalendertagen**, nicht in Millisekunden. „In weniger
    // als drei Tagen fällig" soll den Kalender meinen und nicht 72 Stunden —
    // sonst hinge die Antwort an der Uhrzeit, zu der man fragt, und die Regel
    // sprang mitten am Tag um.
    case 'in_less_than':
      return daysUntil(actual, ctx) !== null && (daysUntil(actual, ctx) as number) < num(value)
    case 'in_more_than':
      return daysUntil(actual, ctx) !== null && (daysUntil(actual, ctx) as number) > num(value)
    case 'days_ago_less_than': {
      const days = daysUntil(actual, ctx)
      return days !== null && -days >= 0 && -days < num(value)
    }
    case 'days_ago_more_than': {
      const days = daysUntil(actual, ctx)
      return days !== null && -days > num(value)
    }
  }
  return false
}

// ── Hilfen ───────────────────────────────────────────────────────────────────

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  return false
}

function equals(actual: unknown, expected: ConditionValue): boolean {
  if (typeof expected === 'boolean') return Boolean(actual) === expected
  if (typeof expected === 'number') return Number(actual) === expected
  return String(actual) === String(expected)
}

function text(value: unknown): string {
  return String(value ?? '').toLocaleLowerCase('de')
}

function num(value: unknown): number {
  return Number(value)
}

function list(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String)
  return value === null || value === undefined ? [] : [String(value)]
}

function time(value: unknown): number {
  if (value instanceof Date) return value.getTime()
  const parsed = Date.parse(String(value))
  return Number.isNaN(parsed) ? Number.NaN : parsed
}

function sameDay(actual: unknown, expected: ConditionValue, zone: string): boolean {
  const a = time(actual)
  const b = time(expected)
  if (Number.isNaN(a) || Number.isNaN(b)) return false
  return localDateOf(new Date(a), zone) === localDateOf(new Date(b), zone)
}

/**
 * Ganze Kalendertage von heute bis zum Datum — positiv in der Zukunft.
 *
 * Gerechnet über die **lokalen Kalendertage**, nicht über die Differenz der
 * Zeitstempel: „morgen" bleibt morgen, egal ob gerade 08:00 oder 23:00 ist,
 * und die Zeitumstellung verschiebt nichts.
 */
function daysUntil(value: unknown, ctx: ConditionContext): number | null {
  const at = time(value)
  if (Number.isNaN(at)) return null

  const zone = ctx.zone ?? APP_TIMEZONE
  const heute = localDateOf(ctx.now, zone)
  const ziel = localDateOf(new Date(at), zone)

  const ms = Date.parse(`${ziel}T00:00:00Z`) - Date.parse(`${heute}T00:00:00Z`)
  return Math.round(ms / 86_400_000)
}
